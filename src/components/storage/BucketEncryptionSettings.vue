<script setup lang="ts">
// The rows a group admin changes: the encryption mode and format of new writes, the longest unlock,
// and key rotation. Each change is confirmed with its notes. The reported state stands in the first
// row (`hint`, `state`), the rows of other facts come before the footer.
import { Binary, Blocks, Lock, LockKeyhole, LockOpen, Save, Timer } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import Button from '@/components/ui/Button.vue'
import Dialog from '@/components/ui/Dialog.vue'
import DialogContent from '@/components/ui/DialogContent.vue'
import DialogDescription from '@/components/ui/DialogDescription.vue'
import DialogFooter from '@/components/ui/DialogFooter.vue'
import DialogHeader from '@/components/ui/DialogHeader.vue'
import DialogTitle from '@/components/ui/DialogTitle.vue'
import Notice from '@/components/ui/Notice.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { BlockCipher, BlockKeys, BucketEncryptionResponse, EncryptionMode, PutBucketEncryptionRequest } from '@/lib/api'
import {
  BLOCK_KEYS_LABEL,
  CIPHER_LABEL,
  MODE_LABEL,
  ROTATION_NOTES,
  changeNeedsUnlock,
  actionError,
  changeNotes,
  maxUnlockOptions,
  type EncryptionDraft,
} from '@/lib/bucketEncryption'

const props = defineProps<{
  status: BucketEncryptionResponse
  busy: boolean
  save: (request: PutBucketEncryptionRequest) => Promise<unknown>
  rotate: (expectedGeneration: number) => Promise<unknown>
  /** Aruna keeps no vault-locked table bucket. */
  tableBucket?: boolean
}>()

const mode = ref<EncryptionMode>('off')
const cipher = ref<BlockCipher>('chacha20_poly1305')
const blockKeys = ref<BlockKeys>('content_derived')
const maxUnlock = ref('')
const failure = ref<string | null>(null)

function settingsOf(status: BucketEncryptionResponse): EncryptionDraft {
  // Aruna-managed keys stay unlocked, so they have no longest unlock.
  const maxUnlockMs = status.mode === 'node_managed' ? null : status.max_unlock_ms
  return { mode: status.mode, cipher: status.cipher, block_keys: status.block_keys, max_unlock_ms: maxUnlockMs }
}

function same(a: EncryptionDraft, b: EncryptionDraft): boolean {
  return a.mode === b.mode && a.cipher === b.cipher && a.block_keys === b.block_keys && a.max_unlock_ms === b.max_unlock_ms
}

const unlockValue = (ms: number | null) => (ms === null ? '' : String(ms))

function apply(next: EncryptionDraft) {
  mode.value = next.mode
  cipher.value = next.cipher
  blockKeys.value = next.block_keys
  maxUnlock.value = unlockValue(next.max_unlock_ms)
}

/** The node's settings the draft started from; a refresh keeps each field that differs from them. */
const base = ref<EncryptionDraft>(settingsOf(props.status))
apply(base.value)

function reset() {
  base.value = settingsOf(props.status)
  apply(base.value)
}

const options = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }))
const modes = computed(() => options(MODE_LABEL).filter(({ value }) => value !== 'vault_locked' || !props.tableBucket || props.status.mode === value))
const draft = computed<EncryptionDraft>(() => ({
  mode: mode.value,
  cipher: cipher.value,
  block_keys: blockKeys.value,
  max_unlock_ms: mode.value !== 'node_managed' && maxUnlock.value ? Number(maxUnlock.value) : null,
}))
const changed = computed(() => !same(draft.value, base.value))
watch(
  () => props.status,
  (status) => {
    const next = settingsOf(status)
    const last = base.value
    if (mode.value === last.mode) mode.value = next.mode
    if (cipher.value === last.cipher) cipher.value = next.cipher
    if (blockKeys.value === last.block_keys) blockKeys.value = next.block_keys
    if (maxUnlock.value === unlockValue(last.max_unlock_ms)) maxUnlock.value = unlockValue(next.max_unlock_ms)
    base.value = next
  },
)
const locked = computed(() => props.status.unlock?.state !== 'unlocked')
const blockedByLock = computed(() => locked.value && changeNeedsUnlock(props.status, draft.value))
const notes = computed(() => changeNotes(props.status, draft.value))
const canRotate = computed(() => props.status.mode !== 'off' && !locked.value)

/** What a confirmation was opened for; a change of the bucket under it asks for a new one. */
interface Pending {
  action: 'save' | 'rotate'
  draft: Omit<PutBucketEncryptionRequest, 'expected_generation'>
  generation: number
  notes: string[]
  context: string
}
const pending = ref<Pending | null>(null)
// The confirmation whose change is on its way; a confirmation opened later is not it.
const sending = shallowRef<Pending | null>(null)

function contextOf(status: BucketEncryptionResponse): string {
  return JSON.stringify([status.bucket_id, status.key_generation, status.storage_generation, settingsOf(status)])
}

/** An absent limit keeps the node's own, which may be newer than the one shown; turning encryption on starts without one. */
function requestOf({ max_unlock_ms, ...rest }: EncryptionDraft): Pending['draft'] {
  return max_unlock_ms !== base.value.max_unlock_ms || props.status.mode === 'off' ? { ...rest, max_unlock_ms } : rest
}

const stale = computed(() => pending.value !== null && pending.value.context !== contextOf(props.status))

function ask(action: Pending['action']) {
  failure.value = null
  pending.value = {
    action,
    draft: requestOf(draft.value),
    generation: props.status.storage_generation,
    notes: action === 'rotate' ? ROTATION_NOTES : notes.value,
    context: contextOf(props.status),
  }
}

async function confirm() {
  const asked = pending.value
  if (!asked || stale.value || sending.value) return
  failure.value = null
  sending.value = asked
  try {
    if (asked.action === 'save') await props.save({ ...asked.draft, expected_generation: asked.generation })
    else await props.rotate(asked.generation)
    if (pending.value === asked) pending.value = null
  } catch (cause) {
    failure.value = actionError(cause)
  } finally {
    if (sending.value === asked) sending.value = null
  }
}
</script>

<template>
  <div class="divide-y divide-border-subtle" data-encryption-settings>
      <SettingRow label="Encryption" :icon="status.mode === 'off' ? LockOpen : Lock">
        <template #hint><slot name="hint" /></template>
        <Select v-model="mode" class="w-60 text-foreground" :options="modes" aria-label="Encryption mode" />
        <slot name="state" />
      </SettingRow>
      <!-- An unlock only means something where people hold the key. -->
      <SettingRow v-if="mode !== 'node_managed' && mode !== 'off'" label="Longest unlock" :icon="Timer">
        <Select v-model="maxUnlock" class="w-60 text-foreground" :options="maxUnlockOptions(status.max_unlock_ms)" aria-label="Longest unlock" />
      </SettingRow>
      <template v-if="mode !== 'off'">
        <SettingRow label="Cipher" :icon="Binary">
          <Select v-model="cipher" class="w-60 text-foreground" :options="options(CIPHER_LABEL)" aria-label="Cipher" />
        </SettingRow>
        <SettingRow label="Block keys" :icon="Blocks">
          <Select v-model="blockKeys" class="w-60 text-foreground" :options="options(BLOCK_KEYS_LABEL)" aria-label="Block keys" />
        </SettingRow>
      </template>
      <slot />
      <div v-if="(changed && (notes.length || blockedByLock)) || (failure && !pending)" class="space-y-3 p-5">
        <Notice v-if="changed && notes.length" tone="info" :lines="notes" />
        <Notice v-if="changed && blockedByLock" tone="warning">Unlock the bucket first; this change reads the stored data.</Notice>
        <Notice v-if="failure && !pending" tone="error">{{ failure }}</Notice>
      </div>
      <div v-if="changed || status.mode !== 'off'" class="flex flex-wrap items-center gap-2 px-5 py-3">
        <Button v-if="status.mode !== 'off'" size="sm" variant="outline" :disabled="!canRotate || busy" @click="ask('rotate')">Rotate key</Button>
        <p v-if="status.mode !== 'off' && locked" class="text-xs text-muted-foreground">Rotation needs the bucket unlocked</p>
        <span class="flex-1" />
        <Button v-if="changed" size="sm" variant="outline" :disabled="busy" @click="reset">Discard</Button>
        <Button size="sm" :disabled="!changed || blockedByLock || busy" @click="ask('save')"><Save class="size-3.5" /> Save</Button>
      </div>

    <Dialog :open="pending !== null" @update:open="(open: boolean) => !open && (pending = null)">
      <DialogContent class="max-w-md">
        <DialogHeader>
          <DialogTitle :icon="LockKeyhole">{{ pending?.action === 'rotate' ? 'Rotate bucket key' : 'Change encryption' }}</DialogTitle>
          <DialogDescription>
            {{ pending?.action === 'rotate' ? 'Open uploads must finish first.' : 'Open uploads must finish first; new writes follow the new setting.' }}
          </DialogDescription>
        </DialogHeader>
        <Notice v-if="pending?.notes.length" tone="warning" :lines="pending.notes" />
        <Notice v-if="stale" tone="warning">
          The bucket settings or its key changed while this was open. Close it and review the change again.
        </Notice>
        <Notice v-if="failure" tone="error">{{ failure }}</Notice>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="pending = null">Cancel</Button>
          <Button size="sm" :disabled="busy || stale || sending !== null" :aria-busy="sending !== null && sending === pending" @click="confirm">
            <Spinner
              v-if="sending !== null && sending === pending"
              :label="pending?.action === 'rotate' ? 'Rotating the key' : 'Saving the change'"
              class="text-current"
            />
            {{ pending?.action === 'rotate' ? 'Rotate' : 'Save' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
