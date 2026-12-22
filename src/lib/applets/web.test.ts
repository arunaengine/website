import { describe, expect, it } from 'vitest'
import { draftView } from './draft'
import { savedFiles } from './page'
import { encodeText } from './source'
import { newSpec, type AppletSpec } from './spec'
import { appFiles, changed, changeLines, NEW_DATASET, partDone, partHead, proposedNames, type BuilderState, type ChangeContext, type PartNames } from './steps'
import { contentText, editedFiles, folderFiles, starterFiles, webPreview, type FolderFile, type WebFiles } from './web'

const NAMES: PartNames = { group: 'Reef', workflow: () => null, dataset: () => null, host: () => null }
const CONTEXT: ChangeContext = { table: null, buckets: [], starters: [], datasets: [], newDataset: true, hosts: [], slugTyped: false }
const app = (files: WebFiles | null = null, spec: Partial<AppletSpec> = {}): BuilderState => ({ spec: { ...newSpec(), kind: 'app', ...spec }, name: 'Reef counts', slug: 'reef-counts', dataset: NEW_DATASET, node: null, files })
const file = (path: string, text = 'x', size = text.length): FolderFile => ({ path, size, read: async () => new TextEncoder().encode(text).buffer as ArrayBuffer })
const LIMIT = 1024 * 1024

describe('web app files', () => {
  it('starts as an app with its name, whose page keeps every script in a file', () => {
    const page = contentText(starterFiles('Reef <counts>')['index.html']!)!

    expect(page).toContain('<title>Reef &#60;counts&#62;</title>')
    expect(page).toContain('<script src="app.js" defer></script>')
    expect(page).not.toMatch(/<script>|\son\w+=|https?:/)
    expect(Object.keys(savedFiles(app(), 'Reef counts', null)).sort()).toEqual(['app.js', 'applet.json', 'index.html', 'style.css'])
  })

  it('takes a chosen folder without its own name, hidden files and packages', async () => {
    const files = await folderFiles([file('site/index.html', '<h1>Größe</h1>'), file('site/assets/app.js'), file('site/.DS_Store'), file('site/node_modules/a/index.js')], LIMIT) as WebFiles

    expect(Object.keys(files).sort()).toEqual(['assets/app.js', 'index.html'])
    expect(contentText(files['index.html']!)).toBe('<h1>Größe</h1>')
  })

  it('refuses a folder that cannot be served, before it reads a large one', async () => {
    const large = { ...file('site/video.mp4', 'x', 5 * LIMIT), read: () => Promise.reject(new Error('read')) }

    expect(await folderFiles([file('site/readme.md')], LIMIT)).toBe('Choose a folder with an index.html at its top.')
    expect(await folderFiles([file('site/index.html'), file('site/package.json')], LIMIT)).toContain('needs a build')
    expect(await folderFiles([file('site/index.html'), file('site/ro-crate-metadata.json')], LIMIT)).toContain('belongs to the Dataset')
    expect(await folderFiles([file('site/index.html'), large], LIMIT)).toContain('more than one save takes')
  })

  it('writes and removes files, and never leaves the app without its first page', () => {
    const files = starterFiles('Reef')

    expect(Object.keys(editedFiles(files, { set: [{ path: 'pages/map.html', content: '<h1>Map</h1>' }], remove: ['app.js'] })).sort()).toEqual(['index.html', 'pages/map.html', 'style.css'])
    expect(editedFiles(files, { remove: ['index.html'] })).toBe('The app needs an index.html at its top.')
    expect(editedFiles(files, { remove: ['map.js'] })).toBe('map.js is no file of this app.')
    expect(editedFiles(files, { set: [{ path: '../out.js', content: '' }] })).toContain('Use a file path inside the source')
  })

  it('previews the page with its own styles and images, and nothing of another site', () => {
    const page = '<link rel="stylesheet" href="./look.css"><link rel="stylesheet" href="https://cdn.example.org/a.css"><h1>Map</h1><img src="img/reef.png">'
    const shown = webPreview({ 'index.html': encodeText(page), 'look.css': encodeText('h1{color:red}'), 'img/reef.png': 'AAAA' })!

    expect(shown).toContain('<style>h1{color:red}</style>')
    expect(shown).toContain('src="data:image/png;base64,AAAA"')
    expect(shown).not.toContain('cdn.example.org')
    expect(webPreview({ 'index.html': encodeText('<head><title>Map</title></head><body><div id="app"></div></body>') })).toBeNull()
  })
})

describe('a web app in the builder', () => {
  it('needs no data, names its part Files and takes the title of its page as name', () => {
    expect(partHead(1, 'app')).toBe('Files')
    expect(partHead(1, 'chart')).toBe('Data')
    expect(partHead(1, null)).toBe('Files')
    expect(partDone(app(), 1, null)).toBe(true)
    expect(partDone(app({ 'style.css': '' }), 1, null)).toBe(false)
    expect(proposedNames(app().spec, { 'index.html': encodeText('<title>Reef map</title>') })).toEqual(['Reef map'])
  })

  it('shows every file a change touches, also when only its content changes', () => {
    const before = app()
    const after = changed(before, 'files', { set: [{ path: 'app.js', content: 'show()' }, { path: 'map.js', content: 'map()' }], remove: ['style.css'] }, CONTEXT) as BuilderState

    const lines = changeLines(before, after, NAMES)
    expect(lines.map((line) => line.replace(/, [\d.]+.*$/, ''))).toEqual(['app.js: changed', 'map.js: new', 'style.css: removed'])
    expect(changeLines(before, { ...before, name: 'Reef map' }, NAMES)).toEqual(['Name: Reef map, was Reef counts'])
  })

  it('tells the assistant its files and whether it is still the starter app', () => {
    const facts = { table: null, reading: 'none' as const, problem: null, names: NAMES, host: null, undoable: 0, problems: [] }

    expect(draftView(app(), facts)).toMatchObject({ kind: 'app', app_starter: true, app_files: [{ path: 'index.html' }, { path: 'style.css' }, { path: 'app.js' }] })
    expect(draftView(app({ 'index.html': encodeText('<h1>Map</h1>') }), facts)).toMatchObject({ app_starter: false, app_files: [{ path: 'index.html', bytes: 12 }] })
  })

  it('goes back to the starter app, and keeps its files while another kind is tried', () => {
    const own = app({ 'index.html': encodeText('<h1>Map</h1>') })
    const form = changed(own, 'data', { kind: 'form' }, CONTEXT) as BuilderState

    expect((changed(own, 'files', { folder: null }, CONTEXT) as BuilderState).files).toBeNull()
    expect(appFiles(changed(form, 'data', { kind: 'app' }, CONTEXT) as BuilderState)).toEqual(own.files)
    expect(changed(form, 'files', { set: [{ path: 'a.js', content: '' }] }, CONTEXT)).toContain('Only a web app')
    expect(changed(own, 'look', { columns: ['a'] }, CONTEXT)).toContain('its own files')
  })
})
