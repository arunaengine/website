<script setup lang="ts">
// Copies or saves what a large card shows. A failure is told beside the buttons.
import { ref } from 'vue'
import Button from '@/components/ui/Button.vue'
import DropdownMenu from '@/components/ui/DropdownMenu.vue'
import DropdownMenuContent from '@/components/ui/DropdownMenuContent.vue'
import DropdownMenuItem from '@/components/ui/DropdownMenuItem.vue'
import DropdownMenuTrigger from '@/components/ui/DropdownMenuTrigger.vue'
import { errorMessage } from '@/lib/utils'
import { Check, ChevronDown, Copy, Download } from '@lucide/vue'

export interface SaveChoice {
  label: string
  run: () => Promise<void> | void
}

const props = defineProps<{ choices: SaveChoice[]; copy?: () => Promise<void> | void; copyLabel?: string }>()

const copied = ref(false)
const failed = ref('')

async function act(run: () => Promise<void> | void): Promise<boolean> {
  failed.value = ''
  try {
    await run()
    return true
  } catch (cause) {
    failed.value = errorMessage(cause)
    return false
  }
}

async function onCopy() {
  if (!props.copy || !(await act(props.copy))) return
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}
</script>

<template>
  <p v-if="failed" role="alert" class="basis-full text-right text-xs text-destructive">{{ failed }}</p>
  <Button v-if="copy" variant="outline" size="sm" :aria-label="copyLabel" :title="copyLabel" data-copy-large @click="onCopy">
    <Check v-if="copied" class="size-3.5 text-status-ok" /><Copy v-else class="size-3.5" /> {{ copied ? 'Copied' : 'Copy' }}
  </Button>
  <!-- Not modal: closing it together with the dialog around it would leave the page without a pointer. -->
  <DropdownMenu v-if="choices.length > 1" :modal="false">
    <DropdownMenuTrigger as-child>
      <Button variant="outline" size="sm"><Download class="size-3.5" /> Save <ChevronDown class="size-3.5 text-muted-foreground" /></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="z-[var(--z-assistant-modal)] min-w-36">
      <DropdownMenuItem v-for="choice in choices" :key="choice.label" class="cursor-pointer" @select="act(choice.run)">{{ choice.label }}</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>
  <Button v-else-if="choices[0]" variant="outline" size="sm" @click="act(choices[0].run)"><Download class="size-3.5" /> {{ choices[0].label }}</Button>
</template>
