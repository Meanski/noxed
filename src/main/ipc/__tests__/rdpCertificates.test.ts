import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'

const handlers = new Map<string, (...args: unknown[]) => unknown>()
const sent: Array<[string, unknown]> = []
const webContents = Object.assign(new EventEmitter(), {
  id: 7,
  isDestroyed: () => false,
  send: (channel: string, payload: unknown) => sent.push([channel, payload]),
})
let windows: Array<{ isDestroyed: () => boolean; webContents: typeof webContents }> = []

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn)) },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => windows },
}))
const saved = vi.hoisted(() => ({ certificates: [] as Array<Record<string, unknown>> }))
vi.mock('electron-store', () => ({
  default: class MockStore {
    get() { return saved.certificates }
    set(_key: string, value: Array<Record<string, unknown>>) { saved.certificates = value }
  },
}))
const unlocked = vi.hoisted(() => ({ value: true }))
vi.mock('../keychain', () => ({ isUnlocked: () => unlocked.value }))

import { AuthError, ValidationError } from '../errors'
import {
  describeCertificate,
  registerRdpCertificateHandlers,
  verifyRdpCertificate,
  type RdpCertificatePrompt,
} from '../rdpCertificates'

// CN=WIN-PC, signed by itself, 2026-12-29 to 2036-12-26.
const PC = `-----BEGIN CERTIFICATE-----
MIIBdzCCAR2gAwIBAgIUAUMrrZxIYyYMBHP9KGr09VaTC5IwCgYIKoZIzj0EAwIw
ETEPMA0GA1UEAwwGV0lOLVBDMB4XDTI2MTIyOTA5Mjk1MloXDTM2MTIyNjA5Mjk1
MlowETEPMA0GA1UEAwwGV0lOLVBDMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE
bOHx5MopZLh1SU4mn1z1t8vqG0YzAzTRIkQ5SDYJbkKibJVlGrEihzRwAELOZfej
1wStWq3MLXktVW9IiOZV3KNTMFEwHQYDVR0OBBYEFAWYJDUmNYU4lR3uTeqeiKIu
dFecMB8GA1UdIwQYMBaAFAWYJDUmNYU4lR3uTeqeiKIudFecMA8GA1UdEwEB/wQF
MAMBAf8wCgYIKoZIzj0EAwIDSAAwRQIhANEccKxLsXYdGCbw9UYuubaaD+cCF/yQ
QRa2KLFUn+OYAiB2R+XnrKIp8PLvOeaDLhZYH4+bcQJvzs70oGlWyEJmig==
-----END CERTIFICATE-----`
// O=Contoso, CN=pc.contoso.com; also for rds.contoso.com and 10.0.0.5.
const CONTOSO = `-----BEGIN CERTIFICATE-----
MIIB4DCCAYWgAwIBAgIUXIFHKBf+bCOXFDL5fJ4gESjifO4wCgYIKoZIzj0EAwIw
KzEQMA4GA1UECgwHQ29udG9zbzEXMBUGA1UEAwwOcGMuY29udG9zby5jb20wHhcN
MjYxMjI5MDkyOTUyWhcNMzYxMjI2MDkyOTUyWjArMRAwDgYDVQQKDAdDb250b3Nv
MRcwFQYDVQQDDA5wYy5jb250b3NvLmNvbTBZMBMGByqGSM49AgEGCCqGSM49AwEH
A0IABB9p/1LeOm4+tocgv+STzhwSvD8FjgcM27uK7h2RcYVw2LHO8tjLP2LOOpZD
WYNPvhY7eud2fo6iXjzcdpO1vhOjgYYwgYMwHQYDVR0OBBYEFIvi7nqsf3BMybrG
WQ8dS+DcVUKnMB8GA1UdIwQYMBaAFIvi7nqsf3BMybrGWQ8dS+DcVUKnMA8GA1Ud
EwEB/wQFMAMBAf8wMAYDVR0RBCkwJ4IOcGMuY29udG9zby5jb22CD3Jkcy5jb250
b3NvLmNvbYcECgAABTAKBggqhkjOPQQDAgNJADBGAiEAgM/T2yV2VvbH4xnhswhW
F24XAClVkhnzZR6csxRdISkCIQDRDBvHW+bKdxiH5ZJNXkTxydqcGxC/CPU99Hyi
M0kphA==
-----END CERTIFICATE-----`
const PC_SHA256 =
  '60:98:9E:D6:0D:A2:6B:43:B4:5D:20:D6:34:E1:F7:6C:8D:2B:22:57:F7:92:C6:73:15:2E:24:19:83:27:3D:34'
const WITHIN = Date.UTC(2030, 0, 1)

const sender = { sender: { id: 7 } }
const prompts = () => sent.filter(([ch]) => ch === 'rdp:cert-prompt').map(([, p]) => p as RdpCertificatePrompt)
const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
const verify = (pem = PC, host = 'win-pc', ended = new AbortController().signal, port = 3389) =>
  verifyRdpCertificate({ host, port, pem }, ended)

async function respond(decision: unknown, event: unknown = sender, requestId: unknown = prompts().at(-1)?.requestId) {
  return handlers.get('rdp:cert-respond')!(event, requestId, decision)
}

registerRdpCertificateHandlers()

beforeEach(() => {
  sent.length = 0
  saved.certificates = []
  unlocked.value = true
  windows = [{ isDestroyed: () => false, webContents }]
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('describeCertificate', () => {
  it('reads what the dialog shows', () => {
    expect(describeCertificate(PC, 'win-pc', WITHIN)).toEqual({
      fingerprint: PC_SHA256,
      thumbprint: 'ac83a64dc6b097ed603bd838bb8526dbf2e6edef',
      names: ['WIN-PC'],
      issuer: 'WIN-PC',
      selfSigned: true,
      validFrom: '2026-12-29T09:29:52.000Z',
      validTo: '2036-12-26T09:29:52.000Z',
      nameMismatch: false,
      expired: false,
    })
  })

  it('lists every name and checks addresses against them', () => {
    const facts = describeCertificate(CONTOSO, '10.0.0.5', WITHIN)
    expect(facts.names).toEqual(['pc.contoso.com', 'rds.contoso.com', '10.0.0.5'])
    expect(facts.nameMismatch).toBe(false)
    expect(describeCertificate(CONTOSO, 'RDS.contoso.com', WITHIN).nameMismatch).toBe(false)
    expect(describeCertificate(CONTOSO, '10.0.0.6', WITHIN).nameMismatch).toBe(true)
    expect(describeCertificate(CONTOSO, 'evil.example', WITHIN).nameMismatch).toBe(true)
  })

  it('takes the first certificate of a chain, which is the server\'s own', () => {
    expect(describeCertificate(`${PC}\n${CONTOSO}`, 'win-pc', WITHIN).fingerprint).toBe(PC_SHA256)
  })

  it('notices an expired certificate', () => {
    expect(describeCertificate(PC, 'win-pc', Date.UTC(2037, 0, 1)).expired).toBe(true)
  })

  it('still fingerprints a certificate it cannot read', () => {
    const odd = '-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----'
    expect(describeCertificate(odd, 'win-pc')).toMatchObject({ names: [], fingerprint: expect.stringMatching(/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/) })
  })

  it('refuses something that is no certificate at all', () => {
    expect(() => describeCertificate('hello', 'win-pc')).toThrow(ValidationError)
  })
})

describe('verifyRdpCertificate', () => {
  it('asks on first use, remembers a trusted certificate and stays silent after', async () => {
    const result = verify()
    await settle()
    expect(prompts()[0]).toMatchObject({ status: 'new', host: 'win-pc', port: 3389, fingerprint: PC_SHA256, knownFingerprint: null })
    await respond('trust')
    expect(await result).toBe(true)
    expect(await verify(PC, 'WIN-PC')).toBe(true)
    expect(prompts()).toHaveLength(1)
  })

  it('remembers per host and port', async () => {
    saved.certificates = [{ host: 'win-pc', port: 3389, fingerprint: PC_SHA256, addedAt: 1 }]
    const result = verify(PC, 'win-pc', undefined, 3390)
    await settle()
    expect(prompts()[0]).toMatchObject({ status: 'new', port: 3390 })
    await respond('reject')
    expect(await result).toBe(false)
  })

  it('warns when the certificate changed and replaces the old one only when told to', async () => {
    saved.certificates = [{ host: 'win-pc', port: 3389, fingerprint: PC_SHA256, addedAt: 1 }]
    const once = verify(CONTOSO)
    await settle()
    expect(prompts()[0]).toMatchObject({ status: 'changed', knownFingerprint: PC_SHA256 })
    await respond('once')
    expect(await once).toBe(true)
    expect(saved.certificates[0].fingerprint).toBe(PC_SHA256)

    const replaced = verify(CONTOSO)
    await settle()
    await respond('trust')
    expect(await replaced).toBe(true)
    expect(saved.certificates).toHaveLength(1)
    expect(saved.certificates[0].fingerprint).not.toBe(PC_SHA256)
  })

  it('asks once for several connections to the same new PC', async () => {
    const results = [verify(), verify(), verify()]
    await settle()
    await respond('trust')
    expect(await Promise.all(results)).toEqual([true, true, true])
    expect(prompts()).toHaveLength(1)
  })

  it('refuses after two minutes without an answer', async () => {
    vi.useFakeTimers()
    const result = verify()
    await vi.advanceTimersByTimeAsync(120_000)
    expect(await result).toBe(false)
    expect(sent.at(-1)).toEqual(['rdp:cert-dismiss', prompts()[0].requestId])
  })

  it('withdraws the prompt when the session ends, and a late answer saves nothing', async () => {
    const session = new AbortController()
    const result = verify(PC, 'win-pc', session.signal)
    await settle()
    session.abort()
    expect(await result).toBe(false)
    expect(sent.at(-1)).toEqual(['rdp:cert-dismiss', prompts()[0].requestId])
    await respond('trust')
    expect(saved.certificates).toEqual([])
  })

  it('refuses when there is no window to ask in', async () => {
    windows = []
    expect(await verify()).toBe(false)
  })

  it.each([
    ['a host with control characters', { host: 'pc\n', port: 3389, pem: PC }],
    ['an empty host', { host: '', port: 3389, pem: PC }],
    ['an impossible port', { host: 'pc', port: 0, pem: PC }],
    ['no certificate', { host: 'pc', port: 3389, pem: 'nonsense' }],
  ])('refuses %s without asking', async (_label, asked) => {
    expect(await verifyRdpCertificate(asked, new AbortController().signal)).toBe(false)
    expect(prompts()).toHaveLength(0)
  })
})

describe('rdp:cert-respond', () => {
  it('validates its arguments', async () => {
    await expect(respond('trust', sender, 'not-a-uuid')).rejects.toThrow(ValidationError)
    await expect(respond('yes', sender, '3f2b8c1e-0000-4000-8000-000000000000')).rejects.toThrow(ValidationError)
  })

  it('ignores a window that was not asked', async () => {
    const result = verify()
    await settle()
    await respond('trust', { sender: { id: 8 } })
    expect(saved.certificates).toEqual([])
    await respond('reject')
    expect(await result).toBe(false)
  })

  it('needs the app unlocked to accept, but not to refuse', async () => {
    unlocked.value = false
    const result = verify()
    await settle()
    await expect(respond('trust')).rejects.toThrow(AuthError)
    await expect(respond('once')).rejects.toThrow(AuthError)
    await respond('reject')
    expect(await result).toBe(false)
  })
})
