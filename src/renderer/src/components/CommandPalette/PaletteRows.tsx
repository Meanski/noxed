// Result rows and footer hints for the command palette.

import React, { forwardRef } from 'react'
import { useAppStore, groupColor } from '../../store'
import { IconCorner } from '../Icons'
import type { SessionItem, CommandItem } from './paletteItems'

export function SectionLabel({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="px-4 pt-3 pb-1.5">
      <span className="text-2xs font-semibold uppercase tracking-[0.08em] text-[color:var(--nox-text-2)]">
        {children}
      </span>
    </div>
  )
}

export const SessionRow = forwardRef<
  HTMLButtonElement,
  {
    item: SessionItem
    selected: boolean
    isConnected: boolean
    isConnecting: boolean
    onHover: () => void
    onClick: () => void
  }
>(({ item, selected, isConnected, isConnecting, onHover, onClick }, ref) => {
  const { session } = item
  const group = session.group

  return (
    <button
      ref={ref}
      onClick={onClick}
      onMouseMove={onHover}
      className={`
        relative w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors
        ${selected ? 'bg-[var(--nox-active)]' : 'hover:bg-[var(--nox-hover)]'}
      `}
    >
      {/* Selected bar */}
      {selected && (
        <span className="absolute left-0 top-1 bottom-1 w-[2.5px] bg-[var(--nox-active-t)] rounded-r-full" />
      )}

      <Pip connected={isConnected} connecting={isConnecting} />

      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-medium text-[color:var(--nox-text)] truncate">
            {session.label || session.host}
          </span>
          {session.label && (
            <span className="text-xs text-[color:var(--nox-text-2)] truncate font-mono shrink-0">
              {session.username}@{session.host}
            </span>
          )}
        </div>
      </div>

      {group && <GroupChip name={group} />}

      {isConnected && (
        <span className="text-2xs font-medium text-[color:var(--nox-success-text)] flex-shrink-0 uppercase tracking-wider">
          Active
        </span>
      )}

      {selected && (
        <span className="flex items-center gap-1 text-2xs text-[color:var(--nox-text-2)] flex-shrink-0">
          {isConnected ? 'Switch' : 'Connect'}
          <IconCorner size={9} />
        </span>
      )}
    </button>
  )
})

export const CommandRow = forwardRef<
  HTMLButtonElement,
  {
    item: CommandItem
    selected: boolean
    onHover: () => void
    onClick: () => void
  }
>(({ item, selected, onHover, onClick }, ref) => (
  <button
    ref={ref}
    onClick={onClick}
    onMouseMove={onHover}
    className={`
      relative w-full flex items-center gap-3 px-4 py-2.5 text-left transition-colors
      ${selected ? 'bg-[var(--nox-active)]' : 'hover:bg-[var(--nox-hover)]'}
    `}
  >
    {selected && (
      <span className="absolute left-0 top-1 bottom-1 w-[2.5px] bg-[var(--nox-active-t)] rounded-r-full" />
    )}
    <span className={`
      w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors
      ${selected ? 'bg-[var(--nox-shell)] text-[color:var(--nox-active-t)]' : 'bg-[var(--nox-surface)] text-[color:var(--nox-text-2)] border border-[color:var(--nox-border)]'}
    `}>
      <item.Icon size={14} />
    </span>
    <div className="flex-1 min-w-0">
      <div className="text-sm font-medium text-[color:var(--nox-text)]">{item.label}</div>
      {item.description && (
        <div className="text-xs text-[color:var(--nox-text-2)]">{item.description}</div>
      )}
    </div>
    {item.shortcut && (
      <kbd className="text-2xs font-medium text-[color:var(--nox-text-2)] bg-[var(--nox-surface)] border border-[color:var(--nox-border)] rounded px-1.5 py-0.5 flex-shrink-0">
        {item.shortcut}
      </kbd>
    )}
  </button>
))

function Pip({ connected, connecting }: Readonly<{ connected: boolean; connecting: boolean }>) {
  if (connecting) {
    return (
      <span className="relative flex items-center justify-center w-2 h-2 flex-shrink-0">
        <span className="absolute inset-0 rounded-full bg-[var(--nox-active-t)] opacity-40 animate-pulse-ring" />
        <span className="relative w-1.5 h-1.5 rounded-full bg-[var(--nox-active-t)]" />
      </span>
    )
  }
  if (connected) {
    return <span className="w-2 h-2 rounded-full bg-[var(--nox-success-text)] flex-shrink-0" />
  }
  return <span className="w-2 h-2 rounded-full border border-[color:var(--nox-text-3)] flex-shrink-0" />
}

function GroupChip({ name }: Readonly<{ name: string }>) {
  const groupColors = useAppStore(s => s.groupColors)
  const color = groupColor(name, groupColors)
  return (
    <span
      className="flex items-center gap-1 px-2 py-0.5 rounded-full text-2xs font-medium flex-shrink-0"
      style={{
        background: `${color}18`,
        color,
        border: `1px solid ${color}30`,
      }}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: color }} />
      {name}
    </span>
  )
}

export function HintKey({
  icon, secondIcon, text, label,
}: Readonly<{
  icon?: React.ReactNode
  secondIcon?: React.ReactNode
  text?: string
  label: string
}>) {
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center gap-0.5">
        {icon && (
          <kbd className="w-5 h-5 flex items-center justify-center text-[color:var(--nox-text-2)] bg-[var(--nox-surface)] border border-[color:var(--nox-border)] rounded">
            {icon}
          </kbd>
        )}
        {secondIcon && (
          <kbd className="w-5 h-5 flex items-center justify-center text-[color:var(--nox-text-2)] bg-[var(--nox-surface)] border border-[color:var(--nox-border)] rounded">
            {secondIcon}
          </kbd>
        )}
        {text && (
          <kbd className="h-5 flex items-center px-1.5 text-2xs font-medium text-[color:var(--nox-text-2)] bg-[var(--nox-surface)] border border-[color:var(--nox-border)] rounded">
            {text}
          </kbd>
        )}
      </div>
      <span className="text-2xs text-[color:var(--nox-text-2)]">{label}</span>
    </div>
  )
}
