<script setup lang="ts">
// The frame every card of the chat shares: the icon of its kind, its title, one gray fact and its
// buttons in a row, then the content without a frame of its own. A card with a `large` slot opens in
// a centered dialog, above the assistant where the card is inside its panel. A `quiet` card is a part
// of the written answer, such as a table or code: only a slim line with its title and buttons.
import { computed, inject, ref, watch, type Component } from 'vue'
import { routeLocationKey } from 'vue-router'
import Button from '@/components/ui/Button.vue'
import DetailDialog from '@/components/ui/DetailDialog.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconTile, { type TileTone } from '@/components/ui/IconTile.vue'
import PageTile from '@/components/ui/PageTile.vue'
import { Maximize2 } from '@lucide/vue'

withDefaults(defineProps<{ icon: Component; title: string; meta?: string; tone?: TileTone; quiet?: boolean }>(), { meta: undefined, tone: undefined })

const root = ref<HTMLElement | null>(null)
const open = ref(false)
const raised = ref(false)

function enlarge() {
  raised.value = Boolean(root.value?.closest('[data-assistant-layer]'))
  open.value = true
}

// A link inside the large view leads to another page, where the dialog has nothing to stand over.
const route = inject(routeLocationKey, null)
const place = computed(() => route?.fullPath ?? '')
watch(place, () => (open.value = false))

defineExpose({ enlarge })
</script>

<template>
  <section ref="root" class="surface @container overflow-hidden text-[13px] leading-[18px]" :aria-label="title">
    <header class="flex items-center gap-2.5 pl-3" :class="[quiet ? 'min-h-9 bg-muted/40 py-0.5' : 'min-h-11 py-2', !$slots.actions && !$slots.large ? 'pr-3' : quiet ? 'pr-1.5' : 'pr-2']">
      <p v-if="quiet" class="min-w-0 flex-1 truncate type-label">{{ title }}</p>
      <template v-else>
        <IconTile :icon="icon" :tone="tone" size="xs" />
        <p class="min-w-0 flex-1 break-words font-display text-sm font-semibold leading-5 text-foreground"><slot name="title">{{ title }}</slot></p>
      </template>
      <span v-if="meta" class="max-w-[45%] shrink-0 truncate text-xs tabular-nums text-muted-foreground" :title="meta">{{ meta }}</span>
      <div v-if="$slots.actions || $slots.large" class="flex shrink-0 items-center gap-0.5">
        <slot name="actions" />
        <Button v-if="$slots.large" variant="ghost" size="icon-sm" class="size-7 text-muted-foreground" aria-label="Open large" title="Open large" @click="enlarge"><Maximize2 class="size-3.5" /></Button>
      </div>
    </header>
    <div v-if="$slots.default" class="border-t border-border-subtle"><slot /></div>
    <footer v-if="$slots.footer" class="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle px-3 py-2"><slot name="footer" /></footer>
    <!-- The assistant floats above every dialog, so a dialog of its own dims it like the page. -->
    <Teleport v-if="open && raised" to="body"><div class="pointer-events-auto fixed inset-0 z-[var(--z-assistant-modal)] bg-black/50 backdrop-blur-sm" aria-hidden="true" /></Teleport>
    <DetailDialog v-if="open" :open="open" fit :content-class="raised ? 'z-[var(--z-assistant-modal)]' : ''" @update:open="(value: boolean) => (open = value)">
      <template #header>
        <div class="flex items-center gap-3">
          <PageTile class="sm:size-10!"><component :is="icon" class="size-5" aria-hidden="true" /></PageTile>
          <div class="min-w-0">
            <DialogTitle>{{ title }}</DialogTitle>
            <DialogDescription :class="meta ? '' : 'sr-only'">{{ meta ?? 'Large view' }}</DialogDescription>
          </div>
        </div>
      </template>
      <template v-if="$slots['large-actions']" #actions><slot name="large-actions" /></template>
      <div class="text-[13px] leading-[18px]" data-large><slot name="large" /></div>
    </DetailDialog>
  </section>
</template>
