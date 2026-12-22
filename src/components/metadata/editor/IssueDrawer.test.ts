import * as VueRuntime from 'vue'
import { defineComponent, h } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import {
  button,
  click,
  compileClientComponent,
  content,
  element,
  moduleDefault,
  mountApp,
  nodes,
} from '@/test/clientRender'
import * as Editor from '@/lib/crate/editor'

const ButtonStub = defineComponent((_, { attrs, slots }) => () => h('button', attrs, slots.default?.()))
const BadgeStub = defineComponent((_, { attrs, slots }) => () => h('span', attrs, slots.default?.()))
const EmptyStub = defineComponent(() => () => null)

const IssueDrawer = compileClientComponent(new URL('./IssueDrawer.vue', import.meta.url), {
  '@/lib/utils': await import('@/lib/utils'),
  vue: VueRuntime,
  '@lucide/vue': new Proxy({}, { get: () => EmptyStub }),
  '@/components/ui/Badge.vue': moduleDefault(BadgeStub),
  '@/components/ui/Button.vue': moduleDefault(ButtonStub),
  '@/lib/crate/editor': Editor,
})

function seeded() {
  const named = Editor.updateValue(Editor.newDraft(), './', 'name', 0, 'Example dataset')
  return Editor.addEntity(named, { type: 'Person', id: '#nobody' }).draft
}

function mount(draft: Editor.CrateDraft, jumps: string[] = []) {
  const props = { draft, issues: Editor.liveIssues(draft), onJump: (id: string) => jumps.push(id) }
  // The view puts its save action into the bar's slot.
  return mountApp(defineComponent(() => () => h(IssueDrawer, props, { default: () => h('button', 'Save changes') })))
}

describe('IssueDrawer', () => {
  it('counts the issues without listing them', async () => {
    const mounted = await mount(seeded())
    const text = content(mounted.root)

    expect(text).toContain('open issues')
    expect(text).not.toContain('has no name')
    expect(text).toContain('Save changes')
    mounted.app.unmount()
  })

  it('expands into the issues grouped per entity', async () => {
    const jumps: string[] = []
    const mounted = await mount(seeded(), jumps)

    await click(element(mounted.root, (node) => node.props['aria-expanded'] !== undefined))
    expect(content(mounted.root)).toContain('#nobody has no name.')
    expect(content(mounted.root)).toContain('Example dataset')

    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Open'))
    expect(jumps).toHaveLength(1)
    mounted.app.unmount()
  })

  it('lists what the node rejected with a jump to the entity', async () => {
    const jumps: string[] = []
    const draft = seeded()
    const mounted = await mountApp(IssueDrawer, {
      props: {
        draft,
        issues: [],
        nodeIssues: [{
          key: 'write:Bad request::',
          code: 'Bad request',
          message: 'Bad request',
          entityId: './',
          severity: 'violation',
        }],
        onJump: (id: string) => jumps.push(id),
      },
    })

    expect(content(mounted.root)).toContain('1 open issue')
    await click(element(mounted.root, (node) => node.props['aria-expanded'] !== undefined))
    expect(content(mounted.root)).toContain('Bad request')
    await click(element(mounted.root, (node) => node.tag === 'button' && content(node).trim() === 'Open'))
    expect(jumps).toEqual(['./'])
    mounted.app.unmount()
  })

  it('steps to the next open issue, which a fresh draft does not offer', async () => {
    const steps = vi.fn()
    const issues = Editor.liveIssues(seeded())
    const open = (root: Parameters<typeof content>[0]) => click(element(root, (node) => node.props['aria-expanded'] !== undefined))
    const mounted = await mountApp(IssueDrawer, { props: { draft: seeded(), issues, onNext: steps } })
    await open(mounted.root)
    await click(button(mounted.root, 'Next'))
    expect(steps).toHaveBeenCalledTimes(1)
    mounted.app.unmount()
    const fresh = await mountApp(IssueDrawer, { props: { draft: seeded(), issues, calm: true } })
    await open(fresh.root)
    expect(() => button(fresh.root, 'Next')).toThrow()
    fresh.app.unmount()
  })

  it('keeps the check of the node in reach while nothing is open', async () => {
    const mounted = await mountApp(defineComponent(() => () => h(IssueDrawer, { draft: seeded(), issues: [] }, { check: () => h('button', 'Recheck'), status: () => 'Valid' })))
    expect(content(mounted.root)).toContain('No open issues')
    expect(content(mounted.root)).toContain('Valid')
    expect(() => button(mounted.root, 'Recheck')).toThrow()
    await click(button(mounted.root, 'No open issues'))
    expect(button(mounted.root, 'Recheck')).toBeTruthy()
    mounted.app.unmount()
  })

  it('says so when a dataset has no issues', async () => {
    const complete = Editor.updateValue(
      Editor.updateValue(
        Editor.updateValue(Editor.newDraft(), './', 'name', 0, 'Example dataset'),
        './', 'description', 0, 'What it holds.',
      ),
      './', 'license', 0, 'https://creativecommons.org/licenses/by/4.0/',
    )
    const mounted = await mount(complete)

    expect(content(mounted.root)).toContain('No open issues')
    expect(content(mounted.root)).toContain('Save changes')
    mounted.app.unmount()
  })

  it('counts what a fresh draft requires apart from advice, and each entry leads to its field', async () => {
    const jumps: unknown[][] = []
    const issues = [
      { key: 'root:name', severity: 'error' as const, message: 'The dataset needs a name.', entityId: './', property: 'name' },
      { key: 'root:license', severity: 'warning' as const, message: 'State a license.', entityId: './', property: 'license' },
    ]
    const mounted = await mountApp(IssueDrawer, { props: { draft: Editor.newDraft(), issues, calm: true, onJump: (...args: unknown[]) => jumps.push(args) } })
    // The missing field stands in the bar by its name, without opening the list.
    expect(() => button(mounted.root, 'License')).toThrow()
    await click(button(mounted.root, 'Name'))
    expect(jumps.splice(0)).toEqual([['./', 'root:name']])

    await click(button(mounted.root, '1 missing'))
    expect(content(mounted.root)).toContain('State a license.')
    await click(nodes(mounted.root).find((node) => node.tag === 'button' && content(node).includes('The dataset needs a name.'))!)

    expect(jumps).toEqual([['./', 'root:name']])
    mounted.app.unmount()
  })
})
