import { describe, expect, it } from 'vitest'
import { keyFingerprint, readPem } from './certificate'

// A self-signed Ed25519 test certificate and its public key; the digest is what
// `openssl x509 -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum` prints.
const CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIBGzCBzqADAgECAhRHfaRZjHIbu7ZOgmP8f1emb+FlyDAFBgMrZXAwFDESMBAG
A1UEAwwJd2Fsay10ZXN0MB4XDTI2MTEyOTAzNTUyNFoXDTM2MTEyNjAzNTUyNFow
FDESMBAGA1UEAwwJd2Fsay10ZXN0MCowBQYDK2VwAyEAXk5Jsv+dtcB8PPmRN2OB
eBS3boOWnwkWgefJeJVcJ3mjMjAwMB0GA1UdDgQWBBRxDT7ueo79ohI4iz1yPb5B
oGSpxjAPBgNVHRMBAf8EBTADAQH/MAUGAytlcANBAGRDqGc2n31k4LJFPzvdytF2
H6xqu7VoRPkkrTAuyGVQQtbYjbKmIktQqHcaixWqIDU4QeyNMELXUZC334ZrVgM=
-----END CERTIFICATE-----`
const PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAXk5Jsv+dtcB8PPmRN2OBeBS3boOWnwkWgefJeJVcJ3k=
-----END PUBLIC KEY-----`
const DIGEST = '95e316dcb4e73267dc3a647013773ddb583270288e6d9a40d4415da5b73c5833'

describe('key fingerprint', () => {
  it('reads the same key from a certificate and from its public key', async () => {
    const certificate = readPem(`\n${CERTIFICATE}\n`)!
    const key = readPem(PUBLIC_KEY)!
    expect(certificate.kind).toBe('certificate')
    expect(key.kind).toBe('public key')
    expect(await keyFingerprint(certificate.spki)).toBe(DIGEST)
    expect(await keyFingerprint(key.spki)).toBe(DIGEST)
  })

  it('refuses text that is no PEM block or a cut certificate', () => {
    expect(readPem('ssh-ed25519 AAAA')).toBeNull()
    expect(readPem(CERTIFICATE.replace(/MIIBGzCB[^\n]*\n/, ''))).toBeNull()
    expect(readPem('-----BEGIN CERTIFICATE-----\n!!!\n-----END CERTIFICATE-----')).toBeNull()
  })
})
