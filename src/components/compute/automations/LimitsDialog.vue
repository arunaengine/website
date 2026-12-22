<script setup lang="ts">
// The limits of a workflow that starts by itself: a ready set, or each limit set on its own in
// four groups. Empty keeps the node's default; looser limits widen it, so it waits for approval.
import { computed, ref, watch } from 'vue'
import Input from '@/components/ui/Input.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Select from '@/components/ui/Select.vue'
import type { AutomationLimits, EffectiveLimits, LimitKey } from '@/lib/api/automations'
import { BLANK_LIMITS, LIMIT_GROUPS, limitHelp, limitProblem, READY_SETS, readySet, type LimitField } from '@/lib/automations/limits'
import { GIB, HOUR_MS, numberOf } from './fields'
import PartDialog from './PartDialog.vue'
import { CalendarClock, Cpu, Gauge, Hourglass, Layers } from '@lucide/vue'

const props = defineProps<{ open: boolean; limits: AutomationLimits; effective: EffectiveLimits | null; editable: boolean }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'apply', limits: AutomationLimits): void }>()

const ICONS = { often: CalendarClock, once: Layers, use: Cpu, time: Hourglass }
const BYTE_UNITS = [{ value: String(GIB), label: 'GiB' }, { value: String(GIB * 1024), label: 'TiB' }]
const TIME_UNITS = [{ value: String(HOUR_MS / 60), label: 'minutes' }, { value: String(HOUR_MS), label: 'hours' }]
const OWN_SET = 'own'

const draft = ref<Record<LimitKey, number | null>>({ ...BLANK_LIMITS })
const units = ref<Partial<Record<LimitKey, number>>>({})
const tried = ref(false)
watch(() => props.open, (open) => {
  if (!open) return
  const { effective: _effective, ...rest } = props.limits
  draft.value = { ...BLANK_LIMITS, ...rest } as Record<LimitKey, number | null>
  units.value = {
    bytes_per_day: draft.value.bytes_per_day && draft.value.bytes_per_day % (GIB * 1024) === 0 ? GIB * 1024 : GIB,
    ram_bytes: GIB,
    walltime_ms: draft.value.walltime_ms && draft.value.walltime_ms % HOUR_MS !== 0 ? HOUR_MS / 60 : HOUR_MS,
  }
  tried.value = false
}, { immediate: true })

const setKey = computed(() => readySet(draft.value)?.key ?? OWN_SET)
const SETS = [...READY_SETS.map((set) => ({ value: set.key, label: set.name })), { value: OWN_SET, label: 'Set each one yourself' }]
const setLine = computed(() => READY_SETS.find((set) => set.key === setKey.value)?.line ?? 'Fill in only what should differ from the node\'s defaults.')

function chooseSet(key: string) {
  const set = READY_SETS.find((entry) => entry.key === key)
  if (set) draft.value = { ...set.limits }
}

const unitOf = (field: LimitField) => units.value[field.key] ?? 1
const shown = (field: LimitField) => {
  const value = draft.value[field.key]
  return value == null ? '' : field.unit === 'count' ? value : Math.round((value / unitOf(field)) * 100) / 100
}
function setValue(field: LimitField, text: string | number) {
  const value = numberOf(text)
  draft.value = { ...draft.value, [field.key]: value === null ? null : field.unit === 'count' ? value : Math.round(value * unitOf(field)) }
}
function setUnit(field: LimitField, unit: string) {
  units.value = { ...units.value, [field.key]: Number(unit) }
}

const problem = computed(() => {
  for (const group of LIMIT_GROUPS) for (const field of group.fields) {
    const value = draft.value[field.key]
    const found = value == null ? null : limitProblem(field, value)
    if (found) return found
  }
  return null
})

function apply() {
  tried.value = true
  if (problem.value) return
  emit('apply', { ...draft.value })
  emit('update:open', false)
}
</script>

<template>
  <PartDialog
    :open="open"
    title="Limits"
    :icon="Gauge"
    description="Looser limits widen what it may do, so an approved workflow then waits for approval."
    :primary="editable ? 'Done' : null"
    :problem="tried ? problem : null"
    wide
    @update:open="(value: boolean) => emit('update:open', value)"
    @primary="apply"
  >
    <div class="space-y-1">
      <p class="text-xs font-medium text-foreground">Ready sets</p>
      <OptionToggle v-if="editable" :model-value="setKey" :options="SETS" aria-label="Ready sets" @update:model-value="chooseSet" />
      <p class="text-xs text-muted-foreground">{{ setLine }}</p>
    </div>
    <fieldset :disabled="!editable" class="space-y-4">
      <p class="text-xs text-muted-foreground">An empty field takes the node's default.</p>
      <section v-for="group in LIMIT_GROUPS" :key="group.key" class="space-y-2 border-t border-border-subtle pt-3">
        <h3 class="flex items-center gap-2 text-sm font-semibold text-foreground"><component :is="ICONS[group.key]" class="size-4" aria-hidden="true" />{{ group.title }}</h3>
        <p class="text-xs text-muted-foreground">{{ group.help }}</p>
        <div class="grid gap-3 sm:grid-cols-3">
          <div v-for="field in group.fields" :key="field.key" class="space-y-1 text-xs font-medium text-foreground">
            <label :for="`limit-${field.key}`">{{ field.label }}</label>
            <div class="flex items-center gap-2">
              <Input :id="`limit-${field.key}`" type="number" min="0" :placeholder="field.key === 'cpu_cores' || field.key === 'ram_bytes' || field.key === 'walltime_ms' ? 'No limit' : 'Default'" :model-value="shown(field)" @update:model-value="(value: string | number) => setValue(field, value)" />
              <span v-if="field.unit === 'count' && field.noun" class="whitespace-nowrap text-xs font-normal text-muted-foreground">{{ field.noun }}</span>
              <Select v-else-if="field.unit === 'bytes'" class="w-24" :model-value="String(unitOf(field))" :options="BYTE_UNITS" :aria-label="`Unit of ${field.label}`" @update:model-value="(value: string) => setUnit(field, value)" />
              <Select v-else-if="field.unit === 'time'" class="w-28" :model-value="String(unitOf(field))" :options="TIME_UNITS" :aria-label="`Unit of ${field.label}`" @update:model-value="(value: string) => setUnit(field, value)" />
            </div>
            <p v-if="limitHelp(field, effective) || field.note" class="font-normal text-muted-foreground">{{ [limitHelp(field, effective), field.note].filter(Boolean).join(' ') }}</p>
          </div>
        </div>
      </section>
    </fieldset>
    <p class="text-xs text-muted-foreground">Starts and runs at once that you set show in Conditions.</p>
  </PartDialog>
</template>
