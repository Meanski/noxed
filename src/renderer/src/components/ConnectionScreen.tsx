import { useEffect, useState } from 'react'
import { ACCENT } from '../lib/colors'

const SLOW_AFTER_SECONDS = 5

interface Props {
  name: string
  detail: string
  /** The saved SSH connection the server is reached through. */
  via?: string
  icon: React.ReactNode
  color: string
  /** Set once connecting has failed. */
  error?: string | null
  onRetry: () => void
  onClose: () => void
}

function useSecondsWaiting(active: boolean): number {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    setSeconds(0)
    if (!active) return
    const startedAt = Date.now()
    const id = setInterval(() => setSeconds(Math.floor((Date.now() - startedAt) / 1000)), 1000)
    return () => clearInterval(id)
  }, [active])
  return seconds
}

/** Fills a tab while its connection opens, and explains a failure to open. */
export default function ConnectionScreen({ name, detail, via, icon, color, error, onRetry, onClose }: Readonly<Props>) {
  const failed = !!error
  const seconds = useSecondsWaiting(!failed)
  const tint = failed ? 'var(--nox-danger-text)' : color

  return (
    <div className="flex items-center justify-center h-full w-full p-6 overflow-auto" style={{ background: 'var(--nox-bg)' }}>
      <div className="w-full max-w-[380px] text-center animate-slide-up">
        <div className="relative mx-auto mb-5 w-14 h-14" style={{ color: tint }}>
          {!failed && <span className="absolute inset-0 rounded-2xl animate-pulse-ring motion-reduce:hidden" style={{ border: '1px solid currentColor' }} />}
          <div className="relative w-full h-full rounded-2xl flex items-center justify-center" style={{ background: 'var(--nox-surface)', border: '1px solid var(--nox-border)' }}>
            {icon}
          </div>
        </div>

        <p role={failed ? 'alert' : 'status'} className="text-[15px] font-semibold break-words" style={{ color: 'var(--nox-text)' }}>
          {failed ? `Couldn’t connect to ${name}` : `Connecting to ${name}`}
        </p>
        <p className="mt-1.5 text-[12px] break-words" style={{ color: 'var(--nox-text-2)' }}>{detail}</p>
        {via && <p className="mt-0.5 text-[12px] break-words" style={{ color: 'var(--nox-text-2)' }}>through {via}</p>}

        {failed ? (
          <pre className="mt-5 max-h-40 overflow-auto rounded-lg px-3 py-2.5 text-left text-[11px] leading-relaxed font-mono whitespace-pre-wrap break-words select-text" style={{ color: 'var(--nox-text)', background: 'var(--nox-surface)', border: '1px solid var(--nox-border)' }}>{error}</pre>
        ) : (
          <>
            <div className="mx-auto mt-6 h-[3px] w-40 overflow-hidden rounded-full" style={{ background: 'var(--nox-border)' }}>
              <div className="h-full w-2/5 rounded-full animate-connect-slide motion-reduce:animate-none" style={{ background: color }} />
            </div>
            <p className="mt-3 h-4 text-[11px] tabular-nums" style={{ color: 'var(--nox-text-2)' }}>
              {seconds >= SLOW_AFTER_SECONDS && `Still trying, ${seconds}s`}
            </p>
          </>
        )}

        <div className="mt-5 flex justify-center gap-2">
          {failed && <button onClick={onRetry} className="px-4 py-2 rounded-lg text-[12px] font-medium text-white" style={{ background: ACCENT }}>Retry</button>}
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-[12px] font-medium transition-colors hover:bg-[var(--nox-hover)]" style={{ color: 'var(--nox-text-2)', border: '1px solid var(--nox-border)' }}>
            {failed ? 'Close tab' : 'Cancel'}
          </button>
        </div>
      </div>
    </div>
  )
}
