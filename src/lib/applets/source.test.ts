import { describe, expect, it } from 'vitest'
import { commitBody, COMMIT_LIMIT, editKinds, encodeText, pathProblem, readAgainNote, readTree, servedFolder, servesMetadata, sizeProblem } from './source'

const NB = ' '
const tree = (files: Record<string, string>) => readTree({ commit: 'c1', files: Object.entries(files).map(([path, text]) => ({ path, content: encodeText(text) })) })

describe('applet source', () => {
  it('reads text as text and keeps a file that is not text whole, with its size', () => {
    const files = readTree({ commit: 'c1', files: [{ path: 'index.html', content: encodeText('<p>Grüße</p>') }, { path: 'logo.png', content: btoa('\u0089PNGÿþ') }] })
    expect(files.get('index.html')).toEqual({ text: '<p>Grüße</p>', bytes: 14 })
    expect(files.get('logo.png')?.text).toBeNull()
    expect(files.get('logo.png')?.bytes).toBe(6)
  })

  it('tells new, changed and deleted files apart and drops edits that equal the file read', () => {
    const files = tree({ 'index.html': 'a', 'app.js': 'b' })
    const kinds = editKinds(files, { 'index.html': 'a', 'app.js': null, 'src/new.vue': '', 'gone.txt': null })
    expect([...kinds.entries()]).toEqual([['app.js', 'deleted'], ['src/new.vue', 'new']])
    expect(editKinds(files, { 'index.html': 'changed' }).get('index.html')).toBe('changed')
  })

  it('commits only the edits on the commit read, with removals as null', () => {
    const files = tree({ 'index.html': 'a', 'app.js': 'b' })
    const edits = { 'index.html': 'Grüße', 'app.js': null, 'style.css': 'b' }
    const body = commitBody('c1', 'Change the page', editKinds(files, edits), edits)
    expect(body).toEqual({ base: 'c1', message: 'Change the page', files: { 'index.html': encodeText('Grüße'), 'app.js': null, 'style.css': encodeText('b') } })
  })

  it('refuses a path outside the source, a metadata file and a path that exists', () => {
    const taken = (path: string) => path === 'index.html'
    expect(pathProblem('', taken)).toBe('Enter a file path.')
    expect(pathProblem('../secret', taken)).toContain('inside the source')
    expect(pathProblem('src/', taken)).toContain('inside the source')
    expect(pathProblem('ro-crate-metadata.json', taken)).toContain('belongs to the Dataset')
    expect(pathProblem('index.html', taken)).toBe('index.html exists already. Open it in the file list.')
    expect(pathProblem('src/Upload.vue', taken)).toBeNull()
  })

  it('says the size of a commit over the node limit and its largest file in binary units', () => {
    expect(sizeProblem({ base: 'c1', message: 'm', files: { 'a.txt': encodeText('a') } })).toBeNull()
    const big = 'x'.repeat(900 * 1024)
    const one = sizeProblem({ base: 'c1', message: 'm', files: { 'data.json': encodeText(big) } })
    expect(one).toContain(`The node takes at most 1${NB}MiB in one commit.`)
    expect(one).toContain(`data.json is 900${NB}KiB.`)
    expect(one).toContain('A file this large cannot be committed here.')
    const two = sizeProblem({ base: 'c1', message: 'm', files: { 'a.json': encodeText('x'.repeat(500 * 1024)), 'b.json': encodeText('x'.repeat(400 * 1024)) } })
    expect(two).toContain('Commit fewer files at a time.')
    expect(two).toContain(`a.json is 500${NB}KiB.`)
    expect(COMMIT_LIMIT).toBe(1048576)
  })

  it('says whether main moved and which edited files changed there, keeping the text typed', () => {
    const before = { commit: 'aaaaaaa1', files: tree({ 'index.html': 'a', 'app.js': 'b' }) }
    expect(readAgainNote(null, before, {})).toBeNull()
    expect(readAgainNote(before, before, {})).toBe('Main has not moved.')
    const after = { commit: 'bbbbbbb2', files: tree({ 'index.html': 'other', 'app.js': 'b' }) }
    expect(readAgainNote(before, after, { 'app.js': 'mine' })).toBe('Main moved to bbbbbbb. Your edits are on top of it.')
    expect(readAgainNote(before, after, { 'index.html': 'mine' })).toBe('Main moved to bbbbbbb. index.html also changed there. Your text stays; compare it before you commit.')
  })
})

describe('the folder a version serves', () => {
  it('is applet/ where it holds an index.html, else the top', () => {
    expect(servedFolder(['ro-crate-metadata.json', 'applet/index.html', 'applet/app.js'])).toBe('applet')
    expect(servedFolder(['index.html', 'src/App.vue'])).toBe('')
    expect(servedFolder(['ro-crate-metadata.json', 'applet/app.js'])).toBe('')
  })

  it('holds the Dataset metadata files only at its own top', () => {
    expect(servesMetadata(['index.html', 'ro-crate-metadata.json'])).toBe(true)
    expect(servesMetadata(['aruna-metadata.json'])).toBe(true)
    expect(servesMetadata(['index.html', 'docs/ro-crate-metadata.json.txt'])).toBe(false)
  })
})
