import { useState, useEffect, useRef, useCallback } from 'react'
import { LayoutDashboard, List, Settings, Terminal, Boxes, Database, FolderOpen, X, Layers, Plus, FileCode, Monitor, Cable, TerminalSquare } from 'lucide-react'
import { useAppStore, Tab } from '../../store'
import Backdrop from '../Backdrop'
import { ipcErrorMessage } from '../../lib/format'

export default function TabBar() {
  const { tabs, activeTabId, setActiveTab, closeTab, reorderTabs, setShowCommandPalette } = useAppStore()
  const confirmCloseRef = useRef(true)
  const [pendingCloseId, setPendingCloseId] = useState<string | null>(null)
  const [dragId, setDragId] = useState<string | null>(null)
  const [dragOverId, setDragOverId] = useState<string | null>(null)

  useEffect(() => {
    const load = () => {
      window.api.settings.get().then((cfg: { confirmClose?: unknown }) => {
        confirmCloseRef.current = cfg.confirmClose !== false
      }).catch((err: unknown) => {
        useAppStore.getState().addNotification({ type: 'error', message: ipcErrorMessage(err, 'Could not read the close-confirmation setting') })
      })
    }
    load()
    window.addEventListener('noxed:settings-changed', load)
    return () => window.removeEventListener('noxed:settings-changed', load)
  }, [])

  const handleClose = (e: React.MouseEvent, tab: Tab) => {
    e.stopPropagation()
    const hasUnsavedEdits = tab.view === 'editor' && tab.isDirty
    const isActiveSession = tab.status === 'connected' && (tab.view === 'terminal' || tab.view === 'local-term' || tab.view === 'database' || tab.view === 'redis' || tab.view === 'k8s')
    if (hasUnsavedEdits || (isActiveSession && confirmCloseRef.current)) {
      setPendingCloseId(tab.id)
    } else {
      closeTab(tab.id)
    }
  }

  const pendingTab = pendingCloseId ? tabs.find(t => t.id === pendingCloseId) : undefined
  const { stripRef, fadeLeft, fadeRight, onWheel, updateFades } = useTabStripScroll(activeTabId, tabs.length)

  return (
    <>
      <div
        className="flex items-stretch flex-shrink-0 drag overflow-x-hidden"
        style={{
          height: 36,
          background: 'var(--nox-shell)',
          borderBottom: '1px solid var(--nox-border)',
        }}
      >
        <div
          ref={stripRef}
          className="flex items-stretch min-w-0 no-drag overflow-x-auto no-scrollbar"
          style={{ flex: '0 1 auto', maskImage: fadeMask(fadeLeft, fadeRight), WebkitMaskImage: fadeMask(fadeLeft, fadeRight) }}
          onWheel={onWheel}
          onScroll={updateFades}
        >
          {tabs.filter(tab => !tab.paneOf).map(tab => {
            const draggable = tab.view !== 'dashboard'
            return (
              <TabPill
                key={tab.id}
                tab={tab}
                active={tab.id === activeTabId}
                draggable={draggable}
                isDragging={dragId === tab.id}
                isDropTarget={dragOverId === tab.id && dragId !== tab.id}
                onActivate={() => setActiveTab(tab.id)}
                onClose={e => handleClose(e, tab)}
                onDragStart={() => setDragId(tab.id)}
                onDragEnd={() => { setDragId(null); setDragOverId(null) }}
                onDragOver={e => {
                  // Dashboard is pinned — never a drop target
                  if (!dragId || dragId === tab.id || tab.view === 'dashboard') return
                  e.preventDefault()
                  setDragOverId(tab.id)
                }}
                onDrop={() => {
                  if (dragId && tab.view !== 'dashboard') reorderTabs(dragId, tab.id)
                  setDragId(null)
                  setDragOverId(null)
                }}
              />
            )
          })}
        </div>

        <button
          onClick={() => setShowCommandPalette(true)}
          title="Open connection (⌘T)"
          className="flex items-center justify-center w-8 h-full flex-shrink-0 no-drag transition-colors"
          style={{ color: 'var(--nox-text-3)' }}
          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.color = 'var(--nox-text)'; (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.color = 'var(--nox-text-3)'; (e.currentTarget as HTMLElement).style.background = 'transparent' }}
        >
          <Plus size={12} />
        </button>

        <div
          className="flex-1 min-w-[40px]"
          onDoubleClick={() => setShowCommandPalette(true)}
          title="Double-click to open a connection"
        />
      </div>

      {pendingCloseId && (
        <CloseConfirmDialog
          tabLabel={pendingTab?.label ?? 'this tab'}
          unsavedEdits={pendingTab?.view === 'editor'}
          onConfirm={() => { closeTab(pendingCloseId); setPendingCloseId(null) }}
          onCancel={() => setPendingCloseId(null)}
        />
      )}
    </>
  )
}

function CloseConfirmDialog({ tabLabel, unsavedEdits, onConfirm, onCancel }: Readonly<{ tabLabel: string; unsavedEdits?: boolean; onConfirm: () => void; onCancel: () => void }>) {
  return (
    <Backdrop
      className="fixed inset-0 bg-[var(--nox-scrim)] flex items-center justify-center z-50"
      onDismiss={onCancel}
      dismissOnEscape
    >
      <div
        className="rounded-lg shadow-xl max-w-sm w-full mx-4 p-5"
        style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)' }}
      >
        <h3 className="font-['Plus_Jakarta_Sans'] font-bold text-[15px] mb-1.5" style={{ color: 'var(--nox-text)' }}>
          {unsavedEdits ? 'Discard unsaved changes?' : 'Close active session?'}
        </h3>
        <p className="font-['Inter'] text-[12.5px] mb-4" style={{ color: 'var(--nox-text-2)' }}>
          {unsavedEdits
            ? `"${tabLabel}" has unsaved changes. Closing will discard them.`
            : `"${tabLabel}" has an active connection. Closing will disconnect.`}
        </p>
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={onCancel}
            className="px-3 py-1.5 rounded-md font-['Inter'] text-[12px] transition-colors"
            style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text-2)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="px-3 py-1.5 rounded-md font-['Inter'] text-[12px] font-medium text-white transition-colors"
            style={{ background: '#EF4444' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#DC2626' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = '#EF4444' }}
          >
            Close
          </button>
        </div>
      </div>
    </Backdrop>
  )
}

// Tabs shrink from TAB_MAX_WIDTH to their minimum before the strip starts to scroll; the active tab keeps a wider floor so its label stays readable.
const TAB_MAX_WIDTH = 200
const TAB_MIN_WIDTH = 110
const ACTIVE_TAB_MIN_WIDTH = 140
const FADE_PX = 24

function fadeMask(left: boolean, right: boolean): string | undefined {
  if (!left && !right) return undefined
  const start = left ? `transparent 0, black ${FADE_PX}px` : 'black 0'
  const end = right ? `black calc(100% - ${FADE_PX}px), transparent 100%` : 'black 100%'
  return `linear-gradient(to right, ${start}, ${end})`
}

function useTabStripScroll(activeTabId: string | null, tabCount: number) {
  const stripRef = useRef<HTMLDivElement>(null)
  const [fadeLeft, setFadeLeft] = useState(false)
  const [fadeRight, setFadeRight] = useState(false)

  const updateFades = useCallback(() => {
    const el = stripRef.current
    if (!el) return
    setFadeLeft(el.scrollLeft > 1)
    setFadeRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 1)
  }, [])

  useEffect(() => {
    const el = stripRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateFades)
    observer.observe(el)
    return () => observer.disconnect()
  }, [updateFades])

  useEffect(() => {
    const el = stripRef.current
    if (!el) return
    const active = Array.from(el.children).find(
      (child): child is HTMLElement => child instanceof HTMLElement && child.dataset.tabId === activeTabId,
    )
    active?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    updateFades()
  }, [activeTabId, tabCount, updateFades])

  // A plain mouse wheel only scrolls vertically, and the strip has nothing to scroll that way.
  const onWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY
  }, [])

  return { stripRef, fadeLeft, fadeRight, onWheel, updateFades }
}

const VIEW_ICONS: Partial<Record<Tab['view'], { Icon: typeof Terminal; activeColor: string }>> = {
  dashboard: { Icon: LayoutDashboard, activeColor: '#3B5CCC' },
  connections: { Icon: List, activeColor: '#3B5CCC' },
  settings: { Icon: Settings, activeColor: '#3B5CCC' },
  terminal: { Icon: Terminal, activeColor: '#3B5CCC' },
  k8s: { Icon: Boxes, activeColor: '#8B5CF6' },
  database: { Icon: Database, activeColor: '#10B981' },
  sftp: { Icon: FolderOpen, activeColor: '#EC4899' },
  redis: { Icon: Layers, activeColor: '#DC382D' },
  rdp: { Icon: Monitor, activeColor: '#06B6D4' },
  editor: { Icon: FileCode, activeColor: '#F59E0B' },
  docker: { Icon: Boxes, activeColor: '#2496ED' },
  'local-term': { Icon: Terminal, activeColor: '#10B981' },
  mongo: { Icon: Database, activeColor: '#10B981' },
  tunnels: { Icon: Cable, activeColor: '#3B5CCC' },
  runner: { Icon: TerminalSquare, activeColor: '#3B5CCC' },
}

function tabIcon(view: Tab['view'], active: boolean) {
  const { Icon, activeColor } = VIEW_ICONS[view] ?? { Icon: Terminal, activeColor: '#3B5CCC' }
  return <Icon size={11} style={{ color: active ? activeColor : 'var(--nox-text-2)' }} />
}

function TabPill({ tab, active, draggable, isDragging, isDropTarget, onActivate, onClose, onDragStart, onDragEnd, onDragOver, onDrop }: Readonly<{
  tab: Tab
  active: boolean
  draggable: boolean
  isDragging: boolean
  isDropTarget: boolean
  onActivate: () => void
  onClose: (e: React.MouseEvent) => void
  onDragStart: () => void
  onDragEnd: () => void
  onDragOver: (e: React.DragEvent) => void
  onDrop: () => void
}>) {
  const closable = tab.view !== 'dashboard'
  return (
    <div
      data-tab-id={tab.id}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className="group relative flex items-center h-full text-xs transition-colors"
      style={{
        flex: `0 1 ${TAB_MAX_WIDTH}px`,
        minWidth: active ? ACTIVE_TAB_MIN_WIDTH : TAB_MIN_WIDTH,
        color: active ? 'var(--nox-text)' : 'var(--nox-text-2)',
        background: active ? 'var(--nox-bg)' : 'transparent',
        borderRight: '1px solid var(--nox-border)',
        borderLeft: isDropTarget ? '2px solid #3B5CCC' : '2px solid transparent',
        borderBottom: active ? '2px solid #3B5CCC' : '2px solid transparent',
        marginBottom: active ? -1 : 0,
        fontWeight: active ? 500 : 400,
        opacity: isDragging ? 0.4 : 1,
      }}
      onMouseEnter={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'var(--nox-sidebar)' }}
      onMouseLeave={e => { if (!active) (e.currentTarget as HTMLElement).style.background = 'transparent' }}
    >
      <button
        type="button"
        onClick={onActivate}
        className={`flex flex-1 items-center gap-1.5 h-full min-w-0 pl-3 ${closable ? 'pr-1.5' : 'pr-3'}`}
      >
        {tabIcon(tab.view, active)}

        <span className="truncate min-w-0 font-['Inter']" style={{ fontSize: 12 }}>
          {tab.label}
        </span>

        {tab.status === 'connecting' && (
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-[#3B5CCC] animate-pulse" />
        )}
        {tab.status === 'connected' && tab.view === 'terminal' && (
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-[#10B981]" />
        )}
        {tab.view === 'k8s' && tab.status === 'connected' && (
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-[#8B5CF6]" />
        )}
        {tab.status === 'error' && (
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-[#EF4444]" />
        )}
        {tab.view === 'editor' && tab.isDirty && (
          <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-[#fbbf24]" title="Unsaved changes" />
        )}
      </button>

      {closable && (
        <button
          type="button"
          aria-label={`Close ${tab.label}`}
          onClick={onClose}
          className="w-4 h-4 mr-3 flex items-center justify-center rounded transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100 flex-shrink-0 hover:bg-[#E5E7EB]"
          style={{ color: 'var(--nox-text-3)' }}
        >
          <X size={9} />
        </button>
      )}
    </div>
  )
}
