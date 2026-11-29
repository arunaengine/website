// Which portal features this person is offered: the features in effect for the group of the top
// bar on the connected node, minus what the person hid (`ui.feature.<key>` set to `off`).
import { effectScope, ref, watch } from 'vue'
import { useAruna } from '@/composables/useAruna'
import { featureAnswer, featureInEffect, featureLoad, loadFeatures, reloadFeatures } from '@/composables/aruna/effectiveFeatures'
import { activeGroupId } from '@/composables/useGroupSelection'
import { reportGlobalError } from '@/composables/useGlobalErrors'
import type { FeatureState } from '@/lib/api'
import { featureAttribute, featureInfo, featureShown, hiddenByPerson, type PortalFeature } from '@/lib/features'
import { errorMessage } from '@/lib/utils'

// Optimistic hide choices while the PATCH runs; false stands for "shown again".
const pending = ref<Partial<Record<PortalFeature, boolean>>>({})
// The latest save per feature; an older save must not clear a newer optimistic value.
const latestSave = new Map<PortalFeature, number>()
let saveCount = 0
let saveQueue: Promise<unknown> = Promise.resolve()
let installed = false

function group(): string | null {
  return activeGroupId.value || null
}

function install() {
  if (installed) return
  installed = true
  effectScope(true).run(() => {
    const { sessionEpoch, userInfo } = useAruna()
    watch([sessionEpoch, () => userInfo.value?.user.user_id], () => {
      pending.value = {}
      latestSave.clear()
    })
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
  const { userInfo, sessionEpoch, updateUserProfile } = useAruna()

  function attributes(): Record<string, string> {
    const stored = userInfo.value?.user.attributes ?? {}
    const overlay = Object.entries(pending.value).map(([key, hide]) => [featureAttribute(key as PortalFeature), hide ? 'off' : ''])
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

  function shown(key: PortalFeature): boolean {
    return featureShown(key, { attributes: attributes(), inEffect: inEffect(key) })
  }

  function hidden(key: PortalFeature): boolean {
    return hiddenByPerson(key, attributes())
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
      return updateUserProfile(hide ? { set_attributes: { [attribute]: 'off' } } : { remove_attributes: [attribute] })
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

  return { shown, hidden, inEffect, stateOf, loadState, reload, setHidden, groupId: activeGroupId }
}
