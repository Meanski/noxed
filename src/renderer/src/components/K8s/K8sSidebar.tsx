import { useState } from 'react'
import { Boxes, Activity, ChevronDown, ChevronRight, Minus, Server } from 'lucide-react'
import type { ResourceKind, PortForward } from '../../lib/k8s'

interface K8sSidebarProps {
  context: string
  connState: { label: string; color: string }
  namespace: string
  namespaces: string[]
  onNamespaceChange: (ns: string) => void
  kind: ResourceKind
  count: number
  onSwitchKind: (k: ResourceKind) => void
  portForwards: PortForward[]
  onStopPortForward: (id: string) => void
}

export default function K8sSidebar({
  context, connState, namespace, namespaces, onNamespaceChange, kind, count, onSwitchKind, portForwards, onStopPortForward,
}: Readonly<K8sSidebarProps>) {
  const [workloadsOpen, setWorkloadsOpen] = useState(true)
  const countFor = (k: ResourceKind) => (kind === k ? count : undefined)

  return (
    <aside
      className="w-[220px] min-w-[220px] flex flex-col overflow-y-auto flex-shrink-0"
      style={{ background: 'var(--nox-shell)', borderRight: '1px solid var(--nox-border)' }}
    >
      {/* Cluster identity */}
      <div className="px-4 pt-4 pb-3" style={{ borderBottom: '1px solid var(--nox-border)' }}>
        <div className="flex items-center gap-2 mb-3">
          <div className="w-7 h-7 rounded-md bg-[#8B5CF6] flex items-center justify-center flex-shrink-0">
            <Boxes className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <div className="font-['Plus_Jakarta_Sans'] font-semibold text-[12.5px] truncate" style={{ color: 'var(--nox-text)' }}>
              {context}
            </div>
            <div className="flex items-center gap-1 mt-0.5">
              <div className="w-1.5 h-1.5 rounded-full" style={{ background: connState.color }} />
              <span className="font-['Inter'] text-[10px]" style={{ color: 'var(--nox-text-3)' }}>{connState.label}</span>
            </div>
          </div>
        </div>
        <select
          value={namespace}
          onChange={e => onNamespaceChange(e.target.value)}
          className="w-full rounded-md px-2 py-1.5 font-['Inter'] text-[12px] focus:outline-none focus:ring-1 focus:ring-[#8B5CF6]"
          style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
        >
          {namespaces.length === 0
            ? <option value={namespace}>{namespace}</option>
            : namespaces.map(ns => <option key={ns} value={ns}>{ns}</option>)
          }
        </select>
      </div>

      {/* Nav */}
      <nav className="flex-1 px-2 py-3 space-y-0.5">
        <NavItem icon={<Activity className="w-3.5 h-3.5" />} label="Events"
          active={kind === 'events'} onClick={() => onSwitchKind('events')} />

        {/* Workloads */}
        <SideSection label="Workloads" open={workloadsOpen} onToggle={() => setWorkloadsOpen(o => !o)}>
          <NavItem dot label="Pods"
            count={countFor('pods')}
            active={kind === 'pods'} onClick={() => onSwitchKind('pods')} />
          <NavItem dot label="Deployments"
            count={countFor('deployments')}
            active={kind === 'deployments'} onClick={() => onSwitchKind('deployments')} />
          <NavItem dot label="StatefulSets"
            count={countFor('statefulsets')}
            active={kind === 'statefulsets'} onClick={() => onSwitchKind('statefulsets')} />
          <NavItem dot label="DaemonSets"
            count={countFor('daemonsets')}
            active={kind === 'daemonsets'} onClick={() => onSwitchKind('daemonsets')} />
          <NavItem dot label="ReplicaSets"
            count={countFor('replicasets')}
            active={kind === 'replicasets'} onClick={() => onSwitchKind('replicasets')} />
          <NavItem dot label="Jobs"
            count={countFor('jobs')}
            active={kind === 'jobs'} onClick={() => onSwitchKind('jobs')} />
          <NavItem dot label="CronJobs"
            count={countFor('cronjobs')}
            active={kind === 'cronjobs'} onClick={() => onSwitchKind('cronjobs')} />
        </SideSection>

        <SideSection label="Network">
          <NavItem dot label="Services"
            count={countFor('services')}
            active={kind === 'services'} onClick={() => onSwitchKind('services')} />
          <NavItem dot label="Ingresses"
            count={countFor('ingresses')}
            active={kind === 'ingresses'} onClick={() => onSwitchKind('ingresses')} />
        </SideSection>

        <SideSection label="Config">
          <NavItem dot label="ConfigMaps"
            count={countFor('configmaps')}
            active={kind === 'configmaps'} onClick={() => onSwitchKind('configmaps')} />
          <NavItem dot label="Secrets"
            count={countFor('secrets')}
            active={kind === 'secrets'} onClick={() => onSwitchKind('secrets')} />
        </SideSection>

        <SideSection label="Infrastructure" collapsed>
          <NavItem icon={<Server className="w-3.5 h-3.5" />} label="Nodes"
            count={countFor('nodes')}
            active={kind === 'nodes'} onClick={() => onSwitchKind('nodes')} />
        </SideSection>
      </nav>

      {/* Active port forwards */}
      {portForwards.length > 0 && (
        <div style={{ borderTop: '1px solid var(--nox-border)' }} className="px-3 py-2">
          <p className="font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider font-semibold mb-1.5" style={{ color: 'var(--nox-text-3)' }}>
            Port Forwards
          </p>
          {portForwards.map(pf => (
            <div key={pf.id} className="flex items-center justify-between py-1 gap-1">
              <span
                className="font-['JetBrains_Mono'] text-[10.5px] truncate"
                title={`localhost:${pf.localPort} → ${pf.service ?? pf.podName}:${pf.targetPort}`}
                style={{ color: 'var(--nox-text-2)' }}
              >
                :{pf.localPort} → {pf.service ?? pf.podName}:{pf.targetPort}
              </span>
              <button
                onClick={() => onStopPortForward(pf.id)}
                className="text-[#EF4444] hover:opacity-80 flex-shrink-0"
                title="Stop"
              >
                <Minus className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </aside>
  )
}

function SideSection({ label, children, open: openProp, onToggle, collapsed }: Readonly<{
  label: string; children?: React.ReactNode; open?: boolean; onToggle?: () => void; collapsed?: boolean
}>) {
  const [open, setOpen] = useState(openProp ?? !collapsed)
  const isControlled = openProp !== undefined
  const toggle = () => { if (isControlled) onToggle?.(); else setOpen(o => !o) }
  const isOpen = isControlled ? openProp : open

  return (
    <div>
      <button
        onClick={toggle}
        className="w-full flex items-center justify-between px-2 py-1.5 font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider font-semibold"
        style={{ color: 'var(--nox-text-3)' }}
      >
        <span>{label}</span>
        {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
      </button>
      {isOpen && children && <div className="ml-1 space-y-0.5">{children}</div>}
    </div>
  )
}

function NavItem({ icon, dot, label, count, active, onClick, disabled }: Readonly<{
  icon?: React.ReactNode; dot?: boolean; label: string; count?: number; active: boolean; onClick?: () => void; disabled?: boolean
}>) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-left transition-colors disabled:opacity-40 disabled:cursor-default"
      style={{ background: active ? 'var(--nox-active)' : 'transparent' }}
      onMouseEnter={e => { if (!active && !disabled) (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      onMouseLeave={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'transparent' }}
    >
      {icon && <span style={{ color: active ? 'var(--nox-active-t)' : 'var(--nox-text-2)' }}>{icon}</span>}
      {/* Dots are wayfinding, not status — colored dots next to a connection
          error read as fake health lights */}
      {dot && (
        <span
          className="w-2 h-2 rounded-full flex-shrink-0"
          style={{ background: active ? 'var(--nox-active-t)' : 'var(--nox-text-3)', opacity: active ? 1 : 0.6 }}
        />
      )}
      <span className="font-['Inter'] text-[12.5px] flex-1"
        style={{ color: active ? 'var(--nox-active-t)' : 'var(--nox-text)', fontWeight: active ? 500 : 400 }}>
        {label}
      </span>
      {count !== undefined && (
        <span className="font-['JetBrains_Mono'] text-[10px] px-1.5 py-0.5 rounded"
          style={{ background: 'var(--nox-border)', color: 'var(--nox-text-2)' }}>
          {count}
        </span>
      )}
    </button>
  )
}
