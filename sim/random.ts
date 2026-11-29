// Seeded randomness: every made-up value is derived from the seed and the thing's own id.

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const URL_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** A 32-bit hash of the parts (FNV-1a with a final mix), the same on every run. */
export function hashParts(...parts: Array<string | number>): number {
  let hash = 0x811c9dc5
  for (const part of parts) {
    const text = `${part}\u0000`
    for (let index = 0; index < text.length; index++) {
      hash ^= text.charCodeAt(index)
      hash = Math.imul(hash, 0x01000193)
    }
  }
  hash ^= hash >>> 16
  hash = Math.imul(hash, 0x85ebca6b)
  hash ^= hash >>> 13
  return hash >>> 0
}

export interface Random {
  next(): number
  int(below: number): number
  pick<T>(items: readonly T[]): T
  text(alphabet: string, length: number): string
}

/** A mulberry32 stream started from the hash of the parts. */
export function createRandom(...parts: Array<string | number>): Random {
  let state = hashParts(...parts)
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
  const int = (below: number) => Math.floor(next() * below)
  return {
    next,
    int,
    pick: (items) => items[int(items.length)]!,
    text: (alphabet, length) => Array.from({ length }, () => alphabet[int(alphabet.length)]).join(''),
  }
}

/** A ULID whose time part is `atMs` and whose random part comes from the parts. */
export function makeUlid(atMs: number, ...parts: Array<string | number>): string {
  let time = ''
  let rest = Math.max(0, Math.floor(atMs))
  for (let index = 0; index < 10; index++) {
    time = CROCKFORD[rest % 32] + time
    rest = Math.floor(rest / 32)
  }
  return time + createRandom('ulid', ...parts).text(CROCKFORD, 16)
}

/** A libp2p-like peer id, `12D3KooW` and base58 characters. */
export function makePeerId(...parts: Array<string | number>): string {
  return `12D3KooW${createRandom('peer', ...parts).text(BASE58, 44)}`
}

/** 32 random bytes as unpadded URL-safe base64, the shape of a realm id. */
export function makeKeyText(...parts: Array<string | number>): string {
  return createRandom('key', ...parts).text(URL_SAFE, 43)
}

/** Random URL-safe characters, for example tokens and keys. */
export function makeSecret(length: number, ...parts: Array<string | number>): string {
  return createRandom('secret', ...parts).text(URL_SAFE, length)
}
