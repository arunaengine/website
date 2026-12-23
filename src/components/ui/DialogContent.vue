<script setup lang="ts">
import {
  DialogClose,
  DialogContent,
  DialogOverlay,
  DialogPortal,
  type DialogContentProps,
  useForwardPropsEmits,
} from 'radix-vue'
import { computed } from 'vue'
import { X } from '@lucide/vue'
import { allowAssistantFocus, insideFloatingLayer } from '@/components/ui/layers'
import { cn } from '@/lib/utils'
import { buttonVariants } from './button'

const props = defineProps<DialogContentProps & { class?: string; hideClose?: boolean }>()
const emits = defineEmits<{
  (e: 'closeAutoFocus', event: Event): void
  (e: 'escapeKeyDown', event: KeyboardEvent): void
  (e: 'pointerDownOutside', event: Event): void
  (e: 'focusOutside', event: Event): void
  (e: 'interactOutside', event: Event): void
  (e: 'openAutoFocus', event: Event): void
}>()
// Attributes such as an id belong on the dialog itself, not on the portal around it.
defineOptions({ inheritAttrs: false })
const forwarded = useForwardPropsEmits(props, emits)
// Dialogs never hide information: long values wrap and truncated text (outside buttons) wraps too.
// They stand in the middle of the page, or of what the assistant window in its corner leaves of it.
const classes = computed(() =>
  cn(
    'fixed inset-0 right-[var(--assistant-beside,0px)] z-[var(--z-modal)] m-auto grid h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem-var(--assistant-beside,0px))] max-w-2xl grid-cols-[minmax(0,1fr)] gap-5 overflow-auto rounded-xl border bg-background p-[var(--dialog-pad)] shadow-xl [--dialog-pad:1.25rem] sm:[--dialog-pad:1.5rem] outline-none duration-200 [--dialog-surface:hsl(var(--background))] dark:bg-[#17171b] dark:[--card:240_7%_12.5%] dark:[--dialog-surface:#17171b] [overflow-wrap:anywhere] [&_.truncate:not(button_*)]:whitespace-normal data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95',
    props.class,
  ),
)

// A dialog that lays out its own header and scroller passes p-0 and keeps its own lines.
const padded = computed(() => !/(^|\s)p-0(\s|$)/.test(props.class ?? ''))

function keepOpen(event: Event) {
  if (insideFloatingLayer(event)) event.preventDefault()
}

allowAssistantFocus()
</script>

<template>
  <DialogPortal>
    <DialogOverlay
      class="fixed inset-0 z-[var(--z-modal)] bg-black/50 backdrop-blur-sm data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0"
    />
    <DialogContent
      v-bind="{ ...forwarded, ...$attrs }"
      :data-dialog-panel="padded || undefined"
      :class="classes"
      @pointer-down-outside="keepOpen"
      @focus-outside="keepOpen"
    >
      <slot />
      <DialogClose
        v-if="!hideClose"
        :class="cn(buttonVariants({ variant: 'outline', size: 'icon-sm' }), 'absolute right-4 top-4')"
        aria-label="Close"
      >
        <X class="size-4" />
      </DialogClose>
    </DialogContent>
  </DialogPortal>
</template>
