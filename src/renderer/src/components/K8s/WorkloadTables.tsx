import { FileText, Terminal, Trash2, RotateCcw, ArrowUpDown, ExternalLink } from 'lucide-react'
import { podStatusColor, restartsColor, jobDotColor } from '../../lib/colors'
import type { ResourceTableProps } from './ResourceTable'
import { Th, Td, Tr, Mono, ActionBtn, PodStatusBadge, AgeCell } from './K8sTableCells'

// ── Pods ──────────────────────────────────────────────────────────────────────

export function PodsTable({ rows, onLogs, onExec, onDetail, onDelete, onPortForward }: Readonly<Pick<ResourceTableProps, 'rows' | 'onLogs' | 'onExec' | 'onDetail' | 'onDelete' | 'onPortForward'>>) {
  function promptPortForward(podName: string) {
    const raw = prompt('Container port to forward:')
    if (!raw) return
    const port = Number.parseInt(raw, 10)
    if (!Number.isNaN(port) && port >= 1 && port <= 65535) onPortForward(podName, port)
  }
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Ready</Th><Th>Status</Th><Th>Restarts</Th><Th>Age</Th><Th>Node</Th><Th align="right">Actions</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(pod => (
          <Tr key={pod.name} onClick={() => onDetail({ kind: 'pod', name: pod.name })}>
            <Td>
              <div className="flex items-center gap-2">
                <div className="w-[3px] h-5 rounded-full flex-shrink-0" style={{ background: podStatusColor(pod.status) }} />
                <span className="font-['JetBrains_Mono'] text-[12px]" style={{ color: 'var(--nox-text)' }}>{pod.name}</span>
              </div>
            </Td>
            <Td><Mono>{pod.ready}</Mono></Td>
            <Td><PodStatusBadge status={pod.status} /></Td>
            <Td>
              <span className="font-['JetBrains_Mono'] text-[12px]"
                style={{ color: restartsColor(pod.restarts) }}>
                {pod.restarts}
              </span>
            </Td>
            <Td><AgeCell age={pod.age} /></Td>
            <Td><span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>{pod.node || '—'}</span></Td>
            <Td align="right" stopPropagation>
              <div className="flex items-center justify-end gap-1">
                <ActionBtn title="View Logs" onClick={() => onLogs({ pod: pod.name, containers: pod.containers ?? [] })}>
                  <FileText className="w-3.5 h-3.5" />
                </ActionBtn>
                <ActionBtn title="Shell" onClick={() => onExec({ pod: pod.name, containers: pod.containers ?? [] })}>
                  <Terminal className="w-3.5 h-3.5" />
                </ActionBtn>
                <ActionBtn title="Port forward" onClick={() => promptPortForward(pod.name)}>
                  <ExternalLink className="w-3.5 h-3.5" />
                </ActionBtn>
                <ActionBtn title="Delete" danger onClick={() => onDelete({ kind: 'pods', name: pod.name })}>
                  <Trash2 className="w-3.5 h-3.5" />
                </ActionBtn>
              </div>
            </Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── Deployments ───────────────────────────────────────────────────────────────

export function DeploymentsTable({ rows, onDetail, onScale, onRestart }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail' | 'onScale' | 'onRestart'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Ready</Th><Th>Available</Th><Th>Age</Th><Th align="right">Actions</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(d => {
          const [ready, total] = d.ready.split('/').map(Number)
          const healthy = !Number.isNaN(ready) && !Number.isNaN(total) && ready === total
          return (
            <Tr key={d.name} onClick={() => onDetail({ kind: 'deployment', name: d.name })}>
              <Td>
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: healthy ? '#10B981' : '#F59E0B' }} />
                  <span className="font-['JetBrains_Mono'] text-[12px]" style={{ color: 'var(--nox-text)' }}>{d.name}</span>
                </div>
              </Td>
              <Td><span className="font-['JetBrains_Mono'] text-[12px]" style={{ color: healthy ? '#10B981' : '#F59E0B' }}>{d.ready}</span></Td>
              <Td><Mono color="var(--nox-text-2)">{d.available}</Mono></Td>
              <Td><AgeCell age={d.age} /></Td>
              <Td align="right" stopPropagation>
                <div className="flex items-center justify-end gap-1">
                  <ActionBtn title="Scale" onClick={() => onScale({ name: d.name, current: d.replicas ?? 0 })}>
                    <ArrowUpDown className="w-3.5 h-3.5" />
                  </ActionBtn>
                  <ActionBtn title="Restart rollout" onClick={() => onRestart(d.name)}>
                    <RotateCcw className="w-3.5 h-3.5" />
                  </ActionBtn>
                </div>
              </Td>
            </Tr>
          )
        })}
      </tbody>
    </table>
  )
}

// ── StatefulSets ──────────────────────────────────────────────────────────────

export function StatefulSetsTable({ rows, onDetail, onScale }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail' | 'onScale'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Ready</Th><Th>Age</Th><Th align="right">Actions</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(s => {
          const [ready, total] = s.ready.split('/').map(Number)
          const healthy = !Number.isNaN(ready) && !Number.isNaN(total) && ready >= total
          return (
            <Tr key={s.name} onClick={() => onDetail({ kind: 'statefulset', name: s.name })}>
              <Td>
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full" style={{ background: healthy ? '#10B981' : '#F59E0B' }} />
                  <Mono>{s.name}</Mono>
                </div>
              </Td>
              <Td><span className="font-['JetBrains_Mono'] text-[12px]" style={{ color: healthy ? '#10B981' : '#F59E0B' }}>{s.ready}</span></Td>
              <Td><AgeCell age={s.age} /></Td>
              <Td align="right" stopPropagation>
                <ActionBtn title="Scale" onClick={() => onScale({ name: s.name, current: s.replicas ?? 0 })}>
                  <ArrowUpDown className="w-3.5 h-3.5" />
                </ActionBtn>
              </Td>
            </Tr>
          )
        })}
      </tbody>
    </table>
  )
}

// ── DaemonSets ────────────────────────────────────────────────────────────────

export function DaemonSetsTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Desired</Th><Th>Ready</Th><Th>Available</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(d => (
          <Tr key={d.name} onClick={() => onDetail({ kind: 'daemonset', name: d.name })}>
            <Td>
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: d.ready >= d.desired ? '#10B981' : '#F59E0B' }} />
                <Mono>{d.name}</Mono>
              </div>
            </Td>
            <Td><Mono color="var(--nox-text-2)">{d.desired}</Mono></Td>
            <Td><Mono color={d.ready >= d.desired ? '#10B981' : '#F59E0B'}>{d.ready}</Mono></Td>
            <Td><Mono color="var(--nox-text-2)">{d.available}</Mono></Td>
            <Td><AgeCell age={d.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── ReplicaSets ───────────────────────────────────────────────────────────────

export function ReplicaSetsTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Desired</Th><Th>Ready</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(r => (
          <Tr key={r.name} onClick={() => onDetail({ kind: 'replicaset', name: r.name })}>
            <Td>
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: r.ready >= r.desired ? '#10B981' : '#F59E0B' }} />
                <Mono>{r.name}</Mono>
              </div>
            </Td>
            <Td><Mono color="var(--nox-text-2)">{r.desired}</Mono></Td>
            <Td><Mono color={r.ready >= r.desired ? '#10B981' : '#F59E0B'}>{r.ready}</Mono></Td>
            <Td><AgeCell age={r.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── Jobs ──────────────────────────────────────────────────────────────────────

export function JobsTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Completions</Th><Th>Active</Th><Th>Failed</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(j => (
          <Tr key={j.name} onClick={() => onDetail({ kind: 'job', name: j.name })}>
            <Td>
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: jobDotColor(j) }} />
                <Mono>{j.name}</Mono>
              </div>
            </Td>
            <Td><Mono color="var(--nox-text-2)">{j.completions}</Mono></Td>
            <Td><Mono color={j.active > 0 ? '#F59E0B' : 'var(--nox-text-2)'}>{j.active}</Mono></Td>
            <Td><Mono color={j.failed > 0 ? '#EF4444' : 'var(--nox-text-2)'}>{j.failed}</Mono></Td>
            <Td><AgeCell age={j.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── CronJobs ──────────────────────────────────────────────────────────────────

export function CronJobsTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Schedule</Th><Th>Last Run</Th><Th>Active</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(c => (
          <Tr key={c.name} onClick={() => onDetail({ kind: 'cronjob', name: c.name })}>
            <Td>
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: c.suspended ? '#6B7280' : '#10B981' }} />
                <Mono>{c.name}</Mono>
              </div>
            </Td>
            <Td><code className="font-['JetBrains_Mono'] text-[11.5px] px-1.5 py-0.5 rounded" style={{ background: 'var(--nox-border)', color: 'var(--nox-text)' }}>{c.schedule}</code></Td>
            <Td><AgeCell age={c.lastSchedule} /></Td>
            <Td><Mono color={c.active > 0 ? '#F59E0B' : 'var(--nox-text-2)'}>{c.active}</Mono></Td>
            <Td><AgeCell age={c.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}
