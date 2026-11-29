<script setup lang="ts">
// The actions of one applet in the list: Open, which opens the applet itself in a new tab, and a
// menu. A further action is one entry in `entries`: a link, an address or a step the list runs.
// `review` puts a Review button on the row, for a waiting applet whose review the person may decide.
import { computed, type Component } from 'vue'
import { RouterLink, type RouteLocationRaw } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import type { Applet } from '@/lib/api/applets'
import { addressOf } from '@/lib/applets/access'
import { mayPause, mayResume, type Access } from '@/lib/applets/rights'
import { copyToClipboard } from '@/lib/utils'
import { AppWindow, ClipboardCheck, Copy, Ellipsis, LayoutDashboard, Pause, Play } from '@lucide/vue'
import type { RowChange } from './hosted'

// `changes` false leaves out Pause and Resume, for a list that only reads the applet.
const props = withDefaults(defineProps<{ applet: Applet; access: Access; workspace: RouteLocationRaw; review?: boolean; changes?: boolean }>(), { changes: true })
const emit = defineEmits<{ (e: 'change', what: RowChange): void; (e: 'copied'): void; (e: 'review'): void }>()

interface Entry {
  key: string
  label: string
  icon: Component
  to?: RouteLocationRaw
  run?: () => void
}

const opens = computed(() => props.applet.serving === 'live')
const entries = computed<Entry[]>(() => [
  { key: 'workspace', label: 'Open the workspace', icon: LayoutDashboard, to: props.workspace },
  ...(props.changes && mayPause(props.applet, props.access) ? [{ key: 'pause', label: 'Pause', icon: Pause, run: () => emit('change', 'pause') }] : []),
  ...(props.changes && mayResume(props.applet, props.access) ? [{ key: 'resume', label: 'Resume', icon: Play, run: () => emit('change', 'resume') }] : []),
  ...(props.applet.lifecycle !== 'taken_down' ? [{ key: 'copy', label: 'Copy the address', icon: Copy, run: () => void copyToClipboard(addressOf(props.applet.host)).then(() => emit('copied')) }] : []),
])
</script>

<template>
  <div class="inline-flex items-center gap-1.5">
    <Button v-if="review" variant="outline" size="sm" :aria-label="`Review ${applet.name}`" data-applet-review @click="emit('review')"><ClipboardCheck class="h-3.5 w-3.5" /> Review</Button>
    <Button v-if="opens" variant="outline" size="sm" as-child>
      <a :href="addressOf(applet.host)" target="_blank" rel="noopener" :aria-label="`Open ${applet.name} in a new tab`" data-applet-open><AppWindow class="h-3.5 w-3.5" /> Open</a>
    </Button>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <Button variant="outline" size="icon" class="h-8 w-8" :title="`Actions for ${applet.name}`" :aria-label="`Actions for ${applet.name}`" data-applet-menu><Ellipsis class="size-3.5" /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <template v-for="entry in entries" :key="entry.key">
          <DropdownMenuItem v-if="entry.to" as-child>
            <RouterLink :to="entry.to"><component :is="entry.icon" class="h-3.5 w-3.5" /> {{ entry.label }}</RouterLink>
          </DropdownMenuItem>
          <DropdownMenuItem v-else :data-applet-action="entry.key" @click="entry.run?.()"><component :is="entry.icon" class="h-3.5 w-3.5" /> {{ entry.label }}</DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenu>
  </div>
</template>
