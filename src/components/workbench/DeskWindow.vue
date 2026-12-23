<script setup lang="ts">
// The frame of one window on the Desk: title row to drag by, edges and corners to pull, full screen,
// and the "..." menu that is always visible. The content comes from the window's kind.
import IconTile from '@/components/ui/IconTile.vue'
import { computed, ref, watch } from 'vue'
import { Ellipsis, FileOutput, Maximize2, Minimize2, Move, Scaling, Trash2, Workflow } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuSeparator from '@/components/ui/DropdownMenuSeparator.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import { activeGroupId } from '@/composables/useGroupSelection'
import { cn } from '@/lib/utils'
import { provideDeskWindow } from './frame'
import { INSET, STEP, type Edges, type Rect } from './grid'
import { KINDS } from './kinds'
import { useDeskLayouts } from './layouts'
import type { WindowSpec } from './types'

const props = defineProps<{
  spec: WindowSpec
  /** Where the window shows now, in grid steps. */
  place: Rect
  /** The px place of a held window that follows the pointer at its own size. */
  follow?: { left: number; top: number } | null
  state?: 'held' | 'sizing' | null
  focused: boolean
  fresh?: boolean
  /** On a phone the window fills the width and is neither moved nor sized. */
  fixed?: boolean
  /** The width that is left beside the last whole step, for a window at the right edge. */
  spare?: number
  /** Counts the refreshes of the page; each one runs the window's own Refresh. */
  refreshRevision?: number
}>()
const emit = defineEmits<{
  grab: [event: PointerEvent, mode: 'move' | Edges]
  keys: [mode: 'move' | 'size']
  focus: [on: boolean]
  natural: [px: number | null]
}>()

// Move and Resize start once the menu has closed: while open it takes the focus back, which ends them.
let asked: 'move' | 'size' | null = null
function menuClosed(event: Event) {
  if (!asked) return
  event.preventDefault()
  emit('keys', asked)
  asked = null
}

const desk = useDeskLayouts()
const kind = computed(() => KINDS[props.spec.kind] ?? null)
// A list of runs wears the icon of a run, one of finished runs that of a result.
const icon = computed(() => {
  const expr = props.spec.kind === 'list' ? String((props.spec.settings as { expr?: unknown }).expr ?? '') : ''
  if (!/\bfrom\s+runs\b/i.test(expr)) return kind.value?.icon
  return /state\s*=\s*'Completed'/i.test(expr) ? FileOutput : Workflow
})
const title = computed(() => props.spec.title ?? context.fallback.value ?? kind.value?.name ?? 'Window')
const EDGES: Edges[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

const context = provideDeskWindow({
  spec: computed(() => props.spec),
  groupId: computed(() => activeGroupId.value || null),
  setSettings: (patch) => desk.setSettings(props.spec.id, patch),
  setTitle: (next) => desk.setTitle(props.spec.id, next),
  focused: computed(() => props.focused),
})

// The title row, its line and the borders stand around the content.
const FRAME = 50
watch(() => context.natural.value, (px) => emit('natural', px === null ? null : px + FRAME), { immediate: true })
watch(() => props.refreshRevision, () => context.menu.value.find((action) => action.label === 'Refresh')?.run())

// A window that changes its size does so at once: an eased move with a sudden new width would tear.
const snap = ref(false)
watch(
  () => [props.place.w, props.place.h],
  () => {
    snap.value = true
    requestAnimationFrame(() => (snap.value = false))
  },
)

const style = computed(() => {
  if (props.focused) return {}
  const width = props.place.w * STEP - 2 * INSET + (props.spare ?? 0)
  const height = props.place.h * STEP - 2 * INSET
  const left = props.follow ? props.follow.left : props.place.x * STEP + INSET
  const top = props.follow ? props.follow.top : props.place.y * STEP + INSET
  if (props.fixed) return { left: '0', top: `${top}px`, width: '100%', height: `${height}px` }
  return { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` }
})

const frameClass = computed(() =>
  cn(
    'surface flex min-h-0 min-w-0 flex-col',
    props.focused
      ? 'fixed inset-4 z-[var(--z-modal)] shadow-xl sm:inset-8 sm:right-[calc(2rem+var(--assistant-dock,0px))]'
      : 'absolute transition-[left,top,box-shadow] duration-150 ease-out',
    (props.state || snap.value || props.follow) && 'transition-shadow',
    props.state === 'held' && 'z-[4] opacity-[.97] shadow-xl',
    props.state === 'sizing' && 'z-[3] outline outline-2 -outline-offset-1 outline-chosen-edge',
    props.fresh && 'outline outline-2 outline-offset-2 outline-chosen-edge',
  ),
)

// The title row drags the window, except where a control sits.
function onTitle(event: PointerEvent) {
  if (event.button || props.focused || props.fixed) return
  if ((event.target as Element).closest('button, a, input, textarea, select, [role="menuitem"]')) return
  emit('grab', event, 'move')
}
</script>

<template>
  <div v-if="focused" class="fixed inset-0 z-[var(--z-modal)] bg-black/45" aria-hidden="true" @click="emit('focus', false)" />
  <section
    :class="frameClass"
    :style="style"
    :data-window="spec.id"
    :data-kind="spec.kind"
    :aria-label="title"
    tabindex="-1"
  >
    <header
      class="flex h-12 shrink-0 select-none items-center gap-2.5 overflow-hidden rounded-t-xl border-b border-border-subtle pl-3 pr-2"
      :class="focused || fixed ? 'cursor-default' : state === 'held' ? 'cursor-grabbing touch-none' : 'cursor-grab touch-none'"
      @pointerdown="onTitle"
    >
      <IconTile v-if="kind" :icon="context.icon.value ?? icon ?? kind.icon" size="xs" />
      <h2 class="line-clamp-2 min-w-0 font-display text-[15px] font-semibold leading-tight [overflow-wrap:anywhere]" :title="title">{{ title }}</h2>
      <span v-if="context.subtitle.value" class="hidden truncate text-xs text-muted-foreground sm:inline">{{ context.subtitle.value }}</span>
      <span class="grow" />
      <Button v-for="action in context.header.value" :key="action.label" variant="ghost" size="sm" class="shrink-0" @click="action.run">
        <component :is="action.icon" class="size-4" aria-hidden="true" />{{ action.label }}
      </Button>
      <IconButton :label="focused ? 'Leave full screen' : 'Show on the full screen'" @click="emit('focus', !focused)">
        <Minimize2 v-if="focused" class="size-4" /><Maximize2 v-else class="size-4" />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger as-child>
          <Button variant="ghost" size="icon-sm" :aria-label="`Menu of ${title}`"><Ellipsis class="size-4" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" class="w-56 p-1.5" @close-auto-focus="menuClosed">
          <DropdownMenuItem
            v-for="action in context.menu.value"
            :key="action.label"
            class="cursor-pointer gap-2.5"
            :class="action.danger ? 'text-destructive' : undefined"
            @click="action.run"
          >
            <component :is="action.icon" class="size-4" />{{ action.label }}
          </DropdownMenuItem>
          <DropdownMenuSeparator v-if="context.menu.value.length" />
          <template v-if="!focused && !fixed">
            <DropdownMenuItem class="cursor-pointer gap-2.5" @click="asked = 'move'"><Move class="size-4 text-muted-foreground" />Move</DropdownMenuItem>
            <DropdownMenuItem class="cursor-pointer gap-2.5" @click="asked = 'size'"><Scaling class="size-4 text-muted-foreground" />Resize</DropdownMenuItem>
          </template>
          <DropdownMenuItem class="cursor-pointer gap-2.5" @click="emit('focus', !focused)">
            <Minimize2 v-if="focused" class="size-4 text-muted-foreground" /><Maximize2 v-else class="size-4 text-muted-foreground" />
            {{ focused ? 'Leave full screen' : 'Show on the full screen' }}
          </DropdownMenuItem>
          <DropdownMenuItem class="cursor-pointer gap-2.5 text-destructive" @click="desk.removeWindow(spec.id)"><Trash2 class="size-4" />Remove from Desk</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    <div class="min-h-0 flex-1 overflow-auto rounded-b-xl">
      <component :is="kind.component" v-if="kind" />
      <p v-else class="px-4 py-3 text-sm text-muted-foreground">This window comes from a newer portal.</p>
    </div>
    <template v-if="!focused && !fixed">
      <span
        v-for="edge in EDGES"
        :key="edge"
        :class="['desk-edge', `desk-edge-${edge}`]"
        :data-edge="edge"
        aria-hidden="true"
        @pointerdown.prevent="(event: PointerEvent) => !event.button && emit('grab', event, edge)"
      />
      <span class="pointer-events-none absolute bottom-1 right-1 size-2 rounded-br-[3px] border-b-[1.5px] border-r-[1.5px] border-foreground/30" aria-hidden="true" />
    </template>
  </section>
</template>

<style scoped>
.desk-edge { position: absolute; z-index: 2; touch-action: none; }
.desk-edge-n, .desk-edge-s { left: 12px; right: 12px; height: 10px; cursor: ns-resize; }
.desk-edge-n { top: -5px; }
.desk-edge-s { bottom: -5px; }
.desk-edge-e, .desk-edge-w { top: 12px; bottom: 12px; width: 10px; cursor: ew-resize; }
.desk-edge-e { right: -5px; }
.desk-edge-w { left: -5px; }
.desk-edge-ne, .desk-edge-nw, .desk-edge-se, .desk-edge-sw { width: 20px; height: 20px; z-index: 3; }
.desk-edge-ne { top: -5px; right: -5px; cursor: nesw-resize; }
.desk-edge-sw { bottom: -5px; left: -5px; cursor: nesw-resize; }
.desk-edge-nw { top: -5px; left: -5px; cursor: nwse-resize; }
.desk-edge-se { bottom: -5px; right: -5px; cursor: nwse-resize; }
</style>
