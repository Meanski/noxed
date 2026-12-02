import { useEffect, useState } from 'react'
import type { ConnectionStatus } from '../../store'

/** Coarse time since the session connected ("42s", "5m", "2h"), refreshed every 10s. */
export function useConnectedElapsed(status: ConnectionStatus, connectedAt: number | undefined): string {
  const [elapsed, setElapsed] = useState('')

  useEffect(() => {
    if (status !== 'connected' || !connectedAt) return
    const tick = () => {
      const secs = Math.floor((Date.now() - connectedAt) / 1000)
      if (secs < 60) setElapsed(`${secs}s`)
      else if (secs < 3600) setElapsed(`${Math.floor(secs / 60)}m`)
      else setElapsed(`${Math.floor(secs / 3600)}h`)
    }
    tick()
    const id = setInterval(tick, 10000)
    return () => clearInterval(id)
  }, [status, connectedAt])

  return elapsed
}
