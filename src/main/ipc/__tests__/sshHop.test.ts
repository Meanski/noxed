import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { Duplex } from 'node:stream'
import { connect as netConnect, type Socket } from 'node:net'

vi.mock('node:net', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:net')>()
  return { ...actual, createServer: vi.fn(actual.createServer) }
})
vi.mock('../sshPool', () => ({
  openJumpThroughShared: vi.fn(),
  validateSshSessionId: vi.fn(),
}))
vi.mock('../sessions', () => ({
  getSessionById: vi.fn(() => ({ id: 'bastion-id', label: 'bastion', host: 'bastion.example.com' })),
}))

import { createServer } from 'node:net'
import { openJumpThroughShared, validateSshSessionId } from '../sshPool'
import { ChannelSocket, SshHop, disposeAllSshHops, isLoopbackAddress, openSshHop, parseSshHostId } from '../sshHop'
import { ConnectionError, NotFoundError, SshHopError, ValidationError } from '../errors'

/** A stand-in for an ssh2 forwarded channel: records what it is sent, and `serverSends` plays the far side. */
class FakeChannel extends Duplex {
  received: Buffer[] = []
  ended = false
  constructor() { super({ allowHalfOpen: true }) }
  override _write(chunk: Buffer, _enc: BufferEncoding, cb: () => void) { this.received.push(Buffer.from(chunk)); cb() }
  override _final(cb: () => void) { this.ended = true; cb() }
  override _read() { /* data is pushed by serverSends */ }
  serverSends(text: string) { this.push(Buffer.from(text)) }
}

interface Opened { channel: FakeChannel; dispose: ReturnType<typeof vi.fn> }
let opened: Opened[] = []

function channelsOpen(): void {
  vi.mocked(openJumpThroughShared).mockImplementation(async () => {
    const channel = new FakeChannel()
    const dispose = vi.fn()
    opened.push({ channel, dispose })
    return { upstream: { client: {} as never, dispose }, sock: channel as never }
  })
}

const tick = () => new Promise((resolve) => setImmediate(resolve))

beforeEach(() => {
  opened = []
  vi.mocked(openJumpThroughShared).mockReset()
  vi.mocked(createServer).mockClear()
  channelsOpen()
})

afterEach(() => {
  disposeAllSshHops()
})

describe('parseSshHostId', () => {
  it('treats a missing reference as a direct connection', () => {
    expect(parseSshHostId(undefined)).toBeUndefined()
    expect(parseSshHostId(null)).toBeUndefined()
    expect(parseSshHostId('')).toBeUndefined()
    expect(validateSshSessionId).not.toHaveBeenCalled()
  })

  it('accepts a saved SSH connection', () => {
    vi.mocked(validateSshSessionId).mockReturnValueOnce('bastion-id')
    expect(parseSshHostId('bastion-id')).toBe('bastion-id')
  })

  it('says the SSH host is gone when the saved connection was deleted', () => {
    vi.mocked(validateSshSessionId).mockImplementationOnce(() => { throw new NotFoundError('Connection x') })
    expect(() => parseSshHostId('x')).toThrow(/SSH host this connection goes through.*not found/)
  })

  it('rejects a reference to a connection that is not SSH', () => {
    vi.mocked(validateSshSessionId).mockImplementationOnce(() => { throw new ValidationError('Prod DB is not an SSH connection') })
    expect(() => parseSshHostId('db')).toThrow(ValidationError)
  })
})

describe('isLoopbackAddress', () => {
  it('accepts IPv4 and IPv6 loopback only', () => {
    expect(isLoopbackAddress('127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('::ffff:127.0.0.1')).toBe(true)
    expect(isLoopbackAddress('::1')).toBe(true)
    expect(isLoopbackAddress('10.0.0.5')).toBe(false)
    expect(isLoopbackAddress('::ffff:192.168.1.2')).toBe(false)
    expect(isLoopbackAddress('1127.0.0.1')).toBe(false)
    expect(isLoopbackAddress(undefined)).toBe(false)
  })
})

describe('ChannelSocket', () => {
  it('holds writes until the channel opens, then emits connect and carries data both ways', async () => {
    let resolveOpen!: (c: FakeChannel) => void
    const socket = ChannelSocket.open(() => new Promise((resolve) => { resolveOpen = resolve as never }) as never)
    const onConnect = vi.fn()
    socket.on('connect', onConnect)
    expect(socket.connect()).toBe(socket)
    socket.write('startup')
    expect(socket.connecting).toBe(true)

    const channel = new FakeChannel()
    resolveOpen(channel)
    await socket.ready
    expect(onConnect).toHaveBeenCalledTimes(1)
    expect(socket.connecting).toBe(false)
    await tick()
    expect(Buffer.concat(channel.received).toString()).toBe('startup')

    const got: string[] = []
    socket.on('data', (d: Buffer) => got.push(d.toString()))
    channel.serverSends('reply')
    await tick()
    expect(got).toEqual(['reply'])
  })

  it('offers the net.Socket knobs drivers call', () => {
    const socket = ChannelSocket.open(async () => new FakeChannel() as never)
    expect(socket.setNoDelay()).toBe(socket)
    expect(socket.setKeepAlive()).toBe(socket)
    expect(socket.setTimeout()).toBe(socket)
    expect(socket.ref()).toBe(socket)
    expect(socket.unref()).toBe(socket)
    socket.destroy()
  })

  it('reports a channel that fails to open as an error event', async () => {
    const failure = new SshHopError('SSH host "bastion": refused')
    const socket = ChannelSocket.open(async () => { throw failure })
    const onError = vi.fn()
    socket.on('error', onError)
    await expect(socket.ready).rejects.toBe(failure)
    await tick()
    expect(onError).toHaveBeenCalledWith(failure)
  })

  it('closes a channel that opens after the socket was destroyed', async () => {
    const channel = new FakeChannel()
    let resolveOpen!: (c: FakeChannel) => void
    const socket = ChannelSocket.open(() => new Promise((resolve) => { resolveOpen = resolve as never }) as never)
    socket.destroy()
    resolveOpen(channel)
    await tick()
    expect(channel.destroyed).toBe(true)
  })

  it('destroys its channel when destroyed', async () => {
    const channel = new FakeChannel()
    const socket = ChannelSocket.open(async () => channel as never)
    await socket.ready
    socket.destroy()
    expect(channel.destroyed).toBe(true)
  })
})

describe('SshHop channels', () => {
  it('opens each socket as a channel on the shared SSH connection, resolving the target on the server', async () => {
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    const a = hop.socket()
    const b = hop.socket()
    await Promise.all([a.ready, b.ready])
    expect(openJumpThroughShared).toHaveBeenCalledTimes(2)
    expect(openJumpThroughShared).toHaveBeenCalledWith('bastion-id', 'localhost', 5432)
  })

  it('releases a channel\'s lease once when the channel closes', async () => {
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    await hop.socket().ready
    const { channel, dispose } = opened[0]
    channel.destroy()
    await tick()
    expect(dispose).toHaveBeenCalledTimes(1)
    hop.close()
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('close() destroys open channels and releases every lease', async () => {
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    await Promise.all([hop.socket().ready, hop.socket().ready])
    hop.close()
    for (const { channel, dispose } of opened) {
      expect(channel.destroyed).toBe(true)
      expect(dispose).toHaveBeenCalledTimes(1)
    }
  })

  it('gives back a channel that finishes opening after close()', async () => {
    let finish!: () => void
    vi.mocked(openJumpThroughShared).mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => {
        const channel = new FakeChannel()
        const dispose = vi.fn()
        opened.push({ channel, dispose })
        resolve({ upstream: { client: {} as never, dispose }, sock: channel as never })
      }
    }))
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    const socket = hop.socket()
    socket.on('error', () => undefined)
    hop.close()
    finish()
    await expect(socket.ready).rejects.toThrow(SshHopError)
    expect(opened[0].channel.destroyed).toBe(true)
    expect(opened[0].dispose).toHaveBeenCalledTimes(1)
  })

  it('refuses new channels once closed, without touching the SSH connection', async () => {
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    hop.close()
    const socket = hop.socket()
    socket.on('error', () => undefined)
    await expect(socket.ready).rejects.toThrow(SshHopError)
    expect(openJumpThroughShared).not.toHaveBeenCalled()
  })
})

describe('SshHop errors name the failing side', () => {
  it('blames the SSH host when the hop fails', async () => {
    vi.mocked(openJumpThroughShared).mockRejectedValueOnce(new ConnectionError('Jump host could not reach localhost:5432: Connection refused'))
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    const socket = hop.socket()
    socket.on('error', () => undefined)
    await expect(socket.ready).rejects.toThrow('SSH host "bastion": Jump host could not reach localhost:5432: Connection refused')
    // A driver usually rewraps the stream error; explain() still finds the SSH cause.
    const explained = hop.explain(new Error('Connection terminated unexpectedly'), 'PostgreSQL')
    expect(explained).toBeInstanceOf(SshHopError)
    expect(explained.message).toMatch(/^SSH host "bastion"/)
  })

  it('blames the database when the hop worked', async () => {
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    await hop.socket().ready
    const explained = hop.explain(new Error('password authentication failed for user "app"'), 'PostgreSQL')
    expect(explained).toBeInstanceOf(ConnectionError)
    expect(explained).not.toBeInstanceOf(SshHopError)
    expect(explained.message).toBe('Reached localhost:5432 through SSH host "bastion", but PostgreSQL failed: password authentication failed for user "app"')
  })

  it('forgets an SSH failure once a later channel opens', async () => {
    vi.mocked(openJumpThroughShared).mockRejectedValueOnce(new ConnectionError('dropped'))
    const hop = new SshHop('bastion-id', 'localhost', 5432)
    const first = hop.socket()
    first.on('error', () => undefined)
    await expect(first.ready).rejects.toThrow()
    await hop.socket().ready
    expect(hop.explain(new Error('Login failed'), 'SQL Server')).not.toBeInstanceOf(SshHopError)
  })
})

function connectLocal(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = netConnect(port, '127.0.0.1', () => resolve(socket))
    socket.once('error', reject)
  })
}

describe('SshHop local forward', () => {
  it('listens on a free loopback port only, once', async () => {
    const hop = new SshHop('bastion-id', 'sql.internal', 1433)
    const port = await hop.listenLocally()
    expect(port).toBeGreaterThan(0)
    expect(await hop.listenLocally()).toBe(port)
    expect(createServer).toHaveBeenCalledTimes(1)
    const server = vi.mocked(createServer).mock.results[0].value as import('node:net').Server
    expect(server.address()).toMatchObject({ address: '127.0.0.1', port })
  })

  it('pipes each accepted connection through its own channel', async () => {
    const hop = new SshHop('bastion-id', 'sql.internal', 1433)
    const port = await hop.listenLocally()
    const client = await connectLocal(port)
    client.write('prelogin')
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    expect(openJumpThroughShared).toHaveBeenCalledWith('bastion-id', 'sql.internal', 1433)
    await vi.waitFor(() => expect(Buffer.concat(opened[0].channel.received).toString()).toBe('prelogin'))

    const got: string[] = []
    client.on('data', (d: Buffer) => got.push(d.toString()))
    opened[0].channel.serverSends('response')
    await vi.waitFor(() => expect(got.join('')).toBe('response'))

    const second = await connectLocal(port)
    await vi.waitFor(() => expect(opened).toHaveLength(2))
    client.destroy()
    second.destroy()
  })

  it('drops connections that do not come from this machine', async () => {
    const hop = new SshHop('bastion-id', 'sql.internal', 1433)
    await hop.listenLocally()
    const onConnection = vi.mocked(createServer).mock.calls[0][0] as unknown as (socket: Socket) => void
    const remote = { remoteAddress: '192.168.1.50', destroy: vi.fn(), on: vi.fn() }
    onConnection(remote as unknown as Socket)
    expect(remote.destroy).toHaveBeenCalled()
    expect(openJumpThroughShared).not.toHaveBeenCalled()
  })

  it('closes the local connection when the SSH side fails, and remembers why', async () => {
    vi.mocked(openJumpThroughShared).mockRejectedValueOnce(new ConnectionError('Jump host could not reach sql.internal:1433: Connection refused'))
    const hop = new SshHop('bastion-id', 'sql.internal', 1433)
    const client = await connectLocal(await hop.listenLocally())
    await new Promise((resolve) => client.once('close', resolve))
    expect(hop.explain(new Error('Connection lost - socket hang up'), 'SQL Server').message).toMatch(/^SSH host "bastion": Jump host could not reach/)
  })

  it('close() stops listening, drops local connections and releases leases', async () => {
    const hop = new SshHop('bastion-id', 'sql.internal', 1433)
    const port = await hop.listenLocally()
    const client = await connectLocal(port)
    await vi.waitFor(() => expect(opened).toHaveLength(1))
    const closed = new Promise((resolve) => client.once('close', resolve))
    hop.close()
    await closed
    expect(opened[0].channel.destroyed).toBe(true)
    expect(opened[0].dispose).toHaveBeenCalledTimes(1)
    await expect(connectLocal(port)).rejects.toThrow(/ECONNREFUSED/)
  })
})

describe('hop lifecycle helpers', () => {
  it('openSshHop makes no hop for a direct connection', () => {
    expect(openSshHop(undefined, 'db', 5432)).toBeUndefined()
    expect(openSshHop('bastion-id', 'db', 5432)).toBeInstanceOf(SshHop)
  })

  it('disposeAllSshHops closes every open hop (app quit)', async () => {
    const a = new SshHop('bastion-id', 'localhost', 5432)
    const b = new SshHop('bastion-id', 'localhost', 6379)
    await Promise.all([a.socket().ready, b.socket().ready])
    const port = await b.listenLocally()
    disposeAllSshHops()
    expect(opened.every(({ dispose }) => dispose.mock.calls.length === 1)).toBe(true)
    await expect(connectLocal(port)).rejects.toThrow(/ECONNREFUSED/)
  })
})
