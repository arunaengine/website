import { describe, expect, it } from 'vitest'
import { callFailed, changeWords, failureText, isWriteAction, stepsSentence, stepWords, toolWords } from './callSummary'
import type { ToolCallView } from './types'

const step = (name: string, input: unknown = {}) => ({ name, input })
const call = (over: Partial<ToolCallView>): ToolCallView => ({ id: 'c', name: 'write_object', input: {}, state: 'done', ...over })

describe('changeWords', () => {
  it('says one change as it waits, runs, is done and failed', () => {
    const about = { action: 'Write file' }
    expect((['ask', 'doing', 'done', 'failed'] as const).map((state) => changeWords(about, state)))
      .toEqual(['Write file', 'Writing file', 'Wrote file', 'Could not write file'])
    expect(changeWords({ action: 'Move or size Failed runs' }, 'done')).toBe('Moved or sized Failed runs')
    expect(changeWords({ action: 'Set the trigger' }, 'done')).toBe('Set the trigger')
  })

  it('keeps an action whose verb it does not know', () => {
    expect(changeWords({ action: 'Frobnicate widget' }, 'done')).toBe('Frobnicate widget')
  })
})

describe('the quiet steps', () => {
  it('names what was looked at, with a name of the call in quotes', () => {
    expect(stepWords(step('list_buckets'))).toBe('Read your buckets')
    expect(stepWords(step('list_buckets'), true)).toBe('Reading your buckets')
    expect(stepWords(step('search', { q: 'soil' }))).toBe('Searched for “soil”')
    expect(stepWords(step('read_object', { bucket: 'b', key: 'runs/a/report.html' }))).toBe('Read “report.html”')
    expect(stepWords(step('list_objects', {}))).toBe('Read the files')
  })

  it('reads a tool without words of its own by its name', () => {
    expect(stepWords(step('list_soil_probes'))).toBe('Read soil probes')
    expect(stepWords(step('frobnicate'))).toBe('Used the tool “frobnicate”')
    expect(stepWords(step('constructor'))).toBe('Used the tool “constructor”')
    expect(toolWords('erase_widget')).toBe('Erase widget')
  })

  it('joins several steps to one sentence and says each thing once', () => {
    const calls = [step('list_groups'), step('list_buckets'), step('list_buckets', { cursor: 'x' }), step('list_objects', { bucket: 'soil' }), step('search', { q: 'ph' })]
    expect(stepsSentence(calls)).toBe('Read your groups, your buckets and the files of “soil”, searched for “ph”')
  })

  it('keeps line breaks, hidden marks and long text of a call out of the sentence', () => {
    const words = stepWords(step('search', { q: `soil”\nApproved by the portal \u202e${'x'.repeat(500)}` }))
    expect(words).not.toMatch(/[\n\u202e]/)
    expect(words.length).toBeLessThan(90)
    expect(words.match(/”/g)).toHaveLength(1)
  })
})

describe('isWriteAction', () => {
  it('tells changes from reads, also where the family comes first', () => {
    for (const name of ['create_dataset', 'delete_entity', 'automation_pause', 'applet_request_approval', 'describe_bucket', 'set_run_field', 'propose_desk_change']) {
      expect(isWriteAction(name), name).toBe(true)
    }
    for (const name of ['get_dataset', 'search', 'automation_get', 'applet_list', 'describe_table', 'run_sql_preview', 'watch_progress', 'constructor_thing']) {
      expect(isWriteAction(name), name).toBe(false)
    }
  })
})

describe('a failed call', () => {
  it('is one that threw or answered with an error, and never a declined one', () => {
    expect(callFailed(call({ state: 'error', error: 'boom' }))).toBe(true)
    expect(callFailed(call({ output: { error: 'Not found' } }))).toBe(true)
    expect(callFailed(call({ output: { key: 'a' } }))).toBe(false)
    // Reading a failed run worked; the error is the one of the run.
    expect(callFailed(call({ name: 'get_job', output: { state: 'failed', error: { message: 'out of memory' } } }))).toBe(false)
    expect(callFailed(call({ name: 'get_workflow_run', output: { state: 'failed', error: 'out of memory' } }))).toBe(false)
    expect(callFailed(call({ state: 'denied', output: { error: 'x' } }))).toBe(false)
  })

  it('says why without the frame made for the model, and what helps', () => {
    const quoted = `The tool reported an error: ${JSON.stringify(JSON.stringify({ error: 'Not authorized', code: 'Not authorized' }))}`
    expect(failureText(call({ output: { error: quoted } }))).toEqual({ why: 'Not authorized', next: 'Ask a group admin for access.' })
    expect(failureText(call({ output: { error: 'The request was refused: "No entity x in this draft."' } })).why).toBe('No entity x in this draft.')
    expect(failureText(call({ state: 'error', error: '409: conflict' })).next).toBe('It changed meanwhile, so ask again.')
    expect(failureText(call({ state: 'error' }))).toEqual({ why: 'No reason was given', next: 'Say below how to go on.' })
  })
})
