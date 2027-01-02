import type { Terminal } from '@xterm/xterm'

type KeyPress = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>

export function isPasteKey(event: KeyPress, platform: string): boolean {
  return platform === 'win32' && event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === 'v'
}

/** Programs that track the mouse, such as htop, keep their own right click. */
export function isRightClickPaste(platform: string, mouseTrackingMode: Terminal['modes']['mouseTrackingMode']): boolean {
  return platform === 'win32' && mouseTrackingMode === 'none'
}

/**
 * Lets Ctrl+V paste on Windows, as in Windows Terminal. xterm otherwise sends
 * it to the shell as ^V and cancels the key, so no paste event ever fires.
 * Linux keeps ^V, where terminals paste with Ctrl+Shift+V.
 */
export function attachPasteKey(term: Terminal): void {
  term.attachCustomKeyEventHandler((event) => !isPasteKey(event, window.api.platform))
}
