import { useState, useEffect } from 'react'
import { LayoutDashboard, List, Star, Terminal, Settings, Search, FolderKanban, Plus, Cable, TerminalSquare } from 'lucide-react'
import { useAppStore } from '../../store'
import type { Session } from '../../store'
import { ServerContextMenu, MenuItem, useMenuBehavior } from '../ServerContextMenu'
import { rdpSupported } from '../../lib/platform'
import { applySavedOrder } from '../../lib/sessionOrder'
import ConnectionItem from './ConnectionItem'
import SectionGroup from './SectionGroup'
import DraggableSection from './DraggableSection'
import ProjectView from './ProjectView'

export default function Sidebar() {
  const sidebarWidth = useAppStore(s => s.sidebarWidth)
  const {
    sessions, tabs, activeTabId,
    openTab, openDashboardTab, openConnectionsTab, openSettingsTab, openRedisTab,
    openTunnelsTab, openRunnerTab, openDockerTab, openRdpTab, openLocalTerminalTab,
    sidebarView, setSidebarView,
    setShowCommandPalette,
    sectionOrder, setSectionOrder,
    projectGroupOrder, setProjectGroupOrder,
    updateSession, removeSession,
    setEditingConnectionId, setShowAddConnection,
  } = useAppStore()

  const activeTab = tabs.find(t => t.id === activeTabId)
  const currentView = activeTab?.view ?? null

  const sshSessions = sessions.filter(s => !s.type || s.type === 'ssh')
  const sftpSessions = sessions.filter(s => s.type === 'sftp')
  const dbSessions = sessions.filter(s => s.type === 'database')
  const redisSessions = sessions.filter(s => s.type === 'redis')
  const k8sSessions = sessions.filter(s => s.type === 'kubernetes')
  const rdpSessions = sessions.filter(s => s.type === 'rdp')
  const favSessions = sessions.filter(s => s.isFavorite)

  const connectedIds = new Set(tabs.filter(t => t.status === 'connected').map(t => t.sessionId))

  // Context menu state — session-specific or empty-area
  const [ctxMenu, setCtxMenu] = useState<{ session?: Session; x: number; y: number } | null>(null)
  // Inline rename state
  const [renamingId, setRenamingId] = useState<string | null>(null)

  // Close context menu on outside click
  useEffect(() => {
    if (!ctxMenu) return
    const handler = () => setCtxMenu(null)
    window.addEventListener('mousedown', handler)
    return () => window.removeEventListener('mousedown', handler)
  }, [ctxMenu])

  const handleContextMenu = (e: React.MouseEvent, session: Session) => {
    e.preventDefault()
    e.stopPropagation()
    setCtxMenu({ session, x: e.clientX, y: e.clientY })
  }

  const handleEmptyContextMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    setCtxMenu({ x: e.clientX, y: e.clientY })
  }

  const handleRename = async (session: Session, newLabel: string) => {
    if (!newLabel.trim()) return
    const updated = await window.api.sessions.update(session.id, { label: newLabel.trim() })
    updateSession(session.id, updated)
    setRenamingId(null)
  }

  const handleColorChange = async (session: Session, color: string) => {
    const updated = await window.api.sessions.update(session.id, { color })
    updateSession(session.id, updated)
    setCtxMenu(null)
  }

  const handleToggleFavorite = async (session: Session) => {
    const updated = await window.api.sessions.update(session.id, { isFavorite: !session.isFavorite })
    updateSession(session.id, updated)
    setCtxMenu(null)
  }

  const handleDelete = async (session: Session) => {
    setCtxMenu(null)
    if (confirm(`Delete "${session.label || session.host}"?`)) {
      await window.api.sessions.delete(session.id)
      removeSession(session.id)
    }
  }

  const handleMoveToProject = async (session: Session, group: string) => {
    const updated = await window.api.sessions.update(session.id, { group })
    updateSession(session.id, updated)
    setCtxMenu(null)
  }

  const openSession = (s: Session) => {
    if (s.type === 'redis') return openRedisTab(s)
    openTab(s)
  }


  const applyOrder = (section: string, list: Session[]) => applySavedOrder(list, sectionOrder[section])

  return (
    <div
      className="flex flex-col flex-shrink-0 h-full overflow-hidden"
      style={{ width: sidebarWidth, background: 'var(--nox-sidebar)' }}
    >
      {/* Search */}
      <div className="px-3 py-2 flex-shrink-0">
        <button
          onClick={() => setShowCommandPalette(true)}
          className="w-full flex items-center gap-2 rounded-md px-2.5 py-1.5 transition-colors"
          style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)' }}
          onMouseEnter={e => { e.currentTarget.style.borderColor = '#3B5CCC' }}
          onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--nox-border)' }}
        >
          <Search className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--nox-text-3)' }} />
          <span className="font-['Inter'] text-[11.5px]" style={{ color: 'var(--nox-text-3)' }}>Search… ⌘K</span>
        </button>
      </div>

      {/* View toggle */}
      <div className="px-3 mb-2 flex-shrink-0">
        <div className="flex rounded-md p-0.5" style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)' }}>
          {(['type', 'project'] as const).map((v, i) => (
            <button
              key={v}
              onClick={() => setSidebarView(v)}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 rounded text-[11px] font-medium transition-all"
              style={sidebarView === v ? { background: '#3B5CCC', color: '#fff' } : { color: 'var(--nox-text-2)' }}
            >
              {i === 0 ? <List className="w-3 h-3" /> : <FolderKanban className="w-3 h-3" />}
              {i === 0 ? 'Type' : 'Project'}
            </button>
          ))}
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2 overflow-y-auto pb-4" style={{ scrollbarWidth: 'none' }} onContextMenu={handleEmptyContextMenu}>
        <NavItem icon={<LayoutDashboard className="w-4 h-4" />} label="Dashboard" active={currentView === 'dashboard'} onClick={openDashboardTab} />
        <NavItem icon={<List className="w-4 h-4" />} label="Connections" active={currentView === 'connections'} onClick={openConnectionsTab} />
        <NavItem icon={<Cable className="w-4 h-4" />} label="Tunnels" active={currentView === 'tunnels'} onClick={openTunnelsTab} />
        <NavItem icon={<TerminalSquare className="w-4 h-4" />} label="Run Command" active={currentView === 'runner'} onClick={openRunnerTab} />
        <NavItem icon={<Terminal className="w-4 h-4" />} label="Local Terminal" active={currentView === 'local-term'} onClick={openLocalTerminalTab} />

        {sidebarView === 'type' ? (
          <>
            {favSessions.length > 0 && (
              <SectionGroup label="Favorites" icon={<Star className="w-3 h-3" />}>
                {favSessions.map(s => (
                  <ConnectionItem
                    key={s.id}
                    session={s}
                    connected={connectedIds.has(s.id)}
                    isRenaming={renamingId === s.id}
                    onContextMenu={e => handleContextMenu(e, s)}
                    onClick={() => openSession(s)}
                    onRename={newLabel => handleRename(s, newLabel)}
                    onRenameCancel={() => setRenamingId(null)}
                  />
                ))}
              </SectionGroup>
            )}

            {sshSessions.length > 0 && (
              <DraggableSection
                label="SSH"
                sessions={applyOrder('ssh', sshSessions)}
                connectedIds={connectedIds}
                renamingId={renamingId}
                onContextMenu={handleContextMenu}
                onOpen={openSession}
                onRename={handleRename}
                onRenameCancel={() => setRenamingId(null)}
                onReorder={order => setSectionOrder('ssh', order)}
              />
            )}

            {sftpSessions.length > 0 && (
              <DraggableSection
                label="SFTP"
                sessions={applyOrder('sftp', sftpSessions)}
                connectedIds={connectedIds}
                renamingId={renamingId}
                onContextMenu={handleContextMenu}
                onOpen={openSession}
                onRename={handleRename}
                onRenameCancel={() => setRenamingId(null)}
                onReorder={order => setSectionOrder('sftp', order)}
              />
            )}

            {dbSessions.length > 0 && (
              <DraggableSection
                label="Databases"
                sessions={applyOrder('database', dbSessions)}
                connectedIds={connectedIds}
                renamingId={renamingId}
                onContextMenu={handleContextMenu}
                onOpen={openSession}
                onRename={handleRename}
                onRenameCancel={() => setRenamingId(null)}
                onReorder={order => setSectionOrder('database', order)}
              />
            )}

            {redisSessions.length > 0 && (
              <DraggableSection
                label="Redis"
                sessions={applyOrder('redis', redisSessions)}
                connectedIds={connectedIds}
                renamingId={renamingId}
                onContextMenu={handleContextMenu}
                onOpen={openSession}
                onRename={handleRename}
                onRenameCancel={() => setRenamingId(null)}
                onReorder={order => setSectionOrder('redis', order)}
              />
            )}

            {k8sSessions.length > 0 && (
              <DraggableSection
                label="Kubernetes"
                sessions={applyOrder('kubernetes', k8sSessions)}
                connectedIds={connectedIds}
                renamingId={renamingId}
                onContextMenu={handleContextMenu}
                onOpen={openSession}
                onRename={handleRename}
                onRenameCancel={() => setRenamingId(null)}
                onReorder={order => setSectionOrder('kubernetes', order)}
              />
            )}

            {rdpSessions.length > 0 && rdpSupported() && (
              <DraggableSection
                label="Remote Desktop"
                sessions={applyOrder('rdp', rdpSessions)}
                connectedIds={connectedIds}
                renamingId={renamingId}
                onContextMenu={handleContextMenu}
                onOpen={openSession}
                onRename={handleRename}
                onRenameCancel={() => setRenamingId(null)}
                onReorder={order => setSectionOrder('rdp', order)}
              />
            )}
          </>
        ) : (
          <ProjectView
          sessions={sessions}
          onConnect={openSession}
          onContextMenu={handleContextMenu}
          onMoveToProject={handleMoveToProject}
          groupOrder={projectGroupOrder}
          onGroupOrderChange={setProjectGroupOrder}
        />
        )}
      </nav>

      {/* Settings at bottom */}
      <div className="flex-shrink-0 px-2 pb-2" style={{ borderTop: '1px solid var(--nox-border)', paddingTop: 8 }}>
        <NavItem icon={<Settings className="w-4 h-4" />} label="Settings" active={currentView === 'settings'} onClick={openSettingsTab} />
      </div>

      {/* Context menu */}
      {ctxMenu?.session && (
        <ServerContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          session={ctxMenu.session}
          allGroups={[...new Set(sessions.map(s => s.group).filter(Boolean) as string[])]}
          onEdit={() => { setEditingConnectionId(ctxMenu.session!.id); setShowAddConnection(true); setCtxMenu(null) }}
          onRename={() => { setRenamingId(ctxMenu.session!.id); setCtxMenu(null) }}
          onOpenDocker={(ctxMenu.session.type ?? 'ssh') === 'ssh'
            ? () => { openDockerTab(ctxMenu.session!); setCtxMenu(null) }
            : undefined}
          onOpenRdp={rdpSupported() && (ctxMenu.session?.type ?? 'ssh') === 'rdp'
            ? () => { openRdpTab(ctxMenu.session!); setCtxMenu(null) }
            : undefined}
          onColorChange={c => handleColorChange(ctxMenu.session!, c)}
          onFavorite={() => handleToggleFavorite(ctxMenu.session!)}
          onMoveToProject={g => handleMoveToProject(ctxMenu.session!, g)}
          onDelete={() => handleDelete(ctxMenu.session!)}
          onClose={() => setCtxMenu(null)}
        />
      )}
      {ctxMenu && !ctxMenu.session && (
        <EmptyAreaMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onNewConnection={() => { setShowAddConnection(true); setCtxMenu(null) }}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  )
}

/* ── Nav item ────────────────────────────────────────────────────────────── */
function NavItem({ icon, label, active, onClick }: Readonly<{ icon: React.ReactNode; label: string; active: boolean; onClick: () => void }>) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full text-left flex items-center gap-2 px-2 py-1.5 rounded-md cursor-pointer mb-0.5 transition-colors"
      style={active ? { background: 'var(--nox-active)', color: 'var(--nox-active-t)' } : { color: 'var(--nox-text)' }}
      onMouseEnter={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      onMouseLeave={e => { if (!active) (e.currentTarget as HTMLElement).style.background = '' }}
    >
      <span style={{ color: active ? 'var(--nox-active-t)' : 'var(--nox-text-2)' }}>{icon}</span>
      <span className="font-['Inter'] text-[12.5px]" style={{ fontWeight: active ? 500 : 400 }}>{label}</span>
    </button>
  )
}

function EmptyAreaMenu({ x, y, onNewConnection, onClose }: Readonly<{
  x: number; y: number; onNewConnection: () => void; onClose: () => void
}>) {
  const { menuRef, pos } = useMenuBehavior(x, y, onClose)

  return (
    <div
      ref={menuRef}
      className="fixed z-[100] rounded-lg py-1.5 min-w-[170px]"
      style={{
        left: pos.x,
        top: pos.y,
        background: 'var(--nox-surface)',
        border: '1px solid var(--nox-border)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
      }}
      onMouseDown={e => e.stopPropagation()}
    >
      <MenuItem icon={<Plus className="w-3.5 h-3.5" />} label="New Connection" onClick={onNewConnection} />
    </div>
  )
}
