import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from '@vue/compiler-sfc'
import { NodeTypes, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { BASELINE, type RuleName } from './rules.baseline'

// The owner's portal rules, read from the template of every component. A file may keep the
// breaches its baseline records, never more; a cleanup lowers the baseline for good.
const repoRoot = fileURLToPath(new URL('../..', import.meta.url))

// S3 and developer places, where object, prefix and key are the right words.
const WORDS_EXEMPT = new Set([
  'src/components/groups/StorageBackendDialog.vue',
  'src/components/policies/PolicyDryRun.vue',
])

// Entries disabled only while their own request runs; the action stays possible.
const MENUS_ALLOWED: Array<{ file: string; disabled: string; reason: string }> = [
  { file: 'src/components/compute/starts/WorkflowActions.vue', disabled: 'busy', reason: 'the delete of this workflow runs' },
  { file: 'src/components/metadata/editor/EntityHeader.vue', disabled: 'rorBusy', reason: 'the lookup of the organization runs' },
  { file: 'src/components/metadata/view/DatasetActions.vue', disabled: 'workflowBusy', reason: 'the workflow run starts' },
  { file: 'src/components/notebook/NotebookFiles.vue', disabled: 'staging', reason: 'the copy into the workspace runs' },
  { file: 'src/components/notebook/NotebookFiles.vue', disabled: 'copyBusy', reason: 'the copy runs' },
  { file: 'src/components/notebook/NotebookFiles.vue', disabled: 'busy', reason: 'a rename or delete runs' },
  { file: 'src/components/notebook/NotebookFiles.vue', disabled: 'busy', reason: 'a rename or delete runs' },
  { file: 'src/components/settings/AssistantProviders.vue', disabled: 'Boolean(testingId)', reason: 'the provider test runs' },
  { file: 'src/components/settings/SharedLinksPanel.vue', disabled: 'busy === row.share.id', reason: 'the revoke of this link runs' },
  { file: 'src/views/ProfilesView.vue', disabled: 'downloadingCrate', reason: 'the download runs' },
]

// Expanders of one long text; they show the rest of a text, not more entries of a list.
const PAGING_ALLOWED: Array<{ file: string; phrase: string; reason: string }> = [
  { file: 'src/components/assistant/AssistantMarkdown.vue', phrase: 'Show more', reason: 'the rest of a long message' },
  { file: 'src/components/assistant/cards/ArtifactCard.vue', phrase: 'Show more', reason: 'the rest of a text file' },
  { file: 'src/components/metadata/EntityFieldList.vue', phrase: 'Show more', reason: 'the rest of a long value' },
  { file: 'src/components/metadata/view/DatasetAbout.vue', phrase: 'Show more', reason: 'the rest of the description' },
  { file: 'src/views/WorkflowRunView.vue', phrase: 'Show more', reason: 'the rest of a long result of the run' },
  { file: 'src/components/workbench/windows/FilesWindow.vue', phrase: 'Load more', reason: 'the next listing of a folder opened in place, which only its node\'s cursor reaches' },
  { file: 'src/components/workbench/windows/FilesWindow.vue', phrase: 'Load more', reason: 'the next listing of the open folder, which only its node\'s cursor reaches' },
]

// Scripts whose sentences already use the portal words; a script joins once it is clean.
const SCRIPTS_CHECKED = [
  'src/components/data/DeleteDialog.vue',
  'src/components/groups/AdminGroupsPanel.vue',
  'src/components/mounts/MountDialog.vue',
  'src/components/tables/SqlQueryDialog.vue',
  'src/components/tables/TableActionDialog.vue',
  'src/components/tables/TableImportDialog.vue',
  'src/composables/s3/errors.ts',
  'src/composables/s3/objects.ts',
  'src/composables/useAssistantChat.ts',
  'src/composables/useAuth.ts',
  'src/composables/useCustomRun.ts',
  'src/composables/useDataManager.ts',
  'src/composables/useFederation.ts',
  'src/composables/useLinking.ts',
  'src/composables/useNotebook.ts',
  'src/composables/useSourceExport.ts',
  'src/composables/useTableDownload.ts',
  'src/composables/useVaultRealm.ts',
  'src/lib/bucketEncryption.ts',
  'src/lib/crate/graph.ts',
  'src/lib/deletion/options.ts',
  'src/lib/federation/popup.ts',
  'src/lib/mounts/rules.ts',
  'src/lib/profiles/entityTypes.ts',
  'src/lib/profiles/rocrate.ts',
  'src/lib/rocrateArchive.ts',
  'src/lib/shacl/lift/constraints.ts',
  'src/lib/shacl/lift/project.ts',
  'src/lib/vault/abe.ts',
  'src/lib/vault/keyWorker.ts',
  'src/lib/watches.ts',
  'src/views/BucketStorageView.vue',
]
// A text a person reads, a sentence or a title: capitalised, three words or more, no code signs.
const SENTENCE = /^[A-Z][^\s=<>{}]*(?:\s+[^\s=<>{}]+){2,}$/
// A technical term that keeps its word.
const TECHNICAL = /\bJSON objects?\b/gi

const WORD_ATTRIBUTES = new Set(['label', 'title', 'placeholder', 'description', 'info', 'aria-label', 'confirm-label', 'empty-title'])
const WORDS = /\b(?:objects?|prefix(?:es)?|(?<!ro-)crates?|log\s+in|logins?|succeeded)\b/gi
const PAGING = /\b(?:load\s+more|show\s+more|show\s+all|load\s+older)\b/gi
const CONTROLS = new Set(['button', 'Button', 'DropdownMenuItem'])

const ADVICE: Record<RuleName, string> = {
  words: 'Use the portal words (file, folder, Dataset, Sign in, Completed); an S3 or developer screen goes into WORDS_EXEMPT in src/test/rules.test.ts.',
  menus: 'Leave the impossible action out of the menu instead of showing it disabled.',
  paging: 'Page the list with the Data-style pager instead of a load-more button.',
}

interface Piece {
  text: string
  attribute: boolean
  control: boolean
}

function vueFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = join(directory, entry.name)
    if (entry.isDirectory()) return vueFiles(file)
    return entry.isFile() && entry.name.endsWith('.vue') && !entry.name.includes('.test.') ? [file] : []
  })
}

// The string literals of an expression; a template string counts with its holes left out,
// and a literal that is only compared with a value is never shown.
function literals(expression: string): string[] {
  return [...expression.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)]
    .filter((match) => !/[=!]==?\s*$/.test(expression.slice(0, match.index))
      && !/^\s*[=!]==?/.test(expression.slice(match.index + match[0].length)))
    .map((match) => match[1] ?? match[2] ?? match[3].replace(/\$\{[^}]*\}/g, ' '))
}

function kebabCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
}

function isControl(node: ElementNode): boolean {
  return CONTROLS.has(node.tag) || node.props.some((prop) => prop.type === NodeTypes.DIRECTIVE
    && prop.name === 'on' && prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION && prop.arg.content === 'click')
}

function collect(nodes: TemplateChildNode[], control: boolean, pieces: Piece[], menus: string[]) {
  for (const node of nodes) {
    if (node.type === NodeTypes.TEXT) pieces.push({ text: node.content, attribute: false, control })
    if (node.type === NodeTypes.INTERPOLATION && node.content.type === NodeTypes.SIMPLE_EXPRESSION) {
      for (const text of literals(node.content.content)) pieces.push({ text, attribute: false, control })
    }
    if (node.type !== NodeTypes.ELEMENT) continue
    const inside = control || isControl(node)
    for (const prop of node.props) {
      if (prop.type === NodeTypes.ATTRIBUTE) {
        if (node.tag === 'DropdownMenuItem' && prop.name === 'disabled') menus.push('disabled')
        if (WORD_ATTRIBUTES.has(kebabCase(prop.name)) && prop.value) pieces.push({ text: prop.value.content, attribute: true, control: inside })
        continue
      }
      if (prop.name !== 'bind' || prop.arg?.type !== NodeTypes.SIMPLE_EXPRESSION) continue
      const expression = prop.exp?.type === NodeTypes.SIMPLE_EXPRESSION ? prop.exp.content : ''
      if (node.tag === 'DropdownMenuItem' && prop.arg.content === 'disabled') menus.push(expression)
      if (WORD_ATTRIBUTES.has(kebabCase(prop.arg.content))) {
        for (const text of literals(expression)) pieces.push({ text, attribute: true, control: inside })
      }
    }
    collect(node.children, inside, pieces, menus)
  }
}

// Removes one hit per allow list entry of the file, so a second entry with the same text counts.
function withoutAllowed(hits: string[], allowed: string[]): string[] {
  const rest = [...hits]
  for (const entry of allowed) {
    const index = rest.indexOf(entry)
    if (index >= 0) rest.splice(index, 1)
  }
  return rest
}

function readHits(): Record<RuleName, Map<string, string[]>> {
  const hits: Record<RuleName, Map<string, string[]>> = { words: new Map(), menus: new Map(), paging: new Map() }
  for (const path of vueFiles(join(repoRoot, 'src')).sort()) {
    const file = relative(repoRoot, path).split(sep).join('/')
    const ast = parse(readFileSync(path, 'utf8'), { filename: file }).descriptor.template?.ast
    if (!ast) continue
    const pieces: Piece[] = []
    const menus: string[] = []
    collect(ast.children, false, pieces, menus)
    const words = WORDS_EXEMPT.has(file) ? [] : pieces.flatMap((piece) => piece.text.match(WORDS) ?? [])
    const paging = pieces.filter((piece) => piece.control && !piece.attribute)
      .flatMap((piece) => (piece.text.match(PAGING) ?? []).map((phrase) => phrase.replace(/\s+/g, ' ')))
    const found: Record<RuleName, string[]> = {
      words,
      menus: withoutAllowed(menus, MENUS_ALLOWED.filter((entry) => entry.file === file).map((entry) => entry.disabled)),
      paging: withoutAllowed(paging, PAGING_ALLOWED.filter((entry) => entry.file === file).map((entry) => entry.phrase)),
    }
    for (const rule of Object.keys(found) as RuleName[]) {
      if (found[rule].length) hits[rule].set(file, found[rule])
    }
  }
  return hits
}

const hits = readHits()

// The sentences among the string literals of a script; a template keeps its text around the holes.
function sentences(file: string): string[] {
  const source = readFileSync(join(repoRoot, file), 'utf8')
  const descriptor = file.endsWith('.vue') ? parse(source, { filename: file }).descriptor : null
  const code = descriptor ? [descriptor.script?.content, descriptor.scriptSetup?.content].join('\n') : source
  const texts: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) texts.push(node.text)
    if (ts.isTemplateExpression(node)) texts.push([node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join('X'))
    ts.forEachChild(node, visit)
  }
  visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true))
  return texts.map((text) => text.trim()).filter((text) => SENTENCE.test(text))
}

describe('portal rules', () => {
  it('keeps the portal words in the sentences of the checked scripts', () => {
    expect(sentences('src/composables/s3/errors.ts')).toContain('That file does not exist.')
    expect(sentences('src/components/data/DeleteDialog.vue')).toContain('Restore this file')
    const problems = SCRIPTS_CHECKED.flatMap((file) => sentences(file)
      .filter((text) => text.replace(TECHNICAL, '').match(WORDS))
      .map((text) => `${file}: "${text}". ${ADVICE.words}`))
    expect(problems).toEqual([])
  })

  for (const rule of Object.keys(ADVICE) as RuleName[]) {
    it(`keeps the ${rule} breaches at or below the baseline`, () => {
      const baseline = BASELINE[rule]
      const files = [...new Set([...hits[rule].keys(), ...Object.keys(baseline)])].sort()
      const problems = files.flatMap((file) => {
        const found = hits[rule].get(file) ?? []
        const allowed = baseline[file] ?? 0
        const seen = `${file}: ${found.length} ${rule} breaches (${found.join(', ') || 'none'}), baseline ${allowed}.`
        if (found.length > allowed) return [`${seen} ${ADVICE[rule]}`]
        if (found.length < allowed) {
          return [`${seen} Lower its ${rule} entry in src/test/rules.baseline.ts to ${found.length}${found.length ? '' : ' by removing it'}.`]
        }
        return []
      })
      expect(problems).toEqual([])
    })
  }
})
