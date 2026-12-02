// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useSessionRecording } from '../useSessionRecording'
import { installWindowApi, seedStore } from '../../../__tests__/harness'
import { useAppStore } from '../../../store'

type Status = { recording: boolean; path: string | null; error?: string }

function setup(initial: Status = { recording: false, path: null }) {
  let emit: (streamId: string, status: Status) => void = () => {}
  const api = installWindowApi({
    sessionLog: {
      status: vi.fn().mockResolvedValue(initial),
      onChanged: vi.fn((cb: typeof emit) => { emit = cb; return () => {} }),
    },
  })
  seedStore({ notifications: [] })
  const hook = renderHook(({ id }) => useSessionRecording(id), { initialProps: { id: 'stream-1' as string | null } })
  return { api, hook, emit: (id: string, status: Status) => act(() => emit(id, status)) }
}

describe('useSessionRecording', () => {
  it('reads the current state when the shell connects', async () => {
    const { hook } = setup({ recording: true, path: '/logs/a.log' })
    await waitFor(() => expect(hook.result.current.recording).toBe(true))
    expect(hook.result.current.path).toBe('/logs/a.log')
  })

  it('follows changes for its own shell only', async () => {
    const { hook, emit } = setup()
    emit('other-stream', { recording: true, path: '/logs/other.log' })
    expect(hook.result.current.recording).toBe(false)
    emit('stream-1', { recording: true, path: '/logs/mine.log' })
    expect(hook.result.current).toMatchObject({ recording: true, path: '/logs/mine.log' })
  })

  it('shows a disk error once, as a notification', () => {
    const { hook, emit } = setup()
    emit('stream-1', { recording: false, path: null, error: 'Session log stopped: ENOSPC' })
    expect(hook.result.current.recording).toBe(false)
    expect(useAppStore.getState().notifications.filter((n) => n.message === 'Session log stopped: ENOSPC')).toHaveLength(1)
  })

  it('toggles recording for the current shell', async () => {
    const { api, hook } = setup()
    await waitFor(() => expect(api.sessionLog.status).toHaveBeenCalled())
    act(() => hook.result.current.toggle())
    expect(api.sessionLog.start).toHaveBeenCalledWith('stream-1')
    await waitFor(() => expect(hook.result.current.recording).toBe(true))
    act(() => hook.result.current.toggle())
    expect(api.sessionLog.stop).toHaveBeenCalledWith('stream-1')
    await waitFor(() => expect(hook.result.current.recording).toBe(false))
  })

  it('reports a refused toggle', async () => {
    const { api, hook } = setup()
    api.sessionLog.start.mockRejectedValueOnce(new Error('Session log folder: Path must be inside your home directory'))
    act(() => hook.result.current.toggle())
    await waitFor(() =>
      expect(useAppStore.getState().notifications.some((n) => n.message.includes('inside your home directory'))).toBe(true),
    )
  })

  it('resets when the shell goes away', async () => {
    const { hook } = setup({ recording: true, path: '/logs/a.log' })
    await waitFor(() => expect(hook.result.current.recording).toBe(true))
    hook.rerender({ id: null })
    expect(hook.result.current).toMatchObject({ recording: false, path: null })
  })
})
