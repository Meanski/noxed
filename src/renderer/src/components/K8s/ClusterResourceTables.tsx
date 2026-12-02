import { ExternalLink } from 'lucide-react'
import { formatK8sMemory } from '../../lib/format'
import type { ResourceTableProps } from './ResourceTable'
import { Th, Td, Tr, Mono, ActionBtn, ServiceTypeBadge, AgeCell } from './K8sTableCells'

// ── Services ──────────────────────────────────────────────────────────────────

export function ServicesTable({ rows, onDetail, onServicePortForward }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail' | 'onServicePortForward'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Type</Th><Th>Cluster IP</Th><Th>External IP</Th><Th>Ports</Th><Th>Age</Th><Th align="right">Actions</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(svc => (
          <Tr key={svc.name} onClick={() => onDetail({ kind: 'service', name: svc.name })}>
            <Td><Mono>{svc.name}</Mono></Td>
            <Td><ServiceTypeBadge type={svc.type} /></Td>
            <Td><Mono color="var(--nox-text-2)">{svc.clusterIP || '—'}</Mono></Td>
            <Td><Mono color={svc.externalIP ? '#10B981' : 'var(--nox-text-3)'}>{svc.externalIP || '—'}</Mono></Td>
            <Td><Mono color="var(--nox-text-2)">{svc.ports || '—'}</Mono></Td>
            <Td><AgeCell age={svc.age} /></Td>
            <Td align="right" stopPropagation>
              {svc.ports && (
                <ActionBtn title="Port forward" onClick={() => {
                  const port = Number.parseInt(svc.ports.split(',')[0])
                  if (!Number.isNaN(port)) onServicePortForward(svc.name, port)
                }}>
                  <ExternalLink className="w-3.5 h-3.5" />
                </ActionBtn>
              )}
            </Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── Ingresses ─────────────────────────────────────────────────────────────────

export function IngressesTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Hosts</Th><Th>Address</Th><Th>Class</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(i => (
          <Tr key={i.name} onClick={() => onDetail({ kind: 'ingress', name: i.name })}>
            <Td><Mono>{i.name}</Mono></Td>
            <Td><span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text)' }}>{i.hosts || '—'}</span></Td>
            <Td><Mono color={i.address ? '#10B981' : 'var(--nox-text-3)'}>{i.address || 'Pending'}</Mono></Td>
            <Td><span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>{i.ingressClass || '—'}</span></Td>
            <Td><AgeCell age={i.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── ConfigMaps ────────────────────────────────────────────────────────────────

export function ConfigMapsTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Keys</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(cm => (
          <Tr key={cm.name} onClick={() => onDetail({ kind: 'configmap', name: cm.name })}>
            <Td><Mono>{cm.name}</Mono></Td>
            <Td>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md font-['Inter'] text-[11.5px]"
                style={{ background: 'var(--nox-border)', color: 'var(--nox-text-2)' }}>
                {cm.keys} key{cm.keys !== 1 ? 's' : ''}
              </span>
            </Td>
            <Td><AgeCell age={cm.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── Secrets ───────────────────────────────────────────────────────────────────

export function SecretsTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Type</Th><Th>Keys</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(s => (
          <Tr key={s.name} onClick={() => onDetail({ kind: 'secret', name: s.name })}>
            <Td>
              <div className="flex items-center gap-2">
                <span className="text-[#EF4444]">⬡</span>
                <Mono>{s.name}</Mono>
              </div>
            </Td>
            <Td><span className="font-['Inter'] text-[11.5px]" style={{ color: 'var(--nox-text-2)' }}>{s.type}</span></Td>
            <Td>
              <span className="inline-flex items-center px-2 py-0.5 rounded-md font-['Inter'] text-[11.5px]"
                style={{ background: 'var(--nox-border)', color: 'var(--nox-text-2)' }}>
                {s.keys} key{s.keys !== 1 ? 's' : ''}
              </span>
            </Td>
            <Td><AgeCell age={s.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── Nodes ─────────────────────────────────────────────────────────────────────

export function NodesTable({ rows, onDetail }: Readonly<Pick<ResourceTableProps, 'rows' | 'onDetail'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Name</Th><Th>Status</Th><Th>Roles</Th><Th>CPU</Th><Th>Memory</Th><Th>Version</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(n => (
          <Tr key={n.name} onClick={() => onDetail({ kind: 'node', name: n.name })}>
            <Td><Mono>{n.name}</Mono></Td>
            <Td>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-['Inter'] text-[11.5px] font-medium"
                style={{ color: n.status === 'Ready' ? '#10B981' : '#EF4444', background: n.status === 'Ready' ? '#10B98118' : '#EF444418' }}>
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: n.status === 'Ready' ? '#10B981' : '#EF4444' }} />
                {n.status}
              </span>
            </Td>
            <Td><span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>{n.roles}</span></Td>
            <Td><Mono color="var(--nox-text-2)">{n.cpu}</Mono></Td>
            <Td><Mono color="var(--nox-text-2)">{formatK8sMemory(n.memory)}</Mono></Td>
            <Td><Mono color="var(--nox-text-2)">{n.kubeletVersion}</Mono></Td>
            <Td><AgeCell age={n.age} /></Td>
          </Tr>
        ))}
      </tbody>
    </table>
  )
}

// ── Events ────────────────────────────────────────────────────────────────────

export function EventsTable({ rows }: Readonly<Pick<ResourceTableProps, 'rows'>>) {
  return (
    <table className="w-full">
      <thead>
        <tr style={{ borderBottom: '1px solid var(--nox-border)', background: 'var(--nox-shell)' }}>
          <Th>Type</Th><Th>Reason</Th><Th>Object</Th><Th>Message</Th><Th>Count</Th><Th>Age</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((e, i) => (
          <tr
            key={`${e.name}-${i}`}
            style={{ borderBottom: '1px solid var(--nox-border)' }}
            onMouseEnter={ev => { (ev.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={ev => { (ev.currentTarget as HTMLElement).style.background = 'transparent' }}
          >
            <Td>
              <span className="font-['Inter'] text-[11.5px] font-medium px-2 py-0.5 rounded-md"
                style={{ color: e.type === 'Warning' ? '#F59E0B' : '#10B981', background: e.type === 'Warning' ? '#F59E0B18' : '#10B98118' }}>
                {e.type}
              </span>
            </Td>
            <Td><Mono color="var(--nox-text)">{e.reason}</Mono></Td>
            <Td><Mono color="var(--nox-text-2)">{e.object}</Mono></Td>
            <Td>
              <span className="font-['Inter'] text-[12px] max-w-[360px] block truncate" title={e.message} style={{ color: 'var(--nox-text-2)' }}>
                {e.message}
              </span>
            </Td>
            <Td><Mono color="var(--nox-text-3)">{e.count}</Mono></Td>
            <Td><AgeCell age={e.age} /></Td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
