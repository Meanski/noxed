import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { fakeHome } = vi.hoisted(() => {
  const { mkdtempSync: mk } = require('node:fs') as typeof import('node:fs')
  const { tmpdir } = require('node:os') as typeof import('node:os')
  const { join: j } = require('node:path') as typeof import('node:path')
  return { fakeHome: mk(j(tmpdir(), 'noxed-install-home-')) }
})
vi.mock('node:os', async (orig) => ({ ...(await orig<typeof import('node:os')>()), homedir: () => fakeHome }))

const pool = vi.hoisted(() => ({
  client: { sftp: vi.fn() },
  dispose: vi.fn(),
}))
vi.mock('../sshPool', () => ({
  acquireSessionClient: vi.fn(async () => ({ client: pool.client, dispose: pool.dispose })),
  validateSshSessionId: (id: unknown) => {
    if (id !== 's1') throw new Error('Connection not found')
    return id
  },
}))
vi.mock('../sessions', () => ({ getSessionById: () => ({ id: 's1', label: 'Prod', host: 'prod.example.com' }) }))

import { addAuthorizedKey, installPublicKey } from '../sshKeyInstall'
import { parsePublicKeyLine } from '../sshKeyFormat'
import { acquireSessionClient } from '../sshPool'
import { ConnectionError, ValidationError } from '../errors'
import type { SFTPWrapper } from 'ssh2'

const KEY_LINE = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIDWOXxwOmCYxtJnfHyA3y6beZZ4f+lv0N+bfuzNr97Bp me@host'
const OTHER_LINE = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIONbAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA other@host'
const key = parsePublicKeyLine(KEY_LINE)!

type Cb = (err: (Error & { code?: number }) | null, value?: unknown) => void

// An in-memory SFTP server rooted at the login user's home.
class FakeSftp {
  dirs = new Map<string, number>()
  files = new Map<string, { data: string; mode: number }>()
  ops: string[] = []
  failWith: Partial<Record<string, string>> = {}
  ended = false

  private fail(op: string, cb: Cb): boolean {
    const message = this.failWith[op]
    if (!message) return false
    cb(Object.assign(new Error(message), { code: 3 }))
    return true
  }

  stat(path: string, cb: Cb) {
    if (this.dirs.has(path)) return cb(null, { mode: 0o040000 | this.dirs.get(path)!, size: 0 })
    const file = this.files.get(path)
    if (file) return cb(null, { mode: 0o100000 | file.mode, size: Buffer.byteLength(file.data) })
    cb(Object.assign(new Error('No such file'), { code: 2 }))
  }

  mkdir(path: string, attrs: { mode: number }, cb: Cb) {
    this.ops.push(`mkdir ${path} ${attrs.mode.toString(8)}`)
    if (this.fail('mkdir', cb)) return
    this.dirs.set(path, attrs.mode & 0o755)
    cb(null)
  }

  chmod(path: string, mode: number, cb: Cb) {
    this.ops.push(`chmod ${path} ${mode.toString(8)}`)
    if (this.dirs.has(path)) this.dirs.set(path, mode)
    const file = this.files.get(path)
    if (file) file.mode = mode
    cb(null)
  }

  readFile(path: string, cb: Cb) {
    cb(null, Buffer.from(this.files.get(path)!.data))
  }

  writeFile(path: string, data: string, opts: { flag: string; mode: number }, cb: Cb) {
    this.ops.push(`write ${path} ${opts.flag}`)
    if (opts.flag === 'wx' && this.files.has(path)) return cb(new Error('exists'))
    this.files.set(path, { data, mode: opts.mode & 0o644 })
    cb(null)
  }

  appendFile(path: string, data: string, cb: Cb) {
    this.ops.push(`append ${path}`)
    if (this.fail('append', cb)) return
    this.files.get(path)!.data += data
    cb(null)
  }

  end() {
    this.ended = true
  }
}

let sftp: FakeSftp
const asWrapper = (fake: FakeSftp) => fake as unknown as SFTPWrapper

beforeEach(() => {
  sftp = new FakeSftp()
  pool.dispose.mockClear()
  pool.client.sftp.mockImplementation((cb: Cb) => cb(null, sftp))
  vi.mocked(acquireSessionClient).mockClear()
})

afterAll(() => rmSync(fakeHome, { recursive: true, force: true }))

describe('addAuthorizedKey', () => {
  it('creates ~/.ssh (700) and authorized_keys (600) when missing', async () => {
    expect(await addAuthorizedKey(asWrapper(sftp), key)).toBe('installed')
    expect(sftp.dirs.get('.ssh')).toBe(0o700)
    expect(sftp.files.get('.ssh/authorized_keys')).toEqual({ data: `${KEY_LINE}\n`, mode: 0o600 })
    expect(sftp.ops).toContain('write .ssh/authorized_keys wx')
  })

  it('appends to an existing file without rewriting what is there', async () => {
    sftp.dirs.set('.ssh', 0o700)
    sftp.files.set('.ssh/authorized_keys', { data: OTHER_LINE, mode: 0o600 })
    expect(await addAuthorizedKey(asWrapper(sftp), key)).toBe('installed')
    expect(sftp.files.get('.ssh/authorized_keys')!.data).toBe(`${OTHER_LINE}\n${KEY_LINE}\n`)
    expect(sftp.ops).toEqual(['append .ssh/authorized_keys'])
  })

  it('leaves the file alone when the key is already there', async () => {
    sftp.dirs.set('.ssh', 0o700)
    sftp.files.set('.ssh/authorized_keys', { data: `no-pty ${KEY_LINE.replace('me@host', 'old')}\n`, mode: 0o600 })
    expect(await addAuthorizedKey(asWrapper(sftp), key)).toBe('already-present')
    expect(sftp.ops).toEqual([])
  })

  it('refuses when ~/.ssh is a file', async () => {
    sftp.files.set('.ssh', { data: '', mode: 0o644 })
    await expect(addAuthorizedKey(asWrapper(sftp), key)).rejects.toThrow('not a directory')
  })

  it('names the step that failed', async () => {
    sftp.failWith.mkdir = 'Permission denied'
    await expect(addAuthorizedKey(asWrapper(sftp), key)).rejects.toThrow('Could not create ~/.ssh on the server: Permission denied')
    await expect(addAuthorizedKey(asWrapper(sftp), key)).rejects.toBeInstanceOf(ConnectionError)
  })
})

describe('installPublicKey', () => {
  const pubPath = join(fakeHome, '.ssh', 'work.pub')

  beforeEach(() => {
    mkdirSync(join(fakeHome, '.ssh'), { recursive: true })
    writeFileSync(pubPath, `${KEY_LINE}\n`)
    writeFileSync(join(fakeHome, '.ssh', 'work'), '-----BEGIN OPENSSH PRIVATE KEY-----\n')
    writeFileSync(join(fakeHome, 'elsewhere.pub'), `${KEY_LINE}\n`)
  })

  it('installs over the shared connection and lets go of the lease and channel', async () => {
    await expect(installPublicKey('s1', pubPath)).resolves.toEqual({ status: 'installed', host: 'Prod' })
    expect(acquireSessionClient).toHaveBeenCalledWith('s1')
    expect(sftp.files.get('.ssh/authorized_keys')!.data).toBe(`${KEY_LINE}\n`)
    expect(sftp.ended).toBe(true)
    expect(pool.dispose).toHaveBeenCalledTimes(1)
  })

  it('releases the lease when the remote write fails', async () => {
    sftp.dirs.set('.ssh', 0o700)
    sftp.files.set('.ssh/authorized_keys', { data: '', mode: 0o600 })
    sftp.failWith.append = 'Disk full'
    await expect(installPublicKey('s1', pubPath)).rejects.toThrow('Disk full')
    expect(sftp.ended).toBe(true)
    expect(pool.dispose).toHaveBeenCalledTimes(1)
  })

  it('only reads .pub files from the key folders, before connecting', async () => {
    await expect(installPublicKey('s1', join(fakeHome, '.ssh', 'work'))).rejects.toThrow(ValidationError)
    await expect(installPublicKey('s1', join(fakeHome, 'elsewhere.pub'))).rejects.toThrow('allowed directory')
    await expect(installPublicKey('s1', 42)).rejects.toThrow(ValidationError)
    expect(acquireSessionClient).not.toHaveBeenCalled()
  })

  it('refuses a .pub file that holds no public key', async () => {
    writeFileSync(join(fakeHome, '.ssh', 'bogus.pub'), 'hello\n')
    await expect(installPublicKey('s1', join(fakeHome, '.ssh', 'bogus.pub'))).rejects.toThrow('does not contain an OpenSSH public key')
  })

  it('validates the connection id', async () => {
    await expect(installPublicKey('nope', pubPath)).rejects.toThrow('not found')
  })
})
