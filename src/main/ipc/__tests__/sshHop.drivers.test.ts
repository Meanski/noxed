import { describe, it, expect, vi, afterEach } from 'vitest'
import { createServer, connect, type AddressInfo, type Server, type Socket } from 'node:net'

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('../sshPool', () => ({ openJumpThroughShared: vi.fn(), validateSshSessionId: vi.fn() }))
vi.mock('../sessions', () => ({ getSessionById: vi.fn() }))

import { Client } from 'pg'
import Redis from 'ioredis'
import { createConnection } from 'mysql2/promise'
import { ChannelSocket, type SshHop } from '../sshHop'
import { sshHopConnector } from '../redis'

// The real pg, mysql2 and ioredis clients talking through ChannelSocket, with a
// loopback TCP socket standing in for the SSH channel and a scripted server
// on the far side: proves the socket shape the drivers need, not the drivers.

const servers: Server[] = []

function listen(onConnection: (socket: Socket) => void): Promise<number> {
  const server = createServer(onConnection)
  servers.push(server)
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)))
}

function channelTo(port: number): () => Promise<never> {
  return () => new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1', () => resolve(socket as never))
  })
}

afterEach(() => {
  for (const server of servers.splice(0)) server.close()
})

describe('drivers over ChannelSocket', () => {
  it('pg sends its startup message and reports the server\'s answer', async () => {
    let startup = ''
    const port = await listen((socket) => socket.once('data', (data: Buffer) => {
      startup = data.toString('latin1')
      const body = Buffer.from('SFATAL\0C28P01\0Mpassword authentication failed for user "app"\0\0', 'latin1')
      const head = Buffer.alloc(5)
      head.write('E', 0)
      head.writeInt32BE(body.length + 4, 1)
      socket.end(Buffer.concat([head, body]))
    }))
    const client = new Client({
      host: 'db.internal', port: 5432, user: 'app', database: 'appdb', password: 'pw',
      stream: () => ChannelSocket.open(channelTo(port)),
    })
    await expect(client.connect()).rejects.toThrow('password authentication failed for user "app"')
    expect(startup).toContain('appdb')
  })

  it('mysql2 reads the server\'s first packet', async () => {
    const port = await listen((socket) => {
      const payload = Buffer.concat([Buffer.from([0xff, 0x15, 0x04]), Buffer.from('#28000Access denied for user \'app\'', 'latin1')])
      const head = Buffer.alloc(4)
      head.writeUIntLE(payload.length, 0, 3)
      socket.end(Buffer.concat([head, payload]))
    })
    const conn = createConnection({ host: 'db.internal', port: 3306, user: 'app', password: 'pw', database: 'appdb', stream: () => ChannelSocket.open(channelTo(port)) })
    await expect(conn).rejects.toThrow("Access denied for user 'app'")
  })

  it('ioredis runs commands through the hop connector', async () => {
    const port = await listen((socket) => socket.on('data', (data: Buffer) => {
      for (const command of data.toString().split('*').filter(Boolean)) {
        const name = command.split('\r\n')[2]?.toUpperCase()
        if (name === 'INFO') {
          const info = '# Server\r\nredis_version:7.0.0\r\nloading:0\r\n'
          socket.write(`$${info.length}\r\n${info}\r\n`)
        } else if (name === 'GET') {
          socket.write('$5\r\nhello\r\n')
        } else {
          socket.write('+OK\r\n')
        }
      }
    }))
    const hop = { socket: () => ChannelSocket.open(channelTo(port)) }
    const redis = new Redis({
      Connector: sshHopConnector(hop as unknown as SshHop),
      host: 'localhost', port: 6379, lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null,
    })
    redis.on('error', () => undefined)
    await redis.connect()
    expect(await redis.get('k')).toBe('hello')
    redis.disconnect()
  })
})
