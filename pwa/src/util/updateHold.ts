import { useEffect, useLayoutEffect, useState } from 'preact/hooks'

/**
 * Installing a new version reloads the page. Anything that would be lost or disturbed by that (a running game,
 * a half-filled form, an open dialog) holds updates back; they are installed as soon as nobody holds any more.
 */
let holds = 0
const listeners = new Set<() => void>()

const changed = () => [...listeners].forEach((fn) => fn())

export const updatesHeld = (): boolean => holds > 0

/** Holds updates until the returned function is called. */
export function holdUpdates(): () => void {
  let active = true
  holds++
  changed()
  return () => {
    if (!active) return
    active = false
    holds--
    changed()
  }
}

/** Calls `fn` whenever a hold starts or ends; returns the unsubscribe function. */
export function onHoldChange(fn: () => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** Holds updates while `active` is true and the component is mounted. */
export function useHoldUpdates(active: boolean): void {
  // Layout effect: replacing one holder by another in the same render leaves no gap for a reload.
  useLayoutEffect(() => (active ? holdUpdates() : undefined), [active])
}

export function useUpdatesHeld(): boolean {
  const [held, setHeld] = useState(updatesHeld)
  useEffect(() => {
    const sync = () => setHeld(updatesHeld())
    sync()
    return onHoldChange(sync)
  }, [])
  return held
}
