import { IconChevronRight } from '../Icons'

export default function Breadcrumb({ segments, onNavigate }: Readonly<{
  segments: string[]
  onNavigate: (idx: number) => void
}>) {
  if (segments.length === 0) {
    return (
      <span className="text-2xs font-mono" style={{ color: 'var(--nox-text-3)' }}>/</span>
    )
  }

  return (
    <span className="flex items-center gap-0 text-2xs font-mono min-w-0">
      <button
        onClick={(e) => { e.stopPropagation(); onNavigate(-1) }}
        className="transition-colors flex-shrink-0"
        style={{ color: 'var(--nox-text-3)' }}
        onMouseEnter={(e) => { e.currentTarget.style.color = '#3B5CCC' }}
        onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--nox-text-3)' }}
      >
        /
      </button>
      {segments.map((seg, i) => (
        <span key={segments.slice(0, i + 1).join('/')} className="flex items-center gap-0 min-w-0">
          {i < segments.length - 1 ? (
            <>
              <button
                onClick={(e) => { e.stopPropagation(); onNavigate(i) }}
                className="truncate max-w-[60px] transition-colors"
                style={{ color: 'var(--nox-text-2)' }}
                onMouseEnter={(e) => { e.currentTarget.style.color = '#3B5CCC' }}
                onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--nox-text-2)' }}
              >
                {seg}
              </button>
              <IconChevronRight size={8} style={{ color: 'var(--nox-text-3)', flexShrink: 0 }} />
            </>
          ) : (
            <span className="truncate font-medium" style={{ color: 'var(--nox-text)', maxWidth: 100 }}>
              {seg}
            </span>
          )}
        </span>
      ))}
    </span>
  )
}
