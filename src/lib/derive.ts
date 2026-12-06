import type { Appt, Room, StockRow } from './types'

export type RoomState = 'available' | 'reserved' | 'occupied' | 'cleaning' | 'maintenance' | 'out_of_service'

/** A room's live status: manual state (cleaning / maintenance) combined with today's bookings. */
export function roomState(room: Room, appts: Appt[], now: number, reservedWindowMin: number) {
  const mine = appts.filter((a) => a.room_id === room.id)
  const current = mine.filter((a) => a.status === 'in_progress')
  const upcoming = mine
    .filter((a) => (a.status === 'confirmed' || a.status === 'checked_in') && new Date(a.busy_until).getTime() > now)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const next = upcoming[0] ?? null
  let state: RoomState = 'available'
  if (room.status === 'maintenance' || room.status === 'out_of_service') state = room.status
  else if (current.length) state = 'occupied'
  else if (room.status === 'cleaning') state = 'cleaning'
  else if (next && (next.status === 'checked_in' || new Date(next.starts_at).getTime() - now <= reservedWindowMin * 60_000)) state = 'reserved'
  return { state, current, next }
}

export type StockLevel = 'out' | 'low' | 'ok'
export const stockLevel = (s: StockRow): StockLevel => (s.quantity <= 0 ? 'out' : s.quantity <= s.min_level ? 'low' : 'ok')

/** days until expiry (negative = already expired), or null when the item has no expiry date */
export function daysToExpiry(s: StockRow, today: string): number | null {
  if (!s.expiry_date) return null
  return Math.round((new Date(s.expiry_date + 'T00:00:00Z').getTime() - new Date(today + 'T00:00:00Z').getTime()) / 86_400_000)
}
