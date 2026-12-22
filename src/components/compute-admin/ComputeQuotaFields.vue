<script setup lang="ts">
// The limits of a group and of each of its runs, one row each, so the same resource stands in the same column.
import AmountField from '@/components/compute-admin/AmountField.vue'
import Input from '@/components/ui/Input.vue'
import { BYTE_UNITS, DURATION_UNITS } from '@/lib/computeAdmin'
import type { ComputeQuotaDraft } from '@/lib/computeAdmin'

const props = defineProps<{ modelValue: ComputeQuotaDraft; disabled?: boolean }>()
const emit = defineEmits<{ (event: 'update:modelValue', value: ComputeQuotaDraft): void }>()

interface Field {
  key: keyof ComputeQuotaDraft
  label: string
  /** The accessible name, which also says whose limit it is. */
  name: string
  units?: ReadonlyArray<{ value: string; label: string }>
}
const ROWS: Array<{ title: string; fields: Field[] }> = [
  { title: 'Per group', fields: [
    { key: 'max_jobs', label: 'Runs', name: 'Max runs' },
    { key: 'max_cpu_cores', label: 'CPU cores', name: 'Max CPU cores' },
    { key: 'max_ram_bytes', label: 'RAM', name: 'Max RAM', units: BYTE_UNITS },
    { key: 'max_disk_bytes', label: 'Disk', name: 'Max disk', units: BYTE_UNITS },
  ] },
  { title: 'Per run', fields: [
    { key: 'max_job_walltime_ms', label: 'Time limit', name: 'Max run time', units: DURATION_UNITS },
    { key: 'max_job_cpu_cores', label: 'CPU cores', name: 'Max run CPU cores' },
    { key: 'max_job_ram_bytes', label: 'RAM', name: 'Max run RAM', units: BYTE_UNITS },
    { key: 'max_job_disk_bytes', label: 'Disk', name: 'Max run disk', units: BYTE_UNITS },
  ] },
]

function update(key: keyof ComputeQuotaDraft, value: unknown) {
  emit('update:modelValue', { ...props.modelValue, [key]: value })
}
</script>

<template>
  <div class="divide-y divide-border-subtle">
    <div v-for="row in ROWS" :key="row.title" class="grid gap-x-4 gap-y-3 p-5 xl:grid-cols-[5.5rem_minmax(0,1fr)]">
      <p class="text-sm font-medium text-foreground xl:pt-7">{{ row.title }}</p>
      <div class="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-4">
        <div v-for="field in row.fields" :key="field.key" class="min-w-0" :class="field.units ? 'max-sm:col-span-2' : ''">
          <p class="mb-1 type-label">{{ field.label }}</p>
          <AmountField
            v-if="field.units"
            :model-value="(modelValue[field.key] as { value: string | number; unit: string })"
            :units="[...field.units]"
            :label="field.name"
            placeholder="No limit"
            :disabled="disabled"
            @update:model-value="update(field.key, $event)"
          />
          <Input
            v-else
            :model-value="(modelValue[field.key] as string | number)"
            type="number"
            min="0"
            step="1"
            placeholder="No limit"
            :aria-label="field.name"
            :disabled="disabled"
            @update:model-value="update(field.key, $event)"
          />
        </div>
      </div>
    </div>
  </div>
</template>
