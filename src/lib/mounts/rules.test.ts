import { describe, expect, it } from 'vitest'
import { ApiError, type S3CredentialSummary } from '@/lib/api'
import { badNetwork, blocker, bucketKeys, discardEach, guessSystem, keyText, mountAccess, parseMode, refusal, rememberPlace, startPlace, tunnelAddress, autoKeyBlock, pathAccess, probePath } from './rules'

const key = (change: Partial<S3CredentialSummary> = {}): S3CredentialSummary => ({
  access_key_id: 'AK1',
  group_id: 'G1',
  expires_at: '2027-01-01T00:00:00Z',
  issued_by: 'n2',
  path_restrictions: [],
  status: 'active',
  ...change,
})

const facts = { name: 'lab', distributed: false, locked: false, reachable: true, nodeName: 'Marburg storage' }

describe('mount rules', () => {
  it('names a key by its name and short ID and its rules in words where they are the group data', () => {
    const own = key({ access_key_id: 'AKSIMKJC0QVIUVI68PPY', path_restrictions: [{ pattern: '/vkEYV2/g/G1/data/**', permission: 'Write' }] })
    expect(keyText(own, 'Mount review key', 'vkEYV2', 'Plant genomics', 'G1')).toBe('Mount review key, AKSIMK…8PPY, reads and writes all data of Plant genomics')
    const narrow = key({ access_key_id: 'AK1', path_restrictions: [{ pattern: '/vkEYV2/g/G1/data/n2/images/raw/**', permission: 'Read' }] })
    expect(keyText(narrow, undefined, 'vkEYV2', 'Plant genomics', 'G1')).toBe('AK1, reads path /vkEYV2/g/G1…s/raw/**')
    expect(keyText(key({ access_key_id: 'AK2', path_restrictions: [] }), undefined, 'vkEYV2', 'Plant genomics', 'G1')).toBe('AK2')
  })

  it('starts on the remembered place, else on the system of the browser', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (name: string) => store.get(name) ?? null, setItem: (name: string, value: string) => void store.set(name, value) }
    expect(startPlace(storage, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)')).toBe('mac')
    rememberPlace(storage, 'jupyter')
    expect(startPlace(storage, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)')).toBe('jupyter')
    store.set('aruna:mount-place', 'amiga')
    expect(startPlace(storage, 'Mozilla/5.0 (X11; Linux x86_64)')).toBe('linux')
    const broken = { getItem: () => { throw new Error('blocked') } }
    expect(startPlace(broken, 'Something unknown')).toBe('windows')
    expect(guessSystem('Mozilla/5.0 (Linux; Android 14)')).toBe('windows')
  })

  it('makes every mount of a person who may only read read only, with the reason', () => {
    expect(mountAccess(false, 'Plant genomics', key())).toEqual({ readOnly: true, reason: 'You may only read in Plant genomics.' })
    const reading = key({ path_restrictions: [{ pattern: '/r/g/G1/data/**', permission: 'Read' }] })
    expect(mountAccess(true, 'Plant genomics', reading).readOnly).toBe(true)
    expect(mountAccess(true, 'Plant genomics', key()).readOnly).toBe(false)
    const mixed = key({ path_restrictions: [{ pattern: 'a/**', permission: 'read' }, { pattern: 'b/**', permission: 'WRITE' }] })
    expect(mountAccess(true, 'Plant genomics', mixed).readOnly).toBe(false)
  })

  it('offers only live keys of the bucket group', () => {
    const now = Date.parse('2026-11-29T00:00:00Z')
    const keys = [key(), key({ access_key_id: 'AK2', status: 'revoked' }), key({ access_key_id: 'AK3', group_id: 'G2' }), key({ access_key_id: 'AK4', expires_at: '2026-11-01T00:00:00Z' })]
    expect(bucketKeys(keys, 'G1', now).map((entry) => entry.access_key_id)).toEqual(['AK1'])
  })

  it('gives aruna-cli the full HTTPS address of the node and leaves out one it would refuse', () => {
    expect(tunnelAddress('/api/v1', 'https://portal.example')).toBe('https://portal.example/api/v1')
    expect(tunnelAddress('https://node-b.example/api/v1/', 'https://portal.example')).toBe('https://node-b.example/api/v1')
    expect(tunnelAddress('http://node-b.example/api/v1', 'https://portal.example')).toBeNull()
    expect(tunnelAddress('/api/v1', 'http://localhost:5173')).toBe('http://localhost:5173/api/v1')
    expect(tunnelAddress('http://127.0.0.1:8080/api/v1', 'https://portal.example')).toBe('http://127.0.0.1:8080/api/v1')
    expect(tunnelAddress('http://[::1]:8080/api/v1', 'https://portal.example')).toBe('http://[::1]:8080/api/v1')
    expect(tunnelAddress('http://127.example.org/api/v1', 'https://portal.example')).toBeNull()
    expect(tunnelAddress('http://127.0.0.1.nip.io/api/v1', 'https://portal.example')).toBeNull()
  })

  it('reads the rights of the person on the folder a temporary key would cover', () => {
    const target = probePath('r', 'G1', 'n2', 'lab', '/raw/2026/')
    expect(target).toBe('/r/g/G1/data/n2/lab/raw/2026/.aruna-delegation-probe')
    expect(probePath('r', 'G1', 'n2', 'lab', '')).toBe('/r/g/G1/data/n2/lab/.aruna-delegation-probe')
    expect(pathAccess([{ permissions: { '/r/g/G1/**': 'WRITE' } }], target)).toBe('write')
    expect(pathAccess([{ permissions: { '/r/g/G1/data/*/lab/**': 'Read' } }], target)).toBe('read')
    expect(pathAccess([{ permissions: { '/r/g/G1/**': 'WRITE' } }, { permissions: { '/r/g/G1/data/n2/lab/raw/**': 'DENY' } }], target)).toBe('none')
    expect(pathAccess([{ permissions: { '/r/g/G1/data/n2/other/**': 'WRITE', '/r/g/G2/**': 'WRITE' } }], target)).toBe('none')
    // Wildcards inside a segment match as the node's globs do, without crossing a slash.
    const pilot = probePath('r', 'G1', 'n2', 'pilot-7', 'raw')
    expect(pathAccess([{ permissions: { '/r/g/G1/data/n2/pilot-*/**': 'WRITE' } }], pilot)).toBe('write')
    expect(pathAccess([{ permissions: { '/r/g/G1/data/n2/pilot-?/raw/**': 'READ' } }], pilot)).toBe('read')
    expect(pathAccess([{ permissions: { '/r/g/G1/data/n2/pilot*': 'WRITE' } }], pilot)).toBe('none')
    expect(pathAccess([{ permissions: { '/r/g/G1/**/raw/**': 'WRITE' } }], pilot)).toBe('write')
    // A pattern this page does not read is unknown, never none; a Deny it reads still wins.
    expect(pathAccess([{ permissions: { '/r/g/G1/data/n2/{pilot-7,other}/**': 'WRITE' } }], pilot)).toBe('unknown')
    expect(pathAccess([{ permissions: { '/r/g/G1/data/n2/[p]ilot-7/**': 'WRITE', '/r/g/G1/data/n2/pilot-7/**': 'DENY' } }], pilot)).toBe('none')
  })

  it('says why aruna-cli cannot make its own key, unconfirmed S3 keys included', () => {
    const facts = { keys: 'on' as const, access: 'write' as const, bucket: 'lab', prefix: 'raw', groupName: 'Lab', nodeName: 'Node B' }
    expect(autoKeyBlock(facts)).toBeNull()
    expect(autoKeyBlock({ ...facts, keys: 'unknown', legacy: true, access: 'unknown' })).toBeNull()
    expect(autoKeyBlock({ ...facts, keys: 'unknown' })).toBe('Whether Lab has S3 keys on Node B is not confirmed, so aruna-cli may not get its temporary key.')
    expect(autoKeyBlock({ ...facts, keys: 'off' })).toBe('S3 keys are off for Lab on Node B, so aruna-cli cannot make its temporary key.')
    expect(autoKeyBlock({ ...facts, access: 'none' })).toBe('You may not read this folder of Lab.')
    expect(autoKeyBlock({ ...facts, prefix: 'QC [reviewed]' })).toMatch(/folder name with \?, \*, \[, \], \{ or \}/)
  })

  it('says why no file server serves a bucket', () => {
    expect(blocker(facts)).toBeNull()
    expect(blocker({ ...facts, distributed: true })).toMatch(/spread over several nodes/)
    expect(blocker({ ...facts, distributed: true }, true)).toBeNull()
    expect(blocker({ ...facts, distributed: true, locked: true }, true)).toMatch(/locked by the vault/)
    expect(blocker({ ...facts, locked: true })).toMatch(/locked by the vault/)
    expect(blocker({ ...facts, reachable: false })).toMatch(/Marburg storage publishes no address/)
  })

  it('checks networks and permission bits as the node takes them', () => {
    expect(badNetwork(['10.20.0.0/16', 'fd00::/8'])).toBe('')
    expect(badNetwork(['10.20.0.0/16', '10.300.0.0/16'])).toBe('10.300.0.0/16')
    expect(badNetwork(['10.0.0.0'])).toBe('10.0.0.0')
    expect([parseMode('0755'), parseMode('555'), parseMode('0999'), parseMode('17777')]).toEqual([0o755, 0o555, null, null])
  })

  it('tells a lost answer from a refusal', () => {
    expect(refusal(new TypeError('Failed to fetch'))).toMatch(/not confirmed/)
    expect(refusal(new ApiError(422, 'x', 'distributed_bucket'))).toMatch(/spread over several nodes/)
    expect(refusal(new ApiError(409, 'x'), { 409: 'Written again.' })).toBe('Written again.')
  })

  it('stops a discard run at a node that does not answer and says it once', async () => {
    const items = ['a', 'b', 'c', 'd'].map((key) => ({ key }))
    let calls = 0
    const lost = await discardEach(items, async () => { calls++; throw new TypeError('Failed to fetch') }, 'Marburg storage')
    expect(lost).toEqual({ tone: 'error', text: 'Discarded 0 of 4 retained writes. Marburg storage did not answer.' })
    expect(calls).toBe(1)
    const mixed = await discardEach(items, async (item) => { if (item.key === 'b') throw new ApiError(409, 'changed') }, 'Marburg storage')
    expect(mixed).toEqual({ tone: 'warning', text: 'Discarded 3 of 4 retained writes. Not discarded: b: written again since you looked, so it was kept.' })
  })
})
