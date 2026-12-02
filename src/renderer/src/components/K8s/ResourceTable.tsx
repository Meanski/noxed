import { Boxes } from 'lucide-react'
import { kindTitle } from '../../lib/k8s'
import type { ResourceKind, LogsTarget, ExecTarget, DetailTarget, ScaleTarget, DeleteTarget } from '../../lib/k8s'
import {
  PodsTable, DeploymentsTable, StatefulSetsTable, DaemonSetsTable, ReplicaSetsTable, JobsTable, CronJobsTable,
} from './WorkloadTables'
import {
  ServicesTable, IngressesTable, ConfigMapsTable, SecretsTable, NodesTable, EventsTable,
} from './ClusterResourceTables'

export interface ResourceTableProps {
  kind: ResourceKind
  rows: any[]
  loading: boolean
  namespace: string
  onLogs: (t: LogsTarget) => void
  onExec: (t: ExecTarget) => void
  onDetail: (t: DetailTarget) => void
  onScale: (t: ScaleTarget) => void
  onDelete: (t: DeleteTarget) => void
  onRestart: (name: string) => void
  onPortForward: (podName: string, port: number) => void
  onServicePortForward: (serviceName: string, port: number) => void
}

export default function ResourceTable(props: Readonly<ResourceTableProps>) {
  const { kind, rows, loading } = props
  if (loading && rows.length === 0) return <TableSkeleton cols={6} />
  if (!loading && rows.length === 0) return <EmptyState kind={kind} />

  switch (kind) {
    case 'pods':         return <PodsTable {...props} />
    case 'deployments':  return <DeploymentsTable {...props} />
    case 'statefulsets': return <StatefulSetsTable {...props} />
    case 'daemonsets':   return <DaemonSetsTable {...props} />
    case 'replicasets':  return <ReplicaSetsTable {...props} />
    case 'jobs':         return <JobsTable {...props} />
    case 'cronjobs':     return <CronJobsTable {...props} />
    case 'services':     return <ServicesTable {...props} />
    case 'ingresses':    return <IngressesTable {...props} />
    case 'configmaps':   return <ConfigMapsTable {...props} />
    case 'secrets':      return <SecretsTable {...props} />
    case 'nodes':        return <NodesTable {...props} />
    case 'events':       return <EventsTable {...props} />
    default:             return null
  }
}

const SKELETON_ROWS = [0, 1, 2, 3, 4, 5]

function TableSkeleton({ cols }: Readonly<{ cols: number }>) {
  const columns = Array.from({ length: cols }, (_, col) => col)
  return (
    <div className="p-5 space-y-2">
      {SKELETON_ROWS.map((row) => (
        <div key={row} className="flex gap-4" style={{ opacity: 1 - row * 0.12 }}>
          {columns.map((col) => (
            <div key={col} className="h-4 rounded" style={{ flex: col === 0 ? 3 : 1, background: 'var(--nox-border)' }} />
          ))}
        </div>
      ))}
    </div>
  )
}

function EmptyState({ kind }: Readonly<{ kind: ResourceKind }>) {
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-2">
      <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-1"
        style={{ border: '1px dashed var(--nox-border)', color: 'var(--nox-text-3)' }}>
        <Boxes className="w-5 h-5" />
      </div>
      <p className="font-['Inter'] text-[13px]" style={{ color: 'var(--nox-text-2)' }}>No {kindTitle(kind).toLowerCase()} found</p>
      <p className="font-['Inter'] text-[11.5px]" style={{ color: 'var(--nox-text-3)' }}>in this namespace</p>
    </div>
  )
}
