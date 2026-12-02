import { useEffect, useState } from 'react'
import Card from './Card'
import Row from './Row'
import Toggle from './Toggle'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'

interface SessionLogSectionProps {
  settings: Record<string, unknown>
  update: (key: string, value: unknown) => void
}

// Global defaults for recording SSH terminal output. Each connection can
// override the on/off default in its own settings; the header toggles it per session.
export default function SessionLogSection({ settings, update }: Readonly<SessionLogSectionProps>) {
  const [defaultDir, setDefaultDir] = useState('')
  const [savedDir, setSavedDir] = useState(typeof settings.sessionLogDir === 'string' ? settings.sessionLogDir : '')
  const [dirDraft, setDirDraft] = useState(savedDir)
  const [dirError, setDirError] = useState<string | null>(null)

  useEffect(() => {
    window.api.sessionLog.defaultDir().then(setDefaultDir, (err: unknown) => {
      useAppStore.getState().addNotification({ type: 'error', message: ipcErrorMessage(err, 'Could not read the default log folder') })
    })
  }, [])

  const saveDir = async () => {
    const value = dirDraft.trim()
    if (value === savedDir) {
      setDirError(null)
      return
    }
    try {
      const saved = await window.api.sessionLog.setDir(value)
      setSavedDir(saved)
      setDirDraft(saved)
      setDirError(null)
    } catch (err) {
      setDirError(ipcErrorMessage(err, 'Could not use that folder'))
    }
  }

  return (
    <Card label="Session Logs">
      <Row
        label="Record SSH Sessions"
        description="Save each SSH terminal's output to a log file. Only what the server sends is recorded, never your keystrokes, so passwords typed at sudo or other hidden prompts are not logged. Commands you type still appear, because the shell echoes them back."
      >
        <Toggle on={settings.sessionLogDefault === true} onChange={(v) => update('sessionLogDefault', v)} label="Record SSH sessions" />
      </Row>
      <Row label="Keep Raw Output" description="Keep colours and other terminal escape codes instead of plain text">
        <Toggle on={settings.sessionLogRaw === true} onChange={(v) => update('sessionLogRaw', v)} label="Keep raw output" />
      </Row>
      <div>
        <label className="block">
          <span className="font-['Inter'] text-[13px] font-medium" style={{ color: 'var(--nox-text)' }}>Log Folder</span>
          <p className="font-['Inter'] text-[11.5px] mt-0.5 mb-2" style={{ color: 'var(--nox-text-2)' }}>
            An absolute path inside your home folder, created if it doesn&apos;t exist. Each connection gets its own
            subfolder, with one file per session named by its start time. Leave empty for the default.
          </p>
          <input
            type="text"
            value={dirDraft}
            placeholder={defaultDir}
            onChange={(e) => setDirDraft(e.target.value)}
            onBlur={saveDir}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
            spellCheck={false}
            aria-invalid={dirError !== null}
            className="w-full rounded-md px-3 py-1.5 font-['JetBrains_Mono'] text-[12px] focus:outline-none"
            style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
          />
        </label>
        {dirError && (
          <p role="alert" className="font-['Inter'] text-[11.5px] mt-1" style={{ color: 'var(--nox-danger-text)' }}>{dirError}</p>
        )}
      </div>
    </Card>
  )
}
