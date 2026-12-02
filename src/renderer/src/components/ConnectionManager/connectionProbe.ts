import { readPrivateKey } from '../../lib/sshCredentials'
import type { ConnectionFormState, ConnectionType } from './connectionForm'

interface ProbeTarget {
  type: ConnectionType
  form: Readonly<ConnectionFormState>
  host: string
  port: number
  password: string | undefined
  sshHostId: string | undefined
}

async function probeSsh({ type, form, host, port, password }: ProbeTarget) {
  const target = {
    host,
    port,
    username: form.username.trim(),
    password: form.authType === 'password' ? password : undefined,
    privateKey: form.authType === 'key' ? await readPrivateKey(form.keyPath.trim()) : undefined,
    jumpHostId: form.jumpHostId || undefined,
  }
  if (type === 'ssh') {
    await window.api.ssh.disconnect(await window.api.ssh.connect(target))
  } else {
    await window.api.sftp.disconnect(await window.api.sftp.connect(target))
  }
}

async function probeDatabase({ form, host, port, password, sshHostId }: ProbeTarget) {
  if (form.dbType === 'mongodb') {
    await window.api.mongo.disconnect(await window.api.mongo.connect({
      host,
      port,
      username: form.username.trim() || undefined,
      password,
      authSource: form.authSource.trim() || undefined,
      srv: form.mongoSrv,
      tls: form.sslMode !== 'disable',
      sshHostId,
    }))
    return
  }
  const id = await window.api.database.connect(form.dbType === 'sqlite' ? { dbType: 'sqlite', filePath: form.filePath.trim() } : {
    dbType: form.dbType,
    host,
    port,
    username: form.username.trim(),
    password,
    database: form.databaseName.trim(),
    ssl: form.sslMode,
    sshHostId,
  })
  await window.api.database.disconnect(id)
}

/** Opens and closes the connection the form describes, throwing if it fails. */
export async function probeConnection(target: ProbeTarget): Promise<void> {
  const { type, form, host, port, password, sshHostId } = target
  if (type === 'ssh' || type === 'sftp') return probeSsh(target)
  if (type === 'database') return probeDatabase(target)
  if (type === 'redis') {
    await window.api.redis.disconnect(await window.api.redis.connect({ host, port, password, db: Number.parseInt(form.redisDb), sshHostId }))
  }
}
