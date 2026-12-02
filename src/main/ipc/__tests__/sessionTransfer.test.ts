import { describe, it, expect } from 'vitest'
import { serializeSessions, parseSessionsExport, connectionDedupKey, mergeImportedSessions } from '../sessionTransfer'
import { ValidationError } from '../errors'
import type { Session } from '../sessions'

function makeSession(overrides: Partial<Session> = {}): Session {
  return {
    id: 'abc-123',
    label: 'Web Server',
    host: 'web.example.com',
    port: 22,
    username: 'deploy',
    authType: 'key',
    keyPath: '~/.ssh/id_ed25519',
    createdAt: 1700000000000,
    type: 'ssh',
    hasPassword: true,
    ...overrides,
  }
}

describe('serializeSessions', () => {
  it('produces a versioned document without ids, timestamps, or credential flags', () => {
    const json = serializeSessions([makeSession()])
    const doc = JSON.parse(json)
    expect(doc.format).toBe('noxed-connections')
    expect(doc.version).toBe(1)
    expect(doc.connections).toHaveLength(1)
    expect(doc.connections[0]).not.toHaveProperty('id')
    expect(doc.connections[0]).not.toHaveProperty('createdAt')
    expect(doc.connections[0]).not.toHaveProperty('hasPassword')
    expect(doc.connections[0]).not.toHaveProperty('password')
    expect(doc.connections[0].host).toBe('web.example.com')
  })

  it('round-trips through parseSessionsExport', () => {
    const original = makeSession({ tags: ['prod'], group: 'Acme', isFavorite: true })
    const imported = parseSessionsExport(serializeSessions([original]))
    expect(imported).toHaveLength(1)
    expect(imported[0]).toMatchObject({
      label: 'Web Server',
      host: 'web.example.com',
      port: 22,
      username: 'deploy',
      authType: 'key',
      keyPath: '~/.ssh/id_ed25519',
      tags: ['prod'],
      group: 'Acme',
      isFavorite: true,
    })
  })

  it('round-trips SQLite and MongoDB settings', () => {
    const sqlite = makeSession({ type: 'database', dbType: 'sqlite', host: 'app.sqlite', filePath: '/Users/me/data/app.sqlite' })
    const mongo = makeSession({ type: 'database', dbType: 'mongodb', host: 'cluster0.example.net', authSource: 'admin', mongoSrv: true })
    const [a, b] = parseSessionsExport(serializeSessions([sqlite, mongo]))
    expect(a).toMatchObject({ dbType: 'sqlite', host: 'app.sqlite', filePath: '/Users/me/data/app.sqlite' })
    expect(b).toMatchObject({ dbType: 'mongodb', authSource: 'admin', mongoSrv: true })
  })
})

describe('parseSessionsExport', () => {
  function wrap(connections: unknown[]): string {
    return JSON.stringify({ format: 'noxed-connections', version: 1, connections })
  }

  it('rejects invalid JSON', () => {
    expect(() => parseSessionsExport('not json')).toThrow(ValidationError)
  })

  it('rejects documents without the export format marker', () => {
    expect(() => parseSessionsExport('{"connections": []}')).toThrow(ValidationError)
    expect(() => parseSessionsExport('[]')).toThrow(ValidationError)
  })

  it('rejects JSON documents whose root is not an object', () => {
    expect(() => parseSessionsExport('42')).toThrow(ValidationError)
    expect(() => parseSessionsExport('null')).toThrow(ValidationError)
    expect(() => parseSessionsExport('"noxed-connections"')).toThrow(ValidationError)
  })

  it('drops entries without a host', () => {
    const result = parseSessionsExport(wrap([{ label: 'broken', port: 22 }]))
    expect(result).toEqual([])
  })

  it('keeps kubernetes entries that have a context but no host', () => {
    const result = parseSessionsExport(wrap([{ type: 'kubernetes', contextName: 'prod-cluster' }]))
    expect(result).toHaveLength(1)
    expect(result[0].contextName).toBe('prod-cluster')
  })

  it('never accepts passwords from the import file', () => {
    const result = parseSessionsExport(wrap([{ host: 'a.example.com', password: 'hunter2' }]))
    expect(result[0]).not.toHaveProperty('password')
  })

  it('defaults malformed ports and auth types', () => {
    const result = parseSessionsExport(wrap([
      { host: 'a.example.com', port: 'not-a-port', authType: 'magic' },
    ]))
    expect(result[0].port).toBe(22)
    expect(result[0].authType).toBe('password')
  })

  it('keeps agent authentication', () => {
    expect(parseSessionsExport(wrap([{ host: 'a.example.com', authType: 'agent' }]))[0].authType).toBe('agent')
  })

  it('filters non-string tags', () => {
    const result = parseSessionsExport(wrap([{ host: 'a.example.com', tags: ['ok', 42, null] }]))
    expect(result[0].tags).toEqual(['ok'])
  })

  it('imports every optional string field', () => {
    const result = parseSessionsExport(wrap([{
      host: 'db.example.com',
      type: 'database',
      keyPath: '~/.ssh/id_rsa',
      group: 'Prod',
      color: '#ff0000',
      dbType: 'postgres',
      databaseName: 'app',
      sslMode: 'require',
      kubeconfigPath: '~/.kube/config',
    }]))
    expect(result[0]).toMatchObject({
      type: 'database',
      keyPath: '~/.ssh/id_rsa',
      group: 'Prod',
      color: '#ff0000',
      dbType: 'postgres',
      databaseName: 'app',
      sslMode: 'require',
      kubeconfigPath: '~/.kube/config',
    })
  })

  it('treats blank or non-string optional fields as absent', () => {
    const result = parseSessionsExport(wrap([{
      host: 'a.example.com',
      group: '   ',
      color: 42,
      dbType: null,
      keyPath: '',
    }]))
    expect(result[0].group).toBeUndefined()
    expect(result[0].color).toBeUndefined()
    expect(result[0].dbType).toBeUndefined()
    expect(result[0].keyPath).toBeUndefined()
  })

  it('imports boolean and numeric preferences with strict types', () => {
    const result = parseSessionsExport(wrap([{
      host: 'a.example.com',
      isFavorite: true,
      pollingEnabled: false,
      connectOnStart: true,
      agentForward: true,
      pollingIntervalSeconds: 30,
      redisDb: 3,
    }]))
    expect(result[0]).toMatchObject({
      isFavorite: true,
      pollingEnabled: false,
      connectOnStart: true,
      agentForward: true,
      pollingIntervalSeconds: 30,
      redisDb: 3,
    })
  })

  it('rejects malformed boolean and numeric preferences', () => {
    const result = parseSessionsExport(wrap([{
      host: 'a.example.com',
      isFavorite: 'yes',
      pollingEnabled: 1,
      connectOnStart: null,
      agentForward: 'on',
      pollingIntervalSeconds: Number.NaN,
      redisDb: 2.5,
    }]))
    expect(result[0].isFavorite).toBeUndefined()
    expect(result[0].pollingEnabled).toBeUndefined()
    expect(result[0].connectOnStart).toBeUndefined()
    expect(result[0].agentForward).toBeUndefined()
    expect(result[0].pollingIntervalSeconds).toBeUndefined()
    expect(result[0].redisDb).toBeUndefined()
  })

  it('drops non-object connection entries and unknown types fall back to ssh', () => {
    const result = parseSessionsExport(wrap([
      null,
      'garbage',
      42,
      { host: 'a.example.com', type: 'carrier-pigeon' },
      { host: 'b.example.com', type: 'redis' },
    ]))
    expect(result).toHaveLength(2)
    expect(result[0].type).toBe('ssh')
    expect(result[1].type).toBe('redis')
  })

  it('rejects oversized import payloads', () => {
    const huge = `{"pad":"${'x'.repeat(5 * 1024 * 1024)}"}`
    expect(() => parseSessionsExport(huge)).toThrow(ValidationError)
  })
})

describe('connectionDedupKey', () => {
  it('treats same host, port, user, and type as duplicates', () => {
    const a = makeSession()
    const b = makeSession({ id: 'other', label: 'Different Label' })
    expect(connectionDedupKey(a)).toBe(connectionDedupKey(b))
  })

  it('distinguishes by type and username', () => {
    const ssh = makeSession()
    const sftp = makeSession({ type: 'sftp' })
    const otherUser = makeSession({ username: 'root' })
    expect(connectionDedupKey(ssh)).not.toBe(connectionDedupKey(sftp))
    expect(connectionDedupKey(ssh)).not.toBe(connectionDedupKey(otherUser))
  })
})

describe('the "connect through SSH host" reference', () => {
  const bastion = makeSession({ id: 'ssh-1', label: 'Bastion', host: 'bastion.example.com' })
  const pg = makeSession({ id: 'db-1', label: 'Orders DB', type: 'database', dbType: 'postgresql', host: 'localhost', port: 5432, username: 'app', sshHostId: 'ssh-1' })
  const ids = () => { let n = 0; return () => `new-${++n}` }

  it('travels as the SSH connection\'s position in the file, never as a local id', () => {
    const doc = JSON.parse(serializeSessions([pg, bastion]))
    expect(doc.connections[0]).not.toHaveProperty('sshHostId')
    expect(doc.connections[0].sshHostIndex).toBe(1)
    expect(doc.connections[1]).not.toHaveProperty('sshHostIndex')
  })

  it('is dropped on export when the SSH connection is not part of it', () => {
    const doc = JSON.parse(serializeSessions([pg]))
    expect(doc.connections[0]).not.toHaveProperty('sshHostId')
    expect(doc.connections[0]).not.toHaveProperty('sshHostIndex')
  })

  it('is renumbered on import when invalid entries before it are dropped', () => {
    const json = JSON.stringify({ format: 'noxed-connections', connections: [
      { label: 'broken' },
      { type: 'database', host: 'localhost', port: 5432, username: 'app', sshHostIndex: 3 },
      'junk',
      { type: 'ssh', host: 'bastion.example.com', port: 22, username: 'deploy' },
    ] })
    const parsed = parseSessionsExport(json)
    expect(parsed).toHaveLength(2)
    expect(parsed[0].sshHostIndex).toBe(1)
  })

  it('is ignored on import unless it points at another SSH connection in the file', () => {
    const json = JSON.stringify({ format: 'noxed-connections', connections: [
      { type: 'redis', host: 'localhost', port: 6379, username: '', sshHostIndex: 1 },
      { type: 'database', host: 'db.example.com', port: 5432, username: 'app', sshHostIndex: 0 },
      { type: 'redis', host: 'cache', port: 6379, username: '', sshHostIndex: 2 },
      { type: 'redis', host: 'cache2', port: 6379, username: '', sshHostIndex: 99 },
      { type: 'redis', host: 'cache3', port: 6379, username: '', sshHostIndex: '3' },
    ] })
    for (const s of parseSessionsExport(json)) expect(s.sshHostIndex).toBeUndefined()
  })

  it('becomes the id of the imported SSH connection, even one further down the file', () => {
    const incoming = parseSessionsExport(serializeSessions([pg, bastion]))
    const { sessions, imported, skipped } = mergeImportedSessions([], incoming, ids(), 5)
    expect({ imported, skipped }).toEqual({ imported: 2, skipped: 0 })
    expect(sessions[0]).toMatchObject({ id: 'new-1', host: 'localhost', sshHostId: 'new-2', createdAt: 5 })
    expect(sessions[1]).toMatchObject({ id: 'new-2', host: 'bastion.example.com' })
    expect(sessions[1]).not.toHaveProperty('sshHostIndex')
  })

  it('points at the saved SSH connection when that one is skipped as a duplicate', () => {
    const saved = makeSession({ id: 'mine', host: 'bastion.example.com' })
    const incoming = parseSessionsExport(serializeSessions([pg, bastion]))
    const { sessions, imported, skipped } = mergeImportedSessions([saved], incoming, ids(), 5)
    expect({ imported, skipped }).toEqual({ imported: 1, skipped: 1 })
    expect(sessions).toHaveLength(2)
    expect(sessions[1]).toMatchObject({ host: 'localhost', sshHostId: 'mine' })
  })

  it('tells apart the same localhost database on two different SSH hosts', () => {
    const other = makeSession({ id: 'ssh-2', host: 'other.example.com' })
    const pgOther = { ...pg, id: 'db-2', sshHostId: 'ssh-2' }
    const direct = { ...pg, id: 'db-3', sshHostId: undefined }
    const incoming = parseSessionsExport(serializeSessions([bastion, other, pg, pgOther, direct]))
    const { sessions, skipped } = mergeImportedSessions([], incoming, ids(), 5)
    expect(skipped).toBe(0)
    expect(sessions.map((s) => s.sshHostId)).toEqual([undefined, undefined, 'new-1', 'new-2', undefined])
  })

  it('still skips a database through SSH that is already saved through the same host', () => {
    const incoming = parseSessionsExport(serializeSessions([pg, bastion]))
    const { imported, skipped } = mergeImportedSessions([pg, bastion], incoming, ids(), 5)
    expect({ imported, skipped }).toEqual({ imported: 0, skipped: 2 })
  })

  it('keeps the dedup key of direct connections unchanged', () => {
    expect(connectionDedupKey(bastion)).toBe('ssh|bastion.example.com|22|deploy|')
    expect(connectionDedupKey(pg, 'k')).toBe('database|localhost|5432|app||via:k')
  })
})
