import { describe, expect, it } from 'vitest'
import { ApiError } from '@/lib/api'
import { sourceRefusal } from './gitSource'

describe('the node refusals of a Git or bucket source', () => {
  it('words the reasons of the egress Git fetch plainly', () => {
    expect(sourceRefusal(new ApiError(400, 'Git repository requires authentication')).text).toBe('The repository is not public. The node fetches public repositories only.')
    expect(sourceRefusal(new ApiError(400, 'host `git.lab.internal` resolved to no allowed address')).text).toMatch(/^The node may not fetch from this address/)
    expect(sourceRefusal(new ApiError(400, 'the files hold 73400320 bytes, above the limit of 67108864')).text).toContain('64 MiB')
    expect(sourceRefusal(new ApiError(400, 'the entry file pipeline.nf is not among the files'), 'pipeline.nf').text).toBe('The entry file pipeline.nf is not in the files the node read.')
    expect(sourceRefusal(new ApiError(503, 'Git request: connection refused')).text).toBe('The node could not reach the repository. Try again later.')
  })

  it('tells an older node that does not take the Git source apart from a refusal', () => {
    const old = sourceRefusal(new ApiError(400, 'Git imports need a staging job that fetches the repository', 'not_supported'))
    expect(old).toEqual({ text: 'This node does not fetch Git repositories yet. Download the files and choose Upload files.', unknown: true })
    expect(sourceRefusal(new ApiError(422, 'unknown variant `git`, expected one of `upload`, `wir`')).unknown).toBe(true)
    expect(sourceRefusal(new ApiError(400, 'Git repository was not found')).unknown).toBe(false)
  })

  it('keeps a reason it does not know as the node gave it', () => {
    expect(sourceRefusal(new ApiError(400, 'the workflow name is taken')).text).toBe('the workflow name is taken')
  })
})
