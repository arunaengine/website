<script setup lang="ts">
import { ref, watch } from 'vue'
import ExternalLink from '@/components/ui/ExternalLink.vue'
import type { PresentedField, PresentedValue } from '@/lib/cratePresenter'
import { truncateMiddle } from '@/lib/utils'

// Aligned label/value ledger for presented fields. Every row carries its
// machine term in its tooltip; hrefs render only through ExternalLink.
const props = defineProps<{ fields: PresentedField[] }>()
const emit = defineEmits<{ (e: 'jump', id: string): void }>()

// Expansion is keyed by property identity, not array identity: a poll refresh
// rebuilds the field array and must not collapse what the reader opened.
const expanded = ref(new Set<string>())
watch(
  () => props.fields,
  (fields) => {
    const live = new Set(fields.flatMap((field) => field.values.map((_, i) => valueKey(field, i))))
    for (const key of expanded.value) if (!live.has(key)) expanded.value.delete(key)
  },
)

function valueKey(field: PresentedField, index: number): string {
  return `${field.id}@${index}`
}

function toggle(key: string): void {
  if (expanded.value.has(key)) expanded.value.delete(key)
  else expanded.value.add(key)
}

function chips(field: PresentedField): boolean {
  return field.values.length > 1 && field.values.every((value) => !value.long)
}

function plainTitle(value: PresentedValue): string | undefined {
  return value.title && value.title !== value.text ? value.title : undefined
}

// A long link keeps its start and end; the tooltip holds all of it.
const shortLink = (text: string) => truncateMiddle(text, 48, 24)
</script>

<template>
  <dl class="text-sm">
    <div
      v-for="field in fields"
      :key="field.id"
      class="mb-3 last:mb-0 sm:mb-0 sm:grid sm:grid-cols-[minmax(10rem,14rem)_minmax(0,1fr)] sm:gap-x-6 sm:py-1.5"
    >
      <!-- The raw property name and its term stay in the tooltip, not next to the label. -->
      <dt class="mb-0.5 flex flex-wrap items-baseline gap-x-1.5 sm:mb-0 sm:pt-px" :title="[field.description, field.termUri ?? field.key].filter(Boolean).join('\n')">
        <span :class="field.profiled ? 'text-foreground/80' : 'text-muted-foreground'">{{ field.label }}</span>
      </dt>
      <dd class="min-w-0">
        <div v-if="chips(field)" class="flex flex-wrap gap-1.5">
          <template v-for="(value, i) in field.values" :key="i">
            <button
              v-if="value.jumpId"
              type="button"
              class="chip text-primary hover:border-primary/40"
              :title="plainTitle(value)"
              @click="emit('jump', value.jumpId)"
            >{{ value.text }}</button>
            <ExternalLink v-else-if="value.href" :href="value.href" :label="value.text" class="chip text-primary" :title="plainTitle(value)" />
            <span v-else class="chip text-foreground/80" :title="plainTitle(value)">{{ value.text }}</span>
          </template>
        </div>
        <template v-else>
          <div v-for="(value, i) in field.values" :key="i" class="min-w-0">
            <button
              v-if="value.jumpId"
              type="button"
              class="max-w-full truncate text-left text-primary hover:underline"
              :title="plainTitle(value)"
              @click="emit('jump', value.jumpId)"
            >{{ value.text }}</button>
            <ExternalLink
              v-else-if="value.href"
              :href="value.href"
              :label="shortLink(value.text)"
              class="max-w-full truncate"
              :title="plainTitle(value) ?? (shortLink(value.text) === value.text ? undefined : value.text)"
            />
            <template v-else-if="value.long">
              <p class="whitespace-pre-wrap leading-relaxed text-foreground/85" :class="expanded.has(valueKey(field, i)) ? '' : 'line-clamp-3'">{{ value.text }}</p>
              <button
                type="button"
                class="mt-0.5 text-xs font-medium text-primary hover:underline"
                @click="toggle(valueKey(field, i))"
              >{{ expanded.has(valueKey(field, i)) ? 'Show less' : 'Show more' }}</button>
            </template>
            <span v-else class="break-words text-foreground/90" :title="plainTitle(value)">{{ value.text }}</span>
          </div>
        </template>
      </dd>
    </div>
  </dl>
</template>
