import { useEffect, useState } from 'react'
import Modal, { ModalButton, ModalField, MODAL_INPUT_STYLE } from '../Modal'
import UseKeyForConnection from './UseKeyForConnection'
import { ipcErrorMessage } from '../../lib/format'
import { describeKeyType, freeKeyName, type SshKey } from '../../lib/sshKeys'

type KeyType = 'ed25519' | 'rsa'

const FORM_ID = 'generate-ssh-key-form'
const TYPE_OPTIONS: { value: KeyType; label: string }[] = [
  { value: 'ed25519', label: 'Ed25519 (recommended)' },
  { value: 'rsa', label: 'RSA 4096' },
]
const INPUT_CLASS = 'w-full px-2.5 py-1.5 rounded-md text-[12.5px] outline-none'

interface GenerateKeyModalProps {
  /** Names already used in ~/.ssh, to suggest one that's free. */
  existingNames: readonly string[]
  onGenerated: () => void
  onClose: () => void
}

// Makes a key pair in ~/.ssh (like ssh-keygen), then offers to use it for a
// saved connection.
export default function GenerateKeyModal({ existingNames, onGenerated, onClose }: Readonly<GenerateKeyModalProps>) {
  const [type, setType] = useState<KeyType>('ed25519')
  const [name, setName] = useState(() => freeKeyName('ed25519', existingNames))
  const [nameEdited, setNameEdited] = useState(false)
  const [comment, setComment] = useState('')
  const [defaultComment, setDefaultComment] = useState('')
  const [passphrase, setPassphrase] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<SshKey | null>(null)

  useEffect(() => {
    window.api.sshKeys.defaultComment().then(setDefaultComment, () => setDefaultComment('user@hostname'))
  }, [])

  const chooseType = (next: KeyType) => {
    setType(next)
    // A suggested name follows the type; one the user typed stays.
    if (!nameEdited) setName(freeKeyName(next, existingNames))
  }

  const mismatch = passphrase !== confirm
  const canGenerate = name.trim() !== '' && !mismatch && !busy

  const generate = async () => {
    if (!canGenerate) return
    setBusy(true)
    setError('')
    try {
      const key = await window.api.sshKeys.generate({ name: name.trim(), type, passphrase, comment: comment.trim() })
      setPassphrase('')
      setConfirm('')
      setCreated(key)
      onGenerated()
    } catch (err) {
      setError(ipcErrorMessage(err, 'Could not generate the key'))
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    return (
      <Modal title="Key created" onClose={onClose} width={480} footer={<ModalButton variant="primary" onClick={onClose} initialFocus>Done</ModalButton>}>
        <CreatedKeySummary sshKey={created} />
        <UseKeyForConnection sshKey={created} />
      </Modal>
    )
  }

  return (
    <Modal
      title="Generate SSH key"
      onClose={onClose}
      width={480}
      footer={
        <>
          <ModalButton onClick={onClose}>Cancel</ModalButton>
          <ModalButton variant="primary" type="submit" form={FORM_ID} disabled={!canGenerate}>
            {busy ? 'Generating…' : 'Generate'}
          </ModalButton>
        </>
      }
    >
      <form
        id={FORM_ID}
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          generate()
        }}
      >
        <fieldset>
          <legend className="text-[11px] mb-1" style={{ color: 'var(--nox-text-2)' }}>Type</legend>
          <div className="flex gap-3">
            {TYPE_OPTIONS.map((o) => (
              <label key={o.value} className="flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--nox-text)' }}>
                <input type="radio" name="ssh-key-type" checked={type === o.value} onChange={() => chooseType(o.value)} />
                <span>{o.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <ModalField label="File name in ~/.ssh">
          <input
            data-autofocus
            value={name}
            onChange={(e) => { setName(e.target.value); setNameEdited(true) }}
            spellCheck={false}
            maxLength={64}
            className={`${INPUT_CLASS} font-['JetBrains_Mono']`}
            style={MODAL_INPUT_STYLE}
          />
        </ModalField>
        <ModalField label="Comment">
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={defaultComment}
            spellCheck={false}
            maxLength={256}
            className={INPUT_CLASS}
            style={MODAL_INPUT_STYLE}
          />
        </ModalField>
        <ModalField label="Passphrase (optional)">
          <input type="password" value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="new-password" className={INPUT_CLASS} style={MODAL_INPUT_STYLE} />
        </ModalField>
        {passphrase !== '' && (
          <ModalField label="Confirm passphrase">
            <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" className={INPUT_CLASS} style={MODAL_INPUT_STYLE} />
          </ModalField>
        )}
        {passphrase !== '' && mismatch && confirm !== '' && (
          <p className="text-[11.5px]" style={{ color: 'var(--nox-text-2)' }}>The passphrases don&apos;t match.</p>
        )}
        {passphrase !== '' && (
          <p className="text-[11.5px]" style={{ color: 'var(--nox-text-2)' }}>
            noxed connects with a passphrase-protected key through your SSH agent: run ssh-add on it after creating.
          </p>
        )}
        {error && <p className="text-[11.5px]" style={{ color: 'var(--nox-danger-text)' }} role="alert">{error}</p>}
      </form>
    </Modal>
  )
}

function CreatedKeySummary({ sshKey }: Readonly<{ sshKey: SshKey }>) {
  return (
    <div className="space-y-1">
      <p style={{ color: 'var(--nox-text)' }}>
        Saved <span className="font-['JetBrains_Mono']">{sshKey.privateKeyPath}</span> and its .pub file.
      </p>
      <p className="text-[11.5px]">{describeKeyType(sshKey)}{sshKey.comment && ` · ${sshKey.comment}`}</p>
      <p className="font-['JetBrains_Mono'] text-[11px] break-all">{sshKey.fingerprint}</p>
    </div>
  )
}
