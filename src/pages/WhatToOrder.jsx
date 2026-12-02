import { useEffect, useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ShoppingBag, AlertTriangle, Clock, CalendarClock, Truck, Factory, ArrowLeftRight } from 'lucide-react'
import { rpc, supabase, sel } from '../lib/supabase'
import { useItems, useAction } from '../lib/hooks'
import { money, fmtDate, isoDate, addDays, qty, num } from '../lib/format'
import { productImage } from '../lib/productArt'
import { Button, Card, PageHeader, Badge, Explain, Select, cx } from '../components/ui.jsx'

const LEVEL = {
  waiting: { label: 'Customers waiting', icon: AlertTriangle, border: 'border-l-red-500', chip: 'bg-red-100 text-red-800', tile: 'border-red-200 bg-red-50 text-red-800' },
  rop: { label: 'At reorder point', icon: Clock, border: 'border-l-amber-500', chip: 'bg-amber-100 text-amber-800', tile: 'border-amber-200 bg-amber-50 text-amber-800' },
  soon: { label: 'Reaches reorder point within 7 days', icon: CalendarClock, border: 'border-l-sky-400', chip: 'bg-sky-100 text-sky-800', tile: 'border-sky-200 bg-sky-50 text-sky-800' },
}
const ROUTE = {
  transfer: { icon: ArrowLeftRight, verb: 'Transfer' },
  build: { icon: Factory, verb: 'Build' },
  buy: { icon: Truck, verb: 'Buy' },
}

// Per-facility EOQ replenishment: every item has its own reorder point and EOQ at each location.
// When a location's position (on hand + on order − allocated) reaches its reorder point, refill it
// to its max level (reorder point + EOQ) — by transfer if another facility has spare stock, else buy or build.
export default function WhatToOrder() {
  const items = useItems().data || []
  const { data: pol = [], dataUpdatedAt } = useQuery({ queryKey: ['location_policy'], queryFn: () => sel(supabase.from('v_location_policy').select('*').order('sku')) })
  const [loc, setLoc] = useState('')
  const today = isoDate()
  const locations = [...new Map(pol.map((p) => [p.location_id, p.location_name])).entries()]
  const rows = useMemo(() => pol
    .filter((p) => (!loc || p.location_id === Number(loc)) && (p.needs_reorder || (Number(p.avg_daily) > 0 && p.order_by_date <= addDays(today, 7) && Number(p.on_order) === 0)))
    .map((p) => {
      const level = Number(p.position) < 0 ? 'waiting' : p.needs_reorder ? 'rop' : 'soon'
      const q = p.needs_reorder ? Number(p.route_qty) : Number(p.eoq)
      const it = items.find((i) => i.id === p.item_id) || {}
      const key = `${p.item_id}:${p.location_id}`
      return { ...p, key, level, qty: q, it, cost: q * Number(p.unit_cost || 0),
        group: p.route === 'transfer' ? `transfer:${p.source_location_id}:${p.location_id}` : p.route === 'build' ? 'build' : `buy:${p.supplier_id}:${p.location_id}` }
    })
    .filter((r) => r.qty > 0)
    .sort((a, b) => ['waiting', 'rop', 'soon'].indexOf(a.level) - ['waiting', 'rop', 'soon'].indexOf(b.level) || a.name.localeCompare(b.name)), [pol, loc, items, today])

  const [pick, setPick] = useState({})
  useEffect(() => { setPick(Object.fromEntries(rows.filter((r) => r.level !== 'soon').map((r) => [r.key, true]))) }, [rows.map((r) => r.key).join()]) // eslint-disable-line
  const groups = useMemo(() => {
    const g = {}
    rows.forEach((r) => {
      const title = r.route === 'transfer' ? `Transfer ${r.source_location_name} → ${r.location_name}`
        : r.route === 'build' ? 'Build in the Orem Workshop' : `Buy from ${r.supplier_name || 'supplier'} → delivered to ${r.location_name}`
      ;(g[r.group] ||= { key: r.group, route: r.route, title, rows: [], lead: r.lead_time_days }).rows.push(r)
    })
    return Object.values(g).sort((a, b) => ['transfer', 'build', 'buy'].indexOf(a.route) - ['transfer', 'build', 'buy'].indexOf(b.route) || a.title.localeCompare(b.title))
  }, [rows])
  const placed = useQuery({ queryKey: ['wto_placed'], queryFn: async () => {
    const [pos, mos] = await Promise.all([
      sel(supabase.from('purchase_orders').select('id, number, expected_date, status, location:locations(name), supplier:suppliers(name), lines:po_lines(qty_ordered, qty_received, item:items(name, uom))').eq('source', 'What to order').in('status', ['Draft', 'Sent', 'Partially Received']).order('id', { ascending: false })),
      sel(supabase.from('production_orders').select('id, number, qty_planned, due_date, status, item:items(name, uom), for_loc:locations!production_orders_for_location_id_fkey(name)').eq('source', 'What to order').in('status', ['Planned', 'In Progress']).order('id', { ascending: false })),
    ])
    return { pos, mos }
  } }).data || { pos: [], mos: [] }
  const [last, setLast] = useState(null)
  const create = useAction((lines) => rpc('replenish_locations', { p_lines: lines, p_source: 'What to order' }), {
    success: (r) => `Done: ${[...r.transfers, ...r.purchase_orders, ...r.production_orders].join(', ')}`,
    onSuccess: (r) => setLast(r) })
  const go = (rs) => create.mutate(rs.map((r) => ({ item_id: r.item_id, location_id: r.location_id, qty: r.qty, route: r.route, from_location_id: r.source_location_id })))
  const picked = rows.filter((r) => pick[r.key])
  const count = (l) => rows.filter((r) => r.level === l).length
  return (
    <>
      <PageHeader icon={ShoppingBag} title="What to Order" subtitle="Keeps every facility at its optimal stock: when an item at a location falls to its reorder point, refill it to its EOQ level — by transfer, purchase or build — in one click."
        actions={<>
          <span className="flex items-center gap-1.5 text-xs text-emerald-700"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Live · updated {new Date(dataUpdatedAt || Date.now()).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}</span>
          <Select className="w-56" value={loc} onChange={(e) => setLoc(e.target.value)} placeholder="All facilities" options={locations.map(([id, n]) => ({ value: id, label: n }))} />
          <Button disabled={!picked.length} loading={create.isPending} onClick={() => go(picked)}><ShoppingBag className="h-4 w-4" />Order all selected ({picked.length})</Button>
        </>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        {['waiting', 'rop', 'soon'].map((l) => { const L = LEVEL[l]; return (
          <div key={l} className={cx('rounded-xl border p-4', L.tile)}>
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide"><L.icon className="h-4 w-4" />{L.label}</div>
            <div className="mt-1 text-3xl font-bold tabular-nums">{count(l)}</div><div className="text-xs opacity-80">item-locations</div>
          </div>) })}
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">Selected purchases</div>
          <div className="mt-1 text-3xl font-bold tabular-nums">{money(picked.filter((r) => r.route === 'buy').reduce((s, r) => s + r.cost, 0))}</div>
          <div className="text-xs text-stone-500">{picked.length} lines ticked · transfers cost $0</div>
        </div>
      </div>
      {last && (
        <div className="mb-5 rounded-xl border-2 border-emerald-300 bg-emerald-50 p-4 text-sm">
          <div className="font-semibold">✅ Ordered — these items drop off the list because their on-order quantity now covers them</div>
          {last.transfers.length > 0 && <div className="mt-1">Transferred now: {last.transfers.join(' · ')}</div>}
          {last.purchase_orders.length > 0 && <div className="mt-1">Purchase orders sent: {last.purchase_orders.join(', ')}</div>}
          {last.production_orders.length > 0 && <div className="mt-1">Production orders planned: {last.production_orders.join(', ')} <span className="text-xs text-stone-500">(the parts they need are now checked here too)</span></div>}
          <button className="mt-1 text-xs underline" onClick={() => setLast(null)}>dismiss</button>
        </div>
      )}
      {rows.length === 0 && <Card><p className="py-10 text-center text-stone-500">Every facility is above its reorder point — nothing to order. 🎉</p></Card>}
      <div className="space-y-5">
        {groups.map((g) => {
          const R = ROUTE[g.route]; const sel_ = g.rows.filter((r) => pick[r.key])
          return (
            <Card key={g.key} padded={false} title={<span className="flex items-center gap-2"><R.icon className="h-4 w-4 text-stone-500" />{g.title}</span>}
              subtitle={g.route === 'transfer' ? 'Moves spare stock between facilities right away — no cost, no wait' : g.route === 'build' ? 'Planned production orders at the workshop — components are checked against the BOM' : `Lead time ${g.lead} days · arrives about ${fmtDate(addDays(today, g.lead || 0))} if ordered today`}
              actions={<Button size="sm" disabled={!sel_.length} loading={create.isPending} onClick={() => go(sel_)}>
                {g.route === 'transfer' ? `Transfer ${sel_.length} item${sel_.length === 1 ? '' : 's'}` : g.route === 'build' ? `Create ${sel_.length} production order${sel_.length === 1 ? '' : 's'}` : `Create PO (${sel_.length}) · ${money(sel_.reduce((s, r) => s + r.cost, 0))}`}</Button>}>
              <div className="divide-y divide-stone-100">
                {g.rows.map((r) => { const L = LEVEL[r.level]; return (
                  <label key={r.key} className={cx('flex cursor-pointer items-center gap-3 border-l-4 px-4 py-3 hover:bg-stone-50', L.border)}>
                    <input type="checkbox" checked={!!pick[r.key]} onChange={(e) => setPick({ ...pick, [r.key]: e.target.checked })} />
                    <img src={productImage(r.it)} alt="" className="h-11 w-14 shrink-0 rounded object-cover" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.name}</span><span className="text-xs text-stone-500">{r.sku}</span>
                        <Badge color="gray">{r.location_name}</Badge><span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', L.chip)}>{L.label}</span></div>
                      <div className="mt-0.5 text-xs text-stone-600">
                        Position <b className={Number(r.position) < 0 ? 'text-red-700' : ''}>{qty(r.position)}</b> = {qty(r.on_hand)} on hand + {qty(r.on_order)} on order − {qty(r.allocated)} allocated
                        {' · '}reorder point <b>{r.reorder_point}</b> · EOQ <b>{r.eoq}</b> · max level <b>{r.max_level}</b>
                      </div>
                      <div className="text-[11px] text-stone-500">Uses ~{num(Number(r.avg_daily) * 7, 1)} {r.uom}/week here · {r.lead_time_days}-day refill time{r.route === 'transfer' ? ` · ${r.source_location_name} has ${qty(r.source_surplus)} spare` : ''}</div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold tabular-nums">{qty(r.qty)} <span className="text-xs font-normal text-stone-500">{r.uom}</span></div>
                      <div className="text-[10px] text-stone-500">{r.level === 'soon' ? '= 1 EOQ (when it hits the reorder point)' : r.route === 'transfer' && Number(r.qty) < Number(r.suggested_qty) ? `all the spare (refill needs ${qty(r.suggested_qty)})` : `refills to max level ${r.max_level}`}</div>
                      {r.route === 'buy' && <div className="text-xs text-stone-500">{money(r.cost)}</div>}
                    </div>
                  </label>) })}
              </div>
            </Card>
          )
        })}
      </div>
      {(placed.pos.length > 0 || placed.mos.length > 0) && (
        <Card className="mt-5" padded={false} title="Already ordered from this page — arriving" subtitle="These dropped off the list because their on-order quantity covers them; they stay here until received or completed">
          <div className="divide-y divide-stone-100 text-sm">
            {placed.pos.map((po) => <Link key={po.number} to={`/purchasing/${po.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-stone-50"><b className="w-24">{po.number}</b><span className="flex-1">{po.supplier?.name} → {po.location?.name}: {po.lines.map((l) => `${qty(l.qty_ordered - l.qty_received)} ${l.item.uom} ${l.item.name}`).join(', ')}</span><Badge color="green">due {fmtDate(po.expected_date)}</Badge></Link>)}
            {placed.mos.map((mo) => <Link key={mo.number} to="/production" className="flex items-center gap-3 px-4 py-2 hover:bg-stone-50"><b className="w-24">{mo.number}</b><span className="flex-1">Build {qty(mo.qty_planned)} {mo.item.uom} {mo.item.name}{mo.for_loc ? ` for ${mo.for_loc.name}` : ''}</span><Badge color="green">due {fmtDate(mo.due_date)}</Badge></Link>)}
          </div>
        </Card>
      )}
      <div className="mt-5"><Explain title="How the per-facility EOQ works" defaultOpen>
        <p>For every item at every facility: <b>usage</b> = what that location gave out over the usage history window (store sales, warehouse shipments and transfers, workshop production use). <b>Reorder point</b> = usage × refill time + safety stock. <b>EOQ</b> = √(2 × annual usage × ordering cost ÷ holding cost per unit) — the order size with the lowest total ordering + holding cost. <b>Max level</b> = reorder point + EOQ.</p>
        <p><b>Position</b> = on hand + on order − allocated to open customer orders (and parts needed by planned builds). When a customer order or sale drops the position to the reorder point, the item appears here and the suggested order refills it to the max level — exactly one EOQ when it's right at the reorder point, more if customers are already waiting.</p>
        <p><b>Route:</b> if another facility has spare stock above its own reorder point, transfer it (free and immediate); otherwise buy from the supplier straight into that facility, or build at the workshop. Once ordered, the on-order quantity raises the position, so the line drops off; it comes back the next time sales pull it down to the reorder point.</p>
      </Explain></div>
    </>
  )
}
