<script setup lang="ts">
// The encryption of one bucket as the node that hosts it reports it: mode, lock
// state, key fingerprint, format, holders, recovery and any rewrite that runs.
import { computed, toRef } from 'vue'
import BucketEncryptionReader from '@/components/storage/BucketEncryptionReader.vue'
import BucketEncryptionSettings from '@/components/storage/BucketEncryptionSettings.vue'
import BucketHoldersSection from '@/components/storage/BucketHoldersSection.vue'
import BucketKeyAccess from '@/components/storage/BucketKeyAccess.vue'
import BucketRequestsSection from '@/components/storage/BucketRequestsSection.vue'
import BucketRekeySection from '@/components/storage/BucketRekeySection.vue'
import BucketTokensSection from '@/components/storage/BucketTokensSection.vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import Badge from '@/components/ui/Badge.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import InfoHint from '@/components/ui/InfoHint.vue'
import Notice from '@/components/ui/Notice.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import { useBucketEncryption } from '@/composables/useBucketEncryption'
import { useRealmNodes } from '@/composables/useRealmNodes'
import {
  blockKeysLabel,
  cipherLabel,
  compressionSummary,
  holderSummary,
  keyGenerations,
  lockView,
  maxUnlockLabel,
  modeLabel,
  recoverySummary,
  transitionView,
} from '@/lib/bucketEncryption'
import { stateVariant } from '@/lib/stateBadge'
import { FileArchive, RefreshCcw } from '@lucide/vue'

const props = defineProps<{ bucket: string; nodeId: string | null; groupId: string | null }>()

const encryption = useBucketEncryption(toRef(props, 'bucket'), toRef(props, 'nodeId'), toRef(props, 'groupId'))
const { status, compression, state, error, refreshing, busy, outcomeUnknown } = encryption
const { displayName } = useRealmNodes()
const reporter = computed(() => (encryption.nodeId.value ? displayName(encryption.nodeId.value) : ''))
// The page header holds the reload of the open section.
defineExpose({ refreshing, reload: () => encryption.load() })

const encrypted = computed(() => Boolean(status.value && status.value.mode !== 'off'))
const stale = computed(() => state.value === 'stale')
const lock = computed(() => {
  if (!status.value) return null
  if (stale.value) return { label: 'Unknown', detail: 'Last read failed. Lock state unknown.' }
  return lockView(status.value)
})
const recovery = computed(() => recoverySummary(status.value?.recovery ?? null))
const transition = computed(() => (status.value?.transition ? transitionView(status.value.transition) : null))

const details = computed<Detail[]>(() => {
  const current = status.value
  if (!current) return []
  // The settings below hold the mode for an admin, and the state above says when it is off.
  const items: Detail[] = encrypted.value && !caller.value?.admin ? [{ label: 'Mode', value: modeLabel(current.mode) }] : []
  if (encrypted.value) {
    items.push(
      { label: 'Key fingerprint', value: current.fingerprint ?? 'Unknown', mono: true },
      { label: 'Key generation', value: String(current.key_generation) },
      // An admin reads and changes these in the settings below.
      ...(caller.value?.admin ? [] : [{ label: 'Cipher', value: cipherLabel(current.cipher) }, { label: 'Block keys', value: blockKeysLabel(current.block_keys) }]),
    )
    if (current.mode !== 'node_managed' && !caller.value?.admin) {
      items.push({ label: 'Longest unlock', value: maxUnlockLabel(current.max_unlock_ms) })
    }
    items.push({ label: 'Key holders', value: holderSummary(current.holders) })
  }
  return items
})

const permitted = computed(() => {
  const caller = status.value?.caller
  if (!caller) return []
  const lines: string[] = []
  // Key holding says nothing on a bucket without encryption.
  if (encrypted.value && caller.holder && caller.ready_copy) lines.push('Your key is ready')
  else if (encrypted.value && caller.holder) lines.push('Your key is ready after the next unlock')
  // An admin changes the settings below, so only others are told that they cannot.
  if (!lines.length && !caller.admin) lines.push(encrypted.value ? 'Read only. Ask a key holder or group admin.' : 'Only a group admin can change this')
  return lines
})

const caller = computed(() => status.value?.caller)
const keyCount = computed(() => (status.value ? keyGenerations(status.value).list.length : 0))

const WARNINGS = [
  'An unlock lets every reader with access on this node read the bucket until it locks.',
  'While locked, people with a key for a folder or file can still read it. They cannot unlock the bucket.',
  'A node restart locks vault-locked buckets.',
]
</script>

<template>
  <div class="space-y-8">
    <Notice v-if="outcomeUnknown" tone="warning" title="Unlock unconfirmed" data-unconfirmed>
      Unlocking stays blocked until the node reports its state again; the key is never sent twice on its own.
    </Notice>
    <SectionSkeleton v-if="state === 'loading'" label="Loading the encryption state" />
    <Notice v-else-if="state === 'missing'" tone="info" title="Encryption is not reported here">
      The node that hosts this bucket does not report its encryption. It may run an older Aruna version.
    </Notice>
    <Notice v-else-if="state === 'refused'" tone="warning">
      Encryption settings access denied
    </Notice>
    <Notice v-else-if="state === 'unresolved'" tone="warning">
      Hosting node API unavailable. Encryption unknown.
    </Notice>
    <Notice v-else-if="state === 'failed'" tone="error" :title="error ?? undefined">
      Waiting for node. Encryption unknown.
      <RefreshButton class="mt-2" label="Read the state again" :busy="refreshing" @click="encryption.load()" />
    </Notice>

    <template v-else-if="status">
      <Notice v-if="stale" tone="warning" title="Possibly outdated" data-stale>
        The node did not answer the last read: {{ error }}. Below is what it reported before. Changes wait until it
        answers again.
        <RefreshButton class="mt-2" label="Read the state again" :busy="refreshing" @click="encryption.load()" />
      </Notice>
      <section>
        <!-- What the node reported, the settings an admin changes and their Save stand in one card. -->
        <component
          :is="caller?.admin ? BucketEncryptionSettings : BucketEncryptionReader"
          class="surface"
          :status="status"
          v-bind="caller?.admin ? { busy: Boolean(busy) || stale, save: encryption.save, rotate: encryption.rotate } : {}"
        >
          <template #hint><InfoHint v-if="reporter" name="About the encryption state" :label="`Reported by ${reporter}`" /></template>
          <template #state>
            <!-- "Not encrypted" is a plain value, and an admin reads it as "Off" in the select. -->
            <template v-if="lock?.label === 'Not encrypted'"><span v-if="!caller?.admin" class="text-foreground" data-lock-state>{{ lock.label }}</span></template>
            <template v-else-if="lock">
              <Badge state :variant="stateVariant(lock.label)" data-lock-state>{{ lock.label }}</Badge>
              <span>{{ lock.detail }}</span>
            </template>
          </template>
          <!-- An admin reads the value where the other rows have their select. -->
          <SettingRow label="Compression" :icon="FileArchive">
            <span v-if="!caller?.admin" class="text-foreground">{{ compressionSummary(compression, encrypted) }}</span>
            <template v-if="caller?.admin" #action><span class="w-40 px-3 text-sm text-foreground sm:w-60">{{ compressionSummary(compression, encrypted) }}</span></template>
          </SettingRow>
          <div v-if="details.length || encrypted || permitted.length" class="space-y-5 p-5">
            <DetailList v-if="details.length" :items="details" />
            <div v-if="encrypted" class="flex flex-wrap items-center gap-2 text-xs">
              <span class="text-muted-foreground">Recovery</span>
              <Badge state :variant="stateVariant(recovery.label)" data-recovery>{{ recovery.label }}</Badge>
              <span class="text-muted-foreground">{{ recovery.detail }}</span>
            </div>
            <p v-for="line in permitted" :key="line" class="text-xs text-muted-foreground">{{ line }}</p>
          </div>
        </component>
      </section>

      <section v-if="transition" data-transition>
        <SectionHeading :title="transition.title" :icon="RefreshCcw">
          <template #actions><Badge state :variant="stateVariant(transition.state)">{{ transition.state }}</Badge></template>
        </SectionHeading>
        <div class="surface space-y-2 p-5 text-xs text-muted-foreground">
          <p>{{ transition.detail }}</p>
          <Notice v-if="status.transition?.blocked_reason" tone="warning">{{ status.transition.blocked_reason }}</Notice>
        </div>
      </section>

      <BucketKeyAccess
        v-if="keyCount"
        :bucket="bucket"
        :status="status"
        :busy="Boolean(busy) || stale"
        :outcome-unknown="outcomeUnknown"
        :unlock="encryption.unlock"
        :extend="encryption.extend"
        :lock="encryption.lock"
      />

      <BucketHoldersSection
        v-if="(encrypted || keyCount) && (caller?.holder || caller?.admin)"
        :bucket="bucket"
        :can-manage="Boolean(caller?.admin)"
        :frozen="stale"
        :source="encryption"
      />

      <BucketRequestsSection
        v-if="(encrypted || keyCount) && caller?.holder"
        :bucket="bucket"
        :node-id="encryption.nodeId.value"
        :source="encryption"
      />

      <BucketRekeySection
        v-if="status.abe && (caller?.holder || caller?.admin)"
        :bucket="bucket"
        :source="encryption"
        :frozen="stale"
      />

      <BucketTokensSection
        v-if="(encrypted || keyCount) && (caller?.holder || caller?.admin)"
        :bucket="bucket"
        :source="encryption"
      />

      <Notice v-if="encrypted || keyCount" tone="warning" :lines="WARNINGS" />
    </template>
  </div>
</template>
