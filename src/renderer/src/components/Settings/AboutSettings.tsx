import { useState, useEffect } from 'react'
import { AlertTriangle, Download, RefreshCw, CheckCircle2, RotateCw } from 'lucide-react'
import { useAppStore } from '../../store'
import Card from './Card'
import Row from './Row'
import { Divider } from './SettingsControls'

export default function AboutSettings() {
  const status = useAppStore(s => s.updateStatus)
  const [version, setVersion] = useState('…')

  useEffect(() => { window.api.updater.version().then(setVersion) }, [])

  const busy = status?.state === 'checking' || status?.state === 'downloading'

  const statusText = (() => {
    switch (status?.state) {
      case 'checking': return 'Checking for updates…'
      case 'available': return `Version ${status.version} is available`
      case 'downloading': return `Downloading update… ${status.percent}%`
      case 'downloaded': return `Update v${status.version} is ready to install`
      case 'not-available': return "You're on the latest version"
      case 'error': return status.message
      default: return null
    }
  })()

  const statusColor = (() => {
    switch (status?.state) {
      case 'error': return '#EF4444'
      case 'not-available': return '#10B981'
      case 'available':
      case 'downloaded': return '#3B5CCC'
      default: return 'var(--nox-text-2)'
    }
  })()

  // Primary action depends on where we are: download is opt-in, not automatic.
  const action = (() => {
    if (status?.state === 'downloaded') {
      return (
        <button
          onClick={() => window.api.updater.quitAndInstall()}
          className="flex items-center gap-1.5 rounded-md px-3 py-1.5 font-['Inter'] text-[12px] font-medium text-white transition-colors"
          style={{ background: '#3B5CCC' }}
          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#2A4299' }}
          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = '#3B5CCC' }}
        >
          <RotateCw className="w-3.5 h-3.5" />
          Restart &amp; Install
        </button>
      )
    }
    if (status?.state === 'available') {
      return (
        <button
          onClick={() => window.api.updater.download()}
          className="flex items-center gap-1.5 rounded-md px-3 py-1.5 font-['Inter'] text-[12px] font-medium text-white transition-colors"
          style={{ background: '#10B981' }}
          onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = '#059669' }}
          onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = '#10B981' }}
        >
          <Download className="w-3.5 h-3.5" />
          Download v{status.version}
        </button>
      )
    }
    return (
      <button
        onClick={() => window.api.updater.check()}
        disabled={busy}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-['Inter'] text-[12px] transition-colors disabled:opacity-50"
        style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
        onMouseEnter={e => { if (!busy) (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
        onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
      >
        <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} style={{ color: 'var(--nox-text-2)' }} />
        Check for Updates
      </button>
    )
  })()

  return (
    <div className="p-6 max-w-2xl">
      <div className="mb-6">
        <h1 className="font-['Plus_Jakarta_Sans'] font-bold text-[22px]" style={{ color: 'var(--nox-text)' }}>About</h1>
        <p className="font-['Inter'] text-[12.5px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
          Version and license information
        </p>
      </div>

      <div className="space-y-6">
        <Card label="Software Update">
          <Row label="Version" description="The version of noxed you're running">
            <span
              className="font-['JetBrains_Mono'] text-[12px] px-2.5 py-1 rounded"
              style={{ color: 'var(--nox-text-2)', background: 'var(--nox-sidebar)' }}
            >
              {version}
            </span>
          </Row>
          <Divider />
          <Row label="Updates" description="Check GitHub for a newer release, then download and install it">
            {action}
          </Row>
          {statusText && (
            <div className="flex items-center gap-2">
              {status?.state === 'not-available' && <CheckCircle2 className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#10B981' }} />}
              {status?.state === 'error' && <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#EF4444' }} />}
              <p className="font-['Inter'] text-[11.5px]" style={{ color: statusColor }}>{statusText}</p>
            </div>
          )}
        </Card>

        <Card label="Application">
          <Row label="Application">
            <span className="font-['Inter'] text-[12.5px] font-medium" style={{ color: 'var(--nox-text)' }}>noxed</span>
          </Row>
          <Divider />
          <Row label="Platform">
            <span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>Electron + React</span>
          </Row>
          <Divider />
          <Row label="License">
            <span className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>MIT</span>
          </Row>
        </Card>
      </div>
    </div>
  )
}
