// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { connectSftp } from '../sftpConnect'
import { setAdhocPassword, clearAdhocPassword } from '../sshCredentials'
import { installWindowApi, makeSession } from '../../__tests__/harness'
import type { WindowApiMock } from '../../__tests__/harness'

describe('connectSftp', () => {
  let api: WindowApiMock

  beforeEach(() => {
    api = installWindowApi()
    clearAdhocPassword('adhoc-1')
  })

  it('names a saved session by id so main reuses its shared connection', async () => {
    const id = await connectSftp(makeSession({ id: 'saved-1', authType: 'password', jumpHostId: 'jump-1' }))
    expect(id).toBe('sftp-1')
    expect(api.sftp.connect).toHaveBeenCalledWith({ sessionId: 'saved-1', streamId: undefined })
    expect(api.sessions.getCredentials).not.toHaveBeenCalled()
    expect(api.fs.readFile).not.toHaveBeenCalled()
  })

  it('passes a live stream along with a saved session', async () => {
    await connectSftp(makeSession({ id: 'saved-1' }), 'stream-9')
    expect(api.sftp.connect).toHaveBeenCalledWith({ sessionId: 'saved-1', streamId: 'stream-9' })
  })

  it('piggybacks a quick-connect session on a live stream without any credential lookup', async () => {
    const session = makeSession({ id: 'adhoc-1', adhoc: true, jumpHostId: 'jump-1' })
    await connectSftp(session, 'stream-9')
    expect(api.fs.readFile).not.toHaveBeenCalled()
    expect(api.sftp.connect).toHaveBeenCalledWith({
      host: session.host,
      port: session.port,
      username: session.username,
      password: undefined,
      privateKey: undefined,
      streamId: 'stream-9',
      jumpHostId: 'jump-1',
    })
  })

  it('sends a quick-connect session its in-memory password', async () => {
    setAdhocPassword('adhoc-1', 'pw')
    await connectSftp(makeSession({ id: 'adhoc-1', adhoc: true }))
    expect(api.sessions.getCredentials).not.toHaveBeenCalled()
    expect(api.sftp.connect).toHaveBeenCalledWith(expect.objectContaining({ password: 'pw', streamId: undefined }))
  })

  it('surfaces credential errors for a quick-connect session before connecting', async () => {
    api.fs.readFile.mockRejectedValue(new Error('ENOENT'))
    const session = makeSession({ id: 'adhoc-1', adhoc: true, authType: 'key', keyPath: '/missing/key' })
    await expect(connectSftp(session)).rejects.toThrow('Cannot read private key: /missing/key')
    expect(api.sftp.connect).not.toHaveBeenCalled()
  })
})
