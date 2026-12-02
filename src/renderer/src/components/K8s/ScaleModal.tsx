import { useState } from 'react'
import { Minus, Plus } from 'lucide-react'

export default function ScaleModal({ name, current, onConfirm, onClose }: Readonly<{ name: string; current: number; onConfirm: (r: number) => void; onClose: () => void }>) {
  const [replicas, setReplicas] = useState(current)
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center" style={{ background: 'rgba(0,0,0,0.6)' }}>
      <div className="rounded-xl p-6 w-[340px] shadow-2xl" style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)' }}>
        <h3 className="font-['Plus_Jakarta_Sans'] font-semibold text-[15px] mb-1" style={{ color: 'var(--nox-text)' }}>Scale Deployment</h3>
        <p className="font-['Inter'] text-[12.5px] mb-4" style={{ color: 'var(--nox-text-2)' }}>{name}</p>
        <div className="flex items-center gap-3 mb-5">
          <button
            onClick={() => setReplicas(r => Math.max(0, r - 1))}
            className="w-8 h-8 rounded-md flex items-center justify-center transition-colors"
            style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
          >
            <Minus className="w-4 h-4" />
          </button>
          <input
            type="number"
            min={0}
            value={replicas}
            onChange={e => setReplicas(Math.max(0, Number.parseInt(e.target.value) || 0))}
            className="flex-1 text-center rounded-md px-3 py-2 font-['JetBrains_Mono'] text-[16px] font-semibold focus:outline-none focus:ring-2 focus:ring-[#8B5CF6]"
            style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
          />
          <button
            onClick={() => setReplicas(r => r + 1)}
            className="w-8 h-8 rounded-md flex items-center justify-center transition-colors"
            style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 py-2 rounded-md font-['Inter'] text-[13px] transition-colors"
            style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-shell)' }}>
            Cancel
          </button>
          <button onClick={() => onConfirm(replicas)} className="flex-1 py-2 rounded-md font-['Inter'] text-[13px] font-medium text-white transition-opacity"
            style={{ background: '#8B5CF6' }}
            onMouseEnter={e => { (e.currentTarget as HTMLElement).style.opacity = '0.85' }}
            onMouseLeave={e => { (e.currentTarget as HTMLElement).style.opacity = '1' }}>
            Scale to {replicas}
          </button>
        </div>
      </div>
    </div>
  )
}
