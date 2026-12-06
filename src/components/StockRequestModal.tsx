// Therapists, receptionists and managers ask for supplies or report damaged /
// missing things. The branch manager gets a notification and decides.
import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { useLoad } from '../lib/hooks'
import { qty } from '../lib/format'
import { ActionButton, Button, Field, Modal } from './ui'

export function StockRequestModal({ open, onClose, branchId, onDone, initialKind = 'supply' }: {
  open: boolean; onClose: () => void; branchId: string; onDone?: () => void; initialKind?: 'supply' | 'damage' | 'missing'
}) {
  const [kind, setKind] = useState<string>(initialKind)
  const [itemId, setItemId] = useState('')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const stock = useLoad(() => (open ? api.stock(branchId) : Promise.resolve([])), [open, branchId])
  useEffect(() => { if (open) { setKind(initialKind); setItemId(''); setAmount(''); setNote('') } }, [open, initialKind])
  const row = stock.data?.find((s) => s.item_id === itemId)

  const send = async () => {
    await api.submitStockRequest(kind, itemId || null, kind === 'supply' ? Number(amount) || null : null, note.trim() || null)
    onDone?.(); onClose()
  }
  return (
    <Modal open={open} onClose={onClose} title={kind === 'supply' ? 'Request supplies' : kind === 'damage' ? 'Report damaged equipment' : 'Report missing supplies'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><ActionButton variant="primary" onAction={send} done="Sent to your manager">Send</ActionButton></>}>
      <div className="space-y-3">
        <Field label="Type">
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
            <option value="supply">I need supplies</option>
            <option value="damage">Something is damaged</option>
            <option value="missing">Something is missing</option>
          </select>
        </Field>
        <Field label={kind === 'supply' ? 'Item' : 'Item (optional)'} hint={row ? `In stock: ${qty(row.quantity)} ${row.item.unit}` : undefined}>
          <select className="input" value={itemId} onChange={(e) => setItemId(e.target.value)}>
            <option value="">{kind === 'supply' ? 'Choose an item…' : 'Not a stock item / not sure'}</option>
            {(stock.data ?? []).map((s) => <option key={s.item_id} value={s.item_id}>{s.item.name}</option>)}
          </select>
        </Field>
        {kind === 'supply' && (
          <Field label={`How much${row ? ` (${row.item.unit})` : ''}`}>
            <input className="input" type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        )}
        <Field label={kind === 'supply' ? 'Note (optional)' : 'What happened?'}>
          <textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder={kind === 'damage' ? 'e.g. Towel warmer in Room 2 is not heating' : ''} />
        </Field>
      </div>
    </Modal>
  )
}
