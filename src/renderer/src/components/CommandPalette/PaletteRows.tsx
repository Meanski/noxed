// Result rows and footer hints for the command palette.

import React, { forwardRef } from 'react'
import { useAppStore, groupColor } from '../../store'
import { IconCorner } from '../Icons'
import type { SessionItem, CommandItem } from './paletteItems'

export function SectionLabel({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="px-4 pt-3 pb-1.5">
      <span className="text-2xs font-semibold uppercase tracking-[0.08em] text-text-muted">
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
        ${selected ? 'bg-accent/[0.08]' : 'hover:bg-white/[0.02]'}
      `}
    >
      {/* Selected bar */}
      {selected && (
        <span className="absolute left-0 top-1 bottom-1 w-[2.5px] bg-accent rounded-r-full" />
      )}

      <Pip connected={isConnected} connecting={isConnecting} />

      <div className="flex-1 min-w-0">
        <div className="flex items-baseline gap-2">
          <span className="text-sm font-medium text-text-primary truncate">
            {session.label || session.host}
          </span>
          {session.label && (
            <span className="text-xs text-text-muted truncate font-mono shrink-0">
              {session.username}@{session.host}
            </span>
          )}
        </div>
      </div>

      {group && <GroupChip name={group} />}

      {isConnected && (
        <span className="text-2xs font-medium text-success flex-shrink-0 uppercase tracking-wider">
          Active
        </span>
      )}

      {selected && (
        <span className="flex items-center gap-1 text-2xs text-text-muted flex-shrink-0">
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
      ${selected ? 'bg-accent/[0.08]' : 'hover:bg-white/[0.02]'}
    `}
  >
    {selected && (
      <span className="absolute left-0 top-1 bottom-1 w-[2.5px] bg-accent rounded-r-full" />
    )}
    <span className={`
      w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 transition-colors
      ${selected ? 'bg-accent/15 text-accent' : 'bg-surface-2 text-text-secondary border border-border/60'}
    `}>
      <item.Icon size={14} />
    </span>
    <div className="flex-1 min-w-0">
      <div className="text-sm font-medium text-text-primary">{item.label}</div>
      {item.description && (
        <div className="text-xs text-text-muted">{item.description}</div>
      )}
    </div>
    {item.shortcut && (
      <kbd className="text-2xs font-medium text-text-muted bg-surface-2/60 border border-border rounded px-1.5 py-0.5 flex-shrink-0">
        {item.shortcut}
      </kbd>
    )}
  </button>
))

function Pip({ connected, connecting }: Readonly<{ connected: boolean; connecting: boolean }>) {
  if (connecting) {
    return (
      <span className="relative flex items-center justify-center w-2 h-2 flex-shrink-0">
        <span className="absolute inset-0 rounded-full bg-accent/40 animate-pulse-ring" />
        <span className="relative w-1.5 h-1.5 rounded-full bg-accent" />
      </span>
    )
  }
  if (connected) {
    return <span className="w-2 h-2 rounded-full bg-success shadow-glow-success flex-shrink-0" />
  }
  return <span className="w-2 h-2 rounded-full border border-text-faint flex-shrink-0" />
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
          <kbd className="w-5 h-5 flex items-center justify-center text-text-muted bg-surface-2/60 border border-border rounded">
            {icon}
          </kbd>
        )}
        {secondIcon && (
          <kbd className="w-5 h-5 flex items-center justify-center text-text-muted bg-surface-2/60 border border-border rounded">
            {secondIcon}
          </kbd>
        )}
        {text && (
          <kbd className="h-5 flex items-center px-1.5 text-2xs font-medium text-text-muted bg-surface-2/60 border border-border rounded">
            {text}
          </kbd>
        )}
      </div>
      <span className="text-2xs text-text-muted">{label}</span>
    </div>
  )
}
