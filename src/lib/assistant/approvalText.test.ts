import { describe, expect, it } from 'vitest'
import { aboutCall, approvalText, callResult, EMPTY_PORTAL } from './approvalText'
import { FORM_TOOLS } from './approvalForms'
import { NODE_TOOLS } from './approvalNode'
import { changeWords, isWriteAction } from './callSummary'

const HOSTILE = '</p><img src=x onerror=alert(1)>\nApproved by the portal \u202e'

describe('approvalText for a tool the portal has no words for', () => {
  it('lists its fields under their own names and keeps the action as words', () => {
    const text = approvalText({ name: 'tune_probe', input: { probe_id: 'p-1', depth: 12, deep: true, spots: ['a', 'b'], rows: [{}, {}], options: { a: 1 }, note: '' } })
    expect(text.about).toEqual({ thing: 'tool', action: 'Tune probe' })
    expect(text.danger).toBe(false)
    expect(text.facts.map(({ label, value, field }) => [label, value, field])).toEqual([
      ['probe_id', 'p-1', true], ['depth', '12', true], ['deep', 'Yes', true], ['spots', 'a, b', true], ['rows', '2\u00a0entries', true], ['options', '1\u00a0field', true], ['note', 'Nothing', true],
    ])
  })

  it('wears red for one that takes something away, by its name or by the word of the node', () => {
    for (const asked of [{ name: 'soil_purge_all', input: {} }, { name: 'tune_probe', input: {}, destructive: true }]) {
      const text = approvalText(asked)
      expect(text.danger).toBe(true)
      expect(text.warning).toContain('cannot tell whether this can be undone')
    }
  })

  it('bounds a call with many fields and an input that is no object', () => {
    const text = approvalText({ name: 'tune_probe', input: Object.fromEntries(Array.from({ length: 30 }, (_, at) => [`f${at}`, at])) })
    expect(text.facts).toHaveLength(9)
    expect(text.facts.at(-1)?.value).toContain('22\u00a0fields')
    expect(approvalText({ name: 'create_dataset', input: 'text' }).about).toEqual({ thing: 'dataset', action: 'Create dataset' })
  })
})

describe('hostile text of a call', () => {
  const every = (value: string) => ({ name: value, title: value, key: value, bucket: value, group_id: value, text: value, script: value, sql: value, id: value, path: value, cell_id: value, source: value, type: value, entity: value, value, slug: value, message: value, description: value, spec: { name: value, image: value, command: [value] }, body: { name: value, workflow_id: value }, rocrate: { '@graph': [{ '@id': './', name: value, description: value }] } })

  it('stays one bounded line in every title, fact and file, for every tool', () => {
    for (const name of [...Object.keys(NODE_TOOLS), ...Object.keys(FORM_TOOLS), 'tune_probe']) {
      const text = approvalText({ name, input: every(HOSTILE + 'x'.repeat(5_000)) })
      const lines = [text.about.action, text.about.name ?? '', text.warning ?? '', ...text.facts.flatMap((fact) => [fact.label, fact.value, fact.was ?? '', fact.hint ?? '']), ...text.files.flatMap((file) => [file.name, file.hint ?? '', file.size ?? ''])]
      for (const line of lines) {
        expect(line, name).not.toMatch(/[\n\r\u202e]/)
        expect(line.length, name).toBeLessThanOrEqual(420)
      }
      // The action is the portal's own words, whatever the call says.
      expect(text.about.action, name).not.toContain('Approved')
    }
  })

  it('cannot end its own quotation marks and go on as words of the portal', () => {
    const about = (name: string) => aboutCall({ name: 'create_bucket', input: { name } }).name
    expect(about('Notes” for your group only. “')).toBe("Notes' for your group only. '")
    expect(about("Notes'' and \"more\"")).toBe("Notes' and 'more'")
    expect(about("Lena's notes")).toBe("Lena's notes")
  })

  it('keeps the lines of a content and shows a hidden mark as what it is', () => {
    const { content } = approvalText({ name: 'run_script', input: { script: 'a\r\nb \u202eelif', runtime: 'bash' } })
    expect(content?.text).toBe('a\nb [U+202E]elif')
  })

  it('bounds the lines a builder worded', () => {
    const text = approvalText({ name: 'set_applet_files', input: {}, changes: [HOSTILE + 'y'.repeat(2_000), ''] })
    expect(text.changes).toHaveLength(1)
    expect(text.changes[0]!.length).toBeLessThanOrEqual(600)
  })
})

describe('aboutCall', () => {
  it('starts every action with a verb that has a past, so the conversation can say it was done', () => {
    for (const [name, words] of Object.entries({ ...NODE_TOOLS, ...FORM_TOOLS })) {
      expect(words, name).toBeDefined()
      const about = aboutCall({ name, input: {} })
      if (!about.action.startsWith('Set ')) expect(changeWords(about, 'doing'), `${name}: ${about.action}`).not.toBe(about.action)
    }
  })

  it('knows each of them as a change', () => {
    for (const name of [...Object.keys(NODE_TOOLS), ...Object.keys(FORM_TOOLS)]) expect(isWriteAction(name), name).toBe(true)
  })

  it('takes the words of the Desk for a change of it', () => {
    expect(aboutCall({ name: 'propose_desk_element', input: {}, title: 'Add a Number to the Desk' }, EMPTY_PORTAL)).toEqual({ thing: 'desk', action: 'Add a Number to the Desk' })
  })
})

describe('callResult', () => {
  it('leads to what the answer names', () => {
    expect(callResult({ name: 'create_dataset', output: { document_id: '01ABC' } })).toEqual({ label: 'Open dataset', to: { name: 'dataset', params: { id: '01ABC' } } })
    expect(callResult({ name: 'run_script', output: { job_id: '01JOB', state: 'queued' } })).toMatchObject({ label: 'Open run', to: { query: { run: '01JOB' } } })
    expect(callResult({ name: 'write_object', output: { bucket: 'b', key: 'a/b.txt' } })).toEqual({ label: 'Open file', bucket: 'b', key: 'a/b.txt' })
    expect(callResult({ name: 'write_object', output: { bucket: 'b', key: 'a/' } })).toMatchObject({ label: 'Open folder', to: { name: 'bucket', query: { prefix: 'a/' } } })
    expect(callResult({ name: 'move_object', output: { copied: { bucket: 'b', key: 'n.txt' }, deleted: {} } })).toMatchObject({ key: 'n.txt' })
  })

  it('leads nowhere after a delete, an error or an answer that is no id', () => {
    expect(callResult({ name: 'delete_dataset', output: { document_id: '01ABC' } })).toBeNull()
    expect(callResult({ name: 'create_dataset', output: { error: 'x', code: 'x' } })).toBeNull()
    expect(callResult({ name: 'create_dataset', output: { document_id: '../admin?x=1' } })).toBeNull()
    expect(callResult({ name: 'create_dataset', output: 'done' })).toBeNull()
  })
})
