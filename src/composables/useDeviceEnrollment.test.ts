import { createSSRApp, h, ref } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type RealmInfoResponse, type UserDevice } from '@/lib/api'

const PAGE_ORIGIN = 'https://portal.test'
const ENROLL_URL = 'aruna://enroll?secret=abc%2Bdef%3D&seed=https%3A%2F%2Fnode.test&realm=R1'

const realmInfo = ref<RealmInfoResponse | null>(null)
const loadInfo = vi.fn(async () => {})

const renameDevice = vi.fn(async () => undefined)
vi.mock('@/composables/useNodeNames', () => ({ useNodeNames: () => ({ renameDevice }) }))
vi.mock('@/composables/useAruna', () => ({
  useAruna: () => ({
    apiBaseUrl: ref('/api/v1'),
    authToken: ref('token'),
    realmInfo,
    loadInfo,
  }),
}))

const { deviceErrorMessage, useDeviceEnrollment } = await import('@/composables/useDeviceEnrollment')

interface Call {
  url: string
  method: string
  body: string | null
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, statusText: String(status) })
}

function serve(handler: (url: string, method: string) => Response): Call[] {
  const calls: Call[] = []
  vi.stubGlobal('window', { location: { origin: PAGE_ORIGIN } })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL, init: RequestInit = {}) => {
      const method = (init.method ?? 'GET').toUpperCase()
      calls.push({ url: String(input), method, body: (init.body as string | null) ?? null })
      return handler(String(input), method)
    }),
  )
  return calls
}

function device(over: Partial<UserDevice> = {}): UserDevice {
  return {
    id: 'node-1',
    node_id: 'node-1',
    enrollment_id: null,
    status: 'enrolled',
    expires_at: null,
    ...over,
  }
}

function realm(nodeIds: string[], maxDevices: number | null = null): RealmInfoResponse {
  return {
    nodes: nodeIds.map((node_id) => ({ node_id })),
    quota: { max_devices_per_user: maxDevices },
  } as unknown as RealmInfoResponse
}

// The composable registers onUnmounted, so it must run inside a real setup.
async function mount() {
  let api!: ReturnType<typeof useDeviceEnrollment>
  await renderToString(
    createSSRApp({
      setup() {
        api = useDeviceEnrollment()
        return () => h('div')
      },
    }),
  )
  return api
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  realmInfo.value = null
  loadInfo.mockClear()
})

describe('device mint', () => {
  it('takes the enrollment id the mint returned', async () => {
    // The minted id is the handle the status route takes; the device list must
    // not be consulted to guess one.
    const other = device({ id: 'enr-old', node_id: null, enrollment_id: 'enr-old', status: 'pending', expires_at: 1800 })
    serve((url, method) => {
      if (url.endsWith('/access/users/me/devices')) return json({ devices: [other] })
      if (method === 'POST') {
        return json(
          { onboarding_secret: 'S3CRET', enrollment_id: 'enr-new', mode: 'User', expires_at: 1800 },
          201,
        )
      }
      return json({}, 404)
    })

    const { mint } = await mount()
    await expect(mint(1800)).resolves.toMatchObject({ enrollmentId: 'enr-new' })
  })

  it('recovers the enrollment id from the device list', async () => {
    // Fallback for a node that names no enrollment: the status poll then
    // depends on matching the new pending entry by its exact expiry.
    const pending = device({ id: 'enr-new', node_id: null, enrollment_id: 'enr-new', status: 'pending', expires_at: 1800 })
    const stale = device({ id: 'enr-old', node_id: null, enrollment_id: 'enr-old', status: 'pending', expires_at: 900 })
    let minted = false
    const calls = serve((url, method) => {
      if (url.endsWith('/access/users/me/devices')) return json({ devices: minted ? [stale, pending] : [stale] })
      if (method === 'POST') {
        minted = true
        return json({ onboarding_secret: 'S3CRET', mode: 'User', expires_at: 1800, enroll_url: ENROLL_URL }, 201)
      }
      return json({}, 404)
    })

    const { mint } = await mount()
    const result = await mint(1800)

    expect(result.enrollmentId).toBe('enr-new')
    expect(result.response.enroll_url).toBe(ENROLL_URL)
    const post = calls.find((call) => call.method === 'POST')
    expect(post?.url).toBe(`${PAGE_ORIGIN}/api/v1/access/onboarding/secrets`)
    expect(JSON.parse(post?.body ?? '{}')).toEqual({ seed_url: '', mode: 'User', expires_in_seconds: 1800 })
  })

  it('explains a refusal at the device cap', async () => {
    realmInfo.value = realm([], 2)
    serve((url, method) => {
      if (url.endsWith('/access/users/me/devices')) return json({ devices: [device(), device({ id: 'node-2', node_id: 'node-2' })] })
      if (method === 'POST') return json({ message: 'device cap reached' }, 409)
      return json({}, 404)
    })

    const { mint, mintError, atCap, deviceCount } = await mount()
    await expect(mint(1800)).rejects.toThrow()

    expect(deviceCount.value).toBe(2)
    expect(atCap.value).toBe(true)
    expect(mintError.value).toContain('Device cap reached')
    expect(mintError.value).toContain('2 per user')
  })

  it('does not count expired enrollments against the device cap', async () => {
    realmInfo.value = realm([], 2)
    serve((url) => url.endsWith('/access/users/me/devices')
      ? json({ devices: [device(), device({ id: 'enr-old', status: 'expired', node_id: null })] })
      : json({}, 404))

    const { loadDevices, deviceCount, atCap } = await mount()
    await loadDevices()

    expect(deviceCount.value).toBe(1)
    expect(atCap.value).toBe(false)
  })

  it('names the token restriction behind a refusal', async () => {
    serve((url, method) => {
      if (url.endsWith('/access/users/me/devices')) return json({ devices: [] })
      if (method === 'POST') return json({ message: 'forbidden' }, 403)
      return json({}, 404)
    })

    const { mint, mintError } = await mount()
    await expect(mint(1800)).rejects.toThrow()

    expect(mintError.value).toContain('unrestricted token')
    expect(mintError.value).toContain('management node')
  })

  it('names the node behind a refusal', () => {
    // A relative base names no node; an absolute one is shown as its origin.
    const refused = new ApiError(403, 'forbidden')
    expect(deviceErrorMessage(refused, null, 'https://node.test/api/v1')).toContain(
      'the node in use is https://node.test',
    )
    expect(deviceErrorMessage(refused, null, '/api/v1')).not.toContain('node in use')
  })
})

describe('the device list', () => {
  const pending = device({ id: 'enr-1', node_id: null, enrollment_id: 'enr-1', status: 'pending', expires_at: 1800 })
  const landed = device({ id: 'enr-2', node_id: 'node-1', enrollment_id: 'enr-2', status: 'claimed', expires_at: 1800 })

  it('keeps a started enrollment that only the management node knows', async () => {
    realmInfo.value = { ...realm(['node-1']), management_urls: ['https://mgmt.test'] } as RealmInfoResponse
    serve((url) => json({ devices: url.startsWith('https://mgmt.test/api/v1/') ? [device({ id: 'node-5', node_id: 'node-5' }), pending, landed] : [device()] }))

    const { loadDevices, devices, deviceCount, devicesError } = await mount()
    await loadDevices()
    expect(devices.value.map((entry) => entry.id)).toEqual(['node-1', 'enr-1'])
    expect(deviceCount.value).toBe(2)
    expect(devicesError.value).toBeNull()
  })

  it('takes an enrollment back on the management node that keeps it', async () => {
    realmInfo.value = { ...realm(['node-1']), management_urls: ['https://mgmt.test'] } as RealmInfoResponse
    let kept = [pending]
    const removed: string[] = []
    serve((url, method) => {
      if (method === 'DELETE') {
        removed.push(url)
        if (!url.startsWith('https://mgmt.test')) return json({ message: 'not found' }, 404)
        kept = []
        return json({})
      }
      return json({ devices: url.startsWith('https://mgmt.test/api/v1/') ? kept : [device()] })
    })
    const { loadDevices, revoke, devices } = await mount()
    await loadDevices()
    await revoke('enr-1')
    await revoke('node-1')
    expect(removed[0]).toBe('https://mgmt.test/api/v1/access/users/me/devices/enr-1')
    expect(removed[1]).not.toContain('mgmt.test')
    expect(devices.value.map((entry) => entry.id)).toEqual(['node-1'])
  })

  it('says that enrollments may be missing when the management node does not answer', async () => {
    realmInfo.value = { ...realm(['node-1']), management_urls: ['https://mgmt.test'] } as RealmInfoResponse
    serve((url) => (url.startsWith('https://mgmt.test') ? json({ message: 'forbidden' }, 403) : json({ devices: [device()] })))

    const { loadDevices, devices, devicesError } = await mount()
    await loadDevices()
    expect(devices.value.map((entry) => entry.id)).toEqual(['node-1'])
    expect(devicesError.value).toContain('Devices that are still being enrolled may be missing here.')
  })

  it('asks the connected node once when it is the management node', async () => {
    realmInfo.value = { ...realm(['node-1']), management_urls: [`${PAGE_ORIGIN}/api/v1`] } as RealmInfoResponse
    const calls = serve(() => json({ devices: [device(), pending] }))

    const { loadDevices, devices } = await mount()
    await loadDevices()
    expect(calls).toHaveLength(1)
    expect(devices.value).toHaveLength(2)
  })

  it('shows devices of nodes that answered at once without waiting for a silent management node', async () => {
    realmInfo.value = {
      nodes: [
        { node_id: 'node-1', kind: 'management' },
        { node_id: 'node-2', kind: 'management', display_name: 'Frankfurt management', info: { urls: { api: 'https://mgmt.test/api/v1' } } },
      ],
      management_urls: ['https://mgmt.test'],
      quota: { max_devices_per_user: null },
    } as unknown as RealmInfoResponse
    let failMgmt!: (reason?: unknown) => void
    vi.stubGlobal('window', { location: { origin: PAGE_ORIGIN } })
    vi.stubGlobal(
      'fetch',
      vi.fn((input: URL) => {
        if (String(input).startsWith('https://mgmt.test')) {
          return new Promise<Response>((_, reject) => {
            failMgmt = reject
          })
        }
        return Promise.resolve(json({ devices: [device()] }))
      }),
    )

    const enrollment = await mount()
    const loading = enrollment.loadDevices()
    for (let tick = 0; tick < 10; tick++) await Promise.resolve()

    expect(enrollment.loadingDevices.value).toBe(false)
    expect(enrollment.devices.value.map((entry) => entry.id)).toEqual(['node-1'])

    failMgmt(new TypeError('Failed to fetch'))
    await loading
    expect((enrollment as unknown as { missingNodes: { value: string[] } }).missingNodes.value).toEqual(['Frankfurt management'])
    expect(enrollment.devicesError.value).toContain('Frankfurt management did not answer.')
    expect(enrollment.devicesError.value).toContain('Devices that are still being enrolled may be missing here.')
  })

  it('shows the devices that other nodes name when the connected node does not answer', async () => {
    realmInfo.value = { ...realm(['node-1']), management_urls: ['https://mgmt.test', 'https://second.test', 'https://silent.test'] } as RealmInfoResponse
    const joined = { ...landed, node_id: 'node-5' }
    serve((url) => {
      if (url.startsWith('https://mgmt.test')) return json({ devices: [pending, joined] })
      if (url.startsWith('https://second.test')) return json({ devices: [device({ id: 'node-5', node_id: 'node-5' })] })
      return json({ message: 'connected node is down' }, 500)
    })

    const { loadDevices, devices, devicesError, missingNodes, loadingDevices } = await mount()
    await loadDevices()
    // One device that two nodes name is one row, the enrolled one.
    expect(devices.value.map((entry) => entry.id)).toEqual(['node-5', 'enr-1'])
    expect(devicesError.value).toContain('connected node is down')
    expect(missingNodes.value).toEqual(['https://silent.test'])
    expect(loadingDevices.value).toBe(false)
  })

  it('names and removes a device on the node that named it while the connected node does not answer', async () => {
    realmInfo.value = { ...realm(['node-1']), management_urls: ['https://mgmt.test'] } as RealmInfoResponse
    let down = true
    const changed: string[] = []
    serve((url, method) => {
      if (method !== 'GET') return changed.push(`${method} ${url}`), json({})
      if (url.startsWith('https://mgmt.test')) return json({ devices: [device()] })
      return down ? json({ message: 'connected node is down' }, 500) : json({ devices: [device()] })
    })
    const { loadDevices, revoke, rename, givenNames } = await mount()
    await loadDevices()
    await rename('node-1', 'node-1', 'Lab laptop')
    expect(givenNames.value).toEqual({ 'node-1': 'Lab laptop' })
    await revoke('node-1')
    const there = 'https://mgmt.test/api/v1/access/users/me/devices/node-1'
    expect(changed).toEqual([`PATCH ${there}`, `DELETE ${there}`])
    // The realm list is older than the name, so the name stays when the connected node answers again.
    down = false
    await loadDevices()
    expect(givenNames.value).toEqual({ 'node-1': 'Lab laptop' })
    await rename('node-1', 'node-1', 'Office laptop')
    expect(renameDevice).toHaveBeenCalledWith('node-1', 'Office laptop')
    expect(givenNames.value).toEqual({})
  })

  it('says in plain words that the connected node did not answer', async () => {
    realmInfo.value = realm(['node-1'])
    serve(() => {
      throw new TypeError('Failed to fetch')
    })
    const { loadDevices, devicesError } = await mount()
    await loadDevices()
    expect(devicesError.value).toMatch(/ did not answer\.$/)
    expect(devicesError.value).not.toContain('fetch')
  })

  it('keeps the list and the error of the connected node when no node answers', async () => {
    realmInfo.value = { ...realm(['node-1']), management_urls: ['https://mgmt.test'] } as RealmInfoResponse
    let down = false
    serve((url) => (down ? json({ message: 'connected node is down' }, 500) : json({ devices: url.startsWith('https://mgmt.test') ? [pending] : [device()] })))
    const { loadDevices, devices, devicesError, missingNodes } = await mount()
    await loadDevices()
    down = true
    await loadDevices()
    expect(devices.value.map((entry) => entry.id)).toEqual(['node-1', 'enr-1'])
    expect(devicesError.value).toContain('connected node is down')
    expect(missingNodes.value).toEqual([])
  })
})

describe('claim watch', () => {
  it('walks pending to claimed to present', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-24T00:00:00Z'))
    const expiresAt = Date.now() / 1000 + 600
    let claimed = false
    serve((url) => {
      if (url.includes('/access/onboarding/secrets/enr-1/status')) {
        return json({
          enrollment_id: 'enr-1',
          mode: 'User',
          owner: 'u1@R1',
          status: claimed ? 'claimed' : 'pending',
          claimed_node_id: claimed ? 'node-9' : null,
          expires_at: expiresAt,
        })
      }
      return json({ devices: [] })
    })

    const { startWatch, watch } = await mount()
    startWatch('enr-1', expiresAt)
    await vi.advanceTimersByTimeAsync(0)
    expect(watch.value.phase).toBe('pending')

    claimed = true
    await vi.advanceTimersByTimeAsync(5000)
    expect(watch.value.phase).toBe('claimed')
    expect(watch.value.nodeId).toBe('node-9')

    realmInfo.value = realm(['node-9'])
    await vi.advanceTimersByTimeAsync(5000)
    expect(watch.value.phase).toBe('present')
  })

  it('settles a pruned enrollment from the device list by its claimed node', async () => {
    // The record is deleted once enrollment completes, so the status route 404s
    // exactly when the device has landed.
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-24T00:00:00Z'))
    const expiresAt = Date.now() / 1000 + 600
    let pruned = false
    let landed = false
    serve((url) => {
      if (url.includes('/status')) {
        if (pruned) return json({ message: 'not found' }, 404)
        return json({ enrollment_id: 'enr-1', mode: 'User', owner: null, status: 'claimed', claimed_node_id: 'node-7', expires_at: expiresAt })
      }
      const other = device({ id: 'node-8', node_id: 'node-8' })
      return json({ devices: landed ? [other, device({ id: 'node-7', node_id: 'node-7' })] : [other] })
    })

    const { startWatch, watch } = await mount()
    startWatch('enr-1', expiresAt)
    await vi.advanceTimersByTimeAsync(0)
    expect(watch.value).toMatchObject({ phase: 'claimed', nodeId: 'node-7' })

    // Another device joining meanwhile is not this enrollment's outcome.
    pruned = true
    await vi.advanceTimersByTimeAsync(5000)
    expect(watch.value).toMatchObject({ phase: 'claimed', nodeId: 'node-7' })

    landed = true
    await vi.advanceTimersByTimeAsync(5000)
    expect(watch.value.phase).toBe('present')
    expect(watch.value.nodeId).toBe('node-7')
  })

  it('does not take another joined device as a revoked enrollment\'s outcome', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-24T00:00:00Z'))
    const expiresAt = Date.now() / 1000 + 600
    let revoked = false
    const calls = serve((url) => {
      if (url.includes('/status')) {
        if (revoked) return json({ message: 'not found' }, 404)
        return json({ enrollment_id: 'enr-1', mode: 'User', owner: null, status: 'pending', claimed_node_id: null, expires_at: expiresAt })
      }
      return json({ devices: revoked ? [device({ id: 'node-8', node_id: 'node-8' })] : [] })
    })

    const { startWatch, watch } = await mount()
    startWatch('enr-1', expiresAt)
    await vi.advanceTimersByTimeAsync(0)
    expect(watch.value.phase).toBe('pending')

    revoked = true
    await vi.advanceTimersByTimeAsync(5000)
    expect(watch.value).toMatchObject({ phase: 'unconfirmed', nodeId: null })
    const polls = calls.length
    await vi.advanceTimersByTimeAsync(15000)
    expect(calls.length).toBe(polls)
  })

  it('gives up once the secret outlives its expiry', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-24T00:00:00Z'))
    serve((url) => {
      if (url.includes('/status')) {
        return json({
          enrollment_id: 'enr-1',
          mode: 'User',
          owner: null,
          status: 'expired',
          claimed_node_id: null,
          expires_at: Date.now() / 1000,
        })
      }
      return json({ devices: [] })
    })

    const { startWatch, watch } = await mount()
    startWatch('enr-1', Date.now() / 1000 + 60)
    await vi.advanceTimersByTimeAsync(0)

    expect(watch.value.phase).toBe('expired')
  })
})

describe('device removal', () => {
  it('drops the row it removed', async () => {
    let removed = false
    const calls = serve((url, method) => {
      if (method === 'DELETE') {
        removed = true
        return new Response(null, { status: 204 })
      }
      return json({ devices: removed ? [] : [device()] })
    })

    const { loadDevices, revoke, devices, devicesError } = await mount()
    await loadDevices()
    expect(devices.value).toHaveLength(1)

    await revoke('node-1')

    expect(devices.value).toHaveLength(0)
    expect(devicesError.value).toBeNull()
    expect(calls.some((call) => call.method === 'DELETE' && call.url.endsWith('/access/users/me/devices/node-1'))).toBe(true)
  })

  it('keeps a refusal visible after the list reloads', async () => {
    serve((url, method) => {
      if (method === 'DELETE') return json({ message: 'forbidden' }, 403)
      return json({ devices: [device()] })
    })

    const { revoke, devicesError, devices } = await mount()
    await revoke('node-1')

    expect(devices.value).toHaveLength(1)
    expect(devicesError.value).toContain('unrestricted token')
  })

  it('treats an already gone device as removed', async () => {
    serve((url, method) => {
      if (method === 'DELETE') return json({ message: 'not found' }, 404)
      return json({ devices: [] })
    })

    const { revoke, devicesError } = await mount()
    await revoke('node-1')

    expect(devicesError.value).toBeNull()
  })
})
