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
  is_reusable: boolean; supplier_id: string | null; cost_per_unit: number; sale_price: number | null; photo_url: string | null; is_active: boolean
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

// ---------- Part 2A: billing, offers, commission, revenue ----------
export type InvoiceStatus = 'open' | 'paid' | 'void' | 'refunded'
export type LineKind = 'service' | 'product' | 'package' | 'membership' | 'voucher' | 'tip'
export type PayMethod = 'cash' | 'card' | 'transfer' | 'voucher' | 'points'
export interface Invoice {
  id: string; branch_id: string; invoice_no: string; customer_id: string | null; status: InvoiceStatus
  subtotal: number; discount_kind: 'percent' | 'fixed' | null; discount_value: number | null; discount_reason: string | null
  promo_code_id: string | null; discount_total: number; tax_total: number; tip_total: number; total: number
  paid_total: number; refunded_total: number; points_earned: number; notes: string | null
  created_at: string; closed_at: string | null; voided_at: string | null; void_reason: string | null
  branch_name: string; branch_address: string | null; branch_phone: string | null; timezone: string
  balance: number; promo_code: string | null; created_by_name: string | null
}
export interface InvoiceLine {
  id: string; invoice_id: string; kind: LineKind; appointment_id: string | null; service_id: string | null; item_id: string | null
  therapist_id: string | null; therapist_name: string | null; description: string; qty: number; unit_price: number
  line_discount: number; discount_note: string | null; customer_package_id: string | null
  line_total: number; net: number; tax: number; commission_amount: number; recipient_name: string | null
}
export interface Payment {
  id: string; kind: 'payment' | 'refund'; method: PayMethod; amount: number; reference: string | null
  points: number | null; created_at: string; by: string | null; voucher_code: string | null
}
export interface InvoiceDetail {
  invoice: Invoice
  customer: null | {
    id: string; full_name: string; phone: string | null; email: string | null; loyalty_points: number
    membership: null | { name: string; ends_on: string; service_discount_percent: number; product_discount_percent: number }
    packages: { id: string; name: string; service_id: string; left: number; expires_on: string }[]
  }
  lines: InvoiceLine[]; payments: Payment[]
  vouchers: { code: string; value: number; recipient: string | null; expires_on: string }[]
  settings: { tax_rate: number; tax_inclusive: boolean; point_value: number; max_staff_discount_percent: number }
}
export interface InvoiceRow {
  id: string; invoice_no: string; branch_id: string; branch_name: string; timezone: string; customer_id: string | null
  customer_name: string; status: InvoiceStatus; total: number; paid_total: number; balance: number; refunded_total: number
  items: string | null; created_at: string; closed_at: string | null
}
export interface Unbilled {
  id: string; customer_id: string; customer_name: string; service_name: string; therapist_name: string
  starts_at: string; status: string; price: number; group_id: string | null
}
export interface CashSummary {
  date: string; methods: { method: PayMethod; received: number; refunded: number; net: number; count: number }[]
  invoices_paid: number; sales: number; tips: number; open_invoices: number; cash_net: number
  opening_float: number; expected_cash: number
  count: null | { opening_float: number; expected: number; counted: number; difference: number; note: string | null; by: string | null; created_at: string }
}
export interface MembershipPlan {
  id: string; name: string; description: string | null; price: number; duration_days: number
  service_discount_percent: number; product_discount_percent: number; is_active: boolean
}
export interface PackageDef {
  id: string; name: string; description: string | null; service_id: string; sessions: number; price: number
  valid_days: number; is_active: boolean
}
export interface PromoCode {
  id: string; code: string; description: string | null; kind: 'percent' | 'fixed'; value: number; min_spend: number
  valid_from: string | null; valid_to: string | null; max_uses: number | null; used_count: number; is_active: boolean
}
export interface Voucher {
  id: string; code: string; initial_value: number; balance: number; recipient_name: string | null
  purchaser_customer_id: string | null; expires_on: string; status: 'active' | 'void'; note: string | null; created_at: string
}
export interface Wallet {
  customer_id: string; full_name: string; points: number; point_value: number; earn_per: number
  memberships: { id: string; name: string; starts_on: string; ends_on: string; status: string; service_discount_percent: number; product_discount_percent: number }[]
  packages: { id: string; name: string; service_name: string; sessions_total: number; sessions_used: number; expires_on: string; status: string }[]
  vouchers: { id: string; code: string; initial_value: number; balance: number; recipient_name: string | null; expires_on: string; status: string }[]
  points_history: { points: number; reason: string; created_at: string }[]
  invoices: { id: string; invoice_no: string; status: InvoiceStatus; total: number; paid_total: number; created_at: string; closed_at: string | null; branch_name: string }[]
}
export interface CommissionTier { id: string; min_revenue: number; bonus_percent: number }
export interface TherapistPay { therapist_id: string; base_salary: number; commission_percent: number | null }
export interface MonthFigures {
  therapist_id: string; display_name: string; month: string; sessions: number; minutes: number
  service_revenue: number; service_commission: number; product_commission: number; tier_percent: number; tier_bonus: number
  refund_deduction: number; tips: number; base_salary: number; total: number
  next_tier: null | { min_revenue: number; bonus_percent: number }
}
export interface Statement extends Omit<MonthFigures, 'next_tier'> {
  id: string; employee_code: string; adjustment: number; adjustment_note: string | null
  status: 'draft' | 'locked'; built_at: string; locked_at: string | null; locked_by_name: string | null
}
export interface Earnings {
  month: string; live: MonthFigures
  statement: null | (Statement & { adjustment: number })
  statements: { month: string; total: number; status: string; sessions: number }[]
  tiers: { min_revenue: number; bonus_percent: number }[]
  lines: { kind: LineKind; description: string; closed_at: string; customer_name: string | null; commission_base: number; commission_amount: number; tip: number }[]
}
export interface RevenueTotals {
  gross: number; discounts: number; sales: number; tax: number; tips: number; refunds: number; collected: number
  revenue: number; commission: number; supplies_cost: number; product_cost: number; profit: number
  invoices: number; avg_ticket: number; sessions: number
}
export interface RevenueOverview {
  from: string; to: string; branch_id: string | null; bucket: 'day' | 'month'
  totals: RevenueTotals; previous: RevenueTotals
  series: { d: string; sales: number; sessions: number }[]
  by_branch: { id: string; name: string; sales: number; invoices: number; sessions: number }[]
  by_kind: { kind: LineKind; sales: number; count: number }[]
  by_service: { name: string; sales: number; n: number }[]
  by_therapist: { id: string; name: string; sales: number; services: number; commission: number; tips: number }[]
  by_method: { method: PayMethod; amount: number }[]
  by_source: { source: string; count: number }[]
  appointments: { completed: number; cancelled: number; no_show: number; upcoming: number }
}
export type ColType = 'text' | 'money' | 'number' | 'date' | 'datetime' | 'percent'
export interface Report {
  title: string; columns: { key: string; label: string; type: ColType }[]; rows: Record<string, any>[]
  from: string; to: string; branch: string | null
}

// ---------- Part 2B: team, customer care, stock extras, assistant ----------
export interface TeamDay {
  therapist_id: string; display_name: string; work_date: string; start_time: string | null; end_time: string | null
  break_start: string | null; break_end: string | null; source: 'weekly' | 'changed' | 'off' | 'leave' | 'holiday'
  note: string | null; holiday: string | null; booked_minutes: number; bookings: number
}
export interface Clash { id: string; starts_at: string; customer_name: string; service_name: string }
export interface ShiftRequest {
  id: string; therapist_id: string; therapist_name: string; kind: 'change' | 'off' | 'swap'; work_date: string
  start_time: string | null; end_time: string | null; swap_with: string | null; swap_name: string | null; reason: string
  status: 'pending' | 'approved' | 'rejected' | 'cancelled'; decided_at: string | null; decision_note: string | null
  created_at: string; current_shift: string; outside: Clash[]
}
export interface Holiday { id: string; branch_id: string | null; holiday_date: string; name: string; closed: boolean }
export interface AttendanceRow {
  profile_id: string; full_name: string; role: string; branch_name: string; work_date: string
  check_in_at: string | null; check_out_at: string | null; late_minutes: number; break_minutes: number
  worked_minutes: number | null; scheduled_minutes: number; overtime_minutes: number; timezone: string
}
export interface FeedbackRow {
  id: string; created_at: string; rating: number; comment: string | null; reply: string | null; replied_at: string | null
  customer_name: string; therapist_id: string; therapist_name: string; service_name: string; branch_name: string; appointment_at: string
}
export interface RatingRow { therapist_id: string; therapist_name: string; ratings: number; average: number | null; last_30_average: number | null }
export interface WaitRow {
  id: string; branch_id: string; customer_id: string; customer_name: string; customer_phone: string | null; service_id: string
  service_name: string; therapist_id: string | null; therapist_name: string | null; wanted_date: string; time_from: string | null
  time_to: string | null; note: string | null; status: 'waiting' | 'offered' | 'booked' | 'cancelled'; notified_at: string | null; created_at: string
}
export interface DuplicatePair {
  a_id: string; a_name: string; a_phone: string | null; a_email: string | null; a_visits: number; a_online: boolean
  b_id: string; b_name: string; b_phone: string | null; b_email: string | null; b_visits: number; b_online: boolean; reason: string
}
export interface CareNote { customer_id: string; note: string; share_with_therapist: boolean; consent_at: string; updated_at: string }
export interface LaundryRow { item_id: string; name: string; unit: string; on_shelf: number; at_laundry: number; used_since_last: number; last_sent_at: string | null; min_level: number }
export interface LaundryBatch {
  id: string; item_id: string; sent_qty: number; returned_qty: number | null; damaged_qty: number | null
  status: 'at_laundry' | 'returned'; note: string | null; sent_at: string; returned_at: string | null
}
export interface PoLine { id: string; item_id: string; name: string; sku: string; unit: string; qty: number; unit_cost: number; received_qty: number }
export interface PurchaseOrder {
  id: string; po_no: string; status: 'draft' | 'sent' | 'partial' | 'received' | 'cancelled'; supplier_id: string | null
  supplier_name: string | null; supplier_email: string | null; supplier_phone: string | null; expected_on: string | null
  note: string | null; total: number; created_at: string; sent_at: string | null; received_at: string | null
  created_by_name: string | null; lines: PoLine[]
}
export interface PoSuggestion {
  item_id: string; name: string; unit: string; supplier_id: string | null; supplier_name: string | null; quantity: number
  min_level: number; max_level: number | null; suggested: number; unit_cost: number; on_order: number
}
export interface ForecastRow {
  item_id: string; name: string; category: string; unit: string; quantity: number; min_level: number; per_day: number
  days_left: number | null; runs_out_on: string | null; reorder_by: string | null
}
export interface AssistantReply { answer: string; items?: { label: string; value: string }[]; link?: string | null; suggestions?: string[] }
export interface NotificationPrefs { muted: string[]; email: boolean; sms: boolean; whatsapp: boolean }
