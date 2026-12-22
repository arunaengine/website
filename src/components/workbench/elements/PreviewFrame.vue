<script setup lang="ts">
// The preview of an element while its settings change: the window's own content in a frame of the
// window's look, so the preview and the window on the Desk can never say different things.
import { computed } from 'vue'
import { provideDeskWindow } from '../frame'
import { KINDS } from '../kinds'
import type { WindowKind, WindowSpec } from '../types'
import type { ElementSettings } from '../element'

const props = defineProps<{ kind: WindowKind; settings: ElementSettings; title: string | null; groupId: string | null }>()
const emit = defineEmits<{ settings: [patch: Record<string, unknown>]; title: [title: string | null] }>()

const spec = computed<WindowSpec>(() => {
  const [w, h] = KINDS[props.kind].size
  return { id: 'preview', kind: props.kind, title: props.title, x: 0, y: 0, w, h, settings: props.settings }
})
const context = provideDeskWindow({
  spec,
  groupId: computed(() => props.groupId),
  setSettings: (patch) => emit('settings', patch),
  setTitle: (title) => emit('title', title),
  focused: computed(() => false),
})
const name = computed(() => props.title ?? context.fallback.value ?? KINDS[props.kind].name)
</script>

<template>
  <section class="surface flex min-w-0 flex-col" :aria-label="`Preview of ${name}`" data-preview>
    <header class="flex h-[46px] shrink-0 items-center gap-2 overflow-hidden rounded-t-xl pl-4 pr-2">
      <component :is="KINDS[kind].icon" class="size-[17px] shrink-0 text-primary" aria-hidden="true" />
      <h2 class="min-w-0 truncate font-display text-[15px] font-semibold leading-tight">{{ name }}</h2>
    </header>
    <div class="min-w-0 rounded-b-xl">
      <component :is="KINDS[kind].component" />
    </div>
  </section>
</template>
