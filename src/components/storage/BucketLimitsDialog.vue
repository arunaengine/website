<script setup lang="ts">
// Sets, changes or removes the limits of a bucket's S3 buckets, and says before saving where new
// files go then. The first limits count every file inside the request, which can take minutes.
import { Gauge } from '@lucide/vue'
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import BucketFlow from '@/components/storage/BucketFlow.vue'
import BucketLimitFields from '@/components/storage/BucketLimitFields.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogClose from '@/components/ui/DialogClose.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Spinner from '@/components/ui/Spinner.vue'
import { useAruna } from '@/composables/useAruna'
import { deleteBucketOverflow, getBucketOverflow, getImportRenames, putBucketOverflow, type BucketOverflowResponse } from '@/lib/api'
import { draftOf, draftProblem, filesText, flowOf, limitsOf, sameLimits } from '@/lib/bucketLimits'
import { OFFLINE_WRITE_HINT, useConnectivity } from '@/lib/connectivity'
import { errorMessage } from '@/lib/utils'

const props = defineProps<{ open: boolean; bucket: string; groupId: string; nodeId: string | null; info: BucketOverflowResponse }>()
/** The stored answer; null when the limits must be read again. */
const emit = defineEmits<{ (e: 'update:open', value: boolean): void; (e: 'saved', answer: BucketOverflowResponse | null): void }>()

const { nodeClientReady, sessionEpoch } = useAruna()
const { writesDisabled } = useConnectivity()

const stored = props.info.limits ?? null
const draft = ref(draftOf(stored))
const buckets = ref(props.info.provider_buckets)
const counting = ref(false)
const earlierNames = ref(0)
const saving = ref(false)
const slow = ref(false)
const error = ref<string | null>(null)

let closed = false
let slowTimer: ReturnType<typeof setTimeout> | undefined
onBeforeUnmount(() => {
  closed = true
  clearTimeout(slowTimer)
})
// Another account or realm must never inherit an open form.
watch(sessionEpoch, () => emit('update:open', false))

const openStore = computed(() => buckets.value.find((entry) => entry.open) ?? null)

// Without limits the node counts only when asked; the form works without the answer.
async function prepare() {
  const open = openStore.value
  if (stored || !open) return
  counting.value = true
  const client = await nodeClientReady(props.nodeId).catch(() => null)
  if (!client || closed) return
  await Promise.all([
    getBucketOverflow(props.bucket, client, true).then((answer) => (buckets.value = answer.provider_buckets), () => undefined).finally(() => (counting.value = false)),
    getImportRenames(props.groupId, open.import_id, client, { limit: 1 }).then((answer) => (earlierNames.value = answer.count), () => undefined),
  ])
}
void prepare()

const problem = computed(() => draftProblem(draft.value))
const limits = computed(() => (problem.value ? null : limitsOf(draft.value, stored)))
const same = computed(() => !problem.value && sameLimits(limits.value, stored))
const flow = computed(() => flowOf(limits.value, buckets.value))
const note = computed(() => (limits.value
  ? 'Each next S3 bucket gets the next number in its name. Stored files stay where they are, and in Aruna it stays one bucket.'
  : `Without a limit, all new files go into this one.${buckets.value.length > 1 ? ' The other S3 buckets keep their files.' : ''}`))
const savingLabel = computed(() => (!slow.value ? 'Saving…' : stored ? 'Still saving…' : 'Counting the files…'))

async function save() {
  if (same.value || problem.value || saving.value || writesDisabled.value) return
  saving.value = true
  slow.value = false
  error.value = null
  slowTimer = setTimeout(() => (slow.value = true), 2_000)
  const epoch = sessionEpoch.value
  const wanted = limits.value
  try {
    const client = await nodeClientReady(props.nodeId)
    const answer = wanted ? await putBucketOverflow(props.bucket, wanted, client) : (await deleteBucketOverflow(props.bucket, client), null)
    if (epoch !== sessionEpoch.value) return
    emit('saved', answer)
    if (!closed) emit('update:open', false)
  } catch (cause) {
    if (epoch !== sessionEpoch.value) return
    error.value = errorMessage(cause)
  } finally {
    clearTimeout(slowTimer)
    saving.value = false
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="(value: boolean) => emit('update:open', value)">
    <DialogContent class="max-w-xl">
      <DialogHeader>
        <DialogTitle :icon="Gauge">Limit of each S3 bucket</DialogTitle>
        <DialogDescription>When an S3 bucket is full, Aruna opens another one, and new files go there.</DialogDescription>
      </DialogHeader>
      <form class="grid gap-4" @submit.prevent="save">
        <fieldset :disabled="saving"><BucketLimitFields v-model="draft" /></fieldset>
        <div v-if="flow.length" class="rounded-lg bg-muted/50 p-3.5" aria-live="polite" data-testid="after-saving">
          <p class="mb-2 flex items-center justify-between gap-3 text-xs font-medium text-foreground">{{ same ? 'How it works now' : 'After saving' }}<Spinner v-if="counting" show-label label="Counting the files" /></p>
          <BucketFlow :steps="flow" :note="note" />
        </div>
        <Notice v-if="earlierNames" tone="warning">
          {{ filesText(earlierNames) }} still {{ earlierNames === 1 ? 'has' : 'have' }} an earlier upload name and keep{{ earlierNames === 1 ? 's' : '' }} it once this S3 bucket is full.
          <RouterLink v-if="!nodeId && openStore" :to="{ name: 'group', params: { id: groupId }, query: { tab: 'storage', link: openStore.import_id } }" class="font-medium underline">Rename first</RouterLink>
        </Notice>
        <Notice v-if="error" tone="error">{{ error }}</Notice>
        <DialogFooter>
          <DialogClose as-child><Button type="button" variant="outline" size="sm">Cancel</Button></DialogClose>
          <Button type="submit" size="sm" :disabled="same || Boolean(problem) || saving || writesDisabled" :aria-busy="saving" :title="writesDisabled ? OFFLINE_WRITE_HINT : undefined">
            <Spinner v-if="saving" :label="savingLabel" class="text-current" /> {{ saving ? savingLabel : 'Save' }}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
</template>
