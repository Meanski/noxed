import { useState, useEffect, useRef } from 'react'
import { Minus, Plus } from 'lucide-react'
import { useSettings } from '../../lib/useSettings'
import Card from './Card'
import Row from './Row'
import Toggle from './Toggle'
import SessionLogSection from './SessionLogSection'
import { Divider, Select } from './SettingsControls'

export default function TerminalSettings() {
  const { settings, loaded, update } = useSettings()
  const [scrollbackDraft, setScrollbackDraft] = useState('')
  const scrollbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (loaded) setScrollbackDraft(String(settings.scrollbackSize ?? 100000))
  }, [loaded])

  if (!loaded) return null
  const fontSize = settings.terminalFontSize ?? 14
  const terminalFont = settings.terminalFont ?? 'JetBrains Mono'
  const terminalTheme = settings.terminalTheme ?? 'noxed Dark'
  const terminalCursorStyle = settings.terminalCursorStyle ?? 'Vertical Bar'
  const copyOnSelect = settings.copyOnSelect ?? false
  const confirmMultilinePaste = settings.confirmMultilinePaste ?? true
  const bellSound = settings.bellSound ?? true

  const handleScrollbackChange = (raw: string) => {
    setScrollbackDraft(raw)
    if (scrollbackTimer.current) clearTimeout(scrollbackTimer.current)
    scrollbackTimer.current = setTimeout(() => {
      const n = Number.parseInt(raw, 10)
      if (!Number.isNaN(n) && n >= 100 && n <= 100000) update('scrollbackSize', n)
    }, 600)
  }

  return (
    <div className="p-6 max-w-2xl">
      <div className="mb-6">
        <h1 className="font-['Plus_Jakarta_Sans'] font-bold text-[22px]" style={{ color: 'var(--nox-text)' }}>Terminal</h1>
        <p className="font-['Inter'] text-[12.5px] mt-0.5" style={{ color: 'var(--nox-text-2)' }}>
          Customize the terminal emulator appearance and behavior
        </p>
      </div>

      <div className="space-y-6">
        <Card label="Font">
          <Row label="Font Family" description="Monospace font for terminal text">
            <Select
              options={['JetBrains Mono', 'Fira Code', 'Source Code Pro', 'Monaco', 'Cascadia Code']}
              value={terminalFont}
              onChange={v => update('terminalFont', v)}
            />
          </Row>
          <Divider />
          <Row label="Font Size" description="Terminal text size in pixels">
            <div className="flex items-center gap-2">
              <button
                onClick={() => update('terminalFontSize', Math.max(8, fontSize - 1))}
                className="w-8 h-8 rounded-md flex items-center justify-center transition-colors"
                style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text-2)' }}
                onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="font-['Inter'] text-[13px] w-12 text-center" style={{ color: 'var(--nox-text)' }}>
                {fontSize}px
              </span>
              <button
                onClick={() => update('terminalFontSize', Math.min(32, fontSize + 1))}
                className="w-8 h-8 rounded-md flex items-center justify-center transition-colors"
                style={{ border: '1px solid var(--nox-border)', color: 'var(--nox-text-2)' }}
                onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = 'var(--nox-hover)' }}
                onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = 'transparent' }}
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </Row>
        </Card>

        <Card label="Color Scheme">
          <Row label="Theme" description="Terminal color palette">
            <Select
              options={['noxed Dark', 'noxed Light', 'Monokai', 'Dracula', 'Solarized Dark']}
              value={terminalTheme}
              onChange={v => update('terminalTheme', v)}
            />
          </Row>
          <Divider />
          <Row label="Cursor Style" description="Terminal cursor appearance">
            <Select
              options={['Block', 'Underline', 'Vertical Bar']}
              value={terminalCursorStyle}
              onChange={v => update('terminalCursorStyle', v)}
            />
          </Row>
        </Card>

        <Card label="Behavior">
          <Row label="Scrollback Buffer Size" description="Maximum lines of terminal history to keep">
            <div className="flex items-center gap-2">
              <input
                type="number"
                value={scrollbackDraft}
                onChange={e => handleScrollbackChange(e.target.value)}
                min={100}
                max={100000}
                className="rounded-md px-3 py-1.5 font-['Inter'] text-[12.5px] focus:outline-none focus:ring-1 focus:ring-[#3B5CCC] w-24"
                style={{
                  background: 'var(--nox-bg)',
                  border: '1px solid var(--nox-border)',
                  color: 'var(--nox-text)',
                }}
              />
              <span className="font-['Inter'] text-[11.5px]" style={{ color: 'var(--nox-text-2)' }}>lines</span>
            </div>
          </Row>
          <Divider />
          <Row label="Copy on Select" description="Automatically copy selected text to clipboard">
            <Toggle on={copyOnSelect} onChange={v => update('copyOnSelect', v)} />
          </Row>
          <Divider />
          <Row label="Confirm Multi-line Paste" description="Ask before pasting text with line breaks, which the shell would run straight away. Skipped when the shell uses bracketed paste">
            <Toggle on={confirmMultilinePaste} onChange={v => update('confirmMultilinePaste', v)} />
          </Row>
          <Divider />
          <Row label="Bell Sound" description="Play sound on terminal bell character">
            <Toggle on={bellSound} onChange={v => update('bellSound', v)} />
          </Row>
        </Card>

        <SessionLogSection settings={settings} update={update} />
      </div>
    </div>
  )
}
