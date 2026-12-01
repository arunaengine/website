import { describe, expect, it } from 'vitest'
import { parseS3Url } from './tes'

const ENDPOINT = 'https://s3.node-b.test'

describe('parseS3Url', () => {
  it('keeps the query of a pasted node URL out of the key', () => {
    expect(parseS3Url(`${ENDPOINT}/profiles-x/profiles/p/shapes.ttl?versionId=01JV0A`, ENDPOINT)).toEqual({
      bucket: 'profiles-x',
      key: 'profiles/p/shapes.ttl',
      versionId: '01JV0A',
    })
    expect(parseS3Url(`${ENDPOINT}/profiles-x/shapes.ttl?download=1`, ENDPOINT)).toEqual({ bucket: 'profiles-x', key: 'shapes.ttl' })
  })

  it('reads unversioned URLs and plain keys as before', () => {
    expect(parseS3Url(`${ENDPOINT}/profiles-x/profiles/p/shapes.ttl`, ENDPOINT)).toEqual({ bucket: 'profiles-x', key: 'profiles/p/shapes.ttl' })
    expect(parseS3Url('s3://profiles-x/profiles/p/shapes.ttl')).toEqual({ bucket: 'profiles-x', key: 'profiles/p/shapes.ttl' })
    expect(parseS3Url(`${ENDPOINT}/profiles-x`, ENDPOINT)).toBeNull()
  })
})
