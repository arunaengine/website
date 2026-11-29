<script setup lang="ts">
// What a policy change does before it is saved: one line per scope that gains or loses a feature,
// then nodes that keep a feature off themselves, and exceptions the change drops.
import { computed } from 'vue'
import Notice from '@/components/ui/Notice.vue'
import type { FeatureKey, FeaturePolicy } from '@/lib/api'
import { consequences, realmSentence, type NodeView } from '@/lib/featurePolicy'
import { FEATURE_KEEPS, nodeFeature } from '@/lib/features'

const props = defineProps<{
  before: FeaturePolicy | null
  after: FeaturePolicy | null
  nodes: NodeView[]
  legacyCompute?: boolean
  groupName: (id: string) => string
  /** One sentence per changed feature on what holds after saving. */
  afterLines?: boolean
}>()

const label = (key: FeatureKey | undefined) => (key && nodeFeature(key)?.label) || String(key)
const result = computed(() => consequences(props.before, props.after, props.legacyCompute))
const touched = computed(() => [...new Set([...result.value.changed, ...result.value.moves.map((move) => move.key)])])

const lines = computed(() => {
  const out: { kind: string; who?: string; text: string }[] = []
  const scopes = [...new Set(result.value.moves.map((move) => move.scope))].sort((a, b) => (a ? 1 : 0) - (b ? 1 : 0))
  for (const scope of scopes) {
    const who = scope ? props.groupName(scope) : 'Groups without their own setting'
    const moves = result.value.moves.filter((move) => move.scope === scope)
    const words = (gain: boolean) =>
      moves.filter((move) => move.gain === gain).map((move) => label(move.key) + (move.via ? ` (${gain ? 'with' : 'needs'} ${label(move.via)})` : '')).join(', ')
    if (words(false)) out.push({ kind: 'Loses', who, text: words(false) })
    if (words(true)) out.push({ kind: 'Gains', who, text: words(true) })
  }
  if (!result.value.moves.length && result.value.changed.length) out.push({ kind: 'No effect', text: 'No group gains or loses a feature with this change.' })
  for (const node of props.nodes) {
    if (!node.off) {
      out.push({ kind: 'Node', who: node.name, text: 'cannot read the realm settings or did not answer. Its answers stay unknown until it can.' })
      continue
    }
    const kept = touched.value.filter((key) => node.off!.includes(key))
    if (kept.length) out.push({ kind: 'Node', who: node.name, text: `keeps ${kept.map(label).join(', ')} off with its own configuration.` })
  }
  for (const drop of result.value.dropped) {
    const why = props.after?.features[drop.key] ? 'Off for all groups ignores them.' : 'The built-in default has none.'
    out.push({ kind: 'Removed', text: `${drop.count} group exception${drop.count === 1 ? '' : 's'} of ${label(drop.key)}. ${why}` })
  }
  return out
})
</script>

<template>
  <div class="space-y-3">
    <ul v-if="afterLines && result.changed.length" class="space-y-1 text-sm text-foreground">
      <li v-for="key in result.changed" :key="key">After saving, <b class="font-medium">{{ label(key) }}</b>: {{ realmSentence(after, key, nodes, legacyCompute) }}.</li>
    </ul>
    <ul class="space-y-1.5 text-sm">
      <li v-for="(line, index) in lines" :key="index" class="grid grid-cols-[5rem_minmax(0,1fr)] items-baseline gap-2">
        <span class="text-xs font-medium text-muted-foreground">{{ line.kind }}</span>
        <span class="text-foreground"><b v-if="line.who" class="font-medium">{{ line.who }}</b>{{ line.who ? (line.kind === 'Node' ? ' ' : ': ') : '' }}{{ line.text }}</span>
      </li>
    </ul>
    <Notice v-if="result.offs" tone="warning">
      Off deletes nothing. New starts and writes are refused while a feature is off. {{ FEATURE_KEEPS.join(' ') }}
    </Notice>
  </div>
</template>
