import { useState, useRef, useEffect } from 'react'
import { ChevronRight, Plus, GripVertical } from 'lucide-react'
import { useAppStore, groupColor } from '../../store'
import type { Session } from '../../store'
import { MenuItem, useMenuBehavior, COLORS } from '../ServerContextMenu'
import { applySavedOrder } from '../../lib/sessionOrder'
import ConnectionTypeIcon from './ConnectionTypeIcon'

export default function ProjectView({ sessions, onConnect, onContextMenu, onMoveToProject, groupOrder, onGroupOrderChange }: Readonly<{
  sessions: Session[]
  onConnect: (s: Session) => void
  onContextMenu: (e: React.MouseEvent, s: Session) => void
  onMoveToProject: (session: Session, group: string) => void
  groupOrder: string[]
  onGroupOrderChange: (order: string[]) => void
}>) {
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [groupMenu, setGroupMenu] = useState<{ group: string; x: number; y: number } | null>(null)
  const groupColors = useAppStore(s => s.groupColors)
  const setGroupColor = useAppStore(s => s.setGroupColor)
  const sectionOrder = useAppStore(s => s.sectionOrder)
  const setSectionOrder = useAppStore(s => s.setSectionOrder)
  const setShowAddConnection = useAppStore(s => s.setShowAddConnection)
  const setPendingConnectionGroup = useAppStore(s => s.setPendingConnectionGroup)
  const [dragOverGroup, setDragOverGroup] = useState<string | null>(null)
  const [dragOverItem, setDragOverItem] = useState<string | null>(null)
  const [reorderTarget, setReorderTarget] = useState<string | null>(null)
  const dragGroupSrc = useRef<string | null>(null)
  const dragItemSrc = useRef<Session | null>(null)

  const sessionGroup = (s: Session) => s.group ?? 'Ungrouped'

  const reorderWithinGroup = (group: string, items: Session[], srcId: string, dstId: string) => {
    if (srcId === dstId) return
    const order = items.map(i => i.id)
    const from = order.indexOf(srcId)
    const to = order.indexOf(dstId)
    if (from === -1 || to === -1) return
    order.splice(from, 1)
    order.splice(to, 0, srcId)
    setSectionOrder(`project:${group}`, order)
  }

  const newConnectionInGroup = (group: string) => {
    setPendingConnectionGroup(group === 'Ungrouped' ? null : group)
    setShowAddConnection(true)
    setGroupMenu(null)
  }

  const groups = sessions.reduce<Record<string, Session[]>>((acc, s) => {
    const g = s.group ?? 'Ungrouped'
    if (!acc[g]) acc[g] = []
    acc[g].push(s)
    return acc
  }, {})

  const allGroups = Object.keys(groups)

  useEffect(() => {
    // Sessions load async at startup — syncing against an empty list would
    // overwrite the saved order with nothing
    if (sessions.length === 0) return
    const existing = groupOrder.filter(g => allGroups.includes(g))
    const added = allGroups.filter(g => !groupOrder.includes(g))
    const next = [...existing, ...added]
    if (next.join(',') !== groupOrder.join(',')) onGroupOrderChange(next)
  }, [allGroups.join(',')])

  const orderedGroups = groupOrder.length > 0
    ? groupOrder.filter(g => groups[g]).map(g => [g, groups[g]] as [string, Session[]])
    : Object.entries(groups)

  if (orderedGroups.length === 0) {
    return (
      <div className="px-3 py-6 text-center">
        <p className="font-['Inter'] text-[11.5px]" style={{ color: 'var(--nox-text-3)' }}>No connections</p>
      </div>
    )
  }

  const toggle = (g: string) => setExpanded(prev => {
    const next = new Set(prev)
    if (next.has(g)) next.delete(g); else next.add(g)
    return next
  })

  const reorderGroups = (src: string, dst: string) => {
    if (src === dst) return
    const next = [...groupOrder]
    const from = next.indexOf(src)
    const to = next.indexOf(dst)
    if (from === -1 || to === -1) return
    next.splice(from, 1)
    next.splice(to, 0, src)
    onGroupOrderChange(next)
  }

  return (
    <div className="mt-3">
      <div className="px-2 py-1.5">
        <span className="font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'var(--nox-text-3)' }}>
          Projects
        </span>
      </div>

      {orderedGroups.map(([group, rawItems]) => {
        const isExpanded = expanded.has(group)
        const gColor = groupColor(group, groupColors)
        const isGroupTarget = dragOverGroup === group && dragGroupSrc.current !== group
        const isItemTarget = dragOverItem === group
        const items = applySavedOrder(rawItems, sectionOrder[`project:${group}`])

        return (
          <div
            key={group}
            className="mt-0.5"
            onDragOver={e => {
              e.preventDefault()
              // Group reorder: src is a group
              if (dragGroupSrc.current && dragGroupSrc.current !== group) setDragOverGroup(group)
              // Item drop from another project: src is a session
              if (dragItemSrc.current && sessionGroup(dragItemSrc.current) !== group) setDragOverItem(group)
            }}
            onDrop={e => {
              e.preventDefault()
              if (dragGroupSrc.current) { reorderGroups(dragGroupSrc.current, group); dragGroupSrc.current = null }
              if (dragItemSrc.current && sessionGroup(dragItemSrc.current) !== group) {
                onMoveToProject(dragItemSrc.current, group)
                dragItemSrc.current = null
              }
              setDragOverGroup(null)
              setDragOverItem(null)
            }}
            onDragLeave={e => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                setDragOverGroup(null)
                setDragOverItem(null)
              }
            }}
          >
            {/* Group header */}
            <button
              type="button"
              onClick={() => toggle(group)}
              onContextMenu={e => {
                e.preventDefault()
                e.stopPropagation()
                setGroupMenu({ group, x: e.clientX, y: e.clientY })
              }}
              className="group w-full text-left flex items-center gap-1.5 px-2 py-1.5 rounded-md cursor-pointer transition-colors"
              style={{
                background: isGroupTarget || isItemTarget ? 'var(--nox-hover)' : '',
                outline: isItemTarget ? '1px dashed var(--nox-active-t)' : 'none',
                borderRadius: 6,
              }}
              onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
              onMouseLeave={e => { if (!isGroupTarget && !isItemTarget) (e.currentTarget as HTMLElement).style.background = '' }}
            >
              {/* Drag handle for group reorder */}
              <span
                draggable
                className="opacity-0 group-hover:opacity-60 flex-shrink-0 cursor-grab active:cursor-grabbing"
                style={{ color: 'var(--nox-text-3)' }}
                onDragStart={e => { e.stopPropagation(); dragGroupSrc.current = group }}
                onDragEnd={() => { dragGroupSrc.current = null; setDragOverGroup(null) }}
                onClick={e => e.stopPropagation()}
                onKeyDown={e => e.stopPropagation()}
              >
                <GripVertical className="w-3 h-3" />
              </span>
              <ChevronRight
                className="w-3 h-3 flex-shrink-0 transition-transform"
                style={{ color: 'var(--nox-text-3)', transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)' }}
              />
              <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ background: gColor }} />
              <span className="font-['Inter'] text-[12px] font-medium flex-1 truncate" style={{ color: 'var(--nox-text)' }}>
                {group}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded" style={{ color: 'var(--nox-text-3)', background: 'var(--nox-border)' }}>
                {items.length}
              </span>
            </button>

            {isExpanded && (
              <div className="ml-5 mt-0.5 space-y-0.5">
                {items.map(s => (
                  <button
                    type="button"
                    key={s.id}
                    draggable
                    onDragStart={e => { e.stopPropagation(); dragItemSrc.current = s }}
                    onDragEnd={() => { dragItemSrc.current = null; setDragOverItem(null); setReorderTarget(null) }}
                    onDragOver={e => {
                      // Same-project drag: reorder instead of move
                      if (dragItemSrc.current && sessionGroup(dragItemSrc.current) === group && dragItemSrc.current.id !== s.id) {
                        e.preventDefault()
                        e.stopPropagation()
                        setReorderTarget(s.id)
                      }
                    }}
                    onDrop={e => {
                      if (dragItemSrc.current && sessionGroup(dragItemSrc.current) === group) {
                        e.preventDefault()
                        e.stopPropagation()
                        reorderWithinGroup(group, items, dragItemSrc.current.id, s.id)
                        dragItemSrc.current = null
                      }
                      setReorderTarget(null)
                    }}
                    onClick={() => onConnect(s)}
                    onContextMenu={e => onContextMenu(e, s)}
                    className="w-full text-left flex items-center gap-2 px-2 py-1 rounded-md cursor-pointer transition-colors"
                    style={{ outline: reorderTarget === s.id ? '1px dashed var(--nox-active-t)' : 'none' }}
                    onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
                    onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = '' }}
                  >
                    <ConnectionTypeIcon type={s.type} size={11} />
                    <span className="font-['Inter'] text-[11.5px] flex-1 truncate" style={{ color: 'var(--nox-text)' }}>
                      {s.label || s.host}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {groupMenu && (
        <GroupContextMenu
          x={groupMenu.x}
          y={groupMenu.y}
          group={groupMenu.group}
          current={groupColors[groupMenu.group]}
          onNewConnection={() => newConnectionInGroup(groupMenu.group)}
          onPick={color => { setGroupColor(groupMenu.group, color); setGroupMenu(null) }}
          onClose={() => setGroupMenu(null)}
        />
      )}
    </div>
  )
}

/* ── Project context menu ────────────────────────────────────────────────── */
function GroupContextMenu({ x, y, group, current, onNewConnection, onPick, onClose }: Readonly<{
  x: number
  y: number
  group: string
  current?: string
  onNewConnection: () => void
  onPick: (color: string | null) => void
  onClose: () => void
}>) {
  const { menuRef, pos } = useMenuBehavior(x, y, onClose)

  useEffect(() => {
    window.addEventListener('mousedown', onClose)
    return () => window.removeEventListener('mousedown', onClose)
  }, [onClose])

  return (
    <div
      ref={menuRef}
      className="fixed z-[100] rounded-lg py-1.5 min-w-[192px]"
      style={{
        left: pos.x,
        top: pos.y,
        background: 'var(--nox-surface)',
        border: '1px solid var(--nox-border)',
        boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
      }}
      onMouseDown={e => e.stopPropagation()}
    >
      <div className="px-3 pb-1.5 mb-1" style={{ borderBottom: '1px solid var(--nox-border)' }}>
        <span className="font-['Plus_Jakarta_Sans'] font-semibold text-[12px] truncate block" style={{ color: 'var(--nox-text)' }}>
          {group}
        </span>
      </div>

      <MenuItem
        icon={<Plus className="w-3.5 h-3.5" />}
        label={group === 'Ungrouped' ? 'New Connection in Ungrouped' : `New Connection in "${group}"`}
        onClick={onNewConnection}
      />

      <div className="px-3 pt-2 pb-1">
        <span className="font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider font-semibold block mb-2" style={{ color: 'var(--nox-text-3)' }}>
          Project color
        </span>
        <div className="flex items-center gap-1.5 flex-wrap">
          {COLORS.map(c => (
            <button
              key={c}
              onClick={() => onPick(c)}
              title={c}
              className="w-5 h-5 rounded-full transition-transform hover:scale-110"
              style={{
                background: c,
                outline: current === c ? '2px solid var(--nox-text)' : 'none',
                outlineOffset: 1,
              }}
            />
          ))}
        </div>
        <button
          onClick={() => onPick(null)}
          disabled={!current}
          className="mt-2.5 w-full text-left font-['Inter'] text-[11.5px] transition-colors disabled:opacity-40"
          style={{ color: 'var(--nox-text-2)' }}
          onMouseEnter={e => { if (current) e.currentTarget.style.color = 'var(--nox-text)' }}
          onMouseLeave={e => { e.currentTarget.style.color = 'var(--nox-text-2)' }}
        >
          Reset to automatic
        </button>
      </div>
    </div>
  )
}
