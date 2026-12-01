import { useMemo, useState, useEffect } from 'react'
import { useQueryClient, useQuery } from '@tanstack/react-query'
import { ShoppingBag, AlertTriangle, Clock, CalendarClock, Truck, Factory, Info } from 'lucide-react'
import { rpc, supabase, sel } from '../lib/supabase'
import { usePolicy, useItems, useRpcQuery, useAction } from '../lib/hooks'
import { money, fmtDate, isoDate, addDays, qty, num } from '../lib/format'
import { productImage } from '../lib/productArt'
import { Button, Card, PageHeader, Badge, Explain, cx } from '../components/ui.jsx'

const LEVEL = {
  now: { label: 'Order today', short: 'Today', icon: AlertTriangle, border: 'border-l-red-500', chip: 'bg-red-100 text-red-800', tile: 'border-red-200 bg-red-50 text-red-800' },
  week: { label: 'Order this week', short: 'This week', icon: Clock, border: 'border-l-amber-500', chip: 'bg-amber-100 text-amber-800', tile: 'border-amber-200 bg-amber-50 text-amber-800' },
  soon: { label: 'Coming up', short: 'Soon', icon: CalendarClock, border: 'border-l-sky-400', chip: 'bg-sky-100 text-sky-800', tile: 'border-sky-200 bg-sky-50 text-sky-800' },
}
const RANK = { now: 0, week: 1, soon: 2 }

// One simple list of everything to buy or build: reorder points (stock running low) + MRP (parts needed for confirmed customer orders)
export default function WhatToOrder() {
  const { data: policy = [] } = usePolicy()
  const items = useItems().data || []
  const mrp = useRpcQuery('mrp_plan', { p_weeks: 4 }).data
  // orders already placed from this page that haven't arrived yet — they count against the suggestion
  const placed = useQuery({ queryKey: ['wto_placed'], queryFn: async () => {
    const [pos, mos] = await Promise.all([
      sel(supabase.from('purchase_orders').select('number, expected_date, status, lines:po_lines(item_id, qty_ordered, qty_received)').eq('source', 'What to order').in('status', ['Draft', 'Sent', 'Partially Received'])),
      sel(supabase.from('production_orders').select('number, item_id, qty_planned, due_date, status').eq('source', 'What to order').in('status', ['Planned', 'In Progress'])),
    ])
    const m = {}
    const add = (id, q, eta, num) => { const x = (m[id] ||= { qty: 0, eta: null, numbers: [] }); x.qty += q; if (!x.eta || (eta && eta < x.eta)) x.eta = eta; if (!x.numbers.includes(num)) x.numbers.push(num) }
    pos.forEach((po) => po.lines.forEach((l) => add(l.item_id, Number(l.qty_ordered) - Number(l.qty_received), po.expected_date, po.number)))
    mos.forEach((mo) => add(mo.item_id, Number(mo.qty_planned), mo.due_date, mo.number))
    return m
  } }).data || {}
  const today = isoDate()
  const rows = useMemo(() => {
    const byItem = {}
    const add = (id, patch) => { byItem[id] = { ...(byItem[id] || { item_id: id, reasons: [], qty: 0, order_by: null }), ...patch } }
    policy.forEach((p) => {
      const soonDate = p.order_by_date && p.order_by_date <= addDays(today, 7)
      const onOrder = Number(p.on_order || 0)
      // once a PO / production order covers it, it drops off this list
      const backordered = Number(p.backordered_qty) > 0 && onOrder < Number(p.backordered_qty)
      const soon = soonDate && Number(p.avg_daily) > 0 && onOrder === 0
      if (!(p.needs_reorder || backordered || soon)) return
      const q = Number(p.suggested_qty) > 0 ? Number(p.suggested_qty) : Math.max(Number(p.eoq) || 0, 1)
      add(p.item_id, { qty: q, order_by: p.order_by_date, basis: Number(p.suggested_qty) > 0 ? (q === Math.ceil(Number(p.eoq)) ? 'EOQ' : q === Number(p.min_order_qty) ? 'Minimum order' : 'Back above reorder point') : 'EOQ' })
      byItem[p.item_id].reasons.push(Number(p.backordered_qty) > 0 ? `${qty(p.backordered_qty)} backordered for customers` : p.needs_reorder ? 'Below reorder point' : 'Will hit reorder point this week')
    })
    ;(mrp?.orders || []).filter((o) => Number(o.qty) > 0).forEach((o) => {
      const r = byItem[o.item_id]
      const ob = r?.order_by && r.order_by < o.order_by ? r.order_by : o.order_by
      add(o.item_id, { qty: Math.max(r?.qty || 0, (r?.mrpQty || 0) + Number(o.qty)), mrpQty: (r?.mrpQty || 0) + Number(o.qty), order_by: ob })
      if (!byItem[o.item_id].reasons.includes('MRP: needed for confirmed orders / planned builds')) byItem[o.item_id].reasons.push('MRP: needed for confirmed orders / planned builds')
    })
    const pol = Object.fromEntries(policy.map((p) => [p.item_id, p]))
    return Object.values(byItem).map((r) => {
      const p = pol[r.item_id] || {}; const it = items.find((i) => i.id === r.item_id) || {}
      const already = placed[r.item_id]
      if (already) r = { ...r, qty: r.qty - already.qty, already }
      const level = !r.order_by || r.order_by <= today || Number(p.backordered_qty) > 0 ? 'now' : r.order_by <= addDays(today, 7) ? 'week' : 'soon'
      const runsOut = Number(p.avg_daily) > 0 ? addDays(today, Math.floor(Math.max(0, Number(p.on_hand) - Number(p.allocated || 0)) / Number(p.avg_daily))) : null
      return { ...r, p, it, level, runsOut, qty: Math.ceil(r.qty), cost: Math.ceil(r.qty) * Number(p.unit_cost || 0) }
    }).filter((r) => r.qty > 0).sort((a, b) => RANK[a.level] - RANK[b.level] || String(a.order_by).localeCompare(String(b.order_by)))
  }, [policy, mrp, items, today, placed])
  const ordered = Object.entries(placed).map(([id, x]) => ({ ...x, it: items.find((i) => i.id === Number(id)) || {} })).filter((x) => x.qty > 0 && !rows.some((r) => r.item_id === x.it.id))

  const [pick, setPick] = useState({})
  useEffect(() => { setPick(Object.fromEntries(rows.filter((r) => r.level !== 'soon').map((r) => [r.item_id, true]))) }, [rows.length]) // eslint-disable-line
  const groups = useMemo(() => {
    const g = {}
    rows.forEach((r) => { const k = r.p.is_made ? 'make' : `s${r.p.supplier_id || 0}`; (g[k] ||= { key: k, make: !!r.p.is_made, name: r.p.is_made ? 'Build in our workshop' : r.p.supplier_name || 'No supplier set', lead: r.p.lead_time_days, rows: [] }).rows.push(r) })
    return Object.values(g).sort((a, b) => Math.min(...a.rows.map((r) => RANK[r.level])) - Math.min(...b.rows.map((r) => RANK[r.level])) || a.name.localeCompare(b.name))
  }, [rows])
  const qc = useQueryClient()
  const create = useAction((lines) => rpc('create_suggested_orders', { p_lines: lines, p_source: 'What to order' }),
    { success: (r) => `Created ${[...(r.purchase_orders || []), ...(r.production_orders || [])].join(', ')} — removed from this list${(r.production_orders || []).length ? '. The parts those builds need are now checked by MRP and any that are short appear below.' : ''}`,
      onSuccess: () => { qc.invalidateQueries({ queryKey: ['policy'] }); qc.invalidateQueries({ queryKey: ['rpc', 'mrp_plan'] }); qc.invalidateQueries({ queryKey: ['wto_placed'] }) } })
  const count = (l) => rows.filter((r) => r.level === l).length
  const spend = rows.filter((r) => pick[r.item_id] && !r.p.is_made).reduce((s, r) => s + r.cost, 0)
  return (
    <>
      <PageHeader icon={ShoppingBag} title="What to Order" subtitle="Everything we need to buy or build — from reorder points (stock running low) and MRP (parts for confirmed customer orders) — in one list, most urgent first."
        actions={<span className="flex items-center gap-1.5 text-xs text-emerald-700"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Live — recalculates as items sell and arrive · quantities use the EOQ from Replenishment</span>} />
      <div className="mb-5 grid gap-3 sm:grid-cols-4">
        {['now', 'week', 'soon'].map((l) => { const L = LEVEL[l]; return (
          <div key={l} className={cx('rounded-xl border p-4', L.tile)}>
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide"><L.icon className="h-4 w-4" />{L.label}</div>
            <div className="mt-1 text-3xl font-bold tabular-nums">{count(l)}</div>
            <div className="text-xs opacity-80">{count(l) === 1 ? 'item' : 'items'}</div>
          </div>) })}
        <div className="rounded-xl border border-stone-200 bg-white p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-stone-500">Selected purchases</div>
          <div className="mt-1 text-3xl font-bold tabular-nums">{money(spend)}</div>
          <div className="text-xs text-stone-500">{rows.filter((r) => pick[r.item_id]).length} lines ticked</div>
        </div>
      </div>
      {rows.length === 0 && <Card><p className="py-10 text-center text-stone-500">Nothing to order right now — every item is above its reorder point and MRP has no shortages. 🎉</p></Card>}
      <div className="space-y-5">
        {groups.map((g) => {
          const picked = g.rows.filter((r) => pick[r.item_id])
          return (
            <Card key={g.key} padded={false}
              title={<span className="flex items-center gap-2">{g.make ? <Factory className="h-4 w-4 text-stone-500" /> : <Truck className="h-4 w-4 text-stone-500" />}{g.name}</span>}
              subtitle={g.make ? 'Production orders — components are checked against the BOM' : `Lead time ${g.lead} days · arrives about ${fmtDate(addDays(today, g.lead || 0))} if ordered today`}
              actions={<Button size="sm" disabled={!picked.length} loading={create.isPending} onClick={() => create.mutate(picked.map((r) => ({ item_id: r.item_id, qty: r.qty })))}>
                {g.make ? `Create ${picked.length} production order${picked.length === 1 ? '' : 's'}` : `Create PO (${picked.length} item${picked.length === 1 ? '' : 's'}) · ${money(picked.reduce((s, r) => s + r.cost, 0))}`}</Button>}>
              <div className="divide-y divide-stone-100">
                {g.rows.map((r) => { const L = LEVEL[r.level]; return (
                  <label key={r.item_id} className={cx('flex cursor-pointer items-center gap-3 border-l-4 px-4 py-3 hover:bg-stone-50', L.border)}>
                    <input type="checkbox" checked={!!pick[r.item_id]} onChange={(e) => setPick({ ...pick, [r.item_id]: e.target.checked })} />
                    <img src={productImage(r.it)} alt="" className="h-11 w-14 shrink-0 rounded object-cover" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.p.name}</span><span className="text-xs text-stone-500">{r.p.sku}</span><span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', L.chip)}>{L.short}{r.order_by ? ` · by ${fmtDate(r.order_by)}` : ''}</span></div>
                      <div className="mt-0.5 text-xs text-stone-600">{r.reasons.join(' · ')}</div>
                      <div className="mt-0.5 text-xs text-stone-500">
                        <b className={Number(r.p.on_hand) <= Number(r.p.reorder_point) ? 'text-red-700' : 'text-stone-700'}>{qty(r.p.on_hand)} {r.p.uom}</b> on hand · reorder point {qty(r.p.reorder_point)} · {Number(r.p.on_order) > 0 ? `${qty(r.p.on_order)} already on order · ` : ''}uses ~{num(Number(r.p.avg_daily) * 7, 1)}/week{r.runsOut ? ` · runs out ~${fmtDate(r.runsOut)}` : ''}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-bold tabular-nums">{qty(r.qty)} <span className="text-xs font-normal text-stone-500">{r.p.uom}</span></div>
                      <div className="text-[10px] text-stone-500">{r.mrpQty && Math.ceil(r.mrpQty) >= r.qty ? 'MRP shortage' : r.basis || 'EOQ'} · EOQ {qty(r.p.eoq)}</div>
                      <div className="text-xs text-stone-500">{money(r.cost)}</div>
                    </div>
                  </label>) })}
              </div>
            </Card>
          )
        })}
      </div>
      {ordered.length > 0 && (
        <Card className="mt-5" title={`Already ordered from this page (${ordered.length})`} subtitle="These dropped off the list because a purchase or production order covers them — they stay here until the stock arrives">
          <div className="divide-y divide-stone-100">{ordered.map((x) => (
            <div key={x.it.id} className="flex items-center gap-3 py-2 text-sm">
              <img src={productImage(x.it)} alt="" className="h-8 w-10 rounded object-cover" />
              <span className="flex-1"><b>{x.it.name}</b> <span className="text-xs text-stone-500">{x.numbers.join(', ')}</span></span>
              <span className="tabular-nums">{qty(x.qty)} {x.it.uom}</span>
              <Badge color="green">arriving {fmtDate(x.eta)}</Badge>
            </div>))}</div>
        </Card>
      )}
      <div className="mt-5"><Explain title="How this list is built">
        <p><b>Order today</b> = the order-by date has passed (stock would run out before a new delivery arrives) or customers are waiting on a backorder. <b>This week</b> = the order-by date is within 7 days. <b>Coming up</b> = MRP needs it for a confirmed order later in the 4-week window.</p>
        <p><b>Quantity</b> = the larger of the reorder suggestion (EOQ, at least enough to get back above the reorder point, and at least the supplier's minimum) and MRP's net requirement (customer orders × BOM − on hand − on order). <b>Order-by date</b> = when stock will hit the reorder point (or MRP's need date) minus the supplier's lead time. Details for each item are on Replenishment (ROP/EOQ) and MRP.</p>
      </Explain></div>
    </>
  )
}
