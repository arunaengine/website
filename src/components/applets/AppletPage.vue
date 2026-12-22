<script setup lang="ts">
// The live applet as a small picture of its page, below its address. It runs in the frame a Desk
// window uses, but answers no pointer or key: a person opens the applet itself.
import { computed, ref } from 'vue'
import { useElementSize } from '@vueuse/core'
import CopyButton from '@/components/ui/CopyButton.vue'
import { APPLET_SANDBOX } from '@/components/workbench/windows/applet'
import type { Applet } from '@/lib/api/applets'

defineProps<{ applet: Applet; address: string }>()

// The page is laid out as wide as on a laptop, then drawn smaller.
const PAGE = { width: 1200, height: 750 }
const box = ref<HTMLElement | null>(null)
const { width } = useElementSize(box)
const scale = computed(() => (width.value || 1) / PAGE.width)
</script>

<template>
  <div class="overflow-hidden rounded-xl border border-border bg-card shadow-lg" data-applet-page>
    <p class="flex h-10 items-center gap-1 border-b border-border-subtle bg-muted/50 pl-3 pr-1">
      <a :href="address" target="_blank" rel="noopener" class="min-w-0 flex-1 truncate rounded-md border border-border-subtle bg-card px-2.5 py-1 text-center font-mono text-xs leading-4 text-primary hover:underline">{{ applet.host }}</a>
      <CopyButton :value="address" label="Copy the address" />
    </p>
    <div ref="box" class="relative overflow-hidden bg-white" :style="{ height: `${PAGE.height * scale}px` }">
      <iframe
        :src="address"
        :sandbox="APPLET_SANDBOX"
        :title="`${applet.name}, live page`"
        referrerpolicy="no-referrer"
        tabindex="-1"
        class="pointer-events-none absolute left-0 top-0 max-w-none origin-top-left border-0"
        :style="{ width: `${PAGE.width}px`, height: `${PAGE.height}px`, transform: `scale(${scale})` }"
      />
    </div>
  </div>
</template>
