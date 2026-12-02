import { useState, useEffect } from 'react'
import { useAppStore } from '../store'
import { ipcErrorMessage } from './format'

export function useSettings() {
  const [settings, setSettings] = useState<Record<string, any>>({})
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    window.api.settings.get().then(s => { setSettings(s); setLoaded(true) })
  }, [])
  const update = async (key: string, value: unknown) => {
    // Apply locally first so quick repeat clicks (font size +/-) build on the
    // new value instead of the one from before the IPC round-trip.
    setSettings(prev => ({ ...prev, [key]: value }))
    try {
      const updated = await window.api.settings.set(key, value)
      setSettings(updated)
      window.dispatchEvent(new CustomEvent('noxed:settings-changed'))
    } catch (err) {
      useAppStore.getState().addNotification({ type: 'error', message: ipcErrorMessage(err, `Could not save ${key}`) })
      // Re-read what was actually persisted; it also keeps any newer update
      // that did save, rather than reverting to a stale snapshot.
      window.api.settings.get().then(setSettings).catch(() => {
        // The save failure is already reported; a failed re-read changes nothing.
      })
    }
  }
  return { settings, loaded, update }
}
