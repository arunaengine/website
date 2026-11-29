import { nextTick, ref, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { UserInfoResponse } from '@/lib/api'

// One account on a fake node: GET and PATCH of /access/users/me, with a refusal and a held answer.
const node = {
  attributes: {} as Record<string, string>,
  patches: [] as Array<{ set_attributes?: Record<string, string>; remove_attributes?: string[] }>,
  refuse: false,
  hold: null as null | { release?: () => void },
}
const sessionEpoch = ref(1)
const userInfo = shallowRef<UserInfoResponse | null>(null)
const answer = () => ({ user: { user_id: 'lena', attributes: { ...node.attributes } } }) as unknown as UserInfoResponse

async function request(path: string, options: { method?: string; body?: string } = {}) {
  expect(path).toBe('/access/users/me')
  if (options.method !== 'PATCH') return answer()
  if (node.refuse) throw new Error('The node refused the change')
  const body = JSON.parse(options.body ?? '{}')
  const apply = () => {
    node.patches.push(body)
    for (const key of body.remove_attributes ?? []) delete node.attributes[key]
    Object.assign(node.attributes, body.set_attributes ?? {})
  }
  if (node.hold) return new Promise((resolve) => (node.hold = { release: () => { apply(); resolve(answer()) } }))
  apply()
  return answer()
}

vi.mock('@/composables/useAruna', () => ({ useAruna: () => ({ sessionEpoch, userInfo }) }))
vi.mock('@/composables/aruna/state', () => ({ request }))

type Pins = ReturnType<typeof import('./pins')['usePins']>

async function open(attributes: Record<string, string> = {}): Promise<Pins> {
  vi.resetModules()
  node.attributes = { ...attributes }
  userInfo.value = answer()
  const { usePins } = await import('./pins')
  const pins = usePins()
  await nextTick()
  return pins
}

async function settled(pins: Pins) {
  for (let round = 0; round < 20 && pins.status.value.state === 'saving'; round += 1) await Promise.resolve()
  await pins.save()
}

beforeEach(() => {
  node.patches = []
  node.refuse = false
  node.hold = null
  sessionEpoch.value = 1
})

describe('pins', () => {
  it('stores a pin first in the comma list and an unpin removes it', async () => {
    const pins = await open({ 'ui.workbench.pins': 'tool:fastqc@0.12.1' })
    pins.toggle('workflow:w1')
    await settled(pins)
    expect(node.attributes['ui.workbench.pins']).toBe('workflow:w1,tool:fastqc@0.12.1')
    pins.toggle('workflow:w1')
    pins.toggle('tool:fastqc@0.12.1')
    await settled(pins)
    expect(node.attributes['ui.workbench.pins']).toBeUndefined()
    expect(node.patches.at(-1)).toEqual({ remove_attributes: ['ui.workbench.pins'] })
  })

  it('keeps a comma inside a notebook key', async () => {
    const { readPins, writePins } = await import('./pins')
    const keys = ['notebook:n1/raw/a,b.ipynb', 'notebook:n1/raw/100%.ipynb']
    expect(readPins(writePins(keys))).toEqual(keys)
  })

  it('keeps a pin that another tab saved meanwhile', async () => {
    const pins = await open({ 'ui.workbench.pins': 'applet:a1' })
    node.attributes['ui.workbench.pins'] = 'workflow:other,applet:a1'
    pins.toggle('tool:star@2')
    await settled(pins)
    expect(node.attributes['ui.workbench.pins']).toBe('tool:star@2,workflow:other,applet:a1')
  })

  it('does not make or send a pin that would pass 4096 bytes', async () => {
    const long = Array.from({ length: 34 }, (_, index) => `notebook:n1/bucket/${'x'.repeat(90)}${index}.ipynb`)
    const pins = await open({ 'ui.workbench.pins': long.join(',') })
    pins.toggle(`notebook:n1/bucket/${'y'.repeat(200)}.ipynb`)
    await settled(pins)
    expect(pins.status.value.state).toBe('too-large')
    expect(pins.pins.value).toHaveLength(34)
    expect(node.patches).toEqual([])
  })

  it('says a refused save and sends it again only when asked', async () => {
    const pins = await open()
    node.refuse = true
    pins.toggle('workflow:w1')
    await settled(pins)
    expect(pins.status.value.state).toBe('failed')
    expect(pins.isPinned('workflow:w1')).toBe(true)
    pins.toggle('workflow:w2')
    await nextTick()
    expect(node.patches).toEqual([])
    node.refuse = false
    await pins.save()
    expect(node.attributes['ui.workbench.pins']).toBe('workflow:w2,workflow:w1')
  })

  it('drops the answer of a save from an ended session', async () => {
    const pins = await open()
    node.hold = {}
    pins.toggle('workflow:w1')
    await vi.waitFor(() => expect(node.hold?.release).toBeDefined())
    sessionEpoch.value = 2
    await nextTick()
    node.hold.release!()
    await Promise.resolve()
    await nextTick()
    expect(pins.pins.value).toEqual([])
    expect(pins.status.value.state).toBe('idle')
  })
})
