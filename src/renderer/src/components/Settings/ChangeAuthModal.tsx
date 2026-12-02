import { useState, useEffect } from 'react'
import { ChevronRight, Fingerprint, Hash, KeyRound, ShieldOff } from 'lucide-react'
import { BiometricVerify, SetPasswordInput, VerifyPinInput, VerifyPasswordInput, SetPinInput } from './AuthCredentialInputs'

type AuthMode = 'none' | 'pin' | 'password' | 'biometrics'

type AuthStep = 'verify' | 'select' | 'set'

function authModalTitle(step: AuthStep, selectedMode: AuthMode | null): string {
  if (step === 'verify') return 'Confirm Your Identity'
  if (step === 'select') return 'Choose Lock Method'
  return `Set New ${selectedMode === 'pin' ? 'PIN' : 'Password'}`
}

function authModalSubtitle(step: AuthStep, selectedMode: AuthMode | null): string {
  if (step === 'verify') return 'Enter your current credential to continue'
  if (step === 'select') return 'How should noxed lock on startup?'
  return selectedMode === 'pin' ? 'Choose a 4-digit PIN' : 'Choose a strong password'
}

export default function ChangeAuthModal({
  currentMode,
  onClose,
  onDone,
}: Readonly<{
  currentMode: AuthMode
  onClose: () => void
  onDone: (mode: AuthMode) => void
}>) {
  // step: 'verify' (verify current) → 'select' (pick new mode) → 'set' (enter new credential)
  const [step, setStep] = useState<'verify' | 'select' | 'set'>(
    currentMode === 'none' ? 'select' : 'verify'
  )
  const [selectedMode, setSelectedMode] = useState<AuthMode | null>(null)
  const [touchIDAvailable, setTouchIDAvailable] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // For verify / set steps
  const [verifyCredential, setVerifyCredential] = useState('')
  const [newCredential, setNewCredential] = useState('')
  const [confirmCredential, setConfirmCredential] = useState('')
  const [showVerify, setShowVerify] = useState(false)
  const [showNew, setShowNew] = useState(false)
  // PIN digits
  const [newDigits, setNewDigits] = useState<string[]>([])
  const [confirmDigits, setConfirmDigits] = useState<string[]>([])
  const [pinPhase, setPinPhase] = useState<'enter' | 'confirm'>('enter')

  useEffect(() => {
    window.api.auth.isAvailable().then(setTouchIDAvailable)
  }, [])

  // Auto-trigger biometric verify
  useEffect(() => {
    if (step === 'verify' && currentMode === 'biometrics') {
      handleBiometricVerify()
    }
  }, [step])

  const handleBiometricVerify = async () => {
    setLoading(true)
    setError('')
    const result = await window.api.auth.unlock()
    setLoading(false)
    if (result.success) {
      setStep('select')
    } else {
      setError(result.error ?? 'Touch ID failed')
    }
  }

  // Verify credential (pin/password)
  const handleVerifySubmit = async (cred: string) => {
    if (!cred) return
    setLoading(true)
    setError('')
    // Use auth:unlock to verify — it returns success without changing lock state if already unlocked
    // Actually we need to call setup with same mode to verify. Instead we try unlock.
    const result = await window.api.auth.unlock(cred)
    setLoading(false)
    if (result.success) {
      setVerifyCredential(cred)
      setStep('select')
    } else {
      setError(result.error ?? 'Authentication failed')
    }
  }

  const handleModeSelect = (mode: AuthMode) => {
    setSelectedMode(mode)
    if (mode === 'none' || mode === 'biometrics') {
      // No credential needed — go straight to apply
      applyNewMode(mode)
    } else {
      setNewDigits([])
      setConfirmDigits([])
      setNewCredential('')
      setConfirmCredential('')
      setPinPhase('enter')
      setStep('set')
    }
  }

  const applyNewMode = async (mode: AuthMode, credential?: string) => {
    setLoading(true)
    setError('')
    const result = await window.api.auth.setup(mode, credential, verifyCredential || undefined)
    setLoading(false)
    if (result.success) {
      onDone(mode)
    } else {
      setError(result.error ?? 'Failed to change authentication')
    }
  }

  // `confirmPin` carries the just-completed confirm digits from SetPinInput —
  // the `confirmDigits` state may not be committed yet when submit fires.
  const handleSetSubmit = async (confirmPin?: string[]) => {
    if (!selectedMode) return
    if (selectedMode === 'pin') {
      const pin = newDigits.join('')
      const conf = (confirmPin ?? confirmDigits).join('')
      if (pin.length !== 4) { setError('Enter a 4-digit PIN'); return }
      if (pin !== conf) { setError('PINs do not match'); setConfirmDigits([]); setPinPhase('enter'); setNewDigits([]); return }
      applyNewMode(selectedMode, pin)
    } else {
      if (!newCredential.trim()) { setError('Password cannot be empty'); return }
      if (newCredential !== confirmCredential) { setError('Passwords do not match'); setConfirmCredential(''); return }
      applyNewMode(selectedMode, newCredential)
    }
  }

  return (
    <div
      className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
      onKeyDown={e => { if (e.key === 'Escape') onClose() }}
    >
      <div
        className="rounded-xl shadow-2xl w-full max-w-sm mx-4 overflow-hidden"
        style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)' }}
      >
        {/* Header */}
        <div className="px-6 pt-5 pb-4" style={{ borderBottom: '1px solid var(--nox-border)' }}>
          <h2 className="font-['Plus_Jakarta_Sans'] font-bold text-[17px]" style={{ color: 'var(--nox-text)' }}>
            {authModalTitle(step, selectedMode)}
          </h2>
          <p className="font-['Inter'] text-[12px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
            {authModalSubtitle(step, selectedMode)}
          </p>
        </div>

        <div className="p-6 space-y-4">
          {/* ── VERIFY STEP ── */}
          {step === 'verify' && currentMode === 'biometrics' && (
            <BiometricVerify loading={loading} error={error} onRetry={handleBiometricVerify} />
          )}

          {step === 'verify' && currentMode === 'pin' && (
            <VerifyPinInput
              loading={loading}
              error={error}
              onSubmit={handleVerifySubmit}
            />
          )}

          {step === 'verify' && currentMode === 'password' && (
            <VerifyPasswordInput
              loading={loading}
              error={error}
              show={showVerify}
              onToggleShow={() => setShowVerify(s => !s)}
              onSubmit={handleVerifySubmit}
            />
          )}

          {/* ── SELECT STEP ── */}
          {step === 'select' && (
            <div className="space-y-2">
              {error && <p className="font-['Inter'] text-[12px] text-[#EF4444]">{error}</p>}
              {([
                { mode: 'none' as AuthMode, icon: <ShieldOff className="w-4 h-4" />, label: 'None', desc: 'No lock screen' },
                { mode: 'pin' as AuthMode, icon: <Hash className="w-4 h-4" />, label: 'PIN', desc: '4-digit numeric code' },
                { mode: 'password' as AuthMode, icon: <KeyRound className="w-4 h-4" />, label: 'Password', desc: 'Alphanumeric password' },
                { mode: 'biometrics' as AuthMode, icon: <Fingerprint className="w-4 h-4" />, label: 'Touch ID', desc: touchIDAvailable ? 'Use biometric sensor' : 'Not available on this Mac', disabled: !touchIDAvailable },
              ] as { mode: AuthMode; icon: React.ReactNode; label: string; desc: string; disabled?: boolean }[]).map(opt => (
                <button
                  key={opt.mode}
                  onClick={() => !opt.disabled && !loading && handleModeSelect(opt.mode)}
                  disabled={opt.disabled || loading}
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-lg text-left transition-colors disabled:opacity-40"
                  style={{ border: '1px solid var(--nox-border)', background: 'transparent' }}
                  onMouseEnter={e => { if (!opt.disabled) (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
                  onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
                >
                  <div
                    className="w-8 h-8 rounded-lg flex items-center justify-center flex-shrink-0"
                    style={{ background: 'var(--nox-bg)', color: 'var(--nox-text-2)' }}
                  >
                    {opt.icon}
                  </div>
                  <div className="flex-1 min-w-0">
                    <span className="font-['Inter'] text-[13px] font-medium" style={{ color: 'var(--nox-text)' }}>{opt.label}</span>
                    <p className="font-['Inter'] text-[11px]" style={{ color: 'var(--nox-text-3)' }}>{opt.desc}</p>
                  </div>
                  {loading && opt.mode === selectedMode
                    ? <div className="w-4 h-4 rounded-full border-2 border-t-transparent animate-spin" style={{ borderColor: '#3B5CCC', borderTopColor: 'transparent' }} />
                    : <ChevronRight className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--nox-text-3)' }} />
                  }
                </button>
              ))}
            </div>
          )}

          {/* ── SET STEP ── */}
          {step === 'set' && selectedMode === 'pin' && (
            <SetPinInput
              phase={pinPhase}
              enterDigits={newDigits}
              confirmDigits={confirmDigits}
              loading={loading}
              error={error}
              onEnterChange={setNewDigits}
              onConfirmChange={setConfirmDigits}
              onPhaseChange={setPinPhase}
              onSubmit={handleSetSubmit}
            />
          )}

          {step === 'set' && selectedMode === 'password' && (
            <SetPasswordInput
              loading={loading}
              error={error}
              newCredential={newCredential}
              confirmCredential={confirmCredential}
              showNew={showNew}
              onNewChange={setNewCredential}
              onConfirmChange={setConfirmCredential}
              onToggleShow={() => setShowNew(s => !s)}
              onSubmit={() => handleSetSubmit()}
            />
          )}
        </div>

        {/* Footer cancel */}
        <div className="px-6 pb-5">
          <button
            onClick={onClose}
            className="w-full py-2 rounded-lg font-['Inter'] text-[12.5px] transition-colors"
            style={{ color: 'var(--nox-text-2)', border: '1px solid var(--nox-border)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
