<script setup lang="ts">
// A picture of the portal in a guide, at its own size where the page has the room. A phone shows the
// cut of one card at a size people can read, and the whole picture where no cut was taken. The
// centered viewer always holds the whole picture.
import { ref, watch } from 'vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'

const props = defineProps<{ src: string; phone?: string; alt: string; title: string; caption?: string }>()
const emit = defineEmits<{ (e: 'lost'): void }>()
const open = ref(false)
const uncut = ref(false)
watch(() => props.phone, () => (uncut.value = false))
function failed(event: Event) {
  const shown = (event.target as HTMLImageElement | null)?.currentSrc ?? ''
  if (props.phone && !uncut.value && shown.endsWith(props.phone)) uncut.value = true
  else emit('lost')
}
</script>

<template>
  <figure>
    <button type="button" class="block max-w-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`Enlarge the picture: ${alt}`" title="Enlarge" @click="open = true">
      <picture>
        <source v-if="phone && !uncut" media="(max-width: 639px)" :srcset="phone" />
        <img :src="src" :alt="alt" class="max-w-full rounded-lg border border-border [aspect-ratio:auto_16/10] max-sm:w-full" @error="failed" />
      </picture>
    </button>
    <figcaption v-if="caption" class="mt-1.5 text-xs leading-relaxed text-muted-foreground">{{ caption }}</figcaption>
    <Dialog v-model:open="open">
      <DialogContent class="max-w-[80rem]">
        <DialogHeader>
          <DialogTitle>{{ title }}</DialogTitle>
          <DialogDescription>{{ caption ?? alt }}</DialogDescription>
        </DialogHeader>
        <div class="overflow-x-auto rounded-lg border border-border"><img :src="src" :alt="alt" class="mx-auto max-w-none sm:max-w-full" /></div>
      </DialogContent>
    </Dialog>
  </figure>
</template>
