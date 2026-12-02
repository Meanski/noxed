import { describe, it, expect } from 'vitest'
import { utils } from 'ssh2'
import {
  fingerprintSha256, formatPublicKeyLine, inspectPrivateKey, mergeAuthorizedKey, parsePublicKeyFile, parsePublicKeyLine,
  publicKeyBits, validateKeyComment, validateKeyName, validatePassphrase,
} from '../sshKeyFormat'
import { ValidationError } from '../errors'

// Fingerprints and sizes as printed by `ssh-keygen -lf` for these keys.
const ED25519_LINE = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDWOXxwOmCYxtJnfHyA3y6beZZ4f+lv0N+bfuzNr97Bp me@host'
const ED25519_FP = 'SHA256:CJRsAmgtTdiXcSOGmNq4dBwKfkl/1kXXX5lpcbXCKIk'
const ECDSA_LINE = 'ecdsa-sha2-nistp384 AAAAE2VjZHNhLXNoYTItbmlzdHAzODQAAAAIbmlzdHAzODQAAABhBBcj65zOw+7jstrU5UEG+TFsSCkPYYCI6Qksfpw+ANJ+cxhHakXdqvIRX/Tdp7sFhqzEng1BdFzonEsVSRgD78yhZXA4fuQEx9nADXPAndwOMo3KdVLlPrlW+9itNz7zVg== ec@h'
const ECDSA_FP = 'SHA256:euliGgn6HA8bGwmcoZjKKoyvD7nirzFUP+TbxTn2kYc'

function key(line: string) {
  const parsed = parsePublicKeyLine(line)
  if (!parsed) throw new Error('fixture did not parse')
  return parsed
}

describe('validateKeyName', () => {
  it('accepts plain file names', () => {
    for (const name of ['id_ed25519', 'work-laptop', 'deploy.2026', 'A1']) expect(validateKeyName(name)).toBe(name)
  })

  it('rejects path separators, traversal, hidden files and odd characters', () => {
    for (const name of ['../evil', 'a/b', 'a\\b', '.hidden', '..', '-flag', 'has space', 'nul\0', 'semi;colon', '', 'é']) {
      expect(() => validateKeyName(name)).toThrow(ValidationError)
    }
  })

  it('rejects names that are too long, end in .pub or belong to OpenSSH', () => {
    expect(() => validateKeyName('a'.repeat(65))).toThrow(ValidationError)
    expect(validateKeyName('a'.repeat(64))).toHaveLength(64)
    expect(() => validateKeyName('work.pub')).toThrow('.pub')
    for (const name of ['authorized_keys', 'known_hosts', 'known_hosts.old', 'config']) {
      expect(() => validateKeyName(name)).toThrow('OpenSSH')
    }
  })

  it('rejects non-strings', () => {
    expect(() => validateKeyName(42)).toThrow(ValidationError)
    expect(() => validateKeyName(undefined)).toThrow(ValidationError)
  })
})

describe('validateKeyComment and validatePassphrase', () => {
  it('trims comments and refuses line breaks or control characters', () => {
    expect(validateKeyComment('  me@laptop ')).toBe('me@laptop')
    expect(validateKeyComment(undefined)).toBe('')
    expect(() => validateKeyComment('a\nssh-rsa AAAA')).toThrow(ValidationError)
    expect(() => validateKeyComment('x'.repeat(257))).toThrow(ValidationError)
  })

  it('allows no passphrase but enforces ssh-keygen’s minimum otherwise', () => {
    expect(validatePassphrase('')).toBe('')
    expect(validatePassphrase(undefined)).toBe('')
    expect(validatePassphrase('hunter2!')).toBe('hunter2!')
    expect(() => validatePassphrase('abcd')).toThrow('at least 5')
    expect(() => validatePassphrase(7)).toThrow(ValidationError)
  })
})

describe('public key parsing and fingerprints', () => {
  it('matches ssh-keygen’s SHA256 fingerprints and sizes', () => {
    expect(fingerprintSha256(key(ED25519_LINE).blob)).toBe(ED25519_FP)
    expect(publicKeyBits(key(ED25519_LINE).blob)).toBe(256)
    expect(fingerprintSha256(key(ECDSA_LINE).blob)).toBe(ECDSA_FP)
    expect(publicKeyBits(key(ECDSA_LINE).blob)).toBe(384)
  })

  it('reads the type and comment', () => {
    expect(key(ED25519_LINE)).toMatchObject({ type: 'ssh-ed25519', comment: 'me@host' })
    expect(parsePublicKeyLine('ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDWOXxwOmCYxtJnfHyA3y6beZZ4f+lv0N+bfuzNr97Bp')?.comment).toBe('')
  })

  it('rejects lines whose blob disagrees with the declared type, and junk', () => {
    expect(parsePublicKeyLine(ED25519_LINE.replace('ssh-ed25519', 'ssh-rsa'))).toBeNull()
    expect(parsePublicKeyLine('not a key')).toBeNull()
    expect(parsePublicKeyLine('ssh-ed25519 AAAA')).toBeNull()
    expect(parsePublicKeyLine('')).toBeNull()
  })

  it('finds the first key in a .pub file, skipping comments', () => {
    expect(parsePublicKeyFile(`# laptop key\n\n${ED25519_LINE}\n`)?.type).toBe('ssh-ed25519')
    expect(parsePublicKeyFile('-----BEGIN OPENSSH PRIVATE KEY-----')).toBeNull()
  })
})

describe('inspectPrivateKey', () => {
  it('reads the public half and comment of an unencrypted key', () => {
    const pair = utils.generateKeyPairSync('ed25519', { comment: 'plain@host' })
    const info = inspectPrivateKey(pair.private)
    expect(info).toMatchObject({ encrypted: false, comment: 'plain@host' })
    expect(info?.publicBlob?.equals(key(pair.public).blob)).toBe(true)
  })

  it('detects an encrypted OpenSSH key and still reads its public half', () => {
    const pair = utils.generateKeyPairSync('ed25519', { comment: 'c', passphrase: 'secret', cipher: 'aes256-ctr', rounds: 4 })
    const info = inspectPrivateKey(pair.private)
    expect(info?.encrypted).toBe(true)
    expect(info?.publicBlob?.equals(key(pair.public).blob)).toBe(true)
  })

  it('detects encrypted legacy PEM keys', () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,00\n\nAAAA\n-----END RSA PRIVATE KEY-----\n'
    expect(inspectPrivateKey(pem)).toEqual({ encrypted: true, publicBlob: null, comment: '' })
  })

  it('returns null for files that are not private keys', () => {
    expect(inspectPrivateKey(ED25519_LINE)).toBeNull()
    expect(inspectPrivateKey('Host *\n  User me\n')).toBeNull()
  })
})

describe('mergeAuthorizedKey', () => {
  const ed = key(ED25519_LINE)

  it('creates the content for an empty file', () => {
    expect(mergeAuthorizedKey('', ed)).toBe(`${ED25519_LINE}\n`)
  })

  it('appends after existing keys, adding a missing final newline', () => {
    expect(mergeAuthorizedKey(`${ECDSA_LINE}\n`, ed)).toBe(`${ECDSA_LINE}\n${ED25519_LINE}\n`)
    expect(mergeAuthorizedKey(ECDSA_LINE, ed)).toBe(`${ECDSA_LINE}\n${ED25519_LINE}\n`)
  })

  it('keeps existing content as an unchanged prefix', () => {
    const existing = `# managed\r\n${ECDSA_LINE}\r\n`
    expect(mergeAuthorizedKey(existing, ed)?.startsWith(existing)).toBe(true)
  })

  it('reports a key already present, whatever its comment or options', () => {
    expect(mergeAuthorizedKey(`${ED25519_LINE}\n`, ed)).toBeNull()
    const [type, blob] = ED25519_LINE.split(' ')
    expect(mergeAuthorizedKey(`${ECDSA_LINE}\n${type} ${blob} other-comment\n`, ed)).toBeNull()
    expect(mergeAuthorizedKey(`from="10.0.0.0/8",no-pty ${type} ${blob}\r\n`, ed)).toBeNull()
  })

  it('does not count a commented-out copy as present', () => {
    expect(mergeAuthorizedKey(`# ${ED25519_LINE}\n`, ed)).toBe(`# ${ED25519_LINE}\n${ED25519_LINE}\n`)
  })

  it('writes the canonical one-line form', () => {
    expect(formatPublicKeyLine({ ...ed, comment: '' })).toBe(ED25519_LINE.split(' ').slice(0, 2).join(' '))
  })
})
