import { Upload, Download } from 'lucide-react'
import { useAppStore } from '../../store'
import { useSettings } from '../../lib/useSettings'
import Card from './Card'
import Row from './Row'
import Toggle from './Toggle'
import { Divider, ActionButton, Select } from './SettingsControls'

export default function GeneralSettings() {
  const { settings, loaded, update } = useSettings()
  const addNotification = useAppStore(s => s.addNotification)
  const setSessions = useAppStore(s => s.setSessions)
  const setSidebarExpanded = useAppStore(s => s.setSidebarExpanded)

  // Saved as the startup state, and applied now so the choice is visible.
  function chooseSidebarDefault(value: 'expanded' | 'collapsed') {
    update('sidebarDefault', value)
    setSidebarExpanded(value === 'expanded')
  }

  async function exportConnections() {
    try {
      const result = await window.api.sessions.export()
      if (result.canceled) return
      addNotification({ type: 'success', message: `Exported ${result.exported} connection${result.exported !== 1 ? 's' : ''}` })
    } catch (err: any) {
      addNotification({ type: 'error', message: err?.message ?? 'Export failed' })
    }
  }

  async function importConnections() {
    try {
      const result = await window.api.sessions.import()
      if (result.canceled) return
      setSessions(await window.api.sessions.list())
      const dupWord = result.skipped === 1 ? 'duplicate' : 'duplicates'
      const skippedNote = result.skipped > 0 ? ` (${result.skipped} ${dupWord} skipped)` : ''
      const connWord = result.imported === 1 ? 'connection' : 'connections'
      addNotification({ type: 'success', message: `Imported ${result.imported} ${connWord}${skippedNote}` })
    } catch (err: any) {
      addNotification({ type: 'error', message: err?.message ?? 'Import failed' })
    }
  }

  if (!loaded) return null
  const dateFormat = settings.dateFormat ?? 'YYYY-MM-DD HH:mm'
  const sidebarDefault = settings.sidebarDefault ?? 'expanded'
  const confirmClose = settings.confirmClose ?? true
  const connAlerts = settings.connAlerts ?? true
  const transferAlerts = settings.transferAlerts ?? false
  const resourceAlerts = settings.resourceAlerts ?? true
  const sshKeepalive = settings.sshKeepalive ?? '30 seconds'

  return (
    <div className="p-6 max-w-2xl">
      <div className="mb-6">
        <h1 className="font-['Plus_Jakarta_Sans'] font-bold text-[22px]" style={{ color: 'var(--nox-text)' }}>General</h1>
        <p className="font-['Inter'] text-[12.5px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
          Application preferences and display settings
        </p>
      </div>

      <div className="space-y-6">
        <Card label="Display">
          <Row label="Date Format" description="How modified dates are shown in the file browser">
            <Select
              options={['YYYY-MM-DD HH:mm', 'DD/MM/YYYY HH:mm', 'MM/DD/YYYY h:mm A', 'Relative (e.g. "2 hours ago")']}
              value={dateFormat}
              onChange={v => update('dateFormat', v)}
            />
          </Row>
          <Divider />
          <Row label="Sidebar Default State" description="Whether the sidebar is shown or hidden when noxed starts. The button beside the search bar toggles it any time">
            <div className="flex items-center gap-2">
              <button
                onClick={() => chooseSidebarDefault('expanded')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-['Inter'] text-[11.5px] font-medium transition-colors"
                style={{
                  background: sidebarDefault === 'expanded' ? '#3B5CCC' : 'transparent',
                  color: sidebarDefault === 'expanded' ? '#fff' : 'var(--nox-text-2)',
                  border: sidebarDefault === 'expanded' ? 'none' : '1px solid var(--nox-border)',
                }}
              >
                Expanded
              </button>
              <button
                onClick={() => chooseSidebarDefault('collapsed')}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-['Inter'] text-[11.5px] font-medium transition-colors"
                style={{
                  background: sidebarDefault === 'collapsed' ? '#3B5CCC' : 'transparent',
                  color: sidebarDefault === 'collapsed' ? '#fff' : 'var(--nox-text-2)',
                  border: sidebarDefault === 'collapsed' ? 'none' : '1px solid var(--nox-border)',
                }}
              >
                Collapsed
              </button>
            </div>
          </Row>
          <Divider />
          <Row label="Confirm Before Closing Tabs" description="Ask before closing active SSH sessions">
            <Toggle on={confirmClose} onChange={v => update('confirmClose', v)} />
          </Row>
        </Card>

        <Card label="Connections">
          <Row label="Keep Connections Alive" description="How often to ping idle SSH sessions so they stay open. Applies to new connections. Turn off if your server rate-limits idle traffic">
            <Select
              options={['Off', '15 seconds', '30 seconds', '60 seconds']}
              value={sshKeepalive}
              onChange={v => update('sshKeepalive', v)}
            />
          </Row>
          <Divider />
          <Row label="Backup & Restore" description="Export connection settings to a JSON file or import them back. Passwords stay in the OS keychain and are never exported">
            <div className="flex items-center gap-2">
              <ActionButton icon={<Upload className="w-3.5 h-3.5" />} label="Export" onClick={exportConnections} />
              <ActionButton icon={<Download className="w-3.5 h-3.5" />} label="Import" onClick={importConnections} />
            </div>
          </Row>
        </Card>

        <Card label="Notifications">
          <Row label="Connection Alerts" description="Notify when connections drop or reconnect">
            <Toggle on={connAlerts} onChange={v => update('connAlerts', v)} />
          </Row>
          <Divider />
          <Row label="Transfer Notifications" description="Notify when file transfers complete or fail">
            <Toggle on={transferAlerts} onChange={v => update('transferAlerts', v)} />
          </Row>
          <Divider />
          <Row label="Resource Alerts" description="Warn when a connected server pins its CPU or the root disk passes 90% full">
            <Toggle on={resourceAlerts} onChange={v => update('resourceAlerts', v)} />
          </Row>
        </Card>
      </div>
    </div>
  )
}
