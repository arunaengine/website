import { defineComponent, h, ref } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import * as FormatCount from '@/lib/formatCount'
import * as Utils from '@/lib/utils'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const Slotted = (tag: string) =>
  defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Pager = defineComponent({ props: { total: Number }, setup: (props) => () => h('nav', { 'data-pager': props.total }) })

const fields = Array.from({ length: 12 }, (_, index) => ({ id: index + 1, name: `c${index + 1}`, required: false, type: 'long' }))
const details = {
  loaded: ref({ metadataLocation: 'm', metadata: { 'format-version': 2, 'table-uuid': 'u', location: 's3://lake/t', 'current-schema-id': 0, schemas: [{ 'schema-id': 0, fields }], snapshots: [] } }),
  loadError: ref(null),
  sample: ref({ metadata_location: 'm', snapshot_id: null, columns: [], rows: [{}], row_count: 1, truncated: false }),
  sampledFrom: ref<{ release?: string } | null>({}),
  sampleError: ref(null),
  sampling: ref(false),
  reload: () => {},
  inspect: () => {},
}
const Dialog = compileClientComponent(new URL('./TableDetailsDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/DetailList.vue': moduleDefault(Slotted('dl')),
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slotted('p')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/Input.vue': moduleDefault(Slotted('input')),
  '@/components/ui/ListPager.vue': moduleDefault(Pager),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/RefusalNote.vue': moduleDefault(Slotted('p')),
  '@/components/ui/Select.vue': moduleDefault(Slotted('select')),
  '@/components/ui/SearchableSelect.vue': moduleDefault(Slotted('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('i')),
  '@/components/tables/ResultGrid.vue': moduleDefault(Slotted('table')),
  '@/composables/useTableExplorer': { useTableDetails: () => details },
  '@/lib/formatCount': FormatCount,
  '@/lib/utils': Utils,
})

describe('table details', () => {
  it('pages more than 10 columns and names the current snapshot of a sample without an id', async () => {
    const { root } = await mountApp(defineComponent(() => () =>
      h(Dialog, { open: true, bucket: 'lake', nodeId: 'node-2', target: { namespace: 'lab', table: 'samples' } })))
    await flush()

    const names = nodes(root).filter((node) => node.tag === 'td' && /^c\d+$/.test(content(node))).map(content)
    expect(names).toEqual(fields.slice(0, 10).map((field) => field.name))
    expect(nodes(root).some((node) => node.props['data-pager'] === 12)).toBe(true)
    expect(content(root)).toContain('1 rows of the current snapshot')
    expect(content(root)).not.toContain('none')
  })

  it('names the release a sample was asked for, also when its snapshot has no id', async () => {
    details.sampledFrom.value = { release: 'v1' }
    try {
      const { root } = await mountApp(defineComponent(() => () =>
        h(Dialog, { open: true, bucket: 'lake', nodeId: 'node-2', target: { namespace: 'lab', table: 'samples' } })))
      await flush()

      expect(content(root)).toContain('1\u00a0rows of release v1')
      expect(content(root)).not.toContain('the current snapshot')
    } finally {
      details.sampledFrom.value = {}
    }
  })
})
