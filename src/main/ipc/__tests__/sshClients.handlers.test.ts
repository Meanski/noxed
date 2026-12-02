import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'node:events'

interface FakeSshClient extends EventEmitter {
  connectConfig: Record<string, unknown>
  forwardOutCalls: Array<{ destHost: string; destPort: number }>
  end: ReturnType<typeof vi.fn>
  setNoDelay: ReturnType<typeof vi.fn>
  connect: (config: unknown) => void
  forwardOut: (srcIp: string, srcPort: number, destHost: string, destPort: number, cb: (err: Error | null, stream?: unknown) => void) => void
}

const { fakeSsh } = vi.hoisted(() => ({
  fakeSsh: {
    clients: [] as unknown[],
    connectImpl: null as null | ((client: unknown) => void),
    forwardOutImpl: null as null | ((destHost: string, destPort: number, cb: (err: Error | null, stream?: unknown) => void) => void),
  },
}))

vi.mock('ssh2', async () => {
  const { EventEmitter } = await import('node:events')

  class FakeClient extends EventEmitter {
    connectConfig: Record<string, unknown> = {}
    forwardOutCalls: Array<{ destHost: string; destPort: number }> = []
    end = vi.fn()
    setNoDelay = vi.fn()

    constructor() {
      super()
      fakeSsh.clients.push(this)
    }

    connect(config: Record<string, unknown>): void {
      this.connectConfig = config
      fakeSsh.connectImpl?.(this)
    }

    forwardOut(_srcIp: string, _srcPort: number, destHost: string, destPort: number, cb: (err: Error | null, stream?: unknown) => void): void {
      this.forwardOutCalls.push({ destHost, destPort })
      fakeSsh.forwardOutImpl?.(destHost, destPort, cb)
    }
  }

  return { Client: FakeClient, utils: { parseKey: vi.fn() }, OpenSSHAgent: class { constructor(public socketPath: string) {} getIdentities(cb: (err?: Error) => void) { cb() } sign() { return true } getStream(cb: (err?: Error) => void) { cb() } } }
})

// No window to show a login prompt in, so any question for the user ends as cancelled.
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
}))
vi.mock('../sessions', () => ({
  getSessionById: vi.fn(),
}))
vi.mock('../keychain', () => ({
  getCredential: vi.fn(),
  isUnlocked: vi.fn(),
}))
vi.mock('../security', () => ({
  isAllowedKeyPath: vi.fn(),
}))
vi.mock('../settings', () => ({
  getStoredSettings: vi.fn(),
}))
vi.mock('node:fs', () => ({
  readFileSync: vi.fn(),
  statSync: vi.fn(),
}))
vi.mock('node:os', async (orig) => ({ ...(await orig<typeof import('node:os')>()), homedir: () => '/home/me' }))

import { readFileSync, statSync } from 'node:fs'
import { Client, utils } from 'ssh2'
import {
  agentForwardOptions,
  defaultAuthMethods,
  localAgent,
  localAgentPath,
  parseKeepaliveIntervalMs,
  sshConnectOptions,
  connectRawClient,
  openJumpSocket,
  credentialsForSession,
  connectSessionClient,
} from '../sshClients'
import { getSessionById } from '../sessions'
import type { Session } from '../sessions'
import { getCredential, isUnlocked } from '../keychain'
import { isAllowedKeyPath } from '../security'
import { getStoredSettings } from '../settings'
import { AuthCancelledError, AuthError, AuthRejectedError, ConnectionError, NotFoundError, ValidationError } from '../errors'

function session(overrides: Partial<Session> = {}): Session {
  return {
    id: 's1',
    label: 'Prod Web',
    host: 'web.example.com',
    port: 22,
    username: 'deploy',
    authType: 'password',
    createdAt: 0,
    ...overrides,
  }
}

function lastClient(): FakeSshClient {
  const client = fakeSsh.clients.at(-1) as FakeSshClient | undefined
  if (!client) throw new Error('no ssh client created')
  return client
}

beforeEach(() => {
  fakeSsh.clients.length = 0
  fakeSsh.connectImpl = (client) => {
    queueMicrotask(() => (client as FakeSshClient).emit('ready'))
  }
  fakeSsh.forwardOutImpl = (destHost, destPort, cb) => {
    cb(null, { tunnelTo: `${destHost}:${destPort}` })
  }
  vi.mocked(getStoredSettings).mockReturnValue({} as never)
  vi.mocked(isUnlocked).mockReturnValue(true)
  vi.mocked(getCredential).mockResolvedValue('secret-pw')
  vi.mocked(isAllowedKeyPath).mockReturnValue({ ok: true, resolved: '/home/me/.ssh/id_ed25519' })
  vi.mocked(readFileSync).mockReturnValue('PRIVATE KEY DATA')
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('parseKeepaliveIntervalMs', () => {
  it('maps each setting to its interval, defaulting to 30s', () => {
    expect(parseKeepaliveIntervalMs('Off')).toBe(0)
    expect(parseKeepaliveIntervalMs('15 seconds')).toBe(15_000)
    expect(parseKeepaliveIntervalMs('60 seconds')).toBe(60_000)
    expect(parseKeepaliveIntervalMs('30 seconds')).toBe(30_000)
    expect(parseKeepaliveIntervalMs(undefined)).toBe(30_000)
  })
})

describe('sshConnectOptions', () => {
  it('applies the stored keepalive setting over the defaults', () => {
    vi.mocked(getStoredSettings).mockReturnValue({ sshKeepalive: '15 seconds' } as never)
    const opts = sshConnectOptions()
    expect(opts.keepaliveInterval).toBe(15_000)
    expect(opts.readyTimeout).toBe(30_000)
    expect(opts.keepaliveCountMax).toBe(4)
  })
})

describe('connectRawClient', () => {
  it('resolves once the client is ready and disables Nagle', async () => {
    const client = await connectRawClient({ host: 'h', port: 2222, username: 'u', password: 'pw' }) as unknown as FakeSshClient
    expect(client.setNoDelay).toHaveBeenCalledWith(true)
    expect(client.connectConfig).toMatchObject({
      host: 'h',
      port: 2222,
      username: 'u',
      password: 'pw',
      tryKeyboard: true,
    })
    expect(client.connectConfig.algorithms).toBeTruthy()
  })

  it('falls back to the agent and default keys only when given no secret', async () => {
    const saved = process.env.SSH_AUTH_SOCK
    process.env.SSH_AUTH_SOCK = '/tmp/agent.sock'
    try {
      const bare = await connectRawClient({ host: 'h', port: 22, username: 'u' }) as unknown as FakeSshClient
      expect(bare.connectConfig.authHandler).toEqual(expect.arrayContaining([{ type: 'agent', username: 'u', agent: expect.objectContaining({ socketPath: '/tmp/agent.sock' }) }]))
      const withPassword = await connectRawClient({ host: 'h', port: 22, username: 'u', password: 'pw' }) as unknown as FakeSshClient
      expect(withPassword.connectConfig.authHandler).toBeUndefined()
    } finally {
      if (saved === undefined) delete process.env.SSH_AUTH_SOCK
      else process.env.SSH_AUTH_SOCK = saved
    }
  })

  it('rejects with a ConnectionError when the connection fails', async () => {
    fakeSsh.connectImpl = (client) => {
      queueMicrotask(() => (client as FakeSshClient).emit('error', new Error('ECONNREFUSED')))
    }
    await expect(connectRawClient({ host: 'h', port: 22, username: 'u' }))
      .rejects.toThrow(ConnectionError)
  })

  it('rejects with an AuthRejectedError when the server refuses the login', async () => {
    fakeSsh.connectImpl = (client) => {
      const err = Object.assign(new Error('All configured authentication methods failed'), { level: 'client-authentication' })
      queueMicrotask(() => (client as FakeSshClient).emit('error', err))
    }
    await expect(connectRawClient({ host: 'h', port: 22, username: 'u' }))
      .rejects.toBeInstanceOf(AuthRejectedError)
  })

  it('ignores errors after the connection has settled', async () => {
    const client = await connectRawClient({ host: 'h', port: 22, username: 'u' }) as unknown as FakeSshClient
    expect(() => client.emit('error', new Error('late failure'))).not.toThrow()
  })

  it('answers hidden password prompts with the password', async () => {
    fakeSsh.connectImpl = null
    const pending = connectRawClient({ host: 'h', port: 22, username: 'u', password: 'pw' })
    const client = lastClient()
    const finish = vi.fn()
    client.emit('keyboard-interactive', '', '', '', [{ prompt: 'Password: ', echo: false }, { prompt: 'Retype password: ', echo: false }], finish)
    expect(finish).toHaveBeenCalledWith(['pw', 'pw'])
    client.emit('ready')
    await expect(pending).resolves.toBeTruthy()
  })

  it('replies to an empty prompt round with no answers', async () => {
    fakeSsh.connectImpl = null
    const pending = connectRawClient({ host: 'h', port: 22, username: 'u', password: 'pw' })
    const client = lastClient()
    const finish = vi.fn()
    client.emit('keyboard-interactive', '', '', '', [], finish)
    expect(finish).toHaveBeenCalledWith([])
    client.emit('ready')
    await pending
  })

  it('asks the user instead of sending the password to a verification-code prompt', async () => {
    fakeSsh.connectImpl = null
    const pending = connectRawClient({ host: 'h', port: 22, username: 'u', password: 'pw' })
    const client = lastClient()
    const finish = vi.fn()
    client.emit('keyboard-interactive', '', '', '', [{ prompt: 'Verification code:', echo: false }], finish)
    // With nowhere to show the prompt the login is cancelled, not failed.
    await expect(pending).rejects.toBeInstanceOf(AuthCancelledError)
    expect(finish).not.toHaveBeenCalled()
    expect(client.end).toHaveBeenCalled()
  })

  it('treats echoed prompts as something other than a password', async () => {
    fakeSsh.connectImpl = null
    const pending = connectRawClient({ host: 'h', port: 22, username: 'u', password: 'pw' })
    const client = lastClient()
    const finish = vi.fn()
    client.emit('keyboard-interactive', '', '', '', [{ prompt: 'Password: ', echo: false }, { prompt: 'Duo passcode or option (1-3):', echo: true }], finish)
    await expect(pending).rejects.toBeInstanceOf(AuthCancelledError)
    expect(finish).not.toHaveBeenCalled()
  })

  it('asks the user rather than sending an empty answer when no password is saved', async () => {
    fakeSsh.connectImpl = null
    const pending = connectRawClient({ host: 'h', port: 22, username: 'u' })
    const client = lastClient()
    const finish = vi.fn()
    client.emit('keyboard-interactive', '', '', '', [{ prompt: 'Password:', echo: false }], finish)
    await expect(pending).rejects.toBeInstanceOf(AuthCancelledError)
    expect(finish).not.toHaveBeenCalled()
  })
})

describe('openJumpSocket', () => {
  it('resolves with the forwarded stream', async () => {
    const via = new Client() as unknown as FakeSshClient
    const sock = await openJumpSocket(via as never, 'inner.example.com', 2200)
    expect(sock).toEqual({ tunnelTo: 'inner.example.com:2200' })
    expect(via.forwardOutCalls).toEqual([{ destHost: 'inner.example.com', destPort: 2200 }])
  })

  it('rejects with a ConnectionError naming the unreachable destination', async () => {
    fakeSsh.forwardOutImpl = (_h, _p, cb) => cb(new Error('administratively prohibited'))
    const via = new Client() as unknown as FakeSshClient
    await expect(openJumpSocket(via as never, 'inner.example.com', 2200))
      .rejects.toThrow('Jump host could not reach inner.example.com:2200: administratively prohibited')
  })
})

describe('credentialsForSession', () => {
  it('rejects key auth without a configured key file', async () => {
    await expect(credentialsForSession(session({ authType: 'key' })))
      .rejects.toThrow(ValidationError)
    await expect(credentialsForSession(session({ authType: 'key' })))
      .rejects.toThrow('Prod Web: key authentication selected but no key file configured')
  })

  it('rejects key paths outside the allowlist with the checker\'s reason', async () => {
    vi.mocked(isAllowedKeyPath).mockReturnValue({ ok: false, reason: 'Key file is outside your home directory' })
    await expect(credentialsForSession(session({ authType: 'key', keyPath: '/etc/shadow' })))
      .rejects.toThrow('Key file is outside your home directory')
  })

  it('reads the private key from the resolved allowlisted path', async () => {
    const creds = await credentialsForSession(session({ authType: 'key', keyPath: '~/.ssh/id_ed25519' }))
    expect(isAllowedKeyPath).toHaveBeenCalledWith('~/.ssh/id_ed25519')
    expect(readFileSync).toHaveBeenCalledWith('/home/me/.ssh/id_ed25519', 'utf-8')
    expect(creds).toEqual({ privateKey: 'PRIVATE KEY DATA' })
  })

  it('rejects password auth while the app is locked', async () => {
    vi.mocked(isUnlocked).mockReturnValue(false)
    await expect(credentialsForSession(session())).rejects.toThrow(AuthError)
    expect(getCredential).not.toHaveBeenCalled()
  })

  it('rejects when no password is stored for the session', async () => {
    vi.mocked(getCredential).mockResolvedValue(null)
    await expect(credentialsForSession(session())).rejects.toThrow('No password stored for Prod Web')
  })

  it('returns nothing for agent sessions, without touching the keychain', async () => {
    vi.mocked(getCredential).mockClear()
    await expect(credentialsForSession(session({ authType: 'agent' }))).resolves.toEqual({})
    expect(getCredential).not.toHaveBeenCalled()
  })

  it('returns the stored password', async () => {
    await expect(credentialsForSession(session())).resolves.toEqual({ password: 'secret-pw' })
    expect(getCredential).toHaveBeenCalledWith('s1', 'password')
  })
})

describe('connectSessionClient', () => {
  it('rejects unknown sessions', async () => {
    vi.mocked(getSessionById).mockReturnValue(undefined)
    await expect(connectSessionClient('missing')).rejects.toThrow(NotFoundError)
  })

  it('rejects sessions missing a host or username', async () => {
    vi.mocked(getSessionById).mockReturnValue(session({ host: '' }))
    await expect(connectSessionClient('s1')).rejects.toThrow(ValidationError)
    vi.mocked(getSessionById).mockReturnValue(session({ username: '' }))
    await expect(connectSessionClient('s1')).rejects.toThrow('Prod Web is missing a host or username')
  })

  it('connects with keychain credentials and disposes exactly once', async () => {
    vi.mocked(getSessionById).mockReturnValue(session())
    const managed = await connectSessionClient('s1')
    const client = lastClient()
    expect(client.connectConfig).toMatchObject({
      host: 'web.example.com',
      port: 22,
      username: 'deploy',
      password: 'secret-pw',
    })

    managed.dispose()
    managed.dispose()
    expect(client.end).toHaveBeenCalledTimes(1)
  })

  it('disposes itself when the client closes', async () => {
    vi.mocked(getSessionById).mockReturnValue(session())
    await connectSessionClient('s1')
    const client = lastClient()
    client.emit('close')
    expect(client.end).toHaveBeenCalledTimes(1)
  })

  it('logs instead of throwing when ending the client fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(getSessionById).mockReturnValue(session())
    const managed = await connectSessionClient('s1')
    lastClient().end.mockImplementation(() => { throw new Error('already gone') })

    expect(() => managed.dispose()).not.toThrow()
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('[ssh] end client for s1'))
  })

  it('tunnels through a jump host and tears down the whole chain on dispose', async () => {
    const bastion = session({ id: 'bastion', label: 'Bastion', host: 'bastion.example.com' })
    const leaf = session({ id: 'leaf', label: 'Leaf', host: 'leaf.internal', port: 2222, jumpHostId: 'bastion' })
    vi.mocked(getSessionById).mockImplementation((id: string) => (id === 'bastion' ? bastion : id === 'leaf' ? leaf : undefined))

    const managed = await connectSessionClient('leaf')
    expect(fakeSsh.clients).toHaveLength(2)
    const bastionClient = fakeSsh.clients[0] as FakeSshClient
    const leafClient = fakeSsh.clients[1] as FakeSshClient

    expect(bastionClient.connectConfig.host).toBe('bastion.example.com')
    expect(bastionClient.forwardOutCalls).toEqual([{ destHost: 'leaf.internal', destPort: 2222 }])
    expect(leafClient.connectConfig).toMatchObject({
      host: 'leaf.internal',
      port: 2222,
      sock: { tunnelTo: 'leaf.internal:2222' },
    })

    managed.dispose()
    expect(leafClient.end).toHaveBeenCalled()
    expect(bastionClient.end).toHaveBeenCalled()
  })

  it('rejects jump chains deeper than three hops', async () => {
    vi.mocked(getSessionById).mockImplementation((id: string) => session({ id, jumpHostId: id }))
    await expect(connectSessionClient('loop')).rejects.toThrow(ConnectionError)
    await expect(connectSessionClient('loop')).rejects.toThrow('Jump host chain deeper than 3 hops')
    expect(fakeSsh.clients).toHaveLength(0)
  })

  it('fails fast on a jump loop through other hosts, before connecting anything', async () => {
    vi.mocked(getSessionById).mockImplementation((id: string) => session({ id, jumpHostId: id === 'a' ? 'b' : 'a' }))
    await expect(connectSessionClient('a')).rejects.toThrow('Jump host chain deeper than 3 hops')
    expect(fakeSsh.clients).toHaveLength(0)
  })

  it('takes the jump host connection from the given opener and releases it on dispose', async () => {
    const lease = { client: new Client(), dispose: vi.fn() }
    const sock = { tunnelTo: 'via-opener' }
    const openUpstream = vi.fn(async () => ({ upstream: lease, sock: sock as never }))
    vi.mocked(getSessionById).mockImplementation((id: string) => session({ id, jumpHostId: id === 'leaf' ? 'bastion' : undefined }))

    const managed = await connectSessionClient('leaf', openUpstream)
    expect(openUpstream).toHaveBeenCalledWith('bastion', 'web.example.com', 22)
    expect(lastClient().connectConfig).toMatchObject({ sock })
    managed.dispose()
    expect(lease.dispose).toHaveBeenCalledTimes(1)
  })

  it('disposes the bastion when the jump tunnel cannot be opened', async () => {
    const bastion = session({ id: 'bastion', host: 'bastion.example.com' })
    const leaf = session({ id: 'leaf', host: 'leaf.internal', jumpHostId: 'bastion' })
    vi.mocked(getSessionById).mockImplementation((id: string) => (id === 'bastion' ? bastion : leaf))
    fakeSsh.forwardOutImpl = (_h, _p, cb) => cb(new Error('no route'))

    await expect(connectSessionClient('leaf')).rejects.toThrow(ConnectionError)
    expect((fakeSsh.clients[0] as FakeSshClient).end).toHaveBeenCalled()
  })

  it('disposes the bastion when the leaf credentials are unavailable', async () => {
    const bastion = session({ id: 'bastion', host: 'bastion.example.com' })
    const leaf = session({ id: 'leaf', host: 'leaf.internal', jumpHostId: 'bastion' })
    vi.mocked(getSessionById).mockImplementation((id: string) => (id === 'bastion' ? bastion : leaf))
    vi.mocked(getCredential).mockImplementation(async (id: string) => (id === 'bastion' ? 'secret-pw' : null))

    await expect(connectSessionClient('leaf')).rejects.toThrow(AuthError)
    expect((fakeSsh.clients[0] as FakeSshClient).end).toHaveBeenCalled()
  })

  it('disposes the bastion when the leaf connection fails', async () => {
    const bastion = session({ id: 'bastion', host: 'bastion.example.com' })
    const leaf = session({ id: 'leaf', host: 'leaf.internal', jumpHostId: 'bastion' })
    vi.mocked(getSessionById).mockImplementation((id: string) => (id === 'bastion' ? bastion : leaf))
    fakeSsh.connectImpl = (client) => {
      const isLeaf = fakeSsh.clients.indexOf(client) === 1
      queueMicrotask(() => {
        const c = client as FakeSshClient
        if (isLeaf) c.emit('error', new Error('auth failed'))
        else c.emit('ready')
      })
    }

    await expect(connectSessionClient('leaf')).rejects.toThrow(ConnectionError)
    expect((fakeSsh.clients[0] as FakeSshClient).end).toHaveBeenCalled()
  })
})

describe('defaultAuthMethods', () => {
  const enoent = (): never => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) }
  const originalSock = process.env.SSH_AUTH_SOCK

  afterEach(() => {
    if (originalSock === undefined) delete process.env.SSH_AUTH_SOCK
    else process.env.SSH_AUTH_SOCK = originalSock
  })

  it('tries the agent, then unencrypted default keys, like ssh does', () => {
    process.env.SSH_AUTH_SOCK = '/tmp/agent.sock'
    vi.mocked(statSync).mockImplementation(((path: string) => {
      if (path.endsWith('id_ecdsa')) return enoent()
      return { size: 400 }
    }) as never)
    vi.mocked(readFileSync).mockImplementation(((path: string) => `KEY:${path}`) as never)
    // id_rsa is passphrase-protected, so parseKey rejects it.
    vi.mocked(utils.parseKey).mockImplementation(((key: string) => (key.endsWith('id_rsa') ? new Error('encrypted') : {})) as never)

    expect(defaultAuthMethods('deploy', new Client())).toEqual([
      { type: 'agent', username: 'deploy', agent: expect.objectContaining({ socketPath: '/tmp/agent.sock' }) },
      { type: 'publickey', username: 'deploy', key: 'KEY:/home/me/.ssh/id_ed25519' },
      { type: 'keyboard-interactive', username: 'deploy', prompt: expect.any(Function) },
    ])
  })

  it('ends with keyboard-interactive, whose prompts reach the client listener', () => {
    process.env.SSH_AUTH_SOCK = '/tmp/agent.sock'
    vi.mocked(statSync).mockImplementation((() => enoent()) as never)
    const client = new Client()
    const listener = vi.fn()
    client.on('keyboard-interactive', listener)
    const methods = defaultAuthMethods('deploy', client) as Array<{ type: string; prompt?: (...args: unknown[]) => void }>
    methods.at(-1)?.prompt?.('name', 'instructions', '', [{ prompt: 'Code:', echo: false }], 'finish')
    expect(listener).toHaveBeenCalledWith('name', 'instructions', '', [{ prompt: 'Code:', echo: false }], 'finish')
  })

  it('refuses to touch keys or the agent while noxed is locked', () => {
    vi.mocked(isUnlocked).mockReturnValue(false)
    vi.mocked(readFileSync).mockClear()
    expect(() => defaultAuthMethods('deploy', new Client())).toThrow('App is locked')
    expect(readFileSync).not.toHaveBeenCalled()
    vi.mocked(isUnlocked).mockReturnValue(true)
  })

  it('offers default keys in OpenSSH order', () => {
    delete process.env.SSH_AUTH_SOCK
    vi.mocked(statSync).mockImplementation((() => ({ size: 400 })) as never)
    vi.mocked(readFileSync).mockImplementation(((path: string) => `KEY:${path}`) as never)
    vi.mocked(utils.parseKey).mockImplementation((() => ({})) as never)
    const keys = (defaultAuthMethods('deploy', new Client()) as unknown as Array<{ type: string; key: string }>).filter((m) => m.type === 'publickey').map((m) => m.key.split('/').pop())
    expect(keys).toEqual(['id_rsa', 'id_ecdsa', 'id_ed25519'])
  })

  it('skips oversized keys and logs unreadable ones', () => {
    delete process.env.SSH_AUTH_SOCK
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(statSync).mockImplementation(((path: string) => {
      if (path.endsWith('id_ed25519')) return { size: 10 * 1024 * 1024 }
      if (path.endsWith('id_ecdsa')) throw Object.assign(new Error('denied'), { code: 'EACCES' })
      return enoent()
    }) as never)
    expect(defaultAuthMethods('deploy', new Client())).toBeUndefined()
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('id_ecdsa'))
    errSpy.mockRestore()
  })
})

describe('local agent and forwarding', () => {
  const originalSock = process.env.SSH_AUTH_SOCK
  const originalPlatform = process.platform
  afterEach(() => {
    if (originalSock === undefined) delete process.env.SSH_AUTH_SOCK
    else process.env.SSH_AUTH_SOCK = originalSock
    Object.defineProperty(process, 'platform', { value: originalPlatform })
  })

  it('uses SSH_AUTH_SOCK, falling back to the Windows OpenSSH agent pipe', () => {
    process.env.SSH_AUTH_SOCK = '/tmp/agent.sock'
    expect(localAgentPath()).toBe('/tmp/agent.sock')
    delete process.env.SSH_AUTH_SOCK
    Object.defineProperty(process, 'platform', { value: 'win32' })
    expect(localAgentPath()).toBe(String.raw`\\.\pipe\openssh-ssh-agent`)
    Object.defineProperty(process, 'platform', { value: 'darwin' })
    expect(localAgentPath()).toBeUndefined()
  })

  it('forwards the agent only when opted in and an agent exists', () => {
    process.env.SSH_AUTH_SOCK = '/tmp/agent.sock'
    expect(agentForwardOptions(true)).toEqual({ agentForward: true })
    expect(agentForwardOptions(false)).toEqual({ agentForward: false })
    expect(agentForwardOptions(undefined)).toEqual({ agentForward: false })
    delete process.env.SSH_AUTH_SOCK
    Object.defineProperty(process, 'platform', { value: 'linux' })
    expect(agentForwardOptions(true)).toEqual({ agentForward: false })
  })

  it('refuses agent use after locking, even on a connection opened while unlocked', () => {
    process.env.SSH_AUTH_SOCK = '/tmp/agent.sock'
    const agent = localAgent()!
    const errors: unknown[] = []
    const record = (err?: unknown) => { errors.push(err) }
    agent.getIdentities(record)
    agent.getStream!(record)
    agent.sign('key', Buffer.from('x'), record)
    expect(errors).toEqual([undefined, undefined])
    vi.mocked(isUnlocked).mockReturnValue(false)
    agent.getIdentities(record)
    agent.getStream!(record)
    agent.sign('key', Buffer.from('x'), record)
    agent.sign('key', Buffer.from('x'), {}, record)
    expect(errors.slice(2).map((e) => (e as Error).message)).toEqual(Array(4).fill('noxed is locked, so your SSH agent is unavailable'))
    vi.mocked(isUnlocked).mockReturnValue(true)
  })

  it('neither uses nor forwards the agent while noxed is locked', () => {
    process.env.SSH_AUTH_SOCK = '/tmp/agent.sock'
    vi.mocked(isUnlocked).mockReturnValue(false)
    expect(localAgentPath()).toBeUndefined()
    expect(agentForwardOptions(true)).toEqual({ agentForward: false })
    vi.mocked(isUnlocked).mockReturnValue(true)
  })
})
