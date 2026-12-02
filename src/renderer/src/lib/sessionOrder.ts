import type { Session } from '../store'

// Sorts a session list by a saved id order; unknown ids keep their position at the end.
export function applySavedOrder(list: Session[], order?: string[]): Session[] {
  if (!order?.length) return list
  return [...list].sort((a, b) => {
    const ai = order.indexOf(a.id)
    const bi = order.indexOf(b.id)
    if (ai === -1 && bi === -1) return 0
    if (ai === -1) return 1
    if (bi === -1) return -1
    return ai - bi
  })
}
