<script setup lang="ts">
// Request approval of a version, or change the request that waits: the version and who may open it,
// what it may read, take in and start, how much a visitor may do and which sites may frame it. A new
// request replaces the one that waits; it goes to the host node once with the revision that was read.
import { computed, ref, watch } from 'vue'
import { Pencil, Send } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Input from '@/components/ui/Input.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import Textarea from '@/components/ui/Textarea.vue'
import { useStartNames } from '@/components/compute/starts/names'
import { useAruna } from '@/composables/useAruna'
import { exactBuckets } from '@/composables/useBucketCount'
import { requestApproval } from '@/lib/api/applets'
import { ACCESS_ORDER, ACCESS_WORDS } from '@/lib/applets/access'
import { grantLines, limitWords, runWords, shortPath } from '@/lib/applets/grants'
import { dataRoot, formRequest, NO_USE, OFTEN_SETS, requestForm, RUN_SETS, UPLOAD_SIZES, type RequestForm } from '@/lib/applets/requesting'
import { firstRequest } from '@/lib/applets/spec'
import { formatBytes } from '@/lib/utils'
import { useWishes } from '../wishes'
import { useWorkspace } from '../workspace'

const props = defineProps<{ open: boolean; version: number | null }>()
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>()

const { applet, record, change } = useWorkspace()
const { userInfo, groupName, searchBuckets } = useNames()
const { names, want } = useStartNames()
const form = ref<RequestForm>(requestForm(applet.value, props.version))
const error = ref<{ text: string; field: string } | null>(null)
watch(() => props.open, (open) => {
  if (!open) return
  form.value = requestForm(applet.value, props.version)
  error.value = null
}, { immediate: true })

// The first request proposes who may open it as the builder wished; a choice of the person stays.
const first = computed(() => firstRequest(applet.value))
const wishes = useWishes(applet, computed(() => props.open && first.value))
const wished = computed(() => (first.value ? (wishes.value?.access ?? null) : null))
watch([wished, () => props.open], ([access, open]) => {
  if (open && access && form.value.access === requestForm(applet.value, props.version).access) form.value.access = access
}, { immediate: true })

// It also proposes the folder an upload form sends to, once the host node is known to hold its
// bucket: the grants are paths on the host node, and without them every upload is refused.
const wishedUploads = computed(() => (first.value ? (wishes.value?.uploads ?? null) : null))
const proposed = ref<{ bucket: string; folder: string } | null>(null)
let lookup = 0
watch([wishedUploads, () => props.open], async ([uploads, open]) => {
  const id = ++lookup
  proposed.value = null
  if (!open || !uploads) return
  const { group_id: group, host_node: host } = applet.value
  const hits = await exactBuckets(searchBuckets, uploads.bucket, { groupId: group }).catch(() => [])
  if (id !== lookup || !hits.some((hit) => hit.node_id === host)) return
  proposed.value = { bucket: uploads.bucket, folder: uploads.prefix }
  if (!form.value.bucket.trim()) Object.assign(form.value, proposed.value)
}, { immediate: true })

const hosting = computed(() => record.settings.value?.hosting ?? null)
const replacing = computed(() => applet.value.pending !== null)
const busy = computed(() => record.acting.value === 'request')
const states: Record<string, string> = { private: 'private', approved: 'approved' }
const versions = computed(() => [...applet.value.versions].filter((entry) => entry.state !== 'taken_down').sort((left, right) => right.version - left.version).map((entry) => ({
  value: String(entry.version),
  label: `Version ${entry.version}, ${states[entry.state] ?? 'state not known'}${entry.version === applet.value.live_version ? ', live' : ''}`,
})))
const accessOptions = ACCESS_ORDER.map((key) => ({ value: key, label: ACCESS_WORDS[key].label }))

// The start the request carries now stays a choice; a new start comes with the applet's source.
const baseStart = computed(() => applet.value.pending?.grants.start ?? applet.value.grants.start)
watch(baseStart, (start) => void want([], [start?.kind === 'workflow' ? start.workflow_id : null]), { immediate: true })
const startOptions = computed(() => {
  const start = baseStart.value
  const label = start ? grantLines({ ...NO_USE, start }, names)[0]?.[1] : undefined
  return [{ value: 'none', label: 'Nothing' }, ...(label ? [{ value: 'kept', label }] : [])]
})
const pickStart = (value: string) => (form.value.start = value === 'kept' ? baseStart.value : null)

// A value set elsewhere that is none of the sets stays a choice of its own.
const same = <T extends object>(left: T, right: T) => Object.keys(left).every((key) => left[key as keyof T] === right[key as keyof T])
const oftenOf = (limits: RequestForm['limits']) => ({ visitor_hourly: limits.visitor_hourly, visitor_daily: limits.visitor_daily, applet_daily: limits.applet_daily })
const runOf = (limits: RequestForm['limits']) => ({ cpu_cores: limits.cpu_cores, ram_bytes: limits.ram_bytes, walltime_ms: limits.walltime_ms })
const often = computed(() => {
  const current = oftenOf(form.value.limits)
  return OFTEN_SETS.some(([, set]) => same(set, current)) ? OFTEN_SETS : [...OFTEN_SETS, ['As set now', current] as const]
})
const runs = computed(() => {
  const current = runOf(form.value.limits)
  return RUN_SETS.some(([, set]) => same(set, current)) ? RUN_SETS : [...RUN_SETS, ['As set now', current] as const]
})
const oftenAt = computed(() => String(often.value.findIndex(([, set]) => same(set, oftenOf(form.value.limits)))))
const runAt = computed(() => String(runs.value.findIndex(([, set]) => same(set, runOf(form.value.limits)))))
const oftenWords = computed(() => limitWords(form.value.limits).filter(([label]) => label === 'Each visitor' || label === 'All visitors together').map(([label, text]) => `${label}: ${text}.`).join(' '))
const runText = computed(() => {
  const { cpu_cores: cores, ram_bytes: ram, walltime_ms: time } = form.value.limits
  return `Each run: ${runWords(cores, ram, time)}.`
})
const uploads = computed(() => {
  const sizes = UPLOAD_SIZES.includes(form.value.limits.upload_bytes) ? UPLOAD_SIZES : [...UPLOAD_SIZES, form.value.limits.upload_bytes]
  return sizes.map((bytes) => ({ value: bytes === null ? 'none' : String(bytes), label: bytes === null ? 'No cap' : formatBytes(bytes) }))
})
const pickOften = (value: string) => void Object.assign(form.value.limits, often.value[Number(value)]?.[1] ?? {})
const pickRun = (value: string) => void Object.assign(form.value.limits, runs.value[Number(value)]?.[1] ?? {})
const pickUpload = (value: string) => (form.value.limits.upload_bytes = value === 'none' ? null : Number(value))

async function save() {
  error.value = null
  const realm = userInfo.value?.realm.realm_id
  if (!realm) {
    error.value = { text: 'Your account is not read yet. Try again in a moment.', field: '' }
    return
  }
  const root = dataRoot(realm, applet.value.group_id, applet.value.host_node)
  const framing = hosting.value?.embedding === true
  const built = formRequest(form.value, root, applet.value, framing, hosting.value?.max_origins ?? 0)
  if ('error' in built) {
    error.value = { text: built.error, field: built.field }
    return
  }
  const request = built.request
  const result = await change('request', (client, current) => requestApproval(current.applet_id, request, current.revision, client), () =>
    `Version ${request.version} waits for approval. It shows in the Approvals of ${groupName(applet.value.group_id)}.`, 'version', 'dialog')
  if (result.ok) emit('update:open', false)
  else error.value = { text: result.text, field: '' }
}

function useNames() {
  const aruna = useAruna()
  return { userInfo: aruna.userInfo, searchBuckets: aruna.searchBuckets, groupName: (id: string) => aruna.userInfo.value?.groups.find((group) => group.group_id === id)?.display_name ?? 'the group' }
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-2xl" data-applet-request>
      <DialogHeader>
        <DialogTitle class="flex items-center gap-2"><component :is="replacing ? Pencil : Send" class="size-4 shrink-0" aria-hidden="true" />{{ replacing ? 'Change the request' : 'Request approval' }}</DialogTitle>
        <DialogDescription>
          {{ replacing ? 'The new request replaces the one that waits now. ' : '' }}An approver checks the version with these settings.
          {{ applet.live_version !== null ? `Version ${applet.live_version} keeps serving meanwhile.` : 'The applet waits as a whole.' }}
        </DialogDescription>
      </DialogHeader>
      <div class="space-y-5">
        <section class="space-y-3">
          <h3 class="text-sm font-semibold text-foreground">What goes live</h3>
          <div class="grid gap-4 sm:grid-cols-2">
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Version</span>
              <Select :model-value="form.version === null ? undefined : String(form.version)" :options="versions" aria-label="Version" class="mt-1" :invalid="error?.field === 'version' ? 'error' : undefined" data-request-version @update:model-value="(value: string) => (form.version = Number(value))" />
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Who can open it</span>
              <Select v-model="form.access" :options="accessOptions" aria-label="Who can open it" class="mt-1" data-request-access />
            </label>
          </div>
          <p class="text-xs text-muted-foreground">{{ ACCESS_WORDS[form.access].visitors }}<template v-if="wished && form.access === wished"> Proposed as chosen when the applet was made.</template></p>
        </section>

        <section class="space-y-3 border-t border-border-subtle pt-4">
          <h3 class="text-sm font-semibold text-foreground">What it may use</h3>
          <fieldset v-if="form.reads.length" class="space-y-1.5">
            <legend class="text-xs font-medium text-muted-foreground">Reads</legend>
            <label v-for="entry in form.reads" :key="entry.path" class="flex items-start gap-2 text-sm text-foreground">
              <input v-model="entry.kept" type="checkbox" class="mt-1 accent-primary" />
              <span class="min-w-0 break-all font-mono text-[12.5px]">{{ shortPath(entry.path) }}</span>
            </label>
          </fieldset>
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">{{ form.reads.length ? 'Other paths it reads' : 'Paths it reads' }}</span>
            <Textarea v-model="form.more" rows="2" class="mt-1" placeholder="plant-rnaseq-raw/samplesheet.csv" spellcheck="false" :invalid="error?.field === 'more' ? 'error' : undefined" data-request-reads />
            <span class="mt-1 block text-xs text-muted-foreground">One path in a bucket of the group per line. A folder ends with /**.</span>
          </label>
          <div class="grid gap-4 sm:grid-cols-2">
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Takes in files into the bucket</span>
              <Input v-model="form.bucket" class="mt-1" placeholder="Nothing" spellcheck="false" :invalid="error?.field === 'bucket' ? 'error' : undefined" data-request-bucket />
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Folder in that bucket</span>
              <Input v-model="form.folder" class="mt-1" placeholder="submissions/" spellcheck="false" data-request-folder />
            </label>
          </div>
          <p v-if="proposed && form.bucket === proposed.bucket && form.folder === proposed.folder" class="text-xs text-muted-foreground">Proposed as chosen when the applet was made.</p>
          <label v-if="startOptions.length > 1" class="block">
            <span class="text-xs font-medium text-muted-foreground">Starts</span>
            <Select :model-value="form.start ? 'kept' : 'none'" :options="startOptions" aria-label="Starts" class="mt-1" @update:model-value="pickStart" />
          </label>
        </section>

        <section class="space-y-3 border-t border-border-subtle pt-4">
          <h3 class="text-sm font-semibold text-foreground">How much a visitor may do</h3>
          <p class="text-xs text-muted-foreground">A limit counts uploads, forms and runs together.</p>
          <div class="grid gap-4 sm:grid-cols-2">
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">How often a visitor may submit</span>
              <Select :model-value="oftenAt" :options="often.map(([label], index) => ({ value: String(index), label }))" aria-label="How often a visitor may submit" class="mt-1" @update:model-value="pickOften" />
              <span class="mt-1 block text-xs text-muted-foreground">{{ oftenWords }}</span>
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">What one run may use</span>
              <Select :model-value="runAt" :options="runs.map(([label], index) => ({ value: String(index), label }))" aria-label="What one run may use" class="mt-1" @update:model-value="pickRun" />
              <span class="mt-1 block text-xs text-muted-foreground">{{ runText }}</span>
            </label>
            <label class="block">
              <span class="text-xs font-medium text-muted-foreground">Largest upload</span>
              <Select :model-value="form.limits.upload_bytes === null ? 'none' : String(form.limits.upload_bytes)" :options="uploads" aria-label="Largest upload" class="mt-1" @update:model-value="pickUpload" />
            </label>
          </div>
        </section>

        <section v-if="hosting?.embedding" class="space-y-3 border-t border-border-subtle pt-4">
          <label class="block">
            <span class="text-xs font-medium text-muted-foreground">Other sites that may frame it</span>
            <Textarea v-model="form.sites" rows="2" class="mt-1" placeholder="https://lab.example.org" spellcheck="false" :invalid="error?.field === 'sites' ? 'error' : undefined" data-request-sites />
            <span class="mt-1 block text-xs text-muted-foreground">Exact https:// addresses, one per line, at most {{ hosting.max_origins }}. Empty means no other site.</span>
          </label>
        </section>
        <Notice v-if="error" tone="error" data-request-error>{{ error.text }}</Notice>
      </div>
      <DialogFooter>
        <DialogClose as-child><Button variant="outline">Cancel</Button></DialogClose>
        <Button :disabled="busy || !versions.length" data-request-send @click="save"><Spinner v-if="busy" label="Sending" class="text-current" /> {{ replacing ? 'Replace the request' : 'Request approval' }}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
