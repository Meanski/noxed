import type { RecordOutputChoice } from './recordOutputChoice'

interface SessionLogOptionProps {
  value: RecordOutputChoice
  onChange: (value: RecordOutputChoice) => void
}

const CHOICES: Array<{ value: RecordOutputChoice; label: string }> = [
  { value: 'default', label: 'Use default from Settings' },
  { value: 'on', label: 'Always record' },
  { value: 'off', label: 'Never record' },
]

// Whether this connection's terminal output is saved to a log file.
export default function SessionLogOption({ value, onChange }: Readonly<SessionLogOptionProps>) {
  return (
    <label className="flex items-center justify-between gap-3 p-3 rounded-md" style={{ background: 'var(--nox-bg)', border: '1px solid var(--nox-border)' }}>
      <div>
        <span className="font-['Inter'] text-[12px] font-medium" style={{ color: 'var(--nox-text)' }}>Record Session Output</span>
        <p className="font-['Inter'] text-[10.5px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
          Save what the server sends to a log file. Your keystrokes are never recorded, so passwords typed at sudo prompts stay out of the log
        </p>
      </div>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as RecordOutputChoice)}
        className="flex-shrink-0 rounded-md px-2 py-1 font-['Inter'] text-[11.5px] focus:outline-none"
        style={{ background: 'var(--nox-shell)', border: '1px solid var(--nox-border)', color: 'var(--nox-text)' }}
      >
        {CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
      </select>
    </label>
  )
}
