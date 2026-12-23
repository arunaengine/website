<script setup lang="ts">
// The two optional limits of an S3 bucket: a number of files and a size.
import { computed, useId } from 'vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import { draftProblem, SIZE_UNITS, type LimitDraft } from '@/lib/bucketLimits'

const props = defineProps<{ modelValue: LimitDraft }>()
const emit = defineEmits<{ (e: 'update:modelValue', value: LimitDraft): void; (e: 'focus'): void }>()

const uid = useId()
const problem = computed(() => draftProblem(props.modelValue))
const wrong = (part: 'files' | 'size') => (problem.value?.includes(part) ? 'error' : undefined)
const change = (part: Partial<LimitDraft>) => emit('update:modelValue', { ...props.modelValue, ...part })
</script>

<template>
  <div>
    <div class="grid gap-3 sm:grid-cols-2">
      <div>
        <label class="text-xs font-medium text-foreground" :for="`${uid}-files`">Files</label>
        <Input :id="`${uid}-files`" class="mt-1" inputmode="numeric" placeholder="No limit" :model-value="modelValue.files" :invalid="wrong('files')" @focus="emit('focus')" @update:model-value="(value: string | number) => change({ files: String(value) })" />
      </div>
      <div>
        <label class="text-xs font-medium text-foreground" :for="`${uid}-size`">Size</label>
        <div class="mt-1 flex gap-2">
          <Input :id="`${uid}-size`" class="min-w-0 flex-1" inputmode="decimal" placeholder="No limit" :model-value="modelValue.size" :invalid="wrong('size')" @focus="emit('focus')" @update:model-value="(value: string | number) => change({ size: String(value) })" />
          <Select class="w-24 shrink-0" :model-value="modelValue.unit" :options="SIZE_UNITS" aria-label="Unit of the size" @update:model-value="(unit: string) => change({ unit })" />
        </div>
      </div>
    </div>
    <p v-if="problem" class="mt-1 text-xs text-destructive">{{ problem }}</p>
  </div>
</template>
