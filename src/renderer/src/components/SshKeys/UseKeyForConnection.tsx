import { useState } from 'react'
import { ModalButton, ModalField, MODAL_INPUT_STYLE } from '../Modal'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'
import { speaksSsh, type SshKey } from '../../lib/sshKeys'

interface UseKeyForConnectionProps {
  sshKey: SshKey
}

// Points a saved SSH/SFTP connection's key file at a newly made key, the same
// field the connection form edits.
export default function UseKeyForConnection({ sshKey }: Readonly<UseKeyForConnectionProps>) {
  const sessions = useAppStore((s) => s.sessions).filter(speaksSsh)
  const updateSession = useAppStore((s) => s.updateSession)
  const [sessionId, setSessionId] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)

  // noxed reads key files directly and has no passphrase prompt, so an
  // encrypted key only works through the agent.
  if (sshKey.encrypted) {
    return (
      <p className="text-[11.5px]">
        To use this key, add it to your SSH agent (ssh-add {sshKey.privateKeyPath}) and choose SSH agent authentication
        for the connection.
      </p>
    )
  }
  if (sessions.length === 0 || !sshKey.privateKeyPath) return null
  const keyPath = sshKey.privateKeyPath

  const apply = async () => {
    const target = sessions.find((s) => s.id === sessionId)
    if (!target) return
    setBusy(true)
    setMessage(null)
    try {
      const updated = await window.api.sessions.update(target.id, { authType: 'key', keyPath })
      updateSession(target.id, updated)
      setMessage({ error: false, text: `${target.label || target.host} now logs in with ${sshKey.name}. Copy the public key to it before connecting.` })
    } catch (err) {
      setMessage({ error: true, text: ipcErrorMessage(err, 'Could not update the connection') })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2 pt-1">
      <ModalField label="Use this key for a connection">
        <div className="flex gap-2">
          <select
            value={sessionId}
            onChange={(e) => { setSessionId(e.target.value); setMessage(null) }}
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md text-[12.5px] outline-none"
            style={MODAL_INPUT_STYLE}
          >
            <option value="">Choose a connection…</option>
            {sessions.map((s) => <option key={s.id} value={s.id}>{s.label || s.host}</option>)}
          </select>
          <ModalButton onClick={apply} disabled={!sessionId || busy}>Use key</ModalButton>
        </div>
      </ModalField>
      {message && (
        <p
          className="text-[11.5px]"
          role={message.error ? 'alert' : 'status'}
          style={{ color: message.error ? 'var(--nox-danger-text)' : 'var(--nox-text)' }}
        >
          {message.text}
        </p>
      )}
    </div>
  )
}
