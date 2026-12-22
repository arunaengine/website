<script setup lang="ts">
// Realm admin view of the rules that govern where copies of data may be
// stored. Record placement, which decides where dataset records and system
// jobs live, is a different tab and a different machine.
import { computed, watch } from 'vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import Skeleton from '@/components/ui/Skeleton.vue'
import PlacementBuckets from '@/components/placement/PlacementBuckets.vue'
import PlacementEnforcement from '@/components/storage/PlacementEnforcement.vue'
import PolicyLibrary from '@/components/storage/PolicyLibrary.vue'
import { useAruna } from '@/composables/useAruna'
import { usePlacementPolicies } from '@/composables/usePlacementPolicies'
import { ShieldCheck } from '@lucide/vue'

defineProps<{ revision?: number }>()
const { bootstrapped, currentUser, isRealmAdmin } = useAruna()
const { placementAdminEnabled, loadPolicyPage } = usePlacementPolicies()

const ready = computed(
  () => bootstrapped.value && placementAdminEnabled.value && Boolean(currentUser.value) && isRealmAdmin.value,
)

let loaded = false
watch(
  ready,
  (isReady) => {
    if (!isReady || loaded) return
    loaded = true
    void loadPolicyPage()
  },
  { immediate: true },
)
</script>

<template>
  <div>
    <div v-if="!bootstrapped" class="w-full px-4 sm:px-6 space-y-3 py-6">
      <Skeleton class="h-24" />
      <Skeleton class="h-40" />
    </div>

    <div v-else-if="!placementAdminEnabled" class="w-full px-4 sm:px-6 py-6">
      <section class="surface mx-auto max-w-xl p-8">
        <EmptyState
          title="Data placement is not enabled on this portal"
          description="Set features.placementAdmin in portal-config.json for a backend that serves the placement routes."
        >
          <template #icon><ShieldCheck class="size-8" /></template>
        </EmptyState>
      </section>
    </div>

    <div v-else class="w-full space-y-8 px-4 py-6 sm:px-6">
      <PolicyLibrary />

      <PlacementBuckets :ready="ready" :revision="revision" />

      <PlacementEnforcement :ready="ready" :revision="revision" />
    </div>
  </div>
</template>
