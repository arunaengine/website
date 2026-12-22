<script setup lang="ts">
// Every node checks a read for itself, so a grant on this bucket names every node with *.
import CopyButton from '@/components/ui/CopyButton.vue'
import SectionHeading from '@/components/ui/SectionHeading.vue'
import StorageFeatureLink from '@/components/distributed/StorageFeatureLink.vue'
import type { LiveState } from '@/lib/distribution'
import { KeyRound } from '@lucide/vue'

defineProps<{ live: LiveState }>()
</script>

<template>
  <section>
    <SectionHeading title="Grants on every node" :icon="KeyRound">
      <template #actions>
        <StorageFeatureLink icon question="nodes" />
      </template>
    </SectionHeading>
    <div class="surface space-y-2 p-5 text-xs text-muted-foreground">
      <p>A read that pulls from another node is checked on that node. Use * for the node, so the grant reaches every node.</p>
      <p>
        <code class="break-all rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{{ live.recommendedGrant }}</code>
        <CopyButton :value="live.recommendedGrant" label="Copy the node glob" class="ml-1 align-middle" />
      </p>
    </div>
  </section>
</template>
