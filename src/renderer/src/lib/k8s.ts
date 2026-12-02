export type ResourceKind =
  | 'pods' | 'deployments' | 'statefulsets' | 'daemonsets' | 'replicasets' | 'jobs' | 'cronjobs'
  | 'services' | 'ingresses'
  | 'configmaps' | 'secrets'
  | 'nodes' | 'events'

export interface PortForward { id: string; localPort: number; podName: string; targetPort: number; service?: string }

export interface LogsTarget { pod: string; containers: string[] }
export interface ExecTarget { pod: string; containers: string[] }
export interface DetailTarget { kind: string; name: string } // singular kind for IPC
export interface ScaleTarget { name: string; current: number }
export interface DeleteTarget { kind: ResourceKind; name: string }

export function connStateOf(error: string | null, loading: boolean, empty: boolean): { label: string; color: string } {
  if (error) return { label: 'Connection error', color: '#EF4444' }
  if (loading && empty) return { label: 'Loading…', color: '#F59E0B' }
  return { label: 'Connected', color: '#10B981' }
}

export function kindTitle(kind: ResourceKind): string {
  const map: Record<ResourceKind, string> = {
    pods: 'Pods', deployments: 'Deployments', statefulsets: 'StatefulSets',
    daemonsets: 'DaemonSets', replicasets: 'ReplicaSets', jobs: 'Jobs', cronjobs: 'CronJobs',
    services: 'Services', ingresses: 'Ingresses', configmaps: 'ConfigMaps',
    secrets: 'Secrets', nodes: 'Nodes', events: 'Events',
  }
  return map[kind] ?? kind
}

export async function fetchKind(context: string, namespace: string, kind: ResourceKind, kubeconfigPath?: string): Promise<any[]> {
  const api = window.api.k8s
  switch (kind) {
    case 'pods':         return api.pods(context, namespace, kubeconfigPath)
    case 'deployments':  return api.deployments(context, namespace, kubeconfigPath)
    case 'statefulsets': return api.statefulsets(context, namespace, kubeconfigPath)
    case 'daemonsets':   return api.daemonsets(context, namespace, kubeconfigPath)
    case 'replicasets':  return api.replicasets(context, namespace, kubeconfigPath)
    case 'jobs':         return api.jobs(context, namespace, kubeconfigPath)
    case 'cronjobs':     return api.cronjobs(context, namespace, kubeconfigPath)
    case 'services':     return api.services(context, namespace, kubeconfigPath)
    case 'ingresses':    return api.ingresses(context, namespace, kubeconfigPath)
    case 'configmaps':   return api.configmaps(context, namespace, kubeconfigPath)
    case 'secrets':      return api.secrets(context, namespace, kubeconfigPath)
    case 'nodes':        return api.nodes(context, kubeconfigPath)
    case 'events':       return api.events(context, namespace, kubeconfigPath)
    default:             return []
  }
}
