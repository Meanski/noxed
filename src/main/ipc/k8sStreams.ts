import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent, IpcMainEvent } from 'electron'
import * as k8s from '@kubernetes/client-node'
import { PassThrough } from 'node:stream'
import { validateK8sName, validatePort } from './security'
import { ConnectionError, NotFoundError, OwnershipError, ValidationError, toMessage } from './errors'
import { loadKubeConfig, makeClient, validateOptionalKubeconfig, validateNamespace, validateResourceName } from './k8sConfig'
import { logSessions, execSessions, pfSessions, makeId, safeLog, disposeLogSession, disposeExecSession, disposePfSession, startPodForward } from './k8sSessions'
import type { ExecSession } from './k8sSessions'

export function registerK8sStreamHandlers(): void {
  ipcMain.handle('k8s:logsGet', async (_e, context: unknown, namespace: unknown, pod: unknown, container: unknown, tailLines: unknown, kubeconfigPath?: unknown) => {
    const safePath = validateOptionalKubeconfig(kubeconfigPath)
    const safeNs = validateNamespace(namespace)
    const safePod = validateResourceName(pod)
    const safeContainer = validateResourceName(container)
    const tail = Number.isInteger(tailLines) && (tailLines as number) > 0 ? Math.min(tailLines as number, 50_000) : 500
    const kc = loadKubeConfig(safePath)
    const ctx = validateK8sName(context, 'context')
    if (!kc.getContexts().some((c) => c.name === ctx)) throw new ValidationError(`Unknown kube context: ${ctx}`)
    kc.setCurrentContext(ctx)
    const log = new k8s.Log(kc)
    return new Promise<string>((resolve, reject) => {
      const chunks: string[] = []
      const stream = new PassThrough()
      stream.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
      stream.on('end', () => resolve(chunks.join('')))
      log.log(safeNs, safePod, safeContainer, stream, (err) => {
        if (err) reject(new ConnectionError(toMessage(err)))
        else stream.end()
      }, { follow: false, tailLines: tail }).catch((err) => reject(new ConnectionError(toMessage(err))))
    })
  })

  ipcMain.handle('k8s:logsStream', async (event: IpcMainInvokeEvent, context: unknown, namespace: unknown, pod: unknown, container: unknown, tailLines: unknown, kubeconfigPath?: unknown) => {
    const safePath = validateOptionalKubeconfig(kubeconfigPath)
    const safeNs = validateNamespace(namespace)
    const safePod = validateResourceName(pod)
    const safeContainer = validateResourceName(container)
    const tail = Number.isInteger(tailLines) && (tailLines as number) > 0 ? Math.min(tailLines as number, 50_000) : 200
    const sessionId = makeId()
    const kc = loadKubeConfig(safePath)
    const ctx = validateK8sName(context, 'context')
    if (!kc.getContexts().some((c) => c.name === ctx)) throw new ValidationError(`Unknown kube context: ${ctx}`)
    kc.setCurrentContext(ctx)
    const log = new k8s.Log(kc)
    const stream = new PassThrough()
    const senderId = event.sender.id

    stream.on('data', (chunk: Buffer) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('k8s:logChunk', sessionId, chunk.toString())
      }
    })

    const req = await log.log(safeNs, safePod, safeContainer, stream, (err) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('k8s:logEnd', sessionId, err ? toMessage(err) : null)
      }
      logSessions.delete(sessionId)
    }, { follow: true, tailLines: tail })

    logSessions.set(sessionId, { req, senderId })
    return sessionId
  })

  ipcMain.handle('k8s:logsStop', (event: IpcMainInvokeEvent, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    const entry = logSessions.get(sessionId)
    if (!entry) return
    if (entry.senderId !== event.sender.id) throw new OwnershipError('Log session')
    disposeLogSession(sessionId)
  })

  // ── Pod exec ─────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:execStart', async (event: IpcMainInvokeEvent, context: unknown, namespace: unknown, pod: unknown, container: unknown, kubeconfigPath?: unknown) => {
    const safePath = validateOptionalKubeconfig(kubeconfigPath)
    const safeNs = validateNamespace(namespace)
    const safePod = validateResourceName(pod)
    const safeContainer = validateResourceName(container)
    const sessionId = makeId()
    const kc = loadKubeConfig(safePath)
    const ctx = validateK8sName(context, 'context')
    if (!kc.getContexts().some((c) => c.name === ctx)) throw new ValidationError(`Unknown kube context: ${ctx}`)
    kc.setCurrentContext(ctx)
    const exec = new k8s.Exec(kc)
    const senderId = event.sender.id

    const stdin = new PassThrough()
    const stdout = new PassThrough()

    stdout.on('data', (chunk: Buffer) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('k8s:execData', sessionId, chunk.toString())
      }
    })

    const ws = await exec.exec(
      safeNs, safePod, safeContainer,
      ['/bin/sh'],
      stdout, stdout, stdin,
      true,
      (status) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send('k8s:execClose', sessionId, status)
        }
        execSessions.delete(sessionId)
      }
    )

    execSessions.set(sessionId, { stdin, ws: ws as ExecSession['ws'], senderId })
    return sessionId
  })

  ipcMain.on('k8s:execSend', (event: IpcMainEvent, sessionId: unknown, data: unknown) => {
    if (typeof sessionId !== 'string' || typeof data !== 'string') return
    const entry = execSessions.get(sessionId)
    if (entry?.senderId !== event.sender.id) return
    if (Buffer.byteLength(data, 'utf8') > 64 * 1024) return
    entry.stdin.write(data)
  })

  ipcMain.on('k8s:execResize', (event: IpcMainEvent, sessionId: unknown, cols: unknown, rows: unknown) => {
    if (typeof sessionId !== 'string') return
    if (!Number.isInteger(cols) || !Number.isInteger(rows)) return
    if ((cols as number) < 1 || (cols as number) > 1000 || (rows as number) < 1 || (rows as number) > 1000) return
    const entry = execSessions.get(sessionId)
    if (entry?.senderId !== event.sender.id) return
    if (!entry.ws?.send) return
    try {
      const buf = Buffer.alloc(5)
      buf.writeUInt8(4, 0)
      buf.writeUInt16BE(rows as number, 1)
      buf.writeUInt16BE(cols as number, 3)
      entry.ws.send(buf)
    } catch (err) {
      safeLog(`exec resize ${sessionId}`, err)
    }
  })

  ipcMain.handle('k8s:execStop', (event: IpcMainInvokeEvent, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    const entry = execSessions.get(sessionId)
    if (!entry) return
    if (entry.senderId !== event.sender.id) throw new OwnershipError('Exec session')
    disposeExecSession(sessionId)
  })

  // ── Port forwarding ───────────────────────────────────────────────────────────

  ipcMain.handle('k8s:portForwardStart', async (event: IpcMainInvokeEvent, context: unknown, namespace: unknown, podName: unknown, targetPort: unknown, localPort: unknown, kubeconfigPath?: unknown) => {
    const safePath = validateOptionalKubeconfig(kubeconfigPath)
    const safeNs = validateNamespace(namespace)
    const safePod = validateResourceName(podName)
    const safeTarget = validatePort(targetPort, 'target port')
    const ctx = validateK8sName(context, 'context')
    const kc = loadKubeConfig(safePath)
    if (!kc.getContexts().some((c) => c.name === ctx)) throw new ValidationError(`Unknown kube context: ${ctx}`)
    kc.setCurrentContext(ctx)
    return startPodForward(kc, safeNs, safePod, safeTarget, localPort, event.sender.id, {
      context: ctx, namespace: safeNs, podName: safePod, targetPort: safeTarget,
    })
  })

  // Forwards a service port by resolving its endpoints to a ready backing pod —
  // the PortForward API itself can only target pods.
  ipcMain.handle('k8s:servicePortForwardStart', async (event: IpcMainInvokeEvent, context: unknown, namespace: unknown, serviceName: unknown, servicePort: unknown, localPort: unknown, kubeconfigPath?: unknown) => {
    const safeNs = validateNamespace(namespace)
    const safeSvc = validateResourceName(serviceName)
    const safePort = validatePort(servicePort, 'service port')
    const { core, kc } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))

    const svc = (await core.readNamespacedService(safeSvc, safeNs)).body
    const portSpec = svc.spec?.ports?.find(p => p.port === safePort) ?? svc.spec?.ports?.[0]
    if (!portSpec) throw new NotFoundError(`Port ${safePort} on service ${safeSvc}`)

    const eps = (await core.readNamespacedEndpoints(safeSvc, safeNs)).body
    for (const subset of eps.subsets ?? []) {
      const epPort = subset.ports?.length === 1
        ? subset.ports[0]
        : subset.ports?.find(p => p.name === portSpec.name)
      const pod = subset.addresses?.find(a => a.targetRef?.kind === 'Pod')?.targetRef?.name
      if (epPort && pod) {
        return startPodForward(kc, safeNs, pod, epPort.port, localPort, event.sender.id, {
          context: kc.getCurrentContext(), namespace: safeNs, podName: pod, targetPort: epPort.port, service: safeSvc,
        })
      }
    }
    throw new NotFoundError(`Ready endpoint for service ${safeSvc}`)
  })

  ipcMain.handle('k8s:portForwardStop', (event: IpcMainInvokeEvent, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return
    const entry = pfSessions.get(sessionId)
    if (!entry) return
    if (entry.senderId !== event.sender.id) throw new OwnershipError('Port forward')
    disposePfSession(sessionId)
  })

  ipcMain.handle('k8s:portForwardList', (event: IpcMainInvokeEvent) => {
    const senderId = event.sender.id
    return Array.from(pfSessions.entries())
      .filter(([, s]) => s.senderId === senderId)
      .map(([id, s]) => ({ id, ...s.meta }))
  })
}
