<script setup lang="ts">
// The app's single detail-view idiom: a large centered modal used by object
// previews and the run and system job detail views (side sheets are retired).
// The header and footer stay put; the default slot is the only scroller, so the
// close button never sits on top of a scrollbar.
import { DialogDescription, DialogTitle } from 'radix-vue'
import { Comment, computed, h, useSlots, type VNode } from 'vue'
import Dialog from './Dialog.vue'
import DialogClose from './DialogClose.vue'
import DialogContent from './DialogContent.vue'
import { cn } from '@/lib/utils'
import { buttonVariants } from './button'
import { X } from '@lucide/vue'

/** `contentClass` only carries layering; `fit` lets a short view take only the height it needs; `iconActions` keeps actions without a word beside the close button on phones. */
const props = defineProps<{ open: boolean; contentClass?: string; fit?: boolean; iconActions?: boolean }>()
/** `closed` comes when the dialog has left the page and the focus returns to where it was. */
const emit = defineEmits<{ (e: 'update:open', v: boolean): void; (e: 'closed'): void }>()

function focusSelf(event: Event) {
  event.preventDefault()
  ;(event.target as HTMLElement | null)?.focus?.()
}

// The header's heading names the dialog and the line under it describes it, for screen readers,
// unless the caller marks its own. The marks go on the caller's elements, so nothing looks different.
const slots = useSlots()
const named = (nodes: unknown, name: string): boolean =>
  Array.isArray(nodes) && nodes.some((node: VNode) => (node.type as { __name?: string; name?: string })?.__name === name
    || (node.type as { name?: string })?.name === name || named(node.children, name))
function Header() {
  const nodes = slots.header?.() ?? []
  const shown = nodes.filter((node) => node.type !== Comment)
  const title = shown.find((node) => node.type === 'h2') ?? shown.find((node) => named([node], 'DialogTitle'))
  const line = title && shown[shown.indexOf(title) + 1]?.type === 'p' && !named(nodes, 'DialogDescription') ? shown[shown.indexOf(title) + 1] : null
  const markTitle = title?.type === 'h2' && !named(nodes, 'DialogTitle')
  return nodes.map((node) => node === title && markTitle ? h(DialogTitle, { asChild: true }, () => node)
    : node === line ? h(DialogDescription, { asChild: true }, () => node) : node)
}

const classes = computed(() => cn(
  'flex w-[calc(100%-2rem)] max-w-6xl flex-col gap-0 overflow-hidden bg-background p-0 [--dialog-surface:hsl(var(--background))] dark:bg-[#17171b] dark:[--card:240_7%_12.5%] dark:[--dialog-surface:#17171b] sm:w-[92vw]',
  props.fit ? 'max-h-[88dvh]' : 'h-[88dvh]',
  props.contentClass,
))
</script>

<template>
  <Dialog :open="open" @update:open="(v) => emit('update:open', v)">
    <!-- Focus goes to the dialog itself on open, so no button shows a focus ring unasked. -->
    <DialogContent hide-close :class="classes" @open-auto-focus="focusSelf" @close-auto-focus="emit('closed')">
      <!-- On a phone the actions stand below the title as equal buttons, so the name keeps its room. -->
      <div class="flex shrink-0 items-start justify-between gap-2 border-b border-tone-quiet-edge py-4 pl-5 pr-4 max-sm:flex-wrap sm:pl-6">
        <div class="dialog-head min-w-0 flex-1 pr-1" :class="iconActions ? '' : 'max-sm:basis-[calc(100%-3rem)]'"><Header /></div>
        <div v-if="$slots.actions" class="flex flex-wrap items-center justify-end gap-2" :class="iconActions ? '' : 'max-sm:order-last max-sm:w-full max-sm:pt-1 max-sm:[&>*]:flex-1'"><slot name="actions" /></div>
        <DialogClose :class="cn(buttonVariants({ variant: 'outline', size: 'icon-sm' }), 'shrink-0')" aria-label="Close">
          <X class="size-4" />
        </DialogClose>
      </div>

      <div class="scrollbar-thin min-h-0 flex-1 overflow-y-auto p-5 sm:px-6"><slot /></div>

      <div v-if="$slots.footer" class="shrink-0 border-t border-tone-quiet-edge px-5 py-3 sm:px-6"><slot name="footer" /></div>
    </DialogContent>
  </Dialog>
</template>
