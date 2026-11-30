// Which portal features this person is offered: the features in effect for the group of the top
// bar on the connected node, minus what the person hid (`ui.feature.<key>` set to `off`), minus
// what an older portal switch hides from members while the policy sets nothing for it.
import { effectScope, ref, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { featureAnswer, featureInEffect, featureLoad, loadFeatures, reloadFeatures } from '@/composables/aruna/effectiveFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { reportGlobalError } from '@/composables/useGlobalErrors'
import { getPortalFeatures, type FeatureState } from '@/lib/api'
import { featureAttribute, featureInfo, featureShown, hiddenByPerson, olderHides, type PortalFeature } from '@/lib/features'
import { errorMessage } from '@/lib/utils'

// Optimistic hide choices while the PATCH runs; false stands for "shown again".
const pending = ref<Partial<Record<PortalFeature, boolean>>>({})
// The older flat map (/system/realm/portal-features), read once per session and person.
const olderMap = ref<Record<string, boolean> | null>(null)
// The latest save per feature; an older save must not clear a newer optimistic value.
const latestSave = new Map<PortalFeature, number>()
let saveCount = 0
let saveQueue: Promise<unknown> = Promise.resolve()
let installed = false

function group(): string | null {
  return activeGroupId.value || null
}

async function loadOlder(epoch: number) {
  const { sessionEpoch, apiBaseUrl, authToken } = useAruna()
  try {
    const response = await getPortalFeatures({ baseUrl: apiBaseUrl.value, token: authToken.value })
    if (epoch === sessionEpoch.value) olderMap.value = response.features ?? {}
  } catch {
    // A node without the older map hides nothing through it.
  }
}

function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch, userInfo } = useAruna()
    watch(
      [sessionEpoch, () => userInfo.value?.user.user_id],
      ([epoch, userId]) => {
        pending.value = {}
        latestSave.clear()
        olderMap.value = null
        if (userId) void loadOlder(epoch)
      },
      { immediate: true },
    )
    watch(
      [sessionEpoch, () => userInfo.value?.user.user_id, activeGroupId],
      ([, userId, groupId]) => {
        if (userId) void loadFeatures(groupId || null)
      },
      { immediate: true },
    )
  })
}

export function usePortalFeatures() {
  install()
  const { userInfo, sessionEpoch, updateUserProfile, isRealmAdmin } = useAruna()

  function attributes(): Record<string, string> {
    const stored = userInfo.value?.user.attributes ?? {}
    const overlay = Object.entries(pending.value).map(([key, hide]) => [featureAttribute(key as PortalFeature), hide ? 'off' : showValue(key as PortalFeature)])
    return { ...stored, ...Object.fromEntries(overlay) }
  }

  /** The state for the group of the top bar on the connected node; `unknown` until it answers. */
  function inEffect(key: PortalFeature) {
    const info = featureInfo(key)
    return info ? featureInEffect(info.node, group()) : 'unknown'
  }

  /** The node's answer for one feature, with the layer that decided it. */
  function stateOf(key: PortalFeature): FeatureState | null {
    const info = featureInfo(key)
    return (info && featureAnswer(group())?.features[info.node]) || null
  }

  /** Under an older switch that hides it, only the person's own `on` shows it again, as before. */
  function showValue(key: PortalFeature): string {
    return olderHides(key, { older: olderMap.value, attributes: {}, isRealmAdmin: isRealmAdmin.value, reason: stateOf(key)?.reason }) ? 'on' : ''
  }

  /** An older portal switch hides the feature from this person while the policy says nothing. */
  function olderHidden(key: PortalFeature): boolean {
    return olderHides(key, { older: olderMap.value, attributes: attributes(), isRealmAdmin: isRealmAdmin.value, reason: stateOf(key)?.reason })
  }

  function shown(key: PortalFeature): boolean {
    return featureShown(key, { attributes: attributes(), inEffect: inEffect(key), olderHidden: olderHidden(key) })
  }

  function hidden(key: PortalFeature): boolean {
    return hiddenByPerson(key, attributes())
  }

  /** The policy turned it on for this group or the realm, so it shows though no portal switch names it. */
  function optedIn(key: PortalFeature): boolean {
    const state = stateOf(key)
    return state?.state === 'on' && (state.reason === 'group' || state.reason === 'realm') && !hidden(key)
  }

  /** Where the read for the group of the top bar stands. */
  function loadState() {
    return featureLoad(group())
  }

  function reload() {
    return reloadFeatures(group())
  }

  /** Hides a feature from the person's menus, or shows it again by removing the choice. */
  async function setHidden(key: PortalFeature, hide: boolean): Promise<void> {
    const attribute = featureAttribute(key)
    const save = ++saveCount
    const epoch = sessionEpoch.value
    latestSave.set(key, save)
    pending.value = { ...pending.value, [key]: hide }
    // Saves run one after another so the node stores them in the order they were made.
    const run = saveQueue.then(() => {
      // A save queued in a session that has since ended must not reach the new one.
      if (epoch !== sessionEpoch.value) return
      if (hide) return updateUserProfile({ set_attributes: { [attribute]: 'off' } })
      return updateUserProfile(showValue(key) ? { set_attributes: { [attribute]: 'on' } } : { remove_attributes: [attribute] })
    })
    saveQueue = run.catch(() => undefined)
    try {
      await run
    } catch (err) {
      reportGlobalError(errorMessage(err))
    } finally {
      if (epoch === sessionEpoch.value && latestSave.get(key) === save) {
        latestSave.delete(key)
        const next = { ...pending.value }
        delete next[key]
        pending.value = next
      }
    }
  }

  return { shown, hidden, optedIn, olderHidden, olderMap, inEffect, stateOf, loadState, reload, setHidden, groupId: activeGroupId }
}
