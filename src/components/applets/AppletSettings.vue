<script setup lang="ts">
// The Settings tab: who may open the applet and guests, other sites that may frame it, and the
// workflows its form starts. Linking matters only for an applet that takes input, or once a link exists.
import { computed } from 'vue'
import AccessSection from './AccessSection.vue'
import EmbedSection from './EmbedSection.vue'
import LinkSection from './LinkSection.vue'
import { useWorkspace } from './workspace'

const { applet } = useWorkspace()
const takes = computed(() => {
  const grants = [applet.value.grants, applet.value.pending?.grants]
  return (applet.value.automation_ids ?? []).length > 0 || grants.some((entry) => Boolean(entry?.submissions || entry?.start))
})
</script>

<template>
  <div class="space-y-6">
    <div class="grid gap-6 xl:grid-cols-2">
      <AccessSection />
      <EmbedSection />
    </div>
    <LinkSection v-if="takes" />
  </div>
</template>
