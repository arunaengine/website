// Device enrollment (aruna#271). Self-service: minting mode 'User' needs only a
// realm member holding an unrestricted token on a management node, never the
// onboarding admin gates, so this is deliberately separate from
// useNodeOnboarding's admin list/revoke surface.
//
// Per-view FACTORY, not a module singleton: the 5s claim poll belongs to the one
// view that minted, and two views must never share a watcher. Must be called
// during component setup (registers onUnmounted). Builds its API client from
// useAruna's exported apiBaseUrl/authToken refs (precedent: useJoinRequests).
import { computed, onUnmounted, ref } from 'vue'
import {
  ApiError,
  apiErrorMessage,
  apiRequest,
  isNoManagementNode,
  type CreateOnboardingSecretResponse,
  type OnboardingSecretStatus,
  type UserDevice,
  type UserDevicesResponse,
} from '@/lib/api'
import { useAruna } from '@/composables/useAruna'
import { useNodeNames } from '@/composables/useNodeNames'
import { nodeName } from '@/components/nodes/node-display'
import { joinNames } from '@/components/settings/nodeLists'
import { managementPortals, normalizeSeedUrl } from '@/lib/onboarding-config'
import { errorMessage } from '@/lib/utils'

export const WATCH_INTERVAL_MS = 5_000
// A management node that does not answer must not hold up the list of the connected one.
const ENROLLMENTS_TIMEOUT_MS = 5_000

// pending → the secret is live and unclaimed; claimed → a device redeemed it;
// present → it is a member of the realm configuration. Devices never publish
// DHT presence, so membership is the last stage the realm can observe.
// unconfirmed → the record went away before this page saw which device claimed it.
export type DevicePhase = 'idle' | 'pending' | 'claimed' | 'present' | 'expired' | 'unconfirmed'

export interface DeviceWatch {
  phase: DevicePhase
  enrollmentId: string | null
  nodeId: string | null
  // Transient poll errors surface inline; never a global error per tick.
  lastError: string | null
}

// Every failure the enrollment routes document, one line each: the first
// names the failure and the lines after it say what to do. `node` is the API
// base the request went to, which a 403 names because the node kind decides.
export function deviceErrorMessage(err: unknown, limit: number | null, node = ''): string {
  if (isNoManagementNode(err)) return apiErrorMessage(err)
  if (err instanceof ApiError) {
    if (err.status === 401) return 'Your session expired.\nSign in again to enroll a device.'
    if (err.status === 403) {
      const origin = normalizeSeedUrl(node)
      const where = origin ? `; the node in use is ${origin}` : ''
      return [
        'This node refused to manage devices.',
        `Devices are enrolled only on a management node, the node that mints and redeems enrollments${where}.`,
        'It takes an unrestricted token; a path-restricted one is refused.',
        'A realm policy can deny device enrollment.',
      ].join('\n')
    }
    if (err.status === 409) {
      const cap = limit == null ? [] : [`This realm allows ${limit} per user.`]
      return [
        'Device cap reached.',
        ...cap,
        'Remove a device below, or retry: a concurrent enrollment answers the same way.',
      ].join('\n')
    }
    if (err.status === 503) {
      return 'This node is out of storage capacity for new enrollments.\nTry again in a moment.'
    }
    return err.message
  }
  return errorMessage(err)
}

function idleWatch(): DeviceWatch {
  return { phase: 'idle', enrollmentId: null, nodeId: null, lastError: null }
}

export function useDeviceEnrollment() {
  const { apiBaseUrl, authToken, realmInfo, loadInfo } = useAruna()
  const { renameDevice } = useNodeNames()

  const devices = ref<UserDevice[]>([])
  const loadingDevices = ref(false)
  const devicesError = ref<string | null>(null)
  const missingNodes = ref<string[]>([])
  const minting = ref(false)
  const mintError = ref<string | null>(null)
  // The mint reached a node that found no management node to relay it to.
  const noManagementNode = ref(false)
  // The enrollment in flight: the secret exists only here until the view leaves.
  const minted = ref<CreateOnboardingSecretResponse | null>(null)
  const busyIds = ref<Set<string>>(new Set())
  const watch = ref<DeviceWatch>(idleWatch())

  function request<T>(path: string, options = {}) {
    return apiRequest<T>(path, options, { baseUrl: apiBaseUrl.value, token: authToken.value })
  }

  // Enrolled devices and live outstanding enrollments both occupy a slot, and the
  // list already charges a claimed-and-enrolled device once.
  const deviceLimit = computed(() => realmInfo.value?.quota?.max_devices_per_user ?? null)
  const deviceCount = computed(() => devices.value.filter((device) => device.status !== 'expired').length)
  const atCap = computed(() => deviceLimit.value != null && deviceCount.value >= deviceLimit.value)

  function message(err: unknown): string {
    return deviceErrorMessage(err, deviceLimit.value, apiBaseUrl.value)
  }

  function nowSecs(): number {
    return Date.now() / 1000
  }

  // An enrollment in flight is kept by the management node that minted it alone (device.rs
  // owned_devices), so the other nodes are asked for theirs. Answers land as each node responds,
  // and only the node that holds an enrollment can take it back.
  const keptAt = new Map<string, string>()
  // The node that named a device while the connected one did not answer, for changes of that device.
  let namedAt = new Map<string, string>()
  // Names given there, by device id. The realm list at hand lacks them, so they count until the next
  // name goes through the connected node, which has that list read again.
  const givenNames = ref<Record<string, string | null>>({})
  let loadSeq = 0

  function portalLabel(portal: { id: string; url: string }): string {
    const node = (realmInfo.value?.nodes ?? []).find(
      (entry) => entry.node_id === portal.id || (entry.info?.urls?.api && normalizeSeedUrl(entry.info.urls.api) === portal.url),
    )
    return node ? nodeName(node) : portal.url
  }

  async function loadDevices(): Promise<void> {
    const seq = ++loadSeq
    loadingDevices.value = true
    missingNodes.value = []
    const own = normalizeSeedUrl(new URL(apiBaseUrl.value, window.location.origin).href)
    const portals = managementPortals(realmInfo.value).filter((portal) => portal.url !== own)
    let ownDevices: UserDevice[] | null = null
    let ownError: string | null = null
    const extra = new Map<string, UserDevice[]>()
    const named = new Map<string, string>()
    const failed = new Map<string, string>()

    function paint() {
      if (seq !== loadSeq || !(ownDevices || (ownError && extra.size))) return
      const listed = [...(ownDevices ?? [])]
      const found = [...extra.values()].flat()
      // The connected node knows every enrolled device; without its answer the other nodes name them too.
      const more = ownDevices
        ? found.filter((device) => device.enrollment_id)
        : found.sort((a, b) => Number(b.status === 'enrolled') - Number(a.status === 'enrolled'))
      for (const device of more) {
        if (!listed.some((entry) => entry.id === device.id || entry.id === device.node_id)) listed.push(device)
      }
      devices.value = listed
      namedAt = ownDevices ? new Map() : named
      const missing = [...failed.values()]
      missingNodes.value = missing
      devicesError.value = ownError ?? (missing.length
        ? `${joinNames(missing)} did not answer.\nDevices that are still being enrolled may be missing here.`
        : null)
    }

    const others = portals.map((portal) => {
      const baseUrl = `${portal.url}/api/v1`
      return apiRequest<UserDevicesResponse>('/access/users/me/devices', { timeoutMs: ENROLLMENTS_TIMEOUT_MS }, { baseUrl, token: authToken.value })
        .then(
          (response) => {
            extra.set(portal.url, response.devices)
            for (const device of response.devices) {
              if (device.enrollment_id) keptAt.set(device.enrollment_id, baseUrl)
              else named.set(device.id, baseUrl)
            }
            paint()
          },
          () => {
            failed.set(portal.url, portalLabel(portal))
            paint()
          },
        )
    })

    try {
      const response = await request<UserDevicesResponse>('/access/users/me/devices')
      if (seq !== loadSeq) return
      ownDevices = response.devices
      paint()
      loadingDevices.value = false
    } catch (err) {
      if (seq !== loadSeq) return
      // A lost connection has only the words of the browser.
      devicesError.value = ownError = err instanceof ApiError ? message(err) : `${portalLabel({ id: '', url: own })} did not answer.`
      paint()
      loadingDevices.value = false
    }
    await Promise.all(others)
  }

  // Fallback for a node whose mint response names no enrollment: the caller's
  // own device list does, through the new entry whose expiry matches the mint.
  function newEnrollment(before: Set<string>, expiresAt: number): string | null {
    const fresh = devices.value.filter((device) => !before.has(device.id) && device.enrollment_id)
    const exact = fresh.find((device) => device.expires_at === expiresAt)
    return (exact ?? fresh[0])?.enrollment_id ?? null
  }

  async function mint(
    expiresInSeconds: number,
  ): Promise<{ response: CreateOnboardingSecretResponse; enrollmentId: string | null }> {
    minting.value = true
    mintError.value = null
    noManagementNode.value = false
    try {
      await loadDevices()
      const before = new Set(devices.value.map((device) => device.id))
      // seed_url '' asks the node to fill in its own published REST base URL.
      const response = await request<CreateOnboardingSecretResponse>('/access/onboarding/secrets', {
        method: 'POST',
        body: JSON.stringify({ seed_url: '', mode: 'User', expires_in_seconds: expiresInSeconds }),
      })
      await loadDevices()
      minted.value = response
      const enrollmentId = response.enrollment_id ?? newEnrollment(before, response.expires_at)
      return { response, enrollmentId }
    } catch (err) {
      mintError.value = message(err)
      noManagementNode.value = isNoManagementNode(err)
      throw err
    } finally {
      minting.value = false
    }
  }

  function markBusy(id: string, active: boolean) {
    const next = new Set(busyIds.value)
    if (active) next.add(id)
    else next.delete(id)
    busyIds.value = next
  }

  async function rename(id: string, nodeId: string, name: string | null): Promise<void> {
    const other = namedAt.get(id)
    if (!other) {
      await renameDevice(nodeId, name)
      const { [id]: _old, ...kept } = givenNames.value
      givenNames.value = kept
      return
    }
    await apiRequest<void>(`/access/users/me/devices/${encodeURIComponent(nodeId)}`, { method: 'PATCH', body: JSON.stringify({ display_name: name }) }, { baseUrl: other, token: authToken.value })
    givenNames.value = { ...givenNames.value, [id]: name }
  }

  async function revoke(id: string): Promise<void> {
    markBusy(id, true)
    let failure: string | null = null
    try {
      await apiRequest<void>(`/access/users/me/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }, { baseUrl: keptAt.get(id) ?? namedAt.get(id) ?? apiBaseUrl.value, token: authToken.value })
    } catch (err) {
      // A 404 means the device is already gone; the row disappears either way.
      if (!(err instanceof ApiError && err.status === 404)) failure = message(err)
    } finally {
      // Reload first (it clears devicesError on success), THEN surface the
      // failure, so a working list endpoint cannot erase the message.
      await loadDevices()
      if (failure) devicesError.value = failure
      markBusy(id, false)
    }
  }

  let timer: ReturnType<typeof setInterval> | undefined
  let watchExpiresAt = 0
  let devicesBefore = new Set<string>()

  function patch(next: Partial<DeviceWatch>) {
    watch.value = { ...watch.value, ...next }
  }

  function finish(phase: DevicePhase) {
    patch({ phase })
    stopWatch()
  }

  async function checkPresence(): Promise<void> {
    await loadInfo()
    const nodeId = watch.value.nodeId
    if (!nodeId || !(realmInfo.value?.nodes ?? []).some((node) => node.node_id === nodeId)) return
    finish('present')
    await loadDevices()
  }

  // Fallback when the status route cannot answer: the device list is the
  // authority on what actually landed. With `nodeId`, only that node's device counts.
  async function settleFromDevices(nodeId?: string): Promise<void> {
    await loadDevices()
    const joined = devices.value.find(
      (device) => device.status === 'enrolled' && !devicesBefore.has(device.id) && (!nodeId || device.node_id === nodeId),
    )
    if (joined) {
      patch({ nodeId: joined.node_id })
      finish('present')
    } else if (nowSecs() > watchExpiresAt) {
      finish('expired')
    }
  }

  async function tick(): Promise<void> {
    try {
      if (!watch.value.enrollmentId) return await settleFromDevices()
      const path = `/access/onboarding/secrets/${encodeURIComponent(watch.value.enrollmentId)}/status`
      const status = await request<OnboardingSecretStatus>(path)
      patch({ lastError: null })
      if (status.status === 'expired') return finish('expired')
      if (status.status !== 'claimed') return patch({ phase: 'pending' })
      patch({ phase: 'claimed', nodeId: status.claimed_node_id })
      await checkPresence()
    } catch (err) {
      // The record is pruned once enrollment completes, and a revoked or foreign id
      // answers alike. Only the node this enrollment was seen claimed by can settle it;
      // another device that joined meanwhile is not its outcome.
      if (err instanceof ApiError && err.status === 404) {
        if (watch.value.nodeId) return await settleFromDevices(watch.value.nodeId)
        return finish('unconfirmed')
      }
      patch({ lastError: message(err) })
    }
  }

  function startWatch(enrollmentId: string | null, expiresAt: number) {
    stopWatch()
    watchExpiresAt = expiresAt
    devicesBefore = new Set(devices.value.map((device) => device.id))
    watch.value = { phase: 'pending', enrollmentId, nodeId: null, lastError: null }
    void tick()
    timer = setInterval(() => void tick(), WATCH_INTERVAL_MS)
  }

  function stopWatch() {
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }

  function resetWatch() {
    stopWatch()
    watch.value = idleWatch()
    minted.value = null
  }

  // Consumers cannot leak the interval: it is cleared when the view unmounts.
  onUnmounted(stopWatch)

  return {
    devices,
    loadingDevices,
    devicesError,
    missingNodes,
    minting,
    mintError,
    noManagementNode,
    minted,
    busyIds,
    watch,
    deviceLimit,
    deviceCount,
    atCap,
    loadDevices,
    mint,
    revoke,
    rename,
    givenNames,
    startWatch,
    stopWatch,
    resetWatch,
  }
}
