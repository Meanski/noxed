import { useState, useRef, useEffect } from 'react'
import type { Session } from '../../store'
import ConnectionItem from './ConnectionItem'
import SectionGroup from './SectionGroup'

export default function DraggableSection({ label, sessions, connectedIds, renamingId, onContextMenu, onOpen, onRename, onRenameCancel, onReorder }: Readonly<{
  label: string
  sessions: Session[]
  connectedIds: Set<string | undefined>
  renamingId: string | null
  onContextMenu: (e: React.MouseEvent, s: Session) => void
  onOpen: (s: Session) => void
  onRename: (s: Session, label: string) => void
  onRenameCancel: () => void
  onReorder: (ids: string[]) => void
}>) {
  const dragSrc = useRef<string | null>(null)
  const [dragOver, setDragOver] = useState<string | null>(null)
  const [order, setOrder] = useState<string[]>([])

  // Sync order: keep custom order, append new, remove deleted
  useEffect(() => {
    const ids = sessions.map(s => s.id)
    setOrder(prev => {
      const kept = prev.filter(id => ids.includes(id))
      const added = ids.filter(id => !kept.includes(id))
      return [...kept, ...added]
    })
  }, [sessions.map(s => s.id).join(',')])

  const ordered = order.map(id => sessions.find(s => s.id === id)).filter(Boolean) as Session[]

  const handleDrop = (targetId: string) => {
    const src = dragSrc.current
    if (!src || src === targetId) return
    setOrder(prev => {
      const next = [...prev]
      const from = next.indexOf(src)
      const to = next.indexOf(targetId)
      if (from === -1 || to === -1) return prev
      next.splice(from, 1)
      next.splice(to, 0, src)
      onReorder(next)
      return next
    })
    dragSrc.current = null
    setDragOver(null)
  }

  return (
    <SectionGroup label={label}>
      {ordered.map(s => (
        <div
          key={s.id}
          draggable
          onDragStart={e => { e.stopPropagation(); dragSrc.current = s.id }}
          onDragOver={e => { e.preventDefault(); e.stopPropagation(); if (dragSrc.current !== s.id) setDragOver(s.id) }}
          onDrop={e => { e.stopPropagation(); handleDrop(s.id) }}
          onDragEnd={() => { dragSrc.current = null; setDragOver(null) }}
          style={{ opacity: dragOver === s.id ? 0.5 : 1 }}
        >
          <ConnectionItem
            session={s}
            connected={connectedIds.has(s.id)}
            isRenaming={renamingId === s.id}
            onContextMenu={e => onContextMenu(e, s)}
            onClick={() => onOpen(s)}
            onRename={newLabel => onRename(s, newLabel)}
            onRenameCancel={onRenameCancel}
          />
        </div>
      ))}
    </SectionGroup>
  )
}
