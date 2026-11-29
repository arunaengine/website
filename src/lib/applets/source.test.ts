import { describe, expect, it } from 'vitest'
import { servedFolder, servesMetadata } from './source'

describe('the folder a version serves', () => {
  it('is applet/ where it holds an index.html, else the top', () => {
    expect(servedFolder(['ro-crate-metadata.json', 'applet/index.html', 'applet/app.js'])).toBe('applet')
    expect(servedFolder(['index.html', 'src/App.vue'])).toBe('')
    expect(servedFolder(['ro-crate-metadata.json', 'applet/app.js'])).toBe('')
  })

  it('holds the Dataset metadata files only at its own top', () => {
    expect(servesMetadata(['index.html', 'ro-crate-metadata.json'])).toBe(true)
    expect(servesMetadata(['aruna-metadata.json'])).toBe(true)
    expect(servesMetadata(['index.html', 'docs/ro-crate-metadata.json.txt'])).toBe(false)
  })
})
