import { useState, useRef, useEffect } from 'react'
import type { Session } from '../../store'
import ConnectionTypeIcon from './ConnectionTypeIcon'

export default function ConnectionItem({ session, connected, isRenaming, onContextMenu, onClick, onRename, onRenameCancel }: Readonly<{
  session: Session
  connected: boolean
  isRenaming: boolean
  onContextMenu: (e: React.MouseEvent) => void
  onClick: () => void
  onRename: (label: string) => void
  onRenameCancel: () => void
}>) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(session.label || session.host)

  useEffect(() => {
    if (isRenaming) {
      setDraft(session.label || session.host)
      setTimeout(() => inputRef.current?.select(), 0)
    }
  }, [isRenaming])

  if (isRenaming) {
    return (
      <div className="flex items-center gap-2 px-2 py-1 rounded-md" style={{ background: 'var(--nox-active)' }}>
        <ConnectionTypeIcon type={session.type} size={11} />
        <input
          ref={inputRef}
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') onRename(draft)
            if (e.key === 'Escape') onRenameCancel()
          }}
          onBlur={() => onRename(draft)}
          className="flex-1 bg-transparent outline-none font-['Inter'] text-[12px] min-w-0"
          style={{ color: 'var(--nox-text)' }}
        />
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      className="w-full text-left flex items-center gap-2 px-2 py-1 rounded-md cursor-pointer transition-colors"
      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = '' }}
    >
      <ConnectionTypeIcon type={session.type} size={11} />
      <span className="font-['Inter'] text-[12px] truncate flex-1" style={{ color: 'var(--nox-text)' }}>
        {session.label || session.host}
      </span>
      {connected && <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 bg-[#10B981]" />}
    </button>
  )
}
