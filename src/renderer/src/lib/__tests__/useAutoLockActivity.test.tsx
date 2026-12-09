// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useAutoLockActivity, ACTIVITY_REPORT_INTERVAL_MS } from '../useAutoLockActivity'
import { installWindowApi, WindowApiMock } from '../../__tests__/harness'

let api: WindowApiMock

beforeEach(() => {
  vi.useFakeTimers()
  api = installWindowApi()
})
afterEach(() => vi.useRealTimers())

describe('useAutoLockActivity', () => {
  it('reports input to the main process, at most once per interval', () => {
    renderHook(() => useAutoLockActivity(false))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    window.dispatchEvent(new Event('pointerdown'))
    window.dispatchEvent(new Event('wheel'))
    expect(api.auth.activity).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(ACTIVITY_REPORT_INTERVAL_MS)
    window.dispatchEvent(new Event('pointerdown'))
    expect(api.auth.activity).toHaveBeenCalledTimes(2)
  })

  it('sees keys the focused element stops from bubbling', () => {
    renderHook(() => useAutoLockActivity(false))
    const input = document.body.appendChild(document.createElement('input'))
    input.addEventListener('keydown', (e) => e.stopPropagation())
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    expect(api.auth.activity).toHaveBeenCalledTimes(1)
    input.remove()
  })

  it('reports nothing while locked or after unmount', () => {
    const { rerender, unmount } = renderHook(({ locked }) => useAutoLockActivity(locked), { initialProps: { locked: true } })
    window.dispatchEvent(new Event('pointerdown'))
    expect(api.auth.activity).not.toHaveBeenCalled()

    rerender({ locked: false })
    unmount()
    window.dispatchEvent(new Event('pointerdown'))
    expect(api.auth.activity).not.toHaveBeenCalled()
  })

  it('logs a failed report without throwing', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    api.auth.activity.mockRejectedValueOnce(new Error('ipc down'))
    renderHook(() => useAutoLockActivity(false))
    window.dispatchEvent(new Event('pointerdown'))
    await vi.waitFor(() => expect(errorSpy).toHaveBeenCalled())
    errorSpy.mockRestore()
  })
})
