<script setup lang="ts">
// Warns while a role names single nodes of a bucket that is stored on several nodes.
import { toRef } from 'vue'
import PermissionNotice from '@/components/distributed/PermissionNotice.vue'
import { useGrantGaps } from '@/composables/useGrantGaps'

const props = defineProps<{ paths: string[]; role: string }>()

const { gaps } = useGrantGaps(toRef(props, 'paths'))
</script>

<template>
  <div v-if="gaps.length" class="mt-3 space-y-2">
    <PermissionNotice
      v-for="warning in gaps"
      :key="warning.bucket"
      :holder="role || 'This role'"
      :missing="warning.missing"
      :glob="warning.glob"
    />
  </div>
</template>
