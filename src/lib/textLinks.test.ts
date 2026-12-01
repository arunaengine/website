import { describe, expect, it } from 'vitest'
import { textLinks } from './textLinks'

describe('links in plain text', () => {
  it('turns a markdown link into its label and address', () => {
    expect(textLinks('See [the docs](https://nf-co.re/demo/usage) first.')).toEqual([
      { text: 'See ' },
      { text: 'the docs', href: 'https://nf-co.re/demo/usage' },
      { text: ' first.' },
    ])
  })

  it('links a bare address and leaves sentence punctuation outside', () => {
    expect(textLinks('Read https://example.org/a?b=1, then (https://example.org/c).')).toEqual([
      { text: 'Read ' },
      { text: 'https://example.org/a?b=1', href: 'https://example.org/a?b=1' },
      { text: ', then (' },
      { text: 'https://example.org/c', href: 'https://example.org/c' },
      { text: ').' },
    ])
  })

  it('keeps a closing bracket that belongs to the address', () => {
    expect(textLinks('https://en.wikipedia.org/wiki/Bakta_(tool)')).toEqual([
      { text: 'https://en.wikipedia.org/wiki/Bakta_(tool)', href: 'https://en.wikipedia.org/wiki/Bakta_(tool)' },
    ])
  })

  it('never links another scheme and keeps markup as text', () => {
    const text = '[click](javascript:alert(1)) <a href="https://x.test">x</a> data:text/html,hi'
    const parts = textLinks(text)
    expect(parts.filter((part) => part.href).map((part) => part.href)).toEqual(['https://x.test/'])
    expect(parts.map((part) => part.text).join('')).toBe('[click](javascript:alert(1)) <a href="https://x.test">x</a> data:text/html,hi')
  })

  it('returns text without links as one part', () => {
    expect(textLinks('No links here.\nSecond line.')).toEqual([{ text: 'No links here.\nSecond line.' }])
    expect(textLinks('')).toEqual([])
  })
})
