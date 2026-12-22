<script setup lang="ts">
// One row of the bucket's checks: looks for files whose stored copy is gone and lets a group admin remove their records.
import { FileSearch, Trash2 } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import IconTile from '@/components/ui/IconTile.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import Progress from '@/components/ui/Progress.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { isUnsupportedEndpoint } from '@/composables/useAruna'
import { apiBaseUrl, authToken } from '@/composables/aruna/state'
import { localNodeId, nodeApiBase } from '@/composables/s3/endpoints'
import {
  ApiError,
  cleanBucketCheck,
  getBucketCheck,
  startBucketCheck,
  type CheckProgress,
} from '@/lib/api'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { errorMessage, formatNumber } from '@/lib/utils'

const props = defineProps<{ bucket: string; nodeId: string | null }>()

const { writesDisabled } = useConnectivity()
const progress = ref<CheckProgress | null>(null)
const supported = ref(true)
// The action on its way, so only its button shows the wait.
const busy = ref<'check' | 'clean' | null>(null)
const confirming = ref(false)
const note = ref<string | null>(null)
const error = ref<string | null>(null)

// The first page of recorded broken files; a move can record some without a check.
const broken = ref(0)
const brokenMore = ref(false)
const running = computed(() => Boolean(progress.value && progress.value.finished_at_ms == null))
const failed = computed(() => progress.value?.failed ?? 0)

let timer: ReturnType<typeof setTimeout> | undefined
let generation = 0
function stopPoll() {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
}

function client() {
  const node = props.nodeId ?? localNodeId()
  return { baseUrl: (node ? nodeApiBase(node) : apiBaseUrl.value) ?? '', token: authToken.value }
}

async function load() {
  const current = generation
  stopPoll()
  // The node's address is known once the realm names it; the watch below reads again then.
  if (!client().baseUrl) return
  try {
    const answer = await getBucketCheck(props.bucket, { limit: 1000 }, client())
    if (current !== generation) return
    progress.value = answer.progress ?? null
    broken.value = answer.broken.length
    brokenMore.value = Boolean(answer.next)
    error.value = null
    if (running.value) timer = setTimeout(() => void load(), 3_000)
  } catch (err) {
    if (current !== generation) return
    if (isUnsupportedEndpoint(err)) supported.value = false
    else error.value = errorMessage(err)
    // One failed read must not end the polling of a running check.
    if (running.value && supported.value) timer = setTimeout(() => void load(), 3_000)
  }
}

watch(
  () => [props.bucket, props.nodeId, client().baseUrl],
  () => {
    generation += 1
    progress.value = null
    broken.value = 0
    brokenMore.value = false
    busy.value = null
    supported.value = true
    note.value = null
    error.value = null
    void load()
  },
  { immediate: true },
)
onBeforeUnmount(() => {
  generation += 1
  stopPoll()
})

async function act(action: 'check' | 'clean', work: (alive: () => boolean) => Promise<void>) {
  if (busy.value) return
  const origin = generation
  const alive = () => origin === generation
  busy.value = action
  note.value = null
  error.value = null
  let failure: string | null = null
  try {
    await work(alive)
  } catch (err) {
    const going = err instanceof ApiError && err.status === 409
    if (!going) failure = errorMessage(err)
  } finally {
    if (alive()) {
      await load()
      // A successful refresh must not hide why the action failed.
      if (alive()) {
        if (failure) error.value = failure
        busy.value = null
      }
    }
  }
}

const check = () => act('check', async () => void (await startBucketCheck(props.bucket, client())))

function cleanUp() {
  confirming.value = false
  return act('clean', async (alive) => {
    const total = { deleted: 0, kept: 0, denied: 0 }
    let after: string | undefined
    do {
      const done = await cleanBucketCheck(props.bucket, after, client())
      if (!alive()) return
      total.deleted += done.deleted
      total.kept += done.kept
      total.denied += done.denied
      after = done.next ?? undefined
    } while (after)
    const left = [
      total.kept ? `${formatNumber(total.kept)} changed or not removable` : '',
      total.denied ? `${formatNumber(total.denied)} not allowed` : '',
    ].filter(Boolean)
    note.value = `Removed ${formatNumber(total.deleted)} files.${left.length ? ` Left: ${left.join(', ')}.` : ''}`
  })
}
</script>

<template>
  <div v-if="supported" class="space-y-3 px-5 py-4" data-testid="check-files" data-check="files">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <IconTile :icon="FileSearch" :tone="broken > 0 && !running ? 'failed' : 'royal'" size="sm" />
      <div class="min-w-0 flex-1 basis-56">
        <p class="flex items-center gap-1.5 text-sm font-medium text-foreground">
          Missing copies <InfoHint name="About missing copies" label="Finds files whose stored copy is gone" />
        </p>
        <p class="flex flex-wrap gap-x-4 text-[13px] leading-[18px] tabular-nums text-muted-foreground">
          <span v-if="running && progress">Checking files: {{ formatNumber(progress.checked) }} checked</span>
          <template v-else>
            <span v-if="progress">Checked {{ formatNumber(progress.checked) }} files</span>
            <span v-else-if="!error">Not checked yet</span>
            <span v-if="failed > 0">Could not check {{ formatNumber(failed) }} files. Check again later.</span>
            <span v-if="broken > 0" class="font-medium text-destructive">{{ formatNumber(broken) }}{{ brokenMore ? '+' : '' }} missing</span>
            <span v-else-if="progress && failed === 0">None missing</span>
          </template>
          <span v-if="note" class="text-foreground">{{ note }}</span>
        </p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <Button
          v-if="broken > 0 && !running"
          variant="outline"
          size="sm"
          :disabled="busy !== null || writesDisabled"
          :aria-busy="busy === 'clean'"
          :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          @click="confirming = true"
        >
          <Spinner v-if="busy === 'clean'" label="Removing the broken files" class="text-current" /> Clean up
        </Button>
        <Button
          variant="outline"
          size="sm"
          :disabled="busy !== null || running || writesDisabled"
          :aria-busy="busy === 'check'"
          :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined"
          @click="check"
        >
          <Spinner v-if="busy === 'check'" label="Starting the check" class="text-current" /> Check files
        </Button>
      </div>
    </div>
    <Progress v-if="running" indeterminate :warn="101" :critical="101" label="Checking files" bar-class="bg-primary" class="h-1" />
    <p v-if="error" class="text-xs text-destructive">{{ error }}</p>

    <Dialog :open="confirming" @update:open="(v: boolean) => (confirming = v)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="Trash2" danger>Remove files without a copy</DialogTitle>
          <DialogDescription>
            The {{ formatNumber(broken) }}{{ brokenMore ? '+' : '' }} files are removed from this bucket. Their stored copy is already gone.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose as-child><Button type="button" variant="outline">Cancel</Button></DialogClose>
          <Button variant="destructive" :disabled="busy !== null || writesDisabled" @click="cleanUp">Clean up</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
