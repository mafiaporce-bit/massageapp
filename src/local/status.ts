// Progress of the on-device database (tiny module, safe to import anywhere).
import { useEffect, useState } from 'react'

export type LocalPhase = 'starting' | 'building' | 'ready' | 'error'
export interface LocalStatus { phase: LocalPhase; message: string }

let current: LocalStatus = { phase: 'starting', message: 'Opening the database on this device…' }
const listeners = new Set<(s: LocalStatus) => void>()

export function setLocalStatus(s: LocalStatus) {
  current = s
  listeners.forEach((fn) => fn(s))
}
export const getLocalStatus = () => current

export function useLocalStatus(): LocalStatus {
  const [s, setS] = useState(current)
  useEffect(() => {
    listeners.add(setS)
    setS(current)
    return () => { listeners.delete(setS) }
  }, [])
  return s
}

// ---------- change events (stand-in for Supabase live updates) ----------
// Fired after anything is written, in this tab and in other open tabs.
export const localChanges = new EventTarget()
const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('spa-local-changes') : null
channel?.addEventListener('message', () => localChanges.dispatchEvent(new Event('change')))
export function announceChange() {
  localChanges.dispatchEvent(new Event('change'))
  channel?.postMessage('change')
}
