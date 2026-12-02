import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { lstatSync, realpathSync, statSync } from 'node:fs'

const MAX_KEY_FILE_SIZE = 64 * 1024
const MAX_KUBECONFIG_FILE_SIZE = 1024 * 1024

/** The user's OpenSSH folder: where generated keys are written and listed from. */
export const SSH_KEY_DIR = resolve(homedir(), '.ssh')

const ALLOWED_KEY_DIRS = [
  SSH_KEY_DIR,
  resolve(homedir(), '.config', 'ssh'),
  resolve(homedir(), '.pem'),
]

const ALLOWED_KUBECONFIG_DIRS = [
  resolve(homedir(), '.kube'),
  resolve(homedir(), '.config', 'kube'),
  resolve(homedir(), '.config', 'k8s'),
  resolve(homedir(), '.config', 'kubernetes'),
]

// The app's managed kubeconfig folder (imported copies) lives under Electron's
// userData path, which is only known at runtime.
export function registerAllowedKubeconfigDir(dir: string): void {
  const resolved = resolve(dir)
  if (!ALLOWED_KUBECONFIG_DIRS.includes(resolved)) ALLOWED_KUBECONFIG_DIRS.push(resolved)
}

export type PathCheck = { ok: true; resolved: string } | { ok: false; reason: string }

function checkPathBase(rawPath: string): { resolved: string } | { error: string } {
  if (!rawPath || typeof rawPath !== 'string') return { error: 'Path is required' }
  const expanded = rawPath.replace(/^~/, homedir())
  const resolved = normalize(resolve(expanded))
  if (resolved.includes('\0')) return { error: 'Invalid path: contains null bytes' }
  return { resolved }
}

/**
 * Whether `child` is `dir` or inside it. path.relative handles both separator
 * styles, Windows drive letters and Windows' case-insensitive paths, which a
 * `startsWith(dir + '/')` check gets wrong.
 */
export function isWithin(child: string, dir: string): boolean {
  const rel = relative(dir, child)
  // Only a `..` segment leaves `dir`; a child named `..cache` stays inside.
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
}

function isInsideAny(resolvedPath: string, dirs: string[]): boolean {
  return dirs.some((dir) => isWithin(resolvedPath, dir))
}

// A symlink inside an allowed folder may point anywhere, so paths are judged
// by where they really live. For a path that doesn't exist yet, the nearest
// existing parent is resolved and the rest re-appended.
function realPathOrSelf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : join(realPathOrSelf(parent), basename(path))
  }
}

function checkAllowedFile(rawPath: string, allowedDirs: string[], maxBytes: number, label: string): PathCheck {
  const base = checkPathBase(rawPath)
  if ('error' in base) return { ok: false, reason: base.error }
  if (!isInsideAny(base.resolved, allowedDirs) || !isInsideAny(realPathOrSelf(base.resolved), allowedDirs.map(realPathOrSelf))) {
    return { ok: false, reason: `Access denied: ${label} path must be inside an allowed directory` }
  }
  try {
    const stat = statSync(base.resolved)
    if (!stat.isFile()) return { ok: false, reason: 'Path is not a regular file' }
    if (stat.size > maxBytes) {
      return { ok: false, reason: `File too large (${stat.size} bytes). Max allowed: ${maxBytes} bytes` }
    }
  } catch {
    return { ok: false, reason: 'File does not exist or is not accessible' }
  }
  return { ok: true, resolved: base.resolved }
}

export function isAllowedKeyPath(rawPath: string): PathCheck {
  return checkAllowedFile(rawPath, ALLOWED_KEY_DIRS, MAX_KEY_FILE_SIZE, 'key')
}

/**
 * Checks a key file about to be created: it must not exist yet and must land
 * inside an allowed key directory, judged through symlinks like reads are.
 * The caller still opens it exclusively, so a file appearing after this check
 * is never overwritten.
 */
export function isAllowedNewKeyPath(rawPath: string): PathCheck {
  const base = checkPathBase(rawPath)
  if ('error' in base) return { ok: false, reason: base.error }
  if (!isInsideAny(base.resolved, ALLOWED_KEY_DIRS) || !isInsideAny(realPathOrSelf(base.resolved), ALLOWED_KEY_DIRS.map(realPathOrSelf))) {
    return { ok: false, reason: 'Access denied: key path must be inside an allowed directory' }
  }
  try {
    lstatSync(base.resolved)
    return { ok: false, reason: `${basename(base.resolved)} already exists` }
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') return { ok: false, reason: 'Key path is not accessible' }
  }
  return { ok: true, resolved: base.resolved }
}

export function isAllowedKubeconfigPath(rawPath: string): PathCheck {
  return checkAllowedFile(rawPath, ALLOWED_KUBECONFIG_DIRS, MAX_KUBECONFIG_FILE_SIZE, 'kubeconfig')
}

/** `real` is where the path resolves through symlinks: open that, not `resolved`, to avoid a swap after the check. */
export function isInsideHome(rawPath: string): { ok: true; resolved: string; real: string } | { ok: false; reason: string } {
  const base = checkPathBase(rawPath)
  if ('error' in base) return { ok: false, reason: base.error }
  const home = homedir()
  const real = realPathOrSelf(base.resolved)
  if (!isWithin(base.resolved, home) || !isWithin(real, realPathOrSelf(home))) {
    return { ok: false, reason: 'Path must be inside your home directory' }
  }
  return { ok: true, resolved: base.resolved, real }
}

const MAX_DIR_PATH_LENGTH = 1024

/**
 * A folder noxed may write files into (session logs): an absolute path, given
 * as such rather than relative to wherever noxed runs, that really lives
 * inside the home folder.
 */
export function isAllowedWritableDir(rawPath: unknown): PathCheck {
  if (typeof rawPath !== 'string' || rawPath.trim() === '') return { ok: false, reason: 'Folder is required' }
  if (rawPath.length > MAX_DIR_PATH_LENGTH) return { ok: false, reason: 'Folder path is too long' }
  if (rawPath.includes('\0')) return { ok: false, reason: 'Invalid path: contains null bytes' }
  if (!isAbsolute(rawPath)) return { ok: false, reason: 'Folder must be an absolute path' }
  const check = isInsideHome(rawPath)
  return check.ok ? { ok: true, resolved: check.real } : check
}

const BLOCKED_REDIS_COMMANDS = new Set([
  'flushall', 'flushdb', 'shutdown', 'debug', 'slaveof', 'replicaof',
  'config', 'bgsave', 'bgrewriteaof', 'cluster', 'migrate',
  'restore', 'swapdb', 'failover', 'reset', 'acl',
  'module', 'pfselftest', 'pfdebug', 'replconf', 'psync',
  'monitor', 'subscribe', 'psubscribe', 'unsubscribe', 'punsubscribe',
  'client',
])

export function isBlockedRedisCommand(command: string): boolean {
  const cmd = command.trim().split(/\s+/)[0]?.toLowerCase()
  return BLOCKED_REDIS_COMMANDS.has(cmd ?? '')
}

export function getBlockedRedisCommands(): string[] {
  return [...BLOCKED_REDIS_COMMANDS].sort((a, b) => a.localeCompare(b))
}

// Extension check is only a cheap pre-filter to avoid streaming large binaries;
// the read handlers sniff the first 8KB for null bytes as the real gate, so
// unknown extensions (dotfiles, extensionless configs) are allowed through.
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'bmp', 'ico', 'icns', 'webp', 'heic', 'tiff', 'psd',
  'mp3', 'wav', 'flac', 'ogg', 'aac', 'm4a',
  'mp4', 'mov', 'avi', 'mkv', 'webm', 'm4v',
  'zip', 'gz', 'bz2', 'xz', 'zst', '7z', 'rar', 'tar', 'tgz', 'jar', 'war',
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'exe', 'dll', 'so', 'dylib', 'lib', 'a', 'o', 'bin', 'core', 'wasm', 'node',
  'class', 'pyc', 'pyo', 'rlib',
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  'sqlite', 'sqlite3', 'db', 'mdb',
  'dmg', 'iso', 'img', 'pkg', 'deb', 'rpm',
])

// Commands an AI agent may never run, even with approval: they destroy a
// system faster than a person can read the prompt. A guard rail, not a
// sandbox; the per-command approval is the real control.
const ALWAYS_BLOCKED = new Set(['mkfs', 'wipefs', 'shutdown', 'reboot', 'halt', 'poweroff'])
const PRECIOUS_TARGETS = new Set(['/', '/*', '~', '~/', '~/*', '$HOME', '${HOME}', '*', '.', '..'])

// Words that run the command after them (`sudo rm …`, `{ rm …; }`).
const COMMAND_PREFIXES = new Set(['sudo', 'exec', 'command', 'nohup', 'time', 'nice', '{', '!'])

function blockedSegmentReason(segment: string): string | null {
  const tokens = segment.trim().split(/\s+/).filter(Boolean)
  let start = 0
  while (start < tokens.length - 1 && COMMAND_PREFIXES.has(tokens[start])) start++
  const [cmd = '', ...rest] = tokens.slice(start)
  const base = cmd.split('/').pop() ?? ''
  if (ALWAYS_BLOCKED.has(base) || base.startsWith('mkfs.')) return `${base} is never allowed`
  if (base === 'init' && (rest[0] === '0' || rest[0] === '6')) return 'changing the runlevel is never allowed'
  const flags = rest.filter((t) => t.startsWith('-') && !t.startsWith('--')).join('')
  const recursive = /[rR]/.test(flags) || rest.includes('--recursive')
  if (base === 'rm' && recursive && rest.some((t) => PRECIOUS_TARGETS.has(t))) return 'recursive delete of a root or home directory'
  if ((base === 'chmod' || base === 'chown') && recursive && rest.includes('/')) return `recursive ${base} of /`
  if (base === 'dd' && rest.some((t) => t.startsWith('of=/dev/'))) return 'writing straight to a device'
  return null
}

/**
 * Why a shell command must not run, or null. Each part of a pipeline or
 * command list is checked, including the insides of `$(…)`, backticks and
 * subshells, as is a classic fork bomb.
 */
export function blockedShellCommandReason(command: string): string | null {
  if (command.includes(':(){') || command.includes(':() {')) return 'fork bomb'
  if (/>\s*\/dev\/(sd|nvme|disk|hd|xvd|vd)/.test(command)) return 'writing straight to a disk device'
  for (const segment of command.split(/&&|\|\||[;|&\n`()]/)) {
    const reason = blockedSegmentReason(segment)
    if (reason) return reason
  }
  return null
}

export function isLikelyTextFile(filename: string, sizeBytes: number): boolean {
  if (sizeBytes > 10 * 1024 * 1024) return false

  const basename = filename.split('/').pop() ?? ''
  // A leading dot marks a hidden file (.bashrc, .vimrc), not an extension separator
  const stem = basename.startsWith('.') ? basename.slice(1) : basename
  const lastDot = stem.lastIndexOf('.')
  const ext = lastDot > 0 ? stem.slice(lastDot + 1).toLowerCase() : ''
  return !BINARY_EXTENSIONS.has(ext)
}

const HOSTNAME_RE = /^[a-zA-Z0-9._:-]+$/

export function validateHost(host: unknown, label = 'host'): string {
  if (typeof host !== 'string') throw new Error(`Invalid ${label}`)
  const trimmed = host.trim()
  if (trimmed.length === 0 || trimmed.length > 255) throw new Error(`Invalid ${label}`)
  if (!HOSTNAME_RE.test(trimmed)) throw new Error(`Invalid ${label}: contains illegal characters`)
  return trimmed
}

// Links leave noxed through the OS (shell.openExternal). Terminal output comes
// from remote servers and can carry OSC 8 hyperlinks with any scheme, so only
// web and mail links go out: file:, smb: and custom protocol handlers can open
// local files, leak Windows credentials or start other apps.
const EXTERNAL_SCHEMES = new Set(['http:', 'https:', 'mailto:'])

/** Whether a URL may be handed to the OS to open. */
export function isSafeExternalUrl(url: unknown): url is string {
  if (typeof url !== 'string' || url.length > 2048) return false
  try {
    return EXTERNAL_SCHEMES.has(new URL(url).protocol)
  } catch {
    // Not a URL at all, so nothing to open.
    return false
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** Whether an untrusted value is a canonical UUID, as minted by `randomUUID()`. */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value)
}

export function validatePort(port: unknown, label = 'port'): number {
  const n = typeof port === 'string' ? Number(port) : port
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`Invalid ${label}`)
  }
  return n
}

const K8S_NAME_RE = /^[a-zA-Z0-9]([-a-zA-Z0-9_./:]*[a-zA-Z0-9])?$/

export function validateK8sName(value: unknown, label: string, max = 253): string {
  if (typeof value !== 'string') throw new Error(`Invalid ${label}`)
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed.length > max) throw new Error(`Invalid ${label}`)
  if (!K8S_NAME_RE.test(trimmed)) throw new Error(`Invalid ${label}: contains illegal characters`)
  return trimmed
}
