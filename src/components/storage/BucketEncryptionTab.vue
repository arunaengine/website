<script setup lang="ts">
// The encryption of one bucket as the node that hosts it reports it: mode, lock
// state, key fingerprint, format, holders, recovery and any rewrite that runs.
import { computed, toRef } from 'vue'
import BucketEncryptionSettings from '@/components/storage/BucketEncryptionSettings.vue'
import BucketHoldersSection from '@/components/storage/BucketHoldersSection.vue'
import BucketKeyAccess from '@/components/storage/BucketKeyAccess.vue'
import BucketRequestsSection from '@/components/storage/BucketRequestsSection.vue'
import BucketRekeySection from '@/components/storage/BucketRekeySection.vue'
import BucketTokensSection from '@/components/storage/BucketTokensSection.vue'
import Badge from '@/components/ui/Badge.vue'
import DetailList, { type Detail } from '@/components/ui/DetailList.vue'
import DocsLink from '@/components/ui/DocsLink.vue'
import NodeLabel from '@/components/ui/NodeLabel.vue'
import Notice from '@/components/ui/Notice.vue'
import RefreshButton from '@/components/ui/RefreshButton.vue'
import SectionSkeleton from '@/components/ui/SectionSkeleton.vue'
import { useBucketEncryption } from '@/composables/useBucketEncryption'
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
import { KeyRound } from '@lucide/vue'

const props = defineProps<{ bucket: string; nodeId: string | null; groupId: string | null }>()

const encryption = useBucketEncryption(toRef(props, 'bucket'), toRef(props, 'nodeId'), toRef(props, 'groupId'))
const { status, compression, state, error, refreshing, busy, outcomeUnknown } = encryption

const encrypted = computed(() => Boolean(status.value && status.value.mode !== 'off'))
const stale = computed(() => state.value === 'stale')
const lock = computed(() => {
  if (!status.value) return null
  if (stale.value) return { label: 'Unknown', detail: 'The last read failed, so the lock state is not known right now.' }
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
  items.push({ label: 'Compression', value: compressionSummary(compression.value, encrypted.value) })
  return items
})

const permitted = computed(() => {
  const caller = status.value?.caller
  if (!caller) return []
  const lines: string[] = []
  // Key holding says nothing on a bucket without encryption.
  if (encrypted.value && caller.holder && caller.ready_copy) lines.push('You hold a ready copy of the bucket key: you may unlock, extend and lock.')
  else if (encrypted.value && caller.holder) lines.push('You are a key holder, but your copy is not ready. It is made at the next unlock.')
  if (caller.admin) lines.push('As a group admin you may lock, change the mode, manage key holders and rotate the key.')
  if (!lines.length) lines.push('You may read this state. Unlocking and settings need a key holder or a group admin.')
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
  <div class="space-y-5">
    <Notice v-if="outcomeUnknown" tone="warning" title="The last unlock was not confirmed" data-unconfirmed>
      Unlocking stays blocked until the node reports its state again; the key is never sent twice on its own.
    </Notice>
    <SectionSkeleton v-if="state === 'loading'" label="Loading the encryption state" />
    <Notice v-else-if="state === 'missing'" tone="info" title="Encryption is not reported here">
      The node that hosts this bucket does not report its encryption. It may run an older Aruna version.
    </Notice>
    <Notice v-else-if="state === 'refused'" tone="warning">
      You may not read the encryption settings of this bucket.
    </Notice>
    <Notice v-else-if="state === 'unresolved'" tone="warning">
      The node that hosts this bucket publishes no API address, so its encryption cannot be read from here.
    </Notice>
    <Notice v-else-if="state === 'failed'" tone="error" :title="error ?? undefined">
      The encryption state is unknown until the node answers.
      <RefreshButton class="mt-2" label="Read the state again" :busy="refreshing" @click="encryption.load()" />
    </Notice>

    <template v-else-if="status">
      <Notice v-if="stale" tone="warning" title="This state may be out of date" data-stale>
        The node did not answer the last read: {{ error }}. Below is what it reported before. Changes wait until it
        answers again.
        <RefreshButton class="mt-2" label="Read the state again" :busy="refreshing" @click="encryption.load()" />
      </Notice>
      <section class="surface">
        <header class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-5 py-4">
          <KeyRound class="size-4 text-primary" />
          <h2 class="font-display text-sm font-semibold text-foreground">Encryption</h2>
          <DocsLink icon topic="encrypted-buckets" />
          <Badge state v-if="lock" :variant="stateVariant(lock.label)" data-lock-state>{{ lock.label }}</Badge>
          <span class="ml-auto inline-flex items-center gap-2 text-xs text-muted-foreground">
            <template v-if="encryption.nodeId.value">
              Reported by <NodeLabel :node-id="encryption.nodeId.value" size="sm" />
            </template>
            <RefreshButton size="xs" sr-label="Read the encryption state again" :busy="refreshing" @click="encryption.load()" />
          </span>
        </header>
        <div class="space-y-4 px-5 py-4">
          <p v-if="lock" class="text-xs text-muted-foreground">{{ lock.detail }}</p>
          <DetailList :items="details" />
          <div v-if="encrypted" class="flex flex-wrap items-center gap-2 text-xs">
            <span class="text-muted-foreground">Recovery</span>
            <Badge state :variant="stateVariant(recovery.label)" data-recovery>{{ recovery.label }}</Badge>
            <span class="text-muted-foreground">{{ recovery.detail }}</span>
          </div>
          <p v-for="line in permitted" :key="line" class="text-xs text-muted-foreground">{{ line }}</p>
        </div>
      </section>


      <section v-if="transition" class="surface" data-transition>
        <header class="flex flex-wrap items-center gap-2 border-b border-border-subtle px-5 py-4">
          <h2 class="font-display text-sm font-semibold text-foreground">{{ transition.title }}</h2>
          <Badge state :variant="stateVariant(transition.state)">{{ transition.state }}</Badge>
        </header>
        <div class="space-y-2 px-5 py-4 text-xs text-muted-foreground">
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

      <BucketEncryptionSettings
        v-if="caller?.admin"
        :status="status"
        :busy="Boolean(busy) || stale"
        :save="encryption.save"
        :rotate="encryption.rotate"
      />

      <Notice v-if="encrypted || keyCount" tone="warning" :lines="WARNINGS" />
    </template>
  </div>
</template>
