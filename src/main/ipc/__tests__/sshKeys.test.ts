import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { utils } from 'ssh2'

// A throwaway home directory, so keys are generated into a real ~/.ssh.
const { fakeHome, outside } = vi.hoisted(() => {
  const { mkdtempSync: mk } = require('node:fs') as typeof import('node:fs')
  const { tmpdir } = require('node:os') as typeof import('node:os')
  const { join: j } = require('node:path') as typeof import('node:path')
  return { fakeHome: mk(j(tmpdir(), 'noxed-keys-home-')), outside: mk(j(tmpdir(), 'noxed-keys-outside-')) }
})
vi.mock('node:os', async (orig) => ({ ...(await orig<typeof import('node:os')>()), homedir: () => fakeHome }))

const handlers = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>())
vi.mock('electron', () => ({ ipcMain: { handle: (ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn) } }))
const unlocked = vi.hoisted(() => ({ value: true }))
vi.mock('../keychain', () => ({ isUnlocked: () => unlocked.value }))
const installPublicKey = vi.hoisted(() => vi.fn(async () => ({ status: 'installed', host: 'prod' })))
vi.mock('../sshKeyInstall', () => ({ installPublicKey }))

import { generateKey, generatePair, listKeys, registerSshKeyHandlers, validateGenerateRequest } from '../sshKeys'
import { AuthError, ValidationError } from '../errors'
import { isWholeEd25519Line } from '../sshKeyFormat'
import { ed25519Pair } from './ed25519Pair'

const sshDir = join(fakeHome, '.ssh')
const isPosix = process.platform !== 'win32'

beforeEach(() => {
  unlocked.value = true
  rmSync(sshDir, { recursive: true, force: true })
})

afterAll(() => {
  rmSync(fakeHome, { recursive: true, force: true })
  rmSync(outside, { recursive: true, force: true })
})

describe('validateGenerateRequest', () => {
  it('defaults to ed25519 and a user@host comment', () => {
    const request = validateGenerateRequest({ name: 'work' })
    expect(request.type).toBe('ed25519')
    expect(request.passphrase).toBe('')
    expect(request.comment).toMatch(/^.+@.+$/)
  })

  it('refuses bad names, types and payloads', () => {
    expect(() => validateGenerateRequest({ name: '../x' })).toThrow(ValidationError)
    expect(() => validateGenerateRequest({ name: 'x', type: 'dsa' })).toThrow('ed25519 or rsa')
    expect(() => validateGenerateRequest(null)).toThrow(ValidationError)
  })
})

describe('generatePair', () => {
  const request = { name: 'k', type: 'ed25519' as const, passphrase: '', comment: 'c' }
  const line = (keyBytes: number) => {
    const name = Buffer.from('ssh-ed25519')
    const u32 = (n: number) => Buffer.from([0, 0, 0, n])
    return `ssh-ed25519 ${Buffer.concat([u32(name.length), name, u32(keyBytes), Buffer.alloc(keyBytes, 7)]).toString('base64')} c`
  }

  it('makes another pair when the public key lost its leading zero bytes', async () => {
    const pairs = [31, 30, 32].map(n => ({ private: `private ${n}`, public: line(n) }))
    const pair = await generatePair(request, async () => pairs.shift()!)
    expect(pair.private).toBe('private 32')
  })

  it('gives up instead of saving a broken pair', async () => {
    await expect(generatePair(request, async () => ({ private: 'p', public: line(31) }))).rejects.toThrow('incomplete')
  })

  it('never hands out a pair that cannot be read back', async () => {
    for (let i = 0; i < 600; i++) {
      const pair = await generatePair(request)
      expect(isWholeEd25519Line(pair.public)).toBe(true)
      expect(utils.parseKey(pair.private)).not.toBeInstanceOf(Error)
    }
  })
})

describe('generateKey', () => {
  it('writes an ed25519 pair that ssh2 parses back, with OpenSSH permissions', async () => {
    const info = await generateKey({ name: 'work', type: 'ed25519', passphrase: '', comment: 'me@laptop' })
    const privateText = readFileSync(join(sshDir, 'work'), 'utf8')
    const publicText = readFileSync(join(sshDir, 'work.pub'), 'utf8')
    expect(privateText).toMatch(/^-----BEGIN OPENSSH PRIVATE KEY-----/)
    expect(publicText).toMatch(/^ssh-ed25519 \S+ me@laptop\n$/)

    const parsedPrivate = utils.parseKey(privateText)
    const parsedPublic = utils.parseKey(publicText)
    if (parsedPrivate instanceof Error || parsedPublic instanceof Error) throw new Error('key did not parse')
    expect(parsedPrivate.isPrivateKey()).toBe(true)
    expect(parsedPrivate.getPublicSSH().equals(parsedPublic.getPublicSSH())).toBe(true)

    expect(info).toMatchObject({
      name: 'work', type: 'ssh-ed25519', bits: 256, comment: 'me@laptop', encrypted: false,
      privateKeyPath: join(sshDir, 'work'), publicKeyPath: join(sshDir, 'work.pub'),
    })
    expect(info.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}$/)
    expect(info).not.toHaveProperty('private')
    if (isPosix) {
      expect(statSync(join(sshDir, 'work')).mode & 0o777).toBe(0o600)
      expect(statSync(join(sshDir, 'work.pub')).mode & 0o777).toBe(0o644)
      expect(statSync(sshDir).mode & 0o777).toBe(0o700)
    }
  })

  it('encrypts with a passphrase so the key only parses with it', async () => {
    const info = await generateKey({ name: 'locked', type: 'ed25519', passphrase: 'correct horse', comment: 'c' })
    const privateText = readFileSync(join(sshDir, 'locked'), 'utf8')
    expect(utils.parseKey(privateText)).toBeInstanceOf(Error)
    const parsed = utils.parseKey(privateText, 'correct horse')
    expect(parsed instanceof Error ? parsed.message : parsed.type).toBe('ssh-ed25519')
    expect(info.encrypted).toBe(true)
  })

  it('makes 4096-bit RSA keys', async () => {
    const info = await generateKey({ name: 'legacy', type: 'rsa', passphrase: '', comment: 'r' })
    expect(info).toMatchObject({ type: 'ssh-rsa', bits: 4096 })
    const parsed = utils.parseKey(readFileSync(join(sshDir, 'legacy'), 'utf8'))
    expect(parsed instanceof Error ? parsed.message : parsed.type).toBe('ssh-rsa')
  }, 30_000)

  it('never overwrites an existing private or public key file', async () => {
    mkdirSync(sshDir, { mode: 0o700 })
    writeFileSync(join(sshDir, 'taken'), 'ORIGINAL')
    await expect(generateKey({ name: 'taken', type: 'ed25519', passphrase: '', comment: 'c' })).rejects.toThrow('already exists')
    expect(readFileSync(join(sshDir, 'taken'), 'utf8')).toBe('ORIGINAL')

    writeFileSync(join(sshDir, 'half.pub'), 'ORIGINAL PUB')
    await expect(generateKey({ name: 'half', type: 'ed25519', passphrase: '', comment: 'c' })).rejects.toThrow('already exists')
    expect(readFileSync(join(sshDir, 'half.pub'), 'utf8')).toBe('ORIGINAL PUB')
    expect(existsSync(join(sshDir, 'half'))).toBe(false)
  })

  it.skipIf(!isPosix)('refuses a name taken by a symlink, even a dangling one', async () => {
    mkdirSync(sshDir, { mode: 0o700 })
    symlinkSync(join(outside, 'target'), join(sshDir, 'link'))
    await expect(generateKey({ name: 'link', type: 'ed25519', passphrase: '', comment: 'c' })).rejects.toThrow('already exists')
    expect(existsSync(join(outside, 'target'))).toBe(false)
  })
})

describe('listKeys', () => {
  it('returns an empty list when ~/.ssh does not exist', async () => {
    expect(await listKeys()).toEqual([])
  })

  it('lists pairs, lone private keys and lone public keys, skipping non-key files', async () => {
    await generateKey({ name: 'a_pair', type: 'ed25519', passphrase: '', comment: 'pair@host' })
    await generateKey({ name: 'b_locked', type: 'ed25519', passphrase: 'secret1', comment: 'locked@host' })
    rmSync(join(sshDir, 'b_locked.pub'))
    const lonePublic = ed25519Pair({ comment: 'pub@host' }).public
    writeFileSync(join(sshDir, 'c_pubonly.pub'), `${lonePublic}\n`)
    writeFileSync(join(sshDir, 'config'), 'Host *\n')
    writeFileSync(join(sshDir, 'known_hosts'), 'example.com ssh-ed25519 AAAA\n')
    writeFileSync(join(sshDir, 'notes.txt'), 'hello')
    if (isPosix) {
      writeFileSync(join(outside, 'escaped'), lonePublic)
      symlinkSync(join(outside, 'escaped'), join(sshDir, 'd_escape.pub'))
    }

    const keys = await listKeys()
    expect(keys.map((k) => k.name)).toEqual(['a_pair', 'b_locked', 'c_pubonly'])
    expect(keys[0]).toMatchObject({ type: 'ssh-ed25519', comment: 'pair@host', encrypted: false })
    expect(keys[0].publicKeyPath).toBe(join(sshDir, 'a_pair.pub'))
    // The encrypted key's comment is sealed, but its type and fingerprint are not.
    expect(keys[1]).toMatchObject({ type: 'ssh-ed25519', bits: 256, encrypted: true, publicKeyPath: null })
    expect(keys[1].fingerprint).toMatch(/^SHA256:/)
    expect(keys[2]).toMatchObject({ comment: 'pub@host', encrypted: null, privateKeyPath: null })
  })
})

describe('handlers', () => {
  registerSshKeyHandlers()
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args)

  it('keeps every key operation behind the lock screen', () => {
    unlocked.value = false
    expect(() => call('sshkeys:list')).toThrow(AuthError)
    expect(() => call('sshkeys:generate', { name: 'x' })).toThrow(AuthError)
    expect(() => call('sshkeys:install', 's1', '/k.pub')).toThrow(AuthError)
    expect(installPublicKey).not.toHaveBeenCalled()
  })

  it('validates generate requests before touching the disk', () => {
    expect(() => call('sshkeys:generate', { name: '../../etc/passwd' })).toThrow(ValidationError)
    expect(existsSync(sshDir)).toBe(false)
  })

  it('passes install requests through to the installer, which validates them', async () => {
    await expect(call('sshkeys:install', 's1', '/k.pub')).resolves.toEqual({ status: 'installed', host: 'prod' })
    expect(installPublicKey).toHaveBeenCalledWith('s1', '/k.pub')
  })

  it('returns the default comment', () => {
    expect(call('sshkeys:defaultComment')).toMatch(/@/)
  })
})
