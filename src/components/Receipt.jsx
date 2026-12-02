import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Printer, Mail, MessageSquare } from 'lucide-react'
import { supabase, sel, rpc } from '../lib/supabase'
import { money, fmtDateTime, fmtDate, qty } from '../lib/format'
import { fmtTime } from '../lib/pickup'
import { useAction } from '../lib/hooks'
import { Button, Modal, Spinner, Input } from './ui.jsx'
import { BarcodeSvg } from './Barcode.jsx'

export function useOrder(id) {
  return useQuery({
    enabled: !!id,
    queryKey: ['order', id],
    queryFn: async () => {
      const o = await sel(supabase.from('sales_orders').select('*, customer:customers(*), location:locations(*), lines:sales_order_lines(*, item:items(sku,name,barcode,uom,category,image_url))').eq('id', id).single())
      o.lines.sort((a, b) => a.id - b.id)
      return o
    },
  })
}

export function ReceiptBody({ o }) {
  return (
    <div id="receipt" className="mx-auto max-w-xs font-mono text-[12px] leading-snug text-stone-900">
      <div className="text-center">
        <div className="text-sm font-bold">TIMPANOGOS TIMBER CO.</div>
        <div>{o.location?.name}</div><div>{o.location?.address}</div>
        <div className="mt-1">{fmtDateTime(o.fulfilled_at || o.order_date)}</div>
        <div>{o.number} · Cashier: {o.created_by_name}</div>
        {o.customer && <div>Customer: {o.customer.name}</div>}
        {o.status === 'Placed' && <div className="font-bold">PICKUP {fmtDate(o.due_date)}{o.pickup_time ? ` at ${fmtTime(o.pickup_time)}` : ''}</div>}
      </div>
      <div className="my-2 border-t border-dashed border-stone-400" />
      {o.lines.map((l) => (
        <div key={l.id} className="mb-1">
          <div className="flex justify-between"><span className="truncate pr-2">{l.item.name}</span><span>{money(l.qty * l.unit_price)}</span></div>
          <div className="flex justify-between text-stone-500"><span>{qty(l.qty)} @ {money(l.unit_price)}{Number(l.discount_pct) > 0 && ` −${Number(l.discount_pct)}%`}</span>{Number(l.qty_returned) > 0 && <span>returned {qty(l.qty_returned)}</span>}</div>
        </div>
      ))}
      <div className="my-2 border-t border-dashed border-stone-400" />
      <div className="flex justify-between"><span>Subtotal</span><span>{money(o.subtotal)}</span></div>
      {Number(o.discount) > 0 && <div className="flex justify-between"><span>Discounts</span><span>−{money(o.discount)}</span></div>}
      <div className="flex justify-between"><span>{o.tax_exempt ? `Sales tax — EXEMPT${o.customer?.tax_exempt_id ? ` (${o.customer.tax_exempt_id})` : ''}` : 'Sales tax'}</span><span>{money(o.tax)}</span></div>
      <div className="flex justify-between text-sm font-bold"><span>TOTAL</span><span>{money(o.total)}</span></div>
      {Number(o.store_credit_applied) > 0 && <div className="flex justify-between"><span>Store credit</span><span>−{money(o.store_credit_applied)}</span></div>}
      <div className="flex justify-between"><span>Paid ({o.payment_method || '—'})</span><span>{money(o.total - Number(o.store_credit_applied || 0))}</span></div>
      <div className="mt-2 flex justify-center"><BarcodeSvg value={o.number} height={34} width={1.3} fontSize={10} /></div>
      <div className="mt-1 text-center">Returns within 30 days with receipt.<br />Thank you for supporting local craft!</div>
    </div>
  )
}

// Plain-text receipt for e-mail / text message (includes the order number to scan or type for returns)
export function receiptText(o) {
  const lines = o.lines.map((l) => `${qty(l.qty)} x ${l.item.name}  ${money(l.qty * l.unit_price * (1 - Number(l.discount_pct || 0) / 100))}`)
  return [`Timpanogos Timber Co. — receipt ${o.number}`, `${o.location?.name || ''} · ${fmtDateTime(o.fulfilled_at || o.order_date)}`,
    ...(o.status === 'Placed' ? [`Pickup: ${fmtDate(o.due_date)}${o.pickup_time ? ' at ' + fmtTime(o.pickup_time) : ''}`] : []),
    '', ...lines, '', `Subtotal ${money(o.subtotal)}`, ...(Number(o.discount) > 0 ? [`Discounts -${money(o.discount)}`] : []),
    `Tax ${money(o.tax)}`, `TOTAL ${money(o.total)}`, '', `Returns within 30 days — show receipt number ${o.number} or give this e-mail/phone at the counter.`].join('\n')
}

function SendReceipt({ o }) {
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  useEffect(() => { setEmail(o.receipt_email || o.customer?.email || ''); setPhone(o.receipt_phone || o.customer?.phone || '') }, [o.id]) // eslint-disable-line
  const send = useAction(async (via) => {
    await rpc('set_receipt_contact', { p_order: o.id, p_email: via === 'email' ? email : null, p_phone: via === 'sms' ? phone : null })
    const body = encodeURIComponent(receiptText(o))
    window.location.href = via === 'email'
      ? `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent('Your Timpanogos Timber receipt ' + o.number)}&body=${body}`
      : `sms:${phone.replace(/[^0-9+]/g, '')}?&body=${body}`
  }, { success: (_, via) => (via === 'email' ? 'Receipt saved to the order — your e-mail app is opening' : 'Receipt saved to the order — your messages app is opening') })
  return (
    <div className="no-print mt-4 space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3">
      <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">Send a digital receipt</div>
      <div className="flex gap-2"><Input type="email" placeholder="customer@email.com" value={email} onChange={(e) => setEmail(e.target.value)} className="py-1" />
        <Button size="sm" variant="secondary" disabled={!email.includes('@')} loading={send.isPending} onClick={() => send.mutate('email')}><Mail className="h-4 w-4" />Email</Button></div>
      <div className="flex gap-2"><Input type="tel" placeholder="(801) 555-0123" value={phone} onChange={(e) => setPhone(e.target.value)} className="py-1" />
        <Button size="sm" variant="secondary" disabled={phone.replace(/\D/g, '').length < 7} loading={send.isPending} onClick={() => send.mutate('sms')}><MessageSquare className="h-4 w-4" />Text</Button></div>
      <p className="text-[11px] text-stone-500">The e-mail/phone is saved on the order, so Returns can find this sale by it even without the paper receipt.</p>
    </div>
  )
}

export function ReceiptModal({ id, onClose, confirm }) {
  const { data: o, isLoading } = useOrder(id)
  const print = () => {
    const w = window.open('', 'receipt', 'width=420,height=700')
    w.document.write(`<html><head><title>${o.number}</title><style>body{font-family:ui-monospace,monospace;font-size:12px;margin:16px} .flex{display:flex;justify-content:space-between} .text-center{text-align:center}</style></head><body>${document.getElementById('receipt').innerHTML}</body></html>`)
    w.document.close(); w.focus(); w.print()
  }
  return (
    <Modal open={!!id} onClose={onClose} title="Receipt" footer={<><Button variant="secondary" onClick={onClose}>Close</Button><Button onClick={print} disabled={!o}><Printer className="h-4 w-4" />Print</Button></>}>
      {isLoading || !o ? <Spinner /> : <>
        {confirm && <div className="no-print mb-3 rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-xs">
          <div className="text-sm font-semibold">✅ Sale {o.number} posted</div>
          <div className="mt-1">Inventory at {o.location?.name}: {o.lines.map((l) => <span key={l.id}>{l.item.name} −{qty(l.qty)} <Link className="text-brand-700 underline" to={`/inventory?item=${l.item_id}`} onClick={onClose}>movement</Link>; </span>)}</div>
          <div className="mt-0.5">Revenue {money(Number(o.subtotal) - Number(o.discount))} · sales tax {money(o.tax)} · {Number(o.store_credit_applied) > 0 ? `store credit ${money(o.store_credit_applied)} + ` : ''}{o.payment_method} {money(o.total - Number(o.store_credit_applied || 0))} · COGS at weighted-average cost</div>
          <Link className="mt-1 inline-block font-medium text-brand-700 hover:underline" to={`/financials?tab=activity&q=${o.number}`} onClick={onClose}>Verify in Financial Activity →</Link>
        </div>}
        <ReceiptBody o={o} /><SendReceipt o={o} /></>}
    </Modal>
  )
}
