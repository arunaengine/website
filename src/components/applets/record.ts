// One applet as its host node answers it, the host's applet settings, and every change the workspace
// makes. Answers stay bound to the session, the applet and the read. A change goes to the host node
// once with the revision it read; without an answer the applet is read again, never sent again.
import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { nodeClientReady, nodeInfo, sessionEpoch } from '@/composables/aruna/state'
import type { ApiClientOptions } from '@/lib/api'
import { appletRefusal, getApplet, getAppletSettings, type Applet, type AppletSettings } from '@/lib/api/applets'
import { appletFailure } from '@/lib/applets/outcome'
import { refusalText, type Subject } from '@/lib/applets/refusals'
import type { ChangeResult } from './hosted'

export type LoadState = 'loading' | 'ready' | 'missing' | 'error'

/** A change of the applet: the node answers the record, or nothing when the page reads it again. */
export type AppletCall = (client: ApiClientOptions, applet: Applet) => Promise<Applet | null | void>

const sameNode = (hostNode: string, asked: string | null) => hostNode === (asked ?? nodeInfo.value?.node.peer_id ?? null)

export function useApplet(appletId: Ref<string>, nodeId: Ref<string | null>) {
  const applet = shallowRef<Applet | null>(null)
  const settings = shallowRef<AppletSettings | null>(null)
  const settingsLoad = ref<'loading' | 'ready' | 'failed'>('loading')
  const loadState = ref<LoadState>('loading')
  const error = ref<string | null>(null)
  const acting = ref('')
  let generation = 0

  async function reload() {
    const id = ++generation
    const asked = appletId.value
    const epoch = sessionEpoch.value
    if (applet.value?.applet_id !== asked) loadState.value = 'loading'
    try {
      let found = await getApplet(asked, await nodeClientReady(nodeId.value, epoch))
      // What the applet serves depends on the node that answers, so the host node is asked.
      if (!sameNode(found.host_node, nodeId.value)) found = await getApplet(asked, await nodeClientReady(found.host_node, epoch))
      if (id !== generation) return
      const shown = applet.value
      if (!(shown?.applet_id === found.applet_id && shown.revision > found.revision)) applet.value = found
      loadState.value = 'ready'
      error.value = null
      void readSettings(found, epoch)
    } catch (cause) {
      if (id !== generation) return
      const refusal = appletRefusal(cause)
      error.value = refusal ? refusalText(refusal) : 'The node that hosts this applet did not answer. Its state is not known.'
      if (applet.value?.applet_id === asked) return
      loadState.value = refusal?.kind === 'not_found' ? 'missing' : 'error'
    }
  }

  async function readSettings(found: Applet, epoch: number) {
    if (settings.value === null) settingsLoad.value = 'loading'
    try {
      const answer = await getAppletSettings(found.group_id, await nodeClientReady(found.host_node, epoch))
      if (epoch !== sessionEpoch.value || applet.value?.applet_id !== found.applet_id) return
      settings.value = answer
      settingsLoad.value = 'ready'
    } catch {
      if (epoch === sessionEpoch.value && applet.value?.applet_id === found.applet_id) settingsLoad.value = 'failed'
    }
  }

  watch([appletId, nodeId, sessionEpoch], () => {
    applet.value = null
    settings.value = null
    void reload()
  }, { immediate: true })

  onScopeDispose(() => generation++)

  /** Sends one change to the host node and keeps the record it answers; `key` names the busy control. */
  async function act(key: string, call: AppletCall, done: (next: Applet) => string, subject: Subject = 'applet'): Promise<ChangeResult> {
    const target = applet.value
    if (!target) return { ok: false, text: 'The applet is not read yet.' }
    const epoch = sessionEpoch.value
    acting.value = key
    try {
      const answer = await call(await nodeClientReady(target.host_node, epoch), target)
      const current = epoch === sessionEpoch.value && applet.value?.applet_id === target.applet_id
      if (answer && current) applet.value = answer
      if (!answer && current) await reload()
      return { ok: true, text: done(applet.value ?? target) }
    } catch (cause) {
      const failure = appletFailure(cause, subject)
      if (epoch === sessionEpoch.value) void reload()
      return { ok: false, text: failure.text, unconfirmed: failure.unconfirmed }
    } finally {
      acting.value = ''
    }
  }

  return { applet, settings, settingsLoad, loadState, error, acting, reload, act }
}

export type AppletRecord = ReturnType<typeof useApplet>
