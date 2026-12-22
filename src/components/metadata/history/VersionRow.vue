<script setup lang="ts">
// One version in the list. The row opens what changed in it; the menu holds
// the rarer actions. Write actions only show for writers.
import { computed } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconTile from '@/components/ui/IconTile.vue'
import Tooltip from '@/components/ui/Tooltip.vue'
import { RouterLink } from 'vue-router'
import { isArunaUserId } from '@/lib/identifiers'
import type { DatasetVersion } from '@/lib/api'
import { shortVersion, VERSION_COLUMNS } from '@/lib/versions'
import { formatDateTime, relativeTime } from '@/lib/utils'
import { FileJson, GitCompare, GitMerge, History, MoreHorizontal, Tag, X, GitFork } from '@lucide/vue'

const props = defineProps<{ version: DatasetVersion; author: string; canWrite: boolean; /** The version the dataset shows now. */ current?: boolean }>()
const emit = defineEmits<{
  (e: 'open'): void
  (e: 'compare'): void
  (e: 'crate'): void
  (e: 'tag'): void
  (e: 'branch'): void
  (e: 'untag', name: string): void
}>()

const merge = computed(() => props.version.parents.length > 1)
const mergeTitle = computed(() => `Merge of ${props.version.parents.map(shortVersion).join(' and ')}`)
// The node names the first version after the dataset, which the page already does.
const first = computed(() => !props.version.parents.length && Boolean(props.version.metadata_event_id) && props.version.message.startsWith('Create '))
const message = computed(() => (first.value ? 'Created dataset' : props.version.message || 'No message'))
const absolute = computed(() => formatDateTime(props.version.created_at))
</script>

<template>
  <!-- Date, change, author and version in the columns of the list; a phone keeps each with its word. -->
  <li class="grid items-center gap-x-4 gap-y-0.5 px-5 py-3 hover:bg-muted/30" :class="VERSION_COLUMNS">
    <IconTile :icon="merge ? GitMerge : History" size="sm" class="max-sm:self-start" />
    <Tooltip :label="relativeTime(version.created_at)">
      <span class="text-[13px] tabular-nums text-muted-foreground max-sm:hidden">{{ absolute }}</span>
    </Tooltip>
    <div class="min-w-0">
      <div class="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5">
        <button
          type="button"
          class="max-w-full text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          @click="emit('open')"
        >
          <span class="[overflow-wrap:anywhere]">{{ message }}</span>
        </button>
        <Badge v-if="current" variant="secondary" size="sm">Current</Badge>
        <Badge v-for="name in version.tags" :key="name" variant="outline" size="sm" class="font-mono">{{ name }}</Badge>
      </div>
      <p class="flex flex-wrap items-center gap-x-3 text-[13px] leading-[18px] text-muted-foreground empty:hidden">
        <span v-if="merge">{{ mergeTitle }}</span>
        <span v-if="version.metadata_event_id && !first">Metadata edit</span>
        <span v-if="version.signed">Signed, not verified</span>
        <span class="sm:hidden">Author: {{ author }}</span>
        <span class="sm:hidden">Version: <span class="font-mono text-xs">{{ shortVersion(version.version) }}</span></span>
        <span class="tabular-nums sm:hidden">{{ absolute }}</span>
      </p>
    </div>
    <span class="min-w-0 truncate text-[13px] text-muted-foreground max-sm:hidden">
      <RouterLink v-if="isArunaUserId(version.author.user_id)" :to="{ name: 'user', params: { id: version.author.user_id } }" class="hover:text-foreground hover:underline">{{ author }}</RouterLink>
      <template v-else>{{ author }}</template>
    </span>
    <span class="font-mono text-xs text-muted-foreground max-sm:hidden">{{ shortVersion(version.version) }}</span>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button variant="ghost" size="icon-sm" class="shrink-0 text-muted-foreground max-sm:self-start" :aria-label="`Actions for ${shortVersion(version.version)}`" :title="`Actions for ${shortVersion(version.version)}`">
          <MoreHorizontal class="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem class="cursor-pointer" @select="emit('compare')"><GitCompare class="h-4 w-4" /> Compare with current version</DropdownMenuItem>
        <DropdownMenuItem class="cursor-pointer" @select="emit('crate')"><FileJson class="h-4 w-4" /> View RO-Crate</DropdownMenuItem>
        <template v-if="canWrite">
          <DropdownMenuSeparator />
          <DropdownMenuItem class="cursor-pointer" @select="emit('tag')"><Tag class="h-4 w-4" /> Create tag</DropdownMenuItem>
          <DropdownMenuItem class="cursor-pointer" @select="emit('branch')"><GitFork class="h-4 w-4" /> Create branch here</DropdownMenuItem>
          <DropdownMenuItem
            v-for="name in version.tags"
            :key="name"
            class="cursor-pointer text-destructive focus:text-destructive"
            @select="emit('untag', name)"
          >
            <X class="h-4 w-4" /> Remove tag {{ name }}
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenu>
  </li>
</template>
