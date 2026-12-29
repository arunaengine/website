<script setup lang="ts">
// Every key generation the node still needs, each with its fingerprint and lock
// state: the active key, and the previous key while stored versions are rewritten.
import { computed, reactive, ref } from 'vue'
import BucketUnlockDialog from '@/components/storage/BucketUnlockDialog.vue'
import Badge from '@/components/ui/Badge.vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import Select from '@/components/ui/Select.vue'
import Spinner from '@/components/ui/Spinner.vue'
import type { BucketEncryptionResponse, BucketKeyGeneration } from '@/lib/api'
import { ROLE_LABEL, actionError as actionMessage, durationOptions, keyGenerations, unlockView } from '@/lib/bucketEncryption'
import { stateVariant } from '@/lib/stateBadge'
import type { UnlockOutcome } from '@/lib/vault/bucketUnlock'
import { KeyRound } from '@lucide/vue'

const props = defineProps<{
  bucket: string
  status: BucketEncryptionResponse
  busy: boolean
  outcomeUnknown: boolean
  unlock: (generation: number, durationMs?: number) => Promise<UnlockOutcome | null>
  extend: (generation: number, durationMs?: number) => Promise<unknown>
  lock: () => Promise<unknown>
}>()

const keys = computed(() => keyGenerations(props.status))
const caller = computed(() => props.status.caller)
const nodeManaged = computed(() => props.status.mode === 'node_managed')
const extendOptions = computed(() => durationOptions(props.status.max_unlock_ms))
const extendBy = reactive<Record<number, string>>({})
const unlockTarget = ref<BucketKeyGeneration | null>(null)
const actionError = ref<string | null>(null)
// What is on its way: the generation being extended, or the lock of all keys.
const sent = ref<number | 'lock' | null>(null)

function canUnlock(key: BucketKeyGeneration): boolean {
  return key.unlock.state === 'locked' && caller.value.holder && (key.role === 'source' || caller.value.ready_copy)
}

function canExtend(key: BucketKeyGeneration): boolean {
  return (
    !nodeManaged.value && key.unlock.state === 'unlocked' && caller.value.holder && Boolean(key.unlock.session_id)
  )
}

// A locked key of an Aruna-managed bucket opens only with somebody's own copy, or when the node starts.
const canLock = computed(
  () =>
    keys.value.list.some((key) => key.unlock.state === 'unlocked') &&
    (nodeManaged.value ? caller.value.ready_copy : caller.value.holder || caller.value.admin),
)
const anyAction = computed(() => canLock.value || keys.value.list.some((key) => canUnlock(key) || canExtend(key)))

async function act(what: number | 'lock', work: () => Promise<unknown>) {
  if (sent.value !== null) return
  actionError.value = null
  sent.value = what
  try {
    await work()
  } catch (cause) {
    actionError.value = actionMessage(cause)
  } finally {
    sent.value = null
  }
}

function extendKey(key: BucketKeyGeneration) {
  const chosen = extendBy[key.generation]
  return act(key.generation, () => props.extend(key.generation, chosen ? Number(chosen) : undefined))
}
</script>

<template>
  <section data-key-access>
    <SectionHeading title="Key access" :icon="KeyRound"><template #actions><slot /></template></SectionHeading>
    <div class="surface space-y-3 p-5">
      <Notice v-if="!keys.reported" tone="info">
        The node did not list its key generations, so only the active key is shown.
      </Notice>
      <ul class="divide-y divide-border-subtle">
        <li v-for="key in keys.list" :key="key.generation" class="space-y-1.5 py-3" :data-generation="key.generation">
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <span class="font-medium text-foreground">{{ ROLE_LABEL[key.role] ?? 'Key' }}</span>
            <span class="text-xs text-muted-foreground">generation {{ key.generation }}</span>
            <Badge state :variant="stateVariant(unlockView(key.unlock, nodeManaged).label)">
              {{ unlockView(key.unlock, nodeManaged).label }}
            </Badge>
          </div>
          <p class="break-all text-xs text-muted-foreground">
            Fingerprint <span class="font-mono">{{ key.fingerprint }}</span>
          </p>
          <p class="text-xs text-muted-foreground">
            {{ unlockView(key.unlock, nodeManaged).detail }}
            <template v-if="key.role === 'source'">This key is needed until the stored versions are rewritten.</template>
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <Button v-if="canUnlock(key)" size="sm" :disabled="busy || outcomeUnknown" @click="unlockTarget = key">
              Unlock
            </Button>
            <template v-if="canExtend(key) || sent === key.generation">
              <Select
                class="w-56"
                :model-value="extendBy[key.generation] ?? ''"
                :options="extendOptions"
                aria-label="Extend the unlock by"
                @update:model-value="(value: string) => (extendBy[key.generation] = value)"
              />
              <Button size="sm" variant="outline" :disabled="busy" :aria-busy="sent === key.generation" @click="extendKey(key)">
                <Spinner v-if="sent === key.generation" label="Extending the unlock" class="text-current" /> Extend
              </Button>
            </template>
          </div>
        </li>
      </ul>
      <div class="flex flex-wrap items-center gap-2">
        <template v-if="canLock">
          <Button size="sm" variant="outline" :disabled="busy" :aria-busy="sent === 'lock'" @click="act('lock', lock)">
            <Spinner v-if="sent === 'lock'" label="Locking the keys" class="text-current" /> Lock all keys
          </Button>
          <span class="text-xs text-muted-foreground">Locks every key of this bucket at once, previous keys included.</span>
        </template>
        <span v-if="!anyAction" class="text-xs text-muted-foreground">No key action is open to you right now.</span>
      </div>
      <Notice v-if="actionError" tone="error">{{ actionError }}</Notice>
    </div>

    <BucketUnlockDialog
      :open="unlockTarget !== null"
      :bucket="bucket"
      :generation="unlockTarget?.generation ?? 0"
      :role="unlockTarget?.role ?? 'active'"
      :max-unlock-ms="status.max_unlock_ms"
      :node-managed="nodeManaged"
      :unlock="unlock"
      @update:open="(open: boolean) => !open && (unlockTarget = null)"
    />
  </section>
</template>
