// Reads of the plugin screens: each answer stays bound to the session, the object it was asked
// for and the newest request, so an older or foreign answer never lands. Unknown stays unknown.
import { ref, shallowRef, watch, type Ref } from 'vue'
import { ApiError, type ApiClientOptions } from '@/lib/api/client'
import { nodeClientReady, sessionEpoch } from '@/composables/aruna/state'
import { useUserDirectory } from '@/composables/useUserDirectory'
import { refusalText } from '@/lib/plugins/words'
import { shortUserId } from '@/lib/utils'

export type LoadState = 'loading' | 'ready' | 'error'

export interface Loaded<T> {
  state: Ref<LoadState>
  value: Ref<T | null>
  error: Ref<string>
  /** Reads again; resolves once the newest read settled. */
  reload: () => Promise<void>
}

/** The client of the connected node for the current session. */
export function pluginClient(): Promise<ApiClientOptions> {
  return nodeClientReady(null, sessionEpoch.value)
}

/** Reads `read(key)` whenever the key or the session changes; a null key reads nothing. An answer
 *  stays shown while the same `object` is read again, so a list keeps its page. */
export function useLoaded<T, K>(key: () => K | null, read: (key: K, client: ApiClientOptions) => Promise<T>, object: (key: K) => unknown = (asked) => asked): Loaded<T> {
  const state = ref<LoadState>('loading')
  const value = shallowRef<T | null>(null)
  const error = ref('')
  let generation = 0
  let shown = ''
  async function reload() {
    const asked = key()
    const mine = ++generation
    const epoch = sessionEpoch.value
    if (asked === null) return
    // Another object's answer never stays on screen while this one loads.
    const ident = JSON.stringify([epoch, object(asked)])
    if (ident !== shown) value.value = null
    shown = ident
    state.value = 'loading'
    try {
      const found = await read(asked, await nodeClientReady(null, epoch))
      if (mine !== generation || epoch !== sessionEpoch.value) return
      value.value = found
      state.value = 'ready'
    } catch (cause) {
      if (mine !== generation || epoch !== sessionEpoch.value) return
      value.value = null
      error.value = cause instanceof ApiError ? refusalText(cause) : 'The node did not answer.'
      state.value = 'error'
    }
  }
  watch([() => JSON.stringify(key()), sessionEpoch], () => void reload(), { immediate: true })
  return { state, value, error, reload }
}

/** A person's name from the realm directory, else a short form of the id; never a made-up name. */
export function usePersonName() {
  const { resolveUsers, cachedUser } = useUserDirectory()
  const asked = new Set<string>()
  return (userId: string | null | undefined): string => {
    if (!userId) return 'Not stated'
    if (!asked.has(userId)) {
      asked.add(userId)
      void resolveUsers([userId]).catch(() => undefined)
    }
    return cachedUser(userId)?.name || shortUserId(userId)
  }
}
