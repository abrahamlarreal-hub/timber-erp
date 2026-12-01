import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Network, Zap, ChevronDown, ChevronRight } from 'lucide-react'
import { rpc } from '../lib/supabase'
import { useRpcQuery, useAction } from '../lib/hooks'
import { qty, fmtShort, fmtDate, money } from '../lib/format'
import { Button, Card, PageHeader, Table, Badge, Select, Spinner, Explain, Modal, cx } from '../components/ui.jsx'
import { BomBreakdown, ProductStructure, MadeFrom, useBomMap } from '../components/BomTree.jsx'
import { useQuery } from '@tanstack/react-query'
import { supabase, sel } from '../lib/supabase'

export default function MRP() {
  const nav = useNavigate()
  const [weeks, setWeeks] = useState(4)
  const [onlyActions, setOnlyActions] = useState(false)
  const { data, isLoading, refetch, isFetching } = useRpcQuery('mrp_plan', { p_weeks: weeks })
  const [picked, setPicked] = useState({})
  const [open, setOpen] = useState({})
  const [breakdown, setBreakdown] = useState(null) // planned order to explode
  const [why, setWhy] = useState(0) // planned order row whose reasoning is open
  useEffect(() => { if (data) setPicked(Object.fromEntries(data.orders.map((o, i) => [i, true]))) }, [data])
  const execute = useAction(() => rpc('create_suggested_orders', {
    p_lines: data.orders.filter((_, i) => picked[i]).map((o) => ({ item_id: o.item_id, qty: Number(o.qty), need_date: o.need_date })), p_source: 'MRP',
  }), { success: (r) => `Created ${r.purchase_orders.length} PO(s) ${r.purchase_orders.join(', ')} and ${r.production_orders.length} production order(s) ${r.production_orders.join(', ')}` })

  if (isLoading || !data) return <Spinner label="Running MRP…" />
  const items = data.items.filter((it) => !onlyActions || it.planned_receipt.some((x) => x > 0))
  const rowsDef = [
    ['Gross requirements', 'gross'], ['Scheduled receipts', 'scheduled'], ['Projected on hand', 'projected'],
    ['Net requirements', 'net'], ['Planned order receipt', 'planned_receipt'], ['Planned order release', 'planned_release'],
  ]
  return (
    <>
      <PageHeader icon={Network} title="Material Requirements Planning"
        subtitle="Confirmed sales orders × bills of material − on hand − open POs / production = what to buy or build, and when to order it"
        actions={<>
          <Select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} className="w-32" options={[4, 6, 8].map((w) => ({ value: w, label: `${w} weeks` }))} />
          <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyActions} onChange={(e) => setOnlyActions(e.target.checked)} />Only items needing action</label>
          <Button variant="secondary" loading={isFetching} onClick={() => refetch()}>Re-run MRP</Button>
        </>} />

      <Card title={`Planned orders (${data.orders.length})`} subtitle="Order-by date = need date − lead time. Red = order-by date already passed → expedite." className="mb-5"
        actions={<Button disabled={!data.orders.some((_, i) => picked[i])} loading={execute.isPending} onClick={() => execute.mutate()}><Zap className="h-4 w-4" />Create selected POs & production orders</Button>} padded={false}>
        {data.orders.length === 0 ? (
          <div className="p-6 text-sm text-stone-600">
            <p className="text-base font-semibold text-emerald-700">No planned orders — nothing to buy or build for the next {weeks} weeks.</p>
            <p className="mt-1">Current stock plus scheduled supply (open POs and production orders) cover every confirmed sales order due in this horizon. Add or enlarge a confirmed sales order (Sales Orders → New sales order) or pick a longer horizon and MRP will recalculate instantly.</p>
            <p className="mt-2">To show how component needs scale, use <b>Product structure</b> below: pick any parent product and change the quantity.</p>
          </div>
        ) : (
        <Table rows={data.orders.map((o, i) => ({ ...o, _i: i, _rowClass: o.past_due ? 'bg-red-50/60' : '' }))} rowKey="_i"
          expanded={why} onRowClick={(o) => setWhy(why === o._i ? null : o._i)}
          renderExpanded={(o) => <WhyPanel o={o} data={data} />}
          columns={[
          { label: '', render: (o) => <input type="checkbox" checked={!!picked[o._i]} onClick={(e) => e.stopPropagation()} onChange={(e) => setPicked({ ...picked, [o._i]: e.target.checked })} /> },
          { label: 'Action', render: (o) => <Badge color={o.action === 'Buy' ? 'blue' : 'brown'}>{o.action}</Badge> },
          { label: 'Item', render: (o) => <div><div className="font-medium">{o.name}</div><div className="text-xs text-stone-500">{o.sku}</div></div> },
          { label: 'Net req.', num: true, render: (o) => qty(o.net_requirement) },
          { label: 'Order qty', num: true, render: (o) => <b>{qty(o.qty)} {o.uom}</b> },
          { label: 'Needed by', render: (o) => fmtDate(o.need_date) },
          { label: 'Lead time', num: true, render: (o) => `${o.lead_time_days}d` },
          { label: 'Order by', render: (o) => <span className={cx('font-medium', o.past_due && 'text-red-600')}>{fmtDate(o.order_by)}{o.past_due && ' — EXPEDITE'}</span> },
          { label: 'Source', render: (o) => o.supplier_name || 'Orem Workshop' },
          { label: 'Est. cost', num: true, render: (o) => money(o.qty * o.unit_cost) },
          { label: '', render: (o) => <div className="flex gap-1">
              <Button size="sm" variant={why === o._i ? 'primary' : 'secondary'} onClick={(e) => { e.stopPropagation(); setWhy(why === o._i ? null : o._i) }}>Why?</Button>
              {o.action === 'Build' && <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setBreakdown(o) }}>What's in it?</Button>}</div> },
        ]} />)}
      </Card>

      <Card title="How stock flows for made products" className="mb-5">
        <div className="grid gap-3 text-sm md:grid-cols-4">
          {[['1 · Plan', 'A confirmed sales order (or a build-to-stock decision) creates demand for the parent product. MRP multiplies it through the BOM.'],
            ['2 · Start production', 'Starting a production order issues the components (lumber, oil, wax, labels…) from inventory into Work in Process — once, when the build starts.'],
            ['3 · Complete production', 'Completing it receives the finished parent SKU into inventory at the rolled-up component cost; scrap is expensed.'],
            ['4 · Sell', 'Selling a stocked finished item (POS or sales order) deducts that finished SKU only — its components were already consumed in step 2, so nothing is counted twice.']].map(([t, d]) => (
            <div key={t} className="rounded-lg border border-stone-200 p-3"><div className="font-semibold">{t}</div><p className="mt-1 text-xs text-stone-600">{d}</p></div>))}
        </div>
        <p className="mt-2 text-xs text-stone-500">Kits such as the Maple Board Gift Set are assembled in the workshop with a production order (build-to-stock); the POS sells the finished kit and never re-issues its components.</p>
      </Card>

      <Card title="Product structure — what each product is made of" subtitle="BOM quantity preview: pick a parent product and change the quantity to see component needs scale (parent → child components → their components)" className="mb-5">
        <ProductStructure />
      </Card>

      <Card title="Time-phased MRP records" subtitle={`Planning horizon from ${fmtDate(data.today)} · processed level by level (finished goods first, then their components)`} padded={false}>
        <div className="divide-y divide-stone-100">
          {items.map((it) => {
            const needs = it.planned_receipt.some((x) => x > 0)
            const isOpen = open[it.item_id] ?? needs
            return (
              <div key={it.item_id} className="px-4 py-3">
                <button className="flex w-full flex-wrap items-center gap-2 text-left" onClick={() => setOpen({ ...open, [it.item_id]: !isOpen })}>
                  {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  <span className="font-medium">{it.name}</span><span className="text-xs text-stone-500">{it.sku}</span>
                  <Badge color={it.action === 'Buy' ? 'blue' : 'brown'}>{it.action}</Badge>
                  <Badge>Level {it.level}</Badge>
                  <span className="text-xs text-stone-500">LT {it.lead_time_days}d · on hand {qty(it.on_hand)} {it.uom}{it.supplier_name ? ` · ${it.supplier_name}` : ''}</span>
                  {needs ? <Badge color="red" className="ml-auto">Shortage → planned order</Badge> : <Badge color="green" className="ml-auto">Covered</Badge>}
                </button>
                {isOpen && (
                  <div className="mt-2 overflow-x-auto">
                    <table className="min-w-full text-sm">
                      <thead><tr className="bg-stone-50"><th className="th w-52"></th><th className="th text-right">Past due</th>
                        {data.weeks.map((w) => <th key={w.week} className="th text-right">Wk {w.week}<div className="font-normal normal-case text-stone-400">{fmtShort(w.start)}–{fmtShort(w.end)}</div></th>)}</tr></thead>
                      <tbody className="divide-y divide-stone-100">
                        {rowsDef.map(([label, key]) => (
                          <tr key={key} className={key === 'planned_release' ? 'bg-brand-50/50 font-medium' : key === 'net' ? 'text-red-700' : ''}>
                            <td className="td">{label}</td>
                            <td className="td num">{key === 'planned_release' && it.release_past_due > 0 ? <span className="font-semibold text-red-600">{qty(it.release_past_due)}</span> : key === 'projected' ? qty(it.on_hand) : ''}</td>
                            {it[key].map((v, i) => <td key={i} className="td num">{Number(v) ? qty(v) : <span className="text-stone-300">0</span>}</td>)}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {it.action === 'Build' && <div className="mt-2"><MadeFrom itemId={it.item_id} /></div>}
                    <div className="mt-2 grid gap-2 text-xs text-stone-600 md:grid-cols-3">
                      <div><b>Demand from:</b> {it.demand.map((d) => `${d.source} (${qty(d.qty)} on ${fmtShort(d.date)})`).join(', ') || '—'}</div>
                      <div><b>Scheduled receipts:</b> {it.receipts.map((d) => `${d.source} (${qty(d.qty)} on ${fmtShort(d.date)})`).join(', ') || '—'}</div>
                      <div><b>Used in:</b> {it.parents.map((p) => `${p.sku} × ${p.qty_per}`).join(', ') || 'sold directly'}</div>
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Card>
      <div className="mt-5">
        <Explain title="How MRP works here">
          <p>1. <b>Gross requirements</b> for finished goods come from confirmed (status <i>Placed</i>) sales orders, bucketed by requested date into weeks. Planned production orders that haven’t started also require their components.</p>
          <p>2. <b>Netting:</b> projected on hand = previous balance + scheduled receipts (open POs at their expected date, open production orders) − gross requirements. A negative balance is a <b>net requirement</b>.</p>
          <p>3. <b>Lot sizing:</b> lot-for-lot (order exactly the shortage, respecting the item’s minimum order quantity) → <b>planned order receipt</b> in that week.</p>
          <p>4. <b>Lead-time offset:</b> the order must be released (PO sent / build started) <i>lead time</i> days before the need date → <b>planned order release</b> and order-by date. If that date is already past, the line is flagged to expedite.</p>
          <p>5. <b>BOM explosion:</b> a planned build’s release becomes gross requirements for each component (quantity × qty-per on the BOM). Items are processed by low-level code, so a gift set’s demand flows to maple boards and board butter, and then to lumber, oil, wax, tins and labels.</p>
        </Explain>
      </div>
      <Modal open={!!breakdown} onClose={() => setBreakdown(null)} size="xl"
        title={breakdown ? `Planned build: ${qty(breakdown.qty)} × ${breakdown.name} — component breakdown` : ''}>
        {breakdown && <>
          <p className="mb-3 text-sm text-stone-600">Releasing this build on <b>{fmtDate(breakdown.order_by)}</b> needs these parts (quantity per unit × {qty(breakdown.qty)}). Sub-assemblies such as the maple board and board butter explode further into their own components — that is how MRP turns one customer order into purchase orders for lumber, oil, wax and packaging.</p>
          <BomBreakdown itemId={breakdown.item_id} qty={breakdown.qty} />
        </>}
      </Modal>
      <div className="mt-3 text-right"><Button variant="link" onClick={() => nav('/purchasing')}>Go to purchase orders →</Button></div>
    </>
  )
}

// Pegging: trace a planned order back to the demand that caused it, and show the netting step by step
function WhyPanel({ o, data }) {
  const bom = useBomMap()
  const mos = useQuery({ queryKey: ['planned_mos'], queryFn: () => sel(supabase.from('production_orders').select('number, qty_planned, due_date, item_id, item:items(sku, name)').eq('status', 'Planned')) }).data || []
  const it = data.items.find((x) => x.item_id === o.item_id)
  if (!it) return null
  const wEnd = data.weeks[o.week - 1].end
  const prior = data.orders.filter((x) => x.item_id === o.item_id && x.week < o.week).reduce((s, x) => s + Number(x.qty), 0)
  const demand = it.demand.filter((d) => d.date <= wEnd)
  const gross = demand.reduce((s, d) => s + Number(d.qty), 0)
  const inBucket = it.receipts.filter((r) => r.date <= wEnd)
  const late = it.receipts.filter((r) => r.date > wEnd)
  const lateInWeek = inBucket.filter((r) => r.date > o.need_date)
  const incoming = inBucket.reduce((s, r) => s + Number(r.qty), 0)
  const driver = (d) => {
    if (d.source.startsWith('Planned build ')) {
      const psku = d.source.replace('Planned build ', '')
      const per = it.parents.find((p) => p.sku === psku)?.qty_per
      const prow = data.items.find((x) => x.sku === psku)
      return <span>Planned build of <b>{psku}</b>{per ? <> — {qty(Number(d.qty) / Number(per))} parents × {per} per unit (BOM)</> : ''}{prow?.demand?.length ? <span className="text-stone-500"> · driven by {prow.demand.map((x) => `${x.source} due ${fmtShort(x.date)}`).join(', ')}</span> : ''}</span>
    }
    if (d.source.startsWith('MO-')) {
      const mo = mos.find((m) => m.number === d.source)
      const per = mo && (bom[mo.item_id] || []).find((b) => b.component_item_id === o.item_id)?.qty_per
      return <span>Planned production <b>{d.source}</b>{mo ? <>: {qty(mo.qty_planned)} × {mo.item.name}{per ? <> × {per} per unit (BOM)</> : ''} <span className="text-stone-500">· due {fmtDate(mo.due_date)}</span></> : ''}</span>
    }
    return <span>Confirmed sales order <b>{d.source}</b> due {fmtDate(d.date)}</span>
  }
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div>
        <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Why this recommendation? — {o.name}</div>
        <table className="w-full text-sm"><tbody className="divide-y divide-stone-200">
          {demand.map((d, i) => <tr key={i}><td className="py-1">{driver(d)}</td><td className="text-right tabular-nums">{qty(d.qty)} {it.uom}</td></tr>)}
          <tr className="font-semibold"><td className="py-1">Gross requirement through week {o.week}</td><td className="text-right">{qty(gross)}</td></tr>
          <tr><td className="py-1">− Usable on hand (excludes Quality Hold)</td><td className="text-right">{qty(it.on_hand)}</td></tr>
          <tr><td className="py-1">− Incoming supply due by then {inBucket.length ? <span className="text-xs text-stone-500">({inBucket.map((r) => `${r.source} ${qty(r.qty)} on ${fmtShort(r.date)}`).join(', ')})</span> : ''}</td><td className="text-right">{qty(incoming)}</td></tr>
          {prior > 0 && <tr><td className="py-1">− Earlier planned orders for this item</td><td className="text-right">{qty(prior)}</td></tr>}
          <tr className="font-semibold text-red-700"><td className="py-1">= Remaining shortage (net requirement)</td><td className="text-right">{qty(o.net_requirement)}</td></tr>
          <tr className="font-semibold"><td className="py-1">Suggested order quantity {Number(o.qty) > Math.ceil(Number(o.net_requirement)) ? <span className="text-xs font-normal text-stone-500">(rounded up to the minimum order quantity)</span> : ''}</td><td className="text-right">{qty(o.qty)} {it.uom}</td></tr>
        </tbody></table>
      </div>
      <div className="space-y-2 text-sm">
        <div className="rounded-lg border border-stone-200 bg-white p-3">
          <div>Needed by <b>{fmtDate(o.need_date)}</b> − lead time <b>{o.lead_time_days} days</b> ({o.supplier_name || 'Orem Workshop'}) = order by <b className={o.past_due ? 'text-red-600' : ''}>{fmtDate(o.order_by)}</b></div>
          {o.past_due && <div className="mt-1 rounded bg-red-50 p-2 text-red-700"><b>Expedite:</b> the order-by date has already passed — {o.action === 'Buy' ? 'call the supplier for a rush delivery or use a back-up supplier' : 'start this build now / add a shift'}.</div>}
        </div>
        {late.length > 0 && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-900">
            <b>Late coverage:</b> {late.map((r) => `${r.source} (${qty(r.qty)} ${it.uom}) arrives ${fmtDate(r.date)}`).join('; ')} — after this need date, so it can't cover this shortage. It shows up in a later week instead, and the earlier shortage stays visible here.
          </div>
        )}
        {lateInWeek.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-xs text-amber-900">{lateInWeek.map((r) => `${r.source} arrives ${fmtDate(r.date)}, ${Math.round((new Date(r.date) - new Date(o.need_date)) / 864e5)} days after the need date`).join('; ')} — weekly MRP counts it in this week's bucket, so expedite it or plan to deliver a few days late.</div>}
        <p className="text-xs text-stone-500">All figures come from stored sales orders, BOM lines, inventory and open purchase/production orders. Change any of them and re-run MRP to see this recalculate.</p>
      </div>
    </div>
  )
}
