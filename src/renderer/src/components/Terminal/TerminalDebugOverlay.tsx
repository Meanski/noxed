export interface TerminalDebugState {
  bufferType: string
  baseY: number
  viewportY: number
  length: number
  rows: number
  cols: number
  lastWheelDelta: number | null
  wheelEvents: number
}

interface TerminalDebugOverlayProps {
  state: TerminalDebugState
}

export default function TerminalDebugOverlay({ state }: Readonly<TerminalDebugOverlayProps>) {
  return (
    <div
      className="absolute right-3 bottom-3 z-50 rounded-md px-3 py-2 font-mono text-[10px] leading-relaxed shadow-xl"
      style={{ background: 'rgba(0,0,0,0.86)', color: '#e5e7eb', border: '1px solid rgba(255,255,255,0.14)' }}
    >
      <div>buffer {state.bufferType}</div>
      <div>baseY {state.baseY} viewportY {state.viewportY} length {state.length}</div>
      <div>size {state.cols}x{state.rows}</div>
      <div>wheel {state.wheelEvents} delta {state.lastWheelDelta ?? 'none'}</div>
    </div>
  )
}
