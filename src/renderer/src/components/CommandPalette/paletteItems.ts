import type { Session } from '../../store'
import type { IconTerminal } from '../Icons'

export interface SessionItem {
  kind: 'session'
  session: Session
  id: string
}

export interface CommandItem {
  kind: 'command'
  id: string
  label: string
  description?: string
  shortcut?: string
  Icon: typeof IconTerminal
  action: () => void
}

export type PaletteItem = SessionItem | CommandItem
