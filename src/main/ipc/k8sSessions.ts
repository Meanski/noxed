import * as k8s from '@kubernetes/client-node'
import * as net from 'node:net'
import { PassThrough } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { validatePort } from './security'
import { ConnectionError, toMessage } from './errors'

export interface OwnedSession { senderId: number }
export interface LogSession extends OwnedSession { controller: AbortController }
export interface ExecSession extends OwnedSession {
  stdin: PassThrough
  ws: { close?: () => void; send?: (data: Buffer) => void } | undefined
}
export interface PfMeta {
  context: string
  namespace: string
  podName: string
  targetPort: number
  localPort: number
  service?: string
}
export interface PfSession extends OwnedSession { server: net.Server; sockets: Set<net.Socket>; meta: PfMeta }

export const logSessions = new Map<string, LogSession>()
export const execSessions = new Map<string, ExecSession>()
export const pfSessions = new Map<string, PfSession>()

export function makeId(): string { return `k8s_${randomUUID()}` }

export function safeLog(message: string, err: unknown): void {
  console.error(`[k8s] ${message}: ${toMessage(err)}`)
}

// Sessions are only ever added through these, so the maps are written and
// read by the module that owns their cleanup.
export function trackLogSession(id: string, session: LogSession): void {
  logSessions.set(id, session)
}

export function trackExecSession(id: string, session: ExecSession): void {
  execSessions.set(id, session)
}

export function disposeLogSession(id: string): void {
  const s = logSessions.get(id)
  if (!s) return
  logSessions.delete(id)
  try {
    s.controller.abort()
  } catch (err) {
    safeLog(`abort log stream ${id}`, err)
  }
}

export function disposeExecSession(id: string): void {
  const s = execSessions.get(id)
  if (!s) return
  execSessions.delete(id)
  try { s.ws?.close?.() } catch (err) { safeLog(`close exec ws ${id}`, err) }
  try { s.stdin.end() } catch (err) { safeLog(`end exec stdin ${id}`, err) }
}

export function disposePfSession(id: string): void {
  const s = pfSessions.get(id)
  if (!s) return
  pfSessions.delete(id)
  for (const sock of s.sockets) {
    try { sock.destroy() } catch (err) { safeLog(`destroy pf socket ${id}`, err) }
  }
  s.sockets.clear()
  try { s.server.close() } catch (err) { safeLog(`close pf server ${id}`, err) }
}

export function disposeK8sSessionsForSender(senderId: number): void {
  for (const [id, s] of logSessions) if (s.senderId === senderId) disposeLogSession(id)
  for (const [id, s] of execSessions) if (s.senderId === senderId) disposeExecSession(id)
  for (const [id, s] of pfSessions) if (s.senderId === senderId) disposePfSession(id)
}

export function startPodForward(
  kc: k8s.KubeConfig,
  namespace: string,
  podName: string,
  targetPort: number,
  localPort: unknown,
  senderId: number,
  meta: Omit<PfMeta, 'localPort'>,
): Promise<{ id: string; localPort: number }> {
  if (localPort !== undefined && localPort !== null && localPort !== 0) {
    validatePort(localPort, 'local port')
  }
  const sessionId = makeId()
  const forward = new k8s.PortForward(kc)
  const sockets = new Set<net.Socket>()

  return new Promise<{ id: string; localPort: number }>((resolve, reject) => {
    const server = net.createServer((socket) => {
      sockets.add(socket)
      socket.on('close', () => sockets.delete(socket))
      socket.on('error', (err) => safeLog(`pf socket ${sessionId}`, err))
      forward.portForward(namespace, podName, [targetPort], socket, null, socket)
        .catch((err) => {
          safeLog(`pf forward ${sessionId}`, err)
          socket.destroy()
        })
    })

    server.on('error', (err) => reject(new ConnectionError(toMessage(err))))
    server.listen(localPort && Number(localPort) > 0 ? Number(localPort) : 0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo
      pfSessions.set(sessionId, { server, sockets, senderId, meta: { ...meta, localPort: addr.port } })
      resolve({ id: sessionId, localPort: addr.port })
    })
  })
}
