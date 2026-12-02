import { describe, it, expect, vi, beforeEach } from 'vitest'

const fake = vi.hoisted(() => ({ options: [] as Array<Record<string, unknown>> }))
vi.mock('mysql2/promise', () => ({
  default: {
    createPool: vi.fn((options: Record<string, unknown>) => {
      fake.options.push(options)
      return { getConnection: vi.fn(async () => ({ release: vi.fn() })), end: vi.fn(async () => undefined), query: vi.fn() }
    }),
  },
}))

import { connectMysql } from '../dbMysql'
import type { SshHop } from '../sshHop'

const config = { dbType: 'mariadb' as const, host: 'maria.internal', port: 3306, username: 'app', password: 'pw', database: 'appdb', ssl: 'require' as const }

beforeEach(() => { fake.options.length = 0 })

describe('connectMysql and SSH', () => {
  it('dials TCP itself when there is no SSH host', async () => {
    await connectMysql(config)
    expect(fake.options[0].stream).toBeUndefined()
    expect(fake.options[0]).toMatchObject({ host: 'maria.internal', port: 3306 })
  })

  it('gives every pooled connection its own channel through the hop, keeping the real host for TLS', async () => {
    const hop = { socket: vi.fn(() => ({ fresh: true })) }
    const conn = await connectMysql(config, hop as unknown as SshHop)
    expect(conn.type).toBe('mariadb')
    const { stream, host } = fake.options[0] as { stream: () => unknown; host: string }
    expect(host).toBe('maria.internal')
    expect(stream()).toEqual({ fresh: true })
    stream()
    expect(hop.socket).toHaveBeenCalledTimes(2)
  })
})
