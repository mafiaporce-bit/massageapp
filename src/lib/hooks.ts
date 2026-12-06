import { useCallback, useEffect, useRef, useState } from 'react'
import { LOCAL_MODE, supabase } from './supabase'
import { localChanges } from '../local/status'

/** Load data, with loading / error state and a reload function. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | undefined>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const seq = useRef(0)
  const fnRef = useRef(fn)
  fnRef.current = fn

  const reload = useCallback(async (silent = false) => {
    const mine = ++seq.current
    if (!silent) setLoading(true)
    try {
      const d = await fnRef.current()
      if (mine === seq.current) { setData(d); setError(null) }
    } catch (e) {
      if (mine === seq.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (mine === seq.current) setLoading(false)
    }
  }, [])

  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void reload() }, deps)
  return { data, loading, error, reload, setData }
}

let channelSeq = 0
/** Call onChange (debounced) whenever one of these tables changes for a row the user may see. */
export function useRealtime(tables: string[], onChange: () => void, enabled = true) {
  const cb = useRef(onChange)
  cb.current = onChange
  const key = tables.join(',')
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const fire = () => { clearTimeout(timer); timer = setTimeout(() => cb.current(), 350) }
    // safety net: refresh when the tab becomes visible again
    const vis = () => { if (document.visibilityState === 'visible') fire() }
    document.addEventListener('visibilitychange', vis)
    if (LOCAL_MODE) {
      // on-device database: refresh after any change in this or another open tab
      localChanges.addEventListener('change', fire)
      return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', vis); localChanges.removeEventListener('change', fire) }
    }
    const ch = supabase.channel(`live-${key}-${++channelSeq}`)
    for (const t of key.split(',')) ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, fire)
    ch.subscribe()
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', vis); void supabase.removeChannel(ch) }
  }, [key, enabled])
}

/** A clock that re-renders the component every `ms` (for countdowns). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

/** Re-run something on an interval (fallback when live updates are unavailable). */
export function useInterval(fn: () => void, ms: number) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    const t = setInterval(() => ref.current(), ms)
    return () => clearInterval(t)
  }, [ms])
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value)
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t) }, [value, ms])
  return v
}
