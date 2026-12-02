import { FormField, FormSelect } from './FormControls'

interface SshHostCandidate {
  id: string
  label?: string
  host: string
}

interface SshHostPickerProps {
  label: string
  value: string
  onChange: (sessionId: string) => void
  candidates: SshHostCandidate[]
  hint?: string
}

/** Connection types whose server can be reached through a saved SSH host (SQLite is a local file). */
export function reachableThroughSsh(type: string, dbType: string): boolean {
  return type === 'redis' || (type === 'database' && dbType !== 'sqlite')
}

// Picks a saved SSH connection to go through: a jump host for SSH, or the
// SSH server a database or Redis is reached from. Hidden when none is saved.
export default function SshHostPicker({ label, value, onChange, candidates, hint }: Readonly<SshHostPickerProps>) {
  if (candidates.length === 0) return null
  return (
    <FormField label={label}>
      <FormSelect value={value} onChange={e => onChange(e.target.value)}>
        <option value="">None — connect directly</option>
        {candidates.map(s => (
          <option key={s.id} value={s.id}>{s.label || s.host}</option>
        ))}
      </FormSelect>
      {hint && value && (
        <p className="font-['Inter'] text-[11px] mt-1.5" style={{ color: 'var(--nox-text-2)' }}>{hint}</p>
      )}
    </FormField>
  )
}
