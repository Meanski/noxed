import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useAppStore } from '../../store'
import type { Session } from '../../store'
import { looksLikeHost } from '../../lib/quickConnect'
import { IconSearch, IconX, IconTerminal, IconArrowUp, IconArrowDown, IconCorner, IconPlus } from '../Icons'
import type { SessionItem, CommandItem, PaletteItem } from './paletteItems'
import { SectionLabel, SessionRow, CommandRow, HintKey } from './PaletteRows'
import Backdrop from '../Backdrop'

interface Props {
  onClose: () => void
}

export default function CommandPalette({ onClose }: Readonly<Props>) {
  const [query, setQuery] = useState('')
  const [selectedIdx, setSelectedIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const selectedRef = useRef<HTMLButtonElement>(null)

  const { sessions, tabs, openTab, setShowAddSession, setQuickConnectTarget, openTunnelsTab, openRunnerTab, openDockerTab, openDashboardTab, openLocalTerminalTab } = useAppStore()

  const connectedIds = useMemo(
    () => new Set(tabs.filter((t) => t.status === 'connected').map((t) => t.sessionId)),
    [tabs]
  )
  const connectingIds = useMemo(
    () => new Set(tabs.filter((t) => t.status === 'connecting').map((t) => t.sessionId)),
    [tabs]
  )

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase()

    const matchSession = (s: Session) =>
      !q ||
      (s.label || '').toLowerCase().includes(q) ||
      s.host.toLowerCase().includes(q) ||
      s.username.toLowerCase().includes(q) ||
      (s.group || '').toLowerCase().includes(q)

    const matched = sessions.filter(matchSession)

    const sorted: Session[] = [
      ...matched.filter((s) => connectedIds.has(s.id)),
      ...matched.filter((s) => connectingIds.has(s.id) && !connectedIds.has(s.id)),
      ...matched.filter((s) => !connectedIds.has(s.id) && !connectingIds.has(s.id)),
    ]

    const sessionItems: SessionItem[] = sorted.map((s) => ({
      kind: 'session',
      id: s.id,
      session: s,
    }))

    // Surfaced as the first option so ⌘T → Enter opens a local shell instantly
    const localTerminalCmd: CommandItem = {
      kind: 'command',
      id: 'new-local-terminal',
      label: 'New Local Terminal',
      description: 'Open a shell on this machine',
      shortcut: '⌘`',
      Icon: IconTerminal,
      action: () => { onClose(); openLocalTerminalTab() },
    }
    const quickItems: CommandItem[] =
      !q || `${localTerminalCmd.label} ${localTerminalCmd.description} shell`.toLowerCase().includes(q)
        ? [localTerminalCmd]
        : []
    // Typing a host (user@host, host:port, `ssh …`) offers to connect to it
    // directly, ahead of any saved connections that merely contain the text.
    if (looksLikeHost(query)) {
      quickItems.unshift({
        kind: 'command',
        id: 'quick-connect-target',
        label: `Quick connect to ${query.trim()}`,
        description: 'Connect without saving it first',
        Icon: IconTerminal,
        action: () => { onClose(); setQuickConnectTarget(query.trim()) },
      })
    }

    const allCommands: CommandItem[] = [
      {
        kind: 'command',
        id: 'new-ssh',
        label: 'New SSH Session',
        description: 'Add a new server connection',
        shortcut: '⌘N',
        Icon: IconPlus,
        action: () => { onClose(); setShowAddSession(true) },
      },
      {
        kind: 'command',
        id: 'quick-connect',
        label: 'Quick Connect…',
        description: 'Connect to user@host without saving it',
        shortcut: '⌘⇧K',
        Icon: IconTerminal,
        action: () => { onClose(); setQuickConnectTarget('') },
      },
      {
        kind: 'command',
        id: 'open-dashboard',
        label: 'Open Dashboard',
        description: 'Server health and live metrics',
        Icon: IconTerminal,
        action: () => { onClose(); openDashboardTab() },
      },
      {
        kind: 'command',
        id: 'open-tunnels',
        label: 'Open Tunnels',
        description: 'Port forwarding and SOCKS proxies',
        Icon: IconTerminal,
        action: () => { onClose(); openTunnelsTab() },
      },
      {
        kind: 'command',
        id: 'run-command',
        label: 'Run Command on Hosts…',
        description: 'Execute one command across multiple servers',
        Icon: IconTerminal,
        action: () => { onClose(); openRunnerTab() },
      },
      ...sessions
        .filter((s) => (s.type ?? 'ssh') === 'ssh')
        .map((s): CommandItem => ({
          kind: 'command',
          id: `docker-${s.id}`,
          label: `Docker on ${s.label || s.host}`,
          description: 'Containers, images, and logs over SSH',
          Icon: IconTerminal,
          action: () => { onClose(); openDockerTab(s) },
        })),
    ]

    const matchedCommands = allCommands.filter((c) => {
      // Per-host Docker entries only surface when searched for
      if (!q) return !c.id.startsWith('docker-')
      return c.label.toLowerCase().includes(q) || (c.description || '').toLowerCase().includes(q)
    })

    return [...quickItems, ...sessionItems, ...matchedCommands]
  }, [query, sessions, connectedIds, connectingIds, onClose, setShowAddSession, setQuickConnectTarget, openTunnelsTab, openRunnerTab, openDockerTab, openDashboardTab, openLocalTerminalTab])

  useEffect(() => setSelectedIdx(0), [items.length])

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selectedIdx])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const activate = useCallback(
    (item: PaletteItem) => {
      if (item.kind === 'session') {
        openTab(item.session)
        onClose()
      } else {
        item.action()
      }
    },
    [openTab, onClose]
  )

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setSelectedIdx((i) => Math.min(i + 1, items.length - 1))
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setSelectedIdx((i) => Math.max(i - 1, 0))
      }
      if (e.key === 'Enter') {
        e.preventDefault()
        const item = items[selectedIdx]
        if (item) activate(item)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [items, selectedIdx, activate, onClose])

  const sessionItems = items.filter((i): i is SessionItem => i.kind === 'session')
  const commandItems = items.filter((i): i is CommandItem => i.kind === 'command')
  const quickItems = commandItems.filter((i) => i.id === 'new-local-terminal')
  const otherCommandItems = commandItems.filter((i) => i.id !== 'new-local-terminal')
  const connectedItems = sessionItems.filter((i) => connectedIds.has(i.session.id))
  const idleItems = sessionItems.filter((i) => !connectedIds.has(i.session.id))
  const showSectionLabels = !query.trim()

  return (
    <Backdrop
      className="fixed inset-0 z-50 flex items-start justify-center pt-[16vh] bg-[var(--nox-scrim)] animate-fade-in"
      onDismiss={onClose}
      dismissOnEscape
    >
      <div className="w-[620px] bg-[var(--nox-shell)] border border-[color:var(--nox-border)] rounded-2xl shadow-2xl overflow-hidden animate-modal-in">
        {/* Search input */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[color:var(--nox-border)]">
          <span className="text-[color:var(--nox-text-3)] flex-shrink-0">
            <IconSearch size={16} />
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search servers, commands…"
            className="flex-1 bg-transparent text-md text-[color:var(--nox-text)] placeholder-[color:var(--nox-text-3)] focus:outline-none"
          />
          {query && (
            <button
              onClick={() => setQuery('')}
              className="w-6 h-6 flex items-center justify-center rounded-md text-[color:var(--nox-text-3)] hover:text-[color:var(--nox-text-2)] hover:bg-[var(--nox-hover)] transition-colors"
            >
              <IconX size={12} />
            </button>
          )}
          <kbd className="px-1.5 py-0.5 text-2xs font-medium text-[color:var(--nox-text-3)] bg-[var(--nox-surface)] border border-[color:var(--nox-border)] rounded">
            esc
          </kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[440px] overflow-y-auto py-1.5">
          {items.length === 0 && (
            <div className="px-6 py-12 text-center">
              <p className="text-sm text-[color:var(--nox-text-2)]">No results</p>
              <p className="text-xs text-[color:var(--nox-text-3)] mt-1">
                Nothing matches "<span className="text-[color:var(--nox-text-2)]">{query}</span>"
              </p>
            </div>
          )}

          {quickItems.length > 0 && (
            <>
              {showSectionLabels && <SectionLabel>Quick actions</SectionLabel>}
              {quickItems.map((item) => {
                const globalIdx = items.indexOf(item)
                return (
                  <CommandRow
                    key={item.id}
                    ref={globalIdx === selectedIdx ? selectedRef : undefined}
                    item={item}
                    selected={globalIdx === selectedIdx}
                    onHover={() => setSelectedIdx(globalIdx)}
                    onClick={() => activate(item)}
                  />
                )
              })}
            </>
          )}

          {connectedItems.length > 0 && (
            <>
              {showSectionLabels && <SectionLabel>Active</SectionLabel>}
              {connectedItems.map((item) => {
                const globalIdx = items.indexOf(item)
                return (
                  <SessionRow
                    key={item.id}
                    ref={globalIdx === selectedIdx ? selectedRef : undefined}
                    item={item}
                    selected={globalIdx === selectedIdx}
                    isConnected
                    isConnecting={false}
                    onHover={() => setSelectedIdx(globalIdx)}
                    onClick={() => activate(item)}
                  />
                )
              })}
            </>
          )}

          {idleItems.length > 0 && (
            <>
              {showSectionLabels && <SectionLabel>Servers</SectionLabel>}
              {idleItems.map((item) => {
                const globalIdx = items.indexOf(item)
                return (
                  <SessionRow
                    key={item.id}
                    ref={globalIdx === selectedIdx ? selectedRef : undefined}
                    item={item}
                    selected={globalIdx === selectedIdx}
                    isConnected={false}
                    isConnecting={connectingIds.has(item.session.id)}
                    onHover={() => setSelectedIdx(globalIdx)}
                    onClick={() => activate(item)}
                  />
                )
              })}
            </>
          )}

          {otherCommandItems.length > 0 && (
            <>
              {showSectionLabels && <SectionLabel>Commands</SectionLabel>}
              {otherCommandItems.map((item) => {
                const globalIdx = items.indexOf(item)
                return (
                  <CommandRow
                    key={item.id}
                    ref={globalIdx === selectedIdx ? selectedRef : undefined}
                    item={item}
                    selected={globalIdx === selectedIdx}
                    onHover={() => setSelectedIdx(globalIdx)}
                    onClick={() => activate(item)}
                  />
                )
              })}
            </>
          )}
        </div>

        {/* Footer hints */}
        <div className="flex items-center gap-5 px-4 py-2.5 border-t border-[color:var(--nox-border)] bg-[var(--nox-sidebar)]">
          <HintKey icon={<IconArrowUp size={9} />} secondIcon={<IconArrowDown size={9} />} label="navigate" />
          <HintKey icon={<IconCorner size={9} />} label="open" />
          <HintKey text="esc" label="close" />
        </div>
      </div>
    </Backdrop>
  )
}
