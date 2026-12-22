<script setup lang="ts">
// The caps of guest submissions, chosen from a few sizes: how often a guest may send, what one run
// may use, the largest file and how long files stay. The node takes the caps as numbers.
import { Users } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { GuestPolicy } from '@/lib/api/applets'
import { runWords, uses } from '@/lib/applets/grants'
import { formatBytes, formatNumber } from '@/lib/utils'

const props = defineProps<{ open: boolean; guests: GuestPolicy | null; busy: boolean }>()
const emit = defineEmits<{ (e: 'update:open', open: boolean): void; (e: 'save', policy: GuestPolicy, done: (error: string | null) => void): void }>()

const NB = '\u00a0'
const MINUTE = 60_000
const GIB = 1024 ** 3
const DEFAULTS: GuestPolicy = { in_frames: false, cpu_cores: 2, ram_bytes: 4 * GIB, walltime_ms: 60 * MINUTE, file_bytes: GIB, hourly: 5, daily: 20, expiry_days: 30 }

const OFTEN = [{ hourly: 2, daily: 5 }, { hourly: 5, daily: 20 }, { hourly: 20, daily: 100 }]
const RUNS = [
  { cpu_cores: 1, ram_bytes: 2 * GIB, walltime_ms: 15 * MINUTE },
  { cpu_cores: 2, ram_bytes: 4 * GIB, walltime_ms: 60 * MINUTE },
  { cpu_cores: 4, ram_bytes: 16 * GIB, walltime_ms: 240 * MINUTE },
]
const FILES = [100 * 1024 ** 2, GIB, 2 * GIB, 10 * GIB]
const DAYS = [7, 30, 90]

const draft = ref<GuestPolicy>({ ...DEFAULTS })
const error = ref<string | null>(null)
watch(() => props.open, (open) => {
  if (!open) return
  draft.value = { ...(props.guests ?? DEFAULTS) }
  error.value = null
}, { immediate: true })

// A value set elsewhere that is none of the sizes stays a choice of its own.
const withCurrent = <T,>(sizes: T[], current: T, same: (left: T, right: T) => boolean) => (sizes.some((size) => same(size, current)) ? sizes : [...sizes, current])
const often = computed(() => withCurrent(OFTEN, { hourly: draft.value.hourly, daily: draft.value.daily }, (left, right) => left.hourly === right.hourly && left.daily === right.daily))
const runs = computed(() => withCurrent(RUNS, { cpu_cores: draft.value.cpu_cores, ram_bytes: draft.value.ram_bytes, walltime_ms: draft.value.walltime_ms }, (left, right) => left.cpu_cores === right.cpu_cores && left.ram_bytes === right.ram_bytes && left.walltime_ms === right.walltime_ms))
const oftenOptions = computed(() => often.value.map((entry, index) => ({ value: String(index), label: `Up to ${uses(entry.hourly)} an hour and ${formatNumber(entry.daily)} a day` })))
const runOptions = computed(() => runs.value.map((entry, index) => ({ value: String(index), label: capital(runWords(entry.cpu_cores, entry.ram_bytes, entry.walltime_ms)) })))
const fileOptions = computed(() => withCurrent(FILES, draft.value.file_bytes, (left, right) => left === right).map((bytes) => ({ value: String(bytes), label: formatBytes(bytes) })))
const dayOptions = computed(() => withCurrent(DAYS, draft.value.expiry_days, (left, right) => left === right).map((days) => ({ value: String(days), label: `${formatNumber(days)}${NB}${days === 1 ? 'day' : 'days'}` })))
const oftenAt = computed(() => String(often.value.findIndex((entry) => entry.hourly === draft.value.hourly && entry.daily === draft.value.daily)))
const runAt = computed(() => String(runs.value.findIndex((entry) => entry.cpu_cores === draft.value.cpu_cores && entry.ram_bytes === draft.value.ram_bytes && entry.walltime_ms === draft.value.walltime_ms)))

function pickOften(value: string) {
  const found = often.value[Number(value)]
  if (found) draft.value = { ...draft.value, ...found }
}
function pickRun(value: string) {
  const found = runs.value[Number(value)]
  if (found) draft.value = { ...draft.value, ...found }
}
function save() {
  error.value = null
  emit('save', { ...draft.value }, (text) => (error.value = text))
}
function capital(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl">
      <DialogHeader>
        <DialogTitle :icon="Users">{{ guests ? 'Caps for guests' : 'Let guests send forms' }}</DialogTitle>
        <DialogDescription>People without an account may send the applet's forms and files within these caps. A cap counts uploads, forms and runs together.</DialogDescription>
      </DialogHeader>
      <div class="grid gap-4">
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">How often each guest may send</span>
          <Select :model-value="oftenAt" :options="oftenOptions" aria-label="How often each guest may send" class="mt-1" @update:model-value="pickOften" />
        </label>
        <label class="block">
          <span class="text-xs font-medium text-muted-foreground">What one run may use</span>
          <Select :model-value="runAt" :options="runOptions" aria-label="What one run may use" class="mt-1" @update:model-value="pickRun" />
        </label>
        <div class="grid gap-4 sm:grid-cols-2">
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Largest file</span>
            <Select :model-value="String(draft.file_bytes)" :options="fileOptions" aria-label="Largest file" class="mt-1" @update:model-value="(value: string) => (draft.file_bytes = Number(value))" />
          </label>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Files kept for</span>
            <Select :model-value="String(draft.expiry_days)" :options="dayOptions" aria-label="Files kept for" class="mt-1" @update:model-value="(value: string) => (draft.expiry_days = Number(value))" />
          </label>
        </div>
        <label class="flex items-center gap-2 text-sm text-foreground">
          <input v-model="draft.in_frames" type="checkbox" class="accent-primary" />
          Guests may also send while it is framed on another site
        </label>
        <Notice v-if="error" tone="error">{{ error }}</Notice>
      </div>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="busy" data-applet-guests-save @click="save"><Spinner v-if="busy" label="Saving" class="text-current" /> Save</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
