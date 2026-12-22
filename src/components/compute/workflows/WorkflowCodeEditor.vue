<script setup lang="ts">
// The code of the workflow: one tab per file, syntax highlighting per language, and a gutter
// that marks the lines the reader or the node found problems on. Loaded on its own chunk, so
// CodeMirror never enters the main bundle. Each file keeps its own undo history.
import { computed, onBeforeUnmount, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { Compartment, EditorState, RangeSet, type Extension } from '@codemirror/state'
import {
  Decoration,
  drawSelection,
  EditorView,
  gutter,
  GutterMarker,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { bracketMatching, indentUnit, StreamLanguage } from '@codemirror/language'
import { groovy } from '@codemirror/legacy-modes/mode/groovy'
import { python } from '@codemirror/lang-python'
import { json } from '@codemirror/lang-json'
import { yaml } from '@codemirror/lang-yaml'
import Button from '@/components/ui/Button.vue'
import Input from '@/components/ui/Input.vue'
import { EDITOR_FONT, highlightExtension } from '@/lib/codemirror'
import { useTheme } from '@/composables/useTheme'
import type { SourceFile } from '@/lib/api/workflows'
import { Plus } from '@lucide/vue'

export interface LineMark {
  file?: string
  line: number
  severity: 'error' | 'warning' | 'info'
  message: string
}

const props = withDefaults(
  defineProps<{
    files: SourceFile[]
    active: string
    readOnly?: boolean
    /** Files may be added, as for imported code with several files. */
    multiFile?: boolean
    marks?: LineMark[]
    /** A line to show, with a counter so the same line can be asked twice. */
    jump?: { file?: string; line: number; at: number } | null
  }>(),
  { readOnly: false, multiFile: false, marks: () => [], jump: null },
)
const emit = defineEmits<{
  (e: 'update:content', path: string, content: string): void
  (e: 'update:active', path: string): void
  (e: 'add-file', path: string): void
}>()

const { isDark } = useTheme()
const host = useTemplateRef<HTMLDivElement>('host')
const view = shallowRef<EditorView | null>(null)
const states = new Map<string, EditorState>()
// True while content from outside replaces the document.
let syncing = false
const highlightConf = new Compartment()
const editableConf = new Compartment()
const marksConf = new Compartment()
const newFile = shallowRef('')

function languageOf(path: string): Extension {
  const name = path.toLowerCase()
  if (name.endsWith('.nf') || name.endsWith('.config') || name.endsWith('.groovy')) return StreamLanguage.define(groovy)
  if (name.endsWith('snakefile') || name.endsWith('.smk') || name.endsWith('.py')) return python()
  if (name.endsWith('.ga') || name.endsWith('.json')) return json()
  if (name.endsWith('.yaml') || name.endsWith('.yml') || name.endsWith('.cwl')) return yaml()
  return []
}

class Mark extends GutterMarker {
  constructor(private severity: LineMark['severity'], private message: string) {
    super()
  }
  override eq(other: Mark) {
    return other.severity === this.severity && other.message === this.message
  }
  override toDOM() {
    const node = document.createElement('span')
    node.className = `cm-wf-mark cm-wf-${this.severity}`
    node.textContent = this.severity === 'error' ? '!' : '?'
    node.title = this.message
    return node
  }
}

// The marks of the shown file: a gutter sign with the message, and a tint on the line.
function marksFor(path: string): Extension {
  const own = props.marks.filter((mark) => !mark.file || mark.file === path)
  return [
    gutter({
      class: 'cm-wf-gutter',
      markers: (editor) => {
        const ranges = own
          .filter((mark) => mark.line >= 1 && mark.line <= editor.state.doc.lines)
          .map((mark) => new Mark(mark.severity, mark.message).range(editor.state.doc.line(mark.line).from))
          .sort((left, right) => left.from - right.from)
        return RangeSet.of(ranges, true)
      },
    }),
    EditorView.decorations.of((editor) => Decoration.set(
      own
        .filter((mark) => mark.line >= 1 && mark.line <= editor.state.doc.lines && mark.severity !== 'info')
        .map((mark) => Decoration.line({ class: `cm-wf-line-${mark.severity}` }).range(editor.state.doc.line(mark.line).from))
        .sort((left, right) => left.from - right.from),
      true,
    )),
  ]
}

const theme = EditorView.theme({
  '&': { fontSize: '12.5px', backgroundColor: 'transparent', color: 'hsl(var(--foreground))', height: '100%' },
  '.cm-scroller': { fontFamily: EDITOR_FONT, lineHeight: '1.6', overflow: 'auto' },
  '.cm-content': { padding: '10px 0', caretColor: 'hsl(var(--foreground))' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'hsl(var(--foreground))' },
  '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: 'hsl(var(--muted-foreground) / 0.8)' },
  '.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 6px', minWidth: '32px', fontVariantNumeric: 'tabular-nums' },
  '.cm-wf-gutter .cm-gutterElement': { width: '14px', textAlign: 'center' },
  '.cm-wf-mark': { fontWeight: '700', cursor: 'help' },
  '.cm-wf-error': { color: 'hsl(var(--destructive))' },
  '.cm-wf-warning, .cm-wf-info': { color: 'var(--color-amber-600, #d97706)' },
  '.cm-wf-line-error': { backgroundColor: 'hsl(var(--destructive) / 0.08)' },
  '.cm-wf-line-warning': { backgroundColor: 'hsl(var(--muted) / 0.6)' },
  '.cm-activeLine': { backgroundColor: 'hsl(var(--muted) / 0.5)' },
  '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'hsl(var(--foreground))' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground': { backgroundColor: 'hsl(var(--accent))' },
  '&.cm-focused': { outline: 'none' },
})

function stateFor(file: SourceFile): EditorState {
  return EditorState.create({
    doc: file.content,
    extensions: [
      marksConf.of(marksFor(file.path)),
      lineNumbers(),
      // A phone is too narrow for a line of code, so long lines wrap there.
      ...(window.matchMedia?.('(max-width: 639.98px)').matches ? [EditorView.lineWrapping] : []),
      highlightSpecialChars(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      history(),
      bracketMatching(),
      indentUnit.of('  '),
      highlightConf.of(highlightExtension(isDark.value)),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      languageOf(file.path),
      editableConf.of(EditorView.editable.of(!props.readOnly)),
      theme,
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !syncing) emit('update:content', file.path, update.state.doc.toString())
      }),
    ],
  })
}

const activeFile = computed(() => props.files.find((file) => file.path === props.active) ?? props.files[0] ?? null)

function show() {
  const editor = view.value
  const file = activeFile.value
  if (!editor || !file) return
  if (editor.state !== states.get(file.path)) {
    const kept = states.get(file.path)
    editor.setState(kept ?? stateFor(file))
  }
  sync()
}

// Content changed outside the editor (the canvas wrote new YAML): replace the document.
function sync() {
  const editor = view.value
  const file = activeFile.value
  if (!editor || !file) return
  if (editor.state.doc.toString() !== file.content) {
    // The new content came from outside, so it is not sent back as an edit.
    syncing = true
    try {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: file.content } })
    } finally {
      syncing = false
    }
  }
  editor.dispatch({
    effects: [
      marksConf.reconfigure(marksFor(file.path)),
      highlightConf.reconfigure(highlightExtension(isDark.value)),
      editableConf.reconfigure(EditorView.editable.of(!props.readOnly)),
    ],
  })
  states.set(file.path, editor.state)
}

onMounted(() => {
  if (!host.value) return
  const file = activeFile.value
  view.value = new EditorView({ state: file ? stateFor(file) : EditorState.create({ doc: '' }), parent: host.value })
  if (file) states.set(file.path, view.value.state)
})

onBeforeUnmount(() => {
  view.value?.destroy()
  view.value = null
  states.clear()
})

watch(() => activeFile.value?.path, (path, previous) => {
  if (previous && view.value) states.set(previous, view.value.state)
  show()
})
watch(() => activeFile.value?.content, () => sync())
watch(() => [props.marks, props.readOnly, isDark.value], () => sync(), { deep: true })

watch(() => props.jump?.at, () => {
  const jump = props.jump
  const editor = view.value
  if (!jump || !editor) return
  if (jump.file && jump.file !== activeFile.value?.path) emit('update:active', jump.file)
  requestAnimationFrame(() => {
    const target = view.value
    if (!target || jump.line < 1 || jump.line > target.state.doc.lines) return
    const line = target.state.doc.line(jump.line)
    target.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: 'center' }) })
    target.focus()
  })
})

function addFile() {
  const path = newFile.value.trim()
  if (!path) return
  emit('add-file', path)
  newFile.value = ''
}
</script>

<template>
  <div class="flex h-full min-h-0 flex-col overflow-hidden rounded-md border border-input bg-field shadow-sm">
    <div v-if="files.length > 1 || multiFile" class="flex flex-wrap items-center gap-1 border-b border-border-subtle px-2 py-1.5" role="tablist" aria-label="Files">
      <button
        v-for="file in files"
        :key="file.path"
        type="button"
        role="tab"
        :aria-selected="file.path === activeFile?.path"
        class="max-w-48 truncate rounded px-2 py-1 font-mono text-[11px]"
        :class="file.path === activeFile?.path ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/60'"
        :title="file.path"
        @click="emit('update:active', file.path)"
      >{{ file.path }}</button>
      <form v-if="multiFile && !readOnly" class="ml-auto flex items-center gap-1" @submit.prevent="addFile">
        <Input v-model="newFile" placeholder="modules/align.nf" aria-label="New file" class="h-7 w-40 font-mono text-[11px]" />
        <Button type="submit" variant="ghost" size="sm" class="h-7 px-2 text-xs" :aria-label="'Add file'"><Plus class="size-3.5" /> File</Button>
      </form>
    </div>
    <div ref="host" class="min-h-0 flex-1 overflow-hidden" />
  </div>
</template>
