import * as VueRuntime from 'vue'
import { defineComponent, h, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  flush,
  moduleDefault,
  mountApp,
} from '@/test/clientRender'
import * as Utils from '@/lib/utils'

const openWith = vi.fn()
const assistantAvailable = ref(false)

const ButtonStub = defineComponent({
  inheritAttrs: false,
  setup: (_, { attrs, slots }) => () => h('button', attrs, slots.default?.()),
})
const TooltipStub = defineComponent({
  props: { label: String },
  setup: (props, { slots }) => () => h('span', { 'data-tooltip': props.label }, slots.default?.()),
})
const icons = new Proxy({}, { get: () => defineComponent(() => () => h('i')) })

const IconButton = compileClientComponent(new URL('../ui/IconButton.vue', import.meta.url), {
  vue: VueRuntime,
  './Button.vue': moduleDefault(ButtonStub),
  './Tooltip.vue': moduleDefault(TooltipStub),
})

const AskAiButton = compileClientComponent(new URL('./AskAiButton.vue', import.meta.url), {
  vue: VueRuntime,
  '@lucide/vue': icons,
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/components/ui/IconButton.vue': moduleDefault(IconButton),
  '@/composables/assistantState': { assistantAvailable },
  '@/composables/useAssistantChat': { useAssistantChat: () => ({ openWith }) },
  '@/lib/utils': Utils,
})

beforeEach(() => {
  openWith.mockClear()
  assistantAvailable.value = false
})

describe('AskAiButton', () => {
  it('stays hidden without a provider', async () => {
    const mounted = await mountApp(AskAiButton, { props: { prompt: 'Do a thing' } })

    expect(content(mounted.root)).not.toContain('Ask the assistant')
    expect(() => button(mounted.root, 'Ask the assistant')).toThrow()
    mounted.app.unmount()
  })

  it('opens the assistant seeded with its prompt', async () => {
    assistantAvailable.value = true
    const mounted = await mountApp(AskAiButton, { props: { prompt: 'Explain run r1' } })

    await click(button(mounted.root, 'Ask the assistant'))
    await flush()

    expect(openWith).toHaveBeenCalledWith('Explain run r1', undefined)
    mounted.app.unmount()
  })

  it('hands the subject over so an unrelated question starts a chat', async () => {
    assistantAvailable.value = true
    const mounted = await mountApp(AskAiButton, {
      props: { prompt: 'Explain run r1', subject: 'run r1' },
    })

    await click(button(mounted.root, 'Ask the assistant'))
    await flush()

    expect(openWith).toHaveBeenCalledWith('Explain run r1', 'run r1')
    mounted.app.unmount()
  })

  it('names the icon-only button on hover', async () => {
    // Nothing in the portal may be an unlabelled icon.
    assistantAvailable.value = true
    const mounted = await mountApp(AskAiButton, {
      props: { prompt: 'Explain run r1', iconOnly: true },
    })

    const tooltip = element(mounted.root, (node) => node.props['data-tooltip'] === 'Ask the assistant about this')
    const control = element(mounted.root, (node) => node.tag === 'button')

    expect(content(tooltip)).not.toContain('Ask the assistant')
    expect(control.props['aria-label']).toBe('Ask the assistant about this')
    expect(control.props.size).toBe('icon-sm')
    await click(control)
    await flush()

    expect(openWith).toHaveBeenCalledWith('Explain run r1', undefined)
    mounted.app.unmount()
  })

  it('keeps the small icon in the labelled button', async () => {
    assistantAvailable.value = true
    const mounted = await mountApp(AskAiButton, { props: { prompt: 'Explain run r1' } })

    const icon = element(mounted.root, (node) => node.tag === 'i')

    expect(String(icon.props.class)).toContain('size-3.5')
    expect(String(button(mounted.root, 'Ask the assistant').props.class)).toContain('px-3.5')
    mounted.app.unmount()
  })
})
