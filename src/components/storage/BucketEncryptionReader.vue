<script setup lang="ts">
// The encryption rows of a person who may not change them, with the slots of BucketEncryptionSettings.
import { Lock, LockOpen } from '@lucide/vue'
import SettingRow from '@/components/storage/SettingRow.vue'
import type { BucketEncryptionResponse } from '@/lib/api'

defineProps<{ status: BucketEncryptionResponse }>()
</script>

<template>
  <div class="divide-y divide-border-subtle">
    <SettingRow label="Encryption" :icon="status.mode === 'off' ? LockOpen : Lock">
      <template #hint><slot name="hint" /></template>
      <slot name="state" />
    </SettingRow>
    <slot />
  </div>
</template>
