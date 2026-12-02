import { formatFileSize } from '../../lib/format'
import { IconFolder, IconFile, IconDownload, IconEdit, IconChevronRight, IconTrash, IconRename } from '../Icons'

export interface SftpEntry {
  name: string
  size: number
  mtime: number
  isDirectory: boolean
}

export default function FileRow({ entry, onNavigate, onOpen, onDownload, onDelete, onRename }: Readonly<{
  entry: SftpEntry
  onNavigate: () => void
  onOpen: () => void
  onDownload: () => void
  onDelete: () => void
  onRename: () => void
}>) {
  const isDir = entry.isDirectory

  return (
    <div
      onDoubleClick={isDir ? onNavigate : onOpen}
      className="group flex items-center gap-2.5 px-4 py-[5px] cursor-default transition-colors"
      style={{ borderBottom: '1px solid var(--nox-border)' }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = '' }}
    >
      {/* Icon */}
      <span className="flex-shrink-0" style={{ color: isDir ? '#8B5CF6' : 'var(--nox-text-3)' }}>
        {isDir ? <IconFolder size={12} /> : <IconFile size={12} />}
      </span>

      {/* Name */}
      <span
        className="flex-1 min-w-0 text-2xs font-mono truncate"
        style={{ color: isDir ? 'var(--nox-text)' : 'var(--nox-text-2)' }}
      >
        {entry.name}
        {isDir && <span style={{ color: 'var(--nox-text-3)' }}>/</span>}
      </span>

      {/* Size */}
      <span
        className="w-16 text-right text-2xs font-mono flex-shrink-0"
        style={{ color: 'var(--nox-text-3)' }}
      >
        {isDir ? '' : formatFileSize(entry.size)}
      </span>

      {/* Hover actions */}
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0">
        {isDir ? (
          <>
            <RowButton onClick={onNavigate} title="Open">
              <IconChevronRight size={10} />
            </RowButton>
            <RowButton onClick={onRename} title="Rename">
              <IconRename size={10} />
            </RowButton>
          </>
        ) : (
          <>
            <RowButton onClick={onOpen} title="Edit file">
              <IconEdit size={10} />
            </RowButton>
            <RowButton onClick={onDownload} title="Download">
              <IconDownload size={10} />
            </RowButton>
            <RowButton onClick={onRename} title="Rename">
              <IconRename size={10} />
            </RowButton>
            <RowButton onClick={onDelete} title="Delete">
              <IconTrash size={10} />
            </RowButton>
          </>
        )}
      </div>
    </div>
  )
}

function RowButton({ onClick, title, children }: Readonly<{
  onClick: () => void; title: string; children: React.ReactNode
}>) {
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onClick() }}
      title={title}
      className="w-5 h-5 flex items-center justify-center rounded transition-colors"
      style={{ color: 'var(--nox-text-3)' }}
      onMouseEnter={(e) => {
        e.currentTarget.style.color = '#3B5CCC'
        e.currentTarget.style.background = 'var(--nox-active)'
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.color = 'var(--nox-text-3)'
        e.currentTarget.style.background = ''
      }}
    >
      {children}
    </button>
  )
}
