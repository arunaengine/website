import { defineComponent, h } from 'vue'
import * as VueRuntime from 'vue'
import { describe, expect, it } from 'vitest'
import { button, click, compileClientComponent, content, flush, moduleDefault, mountApp } from '@/test/clientRender'
import type { StudioDiagnostic } from '@/composables/useWorkflowStudio'
import * as FormatCount from '@/lib/formatCount'
import * as PagedList from '@/composables/usePagedList'

const Plain = (tag: string) => defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()),
})
const Empty = defineComponent(() => () => null)

const Strip = compileClientComponent(new URL('./DiagnosticsStrip.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Badge.vue': moduleDefault(Plain('b')),
  '@/components/ui/Button.vue': moduleDefault(Plain('button')),
  '@/components/ui/ListPager.vue': moduleDefault(Empty),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/composables/usePagedList': PagedList,
  '@/lib/formatCount': FormatCount,
  '@/composables/useWorkflowStudio': {},
  '@lucide/vue': { ChevronDown: Empty, ChevronUp: Empty },
})

const problem = (key: string, severity: StudioDiagnostic['severity']): StudioDiagnostic => ({ key, severity, message: `${key} message`, source: 'check' })

describe('the problems bar', () => {
  it('opens with several problems and lists errors before warnings', async () => {
    const mounted = await mountApp(Strip, { props: { diagnostics: [problem('late', 'warning'), problem('first', 'error')] } })
    await flush()
    expect(mounted.errors).toEqual([])
    await click(button(mounted.root, 'Problems'))

    const text = content(mounted.root)
    expect(text).toContain('1 error')
    expect(text.indexOf('first message')).toBeLessThan(text.indexOf('late message'))
  })
})
