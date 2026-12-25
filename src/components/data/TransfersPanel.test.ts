import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { button, click, compileClientComponent, content, element, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import type { UploadQueueItem } from '@/composables/useUploadQueue'
import * as StateBadge from '@/lib/stateBadge'
import * as Terms from '@/lib/terms'
import * as PagedList from '@/composables/usePagedList'

const Empty = defineComponent(() => () => null)
const Plain = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })

const item = (id: number, change: Partial<UploadQueueItem>): UploadQueueItem => ({
  id,
  bucket: 'reads',
  key: `raw/file-${id}.fq`,
  name: `file-${id}.fq`,
  size: 10,
  state: 'queued',
  progress: 0,
  groupId: 'g1',
  nodeId: null,
  overwrite: false,
  session: null,
  ...change,
})
const queue = { items: ref<UploadQueueItem[]>([]), retry: vi.fn(), dismiss: vi.fn(), cancel: vi.fn() }

const Panel = compileClientComponent(new URL('./TransfersPanel.vue', import.meta.url), {
  vue: VueRuntime,
  'vue-router': { RouterLink: Plain('a') },
  '@lucide/vue': new Proxy({}, { get: () => Empty }),
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/Progress.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/composables/useUploadQueue': { UPLOAD_FINISHING_MESSAGE: 'Finishing', useUploadQueue: () => queue },
  '@/composables/usePagedList': PagedList,
  '@/lib/stateBadge': StateBadge,
  '@/lib/terms': Terms,
})

describe('the transfers panel', () => {
  it('says each state in the same words and case, and offers Retry, Dismiss and Cancel on the right rows', async () => {
    queue.items.value = [
      item(1, { state: 'error', error: 'Network error' }),
      item(2, { state: 'canceled' }),
      item(3, { state: 'done', progress: 100 }),
      item(4, { state: 'error', pausedForSession: true, error: 'Upload paused: the session expired.' }),
      item(5, { state: 'uploading', progress: 40 }),
    ]
    const { root, app } = await mountApp(Panel)

    expect(nodes(root).filter((node) => node.tag === 'b').map((node) => content(node).trim())).toEqual(['Failed', 'Canceled', 'Completed', 'Paused'])
    expect(nodes(root).filter((node) => node.tag === 'button' && content(node).trim() === 'Retry')).toHaveLength(3)

    await click(button(root, 'Retry'))
    expect(queue.retry).toHaveBeenCalledWith(queue.items.value[0])
    await click(element(root, (node) => node.props['aria-label'] === 'Dismiss file-3.fq'))
    expect(queue.dismiss).toHaveBeenCalledWith(3)
    await click(element(root, (node) => node.props['aria-label'] === 'Cancel upload of file-5.fq'))
    expect(queue.cancel).toHaveBeenCalledWith(queue.items.value[4])
    expect(content(root)).toContain('40%')
    app.unmount()
  })
})
