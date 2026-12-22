<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import ErrorPanel from '@/components/ui/ErrorPanel.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Pagination from '@/components/ui/Pagination.vue'
import { Bell, Check, Eye, ListChecks } from '@lucide/vue'
import { useAruna } from '@/composables/useAruna'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { useNotifications } from '@/composables/useNotifications'
import { useWatches } from '@/composables/useWatches'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { describeNotification, type NotificationDisplayContext } from '@/lib/notifications'
import type { ApiNotification } from '@/lib/api'
import { formatCount } from '@/lib/formatCount'
import { relativeTime } from '@/lib/utils'

const PAGE_SIZE = 10

const router = useRouter()
const { myGroups, discoverableGroups } = useAruna()
const {
  available,
  unreadCount,
  unreadDisplay,
  items,
  nextCursor,
  listLoading,
  loadingMore,
  listError,
  moreError,
  marking,
  fetchUnread,
  loadNotifications,
  loadMore,
  markRead,
  markAllRead,
} = useNotifications()

const { available: watchesAvailable } = useWatches()
const { shown } = usePortalFeatures()

const open = ref(false)

const realmNodes = useRealmNodes()
const ctx: NotificationDisplayContext = {
  groupName: (id) =>
    myGroups.value.find((g) => g.id === id)?.name ??
    discoverableGroups.value.find((g) => g.id === id)?.name,
  nodeName: (id) => realmNodes.nodeById(id)?.label,
}

const rows = computed(() => items.value.map((n) => ({ n, display: describeNotification(n, ctx) })))

// Pages of the rows read so far; a page past them reads the next cursor page first.
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(items.value.length / PAGE_SIZE)))
const pageRows = computed(() => rows.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE))
const hasNext = computed(() => page.value < pageCount.value || Boolean(nextCursor.value))
const range = computed(() => {
  const first = (page.value - 1) * PAGE_SIZE + 1
  const last = Math.min(page.value * PAGE_SIZE, items.value.length)
  return `${formatCount(first)}-${formatCount(last)} of ${nextCursor.value ? 'an unknown number' : formatCount(items.value.length)}`
})
// A reload holds only the first cursor page, so a later page may be gone.
watch(pageCount, (count) => {
  if (page.value > count) page.value = count
})

async function turn(next: number) {
  if (next > pageCount.value) await loadMore()
  if (next <= pageCount.value) page.value = next
}
const hasUnread = computed(() => unreadCount.value > 0 || items.value.some((n) => !n.read))

function onOpenChange(value: boolean) {
  open.value = value
  if (value) {
    page.value = 1
    void loadNotifications()
    void fetchUnread()
  }
}

function timeOf(n: ApiNotification): string {
  return relativeTime(new Date(n.created_at_ms).toISOString())
}

// Row select: mark read (fire and forget) and follow the deep link.
function openNotification(n: ApiNotification) {
  void markRead([n.id])
  const { link } = describeNotification(n, ctx)
  open.value = false
  if (link) void router.push(link)
}

// Inline check button: mark read without navigating or closing the menu.
function markOnly(event: Event, n: ApiNotification) {
  event.preventDefault()
  event.stopPropagation()
  void markRead([n.id])
}
</script>

<template>
  <DropdownMenu v-if="available" :open="open" @update:open="onOpenChange">
    <DropdownMenuTrigger as-child>
      <Button
        data-tour="top-bell"
        variant="ghost"
        size="icon"
        class="relative shrink-0"
        :aria-label="unreadDisplay ? `Notifications (${unreadDisplay} unread)` : 'Notifications'"
      >
        <Bell class="h-4 w-4" />
        <span
          v-if="unreadDisplay"
          class="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold leading-none text-primary-foreground"
          >{{ unreadDisplay }}</span
        >
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-96 max-w-[calc(100vw-2rem)] p-0">
      <div class="flex items-center justify-between border-b border-border-subtle px-3 py-2">
        <span class="text-sm font-medium">Notifications</span>
        <Button
          variant="ghost"
          size="sm"
          class="h-7 gap-1 text-xs"
          :disabled="!hasUnread || marking"
          @click="markAllRead"
        >
          <ListChecks class="h-3.5 w-3.5" /> Mark all read
        </Button>
      </div>
      <div class="max-h-[420px] overflow-y-auto">
        <!-- loading (first load only) -->
        <div v-if="listLoading && !items.length" class="space-y-2 p-3">
          <Skeleton class="h-12 w-full" />
          <Skeleton class="h-12 w-full" />
          <Skeleton class="h-12 w-full" />
        </div>
        <!-- error -->
        <div v-else-if="listError" class="p-3">
          <ErrorPanel :message="listError" @retry="loadNotifications" />
        </div>
        <!-- empty -->
        <EmptyState
          v-else-if="!items.length"
          title="You're all caught up"
          description="Notifications about your groups and this realm will appear here."
        />
        <!-- rows -->
        <template v-else>
          <DropdownMenuItem
            v-for="{ n, display } in pageRows"
            :key="n.id"
            class="group items-start gap-3 border-b border-border-subtle px-3 py-2.5 last:border-0"
            @select="openNotification(n)"
          >
            <component :is="display.icon" class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline justify-between gap-2">
                <span
                  class="truncate text-sm"
                  :class="n.read ? 'text-muted-foreground' : 'font-medium text-foreground'"
                >
                  {{ display.title }}
                </span>
                <span class="shrink-0 text-xs text-muted-foreground">{{ timeOf(n) }}</span>
              </div>
              <div v-if="display.detail" class="truncate text-xs text-muted-foreground">{{ display.detail }}</div>
            </div>
            <span v-if="!n.read" class="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-primary" aria-hidden="true" />
            <!--
              Inline mark-as-read: kept always visible via opacity (not hidden/group-hover)
              so touch users can reach it, and given tabindex="-1" so it is not a *tabbable*
              interactive nested inside role=menuitem; the menu stays a single tab stop per
              WAI-ARIA menu semantics. Keyboard/SR users retain two equivalent paths: selecting
              the row marks it read then navigates, and "Mark all read" in the header is a real
              tab stop. Strict-axe fallback (if nested-interactive must be zero): delete this
              button outright. Resolves review 251 F7.
            -->
            <button
              v-if="!n.read"
              tabindex="-1"
              class="mt-0.5 shrink-0 rounded p-0.5 text-muted-foreground opacity-60 hover:text-foreground hover:opacity-100 group-hover:opacity-100"
              aria-label="Mark as read"
              @click="markOnly($event, n)"
            >
              <Check class="h-3.5 w-3.5" />
            </button>
          </DropdownMenuItem>
          <div
            v-if="items.length > PAGE_SIZE || nextCursor"
            class="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs text-muted-foreground"
          >
            <span class="tabular-nums">{{ range }}</span>
            <span v-if="moreError" class="flex items-center gap-2 text-destructive" role="alert">
              The next page could not be read.
              <Button variant="ghost" size="sm" class="h-6 px-2 text-xs" :disabled="loadingMore" @click="turn(page + 1)">Retry</Button>
            </span>
            <Pagination :page="page" :page-count="pageCount" :has-next="hasNext" :disabled="loadingMore" @update:page="turn" />
          </div>
        </template>
      </div>
      <div v-if="watchesAvailable && shown('watches')" class="border-t border-border-subtle">
        <DropdownMenuItem
          class="gap-2 px-3 py-2 text-xs text-muted-foreground"
          @select="router.push({ name: 'settings-watches' })"
        >
          <Eye class="h-3.5 w-3.5" /> Manage watched resources
        </DropdownMenuItem>
      </div>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
