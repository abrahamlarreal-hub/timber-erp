import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ShoppingBag, ArrowLeft, PackageCheck, CheckCircle2, XCircle, Receipt as ReceiptIcon, Undo2, Split } from 'lucide-react'
import { useEffect, useState } from 'react'
import { supabase, sel, rpc } from '../lib/supabase'
import { useInventory, useAction, useItems, usePolicy, useLocations } from '../lib/hooks'
import { money, fmtDate, fmtDateTime, qty, pct, addDays, isoDate } from '../lib/format'
import { PICKUP_SLOTS, fmtTime } from '../lib/pickup'
import { Button, Card, PageHeader, Table, StatusBadge, Spinner, Badge, Select, Timeline, Modal, Input } from '../components/ui.jsx'
import { Link } from 'react-router-dom'
import { useOrder, ReceiptModal } from '../components/Receipt.jsx'
import PickupCheckout from '../components/PickupCheckout.jsx'

export default function SalesOrderDetail() {
  const { id } = useParams()
  const nav = useNavigate()
  const { data: o, isLoading } = useOrder(Number(id))
  const inv = useInventory().data || []
  const [receipt, setReceipt] = useState(null)
  const [checkout, setCheckout] = useState(false)
  const [orderMissing, setOrderMissing] = useState(false)
  const returns = useQuery({ enabled: !!o, queryKey: ['returns_for', id], queryFn: () => sel(supabase.from('returns').select('*, lines:return_lines(*, item:items(name))').eq('sales_order_id', id)) })
  const shortLines = (o?.status === 'Placed' ? o.lines : []).filter((l) => Number(inv.find((r) => r.item_id === l.item_id && r.location_id === o.location_id)?.qty || 0) < Number(l.qty))
  const etas = useQuery({
    enabled: shortLines.length > 0,
    queryKey: ['eta', id, shortLines.map((l) => l.id).join()],
    queryFn: async () => Object.fromEntries(await Promise.all(shortLines.map(async (l) => [l.id, await rpc('est_available_date', { p_item: l.item_id, p_qty: Number(l.qty) })]))),
  })
  const isPickup = o && (o.source === 'WEB' || o.payment_method === 'Pay at pickup' || Number(o.prepaid_amount) > 0)
  const fulfill = useAction(() => rpc('fulfill_sales_order', { p_id: o.id }), { success: 'Fulfilled — inventory relieved, revenue & COGS recorded' })
  const shipPartial = useAction(() => rpc('ship_available', { p_id: o.id }), { success: (r) => `Shipped what was in stock — remainder backordered on ${r.backorder_number}`, onSuccess: () => {} })
  const related = useQuery({ enabled: !!o, queryKey: ['related', id, o?.backorder_of], queryFn: () => sel(supabase.from('sales_orders').select('id, number, status').or(`backorder_of.eq.${id}${o?.backorder_of ? `,id.eq.${o.backorder_of}` : ''}`)) })
  const close = useAction(() => rpc('close_sales_order', { p_id: o.id }), { success: 'Order closed — payment recorded' })
  const cancel = useAction(() => rpc('cancel_sales_order', { p_id: o.id, p_reason: 'Cancelled by staff' }), { success: 'Order cancelled' })
  const setTime = useAction((t) => rpc('set_pickup_time', { p_order: o.id, p_time: t || null }), { success: 'Pickup time updated' })
  if (isLoading || !o) return <Spinner />
  const margin = o.cogs && o.subtotal ? ((o.subtotal - o.discount - o.cogs) / (o.subtotal - o.discount)) * 100 : null
  return (
    <>
      <button onClick={() => nav(-1)} className="mb-3 flex items-center gap-1 text-sm text-stone-500 hover:text-stone-800"><ArrowLeft className="h-4 w-4" />Back</button>
      <PageHeader title={<span className="flex items-center gap-3">{o.number} <StatusBadge status={o.status} /></span>}
        subtitle={`${o.customer?.name || 'Walk-in customer'} · ${o.location?.name} · ${o.source === 'WEB' ? 'Customer portal pickup order' : o.source}`}
        actions={<>
          {o.status === 'Placed' && isPickup && <Button variant="success" disabled={shortLines.length > 0} title={shortLines.length ? 'Not enough stock to hand this order over yet' : ''} onClick={() => setCheckout(true)}><PackageCheck className="h-4 w-4" />{shortLines.length ? 'Not ready — waiting on stock' : 'Customer is here — check out pickup'}</Button>}
          {o.status === 'Placed' && shortLines.length === 0 && <Button variant={(o.source === 'WEB' || o.payment_method === 'Pay at pickup' || Number(o.prepaid_amount) > 0) ? 'secondary' : 'success'} loading={fulfill.isPending} onClick={() => fulfill.mutate()}><PackageCheck className="h-4 w-4" />Fulfill (ship / pick up)</Button>}
          {o.status === 'Placed' && shortLines.length > 0 && <Button variant="primary" onClick={() => setOrderMissing(true)}><ShoppingBag className="h-4 w-4" />Order the missing items</Button>}
          {o.status === 'Placed' && shortLines.length > 0 && !isPickup && <Button variant="secondary" loading={shipPartial.isPending} onClick={() => confirm('Split this order? What is in stock ships on a new order now; this order keeps the missing items as a backorder and cannot be completed until they arrive.') && shipPartial.mutate()}><Split className="h-4 w-4" />Split: ship what's in stock</Button>}
          {o.status === 'Fulfilled' && <Button variant="success" loading={close.isPending} onClick={() => close.mutate()}><CheckCircle2 className="h-4 w-4" />Record payment & close</Button>}
          {o.status === 'Placed' && <Button variant="secondary" loading={cancel.isPending} onClick={() => confirm('Cancel this order?') && cancel.mutate()}><XCircle className="h-4 w-4" />Cancel</Button>}
          {['Fulfilled', 'Closed'].includes(o.status) && <Button variant="secondary" onClick={() => nav(`/returns?order=${o.id}`)}><Undo2 className="h-4 w-4" />Return / exchange</Button>}
          {['Fulfilled', 'Closed'].includes(o.status) && <Button variant="secondary" onClick={() => setReceipt(o.id)}><ReceiptIcon className="h-4 w-4" />Receipt</Button>}
        </>} />
      <Card className="mb-4" title="Order lifecycle">
        <Timeline steps={o.status === 'Cancelled' ? [
          { label: 'Sales Order Placed', date: fmtDate(o.order_date), done: true, posting: Number(o.prepaid_amount) > 0 ? 'Cash ▲ · Customer deposit ▲ (prepaid)' : null },
          { label: 'Cancelled', date: fmtDateTime(o.closed_at), done: true, posting: Number(o.prepaid_amount) > 0 ? 'Prepayment refunded' : 'Nothing was posted' },
        ] : [
          { label: o.source === 'POS' ? 'POS sale started' : 'Sales Order Placed', date: fmtDate(o.order_date), done: true, posting: Number(o.prepaid_amount) > 0 ? `Cash ▲ ${money(o.prepaid_amount)} · Customer deposit ▲ (prepaid)` : null },
          { label: isPickup ? 'Picked up (Fulfilled)' : 'Fulfilled', date: o.fulfilled_at ? fmtDateTime(o.fulfilled_at) : null, done: !!o.fulfilled_at, current: o.status === 'Placed', posting: o.fulfilled_at ? `Revenue ▲ ${money(Number(o.subtotal) - Number(o.discount))} · Tax ▲ ${money(o.tax)} · COGS ▲ · Inventory ▼` : null },
          { label: 'Paid & Closed', date: o.closed_at ? fmtDateTime(o.closed_at) : null, done: o.status === 'Closed', current: o.status === 'Fulfilled', posting: o.status === 'Closed' ? (o.source === 'POS' ? `Cash ▲ ${money(o.total)} at the register` : `Cash ▲ · Receivables ▼ ${money(o.total)}`) : o.status === 'Fulfilled' ? `Receivables: customer owes ${money(o.total)}` : null },
        ]} />
        <div className="mt-2 text-right text-xs"><Link className="font-medium text-brand-700 hover:underline" to={`/financials?tab=activity&q=${o.number}`}>See financial postings for {o.number} →</Link></div>
      </Card>
      {o.status === 'Placed' && shortLines.length > 0 && (
        <div className="mb-4 flex gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div><b>This order can't be {isPickup ? 'picked up' : 'fulfilled'} or completed yet</b> — not enough in stock at {o.location?.name}:{' '}
            {shortLines.map((l) => `${l.item.name} (need ${qty(l.qty)}, have ${qty(Number(inv.find((r) => r.item_id === l.item_id && r.location_id === o.location_id)?.qty || 0))})`).join(', ')}.
            {' '}It stays open (the customer's order is kept) until stock arrives or is transferred in.</div>
        </div>
      )}
      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2" title="Lines" padded={false}>
          <Table rows={o.lines} columns={[
            { label: 'Item', render: (l) => <div><div className="font-medium">{l.item.name}</div><div className="text-xs text-stone-500">{l.item.sku}</div></div> },
            { label: 'Qty', num: true, render: (l) => qty(l.qty) },
            { label: 'Price', num: true, render: (l) => money(l.unit_price) },
            { label: 'Disc', num: true, render: (l) => (Number(l.discount_pct) ? pct(l.discount_pct, 0) : '') },
            { label: 'Net', num: true, render: (l) => money(l.net_amount) },
            { label: 'Unit cost', num: true, render: (l) => (l.unit_cost ? money(l.unit_cost) : '—') },
            { label: 'Availability', render: (l) => {
              if (o.status !== 'Placed') return Number(l.qty_returned) ? <Badge color="amber">{qty(l.qty_returned)} returned</Badge> : <Badge color="green">Shipped</Badge>
              const have = Number(inv.find((r) => r.item_id === l.item_id && r.location_id === o.location_id)?.qty || 0)
              if (have >= Number(l.qty)) return <Badge color="green">In stock ({qty(have)})</Badge>
              return <div><Badge color="red">Backordered — {qty(Number(l.qty) - have)} short</Badge><div className="mt-0.5 text-xs text-stone-500">Est. available {etas.data?.[l.id] ? fmtDate(etas.data[l.id]) : '…'}</div></div>
            } },
          ]} />
        </Card>
        <Card title="Summary">
          <dl className="space-y-1.5 text-sm">
            {o.source !== 'POS' && <div className="mb-2 flex justify-between"><dt className="text-stone-500">Payment</dt><dd>{Number(o.prepaid_amount) > 0 ? <Badge color="green">Prepaid online {money(o.prepaid_amount)}</Badge> : o.status === 'Closed' ? <Badge color="green">Paid — {o.payment_method}</Badge> : o.status === 'Cancelled' ? '—' : <Badge color="amber">{o.payment_method === 'Pay at pickup' ? 'Pay at pickup' : 'Due on invoice'} {money(o.total)}</Badge>}</dd></div>}
            {[['Ordered', fmtDateTime(o.order_date)], ['Requested / due', fmtDate(o.due_date)], ['Fulfilled', fmtDateTime(o.fulfilled_at)], ['Closed', fmtDateTime(o.closed_at)], ['Entered by', o.created_by_name]].map(([k, v]) => (
              <div key={k} className="flex justify-between"><dt className="text-stone-500">{k}</dt><dd>{v}</dd></div>))}
            {(o.status === 'Placed' || o.pickup_time) && <div className="flex items-center justify-between gap-2"><dt className="text-stone-500">Pickup time</dt><dd>{o.status === 'Placed'
              ? <Select className="w-32 py-0.5 text-sm" placeholder="Any time" value={o.pickup_time ? o.pickup_time.slice(0, 5) : ''} onChange={(e) => setTime.mutate(e.target.value)} options={PICKUP_SLOTS} />
              : fmtTime(o.pickup_time)}</dd></div>}
            {(o.receipt_email || o.receipt_phone) && <div className="flex justify-between"><dt className="text-stone-500">Receipt sent to</dt><dd className="text-right text-xs">{[o.receipt_email, o.receipt_phone].filter(Boolean).join(' · ')}</dd></div>}
            <div className="my-2 border-t" />
            <div className="flex justify-between"><dt className="text-stone-500">Subtotal</dt><dd>{money(o.subtotal)}</dd></div>
            <div className="flex justify-between"><dt className="text-stone-500">Discounts</dt><dd>−{money(o.discount)}</dd></div>
            <div className="flex justify-between"><dt className="text-stone-500">Sales tax</dt><dd>{money(o.tax)}</dd></div>
            <div className="flex justify-between font-semibold"><dt>Total</dt><dd>{money(o.total)}</dd></div>
            {Number(o.cogs) > 0 && <><div className="flex justify-between"><dt className="text-stone-500">Cost of goods sold</dt><dd>{money(o.cogs)}</dd></div>
              <div className="flex justify-between"><dt className="text-stone-500">Gross margin</dt><dd>{pct(margin)}</dd></div></>}
          </dl>
          {o.promo_code && <p className="mt-3 text-xs">Promo code <Badge color="green">{o.promo_code.toUpperCase()}</Badge> applied</p>}
          {o.notes && <p className="mt-3 rounded-lg bg-stone-50 p-2 text-xs text-stone-600">{o.notes}</p>}
          {related.data?.length > 0 && <div className="mt-3 text-xs"><div className="label">Linked orders</div>{related.data.map((r) => (
            <button key={r.id} onClick={() => nav(`/sales/${r.id}`)} className="mr-2 text-brand-700 hover:underline">{r.number} ({r.id === o.backorder_of ? 'original' : 'backorder'}, {r.status})</button>))}</div>}
        </Card>
      </div>
      {returns.data?.length > 0 && (
        <Card className="mt-5" title="Returns & exchanges on this order" padded={false}>
          <Table rows={returns.data} columns={[
            { label: 'RMA', key: 'number' }, { label: 'Type', render: (r) => <StatusBadge status={r.kind} /> },
            { label: 'Date', render: (r) => fmtDate(r.ts) },
            { label: 'Items', render: (r) => r.lines.map((l) => `${qty(l.qty)}× ${l.item.name} (${l.reason_code}, ${l.disposition})`).join('; ') },
            { label: 'Refund', num: true, render: (r) => money(r.refund_amount) },
          ]} />
        </Card>
      )}
      <ReceiptModal id={receipt} onClose={() => setReceipt(null)} />
      {orderMissing && <OrderMissing o={o} lines={shortLines} inv={inv} onClose={() => setOrderMissing(false)} />}
      {checkout && <PickupCheckout orderId={o.id} onClose={() => setCheckout(false)} />}
    </>
  )
}

// Backordered lines on this order → purchase orders (bought items) or production orders (made items), in one click
function OrderMissing({ o, lines, inv, onClose }) {
  const items = useItems().data || []
  const policy = usePolicy().data || []
  const locs = useLocations().data || []
  const nav = useNavigate()
  const stockAt = (id, loc) => Number(inv.find((r) => r.item_id === id && r.location_id === loc)?.qty || 0)
  const rows = lines.map((l) => {
    const it = items.find((i) => i.id === l.item_id) || {}; const p = policy.find((x) => x.item_id === l.item_id) || {}
    const need = Number(l.qty) - stockAt(l.item_id, o.location_id)
    const elsewhere = locs.filter((x) => x.id !== o.location_id && x.kind !== 'quarantine').map((x) => [x, stockAt(l.item_id, x.id)]).filter(([, q]) => q > 0)
    const onOrder = Number(p.on_order || 0)
    const suggest = Math.max(0, need - onOrder) > 0 ? Math.max(Math.ceil(need - onOrder), Number(it.min_order_qty || 1)) : 0
    return { l, it, p, need, elsewhere, onOrder, suggest }
  })
  const [qtys, setQtys] = useState({})
  const ready = items.length > 0 && policy.length > 0
  useEffect(() => { if (ready) setQtys(Object.fromEntries(rows.map((r) => [r.l.item_id, r.suggest]))) }, [ready]) // eslint-disable-line
  const go = useAction(() => rpc('create_suggested_orders', { p_source: `Backorder ${o.number}`,
    p_lines: rows.filter((r) => Number(qtys[r.l.item_id]) > 0).map((r) => ({ item_id: r.l.item_id, qty: Number(qtys[r.l.item_id]), need_date: o.due_date })) }),
  { success: (r) => `Created ${[...(r.purchase_orders || []), ...(r.production_orders || [])].join(', ')} for ${o.number}`, onSuccess: onClose })
  return (
    <Modal open onClose={onClose} title={`Order the missing items for ${o.number}`} size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!rows.some((r) => Number(qtys[r.l.item_id]) > 0)} loading={go.isPending} onClick={() => go.mutate()}><ShoppingBag className="h-4 w-4" />Create orders</Button></>}>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs uppercase text-stone-500"><th className="py-1">Item</th><th className="text-right">Short here</th><th className="text-right">Already on order</th><th>Order from</th><th className="text-right">Qty to order</th></tr></thead>
        <tbody className="divide-y divide-stone-100">{rows.map((r) => (
          <tr key={r.l.item_id}>
            <td className="py-2"><div className="font-medium">{r.it.name}</div>
              {r.elsewhere.length > 0 && <div className="text-[11px] text-amber-700">In stock elsewhere: {r.elsewhere.map(([x, q]) => `${qty(q)} at ${x.name}`).join(', ')} — a transfer (Inventory → Transfer) may be faster</div>}</td>
            <td className="text-right font-semibold text-red-700">{qty(r.need)} {r.it.uom}</td>
            <td className="text-right">{r.onOrder > 0 ? <span>{qty(r.onOrder)} <span className="block text-[11px] text-stone-500">arriving {fmtDate(r.p.next_expected)}</span></span> : '—'}</td>
            <td className="text-xs">{r.p.is_made ? 'Build — production order (Orem Workshop)' : `${r.it.supplier?.name || 'supplier'} · ${r.it.lead_time_days}d → arrives ~${fmtDate(addDays(isoDate(), Number(r.it.lead_time_days || 0)))}`}</td>
            <td className="text-right"><Input type="number" min="0" className="ml-auto w-24 py-1 text-right" value={qtys[r.l.item_id] ?? ''} onChange={(e) => setQtys({ ...qtys, [r.l.item_id]: e.target.value })} /></td>
          </tr>))}</tbody>
      </table>
      {ready && rows.every((r) => r.suggest === 0) && <div className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Everything missing is already on order (see “Already on order”), so nothing new is needed. You can still enter a quantity to order extra.</div>}
      <p className="mt-3 text-xs text-stone-500">Suggested quantity = what's short at {o.location?.name} − what's already on order (rounded up to the supplier's minimum order). Orders are tagged “Backorder {o.number}” and dated for the order's due date ({fmtDate(o.due_date)}). Bought items become a sent PO; made items become a planned production order. Once the stock arrives, this order can be fulfilled.</p>
    </Modal>
  )
}
