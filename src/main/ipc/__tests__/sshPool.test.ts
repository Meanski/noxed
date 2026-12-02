import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest'
import { EventEmitter } from 'node:events'

vi.mock('../sshClients', () => ({
  connectSessionClient: vi.fn(),
}))
vi.mock('../sessions', () => ({
  getSessionById: vi.fn(),
}))
vi.mock('../keychain', () => ({
  isUnlocked: vi.fn(() => true),
}))

import { connectSessionClient, type ManagedSshConnection, type UpstreamOpener } from '../sshClients'
import { getSessionById } from '../sessions'
import { isUnlocked } from '../keychain'
import type { Session } from '../sessions'
import {
  acquireSessionClient,
  resetSharedConnection,
  disposeSharedConnections,
  validateSshSessionId,
  IDLE_LINGER_MS,
  RETRY_BASE_MS,
  RETRY_CAP_MS,
  AUTH_RETRY_HOLD_MS,
  STABLE_CONNECTION_MS,
} from '../sshPool'
import { AuthError, AuthRejectedError, ConnectionError, NotFoundError, ValidationError } from '../errors'

interface FakeConn extends ManagedSshConnection {
  client: EventEmitter & ManagedSshConnection['client']
  dispose: Mock<() => void>
}

// Like the real thing, disposing ends the client, which then reports 'close'.
function fakeConn(): FakeConn {
  const client = new EventEmitter() as FakeConn['client']
  return { client, dispose: vi.fn(() => { client.emit('close') }) }
}

const connected: Array<{ sessionId: string; conn: FakeConn }> = []

function connectsSucceed(): void {
  vi.mocked(connectSessionClient).mockImplementation(async (sessionId: string) => {
    const conn = fakeConn()
    connected.push({ sessionId, conn })
    return conn
  })
}

function session(overrides: Partial<Session> = {}): Session {
  return { id: 's1', label: 'Prod', host: 'prod.example.com', port: 22, username: 'deploy', authType: 'agent', createdAt: 0, ...overrides }
}

beforeEach(() => {
  vi.useFakeTimers()
  connected.length = 0
  vi.mocked(connectSessionClient).mockReset()
  connectsSucceed()
})

afterEach(() => {
  disposeSharedConnections()
  vi.useRealTimers()
})

describe('acquireSessionClient sharing', () => {
  it('logs in once for any number of concurrent users of a host', async () => {
    const [a, b, c] = await Promise.all([acquireSessionClient('s1'), acquireSessionClient('s1'), acquireSessionClient('s1')])
    expect(connectSessionClient).toHaveBeenCalledTimes(1)
    expect(a.client).toBe(b.client)
    expect(b.client).toBe(c.client)
  })

  it('refuses to hand out even an open connection while noxed is locked', async () => {
    await acquireSessionClient('s1')
    vi.mocked(isUnlocked).mockReturnValueOnce(false)
    await expect(acquireSessionClient('s1')).rejects.toThrow('App is locked')
  })

  it('keeps separate connections per saved session', async () => {
    const a = await acquireSessionClient('s1')
    const b = await acquireSessionClient('s2')
    expect(a.client).not.toBe(b.client)
    expect(connectSessionClient).toHaveBeenCalledTimes(2)
  })

  it('keeps an unused connection open for a while so a quick re-open does not log in again', async () => {
    const first = await acquireSessionClient('s1')
    first.dispose()
    await vi.advanceTimersByTimeAsync(IDLE_LINGER_MS - 1)
    const second = await acquireSessionClient('s1')
    expect(second.client).toBe(first.client)
    expect(connectSessionClient).toHaveBeenCalledTimes(1)
    expect(connected[0].conn.dispose).not.toHaveBeenCalled()
  })

  it('closes the connection once nobody has used it for the linger time', async () => {
    const lease = await acquireSessionClient('s1')
    lease.dispose()
    await vi.advanceTimersByTimeAsync(IDLE_LINGER_MS)
    expect(connected[0].conn.dispose).toHaveBeenCalledTimes(1)
  })

  it('counts each lease once, however often it is disposed', async () => {
    const a = await acquireSessionClient('s1')
    const b = await acquireSessionClient('s1')
    a.dispose()
    a.dispose()
    await vi.advanceTimersByTimeAsync(IDLE_LINGER_MS)
    expect(connected[0].conn.dispose).not.toHaveBeenCalled()
    b.dispose()
    await vi.advanceTimersByTimeAsync(IDLE_LINGER_MS)
    expect(connected[0].conn.dispose).toHaveBeenCalledTimes(1)
  })

  it('opens a fresh connection on request after a long-lived one drops, without waiting', async () => {
    const first = await acquireSessionClient('s1')
    await vi.advanceTimersByTimeAsync(STABLE_CONNECTION_MS)
    first.client.emit('close')
    const second = await acquireSessionClient('s1')
    expect(second.client).not.toBe(first.client)
    expect(connectSessionClient).toHaveBeenCalledTimes(2)
  })

  it('never reconnects on its own after a drop', async () => {
    const lease = await acquireSessionClient('s1')
    await vi.advanceTimersByTimeAsync(STABLE_CONNECTION_MS)
    lease.client.emit('close')
    await vi.advanceTimersByTimeAsync(10 * RETRY_CAP_MS)
    expect(connectSessionClient).toHaveBeenCalledTimes(1)
  })

  it('reaches jump hosts through the shared connections too', async () => {
    vi.mocked(connectSessionClient).mockImplementation(async (sessionId: string, openUpstream?: UpstreamOpener) => {
      if (sessionId !== 'bastion') await openUpstream?.('bastion')
      const conn = fakeConn()
      connected.push({ sessionId, conn })
      return conn
    })
    await acquireSessionClient('leaf-a')
    await acquireSessionClient('leaf-b')
    expect(connected.map((c) => c.sessionId)).toEqual(['bastion', 'leaf-a', 'leaf-b'])
  })
})

describe('acquireSessionClient failures', () => {
  it('shares one failed attempt between concurrent callers', async () => {
    vi.mocked(connectSessionClient).mockRejectedValue(new ConnectionError('ECONNREFUSED'))
    const results = await Promise.allSettled([acquireSessionClient('s1'), acquireSessionClient('s1')])
    expect(results.map((r) => r.status)).toEqual(['rejected', 'rejected'])
    expect(connectSessionClient).toHaveBeenCalledTimes(1)
  })

  it('backs off after a failed connect, doubling up to a cap', async () => {
    vi.mocked(connectSessionClient).mockRejectedValue(new ConnectionError('ECONNREFUSED'))
    await expect(acquireSessionClient('s1')).rejects.toThrow('ECONNREFUSED')

    await expect(acquireSessionClient('s1')).rejects.toThrow('retrying is paused')
    expect(connectSessionClient).toHaveBeenCalledTimes(1)

    let delay = RETRY_BASE_MS
    for (let attempt = 2; attempt <= 8; attempt++) {
      await vi.advanceTimersByTimeAsync(delay - 1)
      await expect(acquireSessionClient('s1')).rejects.toThrow('retrying is paused')
      await vi.advanceTimersByTimeAsync(1)
      await expect(acquireSessionClient('s1')).rejects.toThrow('ECONNREFUSED')
      expect(connectSessionClient).toHaveBeenCalledTimes(attempt)
      delay = Math.min(delay * 2, RETRY_CAP_MS)
    }
    expect(delay).toBe(RETRY_CAP_MS)
  })

  it('forgets earlier failures once a connection has stayed up', async () => {
    vi.mocked(connectSessionClient).mockRejectedValueOnce(new ConnectionError('ECONNREFUSED'))
    await expect(acquireSessionClient('s1')).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS)
    const lease = await acquireSessionClient('s1')
    await vi.advanceTimersByTimeAsync(STABLE_CONNECTION_MS)
    lease.client.emit('close')
    await expect(acquireSessionClient('s1')).resolves.toBeTruthy()
  })

  it('does not retry a rejected login automatically, and says why', async () => {
    vi.mocked(connectSessionClient).mockRejectedValue(new AuthRejectedError('All configured authentication methods failed'))
    await expect(acquireSessionClient('s1')).rejects.toBeInstanceOf(AuthRejectedError)

    await vi.advanceTimersByTimeAsync(AUTH_RETRY_HOLD_MS - 1000)
    const held = acquireSessionClient('s1')
    await expect(held).rejects.toBeInstanceOf(AuthError)
    await expect(held).rejects.toThrow('edit the connection to try again sooner')
    expect(connectSessionClient).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1000)
    await expect(acquireSessionClient('s1')).rejects.toBeInstanceOf(AuthRejectedError)
    expect(connectSessionClient).toHaveBeenCalledTimes(2)
  })

  it('lets a new attempt through at once after the connection is edited', async () => {
    vi.mocked(connectSessionClient).mockRejectedValueOnce(new AuthRejectedError('All configured authentication methods failed'))
    await expect(acquireSessionClient('s1')).rejects.toThrow()
    resetSharedConnection('s1')
    await expect(acquireSessionClient('s1')).resolves.toBeTruthy()
    expect(connectSessionClient).toHaveBeenCalledTimes(2)
  })

  it('does not hold back after failures the server never saw', async () => {
    vi.mocked(connectSessionClient)
      .mockRejectedValueOnce(new AuthError('App is locked — unlock noxed to access credentials'))
      .mockRejectedValueOnce(new ValidationError('Prod is missing a host or username'))
    await expect(acquireSessionClient('s1')).rejects.toThrow('locked')
    await expect(acquireSessionClient('s1')).rejects.toThrow('missing a host')
    await expect(acquireSessionClient('s1')).resolves.toBeTruthy()
    expect(connectSessionClient).toHaveBeenCalledTimes(3)
  })

  it('counts a drop right after logging in as a failed attempt', async () => {
    const lease = await acquireSessionClient('s1')
    lease.client.emit('close')
    await expect(acquireSessionClient('s1')).rejects.toThrow('dropped right after logging in')
    await vi.advanceTimersByTimeAsync(RETRY_BASE_MS)
    await expect(acquireSessionClient('s1')).resolves.toBeTruthy()
    expect(connectSessionClient).toHaveBeenCalledTimes(2)
  })
})

describe('resetSharedConnection', () => {
  it('serves current users from the old connection and new ones from a fresh one', async () => {
    const old = await acquireSessionClient('s1')
    resetSharedConnection('s1')
    const fresh = await acquireSessionClient('s1')
    expect(fresh.client).not.toBe(old.client)
    expect(connected[0].conn.dispose).not.toHaveBeenCalled()

    old.dispose()
    expect(connected[0].conn.dispose).toHaveBeenCalledTimes(1)
    expect(connected[1].conn.dispose).not.toHaveBeenCalled()
  })

  it('closes an idle connection straight away', async () => {
    const lease = await acquireSessionClient('s1')
    lease.dispose()
    resetSharedConnection('s1')
    expect(connected[0].conn.dispose).toHaveBeenCalledTimes(1)
  })
})

describe('disposeSharedConnections', () => {
  it('closes every shared connection, in use or not', async () => {
    await acquireSessionClient('s1')
    const idle = await acquireSessionClient('s2')
    idle.dispose()
    disposeSharedConnections()
    expect(connected.every((c) => c.conn.dispose.mock.calls.length === 1)).toBe(true)
  })
})

describe('validateSshSessionId', () => {
  it('accepts saved SSH and SFTP connections', () => {
    vi.mocked(getSessionById).mockReturnValueOnce(session())
    expect(validateSshSessionId('s1')).toBe('s1')
    vi.mocked(getSessionById).mockReturnValueOnce(session({ type: 'sftp' }))
    expect(validateSshSessionId('s1')).toBe('s1')
  })

  it('rejects malformed, unknown and non-SSH connections', () => {
    expect(() => validateSshSessionId(42)).toThrow(ValidationError)
    expect(() => validateSshSessionId('')).toThrow(ValidationError)
    expect(() => validateSshSessionId('x'.repeat(200))).toThrow(ValidationError)
    vi.mocked(getSessionById).mockReturnValueOnce(undefined)
    expect(() => validateSshSessionId('gone')).toThrow(NotFoundError)
    vi.mocked(getSessionById).mockReturnValueOnce(session({ type: 'database' }))
    expect(() => validateSshSessionId('s1')).toThrow('Prod is not an SSH connection')
  })
})
