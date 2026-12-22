<script setup lang="ts">
// Self-gating launcher: opens the assistant with a seeded question the viewer
// can edit or send, never spending a call on click. Hidden until a provider is
// configured, so callers drop it in without their own guard.
import { Sparkles } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import IconButton from '@/components/ui/IconButton.vue'
import type { ButtonVariants } from '@/components/ui/button'
import { assistantAvailable } from '@/composables/assistantState'
import { cn } from '@/lib/utils'

const props = withDefaults(
  defineProps<{
    prompt: string
    /** What the question is about; a different one opens a new chat. */
    subject?: string
    label?: string
    iconOnly?: boolean
    size?: 'sm' | 'default'
    variant?: ButtonVariants['variant']
    class?: string
  }>(),
  {
    subject: undefined,
    label: 'Assistant',
    iconOnly: false,
    size: 'sm',
    variant: 'outline',
    class: undefined,
  },
)

// Lazy so the chat module stays out of every host view's chunk.
function ask() {
  void import('@/composables/useAssistantChat')
    .then(({ useAssistantChat }) => useAssistantChat().openWith(props.prompt, props.subject))
}
</script>

<template>
  <template v-if="assistantAvailable">
    <IconButton
      v-if="iconOnly"
      label="Ask the assistant about this"
      :variant="variant"
      :size="props.size === 'sm' ? 'icon-sm' : 'icon'"
      :class="props.class"
      @click="ask"
    >
      <Sparkles class="size-3.5" />
    </IconButton>
    <Button
      v-else
      :variant="variant"
      :size="props.size"
      :class="cn('px-3.5', props.class)"
      :aria-label="label === 'Assistant' ? 'Ask the assistant about this' : undefined"
      :title="label === 'Assistant' ? 'Ask the assistant about this' : undefined"
      @click="ask"
    >
      <Sparkles class="size-3.5" />{{ label }}
    </Button>
  </template>
</template>
