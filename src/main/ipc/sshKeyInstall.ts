import type { Client, SFTPWrapper, Stats } from 'ssh2'
import { readFile } from 'node:fs/promises'
import { ConnectionError, ValidationError, toMessage } from './errors'
import { isAllowedKeyPath } from './security'
import { acquireSessionClient, validateSshSessionId } from './sshPool'
import { mergeAuthorizedKey, parsePublicKeyFile, type PublicKeyLine } from './sshKeyFormat'
import { getSessionById } from './sessions'

// Paths are relative to where the SFTP server starts, which is the login
// user's home directory, so this works without knowing the remote home path.
const REMOTE_SSH_DIR = '.ssh'
const REMOTE_AUTHORIZED_KEYS = '.ssh/authorized_keys'
const MAX_AUTHORIZED_KEYS_BYTES = 1024 * 1024
// SFTP status code for a path that doesn't exist.
const SFTP_NO_SUCH_FILE = 2
const S_IFMT = 0o170000
const S_IFDIR = 0o040000

export type InstallResult = { status: 'installed' | 'already-present'; host: string }

function sftpFailure(action: string, err: unknown): ConnectionError {
  return new ConnectionError(`Could not ${action} on the server: ${toMessage(err)}`)
}

function openSftp(client: Client): Promise<SFTPWrapper> {
  return new Promise((resolve, reject) => {
    client.sftp((err, sftp) => (err ? reject(sftpFailure('start SFTP', err)) : resolve(sftp)))
  })
}

function statOrNull(sftp: SFTPWrapper, path: string): Promise<Stats | null> {
  return new Promise((resolve, reject) => {
    sftp.stat(path, (err, stats) => {
      if (!err) return resolve(stats)
      if ((err as Error & { code?: number }).code === SFTP_NO_SUCH_FILE) return resolve(null)
      reject(sftpFailure(`read ~/${path}`, err))
    })
  })
}

function sftpCall(action: string, run: (cb: (err: Error | null | undefined) => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    run((err) => (err ? reject(sftpFailure(action, err)) : resolve()))
  })
}

function readRemoteText(sftp: SFTPWrapper, path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    sftp.readFile(path, (err, data) => (err ? reject(sftpFailure(`read ~/${path}`, err)) : resolve(data.toString('utf8'))))
  })
}

async function ensureRemoteSshDir(sftp: SFTPWrapper): Promise<void> {
  const stats = await statOrNull(sftp, REMOTE_SSH_DIR)
  if (stats) {
    if ((stats.mode & S_IFMT) !== S_IFDIR) throw new ValidationError('~/.ssh on the server is not a directory')
    return
  }
  await sftpCall('create ~/.ssh', (cb) => sftp.mkdir(REMOTE_SSH_DIR, { mode: 0o700 }, cb))
  // mkdir's mode passes through the server's umask, so set it outright.
  await sftpCall('set permissions on ~/.ssh', (cb) => sftp.chmod(REMOTE_SSH_DIR, 0o700, cb))
}

/**
 * Adds a public key to ~/.ssh/authorized_keys on an open SFTP channel, like
 * ssh-copy-id, but with SFTP file operations only: no remote shell command is
 * built, so nothing in the key or paths can be interpreted by a shell.
 */
export async function addAuthorizedKey(sftp: SFTPWrapper, key: PublicKeyLine): Promise<'installed' | 'already-present'> {
  await ensureRemoteSshDir(sftp)
  const stats = await statOrNull(sftp, REMOTE_AUTHORIZED_KEYS)
  if (!stats) {
    const content = mergeAuthorizedKey('', key) as string
    // 'wx' is an exclusive create, so a file that appeared meanwhile is never truncated.
    await sftpCall('create ~/.ssh/authorized_keys', (cb) => sftp.writeFile(REMOTE_AUTHORIZED_KEYS, content, { flag: 'wx', mode: 0o600 }, cb))
    await sftpCall('set permissions on ~/.ssh/authorized_keys', (cb) => sftp.chmod(REMOTE_AUTHORIZED_KEYS, 0o600, cb))
    return 'installed'
  }
  if ((stats.size ?? 0) > MAX_AUTHORIZED_KEYS_BYTES) {
    throw new ValidationError('~/.ssh/authorized_keys on the server is too large to update safely')
  }
  const existing = await readRemoteText(sftp, REMOTE_AUTHORIZED_KEYS)
  const merged = mergeAuthorizedKey(existing, key)
  if (merged === null) return 'already-present'
  // Appending only the new tail leaves the existing keys untouched even if
  // the write is interrupted, unlike rewriting the whole file.
  const tail = merged.slice(existing.length)
  await sftpCall('update ~/.ssh/authorized_keys', (cb) => sftp.appendFile(REMOTE_AUTHORIZED_KEYS, tail, cb))
  return 'installed'
}

async function readLocalPublicKey(rawPath: unknown): Promise<PublicKeyLine> {
  if (typeof rawPath !== 'string' || !rawPath.endsWith('.pub')) throw new ValidationError('Choose a public key (.pub) file')
  const check = isAllowedKeyPath(rawPath)
  if (!check.ok) throw new ValidationError(check.reason)
  const key = parsePublicKeyFile(await readFile(check.resolved, 'utf8'))
  if (!key) throw new ValidationError('That file does not contain an OpenSSH public key')
  return key
}

/** Installs a local public key on a saved server over its shared connection. */
export async function installPublicKey(rawSessionId: unknown, rawPublicKeyPath: unknown): Promise<InstallResult> {
  const sessionId = validateSshSessionId(rawSessionId)
  const key = await readLocalPublicKey(rawPublicKeyPath)
  const session = getSessionById(sessionId)
  const host = session?.label || session?.host || 'the server'

  const lease = await acquireSessionClient(sessionId)
  try {
    const sftp = await openSftp(lease.client)
    try {
      return { status: await addAuthorizedKey(sftp, key), host }
    } finally {
      sftp.end()
    }
  } finally {
    lease.dispose()
  }
}
