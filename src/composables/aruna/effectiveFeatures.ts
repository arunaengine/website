// The features in effect per node and group, asked once per session.
// Not asked, loading, failed and refused reads stay `unknown`; they never become `on` or `off`.
import { ref } from 'vue'
import { ApiError, getEffectiveFeatures, type EffectiveFeatures, type FeatureKey, type FeatureStateValue } from '@/lib/api'
import { nodeClientReady, nodeInfo, refreshContext, sessionEpoch, signedInEpoch } from './state'

interface Answer {
  epoch: number
  features: EffectiveFeatures
}

/** `absent`: the node does not serve the route (older nodes); `failed`: it did not answer. */
export type FeatureLoad = 'idle' | 'loading' | 'ready' | 'failed' | 'absent'

const answers = ref(new Map<string, Answer>())
const statuses = ref(new Map<string, { epoch: number; load: FeatureLoad }>())
const loads = new Map<string, { epoch: number; generation: number; promise: Promise<void> }>()
let generations = 0

// No node, or the connected one, is the same key.
function answerKey(groupId?: string | null, nodeId?: string | null): string {
  const local = !nodeId || nodeId === nodeInfo.value?.node.peer_id
  return JSON.stringify([local ? null : nodeId, groupId || null])
}

/** Reads the features once per node and group in this session; never rejects. */
export function loadFeatures(groupId?: string | null, nodeId?: string | null): Promise<void> {
  const load = loads.get(answerKey(groupId, nodeId))
  if (load?.epoch === sessionEpoch.value) return load.promise
  return readFeatures(groupId, nodeId)
}

/** Reads the features again; an answer of an older read for the same node and group is dropped. */
export function reloadFeatures(groupId?: string | null, nodeId?: string | null): Promise<void> {
  return readFeatures(groupId, nodeId)
}

/** The state of one feature; `unknown` until a current answer says `on` or `off`. */
export function featureInEffect(key: FeatureKey, groupId?: string | null, nodeId?: string | null): FeatureStateValue {
  const state = featureAnswer(groupId, nodeId)?.features?.[key]?.state
  return state === 'on' || state === 'off' ? state : 'unknown'
}

/** The whole current answer for one node and group, with keys the portal does not know. */
export function featureAnswer(groupId?: string | null, nodeId?: string | null): EffectiveFeatures | null {
  const answer = answers.value.get(answerKey(groupId, nodeId))
  return answer && answer.epoch === signedInEpoch.value ? answer.features : null
}

/** Where the read for one node and group stands in this session. */
export function featureLoad(groupId?: string | null, nodeId?: string | null): FeatureLoad {
  const status = statuses.value.get(answerKey(groupId, nodeId))
  return status && status.epoch === signedInEpoch.value ? status.load : 'idle'
}

function readFeatures(groupId?: string | null, nodeId?: string | null): Promise<void> {
  if (signedInEpoch.value < 0) return Promise.resolve()
  const key = answerKey(groupId, nodeId)
  const context = refreshContext()
  const generation = ++generations
  dropOtherSessions(context.epoch)
  const current = () => loads.get(key)?.generation === generation && context.epoch === sessionEpoch.value
  statuses.value.set(key, { epoch: context.epoch, load: 'loading' })
  const promise = (async () => {
    try {
      const client = await nodeClientReady(nodeId, context.epoch)
      const features = await getEffectiveFeatures(groupId, client)
      if (!current()) return
      answers.value.set(key, { epoch: context.epoch, features })
      statuses.value.set(key, { epoch: context.epoch, load: 'ready' })
    } catch (error) {
      if (!current()) return
      answers.value.delete(key)
      const absent = error instanceof ApiError && error.status === 404
      statuses.value.set(key, { epoch: context.epoch, load: absent ? 'absent' : 'failed' })
    }
  })()
  loads.set(key, { epoch: context.epoch, generation, promise })
  return promise
}

/** After a policy change: every node and group read in this session is read again. */
export function invalidateFeatures(): Promise<void> {
  const keys = new Set([...answers.value.keys(), ...statuses.value.keys()])
  loads.clear()
  return Promise.all([...keys].map((key) => {
    const [nodeId, groupId] = JSON.parse(key) as [string | null, string | null]
    return readFeatures(groupId, nodeId)
  })).then(() => undefined)
}

function dropOtherSessions(epoch: number) {
  for (const [key, answer] of answers.value) if (answer.epoch !== epoch) answers.value.delete(key)
  for (const [key, load] of loads) if (load.epoch !== epoch) loads.delete(key)
  for (const [key, status] of statuses.value) if (status.epoch !== epoch) statuses.value.delete(key)
}
