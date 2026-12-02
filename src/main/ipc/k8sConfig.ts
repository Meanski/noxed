import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as k8s from '@kubernetes/client-node'
import { join } from 'node:path'
import { isAllowedKubeconfigPath, validateK8sName } from './security'
import { ConnectionError, ValidationError } from './errors'

export interface CachedConfig {
  kc: k8s.KubeConfig
  loadedAt: number
}

export const KUBE_CONFIG_TTL_MS = 30_000
export const MAX_KUBECONFIG_IMPORT_BYTES = 1024 * 1024
export const configCache = new Map<string, CachedConfig>()

export function managedKubeconfigDir(): string {
  return join(app.getPath('userData'), 'kubeconfigs')
}

export function cacheKey(kubeconfigPath?: string): string {
  return kubeconfigPath ?? '<default>'
}

export function loadKubeConfig(kubeconfigPath?: string): k8s.KubeConfig {
  const key = cacheKey(kubeconfigPath)
  const cached = configCache.get(key)
  if (cached && Date.now() - cached.loadedAt < KUBE_CONFIG_TTL_MS) return cached.kc

  const kc = new k8s.KubeConfig()
  if (kubeconfigPath) {
    const check = isAllowedKubeconfigPath(kubeconfigPath)
    if (!check.ok) throw new ValidationError(check.reason)
    kc.loadFromFile(check.resolved)
  } else {
    kc.loadFromDefault()
  }
  configCache.set(key, { kc, loadedAt: Date.now() })
  return kc
}

export function makeClient(rawContext: unknown, kubeconfigPath?: string) {
  const context = validateK8sName(rawContext, 'context')
  const kc = loadKubeConfig(kubeconfigPath)
  if (!kc.getContexts().some((c) => c.name === context)) {
    throw new ValidationError(`Unknown kube context: ${context}`)
  }
  kc.setCurrentContext(context)
  return {
    core: kc.makeApiClient(k8s.CoreV1Api),
    apps: kc.makeApiClient(k8s.AppsV1Api),
    networking: kc.makeApiClient(k8s.NetworkingV1Api),
    batch: kc.makeApiClient(k8s.BatchV1Api),
    kc,
  }
}

export function validateOptionalKubeconfig(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') throw new ValidationError('Invalid kubeconfig path')
  const check = isAllowedKubeconfigPath(value)
  if (!check.ok) throw new ValidationError(check.reason)
  return check.resolved
}

export function validateNamespace(value: unknown): string {
  return validateK8sName(value, 'namespace', 63)
}

export function validateResourceName(value: unknown): string {
  return validateK8sName(value, 'resource name', 253)
}

export function contextsWithServer(kc: k8s.KubeConfig): { name: string; server: string }[] {
  const clusters = kc.getClusters()
  return kc.getContexts().map(ctx => {
    const cluster = clusters.find(c => c.name === ctx.cluster)
    return { name: ctx.name, server: cluster?.server ?? '' }
  })
}

function statusMessage(body: unknown): string | undefined {
  let status = body
  if (typeof body === 'string') {
    try {
      status = JSON.parse(body)
    } catch {
      return undefined // not a Status object: fall back to the HTTP code
    }
  }
  const message = (status as { message?: unknown } | null)?.message
  return typeof message === 'string' && message ? message : undefined
}

/**
 * What the API server said about a failed call. ApiException's own `message`
 * is a dump of the status code, body and every response header, which is not
 * something to put in front of the user.
 */
export function describeK8sError(err: k8s.ApiException<unknown>): string {
  return statusMessage(err.body) ?? `Kubernetes API request failed (HTTP ${err.code})`
}

/** Registers a handler whose Kubernetes API failures reach the renderer as a readable ConnectionError. */
export function handleK8s(channel: string, handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args: unknown[]) => {
    try {
      return await handler(event, ...args)
    } catch (err) {
      if (err instanceof k8s.ApiException) throw new ConnectionError(describeK8sError(err), { cause: err })
      throw err
    }
  })
}
