import { useState, useEffect } from 'react'
import { ShieldCheck, Trash2, ChevronRight } from 'lucide-react'
import { useAppStore } from '../../store'
import { useSettings } from '../../lib/useSettings'
import Card from './Card'
import Row from './Row'
import KnownHostsSection from './KnownHostsSection'
import KeysSection from './KeysSection'
import McpSection from './McpSection'
import { Select } from './SettingsControls'
import ChangeAuthModal from './ChangeAuthModal'

export default function SecuritySettings({ onClear }: Readonly<{ onClear: () => void }>) {
  const { settings, loaded, update } = useSettings()
  const [showAuthModal, setShowAuthModal] = useState(false)
  const [currentMode, setCurrentMode] = useState<'none' | 'pin' | 'password' | 'biometrics' | null>(null)
  const [credentialCount, setCredentialCount] = useState<number | null>(null)

  const sessionCount = useAppStore(s => s.sessions.length)

  useEffect(() => {
    window.api.auth.getMode().then(m => setCurrentMode(m))
  }, [])

  // Re-read when connections are added, imported or cleared.
  useEffect(() => {
    window.api.sessions.count().then(c => setCredentialCount(c))
  }, [sessionCount])

  if (!loaded) return null
  const autoLockTimeout = settings.autoLockTimeout ?? '15 minutes'

  const modeLabel = (m: typeof currentMode) => {
    if (!m) return '…'
    return { none: 'None', pin: 'PIN', password: 'Password', biometrics: 'Touch ID' }[m]
  }

  return (
    <div className="p-6 max-w-2xl">
      <div className="mb-6">
        <h1 className="font-['Plus_Jakarta_Sans'] font-bold text-[22px]" style={{ color: 'var(--nox-text)' }}>Security</h1>
        <p className="font-['Inter'] text-[12.5px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
          Encryption and credential management
        </p>
      </div>

      <div className="space-y-6">
        <Card label="Authentication">
          <Row
            label="Lock Method"
            description="How you unlock noxed on startup"
          >
            <button
              onClick={() => setShowAuthModal(true)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md font-['Inter'] text-[12.5px] transition-colors"
              style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
              onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
            >
              <span style={{ color: 'var(--nox-text-2)' }}>{modeLabel(currentMode)}</span>
              <ChevronRight className="w-3.5 h-3.5" style={{ color: 'var(--nox-text-3)' }} />
            </button>
          </Row>
        </Card>

        <Card label="Credentials">
          <div
            className="flex items-center gap-3 p-3 rounded-md"
            style={{ background: '#10B98115', border: '1px solid #10B98140' }}
          >
            <ShieldCheck className="w-5 h-5 text-[#10B981] flex-shrink-0" />
            <div>
              <span className="font-['Inter'] text-[12.5px] font-medium" style={{ color: 'var(--nox-text)' }}>
                Passwords live in your OS keychain
              </span>
              <p className="font-['Inter'] text-[11px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
                Credentials are stored by the operating system's keychain, never in noxed's
                config files, and are only read while the app is unlocked
              </p>
            </div>
          </div>
          <Row label="Auto-lock Timeout" description="Lock credentials after inactivity">
            <Select
              options={['5 minutes', '15 minutes', '30 minutes', '1 hour', 'Never']}
              value={autoLockTimeout}
              onChange={v => update('autoLockTimeout', v)}
            />
          </Row>
        </Card>

        <Card label="Credential Store">
          <Row label="Stored Connections" description="Sessions with credentials in OS Keychain">
            <span
              className="font-['JetBrains_Mono'] text-[12px] px-2.5 py-1 rounded font-medium"
              style={{ color: 'var(--nox-text)', background: 'var(--nox-sidebar)' }}
            >
              {credentialCount !== null ? String(credentialCount) : '…'}
            </span>
          </Row>
        </Card>

        <KeysSection />

        <KnownHostsSection />

        <McpSection />

        <div
          className="rounded-md p-5"
          style={{ background: 'var(--nox-shell)', border: '1px solid #EF444440' }}
        >
          <div className="mb-4">
            <span className="font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider text-[#EF4444] font-semibold">
              Danger Zone
            </span>
          </div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <span className="font-['Inter'] text-[13px] font-medium" style={{ color: 'var(--nox-text)' }}>
                Clear All Stored Credentials
              </span>
              <p className="font-['Inter'] text-[11.5px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
                Permanently delete all saved passwords, keys, and connection configs
              </p>
            </div>
            <button
              onClick={onClear}
              className="flex items-center gap-1.5 bg-[#EF4444] text-white rounded-md px-3 py-1.5 font-['Inter'] text-[12px] font-medium hover:bg-[#DC2626] transition-colors flex-shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All
            </button>
          </div>
        </div>
      </div>

      {showAuthModal && currentMode !== null && (
        <ChangeAuthModal
          currentMode={currentMode}
          onClose={() => setShowAuthModal(false)}
          onDone={newMode => {
            setCurrentMode(newMode)
            setShowAuthModal(false)
          }}
        />
      )}
    </div>
  )
}
