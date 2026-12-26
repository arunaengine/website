import { describe, expect, it } from 'vitest'
import { describeNotification } from './notifications'
import type { ApiNotification } from '@/lib/api'

describe('restart lock notifications', () => {
  it('opens the Encryption tab of the bucket on the node that restarted', () => {
    const notification: ApiNotification = {
      id: 'notification-2', category: 'bucket.encryption', kind: 'bucket_locked_by_restart',
      class: 'direct', created_at_ms: 1, read: false, bucket: 'reef', node_id: 'node-b', group_id: 'group-1',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.title).toBe('A node restart locked reef')
    expect(display.link).toEqual({
      name: 'bucket-storage',
      params: { bucketId: 'reef' },
      query: { tab: 'encryption', node: 'node-b', group: 'group-1' },
    })
  })
})

describe('recovery notifications', () => {
  it('says the key recovery is weakened and opens the Encryption tab on the hosting node', () => {
    const notification: ApiNotification = {
      id: 'notification-3', category: 'bucket.encryption', kind: 'bucket_recovery_degraded',
      class: 'direct', created_at_ms: 1, read: false, bucket: 'reef', node_id: 'node-b', group_id: 'group-1',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.title).toBe('The key recovery of reef is weakened')
    expect(display.detail).toContain('Grant the key to another holder')
    expect(display.link).toEqual({
      name: 'bucket-storage',
      params: { bucketId: 'reef' },
      query: { tab: 'encryption', node: 'node-b', group: 'group-1' },
    })
  })
})

describe('key pending notifications', () => {
  it('names the waiting member and opens the bucket on its node', () => {
    const notification: ApiNotification = {
      id: 'notification-4', category: 'bucket.encryption', kind: 'bucket_key_pending', class: 'direct',
      created_at_ms: 1, read: false, bucket: 'reef', node_id: 'node-b', group_id: 'group-1', member_user_id: 'ada',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.title).toBe('ada is waiting for encryption keys for reef')
    expect(display.link).toEqual({ name: 'bucket', params: { bucketId: 'reef' }, query: { node: 'node-b' } })
  })
})

describe('join request notifications', () => {
  it('names the group and opens its Members tab', () => {
    const notification: ApiNotification = {
      id: 'notification-1', category: 'group.membership', kind: 'group_join_requested',
      class: 'direct', created_at_ms: 1, read: false, group_id: 'group-1', request_id: 'request-1',
    }
    const display = describeNotification(notification, { groupName: () => 'Research lab' })
    expect(display.title).toBe('New member request for Research lab')
    expect(display.link).toEqual({ name: 'group', params: { id: 'group-1' }, query: { tab: 'members' } })
  })
})

describe('upload notifications', () => {
  it('opens the bucket on its node and in its group', () => {
    const notification: ApiNotification = {
      id: 'notification-8', category: 'data', kind: 'data_uploaded', class: 'transient', created_at_ms: 1, read: false,
      node_id: 'node-b', group_id: 'group-1', bucket: 'reef', key: 'raw/a.txt', size_bytes: 1,
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.link).toEqual({ name: 'bucket', params: { bucketId: 'reef' }, query: { prefix: 'raw', node: 'node-b', group: 'group-1' } })
  })
})

describe('share upload notifications', () => {
  it('names the file a visitor uploaded and opens it on its node', () => {
    const notification: ApiNotification = {
      id: 'notification-9', category: 'shares', kind: 'share_upload', class: 'direct', created_at_ms: 1, read: false,
      share_id: 'S1', node_id: 'node-b', group_id: 'group-1', bucket: 'reef', key: 'inbox/report (1).pdf', size_bytes: 2048,
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.title).toBe('A visitor uploaded a file through your link')
    expect(display.detail).toBe('reef/inbox/report (1).pdf, 2\u00a0KiB')
    expect(display.link).toEqual({ name: 'bucket', params: { bucketId: 'reef' }, query: { prefix: 'inbox', node: 'node-b', object: 'inbox/report (1).pdf' } })
  })
})

describe('sync notifications', () => {
  it('opens the transfers of the bucket on its node with the sync marked', () => {
    const notification: ApiNotification = {
      id: 'notification-5', category: 'data.sync', kind: 'sync_completed', class: 'direct', created_at_ms: 1,
      read: false, bucket: 'reef', node_id: 'node-b', relationship_id: 's-1', versions_synced: 2,
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.detail).toBe('2 versions synced')
    expect(display.link).toEqual({
      name: 'bucket-storage',
      params: { bucketId: 'reef' },
      query: { tab: 'transfers', node: 'node-b', sync: 's-1' },
    })
  })

  it('still opens the transfers when a failure names no sync', () => {
    const notification: ApiNotification = {
      id: 'notification-6', category: 'data.sync', kind: 'sync_failed', class: 'direct', created_at_ms: 1,
      read: false, bucket: 'reef', error: 'target unreachable',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.detail).toBe('target unreachable')
    expect(display.link).toEqual({ name: 'bucket-storage', params: { bucketId: 'reef' }, query: { tab: 'transfers' } })
  })
})

describe('bucket deleted notifications', () => {
  it('names the bucket and its node without a link to the deleted bucket', () => {
    const notification: ApiNotification = {
      id: 'notification-5', category: 'bucket.deleted', kind: 'bucket_deleted', class: 'direct',
      created_at_ms: 1, read: false, bucket: 'reef', node_id: 'node-b', group_id: 'group-1',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.title).toBe('Bucket reef was deleted')
    expect(display.detail).toBe('On node node-b')
    expect(display.link).toBeNull()
  })

  it('names the node by its display name when the realm knows it', () => {
    const notification: ApiNotification = {
      id: 'notification-5', category: 'bucket.deleted', kind: 'bucket_deleted', class: 'direct',
      created_at_ms: 1, read: false, bucket: 'reef', node_id: 'node-b', group_id: 'group-1',
    }
    const display = describeNotification(notification, { groupName: () => undefined, nodeName: (id) => (id === 'node-b' ? 'Marburg storage' : undefined) })
    expect(display.detail).toBe('On node Marburg storage')
  })
})

describe('secret use notifications', () => {
  it('names the secret and its group and opens the group', () => {
    const notification: ApiNotification = {
      id: 'notification-6', category: 'secret.use', kind: 'secret_use_widened', class: 'direct',
      created_at_ms: 1, read: false, secret: 'smtp-token', group_id: 'group-1', actor_user_id: 'ada',
    }
    const display = describeNotification(notification, { groupName: () => 'Research lab' })
    expect(display.title).toBe('Wider use of the secret smtp-token')
    expect(display.detail).toBe('Group Research lab')
    expect(display.link).toEqual({ name: 'group', params: { id: 'group-1' } })
  })

  it('names the node of a node secret and opens that node', () => {
    const notification: ApiNotification = {
      id: 'notification-7', category: 'secret.use', kind: 'secret_use_widened', class: 'direct',
      created_at_ms: 1, read: false, secret: 'backup-key', node_id: 'node-b', actor_user_id: 'ada',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.detail).toBe('Node node-b')
    expect(display.link).toEqual({ name: 'status', query: { node: 'node-b' } })
  })
})

describe('automation notices', () => {
  it('shows the message and opens the run it came from', () => {
    const notification: ApiNotification = {
      id: 'notification-8', category: 'automation.notice', kind: 'automation_notice', class: 'direct',
      created_at_ms: 1, read: false, group_id: 'group-1', node_id: 'node-3', automation_id: 'auto-1', firing_id: 'run-1',
      stage: 'notify', message: 'The nightly import is ready.', run_link: '/compute/automation-runs/run-1',
    }
    const display = describeNotification(notification, { groupName: () => 'Research lab' })
    expect(display.title).toBe('Workflow notice in Research lab')
    expect(display.detail).toBe('The nightly import is ready.')
    expect(display.link).toEqual({ name: 'workflow-start', params: { startId: 'run-1' }, query: { node: 'node-3' } })
  })

  it('falls back to the run id at the end of the run link', () => {
    const notification: ApiNotification = {
      id: 'notification-9', category: 'automation.notice', kind: 'automation_notice', class: 'direct',
      created_at_ms: 1, read: false, message: 'Done', run_link: '/compute/automation-runs/run-2',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.link).toEqual({ name: 'workflow-start', params: { startId: 'run-2' } })
  })
})

describe('unknown notification kinds', () => {
  it('degrade to a generic unlinked row', () => {
    const notification: ApiNotification = {
      id: 'notification-10', category: 'future', kind: 'future_thing_happened', class: 'direct',
      created_at_ms: 1, read: false, path: 'meta/group-1/x',
    }
    const display = describeNotification(notification, { groupName: () => undefined })
    expect(display.title).toBe('future thing happened')
    expect(display.detail).toBe('meta/group-1/x')
    expect(display.link).toBeNull()
  })
})

describe('notices of a deletion that met a change', () => {
  const notice = (kind: string, rest: Partial<ApiNotification> = {}): ApiNotification => ({
    id: 'notification-5', category: 'dataset', kind, class: 'direct', created_at_ms: 1, read: false,
    group_id: 'group-1', document_id: 'd1', path: 'soil/survey', ...rest,
  })
  const shown = (kind: string, rest?: Partial<ApiNotification>) => describeNotification(notice(kind, rest), { groupName: () => undefined })

  it('names a dataset that stayed, opens it and says what to do', () => {
    expect(shown('dataset_kept')).toMatchObject({
      title: 'A dataset was not deleted',
      detail: 'soil/survey was changed at about the same time. Look at the change, and delete it again if it should go.',
      link: { name: 'dataset', params: { id: 'd1' } },
    })
    expect(shown('dataset_kept', { path: undefined, document_id: undefined })).toMatchObject({ link: null })
  })

  it('names a dataset that is gone with a change and opens nothing', () => {
    expect(shown('change_dropped')).toMatchObject({
      title: 'Your change was not kept',
      detail: 'The dataset soil/survey was deleted. Create it again if you still need it.',
      link: null,
    })
  })

  it('shows a kind it does not know as a plain line', () => {
    expect(shown('something_new')).toMatchObject({ title: 'something new', detail: 'soil/survey', link: null })
  })
})
