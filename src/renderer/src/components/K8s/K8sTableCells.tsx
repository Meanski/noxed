// Table cells and badges shared by the K8s resource tables.

import { podStatusColor } from '../../lib/colors'

export function Th({ children, align }: Readonly<{ children: React.ReactNode; align?: 'right' }>) {
  return (
    <th className={`px-4 py-2.5 font-['Plus_Jakarta_Sans'] text-[10.5px] uppercase tracking-wider font-semibold ${align === 'right' ? 'text-right' : 'text-left'}`}
      style={{ color: 'var(--nox-text-3)', whiteSpace: 'nowrap' }}>
      {children}
    </th>
  )
}

export function Td({ children, align, stopPropagation }: Readonly<{ children: React.ReactNode; align?: 'right'; stopPropagation?: boolean }>) {
  return (
    <td className={`px-4 py-2.5 ${align === 'right' ? 'text-right' : ''}`}
      style={{ verticalAlign: 'middle' }}
      onClick={stopPropagation ? e => e.stopPropagation() : undefined}>
      {children}
    </td>
  )
}

export function Tr({ children, onClick }: Readonly<{ children: React.ReactNode; onClick?: () => void }>) {
  return (
    <tr
      onClick={onClick}
      className={onClick ? 'cursor-pointer' : ''}
      style={{ borderBottom: '1px solid var(--nox-border)' }}
      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
    >
      {children}
    </tr>
  )
}

export function Mono({ children, color }: Readonly<{ children: React.ReactNode; color?: string }>) {
  return (
    <span className="font-['JetBrains_Mono'] text-[12px]" style={{ color: color ?? 'var(--nox-text)' }}>
      {children}
    </span>
  )
}

export function ActionBtn({ children, title, danger, onClick }: Readonly<{ children: React.ReactNode; title?: string; danger?: boolean; onClick?: () => void }>) {
  return (
    <button
      className="p-1 rounded transition-colors"
      title={title}
      onClick={e => { e.stopPropagation(); onClick?.() }}
      style={{ color: danger ? '#EF4444' : 'var(--nox-text-2)' }}
      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
    >
      {children}
    </button>
  )
}

// ── Status badges ─────────────────────────────────────────────────────────────

export function PodStatusBadge({ status }: Readonly<{ status: string }>) {
  const color = podStatusColor(status)
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-['Inter'] text-[11.5px] font-medium"
      style={{ color, background: color + '18' }}>
      <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: color }} />
      {status}
    </span>
  )
}

export function ServiceTypeBadge({ type }: Readonly<{ type: string }>) {
  const colorMap: Record<string, string> = {
    LoadBalancer: '#8B5CF6', NodePort: '#F59E0B', ClusterIP: '#6B7280', ExternalName: '#06b6d4',
  }
  const color = colorMap[type] ?? '#6B7280'
  return (
    <span className="inline-flex px-2 py-0.5 rounded-md font-['Inter'] text-[11.5px] font-medium"
      style={{ color, background: color + '18' }}>
      {type || '—'}
    </span>
  )
}

export function AgeCell({ age }: Readonly<{ age: string | null | Date }>) {
  if (!age) return <span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-3)' }}>—</span>
  try {
    const date = typeof age === 'string' ? new Date(age) : age
    const seconds = Math.floor((Date.now() - date.getTime()) / 1000)
    let ageStr: string
    if (seconds < 60) ageStr = `${seconds}s`
    else if (seconds < 3600) ageStr = `${Math.floor(seconds / 60)}m`
    else if (seconds < 86400) ageStr = `${Math.floor(seconds / 3600)}h`
    else ageStr = `${Math.floor(seconds / 86400)}d`
    return <span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>{ageStr}</span>
  } catch {
    return <span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>{String(age)}</span>
  }
}
