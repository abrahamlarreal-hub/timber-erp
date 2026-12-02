import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { ClipboardList, Plus } from 'lucide-react'
import { supabase, sel, rpc } from '../lib/supabase'
import { useItems, useLocations, useCustomers, useInventory, useAction } from '../lib/hooks'
import { money, fmtDate, addDays, isoDate } from '../lib/format'
import { PICKUP_SLOTS, fmtTime } from '../lib/pickup'
import { useSettings } from '../lib/hooks'
import { Button, Card, PageHeader, Table, StatusBadge, Modal, Field, Select, Input, Textarea, Badge, Tabs } from '../components/ui.jsx'
import LineEditor from '../components/LineEditor.jsx'

export default function SalesOrders() {
  const nav = useNavigate()
  // /sales?open=SO-10187 jumps straight to that order (used by links from POs and production)
  const [sp] = useSearchParams()
  useEffect(() => { const n = sp.get('open'); if (n) sel(supabase.from('sales_orders').select('id').eq('number', n).maybeSingle()).then((r) => r && nav(`/sales/${r.id}`, { replace: true })) }, [sp]) // eslint-disable-line
  const [tab, setTab] = useState('open')
  const [show, setShow] = useState(false)
  const { data = [] } = useQuery({
    enabled: tab !== 'repeat',
    queryKey: ['sales_orders', tab],
    queryFn: () => {
      let q = supabase.from('sales_orders').select('*, customer:customers(name), location:locations(code, name)').order('order_date', { ascending: false }).limit(300)
      if (tab === 'open') q = q.in('status', ['Placed', 'Fulfilled'])
      else if (tab === 'orders') q = q.in('source', ['SO', 'WEB'])
      else if (tab === 'pos') q = q.eq('source', 'POS')
      return sel(q)
    },
  })
  // same backorder definition as Inventory → Backordered items
  const bo = useQuery({ queryKey: ['backorders'], queryFn: () => rpc('backorder_list').then((rs) => rs.map((r, i) => ({ ...r, _k: i }))) }).data || []
  const boByOrder = bo.reduce((m, b) => { (m[b.order_id] ||= []).push(b); return m }, {})
  const [onlyBo, setOnlyBo] = useState(false)
  const rows = onlyBo ? data.filter((r) => boByOrder[r.id]) : data
  return (
    <>
      <PageHeader icon={ClipboardList} title="Sales Orders" subtitle="Order Placed → Fulfilled (shipped/picked up: inventory & revenue posted) → Closed (paid) or Cancelled"
        actions={<Button onClick={() => setShow(true)}><Plus className="h-4 w-4" />New sales order</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'open', label: 'Open' }, { value: 'orders', label: 'All orders' }, { value: 'pos', label: 'POS sales' }, { value: 'all', label: 'Everything' }, { value: 'repeat', label: 'Subscriptions' }]} />
      {tab === 'repeat' ? <RepeatOrdersAdmin /> : <Card padded={false} title={tab === 'open' ? `${Object.keys(boByOrder).length} open order${Object.keys(boByOrder).length === 1 ? '' : 's'} backordered · ${bo.length} backordered line${bo.length === 1 ? '' : 's'} (same count as Inventory → Backordered items)` : undefined}
        actions={tab === 'open' && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyBo} onChange={(e) => setOnlyBo(e.target.checked)} />Only backordered</label>}>
        <Table rows={rows} onRowClick={(r) => nav(`/sales/${r.id}`)} columns={[
          { label: 'Number', render: (r) => <span className="font-medium">{r.number}</span> },
          { label: 'Channel', render: (r) => <Badge color={r.source === 'WEB' ? 'violet' : r.source === 'POS' ? 'gray' : 'blue'}>{r.source === 'WEB' ? 'Customer portal' : r.source}</Badge> },
          { label: 'Customer', render: (r) => r.customer?.name || <span className="text-stone-400">Walk-in</span> },
          { label: 'Location', render: (r) => <span title={r.location?.name}>{r.location?.code}</span> },
          { label: 'Ordered', sort: (r) => r.order_date, render: (r) => fmtDate(r.order_date) },
          { label: 'Due', sort: (r) => r.due_date, render: (r) => <span className={r.status === 'Placed' && r.due_date < isoDate() ? 'font-medium text-red-600' : ''}>{fmtDate(r.due_date)}{r.pickup_time && <span className="block text-xs text-stone-500">pickup {fmtTime(r.pickup_time)}</span>}</span> },
          { label: 'Status', render: (r) => <StatusBadge status={r.status} /> },
          { label: 'Stock', render: (r) => (r.status !== 'Placed' ? '' : boByOrder[r.id] ? <Badge color="red">Backordered · {boByOrder[r.id].length} line{boByOrder[r.id].length === 1 ? '' : 's'}</Badge> : <Badge color="green">In stock</Badge>) },
          { label: 'Promo', render: (r) => (r.promo_code ? <Badge color="green">{r.promo_code.toUpperCase()}</Badge> : '') },
          { label: 'Total', num: true, sort: (r) => Number(r.total), render: (r) => money(r.total) },
        ]} />
      </Card>}
      <NewSalesOrder open={show} onClose={() => setShow(false)} onCreated={(id) => nav(`/sales/${id}`)} />
    </>
  )
}

export function NewSalesOrder({ open, onClose, onCreated }) {
  const items = useItems().data || []
  const locs = useLocations().data || []
  const customers = useCustomers().data || []
  const inv = useInventory().data || []
  const [f, setF] = useState({ customer: '', location: '', due: addDays(isoDate(), 3), time: '', discount: 0, notes: '', exempt: false })
  const [lines, setLines] = useState([])
  const wh = locs.find((l) => l.kind === 'warehouse')
  const loc = Number(f.location || wh?.id)
  const create = useAction(() => rpc('create_sales_order', {
    p_customer: Number(f.customer), p_location: loc, p_lines: lines.map((l) => ({ ...l, qty: Number(l.qty), unit_price: Number(l.unit_price), discount_pct: Number(l.discount_pct) })),
    p_source: 'SO', p_discount_pct: Number(f.discount || 0), p_due: f.due, p_notes: f.notes || null,
  }).then(async (id) => { if (f.time) await rpc('set_pickup_time', { p_order: id, p_time: f.time }); if (f.exempt) await rpc('set_tax_exempt', { p_order: id, p_exempt: true }); return id }),
  { success: (id) => 'Sales order placed', onSuccess: (id) => { onClose(); setLines([]); onCreated?.(id) } })
  return (
    <Modal open={open} onClose={onClose} title="New sales order" size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!f.customer || !lines.length} loading={create.isPending} onClick={() => create.mutate()}>Place order</Button></>}>
      <div className="grid gap-3 sm:grid-cols-5">
        <Field label="Customer"><Select placeholder="Choose…" value={f.customer} onChange={(e) => setF({ ...f, customer: e.target.value })} options={customers.map((c) => ({ value: c.id, label: `${c.name}${c.customer_type === 'Wholesale' ? ' (wholesale)' : ''}` }))} /></Field>
        <Field label="Ship / pick-up from"><Select value={f.location || wh?.id || ''} onChange={(e) => setF({ ...f, location: e.target.value })} options={locs.filter((l) => l.sellable).map((l) => ({ value: l.id, label: l.name }))} /></Field>
        <Field label="Requested date"><Input type="date" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></Field>
        <Field label="Pickup time"><Select placeholder="— shipping / any time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} options={PICKUP_SLOTS} /></Field>
        <Field label="Order discount %"><Input type="number" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></Field>
      </div>
      <div className="mt-4"><LineEditor items={items.filter((i) => i.sellable && Number(i.price) > 0)} lines={lines} setLines={setLines} withDiscount
        stockFor={(id) => Number(inv.find((r) => r.item_id === id && r.location_id === loc)?.qty || 0)} /></div>
      <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={f.exempt || !!customers.find((c) => c.id === Number(f.customer))?.tax_exempt} disabled={!!customers.find((c) => c.id === Number(f.customer))?.tax_exempt} onChange={(e) => setF({ ...f, exempt: e.target.checked })} /><b>Tax exempt</b> <span className="text-xs text-stone-500">{customers.find((c) => c.id === Number(f.customer))?.tax_exempt ? '— this customer is exempt (certificate on file)' : '— no sales tax on this order'}</span></label>
      <Field label="Notes" className="mt-3"><Textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
      <p className="mt-2 text-xs text-stone-500">Placing an order reserves demand (MRP & available-to-promise see it). Inventory and revenue post when the order is fulfilled. If stock is short, the line shows as backordered with an estimated available date.</p>
    </Modal>
  )
}

function RepeatOrdersAdmin() {
  const { data = [] } = useQuery({ queryKey: ['recurring_admin'], queryFn: () => sel(supabase.from('recurring_orders').select('*, customer:customers(name), location:locations(code), last:sales_orders!recurring_orders_last_order_id_fkey(number)').order('next_date')) })
  const items = useItems().data || []
  const nm = (id) => items.find((i) => i.id === id)?.name || id
  const upd = useAction((args) => rpc('update_recurring', args), { success: 'Subscription updated' })
  const [add, setAdd] = useState(false)
  const subPct = Number(useSettings().data?.map.subscription_discount_pct || 0)
  return (
    <>
    <Card padded={false} title="Customer subscriptions (monthly repeat orders)" subtitle={`Subscribers get ${subPct}% off every repeat order (Settings → Subscriber discount %). Orders are created a week before each pickup date so MRP and the pickup list see them in time.`}
      actions={<Button size="sm" onClick={() => setAdd(true)}><Plus className="h-4 w-4" />New subscription</Button>}>
      <Table rows={data} empty="No repeat orders yet — customers set them up from the portal." columns={[
        { label: 'Customer', sort: (r) => r.customer?.name, render: (r) => <span className="font-medium">{r.customer?.name}</span> },
        { label: 'Items', render: (r) => <span className="whitespace-normal text-xs">{r.lines.map((l) => `${Number(l.qty)}× ${nm(l.item_id)}`).join(', ')}</span> },
        { label: 'Pickup', render: (r) => r.location?.code },
        { label: 'Day / time', render: (r) => <span>day {r.day_of_month}{r.pickup_time ? ` · ${fmtTime(r.pickup_time)}` : ''}</span> },
        { label: 'Discount', num: true, render: (r) => (Number(r.discount_pct) > 0 ? <Badge color="green">{Number(r.discount_pct)}% off</Badge> : '—') },
        { label: 'Value / month', num: true, render: (r) => money(r.lines.reduce((s, l) => s + Number(l.qty) * Number(items.find((i) => i.id === l.item_id)?.price || 0), 0) * (1 - Number(r.discount_pct || 0) / 100)) },
        { label: 'Next pickup', sort: (r) => r.next_date, render: (r) => (r.active ? fmtDate(r.next_date) : '—') },
        { label: 'Last order', render: (r) => r.last?.number || '' },
        { label: 'Status', render: (r) => (r.active ? <Badge color="green">Active</Badge> : <Badge>Paused</Badge>) },
        { label: '', render: (r) => <Button size="sm" variant="secondary" onClick={() => upd.mutate({ p_id: r.id, p_active: !r.active })}>{r.active ? 'Pause' : 'Resume'}</Button> },
      ]} />
    </Card>
    <NewSubscription open={add} onClose={() => setAdd(false)} subPct={subPct} />
    </>
  )
}

function NewSubscription({ open, onClose, subPct }) {
  const items = useItems().data || []
  const locs = (useLocations().data || []).filter((l) => l.pickup)
  const customers = useCustomers().data || []
  const [f, setF] = useState({ customer: '', location: '', day: 15, time: '14:00' })
  const [lines, setLines] = useState([])
  const loc = Number(f.location || locs[locs.length - 1]?.id)
  const value = lines.reduce((s, l) => s + Number(l.qty) * Number(l.unit_price), 0)
  const save = useAction(() => rpc('create_subscription', { p_customer: Number(f.customer), p_location: loc,
    p_lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })), p_day: Number(f.day), p_pickup_time: f.time || null }),
  { success: 'Subscription created', onSuccess: () => { onClose(); setLines([]) } })
  return (
    <Modal open={open} onClose={onClose} title="New subscription (monthly repeat order)" size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!f.customer || !lines.length} loading={save.isPending} onClick={() => save.mutate()}>Create subscription</Button></>}>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Customer"><Select placeholder="Choose…" value={f.customer} onChange={(e) => setF({ ...f, customer: e.target.value })} options={customers.map((c) => ({ value: c.id, label: c.name }))} /></Field>
        <Field label="Pickup at"><Select value={loc || ''} onChange={(e) => setF({ ...f, location: e.target.value })} options={locs.map((l) => ({ value: l.id, label: l.name }))} /></Field>
        <Field label="Day of month"><Select value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} options={Array.from({ length: 28 }, (_, i) => ({ value: i + 1, label: String(i + 1) }))} /></Field>
        <Field label="Pickup time"><Select value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} options={PICKUP_SLOTS} /></Field>
      </div>
      <div className="mt-4"><LineEditor items={items.filter((i) => i.sellable && Number(i.price) > 0)} lines={lines} setLines={setLines} /></div>
      {lines.length > 0 && <p className="mt-3 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{money(value)} list → <b>{money(value * (1 - subPct / 100))}</b> + tax each month with the {subPct}% subscriber discount.</p>}
    </Modal>
  )
}
