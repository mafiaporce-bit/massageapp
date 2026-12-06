export type Role = 'owner' | 'manager' | 'receptionist' | 'therapist' | 'customer'

export interface Profile {
  id: string; role: Role; full_name: string; email: string | null; phone: string | null
  branch_id: string | null; is_active: boolean; is_demo: boolean
}
export interface Branch {
  id: string; code: string; name: string; address: string | null; phone: string | null
  timezone: string; open_time: string; close_time: string; is_active: boolean; is_demo: boolean
}
export interface Therapist {
  id: string; profile_id: string; branch_id: string; employee_code: string; display_name: string
  specializations: string[]; bio: string | null; photo_url: string | null; hire_date: string | null
  is_active: boolean; is_demo: boolean
}
export interface Schedule {
  id: string; therapist_id: string; weekday: number; start_time: string; end_time: string
  break_start: string | null; break_end: string | null
}
export interface Customer {
  id: string; profile_id: string | null; full_name: string; phone: string | null; email: string | null
  home_branch_id: string | null; preferred_therapist_id: string | null; notes: string | null
  loyalty_points: number; is_demo: boolean; created_at: string
}
export interface Room {
  id: string; branch_id: string; name: string; room_type: string
  status: 'available' | 'cleaning' | 'maintenance' | 'out_of_service'
  equipment: string[]; is_active: boolean
}
export interface Service {
  id: string; name: string; description: string | null; category: string; duration_min: number; price: number
  required_specialization: string | null; allowed_room_types: string[]; therapists_required: number
  buffer_min: number; commission_type: 'percent' | 'fixed'; commission_value: number
  image_url: string | null; is_active: boolean; is_demo: boolean
}
export type ApptStatus = 'confirmed' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show'
export interface Appt {
  id: string; branch_id: string; branch_name: string; timezone: string
  customer_id: string; customer_name: string; customer_phone: string | null
  service_id: string; service_name: string; duration_min: number
  therapist_id: string; therapist_name: string; room_id: string; room_name: string
  starts_at: string; ends_at: string; busy_until: string
  status: ApptStatus; source: string; group_id: string | null; shares_room: boolean; recurrence_id: string | null
  price: number; notes: string | null; cancel_reason: string | null
  checked_in_at: string | null; started_at: string | null; completed_at: string | null
  actual_minutes: number | null; therapist_on_leave: boolean
}
export type TherapistStatus = 'available' | 'in_session' | 'reserved' | 'on_break' | 'on_leave' | 'off_duty' | 'absent'
export interface BoardRow {
  id: string; display_name: string; employee_code: string; photo_url: string | null; specializations: string[]
  branch_id: string; branch_name: string; status: TherapistStatus
  shift_start: string | null; shift_end: string | null
  check_in_at: string | null; check_out_at: string | null; late_minutes: number | null
  current: null | { id: string; customer_name: string; service_name: string; room_name: string; started_at: string; expected_end: string; scheduled_start: string; scheduled_end: string }
  next: null | { id: string; customer_name: string; service_name: string; room_name: string; starts_at: string; ends_at: string; status: string }
  next_available_at: string | null; completed_today: number; minutes_today: number; room_name: string | null
}
export interface Recommendation {
  therapist_id: string; display_name: string; photo_url: string | null; specializations: string[]
  available: boolean; reason: string | null; booked_minutes: number | null; sessions_today: number | null
  week_sessions: number | null; is_preferred: boolean; rank: number
}
export interface LeaveType { id: string; code: string; name: string; default_days: number | null; is_paid: boolean; requires_document: boolean; is_active: boolean }
export interface LeaveRequest {
  id: string; profile_id: string; employee_name: string; employee_role: string; branch_id: string; branch_name: string
  leave_type_id: string; leave_type: string; start_date: string; end_date: string; days: number; reason: string | null
  document_path: string | null; status: 'pending' | 'approved' | 'rejected' | 'cancelled'
  decision_note: string | null; decided_at: string | null; created_at: string
}
export interface LeaveBalance { leave_type_id: string; code: string; name: string; is_paid: boolean; entitled: number; used: number; pending: number; remaining: number }
export interface LeaveImpact {
  days: number; has_balance: boolean; entitled: number | null; used: number | null; remaining_after: number | null
  conflicts: { id: string; starts_at: string; customer_name: string; service_name: string; status: string }[]
  staffing: { date: string; scheduled: number; on_leave: number; working_if_approved: number; bookings: number }[]
}
export interface InventoryItem {
  id: string; sku: string; barcode: string | null; name: string; category: string; unit: string
  is_reusable: boolean; supplier_id: string | null; cost_per_unit: number; photo_url: string | null; is_active: boolean
}
export interface StockRow {
  id: string; item_id: string; branch_id: string; quantity: number; min_level: number; max_level: number | null
  storage_location: string | null; batch_no: string | null; purchase_date: string | null; expiry_date: string | null
  item: InventoryItem
}
export interface StockTx {
  id: string; item_id: string; branch_id: string; type: string; quantity: number; balance_after: number
  reason: string | null; created_at: string; item?: { name: string; unit: string }
}
export interface StockRequest {
  id: string; branch_id: string; requested_by: string; requester_name: string; kind: 'supply' | 'damage' | 'missing'
  item_id: string | null; item_name: string | null; unit: string | null; quantity: number | null; note: string | null
  status: 'pending' | 'approved' | 'rejected'; decision_note: string | null; created_at: string; in_stock: number | null
}
export interface Notification { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }
export interface AuditLog { id: number; actor_id: string | null; branch_id: string | null; action: string; entity: string; entity_id: string | null; details: Record<string, unknown>; created_at: string }
export interface Attendance { id: string; profile_id: string; work_date: string; check_in_at: string | null; check_out_at: string | null; late_minutes: number; break_started_at: string | null; break_minutes: number }
