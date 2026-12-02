import { ipcMain } from 'electron'
import { isUnlocked } from './keychain'
import { ValidationError } from './errors'
import { makeClient, validateOptionalKubeconfig, validateNamespace, validateResourceName } from './k8sConfig'

export function registerK8sResourceHandlers(): void {
  ipcMain.handle('k8s:namespaces', async (_e, context: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.listNamespace()
    return res.body.items.map(n => n.metadata?.name ?? '')
  })

  // ── Pods ────────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:pods', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.listNamespacedPod(validateNamespace(namespace))
    return res.body.items.map(p => ({
      name: p.metadata?.name ?? '',
      namespace: p.metadata?.namespace ?? '',
      status: p.status?.phase ?? 'Unknown',
      ready: `${p.status?.containerStatuses?.filter(c => c.ready).length ?? 0}/${p.spec?.containers?.length ?? 0}`,
      restarts: p.status?.containerStatuses?.reduce((sum, c) => sum + c.restartCount, 0) ?? 0,
      age: p.metadata?.creationTimestamp,
      node: p.spec?.nodeName ?? '',
      containers: p.spec?.containers?.map(c => c.name) ?? [],
    }))
  })

  ipcMain.handle('k8s:deletePod', async (_e, context: unknown, namespace: unknown, name: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    await core.deleteNamespacedPod(validateResourceName(name), validateNamespace(namespace))
  })

  // ── Deployments ─────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:deployments', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { apps } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await apps.listNamespacedDeployment(validateNamespace(namespace))
    return res.body.items.map(d => ({
      name: d.metadata?.name ?? '',
      namespace: d.metadata?.namespace ?? '',
      ready: `${d.status?.readyReplicas ?? 0}/${d.spec?.replicas ?? 0}`,
      available: d.status?.availableReplicas ?? 0,
      replicas: d.spec?.replicas ?? 0,
      age: d.metadata?.creationTimestamp,
    }))
  })

  ipcMain.handle('k8s:scaleDeployment', async (_e, context: unknown, namespace: unknown, name: unknown, replicas: unknown, kubeconfigPath?: unknown) => {
    if (!Number.isInteger(replicas) || (replicas as number) < 0 || (replicas as number) > 10_000) {
      throw new ValidationError('Invalid replica count')
    }
    const { apps } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    await apps.patchNamespacedDeployment(validateResourceName(name), validateNamespace(namespace),
      { spec: { replicas: replicas as number } },
      undefined, undefined, undefined, undefined,
      undefined,
      { headers: { 'Content-Type': 'application/merge-patch+json' } }
    )
  })

  ipcMain.handle('k8s:restartDeployment', async (_e, context: unknown, namespace: unknown, name: unknown, kubeconfigPath?: unknown) => {
    const { apps } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const patch = {
      spec: {
        template: {
          metadata: {
            annotations: { 'kubectl.kubernetes.io/restartedAt': new Date().toISOString() }
          }
        }
      }
    }
    await apps.patchNamespacedDeployment(validateResourceName(name), validateNamespace(namespace), patch,
      undefined, undefined, undefined, undefined,
      undefined,
      { headers: { 'Content-Type': 'application/merge-patch+json' } }
    )
  })

  // ── StatefulSets ────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:statefulsets', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { apps } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await apps.listNamespacedStatefulSet(validateNamespace(namespace))
    return res.body.items.map(s => ({
      name: s.metadata?.name ?? '',
      namespace: s.metadata?.namespace ?? '',
      ready: `${s.status?.readyReplicas ?? 0}/${s.spec?.replicas ?? 0}`,
      replicas: s.spec?.replicas ?? 0,
      age: s.metadata?.creationTimestamp,
    }))
  })

  // ── DaemonSets ──────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:daemonsets', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { apps } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await apps.listNamespacedDaemonSet(validateNamespace(namespace))
    return res.body.items.map(d => ({
      name: d.metadata?.name ?? '',
      namespace: d.metadata?.namespace ?? '',
      desired: d.status?.desiredNumberScheduled ?? 0,
      ready: d.status?.numberReady ?? 0,
      available: d.status?.numberAvailable ?? 0,
      age: d.metadata?.creationTimestamp,
    }))
  })

  // ── ReplicaSets ─────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:replicasets', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { apps } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await apps.listNamespacedReplicaSet(validateNamespace(namespace))
    return res.body.items
      .filter(r => (r.spec?.replicas ?? 0) > 0 || (r.status?.replicas ?? 0) > 0)
      .map(r => ({
        name: r.metadata?.name ?? '',
        namespace: r.metadata?.namespace ?? '',
        desired: r.spec?.replicas ?? 0,
        ready: r.status?.readyReplicas ?? 0,
        age: r.metadata?.creationTimestamp,
      }))
  })

  // ── Jobs ────────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:jobs', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { batch } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await batch.listNamespacedJob(validateNamespace(namespace))
    return res.body.items.map(j => ({
      name: j.metadata?.name ?? '',
      namespace: j.metadata?.namespace ?? '',
      completions: `${j.status?.succeeded ?? 0}/${j.spec?.completions ?? 1}`,
      failed: j.status?.failed ?? 0,
      active: j.status?.active ?? 0,
      age: j.metadata?.creationTimestamp,
    }))
  })

  // ── CronJobs ────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:cronjobs', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { batch } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await batch.listNamespacedCronJob(validateNamespace(namespace))
    return res.body.items.map(c => ({
      name: c.metadata?.name ?? '',
      namespace: c.metadata?.namespace ?? '',
      schedule: c.spec?.schedule ?? '',
      lastSchedule: c.status?.lastScheduleTime ?? null,
      active: c.status?.active?.length ?? 0,
      suspended: c.spec?.suspend ?? false,
      age: c.metadata?.creationTimestamp,
    }))
  })

  // ── Services ────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:services', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.listNamespacedService(validateNamespace(namespace))
    return res.body.items.map(s => ({
      name: s.metadata?.name ?? '',
      namespace: s.metadata?.namespace ?? '',
      type: s.spec?.type ?? '',
      clusterIP: s.spec?.clusterIP ?? '',
      externalIP: s.status?.loadBalancer?.ingress?.[0]?.ip ?? s.status?.loadBalancer?.ingress?.[0]?.hostname ?? '',
      ports: s.spec?.ports?.map(p => `${p.port}${p.nodePort ? ':' + p.nodePort : ''}/${p.protocol}`).join(', ') ?? '',
      age: s.metadata?.creationTimestamp,
    }))
  })

  // ── Ingresses ───────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:ingresses', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { networking } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await networking.listNamespacedIngress(validateNamespace(namespace))
    return res.body.items.map(i => ({
      name: i.metadata?.name ?? '',
      namespace: i.metadata?.namespace ?? '',
      hosts: i.spec?.rules?.map(r => r.host ?? '*').join(', ') ?? '',
      address: i.status?.loadBalancer?.ingress?.[0]?.ip ?? i.status?.loadBalancer?.ingress?.[0]?.hostname ?? '',
      ports: '80, 443',
      ingressClass: i.spec?.ingressClassName ?? i.metadata?.annotations?.['kubernetes.io/ingress.class'] ?? '',
      age: i.metadata?.creationTimestamp,
    }))
  })

  // ── ConfigMaps ──────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:configmaps', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.listNamespacedConfigMap(validateNamespace(namespace))
    return res.body.items.map(cm => ({
      name: cm.metadata?.name ?? '',
      namespace: cm.metadata?.namespace ?? '',
      keys: Object.keys(cm.data ?? {}).length,
      age: cm.metadata?.creationTimestamp,
    }))
  })

  // ── Secrets ─────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:secrets', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.listNamespacedSecret(validateNamespace(namespace))
    return res.body.items.map(s => ({
      name: s.metadata?.name ?? '',
      namespace: s.metadata?.namespace ?? '',
      type: s.type ?? '',
      keys: Object.keys(s.data ?? {}).length,
      age: s.metadata?.creationTimestamp,
    }))
  })

  ipcMain.handle('k8s:secretDetail', async (_e, context: unknown, namespace: unknown, name: unknown, kubeconfigPath?: unknown) => {
    if (!isUnlocked()) {
      throw new ValidationError('App must be unlocked to view secret values')
    }
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.readNamespacedSecret(validateResourceName(name), validateNamespace(namespace))
    const raw = res.body.data ?? {}
    const decoded: Record<string, string> = {}
    for (const [k, v] of Object.entries(raw)) {
      decoded[k] = Buffer.from(v, 'base64').toString('utf8')
    }
    return decoded
  })

  // ── Nodes ───────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:nodes', async (_e, context: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.listNode()
    return res.body.items.map(n => {
      const conditions = n.status?.conditions ?? []
      const ready = conditions.find(c => c.type === 'Ready')?.status === 'True'
      const roles = Object.keys(n.metadata?.labels ?? {})
        .filter(k => k.startsWith('node-role.kubernetes.io/'))
        .map(k => k.replace('node-role.kubernetes.io/', ''))
        .join(', ') || 'worker'
      return {
        name: n.metadata?.name ?? '',
        status: ready ? 'Ready' : 'NotReady',
        roles,
        cpu: n.status?.capacity?.cpu ?? '',
        memory: n.status?.capacity?.memory ?? '',
        osImage: n.status?.nodeInfo?.osImage ?? '',
        kubeletVersion: n.status?.nodeInfo?.kubeletVersion ?? '',
        age: n.metadata?.creationTimestamp,
      }
    })
  })

  // ── Events ──────────────────────────────────────────────────────────────────

  ipcMain.handle('k8s:events', async (_e, context: unknown, namespace: unknown, kubeconfigPath?: unknown) => {
    const { core } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const res = await core.listNamespacedEvent(validateNamespace(namespace))
    return [...res.body.items]
      .sort((a, b) => {
        const ta = a.lastTimestamp ? new Date(a.lastTimestamp as unknown as string).getTime() : 0
        const tb = b.lastTimestamp ? new Date(b.lastTimestamp as unknown as string).getTime() : 0
        return tb - ta
      })
      .map(e => ({
        name: e.metadata?.name ?? '',
        namespace: e.metadata?.namespace ?? '',
        type: e.type ?? 'Normal',
        reason: e.reason ?? '',
        message: e.message ?? '',
        object: `${e.involvedObject?.kind}/${e.involvedObject?.name}`,
        count: e.count ?? 1,
        age: e.lastTimestamp ?? e.metadata?.creationTimestamp,
      }))
  })

  // ── Resource detail (full JSON) ─────────────────────────────────────────────

  const ALLOWED_KINDS = new Set([
    'pod', 'deployment', 'statefulset', 'daemonset', 'replicaset',
    'service', 'ingress', 'configmap', 'secret', 'job', 'cronjob', 'node',
  ])

  ipcMain.handle('k8s:resourceDetail', async (_e, context: unknown, namespace: unknown, kind: unknown, name: unknown, kubeconfigPath?: unknown) => {
    if (typeof kind !== 'string' || !ALLOWED_KINDS.has(kind)) {
      throw new ValidationError(`Unknown resource kind: ${String(kind)}`)
    }
    const { core, apps, networking, batch } = makeClient(context, validateOptionalKubeconfig(kubeconfigPath))
    const safeName = validateResourceName(name)
    const safeNs = kind === 'node' ? '' : validateNamespace(namespace)

    const reads: Record<string, () => Promise<unknown>> = {
      pod:          () => core.readNamespacedPod(safeName, safeNs).then(r => r.body),
      deployment:   () => apps.readNamespacedDeployment(safeName, safeNs).then(r => r.body),
      statefulset:  () => apps.readNamespacedStatefulSet(safeName, safeNs).then(r => r.body),
      daemonset:    () => apps.readNamespacedDaemonSet(safeName, safeNs).then(r => r.body),
      replicaset:   () => apps.readNamespacedReplicaSet(safeName, safeNs).then(r => r.body),
      service:      () => core.readNamespacedService(safeName, safeNs).then(r => r.body),
      ingress:      () => networking.readNamespacedIngress(safeName, safeNs).then(r => r.body),
      configmap:    () => core.readNamespacedConfigMap(safeName, safeNs).then(r => r.body),
      job:          () => batch.readNamespacedJob(safeName, safeNs).then(r => r.body),
      cronjob:      () => batch.readNamespacedCronJob(safeName, safeNs).then(r => r.body),
      node:         () => core.readNode(safeName).then(r => r.body),
      secret:       async () => {
        const s = (await core.readNamespacedSecret(safeName, safeNs)).body
        if (s.data) {
          const redacted: Record<string, string> = {}
          for (const k of Object.keys(s.data)) redacted[k] = '<redacted>'
          s.data = redacted
        }
        return s
      },
    }

    const obj = await reads[kind]()
    return JSON.stringify(obj, null, 2)
  })
}
