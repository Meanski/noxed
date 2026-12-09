// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useAutoLockActivity, ACTIVITY_REPORT_INTERVAL_MS } from '../useAutoLockActivity'
import { installWindowApi, seedStore, WindowApiMock } from '../../__tests__/harness'
import { useAppStore } from '../../store'

let api: WindowApiMock

beforeEach(() => {
  vi.useFakeTimers()
  api = installWindowApi()
  seedStore({ notifications: [] })
})
afterEach(() => vi.useRealTimers())

describe('useAutoLockActivity', () => {
  it('reports input at once, then at most once per interval', () => {
    renderHook(() => useAutoLockActivity(false))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    expect(api.auth.activity).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(ACTIVITY_REPORT_INTERVAL_MS)
    window.dispatchEvent(new Event('pointerdown'))
    expect(api.auth.activity).toHaveBeenCalledTimes(2)
  })

  it('reports input made inside the interval when the interval ends', () => {
    renderHook(() => useAutoLockActivity(false))
    window.dispatchEvent(new Event('pointerdown'))
    vi.advanceTimersByTime(5_000)
    window.dispatchEvent(new Event('wheel'))
    window.dispatchEvent(new Event('wheel'))
    expect(api.auth.activity).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(ACTIVITY_REPORT_INTERVAL_MS - 5_000)
    expect(api.auth.activity).toHaveBeenCalledTimes(2)

    vi.advanceTimersByTime(ACTIVITY_REPORT_INTERVAL_MS * 4)
    expect(api.auth.activity).toHaveBeenCalledTimes(2)
  })

  it('drops a pending report when the app locks', () => {
    const { rerender } = renderHook(({ locked }) => useAutoLockActivity(locked), { initialProps: { locked: false } })
    window.dispatchEvent(new Event('pointerdown'))
    window.dispatchEvent(new Event('pointerdown'))
    rerender({ locked: true })
    vi.advanceTimersByTime(ACTIVITY_REPORT_INTERVAL_MS)
    expect(api.auth.activity).toHaveBeenCalledTimes(1)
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

  it('warns once when reports keep failing', async () => {
    api.auth.activity.mockRejectedValue(new Error('ipc down'))
    renderHook(() => useAutoLockActivity(false))
    window.dispatchEvent(new Event('pointerdown'))
    await vi.advanceTimersByTimeAsync(ACTIVITY_REPORT_INTERVAL_MS)
    window.dispatchEvent(new Event('pointerdown'))
    await vi.advanceTimersByTimeAsync(0)

    expect(api.auth.activity).toHaveBeenCalledTimes(2)
    const { notifications } = useAppStore.getState()
    expect(notifications).toHaveLength(1)
    expect(notifications[0].message).toBe('noxed may lock while in use: ipc down')
  })
})
