<script setup lang="ts">
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '@/components/ui/DropdownMenuLabel.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuSub from '@/components/ui/DropdownMenuSub.vue'
import DropdownMenuSubTrigger from '@/components/ui/DropdownMenuSubTrigger.vue'
import DropdownMenuSubContent from '@/components/ui/DropdownMenuSubContent.vue'
import CopyButton from '@/components/ui/CopyButton.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import RealmPicker from '@/components/federation/RealmPicker.vue'
import type { VerifiedRealm } from '@/lib/federation/descriptor'
import { useAruna } from '@/composables/useAruna'
import { useLocalPicker } from '@/composables/usePicker'
import { useRealm } from '@/composables/useRealm'
import { activeGroupId, setActiveGroup } from '@/composables/useGroupSelection'
import { isDesktop } from '@/lib/desktop'
import { truncateMiddle } from '@/lib/utils'
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { ArrowLeftRight, Check, ChevronsUpDown, Globe2, Users } from '@lucide/vue'

const { currentUser, myGroups } = useAruna()
const { realm, realmDisplayName, realmId, activeRealmId, accessibleRealms, myMemberships, setRealm } = useRealm()

const activeGroup = computed(() => myGroups.value.find((group) => group.id === activeGroupId.value))
// A long membership list is searched and paged, so the menu never renders every group.
const groupPicker = useLocalPicker(myGroups, (group) => `${group.name} ${group.id}`)
const longGroups = computed(() => myGroups.value.length > 10)

// Without a membership the chip is the realm alone, so the bar keeps a context.
const hasGroups = computed(() => Boolean(currentUser.value) && myGroups.value.length > 0)

// Another realm is another portal: opening it leaves this one, and its session stays there.
// The desktop never leaves the app, and an enrolled computer cannot change its realm.
const desktop = isDesktop()
const pickerOpen = ref(false)
function openRealm(target: VerifiedRealm) {
  pickerOpen.value = false
  window.location.assign(target.portalUrl)
}

function roleOf(id: string) {
  return myMemberships.value.find((m) => m.realmId === id)?.role
}
</script>

<template>
  <DropdownMenu>
    <DropdownMenuTrigger as-child>
      <button
        data-tour="context-switcher"
        class="inline-flex h-9 min-w-0 items-center gap-2 rounded-md border border-border bg-card px-2 text-left text-sm shadow-sm transition-colors hover:border-primary/40"
        aria-label="Switch group or realm"
      >
        <span
          class="grid h-6 w-6 shrink-0 place-items-center rounded text-white"
          :style="{ backgroundColor: realm.color }"
        >
          <Globe2 class="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <!-- The realm name and short id stay visible next to the group; a phone keeps the name only. -->
        <span class="flex min-w-0 flex-col leading-none">
          <span
            class="flex max-w-28 gap-1 text-xs font-semibold leading-none text-muted-foreground sm:max-w-40"
            :title="realmId"
          >
            <span class="min-w-0 truncate">{{ hasGroups ? realmDisplayName : 'Realm' }}</span>
            <span class="shrink-0" :class="hasGroups ? 'max-sm:hidden' : ''">{{ hasGroups ? `· ${realmId.slice(0, 8)}` : realmId.slice(0, 8) }}</span>
          </span>
          <span
            class="mt-0.5 max-w-28 truncate text-[13px] font-semibold leading-none text-foreground sm:max-w-40"
            :title="hasGroups ? activeGroupId : realmId"
          >
            {{ hasGroups ? activeGroup?.name || activeGroupId : realmDisplayName }}
          </span>
        </span>
        <ChevronsUpDown class="ml-0.5 hidden h-3.5 w-3.5 shrink-0 text-muted-foreground sm:block" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="w-72">
      <template v-if="hasGroups">
        <DropdownMenuLabel>Switch group</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <div v-if="longGroups" class="space-y-1 px-2 py-1.5" @keydown.stop>
          <input
            v-model="groupPicker.query.value"
            type="search"
            class="h-8 w-full rounded-md border border-input bg-field px-2 text-xs shadow-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder="Find a group"
            aria-label="Find a group"
          />
          <div class="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span class="tabular-nums">{{ groupPicker.total.value ? `Page ${groupPicker.page.value} of ${groupPicker.pages.value}` : 'No group matches' }}</span>
            <span v-if="groupPicker.pages.value > 1" class="flex gap-1">
              <button type="button" class="rounded border border-border px-1.5 disabled:opacity-40" :disabled="!groupPicker.hasPrevious.value" @click="groupPicker.previousPage()">Previous</button>
              <button type="button" class="rounded border border-border px-1.5 disabled:opacity-40" :disabled="!groupPicker.hasNext.value" @click="groupPicker.nextPage()">Next</button>
            </span>
          </div>
        </div>
        <DropdownMenuItem
          v-for="group in longGroups ? groupPicker.items.value : myGroups"
          :key="group.id"
          @click="setActiveGroup(group.id)"
          class="flex items-start gap-3"
        >
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-medium text-foreground">{{ group.name }}</div>
            <div class="truncate font-mono text-xs text-muted-foreground" :title="group.id">
              {{ truncateMiddle(group.id, 12, 8) }}
            </div>
          </div>
          <Check v-if="group.id === activeGroupId" class="mt-1 h-3.5 w-3.5 shrink-0 text-primary" />
        </DropdownMenuItem>
        <DropdownMenuSeparator />
      </template>
      <DropdownMenuLabel v-else>Active realm</DropdownMenuLabel>

      <!-- The realm changes far less often than the group, so it sits one level down. -->
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>
          <span class="flex min-w-0 items-center gap-2">
            <Globe2 class="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span class="truncate">Realm: {{ realmDisplayName }}</span>
          </span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent class="w-72">
          <DropdownMenuLabel>Switch realm</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            v-for="r in accessibleRealms"
            :key="r.id"
            @click="setRealm(r.id)"
            class="flex items-start gap-3"
          >
            <Globe2 class="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <div class="flex items-center gap-2">
                <span class="truncate text-sm font-medium text-foreground">{{ r.name }}</span>
                <span
                  v-if="roleOf(r.id)"
                  class="shrink-0 rounded bg-muted px-1.5 text-xs text-muted-foreground"
                >
                  {{ roleOf(r.id)?.replace('realm-', '') }}
                </span>
              </div>
              <div class="truncate font-mono text-xs text-muted-foreground" :title="r.id">
                {{ truncateMiddle(r.id, 12, 8) }}
              </div>
            </div>
            <Check v-if="r.id === activeRealmId" class="mt-1 h-3.5 w-3.5 shrink-0 text-primary" />
          </DropdownMenuItem>
          <DropdownMenuItem v-if="!desktop" class="flex items-center gap-2" @click="pickerOpen = true">
            <ArrowLeftRight class="h-3.5 w-3.5 text-muted-foreground" /> Other realms
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <div class="flex items-center gap-1.5 px-2 py-1.5">
            <span class="text-xs text-muted-foreground">Realm id</span>
            <code
              class="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted-foreground"
              :title="realmId"
            >
              {{ realmId }}
            </code>
            <CopyButton :value="realmId" label="Copy realm id" />
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuLabel class="text-xs font-normal text-muted-foreground">
            The portal scopes every view (data, groups, datasets, query) to the selected realm.
          </DropdownMenuLabel>
        </DropdownMenuSubContent>
      </DropdownMenuSub>

      <template v-if="hasGroups">
        <DropdownMenuSeparator />
        <div class="flex items-center gap-1.5 px-2 py-1.5">
          <span class="text-xs text-muted-foreground">Group id</span>
          <code
            class="min-w-0 flex-1 truncate text-right font-mono text-xs text-muted-foreground"
            :title="activeGroupId"
          >
            {{ activeGroupId }}
          </code>
          <CopyButton :value="activeGroupId" label="Copy group id" />
        </div>
      </template>
      <template v-if="currentUser">
        <DropdownMenuSeparator />
        <DropdownMenuItem as-child>
          <RouterLink :to="{ name: 'groups' }" class="flex w-full items-center gap-2">
            <Users class="h-3.5 w-3.5 text-muted-foreground" /> Manage groups
          </RouterLink>
        </DropdownMenuItem>
      </template>
    </DropdownMenuContent>
  </DropdownMenu>
  <Dialog v-model:open="pickerOpen">
    <DialogContent class="max-h-[85vh] max-w-xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Switch realm</DialogTitle>
        <DialogDescription>Each realm opens in its own portal.</DialogDescription>
      </DialogHeader>
      <RealmPicker v-if="pickerOpen" :exclude-realm-id="realmId" @pick="openRealm" />
    </DialogContent>
  </Dialog>
</template>
