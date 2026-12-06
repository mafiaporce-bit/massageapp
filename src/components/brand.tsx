// Brand pieces of the "Séréna" look: lotus logo, wordmark, and the photo spots
// (SpaArt) that show a real photo when one is set, or soft botanical art.
import type { ReactNode } from 'react'
import { Droplets, Dumbbell, Flower2, Footprints, Hand, HandHeart, Heart, HeartHandshake, PersonStanding, Sparkles, Waves } from 'lucide-react'
import { cx } from './ui'

/** Gold line-art lotus, like the logo in the design. */
export function Lotus({ size = 40, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 44" width={size} height={size * 0.69} className={cx('text-accent', className)} fill="none" stroke="currentColor" strokeWidth={2.1} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M32 4c6 8 7.5 18 0 28-7.5-10-6-20 0-28z" />
      <path d="M29.5 32C20 30.5 14 23 14 12.5c8 1.8 13.6 7.6 15.4 16" />
      <path d="M34.5 32C44 30.5 50 23 50 12.5c-8 1.8-13.6 7.6-15.4 16" />
      <path d="M27 34.5c-10 2.4-19-1.6-23.5-9.5 8.4-2.2 16.4.6 21.8 6.4" />
      <path d="M37 34.5c10 2.4 19-1.6 23.5-9.5-8.4-2.2-16.4.6-21.8 6.4" />
      <path d="M20 40h24" opacity=".55" />
    </svg>
  )
}

/** Business name in spaced capitals with the gold-lined tagline underneath. */
export function Wordmark({ name, tagline, size = 'md', align = 'center' }: { name: string; tagline?: string; size?: 'sm' | 'md' | 'lg'; align?: 'center' | 'left' }) {
  const big = size === 'lg' ? 'text-[46px] md:text-[56px]' : size === 'md' ? 'text-[30px]' : 'text-[21px]'
  return (
    <div className={cx('flex flex-col leading-none', align === 'center' ? 'items-center text-center' : 'items-start')}>
      <div className={cx('font-wordmark font-semibold uppercase text-brand', big)} style={{ letterSpacing: '0.16em', marginRight: '-0.16em' }}>{name}</div>
      {tagline && (
        <div className={cx('mt-1.5 flex items-center gap-2.5 font-sans font-semibold uppercase text-muted', size === 'lg' ? 'text-[13px]' : 'text-[9.5px]')} style={{ letterSpacing: '0.28em' }}>
          {align === 'center' && <span className="h-px w-8 bg-accent/80" />}
          <span className="whitespace-nowrap" style={{ marginRight: '-0.28em' }}>{tagline}</span>
          <span className="h-px w-8 bg-accent/80" />
        </div>
      )}
    </div>
  )
}

/** Logo + name side by side (sidebar, top bar). */
export function BrandLockup({ name, tagline, compact }: { name: string; tagline?: string; compact?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Lotus size={compact ? 30 : 38} className="shrink-0" />
      <div className="min-w-0 leading-none">
        <div className={cx('truncate font-wordmark font-semibold uppercase text-brand', compact ? 'text-[18px]' : 'text-[21px]')} style={{ letterSpacing: '0.14em' }}>{name}</div>
        {!compact && tagline && <div className="mt-1 truncate text-[8.5px] font-semibold uppercase text-muted" style={{ letterSpacing: '0.24em' }}>{tagline}</div>}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------
// Photo spots
// ---------------------------------------------------------------------
type ArtKind = 'room' | 'swedish' | 'deep_tissue' | 'thai' | 'hot_stone' | 'aromatherapy' | 'reflexology' | 'sports' | 'prenatal' | 'couples' | 'express' | 'signature'

const ICONS: Partial<Record<ArtKind, ReactNode>> = {
  swedish: <HandHeart />, deep_tissue: <Hand />, thai: <PersonStanding />, aromatherapy: <Droplets />,
  reflexology: <Footprints />, sports: <Dumbbell />, prenatal: <Heart />, couples: <HeartHandshake />,
  express: <Waves />, signature: <Sparkles />,
}

/** Pick the art for a service from its name and the qualification it needs. */
export function artFor(s: { name: string; required_specialization?: string | null; therapists_required?: number }): ArtKind {
  const n = s.name.toLowerCase()
  if (s.therapists_required === 2 || n.includes('couple')) return 'couples'
  if (n.includes('signature') || n.includes('ritual')) return 'signature'
  if (n.includes('head') || n.includes('neck')) return 'express'
  const k = s.required_specialization as ArtKind | null | undefined
  return k && k in ICONS || k === 'hot_stone' ? (k as ArtKind) : 'swedish'
}

/** A real photo when `src` is set, otherwise soft botanical art for that kind of treatment. */
export function SpaArt({ kind, src, alt, className, children }: { kind: ArtKind; src?: string | null; alt?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cx('relative overflow-hidden', className)} role={src ? undefined : 'img'} aria-label={src ? undefined : alt}>
      {src ? <img src={src} alt={alt ?? ''} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        : kind === 'room' ? <RoomScene /> : <TreatmentArt kind={kind} />}
      {children}
    </div>
  )
}

function Leaves({ flip }: { flip?: boolean }) {
  return (
    <g transform={flip ? 'translate(400 0) scale(-1 1)' : undefined} fill="none" stroke="rgb(var(--accent))" strokeOpacity=".55" strokeWidth="1.4" strokeLinecap="round">
      <path d="M-6 40c40 6 70 30 84 70" />
      <path d="M22 46c-4 14 0 26 14 30 2-14-4-24-14-30z" fill="rgb(var(--accent))" fillOpacity=".08" />
      <path d="M46 62c-6 12-2 24 10 30 4-12-1-23-10-30z" fill="rgb(var(--accent))" fillOpacity=".08" />
      <path d="M62 84c-8 10-6 22 4 30 6-10 4-22-4-30z" fill="rgb(var(--accent))" fillOpacity=".08" />
    </g>
  )
}

function TreatmentArt({ kind }: { kind: ArtKind }) {
  return (
    <div className="absolute inset-0" style={{ background: 'radial-gradient(120% 90% at 30% 20%, rgb(var(--surface)) 0%, rgb(var(--raised)) 55%, rgb(var(--brand-soft)) 100%)' }}>
      <svg viewBox="0 0 400 300" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden>
        <Leaves />
        <g transform="translate(0 150)"><Leaves flip /></g>
        <circle cx="200" cy="150" r="78" fill="rgb(var(--accent))" fillOpacity=".09" />
        <circle cx="200" cy="150" r="78" fill="none" stroke="rgb(var(--accent))" strokeOpacity=".35" strokeWidth="1.2" />
        {kind === 'hot_stone' && (
          <g>
            <ellipse cx="200" cy="186" rx="56" ry="15" fill="rgb(var(--ink))" fillOpacity=".78" />
            <ellipse cx="198" cy="160" rx="44" ry="13" fill="rgb(var(--ink))" fillOpacity=".7" />
            <ellipse cx="202" cy="137" rx="31" ry="10" fill="rgb(var(--ink))" fillOpacity=".62" />
            <ellipse cx="196" cy="133" rx="14" ry="3" fill="#fff" fillOpacity=".25" />
          </g>
        )}
      </svg>
      {kind !== 'hot_stone' && (
        <div className="absolute inset-0 flex items-center justify-center text-brand [&>svg]:h-[34%] [&>svg]:w-[34%] [&>svg]:stroke-[1.1]">{ICONS[kind] ?? <Flower2 />}</div>
      )}
    </div>
  )
}

/** Hero illustration: a calm treatment room, warm afternoon light. */
function RoomScene() {
  return (
    <svg viewBox="0 0 640 360" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <linearGradient id="wall" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#efe4d1" /><stop offset=".6" stopColor="#d9c6a8" /><stop offset="1" stopColor="#b89a72" /></linearGradient>
        <linearGradient id="ray" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fff6e0" stopOpacity=".75" /><stop offset="1" stopColor="#fff6e0" stopOpacity="0" /></linearGradient>
        <linearGradient id="linen" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3ece0" /><stop offset="1" stopColor="#d7c7ad" /></linearGradient>
        <radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stopColor="#ffd98a" stopOpacity=".9" /><stop offset="1" stopColor="#ffd98a" stopOpacity="0" /></radialGradient>
      </defs>
      <rect width="640" height="360" fill="url(#wall)" />
      {/* window with bamboo slats */}
      <rect x="0" y="0" width="230" height="300" fill="#f8efd9" opacity=".75" />
      {Array.from({ length: 9 }, (_, i) => <rect key={i} x={i * 26} y="0" width="6" height="300" fill="#8a7a55" opacity=".35" />)}
      <path d="M0 0L230 0L420 360L120 360Z" fill="url(#ray)" />
      {/* plant */}
      <g fill="#4f6b45" opacity=".9">
        <path d="M60 300c-10-60 0-120 30-170-6 60-10 120-12 170z" />
        <path d="M84 300c4-50 26-96 62-126-22 44-36 86-44 126z" />
        <path d="M40 300c-20-40-28-80-24-124 16 40 26 82 30 124z" />
      </g>
      {/* shelf, candles, bottles */}
      <rect x="430" y="190" width="210" height="16" rx="3" fill="#5a3e26" />
      <rect x="440" y="206" width="200" height="154" fill="#6b4a2e" />
      {[468, 500].map((x, i) => (
        <g key={x}><circle cx={x + 9} cy={158 + i * 6} r="26" fill="url(#glow)" /><rect x={x} y={160 + i * 6} width="18" height={30 - i * 6} rx="2" fill="#f6efe2" /><path d={`M${x + 9} ${150 + i * 6}c4 4 4 8 0 10-4-2-4-6 0-10z`} fill="#ffcf6a" /></g>
      ))}
      <rect x="548" y="150" width="16" height="40" rx="4" fill="#7a4a1c" opacity=".9" /><rect x="552" y="140" width="8" height="12" fill="#2b2b2b" />
      <rect x="574" y="160" width="14" height="30" rx="4" fill="#8a5420" opacity=".9" /><rect x="577" y="151" width="8" height="10" fill="#2b2b2b" />
      <path d="M596 190c-6-40 14-70 30-84-8 30-12 60-14 84z" fill="#5b7a4e" />
      {/* bed */}
      <path d="M120 262h420a18 18 0 0 1 18 18v80H102v-80a18 18 0 0 1 18-18z" fill="url(#linen)" />
      <path d="M300 262h120l20 98H290z" fill="#4c6648" />
      <path d="M300 262h120l4 18H300z" fill="#5d7a57" />
      {/* rolled towel + flower */}
      <g transform="translate(236 214)">
        <rect x="0" y="0" width="120" height="48" rx="24" fill="#efe6d6" />
        <ellipse cx="120" cy="24" rx="14" ry="24" fill="#e2d6c1" />
        <path d="M120 24m-9 0a9 13 0 1 0 18 0a9 13 0 1 0 -18 0" fill="none" stroke="#c9b99c" strokeWidth="2" />
        {[0, 72, 144, 216, 288].map((a) => <ellipse key={a} cx="60" cy="-2" rx="6" ry="11" fill="#fffaf2" transform={`rotate(${a} 60 8)`} />)}
        <circle cx="60" cy="8" r="4" fill="#f2c34e" />
      </g>
      <rect width="640" height="360" fill="rgb(var(--deep))" opacity=".06" />
    </svg>
  )
}
