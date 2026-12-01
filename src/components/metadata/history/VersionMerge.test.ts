import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '@/lib/api'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'

const Empty = defineComponent(() => () => null)
const Slot = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', attrs, slots.default?.()) })
const ButtonStub = defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()) })
const compareVersions = vi.fn(async () => ({ to: 'x', entities: [], files: [] }))

const VersionMerge = compileClientComponent(new URL('./VersionMerge.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/Dialog.vue': moduleDefault(Slot),
  '@/components/ui/DialogClose.vue': moduleDefault(Slot),
  '@/components/ui/DialogContent.vue': moduleDefault(Slot),
  '@/components/ui/DialogDescription.vue': moduleDefault(Slot),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slot),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slot),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slot),
  '@/components/ui/Input.vue': moduleDefault(Empty),
  '@/components/ui/Notice.vue': moduleDefault(Slot),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/lib/api': { ApiError, compareVersions, createBranch: vi.fn() },
  '@/lib/versions': {
    fileChangeLabel: String,
    mergePreview: () => ({ entities: [], files: [], clashes: 0 }),
    valueText: String,
    writeMessage: (err: unknown) => String(err),
  },
  '@/lib/utils': { errorMessage: String },
})

const history = { documentId: ref('doc-1'), client: () => ({}) }

describe('VersionMerge', () => {
  it('says the draft or target moved on 412 and offers no merge of the old preview', async () => {
    const stale: unknown[] = []
    const run = vi.fn(async () => {
      throw new ApiError(412, 'precondition failed')
    })
    const { root, app } = await mountApp(VersionMerge, {
      props: { open: true, history, source: 'draft/a', target: 'main', base: '', head: 'source-sha', run, onStale: () => stale.push(true) },
    })
    await flush()

    await click(button(root, 'Merge'))

    expect(run).toHaveBeenCalledTimes(1)
    expect(stale).toEqual([true])
    expect(content(root)).toContain('Nothing was merged: draft/a or main changed after you opened this. Open the merge again to review the new version.')
    expect(nodes(root).some((node) => node.tag === 'button' && content(node).trim() === 'Merge')).toBe(false)
    expect(content(root)).toContain('Close')
    app.unmount()
  })
})
