<script setup lang="ts">
// The form of one condition: a time window, days, a file name or size, or a limit on starts shown
// as a condition. Time and day conditions are tested against the clock as the node would test them.
import { computed, ref, watch } from 'vue'
import Badge from '@/components/ui/Badge.vue'
import Input from '@/components/ui/Input.vue'
import Select from '@/components/ui/Select.vue'
import type { AutomationCondition, CheckKind, EffectiveLimits, Weekday } from '@/lib/api/automations'
import { conditionProblem, holdsNow } from '@/lib/automations/plan'
import { CONDITION_LINES, CONDITION_NAMES, conditionSummary, DAY_NAMES, DAYS, limitConditionText, type LimitCondition } from '@/lib/automations/words'
import { GIB, MIB, numberOf, ownZone, plainCopy, zoneOptions } from './fields'
import { CONDITION_ICONS } from './icons'
import PartDialog from './PartDialog.vue'
import type { AnyCondition } from './parts'

const props = defineProps<{
  open: boolean
  kind: CheckKind
  condition: AnyCondition | null
  editable: boolean
  /** The other conditions, so a second one of a kind is refused. */
  others: readonly AnyCondition[]
  effective: EffectiveLimits | null
  now: Date
}>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'apply', condition: AnyCondition): void; (e: 'remove'): void }>()

function blank(kind: CheckKind): AnyCondition {
  switch (kind) {
    case 'time_of_day': return { kind, from: '', to: '', zone: ownZone() }
    case 'weekdays': return { kind, days: [], zone: ownZone() }
    case 'file': return { kind }
    case 'starts': return { kind, per: 'day', max: 0 }
    case 'one_at_a_time': return { kind, max: 1 }
  }
}

const draft = ref<AnyCondition>(blank(props.kind))
const units = ref<{ min: number; max: number }>({ min: MIB, max: MIB })
const tried = ref(false)
watch(() => [props.open, props.kind, props.condition] as const, ([open]) => {
  if (!open) return
  draft.value = props.condition ? plainCopy(props.condition) : blank(props.kind)
  const unitOf = (bytes?: number) => (bytes && bytes % GIB === 0 ? GIB : MIB)
  units.value = draft.value.kind === 'file' ? { min: unitOf(draft.value.min_bytes), max: unitOf(draft.value.max_bytes) } : { min: MIB, max: MIB }
  tried.value = false
}, { immediate: true })

const problem = computed(() => conditionProblem(draft.value, props.others))
// A missing time or day is named next to its field, so the form says it once.
const missing = computed(() => {
  const value = draft.value
  if (!tried.value) return { from: null, to: null, days: null }
  return {
    from: value.kind === 'time_of_day' && !value.from ? 'Choose a time.' : null,
    to: value.kind === 'time_of_day' && !value.to ? 'Choose a time.' : null,
    days: value.kind === 'weekdays' && !value.days.length ? 'Choose at least one day.' : null,
  }
})
const test = computed(() => (draft.value.kind === 'time_of_day' || draft.value.kind === 'weekdays') && !problem.value ? holdsNow(draft.value, props.now) : null)
const sentence = computed(() => {
  if (problem.value) return 'Fill in the fields to see the sentence.'
  const condition = draft.value
  return `${condition.kind === 'starts' || condition.kind === 'one_at_a_time' ? limitConditionText(condition) : conditionSummary(condition, props.now)}.`
})
const SIZE_UNITS = [{ value: String(MIB), label: 'MiB' }, { value: String(GIB), label: 'GiB' }]
const PER = [{ value: 'day', label: 'Day' }, { value: 'hour', label: 'Hour' }]

function patch(values: Record<string, unknown>) {
  draft.value = { ...draft.value, ...values } as AnyCondition
}

function toggleDay(day: Weekday) {
  if (draft.value.kind !== 'weekdays') return
  const days = draft.value.days
  patch({ days: DAYS.filter((entry) => (entry === day ? !days.includes(day) : days.includes(entry))) })
}

function setSize(key: 'min_bytes' | 'max_bytes', text: string | number, unit: number) {
  const value = numberOf(text)
  patch({ [key]: value === null ? undefined : Math.round(value * unit) })
}

const sizeText = (bytes: number | undefined, unit: number) => (bytes == null ? '' : String(bytes / unit))

function apply() {
  tried.value = true
  if (problem.value) return
  const condition = draft.value
  const clean = condition.kind === 'file'
    ? Object.fromEntries(Object.entries(condition).filter(([, value]) => value !== undefined && value !== '' && value !== null)) as AnyCondition
    : condition
  emit('apply', clean)
  emit('update:open', false)
}

const startsHelp = computed(() => props.effective
  ? `Without it the node allows ${props.effective.per_hour} starts per hour and ${props.effective.per_day} per day.`
  : 'Without it the node\'s default applies.')
</script>

<template>
  <PartDialog
    :open="open"
    :title="CONDITION_NAMES[kind]"
    :icon="CONDITION_ICONS[kind]"
    :description="`${CONDITION_LINES[kind]}.`"
    :primary="editable ? (condition ? 'Done' : 'Add') : null"
    :problem="tried && !missing.from && !missing.to && !missing.days ? problem : null"
    :removable="Boolean(condition)"
    remove-label="Remove condition"
    @update:open="(value: boolean) => emit('update:open', value)"
    @primary="apply"
    @remove="emit('remove'); emit('update:open', false)"
  >
    <fieldset :disabled="!editable" class="space-y-3">
      <template v-if="draft.kind === 'time_of_day'">
        <p class="text-xs text-muted-foreground">A start at the To time no longer goes ahead. From after To spans midnight.</p>
        <div class="grid gap-3 sm:grid-cols-3">
          <label class="space-y-1 text-xs font-medium text-foreground">
            From<Input type="time" :model-value="draft.from" aria-label="From" @update:model-value="(value: string | number) => patch({ from: String(value) })" />
            <span v-if="missing.from" class="block font-normal text-destructive" data-field-problem>{{ missing.from }}</span>
          </label>
          <label class="space-y-1 text-xs font-medium text-foreground">
            To<Input type="time" :model-value="draft.to" aria-label="To" @update:model-value="(value: string | number) => patch({ to: String(value) })" />
            <span v-if="missing.to" class="block font-normal text-destructive" data-field-problem>{{ missing.to }}</span>
          </label>
          <label class="space-y-1 text-xs font-medium text-foreground">Time zone<Select :model-value="draft.zone" :options="zoneOptions(draft.zone)" aria-label="Time zone" @update:model-value="(value: string) => patch({ zone: value })" /></label>
        </div>
      </template>

      <template v-else-if="draft.kind === 'weekdays'">
        <p class="text-xs text-muted-foreground">A start on another day is skipped and kept with the reason.</p>
        <div class="flex flex-wrap gap-x-4 gap-y-1">
          <label v-for="day in DAYS" :key="day" class="flex items-center gap-1.5 text-xs text-foreground">
            <input type="checkbox" :checked="draft.days.includes(day)" @change="toggleDay(day)" />{{ DAY_NAMES[day] }}
          </label>
        </div>
        <p v-if="missing.days" class="text-xs text-destructive" data-field-problem>{{ missing.days }}</p>
        <label class="block max-w-xs space-y-1 text-xs font-medium text-foreground">Time zone<Select :model-value="draft.zone" :options="zoneOptions(draft.zone)" aria-label="Time zone" @update:model-value="(value: string) => patch({ zone: value })" /></label>
      </template>

      <template v-else-if="draft.kind === 'file'">
        <p class="text-xs text-muted-foreground">It checks the file of a File upload trigger. Other starts have no file, so it does not apply to them.</p>
        <label class="block space-y-1 text-xs font-medium text-foreground">
          Name matches<Input :model-value="draft.pattern ?? ''" placeholder="*.fastq.gz" @update:model-value="(value: string | number) => patch({ pattern: String(value) || undefined })" />
          <span class="block font-normal text-muted-foreground">Empty takes every name. * stands for any text.</span>
        </label>
        <div class="grid gap-3 sm:grid-cols-2">
          <div class="space-y-1 text-xs font-medium text-foreground">
            At least
            <div class="flex gap-2">
              <Input type="number" min="0" aria-label="At least" placeholder="No limit" :model-value="sizeText(draft.min_bytes, units.min)" @update:model-value="(value: string | number) => setSize('min_bytes', value, units.min)" />
              <Select class="w-24" :model-value="String(units.min)" :options="SIZE_UNITS" aria-label="Unit of at least" @update:model-value="(value: string) => (units = { ...units, min: Number(value) })" />
            </div>
          </div>
          <div class="space-y-1 text-xs font-medium text-foreground">
            At most
            <div class="flex gap-2">
              <Input type="number" min="0" aria-label="At most" placeholder="No limit" :model-value="sizeText(draft.max_bytes, units.max)" @update:model-value="(value: string | number) => setSize('max_bytes', value, units.max)" />
              <Select class="w-24" :model-value="String(units.max)" :options="SIZE_UNITS" aria-label="Unit of at most" @update:model-value="(value: string) => (units = { ...units, max: Number(value) })" />
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="draft.kind === 'starts'">
        <div class="grid gap-3 sm:grid-cols-2">
          <label class="space-y-1 text-xs font-medium text-foreground">At most, starts<Input type="number" min="1" :model-value="draft.max || ''" @update:model-value="(value: string | number) => patch({ max: numberOf(value) ?? 0 })" /></label>
          <label class="space-y-1 text-xs font-medium text-foreground">Per<Select :model-value="draft.per" :options="PER" aria-label="Per" @update:model-value="(value: string) => patch({ per: value })" /></label>
        </div>
        <p class="text-xs text-muted-foreground">{{ startsHelp }} A start beyond it is kept as an event until someone starts it.</p>
      </template>

      <p v-else class="text-xs text-muted-foreground">No new start while a run is still going. A start meanwhile is skipped and kept with the reason.</p>
    </fieldset>

    <div class="flex flex-wrap items-center gap-2 text-xs text-foreground">
      <span data-sentence>{{ sentence }}</span>
      <Badge v-if="test" :variant="test.held ? 'success' : 'warn'" size="sm">{{ test.held ? 'Holds now' : 'Does not hold now' }}</Badge>
      <span v-if="test" class="text-muted-foreground">{{ test.why }}</span>
    </div>
  </PartDialog>
</template>
