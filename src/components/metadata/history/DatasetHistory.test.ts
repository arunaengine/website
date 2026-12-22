import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import * as Versions from '@/lib/versions'
import { button, click, compileClientComponent, flush, moduleDefault, mountApp } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, [slots.default?.(), slots.actions?.()]) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
// The merge dialog as one button that runs the merge it was opened with.
const MergeStub = defineComponent({
  props: { run: Function, head: String },
  setup: (props) => () => h('button', { onClick: () => (props.run as (message: string | undefined) => Promise<unknown>)('Merge it') }, `Run merge of ${props.head}`),
})
const mergeBranch = vi.fn(async () => ({ version: 'merged-sha', fast_forward: false }))

const DatasetHistory = compileClientComponent(new URL('./DatasetHistory.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/data/TabActions.vue': moduleDefault(Slot),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/DropdownMenu.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuContent.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuItem.vue': moduleDefault(Empty),
  '@/components/ui/DropdownMenuTrigger.vue': moduleDefault(Empty),
  '@/components/ui/EmptyState.vue': moduleDefault(Empty),
  '@/components/ui/ErrorPanel.vue': moduleDefault(Empty),
  '@/components/ui/IconButton.vue': moduleDefault(Empty),
  '@/components/ui/IconTile.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/ListSkeleton.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Slot),
  '@/components/ui/SectionHeading.vue': moduleDefault(Slot),
  '@/components/ui/Select.vue': moduleDefault(Empty),
  './ConfirmAction.vue': moduleDefault(Empty),
  './NameDialog.vue': moduleDefault(Empty),
  './VersionCompare.vue': moduleDefault(Empty),
  './VersionCrate.vue': moduleDefault(Empty),
  './VersionMerge.vue': moduleDefault(MergeStub),
  './VersionRow.vue': moduleDefault(Empty),
  '@/lib/api': { deleteBranch: vi.fn(), deleteTag: vi.fn(), discardConflict: vi.fn(), mergeBranch, mergeConflict: vi.fn() },
  '@/lib/versions': Versions,
  '@/lib/utils': { formatDateTime: String },
})

const version = {
  version: 'draft-sha', parents: ['main-sha'], created_at: '2026-11-30T10:00:00Z', author: { name: 'Ada', email: 'ada@example.org' },
  message: 'Add an assay', signed: false, branches: ['draft/a'], tags: [],
}
const client = { baseUrl: 'https://node.test/api' }
const history = {
  branches: ref([]), tags: ref([]), conflicts: ref([]), branch: ref('draft/a'), selected: ref(null), isDraft: ref(true), tagName: ref(null),
  versions: ref([version]), nextCursor: ref(null), loadingMore: ref(false), moreError: ref(null), state: ref('ready'), problemMessage: ref(''),
  documentId: ref('doc-1'), client: () => client, headOf: (name: string) => (name === 'main' ? 'main-sha' : 'draft-sha'),
  author: () => 'Ada', refresh: vi.fn(async () => {}), loadMore: vi.fn(),
}

describe('DatasetHistory', () => {
  it('merges a draft only at the head its preview showed', async () => {
    const { root, app } = await mountApp(DatasetHistory, { props: { history, state: { canWrite: ref(true), fetchCrate: vi.fn() } } })
    await flush()

    await click(button(root, 'Merge into current version'))
    await click(button(root, 'Run merge of draft-sha'))

    expect(mergeBranch).toHaveBeenCalledWith('doc-1', 'draft/a', { into: 'main', message: 'Merge it', expected_source: 'draft-sha' }, 'main-sha', client)
    app.unmount()
  })
})
