// Row controls shared by the settings tabs.

export const Divider = () => <div style={{ borderTop: '1px solid var(--nox-border)' }} />

export function ActionButton({ icon, label, onClick }: Readonly<{ icon: React.ReactNode; label: string; onClick: () => void }>) {
  return (
    <button
      onClick={onClick}
      className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-['Inter'] text-[12px] transition-colors"
      style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
      onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
      onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
    >
      <span style={{ color: 'var(--nox-text-2)' }}>{icon}</span>
      {label}
    </button>
  )
}

export function Select({ options, value, onChange }: Readonly<{ options: string[]; value: string; onChange: (v: string) => void }>) {
  return (
    <select
      value={value}
      onChange={e => onChange(e.target.value)}
      className="rounded-md px-3 py-1.5 font-['Inter'] text-[12.5px] focus:outline-none focus:ring-1 focus:ring-[#3B5CCC] w-44"
      style={{
        background: 'var(--nox-bg)',
        border: '1px solid var(--nox-border)',
        color: 'var(--nox-text)',
      }}
    >
      {options.map(o => <option key={o}>{o}</option>)}
    </select>
  )
}
