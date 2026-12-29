import { createHash } from 'node:crypto'
import { utils } from 'ssh2'
import { ValidationError } from './errors'

// Pure helpers for OpenSSH key files and authorized_keys: nothing here touches
// the filesystem or the network, so all of it is unit-testable.

const KEY_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
// Files OpenSSH keeps in ~/.ssh that are not keys; a key by one of these
// names would clobber (or be mistaken for) them.
const RESERVED_NAMES = new Set([
  'authorized_keys', 'authorized_keys2', 'known_hosts', 'known_hosts.old', 'config', 'environment', 'rc',
])
const MAX_COMMENT_LENGTH = 256
const MIN_PASSPHRASE_LENGTH = 5
const MAX_PASSPHRASE_BYTES = 1024
const MAX_PUBLIC_LINE_LENGTH = 16 * 1024
// Control characters would let a comment break a key file or authorized_keys line.
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/

/** Whether a ~/.ssh file name is one of OpenSSH's own non-key files. */
export function isReservedSshFileName(name: string): boolean {
  return RESERVED_NAMES.has(name) || name.startsWith('known_hosts') || name.startsWith('authorized_keys')
}

/**
 * A new key's file name. Only a plain name is accepted (no separators, no
 * leading dot, nothing OpenSSH uses itself), so it can never escape ~/.ssh.
 */
export function validateKeyName(raw: unknown): string {
  if (typeof raw !== 'string' || !KEY_NAME_RE.test(raw)) {
    throw new ValidationError('Key name must be 1–64 letters, digits, dots, dashes or underscores, starting with a letter or digit')
  }
  if (raw.endsWith('.pub')) throw new ValidationError('Key name must not end in .pub')
  if (isReservedSshFileName(raw)) throw new ValidationError(`${raw} is a file OpenSSH uses; pick another name`)
  return raw
}

/** A key comment; empty means "use the default". */
export function validateKeyComment(raw: unknown): string {
  if (raw === undefined) return ''
  if (typeof raw !== 'string') throw new ValidationError('Invalid key comment')
  const trimmed = raw.trim()
  if (trimmed.length > MAX_COMMENT_LENGTH) throw new ValidationError(`Comment must be at most ${MAX_COMMENT_LENGTH} characters`)
  if (CONTROL_CHARS_RE.test(trimmed)) throw new ValidationError('Comment must not contain control characters or line breaks')
  return trimmed
}

/** A passphrase for a new key; empty means unencrypted. Same minimum as ssh-keygen. */
export function validatePassphrase(raw: unknown): string {
  if (raw === undefined) return ''
  if (typeof raw !== 'string') throw new ValidationError('Invalid passphrase')
  if (raw === '') return ''
  if (raw.length < MIN_PASSPHRASE_LENGTH) throw new ValidationError(`Passphrase must be at least ${MIN_PASSPHRASE_LENGTH} characters`)
  if (Buffer.byteLength(raw, 'utf8') > MAX_PASSPHRASE_BYTES) throw new ValidationError('Passphrase is too long')
  if (raw.includes('\0')) throw new ValidationError('Passphrase must not contain null characters')
  return raw
}

/** Reads the length-prefixed fields of an SSH wire-format blob. */
class WireReader {
  private offset = 0
  constructor(private readonly buf: Buffer) {}

  bytes(): Buffer {
    if (this.offset + 4 > this.buf.length) throw new Error('truncated')
    const len = this.buf.readUInt32BE(this.offset)
    const start = this.offset + 4
    if (start + len > this.buf.length) throw new Error('truncated')
    this.offset = start + len
    return this.buf.subarray(start, start + len)
  }

  string(): string {
    return this.bytes().toString('latin1')
  }

  uint32(): number {
    if (this.offset + 4 > this.buf.length) throw new Error('truncated')
    const value = this.buf.readUInt32BE(this.offset)
    this.offset += 4
    return value
  }
}

function mpintBits(mpint: Buffer): number {
  let i = 0
  while (i < mpint.length && mpint[i] === 0) i++
  if (i === mpint.length) return 0
  return (mpint.length - i - 1) * 8 + (32 - Math.clz32(mpint[i]))
}

const CURVE_BITS: Record<string, number> = { nistp256: 256, nistp384: 384, nistp521: 521 }

/** Key size in bits from a public key blob, or null for types it can't tell. */
export function publicKeyBits(blob: Buffer): number | null {
  try {
    const reader = new WireReader(blob)
    const type = reader.string()
    if (type === 'ssh-rsa') {
      reader.bytes()
      return mpintBits(reader.bytes())
    }
    if (type === 'ssh-dss') return mpintBits(reader.bytes())
    if (type === 'ssh-ed25519' || type === 'sk-ssh-ed25519@openssh.com') return 256
    if (type.startsWith('ecdsa-sha2-') || type.startsWith('sk-ecdsa-sha2-')) return CURVE_BITS[reader.string()] ?? null
    return null
  } catch {
    // A blob too short for its declared fields has no meaningful size.
    return null
  }
}

function blobType(blob: Buffer): string {
  return new WireReader(blob).string()
}

/** The key type a public key blob names, or null if the blob is malformed. */
export function publicKeyType(blob: Buffer): string | null {
  try {
    return blobType(blob) || null
  } catch {
    // Too short to hold the type field.
    return null
  }
}

/** OpenSSH's SHA256 fingerprint of a public key blob, as `ssh-keygen -l` prints it. */
export function fingerprintSha256(blob: Buffer): string {
  // '=' only ever appears in base64 as trailing padding.
  const [unpadded] = createHash('sha256').update(blob).digest('base64').split('=', 1)
  return `SHA256:${unpadded}`
}

export interface PublicKeyLine {
  type: string
  /** The key blob, base64 as it appears in the file. */
  base64: string
  blob: Buffer
  comment: string
}

/** The text before the first run of whitespace, and the text after it. */
function splitAtWhitespace(text: string): [head: string, rest: string] {
  const end = text.search(/\s/)
  return end === -1 ? [text, ''] : [text.slice(0, end), text.slice(end).trimStart()]
}

/** Parses an OpenSSH public key line (`type base64 [comment]`), or null if it isn't one. */
export function parsePublicKeyLine(line: string): PublicKeyLine | null {
  const trimmed = line.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_PUBLIC_LINE_LENGTH) return null
  const [type, afterType] = splitAtWhitespace(trimmed)
  const [base64, comment] = splitAtWhitespace(afterType)
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || /[\n\r\u2028\u2029]/.test(comment)) return null
  const blob = Buffer.from(base64, 'base64')
  try {
    // The blob names its own type; a mismatch means a corrupt or doctored line.
    if (blobType(blob) !== type) return null
  } catch {
    // Too short to hold even the type field: not a key.
    return null
  }
  return { type, base64, blob, comment: comment.trim() }
}

/** The first public key in a .pub file's text, skipping blank and comment lines. */
export function parsePublicKeyFile(text: string): PublicKeyLine | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (trimmed === '' || trimmed.startsWith('#')) continue
    return parsePublicKeyLine(trimmed)
  }
  return null
}

export interface PrivateKeyInfo {
  encrypted: boolean
  /** Public half, when it can be read without the passphrase. */
  publicBlob: Buffer | null
  /** Only readable from unencrypted keys. */
  comment: string
}

const OPENSSH_MAGIC = Buffer.from('openssh-key-v1\0', 'latin1')
const OPENSSH_PEM_RE = /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END OPENSSH PRIVATE KEY-----/

// The OpenSSH format stores the cipher name and public key in the clear ahead
// of the encrypted part, so both can be read without the passphrase.
function openSshPrivateKeyHeader(body: string): { encrypted: boolean; publicBlob: Buffer | null } | null {
  const buf = Buffer.from(body.replace(/\s+/g, ''), 'base64')
  if (buf.length < OPENSSH_MAGIC.length || !buf.subarray(0, OPENSSH_MAGIC.length).equals(OPENSSH_MAGIC)) return null
  try {
    const reader = new WireReader(buf.subarray(OPENSSH_MAGIC.length))
    const cipher = reader.string()
    reader.bytes()
    reader.bytes()
    const count = reader.uint32()
    return { encrypted: cipher !== 'none', publicBlob: count > 0 ? Buffer.from(reader.bytes()) : null }
  } catch {
    // Truncated header: treat as not a key we understand.
    return null
  }
}

// An ed25519 public key line decodes to the type name and exactly 32 key bytes.
const ED25519_BLOB_BYTES = 4 + 'ssh-ed25519'.length + 4 + 32

/** Whether a public key line holds a whole ed25519 key. */
export function isWholeEd25519Line(line: string): boolean {
  return Buffer.from(line.split(' ')[1] ?? '', 'base64').length === ED25519_BLOB_BYTES
}

/** Facts about a private key file's text, or null if it isn't a private key. */
export function inspectPrivateKey(text: string): PrivateKeyInfo | null {
  if (!/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(text)) return null
  const openSsh = OPENSSH_PEM_RE.exec(text)
  const header = openSsh ? openSshPrivateKeyHeader(openSsh[1]) : null
  const encrypted = header?.encrypted ?? (/Proc-Type:\s*4,ENCRYPTED/.test(text) || text.includes('BEGIN ENCRYPTED PRIVATE KEY'))
  if (encrypted) return { encrypted, publicBlob: header?.publicBlob ?? null, comment: '' }
  const parsed = utils.parseKey(text)
  const key = Array.isArray(parsed) ? parsed[0] : parsed
  if (!key || key instanceof Error) return header ? { encrypted: false, publicBlob: header.publicBlob, comment: '' } : null
  return { encrypted: false, publicBlob: key.getPublicSSH(), comment: key.comment ?? '' }
}

/** The canonical one-line form of a public key, as written to .pub and authorized_keys. */
export function formatPublicKeyLine(key: PublicKeyLine): string {
  return key.comment ? `${key.type} ${key.base64} ${key.comment}` : `${key.type} ${key.base64}`
}

// authorized_keys lines may start with options (`from="…",no-pty ssh-ed25519 AAAA…`),
// so the key is found as its type followed by its blob anywhere on the line.
function lineHasKey(line: string, key: PublicKeyLine): boolean {
  const trimmed = line.trim()
  if (trimmed === '' || trimmed.startsWith('#')) return false
  const tokens = trimmed.split(/\s+/)
  return tokens.some((token, i) => token === key.type && tokens[i + 1] === key.base64)
}

/**
 * authorized_keys content with `key` added, or null when that exact key is
 * already listed (with any comment or options). The result always starts with
 * `existing` unchanged, so callers can append just the new tail.
 */
export function mergeAuthorizedKey(existing: string, key: PublicKeyLine): string | null {
  if (existing.split(/\r?\n/).some((line) => lineHasKey(line, key))) return null
  const separator = existing === '' || existing.endsWith('\n') ? '' : '\n'
  return `${existing}${separator}${formatPublicKeyLine(key)}\n`
}
