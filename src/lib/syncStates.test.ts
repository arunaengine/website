import { describe, expect, it } from 'vitest'
import { readAction, readEntry, type DeviceTransfer, type FolderEntry, type SyncedFolder, type SyncDocument } from './deviceApi'
import {
  ENTRY_META,
  decisionLine,
  decisionText,
  entryBadge,
  entryMeta,
  folderConfirmed,
  itemChip,
  modeLabel,
  modePhrase,
  orderEntries,
  transferLabel,
  transferPercent,
} from './syncStates'

function folder(overrides: Partial<SyncedFolder> = {}): SyncedFolder {
  return {
    folder_id: 'f1',
    root: '/home/me/data',
    local_bucket: 'dev-data',
    group_id: 'g1',
    remote: { node_id: 'node-123456', bucket: 'lab', prefix: 'raw/' },
    mode: 'two_way',
    propagate_deletes: true,
    state: 'active',
    counters: {
      in_sync: 1,
      uploading: 0,
      conflicts: 0,
      pending_replacements: 0,
      remote_deleted: 0,
      errors: 0,
    },
    last_reconcile_ms: 1,
    created_at_ms: null,
    message: null,
    last_error: null,
    last_error_at_ms: null,
    ...overrides,
  }
}

function failedTransfer(message: string | null): DeviceTransfer {
  return {
    id: 't1',
    direction: 'upload',
    folder_id: 'f1',
    path: 'raw/file.txt',
    bucket: 'lab',
    key: 'raw/file.txt',
    state: 'failed',
    bytes_total: 10,
    bytes_done: 2,
    attempts: 1,
    next_attempt_ms: null,
    message,
  }
}

describe('folder item chips', () => {
  it('uses paused before errors, decisions, and activity', () => {
    const value = folder({
      state: 'paused',
      last_error: 'bucket failed',
      counters: { ...folder().counters, conflicts: 2, uploading: 3 },
    })

    expect(itemChip({ kind: 'folder', folder: value, transfers: [failedTransfer('transfer failed')] })).toEqual({
      label: 'Paused',
      variant: 'secondary',
    })
  })

  it('says why a paused folder could not be resumed', () => {
    const chip = itemChip({ kind: 'folder', folder: folder({ state: 'paused' }), actionError: 'the node is busy' })
    expect(chip).toMatchObject({ label: 'Paused', detail: 'the node is busy' })
  })

  it('shows cleanup before stale folder activity', () => {
    const value = folder({
      state: 'deleting',
      last_error: 'old failure',
      counters: { ...folder().counters, conflicts: 2, uploading: 3 },
    })

    expect(itemChip({ kind: 'folder', folder: value })).toEqual({ label: 'Deleting', variant: 'sky' })
  })

  it('shows a folder still being linked, with a realm problem as a warning', () => {
    expect(itemChip({ kind: 'folder', folder: folder({ state: 'binding' }) })).toEqual({ label: 'Linking', variant: 'sky' })
    expect(itemChip({ kind: 'folder', folder: folder({ state: 'binding', last_error: 'realm node unreachable' }) })).toEqual({
      label: 'Linking',
      variant: 'warn',
      detail: 'realm node unreachable',
    })
  })

  it('uses errors before decisions and activity', () => {
    const value = folder({ counters: { ...folder().counters, conflicts: 2, uploading: 3 } })

    expect(itemChip({ kind: 'folder', folder: value, actionError: 'sync refused' })).toEqual({
      label: 'Error',
      variant: 'destructive',
      detail: 'sync refused',
    })
  })

  it('selects folder, action, then transfer detail', () => {
    const transfer = failedTransfer('transfer failed')

    expect(
      itemChip({ kind: 'folder', folder: folder({ last_error: 'folder failed' }), actionError: 'action failed', transfers: [transfer] }).detail,
    ).toBe('folder failed')
    expect(itemChip({ kind: 'folder', folder: folder(), actionError: 'action failed', transfers: [transfer] }).detail).toBe(
      'action failed',
    )
    expect(itemChip({ kind: 'folder', folder: folder(), transfers: [transfer] }).detail).toBe('transfer failed')
  })

  it('counts decisions before uploads', () => {
    const value = folder({
      counters: { ...folder().counters, uploading: 4, conflicts: 1, pending_replacements: 2, remote_deleted: 3 },
    })

    expect(itemChip({ kind: 'folder', folder: value })).toEqual({ label: '6 files need you', variant: 'warn' })
  })

  it('words what is moving by its direction', () => {
    const base = failedTransfer(null)
    const down = { ...base, state: 'transferring' as const, direction: 'download' as const, folder_id: 'f1' }
    const up = { ...down, direction: 'upload' as const }

    expect(itemChip({ kind: 'folder', folder: folder(), transfers: [down, down] }).label).toBe('Receiving 2 files')
    expect(itemChip({ kind: 'folder', folder: folder(), transfers: [up] }).label).toBe('Sending 1 file')
    expect(itemChip({ kind: 'folder', folder: folder(), transfers: [up, down] }).label).toBe('Sending 2 files')
    expect(
      itemChip({ kind: 'folder', folder: folder({ counters: { ...folder().counters, uploading: 3 } }) }).label,
    ).toBe('Sending 3 files')
  })

  it('counts from read transfers rather than an older folder counter', () => {
    const queued = { ...failedTransfer(null), state: 'queued' as const, folder_id: 'f1' }
    const stale = folder({ counters: { ...folder().counters, uploading: 210 } })

    expect(itemChip({ kind: 'folder', folder: stale, transfers: [queued, queued] }).label).toBe('Sending 2 files')
    expect(itemChip({ kind: 'folder', folder: stale, transfers: [] }).label).toBe('In sync')
    expect(itemChip({ kind: 'folder', folder: stale }).label).toBe('Sending 210 files')
  })

  it('counts uploads waiting to retry as not yet sent', () => {
    const retrying = { ...failedTransfer(null), state: 'retrying' as const, folder_id: 'f1' }
    const queued = { ...retrying, state: 'queued' as const }

    expect(itemChip({ kind: 'folder', folder: folder(), transfers: [retrying] }).label).toBe('Retrying 1 file')
    expect(itemChip({ kind: 'folder', folder: folder(), transfers: [retrying, queued] }).label).toBe('Sending 2 files')
  })

  it('says when an otherwise quiet folder has never been checked', () => {
    expect(itemChip({ kind: 'folder', folder: folder({ last_reconcile_ms: null }) })).toEqual({
      label: 'In sync',
      variant: 'success',
      detail: 'Never checked',
    })
  })
})

describe('document item chips', () => {
  it('keeps the document failure reason', () => {
    const document: SyncDocument = {
      documentId: 'd1',
      path: 'lab/run.json',
      groupId: 'g1',
      state: 'failed',
      pendingEdits: 1,
      localOnly: false,
      validationFindings: 0,
      lastError: 'The realm refused the push.',
      lastSyncedMs: null,
    }

    expect(itemChip({ kind: 'document', document })).toEqual({
      label: 'Error',
      variant: 'destructive',
      detail: 'The realm refused the push. Sync now tries it again unless the realm refused it.',
    })
    expect(itemChip({ kind: 'document', document: { ...document, lastError: null } }).detail).toBe('Sync now tries it again unless the realm refused it.')
  })
})

function entry(path: string, state: string): FolderEntry {
  return readEntry({ path, state })
}

describe('entry wording', () => {
  it('names every state a folder entry can be in', () => {
    for (const [state, meta] of Object.entries(ENTRY_META)) {
      expect(meta.label.length, state).toBeGreaterThan(0)
      expect(meta.hint.length, state).toBeGreaterThan(0)
    }
  })

  it('calls files that wait to be sent waiting, not sending', () => {
    expect(entryMeta('local_new').label).toBe('Waiting')
    expect(entryMeta('local_changed').label).toBe('Waiting')
    expect(transferLabel({ ...failedTransfer(null), state: 'running', direction: 'upload' })).toBe('Sending')
  })

  it('says that a change stays here in a folder that sends nothing', () => {
    const copy = folder({ mode: 'download_only', propagate_deletes: false })
    for (const state of ['local_new', 'local_changed'] as const) {
      expect(entryMeta(state, copy)).toMatchObject({ label: 'Only here', tone: 'settled' })
      expect(entryMeta(state, folder()).label).toBe('Waiting')
    }
    expect(entryBadge('local_changed', copy)).toBe('success')
  })

  it('names a delete marker only where deletions are passed on', () => {
    expect(entryMeta('local_deleted', folder()).hint).toBe('Aruna keeps a delete marker.')
    expect(entryMeta('local_deleted', folder({ propagate_deletes: false })).hint).toBe('Aruna still has this file.')
  })

  it('never describes an automatic overwrite of local bytes', () => {
    expect(entryMeta('conflict').hint).toContain('Nothing was replaced')
    expect(entryMeta('pending_replace').tone).toBe('decide')
    expect(entryMeta('remote_deleted').hint).toContain('still here')
    expect(entryMeta('remote_changed').hint).toContain('unchanged since the last sync')
  })

  it('marks the states that wait for a decision apart from the quiet ones', () => {
    expect(entryBadge('conflict')).toBe('warn')
    expect(entryBadge('pending_replace')).toBe('warn')
    expect(entryBadge('error')).toBe('destructive')
    expect(entryBadge('in_sync')).toBe('success')
  })
})

describe('entry ordering', () => {
  it('puts decisions first and settled files last', () => {
    const ordered = orderEntries([
      entry('c.txt', 'in_sync'),
      entry('b.txt', 'local_new'),
      entry('a.txt', 'error'),
      entry('d.txt', 'conflict'),
      entry('e.txt', 'remote_deleted'),
    ])

    expect(ordered.map((row) => row.path)).toEqual(['d.txt', 'e.txt', 'a.txt', 'b.txt', 'c.txt'])
  })

  it('puts the file in flight first among the moving ones', () => {
    const rows = [entry('a.txt', 'local_new'), entry('z.txt', 'local_new'), entry('d.txt', 'conflict')]

    expect(orderEntries(rows, new Set(['z.txt'])).map((row) => row.path)).toEqual(['d.txt', 'z.txt', 'a.txt'])
  })

  it('sorts by path inside one group and leaves the input alone', () => {
    const input = [entry('z.txt', 'in_sync'), entry('a.txt', 'in_sync')]
    const ordered = orderEntries(input)

    expect(ordered.map((row) => row.path)).toEqual(['a.txt', 'z.txt'])
    expect(input.map((row) => row.path)).toEqual(['z.txt', 'a.txt'])
  })
})

describe('folder-wide confirmation', () => {
  it('takes the folder name and nothing else', () => {
    expect(folderConfirmed('/home/me/data-2026', 'data-2026')).toBe(true)
    expect(folderConfirmed('/home/me/data-2026', ' data-2026 ')).toBe(true)
    expect(folderConfirmed('/home/me/data-2026', 'data')).toBe(false)
    expect(folderConfirmed('/home/me/data-2026', '/home/me/data-2026')).toBe(false)
    expect(folderConfirmed('/home/me/data-2026', '')).toBe(false)
  })

  it('stays closed when the folder has no name to type', () => {
    expect(folderConfirmed('', '')).toBe(false)
    expect(folderConfirmed('/', '')).toBe(false)
  })
})

describe('decision text', () => {
  const record = (action: string, path: string | null, scope = 'entry') => readAction({ action, path, scope })

  it('words each decision in plain terms', () => {
    expect(decisionText(record('keep_local', 'a.csv'))).toBe('Kept your version of a.csv')
    expect(decisionText(record('replace_local', 'a.csv'))).toBe('Used the Aruna version of a.csv')
    expect(decisionText(record('remove_local', 'a.csv'))).toBe('Moved your copy of a.csv to the Trash')
    expect(decisionText(record('resolve', 'a.csv'))).toBe('Marked a.csv as handled')
  })

  it('never tells a refused or failed choice as a success', () => {
    const stale = readAction({ action: 'replace_local', path: 'a.csv', outcome: 'stale' })
    const failed = readAction({ action: 'replace_local', path: 'a.csv', outcome: 'failed', message: 'disk full' })
    const bulk = readAction({ action: 'replace_local', scope: 'all_pending', outcome: 'failed', message: 'locked' })

    expect(decisionLine(stale)).toEqual({
      text: 'Did not use the Aruna version of a.csv: the file changed again first',
      outcome: 'stale',
    })
    expect(decisionLine(failed)).toEqual({
      text: 'Could not use the Aruna version of a.csv: disk full',
      outcome: 'failed',
    })
    expect(decisionText(bulk)).toBe('Could not use the Aruna version of all waiting files: locked')
    expect(decisionText(readAction({ action: 'remove_local', path: 'a', outcome: 'failed' }))).toBe(
      'Could not move your copy of a to the Trash',
    )
  })

  it('takes a node that records no outcome at its word and skips an outcome it does not know', () => {
    expect(decisionLine(readAction({ action: 'keep_local', path: 'a.csv' }))?.outcome).toBe('applied')
    expect(decisionText(readAction({ action: 'keep_local', path: 'a.csv', outcome: 'maybe' }))).toBeNull()
  })

  it('covers a whole folder and skips an action it cannot word', () => {
    expect(decisionText(record('replace_local', null, 'all_pending'))).toBe(
      'Used the Aruna version of all waiting files',
    )
    expect(decisionText(record('something_new', 'a.csv'))).toBeNull()
  })
})

describe('transfer wording and progress', () => {
  const base = failedTransfer(null)
  const moving = { ...base, state: 'transferring' as const, bytes_total: 200, bytes_done: 50 }

  it('names a transfer by its direction', () => {
    expect(transferLabel({ ...moving, direction: 'upload' })).toBe('Sending')
    expect(transferLabel({ ...moving, direction: 'download' })).toBe('Receiving')
    expect(transferLabel({ ...base, state: 'queued' })).toBe('Waiting')
    expect(transferLabel({ ...base, state: 'done' })).toBe('Done')
  })

  it('counts bytes only for a node that reports them for real', () => {
    expect(transferPercent(moving)).toBe(25)
    expect(transferPercent({ ...moving, state: 'running' })).toBe(25)
    expect(transferPercent({ ...moving, state: 'retrying' })).toBeNull()
    expect(transferPercent({ ...moving, bytes_done: null })).toBeNull()
    expect(transferPercent({ ...moving, bytes_total: null })).toBeNull()
    expect(transferPercent({ ...moving, bytes_done: 900 })).toBe(100)
  })
})

describe('folder mode wording', () => {
  it('words the three ways a folder can work', () => {
    expect(modeLabel('two_way')).toBe('Both ways')
    expect(modeLabel('upload_only')).toBe('Send to Aruna')
    expect(modeLabel('download_only')).toBe('Keep a copy')
    expect(modePhrase('two_way')).toBe('both ways')
    expect(modePhrase('download_only')).toBe('keeping a copy on this computer')
  })
})
