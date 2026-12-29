import { ipcMain } from 'electron'
import Store from 'electron-store'
import { createHash, X509Certificate } from 'node:crypto'
import { isIP } from 'node:net'
import { AuthError, ValidationError, toMessage } from './errors'
import { isUnlocked } from './keychain'
import { createPromptQueue } from './promptQueue'
import type { RdpCertificateQuestion } from './rdpStream'
import { isUuid, validatePort } from './security'

// Trust for RDP server certificates, on the same terms as SSH host keys
// (hostKeys.ts): ask on first use and on change, remember per host and port.
// Windows PCs sign their own Remote Desktop certificate, so there is usually no
// authority to check against and the fingerprint is what identifies the PC.

export type RdpCertificateDecision = 'trust' | 'once' | 'reject'

interface TrustedRdpCertificate {
  host: string
  port: number
  fingerprint: string
  addedAt: number
}

export interface RdpCertificatePrompt {
  requestId: string
  host: string
  port: number
  status: 'new' | 'changed'
  /** SHA-256 of the certificate, as colon-separated hex; what is remembered. */
  fingerprint: string
  /** SHA-1, the way Windows shows a certificate's thumbprint; only for comparing. */
  thumbprint: string
  /** What the user trusted before (changed certificates only). */
  knownFingerprint: string | null
  /** Names the certificate is for; empty when it could not be read. */
  names: string[]
  issuer: string
  selfSigned: boolean
  /** ISO dates; empty when the certificate could not be read. */
  validFrom: string
  validTo: string
  /** The certificate is not for the address connected to. */
  nameMismatch: boolean
  expired: boolean
}

type CertificateFacts = Omit<RdpCertificatePrompt, 'requestId' | 'host' | 'port' | 'status' | 'knownFingerprint'>

const store = new Store<{ certificates: TrustedRdpCertificate[] }>({
  name: 'rdp-certificates',
  defaults: { certificates: [] },
})

// Shorter than the sidecar's own limit, so the user's silence is always
// answered from here.
const PROMPT_TIMEOUT_MS = 120_000
const DECISIONS = new Set<RdpCertificateDecision>(['trust', 'once', 'reject'])
// The certificate comes from an unverified server: bound what reaches the dialog.
const MAX_NAMES = 8
const MAX_NAME_LENGTH = 128

const prompts = createPromptQueue<Omit<RdpCertificatePrompt, 'requestId'>, RdpCertificateDecision>({
  promptChannel: 'rdp:cert-prompt',
  dismissChannel: 'rdp:cert-dismiss',
  timeoutMs: PROMPT_TIMEOUT_MS,
  logTag: 'rdp-cert',
})

export function hostKeyOf(host: string, port: number): string {
  return `${host.toLowerCase()}:${port}`
}

// Unprintable and direction-changing characters could make a name read as
// something else in the dialog.
function displayName(raw: string): string {
  return raw.replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, MAX_NAME_LENGTH)
}

/** The value of one field of a subject or issuer ("CN=pc\nO=Contoso"). */
function distinguishedField(name: string | undefined, field: string): string | undefined {
  return name?.split('\n').find((line) => line.startsWith(`${field}=`))?.slice(field.length + 1)
}

function certificateNames(cert: X509Certificate): string[] {
  const alternative = (cert.subjectAltName ?? '')
    .split(', ')
    .flatMap((entry) => /^(?:DNS|IP Address):(.+)$/.exec(entry)?.[1] ?? [])
  const common = distinguishedField(cert.subject, 'CN')
  const names = [...(common ? [common] : []), ...alternative].map(displayName).filter(Boolean)
  return [...new Set(names)].slice(0, MAX_NAMES)
}

function matchesHost(cert: X509Certificate, host: string): boolean {
  const matches = isIP(host) ? cert.checkIP(host) : cert.checkHost(host, { subject: 'always' })
  return matches !== undefined
}

function toIsoDate(raw: string): string {
  const time = Date.parse(raw)
  return Number.isNaN(time) ? '' : new Date(time).toISOString()
}

/** Reads the server's own certificate, the first in a PEM chain. */
export function describeCertificate(pem: string, host: string, now = Date.now()): CertificateFacts {
  const match = /-----BEGIN CERTIFICATE-----([\sA-Za-z0-9+/=]+)-----END CERTIFICATE-----/.exec(pem)
  const der = Buffer.from(match?.[1] ?? '', 'base64')
  if (der.length === 0) throw new ValidationError('The server sent no certificate')
  // Same bytes X509Certificate.fingerprint256 hashes, but it also works for a
  // certificate Node refuses to parse.
  const fingerprint = createHash('sha256').update(der).digest('hex').toUpperCase().match(/../g)!.join(':')
  const thumbprint = createHash('sha1').update(der).digest('hex')
  try {
    const cert = new X509Certificate(der)
    const validTo = toIsoDate(cert.validTo)
    return {
      fingerprint,
      thumbprint,
      names: certificateNames(cert),
      issuer: displayName(distinguishedField(cert.issuer, 'CN') ?? distinguishedField(cert.issuer, 'O') ?? ''),
      selfSigned: cert.subject === cert.issuer,
      validFrom: toIsoDate(cert.validFrom),
      validTo,
      nameMismatch: !matchesHost(cert, host),
      expired: validTo !== '' && Date.parse(validTo) < now,
    }
  } catch (err) {
    // The user can still compare the fingerprint, so an odd certificate is
    // shown without its details rather than refused.
    console.error(`[rdp-cert] could not read the certificate of ${host}: ${toMessage(err)}`)
    return { fingerprint, thumbprint, names: [], issuer: '', selfSigned: false, validFrom: '', validTo: '', nameMismatch: false, expired: false }
  }
}

function trustedFingerprint(host: string, port: number): string | null {
  const key = hostKeyOf(host, port)
  return store.get('certificates').find((c) => hostKeyOf(c.host, c.port) === key)?.fingerprint ?? null
}

function saveTrustedCertificate(host: string, port: number, fingerprint: string): void {
  const key = hostKeyOf(host, port)
  const others = store.get('certificates').filter((c) => hostKeyOf(c.host, c.port) !== key)
  store.set('certificates', [...others, { host, port, fingerprint, addedAt: Date.now() }])
}

async function decide(host: string, port: number, pem: string, ended: AbortSignal): Promise<boolean> {
  const facts = describeCertificate(pem, host)
  const knownFingerprint = trustedFingerprint(host, port)
  if (knownFingerprint === facts.fingerprint) return true

  const outcome = await prompts.ask(
    { ...facts, host, port, knownFingerprint, status: knownFingerprint ? 'changed' : 'new' },
    {
      onOpen: (cancel) => ended.addEventListener('abort', cancel, { once: true }),
      cancelled: () => ended.aborted,
    },
  )
  if (!outcome.answered || outcome.value === 'reject') return false
  if (outcome.value === 'trust') saveTrustedCertificate(host, port, facts.fingerprint)
  return true
}

// One decision at a time per host and port, so restoring several tabs to a new
// PC asks once: the others are judged against the outcome.
const turns = new Map<string, Promise<unknown>>()

/**
 * Whether to go on with a server that presented this certificate. Asks the
 * user unless it is the one they trusted; no answer, an ended session or any
 * failure means no.
 */
export async function verifyRdpCertificate(
  asked: Pick<RdpCertificateQuestion, 'host' | 'port' | 'pem'>,
  ended: AbortSignal,
): Promise<boolean> {
  try {
    const { host } = asked
    if (!host || /[\p{C}\p{Z}]/u.test(host)) throw new ValidationError('Invalid host')
    const port = validatePort(asked.port)
    const key = hostKeyOf(host, port)
    const previous = turns.get(key) ?? Promise.resolve()
    const mine = previous.then(() => !ended.aborted && decide(host, port, asked.pem, ended))
    // A failed decision must not fail the ones waiting behind it.
    const settled = mine.catch(() => false)
    turns.set(key, settled)
    void settled.then(() => {
      if (turns.get(key) === settled) turns.delete(key)
    })
    return await mine
  } catch (err) {
    console.error(`[rdp-cert] could not verify the certificate: ${toMessage(err)}`)
    return false
  }
}

export function registerRdpCertificateHandlers(): void {
  ipcMain.handle('rdp:cert-respond', (event, rawRequestId: unknown, rawDecision: unknown) => {
    if (!isUuid(rawRequestId) || !DECISIONS.has(rawDecision as RdpCertificateDecision)) {
      throw new ValidationError('Invalid certificate response')
    }
    const entry = prompts.pendingFor(event.sender.id, rawRequestId)
    // Only the window that was asked may answer; anything else is ignored.
    if (!entry) return
    // Like host keys: accepting waits behind the lock screen.
    if (rawDecision !== 'reject' && !isUnlocked()) throw new AuthError('Unlock noxed to trust a certificate')
    entry.answer(rawDecision as RdpCertificateDecision)
  })
}
