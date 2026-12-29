import { useEffect, useState } from 'react'

/** The window's device pixel ratio, followed as it moves between displays or is zoomed. */
export function useDevicePixelRatio(): number {
  const [ratio, setRatio] = useState(window.devicePixelRatio)

  useEffect(() => {
    // The query only matches the current ratio, so it reports one change and
    // is then replaced by one for the new ratio.
    const query = window.matchMedia?.(`(resolution: ${ratio}dppx)`)
    if (!query) return
    const update = () => setRatio(window.devicePixelRatio)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [ratio])

  return ratio
}
