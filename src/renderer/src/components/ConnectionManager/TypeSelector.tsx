import { Terminal, FolderOpen, Database, Boxes, Layers, Monitor } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { rdpSupported } from '../../lib/platform'
import type { ConnectionType } from './connectionForm'

const TYPE_OPTIONS: { type: ConnectionType; label: string; icon: LucideIcon; desc: string; color: string }[] = [
  { type: 'ssh', label: 'SSH Server', icon: Terminal, desc: 'Secure shell access to remote servers', color: '#3B5CCC' },
  { type: 'sftp', label: 'SFTP Server', icon: FolderOpen, desc: 'File transfer over SSH connection', color: '#EC4899' },
  { type: 'database', label: 'Database', icon: Database, desc: 'Direct TCP connection to SQL databases', color: '#10B981' },
  { type: 'kubernetes', label: 'Kubernetes', icon: Boxes, desc: 'Cluster management with Helm & metrics', color: '#8B5CF6' },
  { type: 'redis', label: 'Redis', icon: Layers, desc: 'Key-value store browser and CLI', color: '#DC382D' },
  { type: 'rdp', label: 'Remote Desktop', icon: Monitor, desc: 'Graphical Windows desktop over RDP', color: '#06B6D4' },
]

export default function TypeSelector({ selected, onSelect }: Readonly<{
  selected: ConnectionType
  onSelect: (t: ConnectionType) => void
}>) {
  const options = TYPE_OPTIONS.filter(o => o.type !== 'rdp' || rdpSupported())
  return (
    <div className="px-6 py-4">
      <div className="grid grid-cols-2 gap-3">
        {options.map(opt => (
          <button
            key={opt.type}
            onClick={() => onSelect(opt.type)}
            className="flex items-start gap-3 p-4 rounded-lg text-left transition-all"
            style={selected === opt.type
              ? { borderColor: '#3B5CCC', background: 'var(--nox-active)', border: '1px solid #3B5CCC', boxShadow: '0 2px 8px rgba(59,92,204,0.1)' }
              : { border: '1px solid var(--nox-border)', background: 'var(--nox-bg)' }}
            onMouseEnter={e => { if (selected !== opt.type) e.currentTarget.style.background = 'var(--nox-hover)' }}
            onMouseLeave={e => { if (selected !== opt.type) e.currentTarget.style.background = 'var(--nox-bg)' }}
          >
            <div
              className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ background: opt.color + '18' }}
            >
              <opt.icon className="w-5 h-5" style={{ color: opt.color }} />
            </div>
            <div>
              <span className="font-['Plus_Jakarta_Sans'] font-semibold text-[13.5px] block" style={{ color: 'var(--nox-text)' }}>
                {opt.label}
              </span>
              <span className="font-['Inter'] text-[11.5px] mt-0.5 block leading-relaxed" style={{ color: 'var(--nox-text-2)' }}>
                {opt.desc}
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}
