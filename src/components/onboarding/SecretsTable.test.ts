import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, content, element, flush, moduleDefault, mountApp, nodes, type HostNode } from '@/test/clientRender'
import type { SecretRow } from './SecretsTable.vue'

const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Link = defineComponent({ inheritAttrs: false, props: { to: [String, Object] }, setup: (props, { attrs, slots }) => () => h('a', { ...attrs, 'data-to': JSON.stringify(props.to) }, slots.default?.()) })

const Table = compileClientComponent(new URL('./SecretsTable.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Link },
  '@/components/ui/Badge.vue': moduleDefault(Plain('span')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/CopyButton.vue': moduleDefault(defineComponent(() => () => null)),
  '@/lib/utils': await import('@/lib/utils'),
})

const NOW_S = 1_800_000_000
const row = (id: string, extra: Partial<SecretRow> = {}): SecretRow => ({ id, kindLabel: 'Node', kindVariant: 'outline', expiresAt: null, status: 'outstanding', ...extra })
const cells = (root: HostNode, id: string) => {
  const line = nodes(root).find((node) => node.tag === 'tr' && nodes(node).some((inner) => inner.tag === 'code' && inner.props.title === id))!
  return nodes(line).filter((node) => node.tag === 'td').map((node) => content(node).trim())
}
const buttons = (root: HostNode) => nodes(root).filter((node) => node.tag === 'button').map((node) => content(node).trim())

async function shown(props: Record<string, unknown>) {
  const revoked: string[] = []
  const mounted = await mountApp(Table, { props: { busyIds: [], canRevoke: true, onRevoke: (id: string) => revoked.push(id), ...props } })
  return { ...mounted, revoked }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW_S * 1000)
  // Vitest runs without a DOM; the table only needs the window's timers.
  vi.stubGlobal('window', { setInterval, clearInterval, setTimeout, clearTimeout })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the table of onboarding secrets', () => {
  it('counts down to each expiry every second and says when a secret ran out', async () => {
    const rows = [row('ENROLL-HOURS-0001', { expiresAt: NOW_S + 3725 }), row('ENROLL-MINUTES-02', { expiresAt: NOW_S + 65 }), row('ENROLL-NEVER-0003'), row('ENROLL-PAST-00004', { expiresAt: NOW_S - 1 })]
    const { root, app } = await shown({ rows })
    expect(cells(root, 'ENROLL-HOURS-0001')[2]).toBe('in 1h 2m')
    expect(cells(root, 'ENROLL-MINUTES-02')[2]).toBe('in 1m 5s')
    expect(cells(root, 'ENROLL-NEVER-0003')[2]).toBe('never')
    expect(cells(root, 'ENROLL-PAST-00004')[2]).toBe('expired')
    vi.advanceTimersByTime(6000)
    await flush()
    expect(cells(root, 'ENROLL-MINUTES-02')[2]).toBe('in 59s')
    vi.advanceTimersByTime(60_000)
    await flush()
    expect(cells(root, 'ENROLL-MINUTES-02')[2]).toBe('expired')
    app.unmount()
  })

  it('revokes only after a second click, and forgets the first click after four seconds', async () => {
    const { root, app, revoked } = await shown({ rows: [row('ENROLL-A-00000001'), row('ENROLL-B-00000002')], revokeLabel: 'Evict' })
    expect(buttons(root)).toEqual(['Evict', 'Evict'])
    ;(element(root, (node) => node.tag === 'button').props.onClick as () => void)()
    await flush()
    expect(buttons(root)).toEqual(['Confirm evict', 'Evict'])
    expect(revoked).toEqual([])
    vi.advanceTimersByTime(4000)
    await flush()
    expect(buttons(root)).toEqual(['Evict', 'Evict'])

    ;(element(root, (node) => node.tag === 'button').props.onClick as () => void)()
    await flush()
    ;(element(root, (node) => node.tag === 'button' && content(node).includes('Confirm')).props.onClick as () => void)()
    await flush()
    expect(revoked).toEqual(['ENROLL-A-00000001'])
    expect(buttons(root)).toEqual(['Evict', 'Evict'])
    app.unmount()
  })

  it('shows a busy row as in progress and offers nothing to a person who may not revoke', async () => {
    const busy = await shown({ rows: [row('ENROLL-A-00000001'), row('ENROLL-B-00000002')], busyIds: ['ENROLL-A-00000001'], busyLabel: 'Evicting…' })
    expect(cells(busy.root, 'ENROLL-A-00000001')[4]).toBe('Evicting…')
    expect(buttons(busy.root)).toEqual(['Revoke'])
    busy.app.unmount()

    const reader = await shown({ rows: [row('ENROLL-A-00000001')], canRevoke: false })
    expect(buttons(reader.root)).toEqual([])
    reader.app.unmount()
  })

  it('names the owner and the claimer, with a link where the caller gives one', async () => {
    const rows = [
      row('ENROLL-CLAIMED-01', { status: 'claimed', claimedBy: 'NODE-PEER-ID-0000000001', claimedLink: { name: 'status', query: { node: 'n1' } }, owner: 'u1', ownerLabel: 'Jonas Weber' }),
      row('ENROLL-CLAIMED-02', { status: 'claimed', claimedBy: 'NODE-PEER-ID-0000000002', statusLabel: 'offline', statusVariant: 'secondary' }),
    ]
    const { root, app } = await shown({ rows, showOwner: true })
    expect(nodes(root).filter((node) => node.tag === 'th').map((node) => content(node).trim())).toEqual(['Kind', 'Owner', 'Enrollment id', 'Expires', 'Status', ''])
    expect(cells(root, 'ENROLL-CLAIMED-01')[1]).toBe('Jonas Weber')
    expect(cells(root, 'ENROLL-CLAIMED-02')[1]).toBe('n/a')
    const link = element(root, (node) => node.tag === 'a')
    expect(JSON.parse(String(link.props['data-to']))).toEqual({ name: 'status', query: { node: 'n1' } })
    expect(link.props.title).toBe('NODE-PEER-ID-0000000001')
    expect(cells(root, 'ENROLL-CLAIMED-02')[4]).toContain('offline')
    expect(nodes(root).filter((node) => node.tag === 'a')).toHaveLength(1)
    app.unmount()
  })

  it('says the empty text across every column', async () => {
    const { root, app } = await shown({ rows: [], emptyText: 'No devices yet.', showOwner: true })
    const cell = element(root, (node) => node.tag === 'td')
    expect(content(cell).trim()).toBe('No devices yet.')
    expect(cell.props.colspan).toBe(6)
    app.unmount()
  })
})
