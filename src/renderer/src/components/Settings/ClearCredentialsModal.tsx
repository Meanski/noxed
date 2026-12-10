import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'

export default function ClearCredentialsModal({ onCancel, onConfirm }: Readonly<{ onCancel: () => void; onConfirm: () => Promise<void> }>) {
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState('')

  const handleConfirm = async () => {
    setClearing(true)
    setError('')
    try {
      await onConfirm()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear credentials')
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-[var(--nox-scrim)] flex items-center justify-center z-50">
      <div
        className="rounded-lg shadow-xl max-w-md w-full mx-4"
        style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)' }}
      >
        <div className="p-6">
          <div className="flex items-center gap-3 mb-4">
            <div className="w-10 h-10 rounded-full bg-[#FEE2E2] flex items-center justify-center flex-shrink-0">
              <AlertTriangle className="w-5 h-5 text-[#EF4444]" />
            </div>
            <div>
              <h2 className="font-['Plus_Jakarta_Sans'] font-bold text-[18px]" style={{ color: 'var(--nox-text)' }}>
                Clear All Credentials?
              </h2>
              <p className="font-['Inter'] text-[12px]" style={{ color: 'var(--nox-text-2)' }}>This action cannot be undone</p>
            </div>
          </div>
          <p className="font-['Inter'] text-[13px] mb-6" style={{ color: 'var(--nox-text-2)' }}>
            This will permanently delete all stored passwords, SSH keys, database credentials, and connection configurations. Your data cannot be recovered after this action.
          </p>
          {error && <p className="font-['Inter'] text-[12px] text-[#EF4444] mb-4">{error}</p>}
          <div className="flex items-center justify-end gap-3">
            <button
              onClick={onCancel}
              disabled={clearing}
              className="px-4 py-2 rounded-md font-['Inter'] text-[12.5px] transition-colors disabled:opacity-40"
              style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
              onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
              onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
            >
              Cancel
            </button>
            <button
              onClick={handleConfirm}
              disabled={clearing}
              className="px-4 py-2 rounded-md bg-[#EF4444] text-white font-['Inter'] text-[12.5px] font-medium hover:bg-[#DC2626] transition-colors disabled:opacity-60"
            >
              {clearing ? 'Clearing…' : 'Yes, Clear All'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
