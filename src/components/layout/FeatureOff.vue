<script setup lang="ts">
// Why a feature is off for the person's group on this node, who can turn it on, what still works,
// and where it is on. Through a needed feature, the level that turned that one off decides whom to ask.
// With `older`, an older portal switch hides it from members while the policy sets nothing for it.
import { computed } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { ArrowLeft } from '@lucide/vue'
import PageHeader from '@/components/dashboard/PageHeader.vue'
import Button from '@/components/ui/Button.vue'
import Notice from '@/components/ui/Notice.vue'
import { featureAnswer } from '@/composables/aruna/effectiveFeatures'
import { nodeInfo } from '@/composables/aruna/state'
import { useAruna } from '@/composables/useAruna'
import { useFeatureNodes } from '@/composables/useFeatureNodes'
import { activeGroupId } from '@/composables/useGroupSelection'
import { useRealmNodes } from '@/composables/useRealmNodes'
import type { FeatureState } from '@/lib/api'
import { reasonWords } from '@/lib/featurePolicy'
import { FEATURE_KEEPS, FEATURES, featureVerb, nodeFeature, type FeatureInfo } from '@/lib/features'

const props = defineProps<{ info: FeatureInfo; state?: FeatureState; canGoBack: boolean; older?: boolean }>()

const router = useRouter()
const { isRealmAdmin, myGroups } = useAruna()
const { displayName } = useRealmNodes()
const group = computed(() => activeGroupId.value || null)
const groupName = computed(() => myGroups.value.find((entry) => entry.id === group.value)?.name ?? null)
const localId = computed(() => nodeInfo.value?.node.peer_id ?? null)
const nodeName = computed(() => displayName(localId.value))
const nodes = useFeatureNodes(() => group.value)

// The chain down to the feature that is off by itself.
const chain = computed(() => {
  const answer = featureAnswer(group.value)?.features ?? {}
  const steps: { info: FeatureInfo; state: FeatureState }[] = [{ info: props.info, state: props.state ?? { state: 'off', reason: 'realm' } }]
  for (let step = steps[0]!; step.state.reason === 'dependency' && step.state.dependency && steps.length < 5; ) {
    const parent = nodeFeature(step.state.dependency)
    const parentState = answer[step.state.dependency]
    if (!parent || !parentState) break
    step = { info: parent, state: parentState }
    steps.push(step)
  }
  return steps
})
const root = computed(() => chain.value[chain.value.length - 1]!)
const why = computed(() =>
  props.older
    ? `A realm admin hid ${props.info.label} from members with an older portal switch.`
    : chain.value.map((step) => reasonWords(step.info, step.state, nodeName.value, groupName.value)).join(' '),
)
const byPolicy = computed(() => props.older || ['realm', 'group', 'default'].includes(root.value.state.reason))
const ask = computed(() => {
  const label = root.value.info.label
  if (root.value.state.reason === 'node') return `Only the operator of ${nodeName.value} can turn ${label} on there.`
  if (root.value.state.reason === 'unreadable') return 'It is known again once the node can read the realm settings.'
  return byPolicy.value && !isRealmAdmin.value ? `Ask a realm admin to turn ${label} on.` : ''
})
const lines = computed(() => {
  const info = props.info
  // Nothing is refused here: the older switch only kept the feature out of members' menus.
  if (props.older) return []
  const out = [...FEATURE_KEEPS]
  if (info.still) out.push(info.still)
  out.push(`${info.stops} wait until ${info.label} ${featureVerb(info)} on again.${info.note ? ` ${info.note}` : ''}`)
  const others = nodes.list.value.filter((node) => node.id !== localId.value && node.answer?.features[info.node]?.state === 'on').map((node) => node.name)
  if (others.length && groupName.value) out.push(`On for ${groupName.value} on ${others.join(', ')}.`)
  const answer = featureAnswer(group.value)?.features ?? {}
  const dependents = FEATURES.filter((other) => other.needs === info.key && answer[other.node]?.reason === 'dependency' && answer[other.node]?.dependency === info.node)
  if (dependents.length) {
    const names = dependents.map((other) => other.label).join(', ').replace(/, ([^,]*)$/, ' and $1')
    out.push(`${names} ${dependents.length === 1 && featureVerb(dependents[0]!) === 'is' ? 'needs' : 'need'} ${info.label} and ${dependents.length === 1 && featureVerb(dependents[0]!) === 'is' ? 'is' : 'are'} off here too.`)
  }
  return out
})
</script>

<template>
  <PageHeader :title="info.label" :description="groupName ? `${groupName} on ${nodeName}` : nodeName" />
  <div class="w-full px-4 py-6 sm:px-6">
    <Notice :title="`${info.label} ${featureVerb(info)} off`">
      <p>{{ ask ? `${why} ${ask}` : why }}</p>
      <ul v-if="lines.length" class="mt-1 list-disc space-y-0.5 pl-4">
        <li v-for="(line, index) in lines" :key="index">{{ line }}</li>
      </ul>
      <div class="mt-2 flex flex-wrap gap-2">
        <Button v-if="canGoBack" size="sm" variant="outline" @click="router.back()"><ArrowLeft class="h-3.5 w-3.5" /> Back</Button>
        <Button v-if="byPolicy && isRealmAdmin" size="sm" variant="outline" as-child>
          <RouterLink :to="{ name: 'admin', query: { tab: 'portal-features' } }">Change in Admin, Features</RouterLink>
        </Button>
        <Button v-if="group && groupName" size="sm" variant="outline" as-child>
          <RouterLink :to="{ name: 'group', params: { id: group }, query: { tab: 'features' } }">Features of {{ groupName }}</RouterLink>
        </Button>
      </div>
    </Notice>
  </div>
</template>
