<script setup lang="ts">
// How to cite the dataset: one line from its authors, year, title, publisher and DOI or address.
import { ref, watch } from 'vue'
import { Check, Copy, Quote } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import { copyToClipboard, urlSegments } from '@/lib/utils'

const props = defineProps<{ open: boolean; citation: string }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const copied = ref(false)
watch(() => [props.open, props.citation], () => (copied.value = false))
async function copy() {
  await copyToClipboard(props.citation)
  copied.value = true
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Quote">Cite dataset</DialogTitle>
        <DialogDescription class="sr-only">Built from the dataset's metadata.</DialogDescription>
      </DialogHeader>
      <blockquote class="rounded-lg bg-muted px-4 py-3 text-sm leading-6 text-foreground [overflow-wrap:anywhere]"><template v-for="(part, index) in urlSegments(citation)" :key="index"><wbr v-if="index" />{{ part }}</template></blockquote>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Close</Button></DialogClose>
        <Button @click="copy">
          <Check v-if="copied" class="h-4 w-4" /><Copy v-else class="h-4 w-4" />
          <span aria-live="polite">{{ copied ? 'Copied' : 'Copy citation' }}</span>
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
