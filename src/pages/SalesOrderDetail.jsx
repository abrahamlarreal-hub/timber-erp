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
  // same definition as the Backorder tab: stock at this order's location after earlier-due orders there take their share
  const boAll = useQuery({ enabled: o?.status === 'Placed', queryKey: ['backorders'], queryFn: () => rpc('backorder_list').then((rs) => rs.map((r, i) => ({ ...r, _k: i }))) }).data || []
  const boMine = boAll.filter((b) => b.order_id === o?.id)
  const shortLines = (o?.status === 'Placed' ? o.lines : []).filter((l) => boMine.some((b) => b.so_line_id === l.id))
  const shortQty = (l) => Number(boMine.find((b) => b.so_line_id === l.id)?.short || 0)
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
  const setExempt = useAction((v) => rpc('set_tax_exempt', { p_order: o.id, p_exempt: v }), { success: (_, v) => (v ? 'Order marked tax exempt — tax removed' : 'Sales tax added back') })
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
              const b = boMine.find((x) => x.so_line_id === l.id)
              if (!b) return <Badge color="green">In stock ({qty(have)} here)</Badge>
              return <div><Badge color="red">Backordered — {qty(b.short)} short</Badge>
                <div className="mt-0.5 text-xs text-stone-500">{have > 0 && Number(b.short) < Number(l.qty) ? `${qty(have)} here, some promised to earlier orders · ` : ''}Est. available {fmtDate(b.eta)}</div>
                {Number(b.spare_elsewhere) > 0 && <div className="text-xs text-emerald-700">{qty(b.spare_elsewhere)} spare at other locations — use Order the missing items to transfer</div>}</div>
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
            <div className="flex items-center justify-between"><dt className="text-stone-500">Sales tax {o.status === 'Placed' && !(Number(o.prepaid_amount) > 0)
              ? <label className="ml-2 inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={!!o.tax_exempt} onChange={(e) => setExempt.mutate(e.target.checked)} />exempt</label>
              : o.tax_exempt ? <Badge color="blue">exempt</Badge> : null}</dt><dd>{money(o.tax)}</dd></div>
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
      {orderMissing && <OrderMissing o={o} onClose={() => setOrderMissing(false)} />}
      {checkout && <PickupCheckout orderId={o.id} onClose={() => setCheckout(false)} />}
    </>
  )
}

// Backordered lines on this order → transfer spare stock from other locations to this order's location first;
// whatever is still missing becomes a purchase order (delivered here) or a production order (built for here)
function OrderMissing({ o, onClose }) {
  const { data: plan } = useQuery({ queryKey: ['plan_missing', o.id], queryFn: () => rpc('plan_order_missing', { p_order: o.id }) })
  const [make, setMake] = useState({})
  useEffect(() => { if (plan) setMake(Object.fromEntries(plan.lines.map((l) => [l.item_id, l.make_qty]))) }, [plan])
  const [done, setDone] = useState(null)
  const go = useAction(() => rpc('replenish_locations', { p_source: `Backorder ${o.number}`, p_lines: plan.lines.flatMap((l) => [
    ...l.transfers.map((t) => ({ item_id: l.item_id, location_id: plan.location_id, qty: t.qty, route: 'transfer', from_location_id: t.from_location_id })),
    ...(Number(make[l.item_id]) > 0 ? [{ item_id: l.item_id, location_id: plan.location_id, qty: Number(make[l.item_id]), route: l.route }] : [])]) }),
  { success: () => `Missing items for ${o.number} are on the way`, onSuccess: (r) => setDone(r) })
  if (!plan) return <Modal open onClose={onClose} title="Order the missing items"><p className="text-sm text-stone-500">Working out the plan…</p></Modal>
  const nothing = plan.lines.every((l) => !l.transfers.length && !Number(make[l.item_id]))
  return (
    <Modal open onClose={onClose} title={`Order the missing items for ${o.number} → ${plan.location}`} size="xl"
      footer={done ? <Button onClick={onClose}>Done</Button> : <><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={nothing} loading={go.isPending} onClick={() => go.mutate()}><ShoppingBag className="h-4 w-4" />Transfer &amp; order</Button></>}>
      {done ? (
        <div className="space-y-2 text-sm">
          {done.transfers.length > 0 && <div className="rounded-lg bg-emerald-50 p-3"><b>Transferred now to {plan.location}:</b> {done.transfers.join(' · ')}<div className="text-xs text-stone-600">Stock moved between locations — $0 change in company inventory value.</div></div>}
          {done.purchase_orders.length > 0 && <div className="rounded-lg bg-sky-50 p-3"><b>Purchase orders sent:</b> {done.purchase_orders.map((n) => <Link key={n} className="mr-2 font-medium text-brand-700 hover:underline" to="/purchasing">{n}</Link>)}<div className="text-xs text-stone-600">Delivered to {plan.location}; listed on the Purchase Orders page.</div></div>}
          {done.production_orders.length > 0 && <div className="rounded-lg bg-amber-50 p-3"><b>Production orders planned:</b> {done.production_orders.join(', ')}<div className="text-xs text-stone-600">Built at the workshop for {plan.location} — see Production.</div></div>}
          <p className="text-xs text-stone-500">When everything is at {plan.location}, the red banner disappears and the order can be fulfilled / picked up.</p>
        </div>
      ) : (<>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs uppercase text-stone-500"><th className="py-1">Item</th><th className="text-right">Short here</th><th>1 · Transfer from other locations</th><th className="text-right">Already on order</th><th>2 · Still missing → order</th></tr></thead>
        <tbody className="divide-y divide-stone-100">{plan.lines.map((l) => (
          <tr key={l.item_id} className="align-top">
            <td className="py-2 font-medium">{l.name}</td>
            <td className="py-2 text-right font-semibold text-red-700">{qty(l.short)} {l.uom}</td>
            <td className="py-2 text-xs">{l.transfers.length ? l.transfers.map((t) => <div key={t.from_location_id} className="text-emerald-700">{qty(t.qty)} from {t.from}</div>) : <span className="text-stone-400">none spare elsewhere</span>}</td>
            <td className="py-2 text-right text-xs">{Number(l.already_on_order) > 0 ? qty(l.already_on_order) : '—'}</td>
            <td className="py-2"><div className="flex items-center gap-2"><Input type="number" min="0" className="w-20 py-1 text-right" value={make[l.item_id] ?? 0} onChange={(e) => setMake({ ...make, [l.item_id]: e.target.value })} />
              <span className="text-xs text-stone-600">{l.route === 'build' ? 'build (production order)' : `buy from ${l.supplier || 'supplier'} · ${l.lead_time_days}d`}</span></div></td>
          </tr>))}</tbody>
      </table>
      {nothing && <div className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Everything missing is already on order for {plan.location}. You can still enter a quantity to order extra.</div>}
      <p className="mt-3 text-xs text-stone-500">Step 1 moves spare stock (not promised to other orders) to {plan.location} right away. Step 2 orders only what's still missing: a purchase order delivered to {plan.location} (it appears on the Purchase Orders page) or a production order built for {plan.location}. Orders are tagged “Backorder {o.number}”.</p>
      </>)}
    </Modal>
  )
}
