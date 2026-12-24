import * as VueRuntime from 'vue'
import { defineComponent, h, nextTick, reactive } from 'vue'
import * as Commands from '@codemirror/commands'
import * as Language from '@codemirror/language'
import * as State from '@codemirror/state'
import * as View from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileClientComponent, flush, moduleDefault, mountApp } from '@/test/clientRender'

// The real editor state without its DOM: the view only keeps the state it is given.
let shown: FakeView | null = null
class FakeView {
  static theme = View.EditorView.theme
  static editable = View.EditorView.editable
  static decorations = View.EditorView.decorations
  static updateListener = View.EditorView.updateListener
  static lineWrapping = View.EditorView.lineWrapping
  static scrollIntoView = View.EditorView.scrollIntoView
  state: State.EditorState
  constructor(config: { state: State.EditorState }) {
    this.state = config.state
    shown = this
  }
  setState(state: State.EditorState) { this.state = state }
  dispatch(change: State.TransactionSpec) { this.state = this.state.update(change).state }
  focus() {}
  destroy() {}
}
const Empty = moduleDefault(defineComponent(() => () => null))
const Editor = compileClientComponent(new URL('./WorkflowCodeEditor.vue', import.meta.url), {
  vue: VueRuntime,
  '@codemirror/state': State,
  '@codemirror/view': { ...View, EditorView: FakeView },
  '@codemirror/commands': Commands,
  '@codemirror/language': Language,
  '@codemirror/legacy-modes/mode/groovy': await import('@codemirror/legacy-modes/mode/groovy'),
  '@codemirror/lang-python': await import('@codemirror/lang-python'),
  '@codemirror/lang-json': await import('@codemirror/lang-json'),
  '@codemirror/lang-yaml': await import('@codemirror/lang-yaml'),
  '@/components/ui/Button.vue': Empty,
  '@/components/ui/Input.vue': Empty,
  '@/lib/codemirror': await import('@/lib/codemirror'),
})
const files = ['main.nf', 'modules/align.nf'].map((path) => ({ path, content: `${path} 1\n${path} 2\n${path} 3` }))

beforeEach(() => {
  vi.stubGlobal('window', {})
  // A frame comes after the page took the change of the shown file.
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => void nextTick().then(nextTick).then(draw))
})
afterEach(() => vi.unstubAllGlobals())

describe('a jump to a line of the code', () => {
  it('reaches the file and line when the jump is what opened the editor, and each later one', async () => {
    const page = reactive({ active: 'main.nf', jump: { file: 'modules/align.nf', line: 3, at: 1 } })
    const Page = defineComponent(() => () => h(Editor, { files, ...page, 'onUpdate:active': (path: string) => (page.active = path) }))
    const { app } = await mountApp(Page)
    for (let turn = 0; turn < 4; turn++) await flush()
    const line = () => shown!.state.doc.lineAt(shown!.state.selection.main.head).text
    expect(line()).toBe('modules/align.nf 3')

    page.jump = { file: 'main.nf', line: 2, at: 2 }
    for (let turn = 0; turn < 4; turn++) await flush()
    expect(line()).toBe('main.nf 2')
    app.unmount()
  })
})
