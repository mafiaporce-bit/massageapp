// Small, dependency-free charts in the Séréna colours. One measure per chart
// (no second axis), thin rounded bars, quiet grid, hover / tap tooltip.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { cx } from './ui'

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [w, setW] = useState(0)
  useLayoutEffect(() => {
    if (!ref.current) return
    setW(ref.current.getBoundingClientRect().width)
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

/** 1 / 2 / 5 × 10^n steps so the grid shows round numbers */
function niceMax(v: number, ticks = 4): { max: number; step: number } {
  if (v <= 0) return { max: ticks, step: 1 }
  const raw = v / ticks
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? 10 * p
  return { max: step * Math.ceil(v / step), step }
}

export const compact = (n: number) =>
  Math.abs(n) >= 1_000_000 ? `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`
  : Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : `${Math.round(n)}`

export interface BarDatum { key: string; label: string; value: number; tip?: ReactNode }

/** Vertical bars, e.g. sales per day. Tap or hover a bar for its value; click to drill down. */
export function BarChart({ data, height = 220, format = compact, onPick, ariaLabel }: {
  data: BarDatum[]; height?: number; format?: (n: number) => string; onPick?: (d: BarDatum) => void; ariaLabel: string
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => setHover(null), [data])
  const padL = 44, padB = 26, padT = 10
  const plotW = Math.max(0, width - padL - 4), plotH = height - padB - padT
  const { max, step } = niceMax(Math.max(0, ...data.map((d) => d.value)))
  const slot = data.length ? plotW / data.length : 0
  const barW = Math.max(2, Math.min(36, slot * 0.66))
  const y = (v: number) => padT + plotH - (v / max) * plotH
  const every = Math.max(1, Math.ceil(data.length / Math.max(1, Math.floor(plotW / 54))))
  const h = hover !== null ? data[hover] : null

  return (
    <div ref={ref} className="relative w-full select-none" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block overflow-visible">
          {Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step).map((t) => (
            <g key={t}>
              <line x1={padL} x2={width - 4} y1={y(t)} y2={y(t)} stroke="rgb(var(--line))" strokeWidth={1} strokeDasharray={t === 0 ? undefined : '2 4'} />
              <text x={padL - 8} y={y(t) + 4} textAnchor="end" className="fill-muted text-[11px] tabular-nums">{format(t)}</text>
            </g>
          ))}
          {data.map((d, i) => {
            const x = padL + i * slot + (slot - barW) / 2
            const top = y(d.value)
            const bh = Math.max(0, padT + plotH - top)
            const r = Math.min(4, barW / 2, bh)
            return (
              <g key={d.key}>
                {bh > 0 && (
                  <path d={`M${x},${padT + plotH} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${padT + plotH} Z`}
                    fill="rgb(var(--brand))" opacity={hover === null || hover === i ? 1 : 0.45} />
                )}
                {i % every === 0 && (
                  <text x={x + barW / 2} y={height - 8} textAnchor="middle" className="fill-muted text-[11px]">{d.label}</text>
                )}
                {/* hit area wider and taller than the bar */}
                <rect x={padL + i * slot} y={padT} width={slot} height={plotH} fill="transparent"
                  className={onPick ? 'cursor-pointer' : undefined}
                  onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}
                  onClick={() => { setHover(i); onPick?.(d) }} />
              </g>
            )
          })}
        </svg>
      )}
      {h && hover !== null && (
        <div className="pointer-events-none absolute z-10 -translate-x-1/2 whitespace-nowrap rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs shadow-card"
          style={{ left: Math.min(Math.max(padL + hover * slot + slot / 2, 60), width - 60), top: Math.max(0, y(h.value) - 52) }}>
          <div className="font-semibold">{h.label}</div>
          <div className="tabular text-muted">{h.tip ?? format(h.value)}</div>
        </div>
      )}
    </div>
  )
}

/** Horizontal bars for a ranked list (branches, treatments, therapists). */
export function HBars({ items, format, onPick, max: forcedMax }: {
  items: { key: string; label: ReactNode; value: number; hint?: ReactNode }[]
  format: (n: number) => string; onPick?: (key: string) => void; max?: number
}) {
  const max = forcedMax ?? Math.max(1, ...items.map((i) => i.value))
  return (
    <ul className="space-y-2.5">
      {items.map((it) => {
        const body = (
          <>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium">{it.label}</span>
              <span className="tabular shrink-0 font-semibold">{format(it.value)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-raised">
              <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(0, (it.value / max) * 100)}%` }} />
            </div>
            {it.hint && <div className="mt-1 text-xs text-muted">{it.hint}</div>}
          </>
        )
        return (
          <li key={it.key}>
            {onPick ? <button className={cx('block w-full rounded-lg text-left transition hover:opacity-80')} onClick={() => onPick(it.key)}>{body}</button> : body}
          </li>
        )
      })}
    </ul>
  )
}

/** Percentage change badge: up is good for sales, so the arrow says the direction and the colour says good / bad. */
export function Delta({ now, before, goodWhenUp = true }: { now: number; before: number; goodWhenUp?: boolean }) {
  if (!before) return <span className="text-xs text-muted">no earlier data</span>
  const pct = ((now - before) / Math.abs(before)) * 100
  const up = pct >= 0
  const good = up === goodWhenUp
  return (
    <span className={cx('tabular text-xs font-semibold', Math.abs(pct) < 0.5 ? 'text-muted' : good ? 'text-ok' : 'text-danger')}>
      {up ? '▲' : '▼'} {Math.abs(pct).toFixed(Math.abs(pct) < 10 ? 1 : 0)}% <span className="font-normal text-muted">vs previous</span>
    </span>
  )
}
