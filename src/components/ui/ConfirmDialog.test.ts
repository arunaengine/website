import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it } from 'vitest'
import { compileClientComponent, content, mountApp, moduleDefault, nodes } from '@/test/clientRender'

const Slotted = (tag: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h(tag, attrs, slots.default?.()) })
const Marked = (mark: string) => defineComponent({ inheritAttrs: false, setup: (_, { attrs, slots }) => () => h('div', { ...attrs, [mark]: '' }, slots.default?.()) })
const ConfirmDialog = compileClientComponent(new URL('./ConfirmDialog.vue', import.meta.url), {
  vue: VueRuntime,
  'radix-vue': { DialogDescription: Marked('data-message') },
  '@/components/ui/Dialog.vue': moduleDefault(Slotted('div')),
  '@/components/ui/DialogContent.vue': moduleDefault(Slotted('section')),
  '@/components/ui/DialogHeader.vue': moduleDefault(Slotted('header')),
  '@/components/ui/DialogTitle.vue': moduleDefault(Slotted('h2')),
  '@/components/ui/DialogDescription.vue': moduleDefault(Marked('data-description')),
  '@/components/ui/DialogFooter.vue': moduleDefault(Slotted('footer')),
  '@/components/ui/DialogClose.vue': moduleDefault(Slotted('span')),
  '@/components/ui/Button.vue': moduleDefault(Slotted('button')),
  '@/components/ui/Input.vue': moduleDefault(Slotted('input')),
  '@/components/ui/Notice.vue': moduleDefault(Slotted('aside')),
  '@/components/ui/Spinner.vue': moduleDefault(Slotted('i')),
})

async function open(description: string | undefined) {
  const { root } = await mountApp(defineComponent(() => () =>
    h(ConfirmDialog, { open: true, title: 'Remove the member', description, confirmLabel: 'Remove' }, () => h('p', 'Lena loses every role in the group.'))))
  const marked = (mark: string) => nodes(root).filter((node) => mark in node.props).map(content)
  return { description: marked('data-description'), message: marked('data-message') }
}

describe('confirm dialog', () => {
  it('lets its message describe it for screen readers when it has no description', async () => {
    expect(await open(undefined)).toEqual({ description: [], message: ['Lena loses every role in the group.'] })
    expect(await open('')).toEqual({ description: [], message: ['Lena loses every role in the group.'] })
  })

  it('keeps its own description and leaves the message as it is', async () => {
    expect(await open('Nothing is deleted.')).toEqual({ description: ['Nothing is deleted.'], message: [] })
  })
})
