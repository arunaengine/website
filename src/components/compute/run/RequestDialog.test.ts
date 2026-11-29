import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, element, mountApp, moduleDefault } from '@/test/clientRender'

const Tag = (tag: string, mark: string) => moduleDefault(defineComponent((_, { slots }) => () => h(tag, { [mark]: '' }, slots.default?.())))
const RequestDialog = compileClientComponent(new URL('./RequestDialog.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': Tag('span', 'data-badge'),
  '@/components/ui/Dialog.vue': Tag('div', 'data-dialog'),
  '@/components/ui/DialogContent.vue': Tag('section', 'data-content'),
  '@/components/ui/DialogDescription.vue': Tag('p', 'data-description'),
  '@/components/ui/DialogTitle.vue': Tag('h2', 'data-title'),
  '@/components/compute/TaskJsonPreview.vue': moduleDefault(defineComponent(() => () => h('pre', '{}'))),
  '@/composables/useCustomRun': { injectCustomRun: () => ({ task: ref({}) }) },
})

describe('request dialog', () => {
  it('describes the request by its endpoint and the node it goes to', async () => {
    const { root } = await mountApp(defineComponent(() => () =>
      h(RequestDialog, { open: true, endpoint: 'POST /ga4gh/tes/v1/tasks', sentTo: 'sent to the node that holds its buckets' })))
    const description = content(element(root, (node) => 'data-description' in node.props))
    expect(description).toContain('POST /ga4gh/tes/v1/tasks')
    expect(description).toContain('sent to the node that holds its buckets')
    expect(content(element(root, (node) => 'data-title' in node.props))).toBe('Request')
  })
})
