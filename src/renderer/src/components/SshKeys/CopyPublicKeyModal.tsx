import { useEffect, useState } from 'react'
import Modal, { ModalButton, ModalField, MODAL_INPUT_STYLE } from '../Modal'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'
import { describeKeyType, type SshKey } from '../../lib/sshKeys'

type Outcome = { kind: 'installed' | 'already-present' | 'error'; text: string }

interface CopyPublicKeyModalProps {
  sessionId: string
  onClose: () => void
}

// ssh-copy-id for a saved server: adds one of your public keys to its
// ~/.ssh/authorized_keys over the connection noxed already has (or opens).
export default function CopyPublicKeyModal({ sessionId, onClose }: Readonly<CopyPublicKeyModalProps>) {
  const session = useAppStore((s) => s.sessions.find((x) => x.id === sessionId))
  const [keys, setKeys] = useState<SshKey[] | null>(null)
  const [keyPath, setKeyPath] = useState('')
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const serverName = session ? session.label || session.host : 'this server'

  useEffect(() => {
    window.api.sshKeys.list().then(
      (all) => {
        const installable = all.filter((k) => k.publicKeyPath)
        setKeys(installable)
        setKeyPath(installable[0]?.publicKeyPath ?? '')
      },
      (err: unknown) => {
        setKeys([])
        setOutcome({ kind: 'error', text: ipcErrorMessage(err, 'Could not read your SSH keys') })
      },
    )
  }, [])

  const install = async () => {
    if (!keyPath || busy) return
    setBusy(true)
    setOutcome(null)
    try {
      const result = await window.api.sshKeys.install(sessionId, keyPath)
      setOutcome(result.status === 'installed'
        ? { kind: 'installed', text: `Added to ~/.ssh/authorized_keys on ${result.host}.` }
        : { kind: 'already-present', text: `${result.host} already has this key; nothing changed.` })
    } catch (err) {
      setOutcome({ kind: 'error', text: ipcErrorMessage(err, `Could not copy the key to ${serverName}`) })
    } finally {
      setBusy(false)
    }
  }

  const done = outcome !== null && outcome.kind !== 'error'

  return (
    <Modal
      title="Copy public key to server"
      onClose={onClose}
      width={480}
      footer={done
        ? <ModalButton variant="primary" onClick={onClose} initialFocus>Done</ModalButton>
        : (
          <>
            <ModalButton onClick={onClose}>Cancel</ModalButton>
            <ModalButton variant="primary" onClick={install} disabled={!keyPath || busy}>
              {busy ? 'Copying…' : 'Copy key'}
            </ModalButton>
          </>
        )}
    >
      <p>
        Adds the public key to ~/.ssh/authorized_keys on <span style={{ color: 'var(--nox-text)' }}>{serverName}</span>,
        creating the folder and file if needed. Uses the connection noxed already has to that server.
      </p>
      {keys === null && <p style={{ color: 'var(--nox-text-3)' }}>Loading keys…</p>}
      {keys?.length === 0 && outcome?.kind !== 'error' && (
        <p>No public keys in ~/.ssh. Generate one in Settings → Security → SSH Keys.</p>
      )}
      {keys && keys.length > 0 && (
        <ModalField label="Key">
          <select
            data-autofocus
            value={keyPath}
            onChange={(e) => { setKeyPath(e.target.value); setOutcome(null) }}
            disabled={busy}
            className="w-full px-2.5 py-1.5 rounded-md text-[12.5px] outline-none"
            style={MODAL_INPUT_STYLE}
          >
            {keys.map((k) => (
              <option key={k.name} value={k.publicKeyPath ?? ''}>{k.name} ({describeKeyType(k)})</option>
            ))}
          </select>
        </ModalField>
      )}
      {outcome && (
        <p
          role={outcome.kind === 'error' ? 'alert' : 'status'}
          style={{ color: outcome.kind === 'error' ? 'var(--nox-danger-text)' : 'var(--nox-text)' }}
        >
          {outcome.text}
        </p>
      )}
    </Modal>
  )
}
