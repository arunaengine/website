<script setup lang="ts">
// The settings of an element window: "Configure" opens a small panel at the window with the source, its
// conditions and the kind's fields, and the window shows each choice at once; "All settings" opens the
// dialog with a preview. A window that is moved or sized closes its panel.
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { PopoverAnchor, PopoverContent, PopoverPortal, PopoverRoot } from 'radix-vue'
import Button from '@/components/ui/Button.vue'
import { insideFloatingLayer } from '@/components/ui/layers'
import ElementSettings from '../ElementSettings.vue'
import { KINDS } from '../kinds'
import type { ElementWindow } from '../element'
import SettingsDialog from './SettingsDialog.vue'
import { Sparkles } from '@lucide/vue'
import { assistantAvailable } from '@/composables/assistantState'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { askAbout } from '../bridge'

const props = defineProps<{ element: ElementWindow }>()

const marker = ref<HTMLElement | null>(null)
const anchor = computed(() => (marker.value?.closest('[data-window]') as HTMLElement | null) ?? null)
const name = computed(() => props.element.win.spec.value.title ?? KINDS[props.element.kind].name)

// The assistant button: the chat opens with this element and a ready instruction; nothing is sent.
const { shown } = usePortalFeatures()
const asks = computed(() => assistantAvailable.value && shown('assistant'))
function ask() {
  props.element.finish()
  props.element.dialog.value = false
  void askAbout(props.element.win.spec.value)
}

/** About the height of the panel with one condition, in px. */
const ROOM = 460
// The place and size of the window when the panel opened; a change closes the panel.
let watcher: MutationObserver | null = null
const placeOf = (node: HTMLElement) => [node.style.left, node.style.top, node.style.width, node.style.height].join()
watch(() => props.element.panel.value, (open) => {
  watcher?.disconnect()
  watcher = null
  const node = anchor.value
  if (!open || !node || typeof MutationObserver === 'undefined') return
  // With no room above or below the window, the page first scrolls the window up, so the panel fits under it.
  const box = node.getBoundingClientRect()
  if (window.innerHeight - box.bottom < ROOM && box.top < ROOM) window.scrollBy({ top: box.top - 72 })
  const before = placeOf(node)
  watcher = new MutationObserver(() => {
    if (placeOf(node) !== before) props.element.finish()
  })
  watcher.observe(node, { attributes: true, attributeFilter: ['style', 'class'] })
})
onBeforeUnmount(() => watcher?.disconnect())

// A list of a Select floats outside the panel, and the window itself is the panel's preview. The panel
// closes on Escape and a click outside; a focus move does not close it (the closing menu takes focus).
function keepOpen(event: Event) {
  const target = (event as CustomEvent<{ originalEvent?: Event }>).detail?.originalEvent?.target
  if (insideFloatingLayer(event) || (target instanceof Node && anchor.value?.contains(target))) event.preventDefault()
}
</script>

<template>
  <span ref="marker" class="hidden" aria-hidden="true" />
  <PopoverRoot :open="element.panel.value" @update:open="(open: boolean) => !open && element.finish()">
    <PopoverAnchor v-if="anchor" :element="anchor" />
    <PopoverPortal>
      <PopoverContent
        side="bottom"
        align="start"
        :side-offset="6"
        :collision-padding="16"
        class="z-50 grid max-h-[var(--radix-popover-content-available-height)] w-[30rem] max-w-[calc(100vw-2rem)] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto rounded-md border bg-popover p-4 text-popover-foreground shadow-md [overflow-wrap:anywhere]"
        :aria-label="`Configure ${name}`"
        data-configure
        @pointer-down-outside="keepOpen"
        @focus-outside="(event: Event) => event.preventDefault()"
      >
        <ElementSettings
          compact
          :kind="element.kind"
          :settings="element.settings.value"
          :title="element.win.spec.value.title"
          :group-id="element.win.groupId.value"
          @update:settings="element.change"
        />
        <div class="flex flex-wrap items-center gap-2 border-t pt-3">
          <Button size="sm" data-done @click="element.finish()">Done</Button>
          <Button v-if="element.changed.value" size="sm" variant="outline" data-revert @click="element.revert()">Undo changes</Button>
          <Button size="sm" variant="ghost" class="ml-auto text-primary" data-all @click="element.allSettings()">All settings</Button>
          <Button v-if="asks" size="sm" variant="ghost" class="text-primary" data-ask @click="ask"><Sparkles class="size-4" aria-hidden="true" />Ask the assistant</Button>
        </div>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
  <SettingsDialog
    v-model:open="element.dialog.value"
    :kind="element.kind"
    :settings="element.settings.value"
    :title="element.win.spec.value.title"
    :group-id="element.win.groupId.value"
    :ask="asks"
    @save="element.save"
    @ask="ask"
  />
</template>
