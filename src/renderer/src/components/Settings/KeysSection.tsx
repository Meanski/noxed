import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import Card from './Card'
import GenerateKeyModal from '../SshKeys/GenerateKeyModal'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'
import { describeKeyType, type SshKey } from '../../lib/sshKeys'

// Key pairs in ~/.ssh, with a way to make a new one. Private keys never leave
// the main process; only their public facts are shown.
export default function KeysSection() {
  const [keys, setKeys] = useState<SshKey[] | null>(null)
  const [generating, setGenerating] = useState(false)
  const addNotification = useAppStore((s) => s.addNotification)
  const isLocked = useAppStore((s) => s.isLocked)

  const load = () => {
    window.api.sshKeys.list().then(setKeys, (err: unknown) => {
      setKeys([])
      addNotification({ type: 'error', message: ipcErrorMessage(err, 'Could not read your SSH keys') })
    })
  }
  useEffect(load, [])

  // The dialog can hold a typed passphrase, so locking closes it.
  useEffect(() => {
    if (isLocked) setGenerating(false)
  }, [isLocked])

  return (
    <Card label="SSH Keys">
      <div className="flex items-start justify-between gap-4">
        <p className="font-['Inter'] text-[11.5px]" style={{ color: 'var(--nox-text-2)' }}>
          Key pairs in ~/.ssh. Generate a new one, then copy it to a server from the server&apos;s right-click menu.
        </p>
        <button
          type="button"
          onClick={() => setGenerating(true)}
          className="flex-shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-md font-['Inter'] text-[12px] font-medium hover:bg-[var(--nox-hover)]"
          style={{ color: 'var(--nox-text)', border: '1px solid var(--nox-border)' }}
        >
          <Plus className="w-3.5 h-3.5" />
          Generate key
        </button>
      </div>
      {keys === null && <p className="text-[12px]" style={{ color: 'var(--nox-text-3)' }}>Loading…</p>}
      {keys?.length === 0 && (
        <p className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-3)' }}>No SSH keys in ~/.ssh yet.</p>
      )}
      {keys && keys.length > 0 && (
        <ul className="space-y-1.5">
          {keys.map((k) => <KeyRow key={k.name} sshKey={k} />)}
        </ul>
      )}
      {generating && (
        <GenerateKeyModal
          existingNames={keys?.map((k) => k.name) ?? []}
          onGenerated={load}
          onClose={() => setGenerating(false)}
        />
      )}
    </Card>
  )
}

function KeyRow({ sshKey }: Readonly<{ sshKey: SshKey }>) {
  return (
    <li className="px-3 py-2 rounded" style={{ background: 'var(--nox-sidebar)' }}>
      <div className="font-['Inter'] text-[12.5px] font-medium truncate" style={{ color: 'var(--nox-text)' }}>
        {sshKey.name}
        <span className="ml-2 font-normal text-[11px]" style={{ color: 'var(--nox-text-3)' }}>
          {describeKeyType(sshKey)}
          {sshKey.comment && ` · ${sshKey.comment}`}
        </span>
      </div>
      <div className="font-['JetBrains_Mono'] text-[10.5px] truncate" style={{ color: 'var(--nox-text-2)' }}>
        {sshKey.fingerprint ?? 'Fingerprint unavailable'}
      </div>
    </li>
  )
}
