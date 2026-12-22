<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import Input from '@/components/ui/Input.vue'
import OptionToggle from '@/components/ui/OptionToggle.vue'
import Switch from '@/components/ui/Switch.vue'
import { isLocationPin, locationPins, setLocationPins } from '@/lib/placement'
import type { RealmPlacementStrategy } from '@/lib/api'
import { Check, Plus } from '@lucide/vue'

// Presentational only: no API calls, no flag checks. Emits a fresh config on
// every change and never mutates the prop, so the parent owns dirty tracking.
const props = defineProps<{
  modelValue: RealmPlacementStrategy
  // The realm's known locations (lib/placement.ts knownLocations) feeding the pin chips.
  knownLocations: string[]
  disabled?: boolean
  shardCountLocked?: boolean
}>()
const emit = defineEmits<{ (e: 'update:modelValue', v: RealmPlacementStrategy): void }>()

function update(patch: Partial<RealmPlacementStrategy>) {
  emit('update:modelValue', { ...props.modelValue, ...patch })
}

const storeOnAll = computed(() => props.modelValue.replica_count === null)

// Remember the last explicit replica count so toggling "all eligible" off
// restores it instead of dropping to 1.
const lastCount = ref(props.modelValue.replica_count ?? 3)
watch(
  () => props.modelValue.replica_count,
  (n) => {
    if (n !== null) lastCount.value = n
  },
)

function setStoreOnAll(on: boolean) {
  update({ replica_count: on ? null : Math.max(1, Math.floor(lastCount.value)) })
}

// Structural clamp only (min="1"); the node enforces the policy bounds.
const replicaCount = computed<string | number>({
  get: () => props.modelValue.replica_count ?? '',
  set: (v) => update({ replica_count: Math.max(1, Math.floor(Number(v) || 1)) }),
})

const shardCount = computed<string | number>({
  get: () => props.modelValue.shard_count,
  set: (v) => update({ shard_count: Math.max(1, Math.floor(Number(v) || 1)) }),
})

const spreadNote = computed(
  () =>
    props.modelValue.distinct_locations &&
    props.modelValue.replica_count != null &&
    props.modelValue.replica_count > props.knownLocations.length,
)

// Chips iterate the union of the realm's known locations and any locations the
// strategy already pins. A pin for a location the realm no longer reports would
// otherwise render nowhere, so the admin could neither see nor unpin it.
const chipLocations = computed(() =>
  [...new Set([...props.knownLocations, ...locationPins(props.modelValue.affinity)])].sort((a, b) =>
    a.localeCompare(b),
  ),
)
const knownSet = computed(() => new Set(props.knownLocations))

const pinned = computed(() => new Set(locationPins(props.modelValue.affinity)))
function togglePin(location: string) {
  const next = new Set(pinned.value)
  if (next.has(location)) next.delete(location)
  else next.add(location)
  update({ affinity: setLocationPins(props.modelValue.affinity, [...next]) })
}

// Non-location affinity rules are shown read-only and preserved on save.
const preservedRules = computed(() => props.modelValue.affinity.filter((rule) => !isLocationPin(rule)))
function ruleLabel(rule: RealmPlacementStrategy['affinity'][number]): string {
  const target = `${rule.key}=${rule.value}`
  return rule.effect.kind === 'multiply' ? `${target} → ×${rule.effect.permille}‰` : `${target} → filter`
}
</script>

<template>
  <div class="divide-y divide-border-subtle">
    <div class="grid gap-4 px-5 py-4 sm:grid-cols-2">
      <div>
        <label class="flex h-4 items-center text-xs font-medium text-foreground">Name</label>
        <Input
          :model-value="modelValue.name"
          class="mt-1"
          :disabled="disabled"
          aria-label="Name"
          @update:model-value="update({ name: String($event) })"
        />
      </div>
      <div>
        <span class="flex h-4 items-center gap-1.5 text-xs font-medium text-foreground">
          Shard count <InfoHint :label="shardCountLocked ? 'Frozen for the run family.' : 'A power of two, at most 4096.'" name="About the shard count" />
        </span>
        <Input
          v-model="shardCount"
          type="number"
          min="1"
          max="4096"
          step="1"
          class="mt-1"
          aria-label="Shard count"
          :disabled="disabled || shardCountLocked"
          :title="shardCountLocked ? 'The run family shard count is frozen.' : undefined"
        />
      </div>
    </div>

    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
      <span class="text-sm font-medium text-foreground">Copies per record</span>
      <span class="flex flex-wrap items-center gap-2">
        <Input v-if="!storeOnAll" v-model="replicaCount" type="number" min="1" step="1" class="h-8 w-20" aria-label="Copies per record" :disabled="disabled" />
        <OptionToggle
          :model-value="storeOnAll ? 'all' : 'count'"
          :options="[{ value: 'count', label: 'Fixed number' }, { value: 'all', label: 'All eligible nodes' }]"
          aria-label="Copies per record"
          @update:model-value="(value: string) => { if (!disabled) setStoreOnAll(value === 'all') }"
        />
      </span>
    </div>

    <label class="flex items-center justify-between gap-x-6 px-5 py-3">
      <span class="min-w-0">
        <span class="block text-sm font-medium text-foreground">Spread over different locations</span>
        <span v-if="spreadNote" class="block text-[13px] leading-[18px] text-status-warn">
          The realm reports only {{ knownLocations.length }} {{ knownLocations.length === 1 ? 'location' : 'locations' }}
        </span>
      </span>
      <Switch
        :checked="modelValue.distinct_locations"
        :disabled="disabled"
        aria-label="Spread over different locations"
        @update:checked="update({ distinct_locations: $event })"
      />
    </label>

    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
      <span class="flex items-center gap-1.5 text-sm font-medium text-foreground">Pinned locations <InfoHint label="Records stay in the pinned locations. Without a pin every location counts." name="About pinned locations" /></span>
      <span v-if="chipLocations.length" class="flex flex-wrap items-center gap-1.5">
        <span v-if="!pinned.size" class="mr-1 type-secondary">None</span>
        <button
          v-for="location in chipLocations"
          :key="location"
          type="button"
          :disabled="disabled"
          :aria-pressed="pinned.has(location)"
          :title="knownSet.has(location) ? undefined : 'Location not currently reported by the realm'"
          class="inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-60"
          :class="[pinned.has(location) ? 'border-chosen-edge bg-chosen text-foreground' : 'border-border bg-control text-muted-foreground hover:text-foreground', knownSet.has(location) ? '' : 'border-mark-warn']"
          @click="togglePin(location)"
        >
          <component :is="pinned.has(location) ? Check : Plus" class="size-3.5" aria-hidden="true" />{{ location }}
        </button>
      </span>
      <span v-else class="text-[13px] text-muted-foreground">No locations reported</span>
    </div>

    <div v-if="preservedRules.length" class="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
      <span class="flex items-center gap-1.5 text-sm font-medium text-foreground">Other affinity rules <InfoHint label="Kept as they are on save. The API edits them." name="About other affinity rules" /></span>
      <span class="flex flex-wrap gap-1.5">
        <span
          v-for="(rule, i) in preservedRules"
          :key="i"
          class="rounded-md border border-border bg-muted/40 px-2 py-0.5 font-mono text-xs text-muted-foreground"
        >
          {{ ruleLabel(rule) }}
        </span>
      </span>
    </div>
  </div>
</template>
