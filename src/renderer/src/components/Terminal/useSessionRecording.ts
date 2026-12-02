import { useEffect, useRef, useState } from 'react'
import { useAppStore } from '../../store'
import { ipcErrorMessage } from '../../lib/format'

export interface SessionRecording {
  recording: boolean
  /** The log file, once it's open. */
  path: string | null
  toggle: () => void
}

/**
 * Whether main is recording this shell's output to a log file, kept current
 * from main's change events, plus a toggle for the session header. Disk or
 * folder problems arrive as one change event with an error, shown once.
 */
export function useSessionRecording(streamId: string | null): SessionRecording {
  const [recording, setRecording] = useState(false)
  const [path, setPath] = useState<string | null>(null)
  const streamIdRef = useRef(streamId)
  streamIdRef.current = streamId

  useEffect(() => {
    setRecording(false)
    setPath(null)
    if (!streamId) return
    let current = true
    window.api.sessionLog.status(streamId).then((status) => {
      if (!current) return
      setRecording(status.recording)
      setPath(status.path)
    }, (err: unknown) => {
      // The shell may already be gone (closed before the status arrived); nothing to show.
      console.error('[sessionlog] status failed:', ipcErrorMessage(err, 'unknown error'))
    })
    const off = window.api.sessionLog.onChanged((id, status) => {
      if (id !== streamId) return
      setRecording(status.recording)
      setPath(status.path)
      if (status.error) useAppStore.getState().addNotification({ type: 'error', message: status.error })
    })
    return () => {
      current = false
      off()
    }
  }, [streamId])

  const toggle = () => {
    const id = streamIdRef.current
    if (!id) return
    const request = recording ? window.api.sessionLog.stop(id) : window.api.sessionLog.start(id)
    request.then((status) => {
      if (streamIdRef.current !== id) return
      setRecording(status.recording)
      // The file's path comes with the change event once it's open, which can
      // arrive before this reply.
      if (!status.recording) setPath(null)
    }, (err: unknown) => {
      useAppStore.getState().addNotification({ type: 'error', message: ipcErrorMessage(err, 'Could not change session recording') })
    })
  }

  return { recording, path, toggle }
}
