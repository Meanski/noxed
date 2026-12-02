// Connecting, error and empty placeholders for the files drawer.

import { IconRefresh, IconAlert } from '../Icons'

export function ConnectingState({ host }: Readonly<{ host?: string }>) {
  return (
    <div className="flex flex-col items-center justify-center flex-1 gap-3 px-6">
      <div className="relative w-6 h-6">
        <span className="absolute inset-0 rounded-full" style={{ border: '1px solid var(--nox-border)' }} />
        <span
          className="absolute inset-0 rounded-full border-t-transparent animate-spin"
          style={{ border: '1px solid #3B5CCC', borderTopColor: 'transparent' }}
        />
      </div>
      <div className="text-center">
        <p className="text-xs" style={{ color: 'var(--nox-text-2)' }}>Connecting</p>
        {host && <p className="text-2xs font-mono mt-0.5" style={{ color: 'var(--nox-text-3)' }}>{host}</p>}
      </div>
    </div>
  )
}

export function ErrorState({ message, onRetry }: Readonly<{ message: string; onRetry: () => void }>) {
  return (
    <div className="flex flex-col items-center justify-center flex-1 gap-3 px-5 text-center">
      <div
        className="w-8 h-8 rounded-full flex items-center justify-center"
        style={{ border: '1px solid #EF444440', background: '#EF444415', color: '#EF4444' }}
      >
        <IconAlert size={14} />
      </div>
      <p className="text-2xs leading-relaxed" style={{ color: 'var(--nox-text-2)' }}>{message}</p>
      <p className="text-2xs leading-relaxed" style={{ color: 'var(--nox-text-3)' }}>
        The SSH terminal can stay connected even if this separate SFTP channel fails.
      </p>
      <button
        onClick={onRetry}
        className="flex items-center gap-1.5 px-3 py-1.5 text-2xs font-medium rounded-lg transition-colors"
        style={{
          color: 'var(--nox-text-2)',
          background: 'var(--nox-hover)',
          border: '1px solid var(--nox-border)',
        }}
        onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-active)' }}
        onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      >
        <IconRefresh size={10} />
        Retry
      </button>
    </div>
  )
}

export function EmptyDir() {
  return (
    <div className="flex items-center justify-center py-12">
      <p className="text-2xs" style={{ color: 'var(--nox-text-3)' }}>Empty directory</p>
    </div>
  )
}
