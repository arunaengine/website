import * as VueRuntime from 'vue'
import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import * as NodeDisplay from '@/components/nodes/node-display'
import * as Utils from '@/lib/utils'
import { compileClientComponent, element, mountApp } from '@/test/clientRender'
import RealmTopology from './RealmTopology.vue'

const realmNode = (node_id: string, kind: string, display_name: string, extra: Record<string, unknown> = {}) =>
  ({ node_id, kind, display_name, configured: true, present: true, connection_status: 'connected', place: 'Giessen', ...extra })
const nodes = [
  realmNode('aaaa-mgmt', 'management', 'Giessen management'),
  realmNode('bbbb-store', 'server', 'Giessen storage 1', { info: { utilization: { imports_running: 1 } } }),
  realmNode('cccc-store', 'server', 'Giessen storage 2', { present: false, connection_status: 'unknown' }),
]
/** The bent lines between two nodes; an import is an arc instead. */
const LINE = /<path d="M [^"]*Q [^"]*"/g
const render = (props: Record<string, unknown>) => renderToString(createSSRApp({ render: () => h(RealmTopology as never, props) }))

describe('realm topology', () => {
  it('names each node and only its unusual state and arcs only an importing node', async () => {
    const html = await render({ nodes, localPeerId: 'aaaa-mgmt' })

    for (const text of ['Giessen management', 'Giessen storage 1', 'Importing', 'Giessen storage 2', 'Not confirmed']) expect(html).toMatch(new RegExp(`>\\s*${text}\\s*</text>`))
    // The role and which node this is stand on the card of the node.
    expect(html).not.toContain('Management')
    expect(html).not.toContain('This node')
    expect(html.match(/stroke="var\(--mark-sky\)" stroke-width="2.5"/g)).toHaveLength(1)
    // The hub's own view: one gray line, one dashed line to the node it has not confirmed.
    expect(html.match(LINE)).toHaveLength(2)
    expect(html.match(/stroke-dasharray="4 5"/g)).toHaveLength(1)
    expect(html).not.toContain('var(--mark-failed)')
    expect(html).toContain('All nodes are in Giessen')
  })

  it('draws the line to a node that did not answer red and dashed and says it is offline', async () => {
    const html = await render({ nodes, localPeerId: 'aaaa-mgmt', offline: ['cccc-store'] })

    expect(html).toMatch(/<path[^>]*stroke="var\(--mark-failed\)"[^>]*stroke-dasharray="4 5"/)
    expect(html).toMatch(/>\s*Offline\s*<\/text>/)
  })

  it('draws the nodes from left to right in the order of their cards, none on another', async () => {
    const five = [...nodes, realmNode('dddd-store', 'server', 'Marburg storage'), realmNode('eeee-store', 'server', 'Frankfurt compute')]
    const html = await render({ nodes: five, localPeerId: 'aaaa-mgmt' })
    const spots = [...html.matchAll(/data-node="([^"]+)"[\s\S]*?<circle cx="([^"]+)" cy="([^"]+)"/g)].map(([, id, x, y]) => ({ id, x: Number(x), y: Number(y) }))

    expect([...spots].sort((a, b) => a.x - b.x).map((spot) => spot.id)).toEqual(NodeDisplay.mapOrder(five, 'aaaa-mgmt').map((node) => node.node_id))
    for (const a of spots) for (const b of spots) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(56)
  })

  it('lifts the storage nodes above the hub, where their lines meet', async () => {
    const both = [nodes[0], nodes[1], { ...nodes[2], present: true, connection_status: 'connected' }]
    const html = await render({ nodes: both, localPeerId: 'aaaa-mgmt' })

    // The nodes report no line between the storage nodes themselves.
    expect(html.match(LINE)).toHaveLength(2)
    const ring = (stroke: string) => html.match(new RegExp(`<circle cx="[^"]+" cy="([^"]+)" r="28" fill="hsl\\(var\\(--card\\)\\)" stroke="${stroke}"`))
    expect(Number(ring('var\\(--mark-idle\\)')?.[1])).toBeLessThan(Number(ring('var\\(--mark-royal\\)')?.[1]))
  })

  it('leaves places to the node cards when the nodes stand apart', async () => {
    const html = await render({ nodes: [nodes[0], { ...nodes[1], place: 'Marburg' }], localPeerId: 'aaaa-mgmt' })
    expect(html).not.toContain('Marburg')
  })

  it('puts this computer below with a line to each realm node it is connected to', async () => {
    const html = await render({ nodes, localPeerId: 'aaaa-mgmt', computer: { id: 'laptop', name: 'Microbiology laptop', peers: ['aaaa-mgmt'] } })

    expect(html).toMatch(/>\s*Microbiology laptop\s*<\/text>/)
    expect(html).toMatch(/>\s*Device, this computer\s*<\/text>/)
    expect(html.match(LINE)).toHaveLength(3)

    const away = await render({ nodes, localPeerId: 'aaaa-mgmt', computer: { id: 'laptop', name: 'This computer', peers: [] } })
    expect(away).toMatch(/>\s*Device, not connected\s*<\/text>/)
  })

  it('opens a node, reports the hovered one and lights up the one the table hovers', async () => {
    const Client = compileClientComponent(new URL('./RealmTopology.vue', import.meta.url), {
      vue: VueRuntime,
      '@lucide/vue': new Proxy({}, { get: () => defineComponent(() => () => null) }),
      '@/components/nodes/node-display': NodeDisplay,
      '@/composables/useRealmNodes': { THIS_COMPUTER: 'This computer' },
      '@/lib/graphGround': { GRAPH_GROUND: '' },
      '@/lib/utils': Utils,
      '@vueuse/core': { useElementSize: () => ({ width: { value: 0 }, height: { value: 0 } }) },
    })
    const onSelect = vi.fn()
    const onHover = vi.fn()
    const mounted = await mountApp(Client, { props: { nodes, localPeerId: 'aaaa-mgmt', highlight: 'bbbb-store', onSelect, onHover } })
    const spot = (id: string) => element(mounted.root, (node) => node.props['data-node'] === id)

    ;(spot('cccc-store').props.onClick as () => void)()
    expect(onSelect).toHaveBeenCalledWith('cccc-store')
    ;(spot('cccc-store').props.onMouseenter as () => void)()
    expect(onHover).toHaveBeenLastCalledWith('cccc-store')
    expect(spot('bbbb-store').children.find((node) => node.tag === 'circle')?.props.opacity).toBe(0.6)
    expect(spot('cccc-store').children.find((node) => node.tag === 'circle')?.props.opacity).toBe(0)
    mounted.app.unmount()
  })
})
