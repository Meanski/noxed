

export default function SectionGroup({ label, icon, children }: Readonly<{ label: string; icon?: React.ReactNode; children: React.ReactNode }>) {
  return (
    <div className="mt-3 mb-1">
      <div className="flex items-center justify-between px-2 py-1.5">
        <span className="font-['Plus_Jakarta_Sans'] text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'var(--nox-text-3)' }}>
          {label}
        </span>
        {icon && <span style={{ color: 'var(--nox-text-3)' }}>{icon}</span>}
      </div>
      {children}
    </div>
  )
}
