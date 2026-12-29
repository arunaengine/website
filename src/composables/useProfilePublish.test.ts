import { blake3 } from 'hash-wasm'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  s3: {
    endpoint: { value: 'https://s3.example.test' },
    activateContext: vi.fn(),
    createBucket: vi.fn(),
    allowPublicReadCors: vi.fn(),
    putTextObject: vi.fn(),
    headObject: vi.fn(),
  },
  aruna: {
    nodeInfo: { value: { node: { peer_id: 'node-id' } } },
    getGroup: vi.fn(),
    createGroupRole: vi.fn(),
  },
}))

vi.mock('./useS3', () => ({
  useS3: () => mocks.s3,
  isS3NetworkError: () => false,
  isS3BucketMissingError: (err: { name?: string }) => err.name === 'NotFound',
}))

vi.mock('./useAruna', () => ({
  useAruna: () => mocks.aruna,
}))

import { publishFolder, useProfilePublish } from './useProfilePublish'

describe('useProfilePublish content identities', () => {
  beforeEach(() => {
    for (const value of Object.values(mocks.s3)) {
      if (typeof value === 'function' && 'mockReset' in value) value.mockReset()
    }
    mocks.s3.endpoint.value = 'https://s3.example.test'
    mocks.s3.createBucket.mockResolvedValue(undefined)
    mocks.s3.allowPublicReadCors.mockResolvedValue(undefined)
    mocks.s3.putTextObject.mockResolvedValue(undefined)
    mocks.s3.headObject.mockRejectedValue({ name: 'NotFound' })
    mocks.aruna.getGroup.mockReset().mockResolvedValue({ realm_id: 'realm-id', roles: [] })
    mocks.aruna.createGroupRole.mockReset().mockResolvedValue(undefined)
  })

  it('emits the uploaded artifact W3ID with its path-style contentUrl', async () => {
    const html = '<h1>Profile</h1>'
    // Another page left the storage on a second node of the group.
    mocks.s3.endpoint.value = 'https://s3.second.test'
    mocks.s3.activateContext.mockImplementation(async (target: string | null) => {
      if (target === null) mocks.s3.endpoint.value = 'https://s3.example.test'
    })
    const { publishProfileArtifacts } = useProfilePublish()
    const artifacts = await publishProfileArtifacts('GROUP-1', 'example', {
      html,
      schema: '{}',
      mode: '{}',
      shapes: '',
    })
    // The upload opens the storage of the group on the connected node itself.
    expect(mocks.s3.activateContext).toHaveBeenCalledWith(null, 'GROUP-1')

    expect(artifacts.html).toMatchObject({
      id: `https://w3id.org/aruna/data/${await blake3(new TextEncoder().encode(html))}`,
      contentUrl: 'https://s3.example.test/profiles-group-1/profiles/example/profile.html',
      contentSize: new TextEncoder().encode(html).byteLength,
    })
  })

  const texts = { html: '<p/>', schema: '{}', mode: '{}', shapes: '' }

  it('writes nothing into a folder that holds the files of another profile', async () => {
    mocks.s3.headObject.mockImplementation(async (_bucket: string, key: string) => {
      if (key === 'profiles/example/mode.json') return {}
      throw { name: 'NotFound' }
    })
    const { publishProfileArtifacts } = useProfilePublish()
    await expect(publishProfileArtifacts('GROUP-1', 'example', texts)).rejects.toThrow('This folder holds another profile. Choose another one.')
    // Refused before the folder becomes public.
    expect(mocks.s3.createBucket).not.toHaveBeenCalled()
    expect(mocks.aruna.createGroupRole).not.toHaveBeenCalled()
    expect(mocks.s3.putTextObject).not.toHaveBeenCalled()

    // The profile that is stored there writes over its own files.
    await publishProfileArtifacts('GROUP-1', 'example', texts, undefined, { bucket: 'profiles-group-1', prefix: 'profiles/example' })
    expect(mocks.s3.putTextObject).toHaveBeenCalledTimes(4)
  })

  it('writes and opens the folder that the page names', async () => {
    const { publishProfileArtifacts } = useProfilePublish()
    await publishProfileArtifacts('GROUP-1', 'example', texts, { bucket: 'shared', prefix: '/Field data//rules*/' })
    const folder = publishFolder('/Field data//rules*/', 'profiles/example')
    expect(folder).toBe('Fielddata/rules')
    expect(mocks.s3.putTextObject.mock.calls.map((call) => call[1])).toContain(`${folder}/profile.html`)
    expect(mocks.aruna.createGroupRole.mock.calls[0]![1].permissions).toEqual({ [`/realm-id/g/GROUP-1/data/node-id/shared/${folder}/**`]: 'read' })
  })

  it('takes no folder for free that could not be read, and goes on after a broken upload', async () => {
    mocks.s3.headObject.mockRejectedValue(new Error('The node did not answer.'))
    const { publishProfileArtifacts } = useProfilePublish()
    await expect(publishProfileArtifacts('GROUP-1', 'example', texts)).rejects.toThrow('The node did not answer.')
    expect(mocks.s3.putTextObject).not.toHaveBeenCalled()

    mocks.s3.headObject.mockRejectedValue({ name: 'NotFound' })
    mocks.s3.putTextObject.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Upload broke off.'))
    await expect(publishProfileArtifacts('GROUP-1', 'example', texts)).rejects.toThrow('Upload broke off.')
    mocks.s3.headObject.mockResolvedValue({})
    await expect(publishProfileArtifacts('GROUP-1', 'example', texts)).resolves.toMatchObject({ html: {}, shapes: {} })
  })

  it('asks for the folder again when the first try wrote nothing', async () => {
    mocks.s3.putTextObject.mockRejectedValueOnce(new Error('Upload broke off.'))
    const { publishProfileArtifacts } = useProfilePublish()
    await expect(publishProfileArtifacts('GROUP-1', 'example', texts)).rejects.toThrow('Upload broke off.')

    // Another profile took the folder in between.
    mocks.s3.headObject.mockResolvedValue({})
    await expect(publishProfileArtifacts('GROUP-1', 'example', texts)).rejects.toThrow('This folder holds another profile.')
    expect(mocks.s3.putTextObject).toHaveBeenCalledTimes(1)
  })
})
