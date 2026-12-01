import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PORTAL_VERSION } from './portalVersion'

describe('the portal version', () => {
  it('is the version of package.json', () => {
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }
    expect(version).toMatch(/^\d+\.\d+\.\d+/)
    expect(PORTAL_VERSION).toBe(version)
  })
})
