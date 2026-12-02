// Credential entry steps used by the change-lock-method modal.

import { useState, useEffect, useLayoutEffect, useRef } from 'react'
import { Eye, EyeOff, Fingerprint } from 'lucide-react'

export function BiometricVerify({ loading, error, onRetry }: Readonly<{
  loading: boolean; error: string; onRetry: () => void
}>) {
  return (
    <div className="flex flex-col items-center gap-4">
      <div
        className="w-16 h-16 rounded-2xl flex items-center justify-center"
        style={{ background: 'var(--nox-surface)', border: '1px solid var(--nox-border)' }}
      >
        <Fingerprint
          className="w-9 h-9"
          style={{ color: loading ? '#3B5CCC' : 'var(--nox-text-2)' }}
        />
      </div>
      <p className="font-['Inter'] text-[12.5px] text-center" style={{ color: 'var(--nox-text-2)' }}>
        {loading ? 'Waiting for Touch ID…' : 'Place your finger on the sensor'}
      </p>
      {error && <p className="font-['Inter'] text-[12px] text-[#EF4444] text-center">{error}</p>}
      {!loading && (
        <button
          onClick={onRetry}
          className="w-full py-2 rounded-lg font-['Inter'] text-[13px] font-semibold text-white"
          style={{ background: '#3B5CCC' }}
        >
          Try Again
        </button>
      )}
    </div>
  )
}

export function SetPasswordInput({ loading, error, newCredential, confirmCredential, showNew, onNewChange, onConfirmChange, onToggleShow, onSubmit }: Readonly<{
  loading: boolean; error: string; newCredential: string; confirmCredential: string; showNew: boolean
  onNewChange: (v: string) => void; onConfirmChange: (v: string) => void; onToggleShow: () => void; onSubmit: () => void
}>) {
  return (
    <div className="space-y-3">
      <div className="relative">
        <input
          type={showNew ? 'text' : 'password'}
          value={newCredential}
          onChange={e => onNewChange(e.target.value)}
          placeholder="New password"
          autoFocus
          className="w-full rounded-lg px-4 py-2.5 font-['Inter'] text-[13px] focus:outline-none focus:ring-2 focus:ring-[#3B5CCC]"
          style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
        />
        <button type="button" onClick={onToggleShow} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--nox-text-3)' }}>
          {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
      <input
        type="password"
        value={confirmCredential}
        onChange={e => onConfirmChange(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') onSubmit() }}
        placeholder="Confirm password"
        className="w-full rounded-lg px-4 py-2.5 font-['Inter'] text-[13px] focus:outline-none focus:ring-2 focus:ring-[#3B5CCC]"
        style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
      />
      {error && <p className="font-['Inter'] text-[12px] text-[#EF4444]">{error}</p>}
      <button
        onClick={onSubmit}
        disabled={loading || !newCredential || !confirmCredential}
        className="w-full py-2.5 rounded-lg font-['Inter'] text-[13px] font-semibold text-white transition-all disabled:opacity-40"
        style={{ background: '#3B5CCC' }}
      >
        {loading ? 'Saving…' : 'Set Password'}
      </button>
    </div>
  )
}

/* ── Verify PIN input (compact numpad for modal) ─────────────────────────── */
export function VerifyPinInput({ loading, error, onSubmit }: Readonly<{
  loading: boolean; error: string; onSubmit: (pin: string) => void
}>) {
  const [digits, setDigits] = useState<string[]>([])

  const pressKey = (key: string) => {
    if (key === '⌫') {
      setDigits(d => d.slice(0, -1))
      return
    }
    if (loading || digits.length >= 4) return
    const next = [...digits, key]
    setDigits(next)
    if (next.length === 4) {
      setTimeout(() => { onSubmit(next.join('')); setDigits([]) }, 80)
    }
  }

  // Layout effect: the listener must be re-bound in the same commit that
  // renders new state, or keys typed right after go to a stale handler.
  useLayoutEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (loading) return
      if (/^\d$/.test(e.key)) pressKey(e.key)
      if (e.key === 'Backspace') setDigits(d => d.slice(0, -1))
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [digits, loading])

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex items-center gap-3">
        {[0,1,2,3].map(i => (
          <div key={i} className="w-3 h-3 rounded-full transition-all"
            style={{ background: i < digits.length ? '#3B5CCC' : 'var(--nox-border)' }} />
        ))}
      </div>
      {error && <p className="font-['Inter'] text-[12px] text-[#EF4444] text-center">{error}</p>}
      <div className="grid grid-cols-3 gap-2 w-full">
        {['1','2','3','4','5','6','7','8','9','','0','⌫'].map((key) => {
          if (key === '') return <div key="numpad-gap" />
          const isDel = key === '⌫'
          return (
            <button key={key}
              onClick={() => pressKey(key)}
              disabled={loading}
              className="h-11 rounded-lg font-['Plus_Jakarta_Sans'] text-[16px] font-semibold transition-all active:scale-95 disabled:opacity-40"
              style={{
                background: isDel ? 'transparent' : 'var(--nox-bg)',
                border: isDel ? 'none' : '1px solid var(--nox-border)',
                color: isDel ? 'var(--nox-text-2)' : 'var(--nox-text)',
              }}
            >{key}</button>
          )
        })}
      </div>
    </div>
  )
}

/* ── Verify password input ───────────────────────────────────────────────── */
export function VerifyPasswordInput({ loading, error, show, onToggleShow, onSubmit }: Readonly<{
  loading: boolean; error: string; show: boolean; onToggleShow: () => void; onSubmit: (v: string) => void
}>) {
  const [value, setValue] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <div className="space-y-3">
      <div className="relative">
        <input
          ref={ref}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={e => setValue(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && value.trim()) onSubmit(value) }}
          placeholder="Current password"
          className="w-full rounded-lg px-4 py-2.5 font-['Inter'] text-[13px] focus:outline-none focus:ring-2 focus:ring-[#3B5CCC]"
          style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
        />
        <button type="button" onClick={onToggleShow} className="absolute right-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--nox-text-3)' }}>
          {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
      {error && <p className="font-['Inter'] text-[12px] text-[#EF4444]">{error}</p>}
      <button
        onClick={() => value.trim() && onSubmit(value)}
        disabled={loading || !value.trim()}
        className="w-full py-2.5 rounded-lg font-['Inter'] text-[13px] font-semibold text-white transition-all disabled:opacity-40"
        style={{ background: '#3B5CCC' }}
      >
        {loading ? 'Verifying…' : 'Continue'}
      </button>
    </div>
  )
}

/* ── Set PIN input (two-phase: enter + confirm) ──────────────────────────── */
export function SetPinInput({ phase, enterDigits, confirmDigits, loading, error, onEnterChange, onConfirmChange, onPhaseChange, onSubmit }: Readonly<{
  phase: 'enter' | 'confirm'
  enterDigits: string[]
  confirmDigits: string[]
  loading: boolean
  error: string
  onEnterChange: (d: string[]) => void
  onConfirmChange: (d: string[]) => void
  onPhaseChange: (p: 'enter' | 'confirm') => void
  onSubmit: (confirmPin: string[]) => void
}>) {
  const digits = phase === 'enter' ? enterDigits : confirmDigits
  const setDigits = phase === 'enter' ? onEnterChange : onConfirmChange

  const pressKey = (key: string) => {
    if (loading || digits.length >= 4) return
    const next = [...digits, key]
    setDigits(next)
    if (next.length === 4) {
      setTimeout(() => {
        if (phase === 'enter') { onPhaseChange('confirm') }
        else { onSubmit(next) }
      }, 80)
    }
  }

  // Layout effect: the listener must be re-bound in the same commit that
  // renders new state, or keys typed right after go to a stale handler.
  useLayoutEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (loading) return
      if (/^\d$/.test(e.key)) pressKey(e.key)
      if (e.key === 'Backspace') setDigits(digits.slice(0, -1))
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [digits, loading, phase])

  return (
    <div className="flex flex-col items-center gap-4">
      <p className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>
        {phase === 'enter' ? 'Enter new PIN' : 'Confirm new PIN'}
      </p>
      <div className="flex items-center gap-3">
        {[0,1,2,3].map(i => (
          <div key={i} className="w-3 h-3 rounded-full transition-all"
            style={{ background: i < digits.length ? '#3B5CCC' : 'var(--nox-border)' }} />
        ))}
      </div>
      {error && <p className="font-['Inter'] text-[12px] text-[#EF4444] text-center">{error}</p>}
      <div className="grid grid-cols-3 gap-2 w-full">
        {['1','2','3','4','5','6','7','8','9','','0','⌫'].map((key) => {
          if (key === '') return <div key="numpad-gap" />
          const isDel = key === '⌫'
          return (
            <button key={key}
              onClick={() => isDel ? setDigits(digits.slice(0,-1)) : pressKey(key)}
              disabled={loading}
              className="h-11 rounded-lg font-['Plus_Jakarta_Sans'] text-[16px] font-semibold transition-all active:scale-95 disabled:opacity-40"
              style={{
                background: isDel ? 'transparent' : 'var(--nox-bg)',
                border: isDel ? 'none' : '1px solid var(--nox-border)',
                color: isDel ? 'var(--nox-text-2)' : 'var(--nox-text)',
              }}
            >{key}</button>
          )
        })}
      </div>
    </div>
  )
}
