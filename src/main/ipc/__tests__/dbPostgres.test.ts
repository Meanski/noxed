import { describe, it, expect, vi, beforeEach } from 'vitest'

const fake = vi.hoisted(() => ({ options: [] as Array<Record<string, unknown>> }))
vi.mock('pg', () => ({
  // Regular function so `new Pool(...)` works (arrows are not constructible)
  Pool: vi.fn(function Pool(options: Record<string, unknown>) {
    fake.options.push(options)
    return { connect: vi.fn(async () => ({ release: vi.fn() })), end: vi.fn(async () => undefined), on: vi.fn(), query: vi.fn() }
  }),
}))

import { connectPostgres } from '../dbPostgres'
import type { SshHop } from '../sshHop'

const config = { dbType: 'postgresql' as const, host: 'db.internal', port: 5432, username: 'app', password: 'pw', database: 'appdb', ssl: 'verify-full' as const }

beforeEach(() => { fake.options.length = 0 })

describe('connectPostgres and SSH', () => {
  it('dials TCP itself when there is no SSH host', async () => {
    await connectPostgres(config)
    expect(fake.options[0].stream).toBeUndefined()
    expect(fake.options[0]).toMatchObject({ host: 'db.internal', port: 5432 })
  })

  it('gives every pooled client its own channel through the hop, keeping the real host for TLS', async () => {
    const sockets = [{ id: 1 }, { id: 2 }]
    const hop = { socket: vi.fn(() => sockets[hop.socket.mock.calls.length - 1]) }
    await connectPostgres(config, hop as unknown as SshHop)
    const { stream, host, ssl } = fake.options[0] as { stream: () => unknown; host: string; ssl: unknown }
    expect(host).toBe('db.internal')
    expect(ssl).toEqual({ rejectUnauthorized: true })
    expect(stream()).toBe(sockets[0])
    expect(stream()).toBe(sockets[1])
    expect(hop.socket).toHaveBeenCalledTimes(2)
  })
})
