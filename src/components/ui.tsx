// Small shared building blocks: buttons, cards, dialogs, toasts, form fields.
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type CSSProperties, type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react'
import { initials } from '../lib/format'
import { CREDIT_BY, CREDIT_TEXT } from '../lib/constants'

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(' ')

// ---------- Button ----------
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'outline' | 'ghost' | 'danger'; size?: 'md' | 'sm'; busy?: boolean; icon?: ReactNode
}
// full class names on purpose: Tailwind only keeps classes it can see written out
const VARIANT = { primary: 'btn-primary', outline: 'btn-outline', ghost: 'btn-ghost', danger: 'btn-danger' } as const

export function Button({ variant = 'outline', size = 'md', busy, icon, children, className, disabled, type, ...rest }: BtnProps) {
  return (
    <button type={type ?? 'button'} disabled={disabled || busy}
      className={cx('btn', VARIANT[variant], size === 'sm' && 'btn-sm', className)} {...rest}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : icon}
      {children}
    </button>
  )
}

/** Button that runs an async action, shows a spinner, and reports errors as a toast. */
export function ActionButton({ onAction, done, ...rest }: Omit<BtnProps, 'onClick' | 'busy'> & { onAction: () => Promise<unknown>; done?: string }) {
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  return (
    <Button {...rest} busy={busy} onClick={async () => {
      setBusy(true)
      try { await onAction(); if (done) toast.ok(done) } catch (e) { toast.error(e) } finally { setBusy(false) }
    }} />
  )
}

/** The one-line credit shown at the bottom of every screen. */
export function Credit({ className }: { className?: string }) {
  return <p className={className}>{CREDIT_TEXT}<b>{CREDIT_BY}</b></p>
}

// ---------- Layout bits ----------
export function Card({ children, className, style }: { children: ReactNode; className?: string; style?: CSSProperties }) {
  return <div className={cx('card', className)} style={style}>{children}</div>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-[28px] leading-tight font-semibold md:text-[34px]">{title}</h1>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-14 text-muted">
      <Loader2 className="h-5 w-5 animate-spin text-brand" /> <span className="text-sm">{label ?? 'Loading…'}</span>
    </div>
  )
}

export function Empty({ icon, title, hint, action }: { icon?: ReactNode; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {icon && <div className="mb-3 text-brand/80">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {hint && <p className="mt-1 max-w-sm text-sm text-muted">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorNote({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
      <AlertTriangle className="h-4 w-4 shrink-0" /> <span className="flex-1">{error}</span>
      {onRetry && <Button size="sm" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

/** Shows a spinner / error / content for a useLoad result. */
export function Loadable<T>({ state, children }: {
  state: { data: T | undefined; loading: boolean; error: string | null; reload: () => void }
  children: (data: T) => ReactNode
}) {
  if (state.error && state.data === undefined) return <ErrorNote error={state.error} onRetry={() => state.reload()} />
  if (state.data === undefined) return <Spinner />
  return <>{children(state.data)}</>
}

/** Coloured pill. `color` is a CSS variable name like "--ok". */
export function Badge({ color = '--muted', children, dot, className }: { color?: string; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cx('chip', className)} style={{ color: `rgb(var(${color}))`, backgroundColor: `rgb(var(${color}) / 0.13)` }}>
      {dot && <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: `rgb(var(${color}))` }} />}
      {children}
    </span>
  )
}

export function Avatar({ name, src, size = 44, ring }: { name: string; src?: string | null; size?: number; ring?: string }) {
  const style: CSSProperties = { width: size, height: size, fontSize: size * 0.36, boxShadow: ring ? `0 0 0 2px rgb(var(--surface)), 0 0 0 4px rgb(var(${ring}))` : undefined }
  if (src) return <img src={src} alt={name} className="shrink-0 rounded-full object-cover" style={style} />
  return (
    <div aria-hidden className="flex shrink-0 items-center justify-center rounded-full font-display font-semibold text-brand"
      style={{ ...style, background: 'linear-gradient(135deg, rgb(var(--brand) / 0.28), rgb(var(--brand) / 0.08))' }}>
      {initials(name)}
    </div>
  )
}

export function Stat({ label, value, hint, color, onClick, icon }: { label: string; value: ReactNode; hint?: ReactNode; color?: string; onClick?: () => void; icon?: ReactNode }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-muted">
        <span>{label}</span>{icon && <span className="text-brand/80">{icon}</span>}
      </div>
      <div className="tabular mt-1 font-display text-[32px] font-semibold leading-none" style={color ? { color: `rgb(var(${color}))` } : undefined}>{value}</div>
      {hint && <div className="mt-1.5 text-xs text-muted">{hint}</div>}
    </>
  )
  return onClick
    ? <button onClick={onClick} className="card p-4 text-left transition hover:border-brand/60">{body}</button>
    : <div className="card p-4">{body}</div>
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: string; count?: number }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="mb-4 flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1" role="tablist">
      {tabs.map((t) => (
        <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)}
          className={cx('flex min-h-[38px] items-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-sm font-semibold transition',
            value === t.key ? 'bg-brand text-brand-ink' : 'text-muted hover:text-ink')}>
          {t.label}
          {t.count != null && t.count > 0 && (
            <span className={cx('rounded-full px-1.5 text-[11px]', value === t.key ? 'bg-black/15' : 'bg-brand/20 text-brand')}>{t.count}</span>
          )}
        </button>
      ))}
    </div>
  )
}

// ---------- Form fields ----------
export function Field({ label, hint, error, children, className }: { label: string; hint?: string; error?: string | null; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {error ? <span className="mt-1 block text-xs text-danger">{error}</span> : hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </label>
  )
}

// ---------- Modal (sheet on phones, dialog on larger screens) ----------
export function Modal({ open, onClose, title, subtitle, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean
}) {
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current() }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus()
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; prev?.focus?.() }
  }, [open])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-6" role="dialog" aria-modal="true" aria-labelledby={id}>
      <div className="absolute inset-0 animate-fade bg-black/60 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={ref} tabIndex={-1}
        className={cx('relative flex max-h-[92dvh] w-full animate-rise flex-col rounded-t-2xl border border-line bg-surface shadow-2xl outline-none md:rounded-2xl',
          wide ? 'md:max-w-3xl' : 'md:max-w-lg')}>
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id={id} className="text-2xl font-semibold leading-tight">{title}</h2>
            {subtitle && <div className="mt-0.5 text-sm text-muted">{subtitle}</div>}
          </div>
          <button onClick={onClose} aria-label="Close" className="btn btn-ghost btn-sm -mr-2 !px-2"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="pb-safe flex flex-wrap justify-end gap-2 border-t border-line px-5 pt-3 md:pb-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

// ---------- Toasts ----------
type ToastItem = { id: number; kind: 'ok' | 'error' | 'info'; text: string }
const ToastCtx = createContext<{ ok: (t: string) => void; error: (e: unknown) => void; info: (t: string) => void } | null>(null)
export const useToast = () => {
  const c = useContext(ToastCtx)
  if (!c) throw new Error('useToast outside provider')
  return c
}

// ---------- Confirm / ask-for-a-reason dialog ----------
interface AskOptions { title: string; body?: ReactNode; confirm?: string; danger?: boolean; input?: { label: string; required?: boolean; placeholder?: string } }
const AskCtx = createContext<((o: AskOptions) => Promise<string | boolean>) | null>(null)
/** `await ask({...})` → false if cancelled, true if confirmed, or the typed text when `input` is set. */
export const useAsk = () => {
  const c = useContext(AskCtx)
  if (!c) throw new Error('useAsk outside provider')
  return c
}

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const seq = useRef(0)
  const push = useCallback((kind: ToastItem['kind'], text: string) => {
    const id = ++seq.current
    setToasts((t) => [...t.slice(-3), { id, kind, text }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500)
  }, [])
  const toastApi = useRef({
    ok: (t: string) => push('ok', t),
    info: (t: string) => push('info', t),
    error: (e: unknown) => push('error', e instanceof Error ? e.message : String(e)),
  }).current

  const [ask, setAsk] = useState<(AskOptions & { resolve: (v: string | boolean) => void }) | null>(null)
  const [text, setText] = useState('')
  const askFn = useCallback((o: AskOptions) => new Promise<string | boolean>((resolve) => { setText(''); setAsk({ ...o, resolve }) }), [])
  const close = (v: string | boolean) => { ask?.resolve(v); setAsk(null) }

  return (
    <ToastCtx.Provider value={toastApi}>
      <AskCtx.Provider value={askFn}>
        {children}
        <Modal open={!!ask} onClose={() => close(false)} title={ask?.title ?? ''}
          footer={<>
            <Button variant="ghost" onClick={() => close(false)}>Back</Button>
            <Button variant={ask?.danger ? 'danger' : 'primary'} disabled={!!ask?.input?.required && !text.trim()}
              onClick={() => close(ask?.input ? text.trim() || true : true)}>{ask?.confirm ?? 'Confirm'}</Button>
          </>}>
          {ask?.body && <div className="text-sm text-muted">{ask.body}</div>}
          {ask?.input && (
            <Field label={ask.input.label} className="mt-3">
              <textarea className="input" autoFocus value={text} placeholder={ask.input.placeholder} onChange={(e) => setText(e.target.value)} />
            </Field>
          )}
        </Modal>
        {createPortal(
          <div className="pointer-events-none fixed inset-x-0 top-3 z-[60] flex flex-col items-center gap-2 px-3" aria-live="polite">
            {toasts.map((t) => (
              <div key={t.id} className="pointer-events-auto flex max-w-md animate-rise items-start gap-2.5 rounded-xl border border-line bg-surface px-4 py-3 text-sm shadow-2xl">
                {t.kind === 'ok' ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-ok" />
                  : t.kind === 'error' ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                  : <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" />}
                <span>{t.text}</span>
              </div>
            ))}
          </div>, document.body)}
      </AskCtx.Provider>
    </ToastCtx.Provider>
  )
}
