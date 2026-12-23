<script setup lang="ts">
// The assistant window over the page: it opens from the corner of the round button, is moved by its
// head and sized at its edges, or stands docked beside the page. On a phone it fills the screen. The
// tool loop runs here in the browser; the node only serves the tools and proxies the provider.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { CornerRightDown, Ellipsis, Maximize2, Move, PanelRight, Pencil, PictureInPicture2, Scaling, X } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import IconButton from '@/components/ui/IconButton.vue'
import AssistantChat from '@/components/assistant/AssistantChat.vue'
import AssistantChatTabs from '@/components/assistant/AssistantChatTabs.vue'
import { dockedOpen } from '@/composables/assistantState'
import { useAssistantChat } from '@/composables/useAssistantChat'
import { useAssistantWindow } from '@/composables/useAssistantWindow'
import { shortcutName } from '@/lib/shortcut'
import type { Edge } from '@/lib/assistant/windowPlace'

const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']

const router = useRouter()
const { hidePanel, closePanel, seeds } = useAssistantChat()
// A docked window that comes back after a reload leaves the focus to the page.
const restored = dockedOpen()
const { phone, dockable, docked, place, dockWidth, moved, held, keyed, setDocked, resetPlace, pull, startKeys, endKeys, pressKey, stepDock } = useAssistantWindow()

const root = ref<HTMLElement | null>(null)
const head = ref<{ rename: () => void } | null>(null)
const chat = ref<{ focus: () => void } | null>(null)

const floating = computed(() => !phone.value && !docked.value)
const style = computed(() => {
  if (phone.value) return {}
  if (docked.value) return { width: `${dockWidth.value}px` }
  const { right, bottom, width, height } = place.value
  return { right: `${right}px`, bottom: `${bottom}px`, width: `${width}px`, height: `${height}px` }
})
const keyHint = computed(() => `${keyed.value === 'move' ? 'Move' : 'Resize'} with the arrow keys. Shift takes bigger steps. Enter keeps it, Escape puts it back.`)

// The same conversation continues on the page; the window steps aside.
function openPage() {
  hidePanel()
  void router.push({ name: 'assistant' })
}

// What takes the focus starts once the menu has closed: while it is open it takes the focus back.
let asked: (() => void) | null = null
function menuClosed(event: Event) {
  if (!asked) return
  event.preventDefault()
  asked()
  asked = null
}
function askKeys(mode: 'move' | 'size') {
  asked = () => {
    startKeys(mode)
    root.value?.focus({ preventScroll: true })
  }
}

// The head moves the window, except where a control sits.
function onHead(event: PointerEvent) {
  if (!floating.value || (event.target as Element).closest('button, a, input, [role="menuitem"]')) return
  pull(event, 'move')
}

// A page that asks something while the window is open leaves its text there, ready to send.
watch(seeds, () => chat.value?.focus())

// Escape belongs first to what lies open: a menu, a list, a dialog, a field with a use of its own.
let layered = false
function anyLayer(): boolean {
  return [...document.querySelectorAll('[data-dismissable-layer], [role="alertdialog"], [role="dialog"]:not([data-assistant-layer])')].some((layer) => !layer.querySelector('[role="tooltip"]'))
}
function onKeyFirst(event: KeyboardEvent) {
  layered = event.key === 'Escape' && anyLayer()
  if (!pressKey(event)) return
  event.preventDefault()
  event.stopImmediatePropagation()
}
function onKeyLast(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || layered) return
  const at = document.activeElement
  if (at && at !== document.body && at.id !== 'main-content' && !at.closest('[data-assistant-layer]')) return
  closePanel()
}

onMounted(() => {
  window.addEventListener('keydown', onKeyFirst, true)
  window.addEventListener('keydown', onKeyLast)
  if (restored) return
  // On a phone the message box would bring up the keyboard over the ways to begin.
  void nextTick(() => (phone.value ? root.value?.focus({ preventScroll: true }) : chat.value?.focus()))
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyFirst, true)
  window.removeEventListener('keydown', onKeyLast)
})
</script>

<template>
  <!-- Above the modal layer, and clickable again while a modal has switched
       body pointer events off; the marker keeps a click here from dismissing
       the dialog underneath, and `aria-live` keeps it from being hidden. -->
  <section
    ref="root"
    data-assistant-layer
    :data-assistant-place="phone ? 'phone' : docked ? 'docked' : 'floating'"
    role="dialog"
    aria-label="Aruna assistant"
    aria-live="off"
    tabindex="-1"
    class="pointer-events-auto fixed z-[var(--z-assistant)] flex flex-col bg-card outline-none"
    :class="[
      floating ? 'origin-bottom-right rounded-xl border border-border shadow-xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95' : '',
      docked ? 'inset-y-0 right-0 border-l border-border' : '',
      phone ? 'inset-0' : '',
      held ? 'select-none' : '',
      keyed ? 'outline-2! -outline-offset-1 outline-chosen-edge' : '',
    ]"
    :style="style"
    @focusout="(event: FocusEvent) => keyed && !root?.contains(event.relatedTarget as Node | null) && endKeys()"
  >
    <AssistantChatTabs
      ref="head"
      raised
      :tall="!floating"
      :class="floating ? ['touch-none select-none', held === 'move' ? 'cursor-grabbing' : 'cursor-grab'] : ''"
      @pointerdown="onHead"
    >
      <template #end>
        <IconButton v-if="dockable && !phone" :label="docked ? 'Float over the page' : 'Dock to the right side'" class="shrink-0" @click="setDocked(!docked)">
          <component :is="docked ? PictureInPicture2 : PanelRight" class="size-4" />
        </IconButton>
        <IconButton v-if="!phone" label="Open the full page" class="shrink-0" @click="openPage"><Maximize2 class="size-4" /></IconButton>
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Assistant menu" title="Assistant menu"><Ellipsis class="size-4" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" class="z-[var(--z-assistant-modal)]" @close-auto-focus="menuClosed">
            <DropdownMenuItem @select="asked = () => head?.rename()"><Pencil class="size-4 text-muted-foreground" /> Rename chat</DropdownMenuItem>
            <DropdownMenuItem v-if="phone" @select="openPage"><Maximize2 class="size-4 text-muted-foreground" /> Open the full page</DropdownMenuItem>
            <template v-if="floating">
              <DropdownMenuItem @select="askKeys('move')"><Move class="size-4 text-muted-foreground" /> Move</DropdownMenuItem>
              <DropdownMenuItem @select="askKeys('size')"><Scaling class="size-4 text-muted-foreground" /> Resize</DropdownMenuItem>
              <DropdownMenuItem v-if="moved" @select="resetPlace"><CornerRightDown class="size-4 text-muted-foreground" /> Back to the corner</DropdownMenuItem>
            </template>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon-sm" class="shrink-0" aria-label="Close the assistant" :title="`Close (${shortcutName('J')})`" @click="closePanel"><X class="size-4" /></Button>
      </template>
    </AssistantChatTabs>

    <AssistantChat ref="chat" raised class="overflow-hidden rounded-b-xl" />

    <template v-if="floating">
      <span v-for="edge in EDGES" :key="edge" :class="['window-edge', `window-edge-${edge}`]" :data-edge="edge" aria-hidden="true" @pointerdown.prevent="(event: PointerEvent) => pull(event, edge)" />
      <span class="pointer-events-none absolute left-1.5 top-1.5 size-2 rounded-tl-[6px] border-l-[1.5px] border-t-[1.5px] border-foreground/30" aria-hidden="true" />
    </template>
    <div
      v-else-if="docked"
      role="separator"
      aria-orientation="vertical"
      aria-label="Width of the assistant"
      :aria-valuenow="dockWidth"
      tabindex="0"
      data-edge="dock"
      class="absolute inset-y-0 -left-1.5 w-3 cursor-ew-resize touch-none outline-none after:absolute after:inset-y-0 after:left-[5px] after:w-0.5 hover:after:bg-chosen-edge focus-visible:after:bg-chosen-edge"
      :class="held === 'dock' ? 'after:bg-chosen-edge' : ''"
      @pointerdown.prevent="(event: PointerEvent) => pull(event, 'dock')"
      @keydown="stepDock"
    />
    <p v-if="keyed" role="status" class="absolute inset-x-3 top-14 z-10 rounded-lg border border-border bg-popover px-3 py-2 text-[13px] leading-5 text-popover-foreground shadow-lg">{{ keyHint }}</p>
  </section>
</template>

<style scoped>
.window-edge { position: absolute; z-index: 2; touch-action: none; }
.window-edge-n, .window-edge-s { left: 12px; right: 12px; height: 10px; cursor: ns-resize; }
.window-edge-n { top: -6px; }
.window-edge-s { bottom: -6px; }
.window-edge-e, .window-edge-w { top: 12px; bottom: 12px; width: 10px; cursor: ew-resize; }
.window-edge-e { right: -6px; }
.window-edge-w { left: -6px; }
.window-edge-ne, .window-edge-nw, .window-edge-se, .window-edge-sw { width: 18px; height: 18px; z-index: 3; }
.window-edge-ne { top: -6px; right: -6px; cursor: nesw-resize; }
.window-edge-sw { bottom: -6px; left: -6px; cursor: nesw-resize; }
.window-edge-nw { top: -6px; left: -6px; cursor: nwse-resize; }
.window-edge-se { bottom: -6px; right: -6px; cursor: nwse-resize; }
</style>
