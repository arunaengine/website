import { describe, expect, it } from 'vitest'
import { KINDS } from './kinds'
import { addLabel, READY_ENTRIES } from './ready'

describe('ready-made entries', () => {
  it('reads a list of known kinds, empty while presets.ts does not exist', () => {
    expect(Array.isArray(READY_ENTRIES)).toBe(true)
    for (const entry of READY_ENTRIES) expect(KINDS[entry.kind], entry.name).toBeDefined()
  })

  it('names each Add button with the right article', () => {
    expect(addLabel('Applet')).toBe('Add an Applet')
    expect(addLabel('Note')).toBe('Add a Note')
    expect(addLabel('File view')).toBe('Add a File view')
  })
})
