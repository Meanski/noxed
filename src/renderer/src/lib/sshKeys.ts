export type SshKey = Awaited<ReturnType<Window['api']['sshKeys']['list']>>[number]

const TYPE_LABELS: Record<string, string> = {
  'ssh-ed25519': 'ED25519',
  'ssh-rsa': 'RSA',
  'ssh-dss': 'DSA',
  'sk-ssh-ed25519@openssh.com': 'ED25519-SK',
  'sk-ecdsa-sha2-nistp256@openssh.com': 'ECDSA-SK',
}

/** "ED25519 256 · passphrase", the way `ssh-keygen -l` names a key, plus whether it's encrypted. */
export function describeKeyType(key: Pick<SshKey, 'type' | 'bits' | 'encrypted'>): string {
  const label = TYPE_LABELS[key.type] ?? (key.type.startsWith('ecdsa-') ? 'ECDSA' : key.type)
  const parts = [key.bits ? `${label} ${key.bits}` : label]
  if (key.encrypted === true) parts.push('passphrase')
  if (key.encrypted === null) parts.push('public key only')
  return parts.join(' · ')
}

/** The first of id_<type>, id_<type>_2, … that no existing key uses. */
export function freeKeyName(type: 'ed25519' | 'rsa', existing: readonly string[]): string {
  const base = `id_${type}`
  if (!existing.includes(base)) return base
  let n = 2
  while (existing.includes(`${base}_${n}`)) n++
  return `${base}_${n}`
}

/** Saved connections a key can be used with or installed on. */
export function speaksSsh(session: { type?: string }): boolean {
  const type = session.type ?? 'ssh'
  return type === 'ssh' || type === 'sftp'
}
