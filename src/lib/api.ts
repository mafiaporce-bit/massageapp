// Every call the screens make to the database, in one place.
// Reads of simple tables go straight to the table (filtered by the database's
// row rules); anything that changes bookings, stock, leave or people goes
// through a database function that checks every rule.
import { LOCAL_MODE, localFiles, supabase } from './supabase'
import type {
  Appt, AuditLog, BoardRow, Branch, Customer, InventoryItem, LeaveBalance, LeaveImpact, LeaveRequest, LeaveType,
  Notification, Recommendation, Room, Schedule, Service, StockRequest, StockRow, StockTx, Therapist, Profile, Attendance,
  CashSummary, CommissionTier, Earnings, InvoiceDetail, InvoiceRow, LineKind, MembershipPlan, PackageDef, PayMethod, PromoCode,
  Report, RevenueOverview, Statement, TherapistPay, Unbilled, Voucher, Wallet,
  AssistantReply, AttendanceRow, CareNote, Clash, DuplicatePair, FeedbackRow, ForecastRow, Holiday, LaundryBatch, LaundryRow,
  NotificationPrefs, PoSuggestion, PurchaseOrder, RatingRow, ShiftRequest, TeamDay, WaitRow,
} from './types'

function friendly(e: { message?: string; code?: string } | null): string {
  const m = e?.message ?? 'Something went wrong'
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'No connection. Check your internet and try again.'
  if (/JWT expired|invalid JWT/i.test(m)) return 'Your session has expired. Please sign in again.'
  if (/permission denied|row-level security/i.test(m)) return 'You are not allowed to do that.'
  if (/duplicate key/i.test(m)) return 'That already exists.'
  return m
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendly(error))
  return data as T
}
async function q<T>(p: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T> {
  const { data, error } = await p
  if (error) throw new Error(friendly(error))
  return data as T
}
const num = <T extends Record<string, any>>(row: T, keys: string[]): T => {
  const o: Record<string, any> = { ...row }
  for (const k of keys) if (o[k] != null) o[k] = Number(o[k])
  return o as T
}

// ---------- reference data ----------
export const api = {
  branches: () => q<Branch[]>(supabase.from('branches').select('*').order('name')),
  settings: async () => {
    const rows = await q<{ key: string; value: unknown }[]>(supabase.from('settings').select('key,value'))
    return Object.fromEntries(rows.map((r) => [r.key, r.value])) as Record<string, any>
  },
  setSetting: (key: string, value: unknown) => rpc<void>('set_setting', { p_key: key, p_value: value }),
  demoTouch: () => rpc<number>('demo_touch'),

  services: async (includeInactive = false) => {
    let s = supabase.from('services').select('*').order('category').order('name')
    if (!includeInactive) s = s.eq('is_active', true)
    // menu order: most-booked categories first, then anything new (alphabetical)
    const rank = (c: string) => { const i = ['Relaxation', 'Therapeutic', 'Signature', 'Traditional', 'Express', 'Couples'].indexOf(c); return i < 0 ? 99 : i }
    return (await q<Service[]>(s)).map((r) => num(r, ['price', 'commission_value']))
      .sort((a, b) => rank(a.category) - rank(b.category) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  },
  saveService: (id: string | null, row: Partial<Service>) =>
    id ? q<Service>(supabase.from('services').update(row).eq('id', id).select().single())
       : q<Service>(supabase.from('services').insert(row).select().single()),
  serviceSupplies: (serviceId: string) =>
    q<{ service_id: string; item_id: string; quantity: number; item: { name: string; unit: string; is_reusable: boolean } }[]>(
      supabase.from('service_supplies').select('service_id,item_id,quantity,item:inventory_items(name,unit,is_reusable)').eq('service_id', serviceId)),
  setServiceSupply: (serviceId: string, itemId: string, quantity: number) =>
    q(supabase.from('service_supplies').upsert({ service_id: serviceId, item_id: itemId, quantity })),
  removeServiceSupply: (serviceId: string, itemId: string) =>
    q(supabase.from('service_supplies').delete().eq('service_id', serviceId).eq('item_id', itemId)),

  therapists: (branchId?: string | null, includeInactive = false) => {
    let s = supabase.from('therapists').select('*').order('display_name')
    if (branchId) s = s.eq('branch_id', branchId)
    if (!includeInactive) s = s.eq('is_active', true)
    return q<Therapist[]>(s)
  },
  saveTherapist: (id: string, row: Partial<Therapist>) => q(supabase.from('therapists').update(row).eq('id', id)),
  schedules: (therapistIds: string[]) =>
    therapistIds.length ? q<Schedule[]>(supabase.from('therapist_schedules').select('*').in('therapist_id', therapistIds)) : Promise.resolve([]),
  saveSchedule: async (therapistId: string, days: (Omit<Schedule, 'id' | 'therapist_id'> | null)[]) => {
    // days[0..6]; null = day off
    for (let wd = 0; wd < 7; wd++) {
      const d = days[wd]
      if (!d) await q(supabase.from('therapist_schedules').delete().eq('therapist_id', therapistId).eq('weekday', wd))
      else await q(supabase.from('therapist_schedules').upsert({ ...d, therapist_id: therapistId, weekday: wd }, { onConflict: 'therapist_id,weekday' }))
    }
  },

  rooms: (branchId?: string | null) => {
    let s = supabase.from('rooms').select('*').eq('is_active', true).order('name')
    if (branchId) s = s.eq('branch_id', branchId)
    return q<Room[]>(s)
  },
  saveRoom: (id: string | null, row: Partial<Room>) =>
    id ? q(supabase.from('rooms').update(row).eq('id', id)) : q(supabase.from('rooms').insert(row)),
  setRoomStatus: (id: string, status: string) => rpc<{ upcoming: number }>('set_room_status', { p_room_id: id, p_status: status }),

  // ---------- people ----------
  staff: (branchId?: string | null) => {
    let s = supabase.from('profiles').select('*').neq('role', 'customer').order('full_name')
    if (branchId) s = s.or(`branch_id.eq.${branchId},role.eq.owner`)
    return q<Profile[]>(s)
  },
  findProfile: (email: string) => rpc<Pick<Profile, 'id' | 'full_name' | 'email' | 'role' | 'branch_id'>[]>('admin_find_profile', { p_email: email }),
  setRole: (profileId: string, role: string, branchId: string | null) =>
    rpc<void>('admin_set_role', { p_profile_id: profileId, p_role: role, p_branch_id: branchId }),
  setActive: (profileId: string, active: boolean) => rpc<void>('admin_set_active', { p_profile_id: profileId, p_active: active }),
  updateMyProfile: (fullName: string, phone: string | null, bio: string | null) =>
    rpc<void>('update_my_profile', { p_full_name: fullName, p_phone: phone, p_bio: bio }),

  customers: (search: string, limit = 50) => {
    let s = supabase.from('customers').select('*').order('full_name').limit(limit)
    const t = search.trim().replace(/[,()%]/g, ' ')
    if (t) s = s.or(`full_name.ilike.%${t}%,phone.ilike.%${t}%,email.ilike.%${t}%`)
    return q<Customer[]>(s)
  },
  customer: (id: string) => q<Customer>(supabase.from('customers').select('*').eq('id', id).single()),
  saveCustomer: (id: string | null, row: Partial<Customer>) =>
    id ? q<Customer>(supabase.from('customers').update(row).eq('id', id).select().single())
       : q<Customer>(supabase.from('customers').insert(row).select().single()),

  // ---------- appointments ----------
  appointments: async (from: string, to: string, f: { branchId?: string | null; therapistId?: string | null; customerId?: string | null } = {}) =>
    (await rpc<Appt[]>('list_appointments', {
      p_from: from, p_to: to, p_branch_id: f.branchId ?? null, p_therapist_id: f.therapistId ?? null, p_customer_id: f.customerId ?? null,
    })).map((r) => num(r, ['price'])),
  slots: (branchId: string, serviceId: string, date: string, therapistId?: string | null, exclude: string[] = []) =>
    rpc<{ slot: string; free_therapists: number }[]>('available_slots', {
      p_branch_id: branchId, p_service_id: serviceId, p_date: date, p_therapist_id: therapistId ?? null, p_exclude: exclude,
    }),
  recommend: (branchId: string, serviceId: string, startsAt: string, customerId?: string | null, exclude: string[] = []) =>
    rpc<Recommendation[]>('recommend_therapists', {
      p_branch_id: branchId, p_service_id: serviceId, p_starts_at: startsAt, p_customer_id: customerId ?? null, p_exclude: exclude,
    }),
  book: (a: {
    branchId: string; customerId: string | null; serviceId: string; startsAt: string; therapistId?: string | null
    roomId?: string | null; source?: string; notes?: string | null; secondTherapistId?: string | null; recurrenceId?: string | null
  }) =>
    rpc<{ id: string; therapist_name: string; starts_at: string; warnings: string[] }>('book_appointment', {
      p_branch_id: a.branchId, p_customer_id: a.customerId, p_service_id: a.serviceId, p_starts_at: a.startsAt,
      p_therapist_id: a.therapistId ?? null, p_room_id: a.roomId ?? null, p_source: a.source ?? 'reception',
      p_notes: a.notes ?? null, p_second_therapist_id: a.secondTherapistId ?? null, p_recurrence_id: a.recurrenceId ?? null,
    }),
  reschedule: (id: string, startsAt: string, therapistId?: string | null, roomId?: string | null) =>
    rpc<unknown>('reschedule_appointment', { p_id: id, p_starts_at: startsAt, p_therapist_id: therapistId ?? null, p_room_id: roomId ?? null }),
  cancel: (id: string, reason: string | null) => rpc<{ cancelled: number }>('cancel_appointment', { p_id: id, p_reason: reason }),
  checkIn: (id: string) => rpc<void>('appointment_check_in', { p_id: id }),
  noShow: (id: string) => rpc<void>('mark_no_show', { p_id: id }),
  startSession: (id: string) => rpc<void>('start_session', { p_id: id }),
  completeSession: (id: string) =>
    rpc<{ actual_minutes: number; supplies: { item: string; quantity: number; unit: string; left: number }[] }>('complete_session', { p_id: id }),

  // ---------- live status & attendance ----------
  board: (branchId?: string | null) => rpc<BoardRow[]>('therapist_status_board', { p_branch_id: branchId ?? null }),
  myStats: () => rpc<{ today: number; week: number; month: number; year: number; minutes_today: number; minutes_month: number; minutes_year: number }>('my_therapist_stats'),
  myAttendance: (profileId: string, date: string) =>
    q<Attendance | null>(supabase.from('attendance').select('*').eq('profile_id', profileId).eq('work_date', date).maybeSingle()),
  attendanceIn: (code?: string | null) => rpc<{ late_minutes: number; qr: boolean }>('attendance_check_in', { p_code: code ?? null }),
  attendanceOut: () => rpc<void>('attendance_check_out'),
  toggleBreak: () => rpc<boolean>('attendance_toggle_break'),

  // ---------- leave ----------
  leaveTypes: () => q<LeaveType[]>(supabase.from('leave_types').select('*').order('name')),
  saveLeaveType: (id: string | null, row: Partial<LeaveType>) =>
    id ? q(supabase.from('leave_types').update(row).eq('id', id)) : q(supabase.from('leave_types').insert(row)),
  myBalances: async () => (await rpc<LeaveBalance[]>('my_leave_balances')).map((r) => num(r, ['entitled', 'used', 'pending', 'remaining'])),
  leaveRequests: async (branchId?: string | null, from?: string | null, to?: string | null) =>
    (await rpc<LeaveRequest[]>('list_leave_requests', { p_branch_id: branchId ?? null, p_from: from ?? null, p_to: to ?? null }))
      .map((r) => num(r, ['days'])),
  requestLeave: (typeId: string, start: string, end: string, reason: string, documentPath: string | null) =>
    rpc<string>('request_leave', { p_leave_type_id: typeId, p_start_date: start, p_end_date: end, p_reason: reason, p_document_path: documentPath }),
  cancelLeave: (id: string) => rpc<void>('cancel_leave_request', { p_id: id }),
  leaveImpact: (id: string) => rpc<LeaveImpact>('leave_impact', { p_id: id }),
  decideLeave: (id: string, approve: boolean, note: string | null) =>
    rpc<{ status: string; conflicts: number }>('decide_leave', { p_id: id, p_approve: approve, p_note: note }),
  balances: (branchId?: string | null) => {
    let s = supabase.from('leave_balances')
      .select('id,profile_id,year,entitled,used,leave_type:leave_types(name,code),profile:profiles!inner(full_name,role,branch_id)')
      .eq('year', new Date().getFullYear())
    if (branchId) s = s.eq('profile.branch_id', branchId)
    return q<{ id: string; profile_id: string; year: number; entitled: number; used: number; leave_type: { name: string; code: string }; profile: { full_name: string; role: string; branch_id: string } }[]>(s)
  },
  setEntitled: (balanceId: string, entitled: number) => q(supabase.from('leave_balances').update({ entitled }).eq('id', balanceId)),
  uploadLeaveDoc: async (userId: string, file: File) => {
    const ext = (file.name.split('.').pop() || 'bin').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`
    if (LOCAL_MODE) { await localFiles.save(path, file); return path }
    const { error } = await supabase.storage.from('leave-docs').upload(path, file, { contentType: file.type, upsert: false })
    if (error) throw new Error(friendly(error))
    return path
  },
  leaveDocUrl: async (path: string) => {
    if (LOCAL_MODE) return localFiles.url(path)
    const { data, error } = await supabase.storage.from('leave-docs').createSignedUrl(path, 300)
    if (error) throw new Error(friendly(error))
    return data.signedUrl
  },

  // ---------- inventory ----------
  stock: async (branchId: string) =>
    (await q<StockRow[]>(supabase.from('inventory_stock').select('*,item:inventory_items!inner(*)').eq('branch_id', branchId)))
      .map((r) => ({ ...num(r, ['quantity', 'min_level', 'max_level']), item: num(r.item, ['cost_per_unit', 'sale_price']) }))
      .sort((a, b) => a.item.category.localeCompare(b.item.category) || a.item.name.localeCompare(b.item.name)),
  items: async () => (await q<InventoryItem[]>(supabase.from('inventory_items').select('*').eq('is_active', true).order('name')))
    .map((r) => num(r, ['cost_per_unit', 'sale_price'])),
  saveItem: (id: string | null, row: Partial<InventoryItem>) =>
    id ? q<InventoryItem>(supabase.from('inventory_items').update(row).eq('id', id).select().single())
       : q<InventoryItem>(supabase.from('inventory_items').insert(row).select().single()),
  saveStockMeta: (stockId: string, row: Partial<StockRow>) => q(supabase.from('inventory_stock').update(row).eq('id', stockId)),
  moveStock: (itemId: string, branchId: string, type: string, quantity: number, reason: string | null, batch?: string | null, expiry?: string | null) =>
    rpc<{ quantity: number; change: number }>('inventory_move', {
      p_item_id: itemId, p_branch_id: branchId, p_type: type, p_quantity: quantity, p_reason: reason,
      p_batch_no: batch ?? null, p_expiry_date: expiry ?? null,
    }),
  transferStock: (itemId: string, from: string, to: string, quantity: number, reason: string | null) =>
    rpc<void>('inventory_transfer', { p_item_id: itemId, p_from_branch: from, p_to_branch: to, p_quantity: quantity, p_reason: reason }),
  stockTx: async (branchId: string, itemId?: string | null, limit = 60) => {
    let s = supabase.from('inventory_transactions').select('*,item:inventory_items(name,unit)').eq('branch_id', branchId)
      .order('created_at', { ascending: false }).limit(limit)
    if (itemId) s = s.eq('item_id', itemId)
    return (await q<StockTx[]>(s)).map((r) => num(r, ['quantity', 'balance_after']))
  },
  stockRequests: async (branchId?: string | null) =>
    (await rpc<StockRequest[]>('list_stock_requests', { p_branch_id: branchId ?? null })).map((r) => num(r, ['quantity', 'in_stock'])),
  submitStockRequest: (kind: string, itemId: string | null, quantity: number | null, note: string | null) =>
    rpc<string>('submit_stock_request', { p_kind: kind, p_item_id: itemId, p_quantity: quantity, p_note: note }),
  decideStockRequest: (id: string, approve: boolean, note: string | null) =>
    rpc<void>('decide_stock_request', { p_id: id, p_approve: approve, p_note: note }),

  // ---------- notifications & audit ----------
  notifications: (limit = 60) =>
    q<Notification[]>(supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(limit)),
  unreadCount: async () => {
    const { count, error } = await supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null)
    if (error) throw new Error(friendly(error))
    return count ?? 0
  },
  markRead: (id: string) => q(supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id)),
  markAllRead: () => q(supabase.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null)),
  audit: (limit = 150) => q<AuditLog[]>(supabase.from('audit_logs').select('*').order('id', { ascending: false }).limit(limit)),

  // ---------- billing / point of sale ----------
  createInvoice: (a: { branchId?: string | null; customerId?: string | null; appointmentId?: string | null }) =>
    rpc<string>('create_invoice', { p_branch_id: a.branchId ?? null, p_customer_id: a.customerId ?? null, p_appointment_id: a.appointmentId ?? null }),
  invoice: (id: string) => rpc<InvoiceDetail>('invoice_detail', { p_invoice_id: id }),
  addLine: (invoiceId: string, kind: LineKind, o: { refId?: string | null; qty?: number; amount?: number | null; therapistId?: string | null; note?: string | null } = {}) =>
    rpc<string>('invoice_add_line', {
      p_invoice_id: invoiceId, p_kind: kind, p_ref_id: o.refId ?? null, p_qty: o.qty ?? 1, p_amount: o.amount ?? null,
      p_therapist_id: o.therapistId ?? null, p_note: o.note ?? null,
    }),
  removeLine: (lineId: string) => rpc<void>('invoice_remove_line', { p_line_id: lineId }),
  setInvoiceCustomer: (invoiceId: string, customerId: string | null) => rpc<void>('invoice_set_customer', { p_invoice_id: invoiceId, p_customer_id: customerId }),
  setDiscount: (invoiceId: string, kind: 'percent' | 'fixed' | null, value: number | null, reason: string | null) =>
    rpc<void>('invoice_set_discount', { p_invoice_id: invoiceId, p_kind: kind, p_value: value, p_reason: reason }),
  applyPromo: (invoiceId: string, code: string | null) => rpc<{ discount_total: number; total: number }>('invoice_apply_promo', { p_invoice_id: invoiceId, p_code: code }),
  usePackage: (lineId: string, customerPackageId: string | null) => rpc<void>('invoice_use_package', { p_line_id: lineId, p_customer_package_id: customerPackageId }),
  pay: (invoiceId: string, method: PayMethod, o: { amount?: number | null; reference?: string | null; voucherCode?: string | null; points?: number | null }) =>
    rpc<{ paid: number; change: number; balance: number; status: string }>('add_payment', {
      p_invoice_id: invoiceId, p_method: method, p_amount: o.amount ?? null, p_reference: o.reference ?? null,
      p_voucher_code: o.voucherCode ?? null, p_points: o.points ?? null,
    }),
  closeInvoice: (invoiceId: string) => rpc<void>('close_invoice', { p_invoice_id: invoiceId }),
  refund: (invoiceId: string, amount: number, method: string, reason: string) =>
    rpc<{ status: string }>('refund_invoice', { p_invoice_id: invoiceId, p_amount: amount, p_method: method, p_reason: reason }),
  voidInvoice: (invoiceId: string, reason: string) => rpc<void>('void_invoice', { p_invoice_id: invoiceId, p_reason: reason }),
  invoices: async (f: { branchId?: string | null; from?: string | null; to?: string | null; status?: string | null; search?: string | null }) =>
    (await rpc<InvoiceRow[]>('list_invoices', {
      p_branch_id: f.branchId ?? null, p_from: f.from ?? null, p_to: f.to ?? null, p_status: f.status ?? null, p_search: f.search ?? null,
    })).map((r) => num(r, ['total', 'paid_total', 'balance', 'refunded_total'])),
  unbilled: async (branchId: string, date?: string | null) =>
    (await rpc<Unbilled[]>('unbilled_appointments', { p_branch_id: branchId, p_date: date ?? null })).map((r) => num(r, ['price'])),
  cashSummary: (branchId: string, date: string) => rpc<CashSummary>('cash_summary', { p_branch_id: branchId, p_date: date }),
  saveCashCount: (branchId: string, date: string, float: number, counted: number, note: string | null) =>
    rpc<unknown>('save_cash_count', { p_branch_id: branchId, p_date: date, p_opening_float: float, p_counted: counted, p_note: note }),

  // ---------- offers ----------
  plans: async (all = false) => {
    let s = supabase.from('membership_plans').select('*').order('price')
    if (!all) s = s.eq('is_active', true)
    return (await q<MembershipPlan[]>(s)).map((r) => num(r, ['price', 'service_discount_percent', 'product_discount_percent']))
  },
  savePlan: (id: string | null, row: Partial<MembershipPlan>) =>
    id ? q(supabase.from('membership_plans').update(row).eq('id', id)) : q(supabase.from('membership_plans').insert(row)),
  packages: async (all = false) => {
    let s = supabase.from('packages').select('*').order('name')
    if (!all) s = s.eq('is_active', true)
    return (await q<PackageDef[]>(s)).map((r) => num(r, ['price']))
  },
  savePackage: (id: string | null, row: Partial<PackageDef>) =>
    id ? q(supabase.from('packages').update(row).eq('id', id)) : q(supabase.from('packages').insert(row)),
  promos: async () => (await q<PromoCode[]>(supabase.from('promo_codes').select('*').order('created_at', { ascending: false })))
    .map((r) => num(r, ['value', 'min_spend'])),
  savePromo: (id: string | null, row: Partial<PromoCode>) => {
    if (id) { const { code: _c, used_count: _u, ...rest } = row; return q(supabase.from('promo_codes').update(rest).eq('id', id)) }
    return q(supabase.from('promo_codes').insert(row))
  },
  vouchers: async () => (await q<Voucher[]>(supabase.from('vouchers').select('*').order('created_at', { ascending: false }).limit(300)))
    .map((r) => num(r, ['initial_value', 'balance'])),
  issueVoucher: (value: number, recipient: string | null, expires: string | null, note: string) =>
    rpc<Voucher>('issue_voucher', { p_value: value, p_recipient: recipient, p_expires_on: expires, p_note: note }),
  voidVoucher: (id: string, reason: string) => rpc<void>('void_voucher', { p_id: id, p_reason: reason }),
  cancelMembership: (id: string, reason: string) => rpc<void>('cancel_membership', { p_id: id, p_reason: reason }),
  cancelCustomerPackage: (id: string, reason: string) => rpc<void>('cancel_customer_package', { p_id: id, p_reason: reason }),
  adjustPoints: (customerId: string, points: number, reason: string) =>
    rpc<number>('adjust_loyalty', { p_customer_id: customerId, p_points: points, p_reason: reason }),
  wallet: (customerId?: string | null) => rpc<Wallet>('customer_wallet', { p_customer_id: customerId ?? null }),

  // ---------- commission & salary ----------
  tiers: async () => (await q<CommissionTier[]>(supabase.from('commission_tiers').select('*').order('min_revenue')))
    .map((r) => num(r, ['min_revenue', 'bonus_percent'])),
  saveTier: (id: string | null, row: Partial<CommissionTier>) =>
    id ? q(supabase.from('commission_tiers').update(row).eq('id', id)) : q(supabase.from('commission_tiers').insert(row)),
  deleteTier: (id: string) => q(supabase.from('commission_tiers').delete().eq('id', id)),
  therapistPay: async () => (await q<TherapistPay[]>(supabase.from('therapist_pay').select('*')))
    .map((r) => num(r, ['base_salary', 'commission_percent'])),
  setTherapistPay: (therapistId: string, baseSalary: number, commissionPercent: number | null) =>
    rpc<void>('set_therapist_pay', { p_therapist_id: therapistId, p_base_salary: baseSalary, p_commission_percent: commissionPercent }),
  buildStatements: (branchId: string, month: string) => rpc<number>('build_commission_statements', { p_branch_id: branchId, p_month: month }),
  statements: async (branchId: string, month: string) =>
    (await rpc<Statement[]>('list_commission_statements', { p_branch_id: branchId, p_month: month }))
      .map((r) => num(r, ['service_revenue', 'service_commission', 'product_commission', 'tier_percent', 'tier_bonus', 'refund_deduction', 'tips', 'base_salary', 'adjustment', 'total'])),
  adjustStatement: (id: string, amount: number, note: string | null) => rpc<void>('set_statement_adjustment', { p_id: id, p_amount: amount, p_note: note }),
  lockStatements: (branchId: string, month: string) => rpc<number>('lock_commission_statements', { p_branch_id: branchId, p_month: month }),
  unlockStatement: (id: string) => rpc<void>('unlock_commission_statement', { p_id: id }),
  myEarnings: (month: string) => rpc<Earnings>('my_earnings', { p_month: month }),

  // ---------- revenue & reports ----------
  revenue: (from: string, to: string, branchId: string | null) =>
    rpc<RevenueOverview>('revenue_overview', { p_from: from, p_to: to, p_branch_id: branchId }),
  report: (key: string, from: string, to: string, branchId: string | null) =>
    rpc<Report>('run_report', { p_report: key, p_from: from, p_to: to, p_branch_id: branchId }),

  // ---------- team: shifts, holidays, requests, attendance ----------
  teamSchedule: (branchId: string, from: string, to: string) =>
    rpc<TeamDay[]>('team_schedule', { p_branch_id: branchId, p_from: from, p_to: to }),
  setShift: (o: { therapistId: string; date: string; off?: boolean; start?: string | null; end?: string | null; breakStart?: string | null; breakEnd?: string | null; note?: string | null; clear?: boolean }) =>
    rpc<{ outside: Clash[] }>('set_shift_override', {
      p_therapist_id: o.therapistId, p_date: o.date, p_off: o.off ?? false, p_start: o.start ?? null, p_end: o.end ?? null,
      p_break_start: o.breakStart ?? null, p_break_end: o.breakEnd ?? null, p_note: o.note ?? null, p_clear: o.clear ?? false,
    }),
  holidays: () => q<Holiday[]>(supabase.from('holidays').select('*').order('holiday_date')),
  saveHoliday: (row: Partial<Holiday>) => q(supabase.from('holidays').insert(row)),
  deleteHoliday: (id: string) => q(supabase.from('holidays').delete().eq('id', id)),
  requestShift: (kind: string, date: string, o: { start?: string | null; end?: string | null; swapWith?: string | null; reason: string }) =>
    rpc<string>('request_shift_change', { p_kind: kind, p_date: date, p_start: o.start ?? null, p_end: o.end ?? null, p_swap_with: o.swapWith ?? null, p_reason: o.reason }),
  cancelShiftRequest: (id: string) => rpc<void>('cancel_shift_request', { p_id: id }),
  shiftRequests: (branchId?: string | null) => rpc<ShiftRequest[]>('list_shift_requests', { p_branch_id: branchId ?? null }),
  decideShift: (id: string, approve: boolean, note: string | null) =>
    rpc<{ status: string; outside: Clash[] }>('decide_shift_request', { p_id: id, p_approve: approve, p_note: note }),
  attendanceQr: (branchId: string) => rpc<{ code: string; seconds_left: number }>('attendance_qr', { p_branch_id: branchId }),
  attendanceHistory: (f: { branchId?: string | null; from?: string | null; to?: string | null; profileId?: string | null }) =>
    rpc<AttendanceRow[]>('attendance_history', { p_branch_id: f.branchId ?? null, p_from: f.from ?? null, p_to: f.to ?? null, p_profile_id: f.profileId ?? null }),

  // ---------- customer care ----------
  careNote: async (customerId: string) => (await q<CareNote[]>(supabase.from('customer_care_notes').select('*').eq('customer_id', customerId)))[0] ?? null,
  saveCareNote: (customerId: string | null, note: string, consent: boolean, share: boolean) =>
    rpc<void>('save_care_note', { p_customer_id: customerId, p_note: note, p_consent: consent, p_share: share }),
  apptCareNote: (apptId: string) => rpc<{ note: string; updated_at: string } | null>('appointment_care_note', { p_appointment_id: apptId }),
  duplicates: () => rpc<DuplicatePair[]>('customer_duplicates'),
  mergeCustomers: (keep: string, remove: string) => rpc<{ appointments_moved: number }>('merge_customers', { p_keep: keep, p_remove: remove }),
  leaveFeedback: (apptId: string, rating: number, comment: string | null) =>
    rpc<void>('leave_feedback', { p_appointment_id: apptId, p_rating: rating, p_comment: comment }),
  myFeedback: () => q<{ appointment_id: string; rating: number; comment: string | null; reply: string | null }[]>(supabase.from('feedback').select('appointment_id,rating,comment,reply')),
  replyFeedback: (id: string, reply: string) => rpc<void>('reply_feedback', { p_id: id, p_reply: reply }),
  feedback: (branchId?: string | null) => rpc<FeedbackRow[]>('list_feedback', { p_branch_id: branchId ?? null, p_limit: 200 }),
  ratings: (branchId?: string | null) =>
    (async () => (await rpc<RatingRow[]>('rating_summary', { p_branch_id: branchId ?? null })).map((r) => num(r, ['average', 'last_30_average'])))(),
  joinWaitlist: (o: { branchId: string; serviceId: string; date: string; from?: string | null; to?: string | null; therapistId?: string | null; note?: string | null; customerId?: string | null }) =>
    rpc<string>('join_waitlist', {
      p_branch_id: o.branchId, p_service_id: o.serviceId, p_date: o.date, p_from: o.from ?? null, p_to: o.to ?? null,
      p_therapist_id: o.therapistId ?? null, p_note: o.note ?? null, p_customer_id: o.customerId ?? null,
    }),
  waitlist: (branchId?: string | null) => rpc<WaitRow[]>('list_waitlist', { p_branch_id: branchId ?? null }),
  setWaitStatus: (id: string, status: string) => rpc<void>('set_waitlist_status', { p_id: id, p_status: status }),
  bookGroup: (branchId: string, serviceId: string, startsAt: string, customerIds: string[], notes: string | null) =>
    rpc<{ group_id: string; bookings: { id: string; therapist_name: string }[] }>('book_group', {
      p_branch_id: branchId, p_service_id: serviceId, p_starts_at: startsAt, p_customer_ids: customerIds, p_source: 'reception', p_notes: notes,
    }),

  // ---------- stock extras ----------
  laundry: async (branchId: string) =>
    (await rpc<LaundryRow[]>('laundry_summary', { p_branch_id: branchId })).map((r) => num(r, ['on_shelf', 'at_laundry', 'used_since_last', 'min_level'])),
  laundryBatches: async (branchId: string) =>
    (await q<LaundryBatch[]>(supabase.from('laundry_batches').select('*').eq('branch_id', branchId).order('sent_at', { ascending: false }).limit(40)))
      .map((r) => num(r, ['sent_qty', 'returned_qty', 'damaged_qty'])),
  sendLaundry: (branchId: string, itemId: string, qty: number, note: string | null) =>
    rpc<string>('send_to_laundry', { p_branch_id: branchId, p_item_id: itemId, p_qty: qty, p_note: note }),
  receiveLaundry: (batchId: string, returned: number, damaged: number, note: string | null) =>
    rpc<{ missing: number; damaged: number }>('receive_laundry', { p_batch_id: batchId, p_returned: returned, p_damaged: damaged, p_note: note }),
  poSuggestions: async (branchId: string) =>
    (await rpc<PoSuggestion[]>('po_suggestions', { p_branch_id: branchId })).map((r) => num(r, ['quantity', 'min_level', 'max_level', 'suggested', 'unit_cost', 'on_order'])),
  purchaseOrders: async (branchId: string) =>
    (await rpc<PurchaseOrder[]>('list_purchase_orders', { p_branch_id: branchId })).map((r) => num(r, ['total'])),
  savePo: (id: string | null, branchId: string, supplierId: string | null, expectedOn: string | null, note: string | null, lines: { item_id: string; qty: number; unit_cost: number }[]) =>
    rpc<string>('save_purchase_order', { p_id: id, p_branch_id: branchId, p_supplier_id: supplierId, p_expected_on: expectedOn, p_note: note, p_lines: lines }),
  setPoStatus: (id: string, status: 'sent' | 'cancelled') => rpc<void>('set_purchase_order_status', { p_id: id, p_status: status }),
  receivePo: (id: string, lines: { line_id: string; qty: number; batch_no?: string | null; expiry_date?: string | null }[]) =>
    rpc<{ status: string }>('receive_purchase_order', { p_id: id, p_lines: lines }),
  suppliers: () => q<{ id: string; name: string; email: string | null; phone: string | null }[]>(supabase.from('suppliers').select('id,name,email,phone').order('name')),
  forecast: async (branchId: string) =>
    (await rpc<ForecastRow[]>('stock_forecast', { p_branch_id: branchId })).map((r) => num(r, ['quantity', 'min_level', 'per_day', 'days_left'])),
  stockCount: (branchId: string, counts: { item_id: string; counted: number }[], note: string | null) =>
    rpc<{ changed: number; value_change: number }>('stock_count', { p_branch_id: branchId, p_counts: counts, p_note: note }),

  // ---------- assistant & notification settings ----------
  ask: (question: string) => rpc<AssistantReply>('assistant_answer', { p_question: question }),
  notificationPrefs: async () => (await q<NotificationPrefs[]>(supabase.from('notification_prefs').select('muted,email,sms,whatsapp')))[0]
    ?? { muted: [], email: false, sms: false, whatsapp: false },
  saveNotificationPrefs: (p: NotificationPrefs) =>
    rpc<void>('save_notification_prefs', { p_muted: p.muted, p_email: p.email, p_sms: p.sms, p_whatsapp: p.whatsapp }),
}
