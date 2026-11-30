<script setup lang="ts">
// The page of a route with the meta `feature`. Off for the person's group on this node: the page
// says why instead of opening. Hidden by the person or not known right now: it says so and opens.
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, RefreshCw } from '@lucide/vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import FeatureOff from '@/components/layout/FeatureOff.vue'
import { nodeInfo } from '@/composables/aruna/state'
import { usePortalFeatures } from '@/composables/usePortalFeatures'
import { useRealmNodes } from '@/composables/useRealmNodes'
import { reasonWords } from '@/lib/featurePolicy'
import { featureAvailable, featureInfo, featureVerb, type PortalFeature } from '@/lib/features'

const route = useRoute()
const router = useRouter()
const { hidden, olderHidden, stateOf, loadState, reload, setHidden } = usePortalFeatures()
const { displayName } = useRealmNodes()

const info = computed(() => {
  const key = route.meta.feature as PortalFeature | undefined
  return key && featureAvailable(key) ? featureInfo(key) : undefined
})
const state = computed(() => (info.value ? stateOf(info.value.key) : null))
const nodeName = computed(() => displayName(nodeInfo.value?.node.peer_id))
const verdict = computed(() => {
  if (!info.value) return 'open'
  // A page of what already ran stays readable; only starting something new is off.
  if (state.value?.state === 'off') return route.meta.readable === true ? 'read' : 'off'
  if (olderHidden(info.value.key) && !hidden(info.value.key)) return 'older'
  if (state.value?.state === 'unknown' || (!state.value && loadState() === 'failed')) return 'unknown'
  return hidden(info.value.key) ? 'hidden' : 'open'
})
const them = computed(() => (info.value && featureVerb(info.value) === 'are' ? 'them' : 'it'))
const canGoBack = computed(() => typeof window !== 'undefined' && Boolean(window.history.state?.back))
</script>

<template>
  <FeatureOff v-if="info && verdict === 'off' && state" :info="info" :state="state" :can-go-back="canGoBack" />
  <FeatureOff v-else-if="info && verdict === 'older'" :info="info" :can-go-back="canGoBack" older />
  <div v-else-if="info && (verdict === 'unknown' || verdict === 'hidden')" class="w-full px-4 pt-6 sm:px-6">
    <Notice v-if="verdict === 'unknown'" :title="`${info.label} ${featureVerb(info)} not known right now`">
      <p>{{ state ? reasonWords(info, state, nodeName, null) : `${nodeName} did not say whether ${info.label} ${featureVerb(info)} on.` }} The node checks again on every start and write.</p>
      <Button size="sm" variant="outline" class="mt-2" @click="reload()"><RefreshCw class="h-3.5 w-3.5" /> Try again</Button>
    </Notice>
    <Notice v-else :title="`${info.label} ${featureVerb(info)} hidden`">
      <p>Turn {{ them }} on in Settings to see {{ them }} in the menu.</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button v-if="canGoBack" size="sm" variant="outline" @click="router.back()"><ArrowLeft class="h-3.5 w-3.5" /> Back</Button>
        <Button size="sm" variant="outline" @click="setHidden(info.key, false)">Show {{ info.label }}</Button>
      </div>
    </Notice>
  </div>
  <div v-else-if="info && verdict === 'read'" class="w-full px-4 pt-6 sm:px-6">
    <Notice :title="`${info.label} ${featureVerb(info)} off for this group`" data-feature-read>
      <p>What already ran stays readable here. Nothing new can start.</p>
    </Notice>
  </div>
  <slot v-if="verdict !== 'off' && verdict !== 'older'" />
</template>
