import type { Terminal } from '@xterm/xterm'

const MIN_TERMINAL_WIDTH = 20
const MIN_TERMINAL_HEIGHT = 20
export const MIN_TERMINAL_COLS = 2
export const MIN_TERMINAL_ROWS = 1
export const MAX_TERMINAL_ROWS = 300
const PIXELS_PER_WHEEL_LINE = 18

export function hasMeasurableSize(element: HTMLElement): boolean {
  const rect = element.getBoundingClientRect()
  return rect.width >= MIN_TERMINAL_WIDTH && rect.height >= MIN_TERMINAL_HEIGHT
}

interface TerminalCoreShape {
  _core?: {
    _renderService?: {
      dimensions?: {
        css?: {
          cell?: {
            width?: unknown
            height?: unknown
          }
        }
      }
    }
    viewport?: {
      scrollBarWidth?: unknown
    }
  }
}

export function getTerminalCellSize(term: Terminal): { width: number; height: number } | null {
  const core = (term as unknown as TerminalCoreShape)._core
  const cell = core?._renderService?.dimensions?.css?.cell
  const width = typeof cell?.width === 'number' && Number.isFinite(cell.width) ? cell.width : 0
  const height = typeof cell?.height === 'number' && Number.isFinite(cell.height) ? cell.height : 0
  if (width <= 0 || height <= 0) return null
  return { width, height }
}

export function getTerminalScrollbarWidth(term: Terminal): number {
  const value = (term as unknown as TerminalCoreShape)._core?.viewport?.scrollBarWidth
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function getWheelLineDelta(event: WheelEvent, term: Terminal): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * term.rows
  return event.deltaY / PIXELS_PER_WHEEL_LINE
}
