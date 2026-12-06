// Spa Assistant: ask everyday questions in plain English. Answers come from the
// spa's own records, through the same permission checks as the screens.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Bot, Send, Sparkles } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { AssistantReply } from '../lib/types'
import { Button, Card, PageHeader, Spinner, cx } from '../components/ui'

type Msg = { from: 'me' | 'bot'; text: string; reply?: AssistantReply }

export default function Assistant() {
  const { profile } = useAuth()
  const nav = useNavigate()
  const [msgs, setMsgs] = useState<Msg[]>([])
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [tips, setTips] = useState<string[]>([])
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { void api.ask('').then((r) => setTips(r.suggestions ?? [])).catch(() => undefined) }, [])
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [msgs, busy])

  const send = async (text: string) => {
    const t = text.trim()
    if (!t || busy) return
    setQ('')
    setMsgs((m) => [...m, { from: 'me', text: t }])
    setBusy(true)
    try {
      const r = await api.ask(t)
      setMsgs((m) => [...m, { from: 'bot', text: r.answer, reply: r }])
    } catch (e) {
      setMsgs((m) => [...m, { from: 'bot', text: e instanceof Error ? e.message : 'Something went wrong' }])
    } finally { setBusy(false) }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Spa Assistant" subtitle="Ask about bookings, sales, staff, stock and more. Answers come from your spa's own records." />
      <Card className="flex min-h-[60dvh] flex-col p-0">
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {msgs.length === 0 && (
            <div className="flex flex-col items-center py-8 text-center">
              <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-brand/10 text-brand"><Sparkles className="h-7 w-7" /></div>
              <p className="font-display text-2xl font-semibold">Hello {profile?.full_name.split(' ')[0]}, how can I help?</p>
              <p className="mt-1 max-w-md text-sm text-muted">Try one of these, or type your own question.</p>
            </div>
          )}
          {msgs.map((m, i) => m.from === 'me' ? (
            <div key={i} className="flex justify-end"><div className="max-w-[85%] rounded-2xl rounded-br-md bg-brand px-4 py-2.5 text-sm text-brand-ink">{m.text}</div></div>
          ) : (
            <div key={i} className="flex gap-2.5">
              <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-raised text-brand"><Bot className="h-4 w-4" /></div>
              <div className="min-w-0 max-w-[85%] rounded-2xl rounded-tl-md border border-line bg-surface px-4 py-2.5 text-sm">
                <p>{m.text}</p>
                {m.reply?.items && m.reply.items.length > 0 && (
                  <ul className="mt-2 divide-y divide-line/70">
                    {m.reply.items.map((it, j) => (
                      <li key={j} className="flex justify-between gap-3 py-1.5"><span className="min-w-0 truncate font-medium">{it.label}</span><span className="shrink-0 text-right text-muted">{it.value}</span></li>
                    ))}
                  </ul>
                )}
                {m.reply?.suggestions && (
                  <div className="mt-2 flex flex-wrap gap-1.5">{m.reply.suggestions.map((s) => <button key={s} className="chip border border-line hover:border-brand" onClick={() => void send(s)}>{s}</button>)}</div>
                )}
                {m.reply?.link && <Button size="sm" variant="ghost" className="-ml-2 mt-1" onClick={() => nav(m.reply!.link!)}>Open <ArrowRight className="h-3.5 w-3.5" /></Button>}
              </div>
            </div>
          ))}
          {busy && <Spinner label="Looking it up…" />}
          <div ref={end} />
        </div>
        {tips.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto border-t border-line px-3 py-2">
            {tips.map((s) => <button key={s} className="chip shrink-0 border border-line hover:border-brand" onClick={() => void send(s)}>{s}</button>)}
          </div>
        )}
        <form className="flex gap-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); void send(q) }}>
          <input className="input flex-1" placeholder="Ask a question…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Your question" />
          <button type="submit" className={cx('btn btn-primary !px-4')} disabled={!q.trim() || busy} aria-label="Send"><Send className="h-4 w-4" /></button>
        </form>
      </Card>
      <p className="mt-2 text-center text-xs text-muted">The assistant only shows what your account is allowed to see. It understands common questions; it is not a general chat service.</p>
    </div>
  )
}
