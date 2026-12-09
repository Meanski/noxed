import { useState } from 'react'
import { Settings2, Shield, Terminal, Info } from 'lucide-react'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'
import ClearCredentialsModal from './ClearCredentialsModal'
import GeneralSettings from './GeneralSettings'
import SecuritySettings from './SecuritySettings'
import TerminalSettings from './TerminalSettings'
import AboutSettings from './AboutSettings'

type SettingsTab = 'general' | 'security' | 'terminal' | 'about'

export default function Settings() {
  const [tab, setTab] = useState<SettingsTab>('general')
  const [showClearModal, setShowClearModal] = useState(false)
  const setSessions = useAppStore(s => s.setSessions)
  const addNotification = useAppStore(s => s.addNotification)

  const navItems: { id: SettingsTab; label: string; icon: React.ReactNode }[] = [
    { id: 'general', label: 'General', icon: <Settings2 className="w-4 h-4" /> },
    { id: 'security', label: 'Security', icon: <Shield className="w-4 h-4" /> },
    { id: 'terminal', label: 'Terminal', icon: <Terminal className="w-4 h-4" /> },
    { id: 'about', label: 'About', icon: <Info className="w-4 h-4" /> },
  ]

  return (
    <div className="h-full flex overflow-hidden" style={{ background: 'var(--nox-bg)' }}>
      {/* Settings sidebar nav */}
      <div
        className="w-[200px] min-w-[200px] py-4 flex-shrink-0"
        style={{ background: 'var(--nox-shell)', borderRight: '1px solid var(--nox-border)' }}
      >
        <div className="px-4 mb-3">
          <span
            className="font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider font-semibold"
            style={{ color: 'var(--nox-text-3)' }}
          >
            Settings
          </span>
        </div>
        <nav className="px-2 space-y-0.5">
          {navItems.map(item => (
            <button
              key={item.id}
              onClick={() => setTab(item.id)}
              className="w-full flex items-center gap-2 px-3 py-2 rounded-md text-left transition-colors"
              style={{
                background: tab === item.id ? 'var(--nox-active)' : 'transparent',
                color: tab === item.id ? 'var(--nox-active-t)' : 'var(--nox-text)',
              }}
              onMouseEnter={e => { if (tab !== item.id) (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
              onMouseLeave={e => { if (tab !== item.id) (e.currentTarget as HTMLElement).style.background = 'transparent' }}
            >
              <span style={{ color: tab === item.id ? 'var(--nox-active-t)' : 'var(--nox-text-2)' }}>{item.icon}</span>
              <span
                className="font-['Inter'] text-[12.5px]"
                style={{ fontWeight: tab === item.id ? 500 : 400 }}
              >
                {item.label}
              </span>
            </button>
          ))}
        </nav>
      </div>

      {/* Settings content */}
      <div className="flex-1 overflow-y-auto">
        {tab === 'general' && <GeneralSettings />}
        {tab === 'security' && <SecuritySettings onClear={() => setShowClearModal(true)} />}
        {tab === 'terminal' && <TerminalSettings />}
        {tab === 'about' && <AboutSettings />}
      </div>

      {showClearModal && (
        <ClearCredentialsModal
          onCancel={() => setShowClearModal(false)}
          onConfirm={async () => {
            try {
              await window.api.sessions.clearAll()
              setSessions(await window.api.sessions.list())
            } catch (err) {
              addNotification({ type: 'error', message: ipcErrorMessage(err, 'Could not clear stored credentials') })
            }
            setShowClearModal(false)
          }}
        />
      )}
    </div>
  )
}
