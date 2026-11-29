// The key fingerprint the node enrolls: the hex SHA-256 of the DER SubjectPublicKeyInfo, read from a
// pasted PEM certificate or public key. Only the outer DER structure is read; the node verifies the rest.

interface Element {
  tag: number
  start: number
  body: number
  end: number
}

function element(bytes: Uint8Array, at: number): Element {
  if (at + 2 > bytes.length) throw new Error('short')
  const tag = bytes[at]!
  let length = bytes[at + 1]!
  let body = at + 2
  if (length & 0x80) {
    const count = length & 0x7f
    if (count < 1 || count > 4 || body + count > bytes.length) throw new Error('length')
    length = 0
    for (let index = 0; index < count; index++) length = length * 256 + bytes[body + index]!
    body += count
  }
  if (body + length > bytes.length) throw new Error('short')
  return { tag, start: at, body, end: body + length }
}

const SEQUENCE = 0x30
const VERSION = 0xa0

/** The DER SubjectPublicKeyInfo of an X.509 certificate. */
function certificateKey(der: Uint8Array): Uint8Array {
  const certificate = element(der, 0)
  const tbs = element(der, certificate.body)
  if (certificate.tag !== SEQUENCE || tbs.tag !== SEQUENCE) throw new Error('not a certificate')
  let at = tbs.body
  if (element(der, at).tag === VERSION) at = element(der, at).end
  // Serial number, signature algorithm, issuer, validity and subject come before the key.
  for (let skip = 0; skip < 5; skip++) at = element(der, at).end
  const key = element(der, at)
  if (key.tag !== SEQUENCE) throw new Error('no key')
  return der.slice(key.start, key.end)
}

function pemBody(pem: string, label: string): Uint8Array | null {
  const match = new RegExp(`-----BEGIN ${label}-----([\\s\\S]+?)-----END ${label}-----`).exec(pem)
  if (!match) return null
  const text = match[1]!.replace(/\s+/g, '')
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
}

export type PemKind = 'certificate' | 'public key'

/** The kind of a pasted PEM block and its key's DER, or null when it is neither. */
export function readPem(pem: string): { kind: PemKind; spki: Uint8Array } | null {
  try {
    const certificate = pemBody(pem, 'CERTIFICATE')
    if (certificate) return { kind: 'certificate', spki: certificateKey(certificate) }
    const key = pemBody(pem, 'PUBLIC KEY')
    if (key && element(key, 0).tag === SEQUENCE) return { kind: 'public key', spki: key }
  } catch {
    return null
  }
  return null
}

export async function keyFingerprint(spki: Uint8Array): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', spki as BufferSource))
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}
