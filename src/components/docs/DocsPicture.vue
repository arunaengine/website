<script setup lang="ts">
// A picture of the portal in a guide, at its own size where the page has the room. It opens in the
// centered viewer; on a phone the viewer shows it at a size people can read and lets them move it.
import { ref } from 'vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'

defineProps<{ src: string; alt: string; title: string; caption?: string }>()
defineEmits<{ (e: 'lost'): void }>()
const open = ref(false)
</script>

<template>
  <figure>
    <button type="button" class="block max-w-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`Enlarge the picture: ${alt}`" title="Enlarge" @click="open = true">
      <img :src="src" :alt="alt" class="max-w-full rounded-lg border border-border [aspect-ratio:auto_16/10]" @error="$emit('lost')" />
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
