<script setup lang="ts">
// The name of the S3 bucket each new bucket gets: free text before and after the bucket's own name,
// which stands between them as a fixed part. The node stores it as one template with {bucket}.
import { computed } from 'vue'

const props = defineProps<{ modelValue: string; invalid?: boolean }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: string): void; (e: 'focus'): void }>()

const BUCKET = '{bucket}'
const parts = computed(() => {
  const at = props.modelValue.indexOf(BUCKET)
  return at < 0 ? { before: props.modelValue, after: '' } : { before: props.modelValue.slice(0, at), after: props.modelValue.slice(at + BUCKET.length) }
})
const textOf = (event: Event) => (event.target as HTMLInputElement).value
const FIELD = 'h-full min-w-0 bg-transparent font-mono text-sm focus:outline-none'
</script>

<template>
  <div class="flex h-9 items-center gap-1 rounded-md border bg-field px-3 shadow-sm focus-within:border-ring focus-within:ring-2 focus-within:ring-ring" :class="invalid ? 'border-destructive' : 'border-input'">
    <input :value="parts.before" :size="Math.max(parts.before.length, 1)" :class="[FIELD, '[field-sizing:content]']" aria-label="Before the bucket name" autocomplete="off" spellcheck="false" @focus="emit('focus')" @input="(event) => emit('update:modelValue', `${textOf(event)}${BUCKET}${parts.after}`)" />
    <span class="chip shrink-0 whitespace-nowrap">bucket name</span>
    <input :value="parts.after" size="4" :class="[FIELD, 'flex-1']" aria-label="After the bucket name" autocomplete="off" spellcheck="false" @focus="emit('focus')" @input="(event) => emit('update:modelValue', `${parts.before}${BUCKET}${textOf(event)}`)" />
  </div>
</template>
