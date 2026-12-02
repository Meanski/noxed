import { Trash2 } from 'lucide-react'
import { kindTitle } from '../../lib/k8s'
import type { ResourceKind } from '../../lib/k8s'

export default function DeleteModal({ kind, name, onConfirm, onClose }: Readonly<{ kind: ResourceKind; name: string; onConfirm: () => void; onClose: () => void }>) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.6)' }}>
      <div className="rounded-xl p-6 w-[360px] shadow-2xl" style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)' }}>
        <div className="flex items-center gap-3 mb-3">
          <div className="w-9 h-9 rounded-xl bg-[#EF444418] flex items-center justify-center flex-shrink-0">
            <Trash2 className="w-4.5 h-4.5 text-[#EF4444]" />
          </div>
          <h3 className="font-['Plus_Jakarta_Sans'] font-semibold text-[15px]" style={{ color: 'var(--nox-text)' }}>Delete {kindTitle(kind).slice(0, -1)}</h3>
        </div>
        <p className="font-['Inter'] text-[13px] mb-4" style={{ color: 'var(--nox-text-2)' }}>
          Are you sure you want to delete <strong style={{ color: 'var(--nox-text)' }}>{name}</strong>? This cannot be undone.
        </p>
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 py-2 rounded-md font-['Inter'] text-[13px]"
            style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-shell)' }}>
            Cancel
          </button>
          <button onClick={onConfirm} className="flex-1 py-2 rounded-md font-['Inter'] text-[13px] font-medium text-white"
            style={{ background: '#EF4444' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.opacity = '0.85' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.opacity = '1' }}>
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}
