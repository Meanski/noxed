/**
 * Shared color utilities.
 * Single source of truth for threshold-based colors and type mappings.
 */

import type { ConnectionType } from '../store'

// Semantic UI colours for new components; theme surfaces use var(--nox-*).
export const ACCENT = '#3B5CCC'

export function metricColor(pct: number): string {
  if (pct >= 80) return '#EF4444'
  if (pct >= 60) return '#F59E0B'
  return '#10B981'
}

export function metricColorMuted(pct: number): string {
  if (pct >= 80) return '#ef4444'
  if (pct >= 60) return '#f59e0b'
  return 'rgba(255,255,255,0.55)'
}

export function connectionColor(type: ConnectionType): string {
  const map: Record<ConnectionType, string> = {
    ssh: '#3B5CCC',
    sftp: '#EC4899',
    database: '#10B981',
    kubernetes: '#8B5CF6',
    redis: '#DC382D',
    rdp: '#06B6D4',
  }
  return map[type] ?? '#6B7280'
}

// User-assigned colors win; otherwise the name hashes to a stable default.
export function groupColor(name: string, overrides?: Record<string, string>): string {
  const custom = overrides?.[name]
  if (custom) return custom
  const palette = ['#6366f1', '#22c55e', '#f59e0b', '#f87171', '#a78bfa', '#06b6d4', '#fb923c', '#e879f9', '#34d399']
  let hash = 0
  // Math.imul keeps the hash wrapped to 32 bits, like the classic (h*31+c)|0.
  for (const ch of name) hash = Math.imul(hash, 31) + (ch.codePointAt(0) ?? 0)
  return palette[Math.abs(hash) % palette.length]
}

export function podStatusColor(status: string): string {
  const s = status.toLowerCase()
  if (s === 'running') return '#10B981'
  if (s === 'succeeded' || s === 'completed') return '#3B82F6'
  if (s === 'pending' || s === 'containercreating') return '#F59E0B'
  if (s.includes('error') || s.includes('crash') || s === 'failed') return '#EF4444'
  return '#6B7280'
}

export function containerStateColor(state: string): string {
  if (state === 'running') return '#10B981'
  if (state === 'exited') return 'var(--nox-text-3)'
  return '#F59E0B'
}

export function dbTypeLabel(dbType?: string): string {
  const map: Record<string, string> = {
    postgresql: 'PostgreSQL',
    mysql: 'MySQL',
    mariadb: 'MariaDB',
    sqlite: 'SQLite',
    mongodb: 'MongoDB',
  }
  return dbType ? (map[dbType] ?? dbType) : 'Database'
}

export function restartsColor(restarts: number): string {
  if (restarts > 5) return '#EF4444'
  if (restarts > 0) return '#F59E0B'
  return 'var(--nox-text-2)'
}

export function jobDotColor(j: { failed: number; active: number }): string {
  if (j.failed > 0) return '#EF4444'
  if (j.active > 0) return '#F59E0B'
  return '#10B981'
}
