import { defineComponent, h } from 'vue'
import * as VueRuntime from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { compileClientComponent, content, flush, moduleDefault, mountApp, nodes } from '@/test/clientRender'
import * as Github from '@/lib/workflows/github'
import * as Utils from '@/lib/utils'

const Empty = defineComponent(() => () => null)
const Field = (tag: string) => defineComponent({
  props: { modelValue: String, options: Array },
  emits: ['update:modelValue'],
  setup: (props, { attrs }) => () => h(tag, { ...attrs, value: props.modelValue, options: props.options }),
})
// A plain function, not a spy: the refused read must stay a promise the component handles.
let answer: () => Promise<Github.Release[]> = async () => []
const calls: unknown[][] = []
const listReleases = (...args: unknown[]) => {
  calls.push(args)
  return answer()
}
const Picker = compileClientComponent(new URL('./ReleasePicker.vue', import.meta.url), {
  vue: VueRuntime,
  '@/components/ui/Input.vue': moduleDefault(Field('input')),
  '@/components/ui/Select.vue': moduleDefault(Field('select')),
  '@/components/ui/Spinner.vue': moduleDefault(Empty),
  '@/lib/workflows/github': { ...Github, listReleases },
  '@/lib/utils': Utils,
})

async function mountPicker() {
  const emitted: string[] = []
  const mounted = await mountApp(Picker, { props: { repository: { owner: 'nf-core', repo: 'demo' }, label: 'Release of nf-core/demo', modelValue: '', 'onUpdate:modelValue': (value: string) => emitted.push(value) } })
  await flush()
  return { ...mounted, emitted }
}
const select = (root: Parameters<typeof nodes>[0]) => nodes(root).find((node) => node.tag === 'select')
const text = (root: Parameters<typeof nodes>[0]) => content(root).replace(/\s+/g, ' ')

beforeEach(() => {
  calls.length = 0
})

describe('the releases of a pipeline', () => {
  it('offers them newest first with the newest release chosen, and a branch or commit at the end', async () => {
    answer = async () => [{ tag: '2.0.0-rc1', prerelease: true }, { tag: '1.2.0', prerelease: false }, { tag: '1.1.0', prerelease: false }]
    const { root, emitted } = await mountPicker()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual([{ owner: 'nf-core', repo: 'demo' }, fetch, expect.any(AbortSignal)])
    expect((select(root)!.props.options as { label: string }[]).map((option) => option.label)).toEqual(['2.0.0-rc1, pre-release', '1.2.0, newest', '1.1.0', 'A branch or commit'])
    expect(select(root)!.props.value).toBe('1.2.0')
    expect(emitted.at(-1)).toBe('1.2.0')
  })

  it('leaves the text field and says why when the releases cannot be read, never an empty list', async () => {
    answer = async () => {
      throw new Github.GithubError('limit', 'GitHub allows 60 reads an hour from one network without an account, and they are used up. Try again in an hour.')
    }
    const { root, emitted } = await mountPicker()
    expect(select(root)).toBeUndefined()
    expect(text(root)).toContain('The releases could not be read. GitHub allows 60 reads an hour')
    expect(text(root)).not.toContain('has no releases')
    expect(nodes(root).some((node) => node.tag === 'input' && node.props.placeholder === 'Default branch')).toBe(true)
    expect(emitted.at(-1)).toBe('')
  })

  it('says a repository has no releases only when GitHub answered so', async () => {
    answer = async () => []
    const { root } = await mountPicker()
    expect(text(root)).toContain('nf-core/demo has no releases. Without a branch or commit, the default branch is taken.')
    expect(nodes(root).some((node) => node.tag === 'input' && node.props.placeholder === 'Default branch')).toBe(true)
  })
})
