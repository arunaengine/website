import { defineComponent, h } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Api from '@/lib/api'
import { isUnsupportedEndpoint } from '@/composables/aruna/connectors'
import * as Refresh from '@/composables/useRefresh'
import * as Utils from '@/lib/utils'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  mountApp,
  moduleDefault,
  typeValue,
  type HostNode,
} from '@/test/clientRender'
import type { ConnectorEntry } from '@/lib/api'

const IconStub = defineComponent((_, { attrs }) => () => h('i', attrs))
const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const InputStub = defineComponent({
  props: { modelValue: { type: String, default: '' } },
  emits: ['update:modelValue'],
  inheritAttrs: false,
  setup: (props, { attrs, emit }) => () =>
    h('input', {
      ...attrs,
      value: props.modelValue,
      onInput: (event: { target: HostNode }) => emit('update:modelValue', String(event.target.value)),
    }),
})

const listConnectorEntries = vi.fn()

const browser = compileClientComponent(new URL('./ConnectorEntriesBrowser.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => IconStub }),
  '@/components/ui/Badge.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Input.vue': moduleDefault(InputStub),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/PathSign.vue': moduleDefault({ render: () => null }),
  '@/components/ui/RefreshButton.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('span')),
  '@/components/data/ObjectIcon.vue': moduleDefault(IconStub),
  '@/composables/useAruna': {
    isUnsupportedEndpoint,
    useAruna: () => ({ listConnectorEntries }),
  },
  '@/composables/useRefresh': Refresh,
  '@/lib/api': Api,
  '@/lib/utils': Utils,
})

function file(name: string): ConnectorEntry {
  return { name, path: name, kind: 'file', size: 12 }
}

async function render(entries: ConnectorEntry[]) {
  listConnectorEntries.mockResolvedValue({ entries, truncated: false })
  const added: Array<{ files: ConnectorEntry[]; dirs: ConnectorEntry[] }> = []
  const { root } = await mountApp(browser, {
    props: {
      groupId: 'g-1',
      connectorId: 'c-1',
      selectable: true,
      onAdd: (selection: { files: ConnectorEntry[]; dirs: ConnectorEntry[] }) => added.push(selection),
    },
  })
  await flush()
  return { root, added }
}

function filterInput(root: HostNode): HostNode {
  return element(root, (node) => node.tag === 'input' && node.props['aria-label'] === 'Find a file')
}

describe('connector entries browser', () => {
  it('shows only the entries matching the filter', async () => {
    const { root } = await render([file('reads.fastq'), file('Notes.txt'), file('reads.bam')])

    await typeValue(filterInput(root), 'READS')

    const text = content(root)
    expect(text).toContain('reads.fastq')
    expect(text).toContain('reads.bam')
    expect(text).not.toContain('Notes.txt')
  })

  it('says when the filter hides every entry', async () => {
    const { root } = await render([file('reads.fastq')])

    await typeValue(filterInput(root), 'scan')

    expect(content(root)).toContain('No entries match.')
    expect(content(root)).not.toContain('Empty folder')
  })

  it('shows no empty folder when the listing failed and lists again on Retry', async () => {
    listConnectorEntries.mockRejectedValueOnce(new Error('connector refused'))
    const { root } = await mountApp(browser, { props: { groupId: 'g-1', connectorId: 'c-1' } })
    await flush()
    expect(content(root)).toContain('connector refused')
    expect(content(root)).not.toContain('Empty folder')

    listConnectorEntries.mockResolvedValue({ entries: [file('reads.fastq')], truncated: false })
    await click(button(root, 'Retry'))
    await flush()
    expect(content(root)).toContain('reads.fastq')
    expect(content(root)).not.toContain('connector refused')
  })

  it('adds a filtered entry to the basket', async () => {
    const { root, added } = await render([file('reads.fastq'), file('Notes.txt')])

    await typeValue(filterInput(root), 'reads')
    const checkbox = element(
      root,
      (node) => node.tag === 'input' && node.props['aria-label'] === 'Select reads.fastq',
    )
    ;(checkbox.props.onChange as (event: unknown) => void)({ target: { checked: true } })
    await flush()
    await click(element(root, (node) => node.tag === 'button' && content(node).trim().startsWith('Add')))

    expect(added).toHaveLength(1)
    expect(added[0].files.map((entry) => entry.name)).toEqual(['reads.fastq'])
  })

  it('reaches the entry after the first 500 with Next and keeps ticks across pages', async () => {
    const first = Array.from({ length: 500 }, (_, index) => file(`r${index}.fastq`))
    listConnectorEntries.mockReset()
      .mockResolvedValueOnce({ entries: first, truncated: true, next_cursor: 'c500' })
      .mockResolvedValueOnce({ entries: [file('r500.fastq')], truncated: false, next_cursor: null })
    const added: Array<{ files: ConnectorEntry[] }> = []
    const { root } = await mountApp(browser, {
      props: { groupId: 'g-1', connectorId: 'c-1', nodeId: 'node-2', selectable: true, onAdd: (selection: { files: ConnectorEntry[] }) => added.push(selection) },
    })
    await flush()
    const tick = (name: string) => (element(root, (node) => node.tag === 'input' && node.props['aria-label'] === `Select ${name}`).props.onChange as (event: unknown) => void)({ target: { checked: true } })
    tick('r0.fastq')
    await flush()

    await click(button(root, 'Next'))
    await flush()
    expect(listConnectorEntries).toHaveBeenLastCalledWith('g-1', 'c-1', undefined, 500, 'c500', 'node-2')
    tick('r500.fastq')
    await flush()
    await click(element(root, (node) => node.tag === 'button' && content(node).trim().startsWith('Add')))
    expect(added[0]!.files.map((entry) => entry.name)).toEqual(['r0.fastq', 'r500.fastq'])
  })

  it('clears the filter when the folder changes', async () => {
    const { root } = await render([
      { name: 'runs', path: 'runs', kind: 'dir' },
      file('reads.fastq'),
    ])

    await typeValue(filterInput(root), 'runs')
    listConnectorEntries.mockResolvedValue({ entries: [file('inner.txt')], truncated: false })
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'runs/'))
    await flush()

    expect(filterInput(root).props.value).toBe('')
    expect(content(root)).toContain('inner.txt')
  })

  it('tells an absent endpoint 404 apart from a server 404 for a missing folder', async () => {
    const unsupported = vi.fn()
    listConnectorEntries.mockReset()
      .mockResolvedValueOnce({ entries: [{ name: 'gone', path: 'gone', kind: 'dir' }], truncated: false })
      .mockRejectedValueOnce(new Api.ApiError(404, 'Not found', 'Not found', { error: 'Not found', code: 'Not found' }))
    const { root } = await mountApp(browser, {
      props: { groupId: 'g-1', connectorId: 'c-1', onUnsupported: unsupported },
    })
    await flush()
    await click(element(root, (node) => node.tag === 'button' && content(node).trim() === 'gone/'))
    await flush()
    expect(unsupported).not.toHaveBeenCalled()
    expect(content(root)).not.toContain('not supported by this node yet')
    expect(content(root)).toContain('This folder does not exist or could not be read.')
    expect(content(root)).toContain('Retry')

    listConnectorEntries.mockReset().mockRejectedValueOnce(new Api.ApiError(404, '404 Not Found'))
    const older = await mountApp(browser, {
      props: { groupId: 'g-1', connectorId: 'c-1', onUnsupported: unsupported },
    })
    await flush()
    expect(unsupported).toHaveBeenCalledOnce()
    expect(content(older.root)).toContain('not supported by this node yet')
  })
})
