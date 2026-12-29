import { ipcMain } from 'electron'
import { utils } from 'ssh2'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { mkdir, open, readFile, readdir, rm } from 'node:fs/promises'
import { AuthError, ValidationError, toMessage } from './errors'
import { isUnlocked } from './keychain'
import { isAllowedKeyPath, isAllowedNewKeyPath, SSH_KEY_DIR } from './security'
import {
  fingerprintSha256, inspectPrivateKey, isReservedSshFileName, isWholeEd25519Line, parsePublicKeyFile, publicKeyBits, publicKeyType,
  validateKeyComment, validateKeyName, validatePassphrase,
} from './sshKeyFormat'
import { installPublicKey } from './sshKeyInstall'

export type SshKeyType = 'ed25519' | 'rsa'

export interface GenerateKeyRequest {
  name: string
  type: SshKeyType
  passphrase: string
  comment: string
}

/** What the renderer learns about a key: never the private key itself. */
export interface SshKeyInfo {
  name: string
  privateKeyPath: string | null
  publicKeyPath: string | null
  type: string
  bits: number | null
  fingerprint: string | null
  comment: string
  /** Null when there's no private key file to tell. */
  encrypted: boolean | null
}

const RSA_BITS = 4096
// OpenSSH's default work factor for passphrase-protected keys.
const KDF_ROUNDS = 16
const MAX_LISTED_FILES = 500

export function defaultKeyComment(): string {
  let user = 'user'
  try {
    user = userInfo().username || user
  } catch (err) {
    // userInfo() throws when the account has no passwd entry (some containers).
    console.error(`[ssh-keys] no user name for the default comment: ${toMessage(err)}`)
  }
  return `${user}@${hostname()}`
}

export function validateGenerateRequest(raw: unknown): GenerateKeyRequest {
  if (!raw || typeof raw !== 'object') throw new ValidationError('Invalid key request')
  const candidate = raw as Record<string, unknown>
  const type = candidate.type ?? 'ed25519'
  if (type !== 'ed25519' && type !== 'rsa') throw new ValidationError('Key type must be ed25519 or rsa')
  return {
    name: validateKeyName(candidate.name),
    type,
    passphrase: validatePassphrase(candidate.passphrase),
    comment: validateKeyComment(candidate.comment) || defaultKeyComment(),
  }
}

interface KeyPairText {
  private: string
  public: string
}

const MAX_GENERATE_TRIES = 20

// ssh2 drops leading zero bytes of a new ed25519 public key, so about one pair
// in 256 comes out too short for any SSH program to read. Such a pair is thrown
// away and another one made.
export async function generatePair(
  request: GenerateKeyRequest,
  generate: (request: GenerateKeyRequest) => Promise<KeyPairText> = generatePairOnce,
): Promise<KeyPairText> {
  for (let tries = 0; tries < MAX_GENERATE_TRIES; tries++) {
    const pair = await generate(request)
    if (request.type !== 'ed25519' || isWholeEd25519Line(pair.public)) return pair
  }
  throw new Error('Could not generate the key: every attempt came out incomplete')
}

function generatePairOnce(request: GenerateKeyRequest): Promise<KeyPairText> {
  const encryption = request.passphrase
    ? { passphrase: request.passphrase, cipher: 'aes256-ctr', rounds: KDF_ROUNDS }
    : {}
  // The async form keeps a 4096-bit RSA generation from freezing the app.
  return new Promise((resolve, reject) => {
    const done = (err: Error | null, pair: KeyPairText) => {
      if (err) reject(new Error(`Could not generate the key: ${err.message}`))
      else resolve(pair)
    }
    if (request.type === 'rsa') utils.generateKeyPair('rsa', { bits: RSA_BITS, comment: request.comment, ...encryption }, done)
    else utils.generateKeyPair('ed25519', { comment: request.comment, ...encryption }, done)
  })
}

// Exclusive create: an existing file (or a symlink planted at the path) makes
// this fail instead of being overwritten. The explicit chmod applies the mode
// whatever the umask.
async function writeNewFile(path: string, contents: string, mode: number): Promise<void> {
  const handle = await open(path, 'wx', mode)
  try {
    await handle.chmod(mode)
    await handle.writeFile(contents, 'utf8')
  } finally {
    await handle.close()
  }
}

function requireNewKeyPath(path: string): string {
  const check = isAllowedNewKeyPath(path)
  if (!check.ok) throw new ValidationError(check.reason)
  return check.resolved
}

function alreadyExists(err: unknown): boolean {
  return (err as NodeJS.ErrnoException).code === 'EEXIST'
}

/** Generates a key pair into ~/.ssh/<name> and <name>.pub, never replacing a file. */
export async function generateKey(request: GenerateKeyRequest): Promise<SshKeyInfo> {
  await mkdir(SSH_KEY_DIR, { recursive: true, mode: 0o700 })
  const privatePath = requireNewKeyPath(join(SSH_KEY_DIR, request.name))
  const publicPath = requireNewKeyPath(join(SSH_KEY_DIR, `${request.name}.pub`))
  const pair = await generatePair(request)

  try {
    await writeNewFile(privatePath, pair.private, 0o600)
  } catch (err) {
    if (alreadyExists(err)) throw new ValidationError(`${request.name} already exists`)
    throw err
  }
  try {
    await writeNewFile(publicPath, `${pair.public}\n`, 0o644)
  } catch (err) {
    // Only the private key this call just created is removed.
    await rm(privatePath, { force: true })
    if (alreadyExists(err)) throw new ValidationError(`${request.name}.pub already exists`)
    throw err
  }
  const info = describeKey(request.name, { path: privatePath, text: pair.private }, { path: publicPath, text: pair.public })
  if (!info) throw new Error('The generated key could not be read back')
  return info
}

interface KeyFile {
  path: string
  text: string
}

interface KeyPair {
  priv?: KeyFile
  pub?: KeyFile
}

function describeKey(name: string, priv: KeyFile | undefined, pub: KeyFile | undefined): SshKeyInfo | null {
  const publicKey = pub ? parsePublicKeyFile(pub.text) : null
  const privateKey = priv ? inspectPrivateKey(priv.text) : null
  if (!publicKey && !privateKey) return null
  const blob = publicKey?.blob ?? privateKey?.publicBlob ?? null
  return {
    name,
    privateKeyPath: privateKey ? priv!.path : null,
    publicKeyPath: publicKey ? pub!.path : null,
    type: publicKey?.type ?? (blob && publicKeyType(blob)) ?? 'unknown',
    bits: blob ? publicKeyBits(blob) : null,
    fingerprint: blob ? fingerprintSha256(blob) : null,
    comment: publicKey?.comment || privateKey?.comment || '',
    encrypted: privateKey ? privateKey.encrypted : null,
  }
}

async function readAllowedKeyFile(path: string): Promise<KeyFile | null> {
  // The same gate as every other key read: inside the key folders through
  // symlinks, a regular file, and small.
  const check = isAllowedKeyPath(path)
  if (!check.ok) return null
  return { path: check.resolved, text: await readFile(check.resolved, 'utf8') }
}

/** Keys in ~/.ssh with their public facts. Private key text is read but never returned. */
export async function listKeys(): Promise<SshKeyInfo[]> {
  let names: string[]
  try {
    names = (await readdir(SSH_KEY_DIR)).slice(0, MAX_LISTED_FILES)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const keys: SshKeyInfo[] = []
  for (const [name, group] of await groupKeyFiles(names)) {
    const info = describeKey(name, group.priv, group.pub)
    if (info) keys.push(info)
  }
  return keys.sort((a, b) => a.name.localeCompare(b.name))
}

/** Pairs each private key file with its `.pub`, by name. */
async function groupKeyFiles(names: string[]): Promise<Map<string, KeyPair>> {
  const groups = new Map<string, KeyPair>()
  for (const fileName of names) {
    if (fileName.startsWith('.') || isReservedSshFileName(fileName)) continue
    const file = await readAllowedKeyFile(join(SSH_KEY_DIR, fileName))
    if (!file) continue
    const isPub = fileName.endsWith('.pub')
    const name = isPub ? fileName.slice(0, -4) : fileName
    const group = groups.get(name) ?? {}
    if (isPub) group.pub = file
    else group.priv = file
    groups.set(name, group)
  }
  return groups
}

// Key files are secrets like stored passwords, so every key operation sits
// behind the lock screen.
function requireUnlocked(): void {
  if (!isUnlocked()) throw new AuthError('App is locked — unlock noxed to manage your SSH keys')
}

export function registerSshKeyHandlers(): void {
  ipcMain.handle('sshkeys:list', () => {
    requireUnlocked()
    return listKeys()
  })
  ipcMain.handle('sshkeys:defaultComment', () => defaultKeyComment())
  ipcMain.handle('sshkeys:generate', (_e, raw: unknown) => {
    requireUnlocked()
    return generateKey(validateGenerateRequest(raw))
  })
  ipcMain.handle('sshkeys:install', (_e, sessionId: unknown, publicKeyPath: unknown) => {
    requireUnlocked()
    return installPublicKey(sessionId, publicKeyPath)
  })
}
