import type { ApptStatus, TherapistStatus } from './types'

// Colours fixed by the spec: green, red, orange, blue, purple, gray, dark red
export const THERAPIST_STATUS: Record<TherapistStatus, { label: string; var: string }> = {
  available:  { label: 'Available',  var: '--st-available' },
  in_session: { label: 'In Session', var: '--st-in_session' },
  reserved:   { label: 'Reserved',   var: '--st-reserved' },
  on_break:   { label: 'On Break',   var: '--st-on_break' },
  on_leave:   { label: 'On Leave',   var: '--st-on_leave' },
  off_duty:   { label: 'Off Duty',   var: '--st-off_duty' },
  absent:     { label: 'Absent',     var: '--st-absent' },
}
export const STATUS_ORDER: TherapistStatus[] = ['available', 'in_session', 'reserved', 'on_break', 'on_leave', 'off_duty', 'absent']

export const APPT_STATUS: Record<ApptStatus, { label: string; var: string }> = {
  confirmed:   { label: 'Confirmed',   var: '--info' },
  checked_in:  { label: 'Checked in',  var: '--st-reserved' },
  in_progress: { label: 'In session',  var: '--st-in_session' },
  completed:   { label: 'Completed',   var: '--ok' },
  cancelled:   { label: 'Cancelled',   var: '--st-off_duty' },
  no_show:     { label: 'No-show',     var: '--st-absent' },
}

export const ROOM_STATUS: Record<string, { label: string; var: string }> = {
  available:      { label: 'Available',      var: '--st-available' },
  reserved:       { label: 'Reserved',       var: '--st-reserved' },
  occupied:       { label: 'Occupied',       var: '--st-in_session' },
  cleaning:       { label: 'Cleaning',       var: '--st-on_break' },
  maintenance:    { label: 'Maintenance',    var: '--st-on_leave' },
  out_of_service: { label: 'Out of Service', var: '--st-off_duty' },
}

export const SPECIALIZATIONS: { key: string; label: string }[] = [
  { key: 'swedish', label: 'Swedish' }, { key: 'deep_tissue', label: 'Deep tissue' }, { key: 'thai', label: 'Thai' },
  { key: 'hot_stone', label: 'Hot stone' }, { key: 'aromatherapy', label: 'Aromatherapy' },
  { key: 'reflexology', label: 'Reflexology' }, { key: 'sports', label: 'Sports' }, { key: 'prenatal', label: 'Prenatal' },
]
export const specLabel = (k: string) => SPECIALIZATIONS.find((s) => s.key === k)?.label ?? k.replace(/_/g, ' ')

export const ROOM_TYPES = [
  { key: 'single', label: 'Single' }, { key: 'couple', label: 'Couples' }, { key: 'thai', label: 'Thai / mat' },
  { key: 'foot', label: 'Foot' }, { key: 'vip', label: 'VIP' },
]
export const roomTypeLabel = (k: string) => ROOM_TYPES.find((r) => r.key === k)?.label ?? k

export const SOURCES = [
  { key: 'walk_in', label: 'Walk-in' }, { key: 'phone', label: 'Telephone' },
  { key: 'reception', label: 'Reception' }, { key: 'online', label: 'Online' },
]
export const sourceLabel = (k: string) => SOURCES.find((s) => s.key === k)?.label ?? k

export const INVENTORY_CATEGORIES = [
  'Massage oils', 'Essential oils', 'Lotions and creams', 'Towels and linens', 'Disposable underwear', 'Gloves',
  'Sanitizers', 'Cleaning supplies', 'Candles and aromatherapy', 'Massage tools', 'Massage beds', 'Retail products',
]
export const UNITS = ['bottle', 'ml', 'l', 'piece', 'box', 'pack', 'kg', 'g', 'set', 'pair']

export const LEAVE_COLOR: Record<string, string> = { pending: '--brand', approved: '--ok', rejected: '--danger', cancelled: '--muted' }

export const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner', manager: 'Manager', receptionist: 'Receptionist', therapist: 'Massage Therapist', customer: 'Customer',
}

// Credit line shown at the bottom of every screen (rendered by <Credit /> with JPSums in bold)
export const CREDIT_TEXT = 'Copyright © 2026 Jim Porce Sumicad. All rights reserved. Developed by '
export const CREDIT_BY = 'JPSums'
