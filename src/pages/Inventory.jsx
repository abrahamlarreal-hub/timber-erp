import { useEffect, useMemo, useState } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Boxes, ArrowLeftRight, ClipboardCheck, SlidersHorizontal } from 'lucide-react'
import { supabase, sel, rpc } from '../lib/supabase'
import { useItems, useLocations, useInventory, usePolicy, useReasons, useAction } from '../lib/hooks'
import { money, qty, fmtDate, fmtDateTime } from '../lib/format'
import { Button, Card, PageHeader, Table, Modal, Field, Select, Input, Badge, Stat, Tabs, cx } from '../components/ui.jsx'
import { ScanInput, BarcodeSvg } from '../components/Barcode.jsx'
import { productImage } from '../lib/productArt'

export default function Inventory() {
  const [params, setParams] = useSearchParams()
  const items = useItems().data || []
  const locs = useLocations().data || []
  const inv = useInventory().data || []
  const policy = usePolicy().data || []
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [filter, setFilter] = useState('all')
  const [showBo, setShowBo] = useState(false)
  const boLines = useQuery({ queryKey: ['backorders'], queryFn: () => rpc('backorder_list').then((rs) => rs.map((r, i) => ({ ...r, _k: i }))) }).data || []
  const boShort = boLines.reduce((m, b) => { m[b.item_id] = (m[b.item_id] || 0) + Number(b.short); return m }, {})
  const [drawerTab, setDrawerTab] = useState(params.get('item') ? 'ledger' : 'stock')
  const [openItem, setOpenItem] = useState(params.get('item') ? Number(params.get('item')) : null)
  const [scanAction, setScanAction] = useState('adjust')
  const [action, setAction] = useState(null) // {type, item}
  useEffect(() => { if (params.get('item')) setOpenItem(Number(params.get('item'))) }, [params])

  const pol = Object.fromEntries(policy.map((p) => [p.item_id, p]))
  const rows = useMemo(() => items.filter((i) => i.active).map((i) => {
    const r = { ...i, p: pol[i.id] || {} }
    locs.forEach((l) => { r['loc_' + l.id] = Number(inv.find((x) => x.item_id === i.id && x.location_id === l.id)?.qty || 0) })
    r.total = locs.reduce((s, l) => s + r['loc_' + l.id], 0)
    r.value = r.total * Number(i.avg_cost)
    return r
  }).filter((r) => (!q || (r.name + r.sku + r.barcode).toLowerCase().includes(q.toLowerCase())) && (!cat || r.category === cat)
    && (filter === 'all' || (filter === 'low' && r.p.needs_reorder) || (filter === 'bo' && boShort[r.id] > 0) || (filter === 'hold' && r.p.on_hold > 0))),
  [items, locs, inv, q, cat, filter, pol, boLines])

  const totalValue = rows.reduce((s, r) => s + r.value, 0)
  const avail = (r) => r.total - Number(r.p.on_hold || 0) - Number(r.p.allocated || 0) // = On hand − Allocated
  const cats = [...new Set(items.map((i) => i.category))].sort()
  return (
    <>
      <PageHeader icon={Boxes} title="Inventory" subtitle="On-hand by item and location, transfers, adjustments with reason codes, cycle counts, backorders and ETAs" />
      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Inventory value (shown)" value={money(totalValue)} sub="qty × weighted average cost" />
        <Stat label="Below reorder point" value={policy.filter((p) => p.needs_reorder).length} tone="warn" onClick={() => setFilter('low')} />
        <Stat label="Backordered items" value={new Set(boLines.map((b) => b.item_id)).size} tone="bad" sub={`${boLines.length} order line${boLines.length === 1 ? '' : 's'} waiting — click for details`} onClick={() => setShowBo(true)} />
        <Stat label="Quality Hold (units)" value={qty(policy.reduce((s, p) => s + Number(p.on_hold), 0))} sub="not available to sell" onClick={() => setFilter('hold')} />
      </div>

      <Card className="mb-5 border-2 border-brand-200" title="Scan a label → Transfer, Cycle count or Adjust" subtitle="Pick the action, then scan the item's printed Code 128 label (USB scanner or phone camera) — the form opens for that exact item">
        <div className="flex flex-wrap gap-2">
          <Select className="w-48" value={scanAction} onChange={(e) => setScanAction(e.target.value)} options={[{ value: 'adjust', label: 'Adjust (reason code)' }, { value: 'count', label: 'Cycle count' }, { value: 'transfer', label: 'Transfer' }, { value: 'view', label: 'Look up item' }]} />
          <ScanInput className="min-w-[280px] flex-1" items={items} onItem={(it) => (scanAction === 'view' ? setOpenItem(it.id) : setAction({ type: scanAction, item: it }))} />
        </div>
      </Card>

      <Card padded={false} title="Stock by location" subtitle={<span><b>On hand</b> = usable stock in all locations (excludes Quality Hold) · <b>Quality Hold</b> = returns/defects being inspected, not sellable · <b>Allocated</b> = promised to open orders · <b>Available to sell</b> = On hand − Allocated · <b>On order</b> = open POs + production. Locations: {locs.map((l) => `${l.code} = ${l.name}`).join(' · ')}</span>} actions={<>
        <Input placeholder="Search item, SKU, barcode…" value={q} onChange={(e) => setQ(e.target.value)} className="w-56 py-1.5" />
        <Select value={cat} onChange={(e) => setCat(e.target.value)} placeholder="All categories" options={cats.map((c) => ({ value: c, label: c }))} className="w-44 py-1.5" />
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-40 py-1.5" options={[{ value: 'all', label: 'All items' }, { value: 'low', label: 'Below ROP' }, { value: 'bo', label: 'Backordered' }, { value: 'hold', label: 'On quality hold' }]} />
      </>}>
        <Table rows={rows} onRowClick={(r) => setOpenItem(r.id)} maxHeight="65vh" columns={[
          { label: 'Item', sort: (r) => r.name, render: (r) => <div className="flex items-center gap-2"><img src={productImage(r)} alt="" className="h-8 w-10 rounded object-cover" /><div><div className="font-medium">{r.name}</div><div className="text-xs text-stone-500">{r.sku} · {r.uom}</div></div></div> },
          ...locs.map((l) => ({ label: <span title={l.name}>{l.kind === 'quarantine' ? 'Quality Hold' : l.code}</span>, num: true, sort: (r) => r['loc_' + l.id], render: (r) => <span className={cx(r['loc_' + l.id] === 0 && 'text-stone-300', l.kind === 'quarantine' && r['loc_' + l.id] > 0 && 'font-semibold text-amber-700')}>{qty(r['loc_' + l.id])}</span> })),
          { label: 'Supplier', sort: (r) => r.p.supplier_name || (r.p.is_made ? 'Made in-house' : ''), render: (r) => <span className="text-xs">{r.p.supplier_name || (r.p.is_made ? <span className="text-stone-400">Made in-house</span> : '—')}{r.p.supplier_name && <span className="block text-stone-400">{r.p.lead_time_days}d lead time</span>}</span> },
          { label: 'On hand', num: true, sort: (r) => r.total - Number(r.p.on_hold || 0), render: (r) => <b>{qty(r.total - Number(r.p.on_hold || 0))}</b> },
          { label: 'Allocated', num: true, sort: (r) => Number(r.p.allocated || 0), render: (r) => (Number(r.p.allocated) ? qty(r.p.allocated) : '') },
          { label: 'Available to sell', num: true, sort: (r) => avail(r), render: (r) => <span className={avail(r) < 0 ? 'font-semibold text-red-700' : ''}>{qty(avail(r))}</span> },
          { label: 'On order', num: true, sort: (r) => Number(r.p.on_order || 0), render: (r) => (Number(r.p.on_order) ? qty(r.p.on_order) : '') },
          { label: 'ROP', num: true, sort: (r) => Number(r.p.reorder_point || 0), render: (r) => r.p.reorder_point },
          { label: 'Status', render: (r) => boShort[r.id] > 0
            ? <div><Badge color="red">Backordered {qty(boShort[r.id])}</Badge><div className="text-[11px] text-stone-500">ETA {fmtDate(boLines.filter((b) => b.item_id === r.id).map((b) => b.eta).sort().pop())}</div></div>
            : r.p.needs_reorder ? <Badge color="amber">Reorder</Badge> : <Badge color="green">OK</Badge> },
          { label: 'Avg cost', num: true, sort: (r) => Number(r.avg_cost), render: (r) => money(r.avg_cost) },
          { label: 'Value', num: true, sort: (r) => r.value, render: (r) => money(r.value) },
        ]} />
      </Card>
      <ItemDrawer id={openItem} initialTab={drawerTab} onClose={() => { setOpenItem(null); setDrawerTab('stock'); if (params.get('item')) setParams({}) }} onAction={(type, item) => { setOpenItem(null); setAction({ type, item }) }} />
      <InvActionModal action={action} onClose={() => setAction(null)} onDone={(itemId) => { setDrawerTab('ledger'); setOpenItem(itemId) }} />
      <BackorderList open={showBo} onClose={() => setShowBo(false)} />
      <RecentPurchases onOpen={(id) => { setDrawerTab('ledger'); setOpenItem(id) }} />
    </>
  )
}

function ItemDrawer({ id, onClose, onAction, initialTab = 'stock' }) {
  const items = useItems().data || []
  const locs = useLocations().data || []
  const inv = useInventory().data || []
  const p = (usePolicy().data || []).find((x) => x.item_id === id)
  const it = items.find((i) => i.id === id)
  const [tab, setTab] = useState(initialTab)
  useEffect(() => { setTab(initialTab) }, [id, initialTab])
  const ledger = useQuery({
    enabled: !!id, queryKey: ['ledger', id],
    queryFn: () => sel(supabase.from('inv_txns').select('*, location:locations(code, name)').eq('item_id', id).order('ts', { ascending: false }).limit(150)),
  })
  if (!it) return null
  return (
    <Modal open={!!id} onClose={onClose} title={`${it.name} (${it.sku})`} size="xl"
      footer={<>
        <Button variant="secondary" onClick={() => onAction('transfer', it)}><ArrowLeftRight className="h-4 w-4" />Transfer</Button>
        <Button variant="secondary" onClick={() => onAction('adjust', it)}><SlidersHorizontal className="h-4 w-4" />Adjust</Button>
        <Button onClick={() => onAction('count', it)}><ClipboardCheck className="h-4 w-4" />Cycle count</Button>
      </>}>
      <div className="mb-4 flex flex-wrap items-center gap-6">
        <img src={productImage(it)} alt="" className="h-24 w-32 rounded-lg object-cover" />
        <BarcodeSvg value={it.barcode} height={40} />
        <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-stone-500">Avg cost</dt><dd>{money(it.avg_cost)}</dd></div>
          <div><dt className="text-xs text-stone-500">Price</dt><dd>{Number(it.price) ? money(it.price) : '—'}</dd></div>
          <div><dt className="text-xs text-stone-500">Lead time</dt><dd>{it.lead_time_days} days</dd></div>
          <div><dt className="text-xs text-stone-500">Supplier</dt><dd>{it.supplier?.name || 'Made in-house'}</dd></div>
          <div><dt className="text-xs text-stone-500">Reorder point</dt><dd>{p?.reorder_point}</dd></div>
          <div><dt className="text-xs text-stone-500">On hand</dt><dd>{qty(p?.on_hand)}</dd></div>
          <div><dt className="text-xs text-stone-500">Quality Hold</dt><dd>{qty(p?.on_hold)}</dd></div>
          <div><dt className="text-xs text-stone-500">Allocated</dt><dd>{qty(p?.allocated)}</dd></div>
          <div><dt className="text-xs text-stone-500">Available to sell</dt><dd className="font-semibold">{qty(Number(p?.on_hand || 0) - Number(p?.allocated || 0))}</dd></div>
          <div><dt className="text-xs text-stone-500">On order</dt><dd>{qty(p?.on_order)}</dd></div>
          <div><dt className="text-xs text-stone-500">Est. available</dt><dd>{p?.backordered_qty > 0 ? fmtDate(p.backorder_eta) : 'In stock'}</dd></div>
        </dl>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'stock', label: 'By location' }, { value: 'ledger', label: 'Transaction history' }]} />
      {tab === 'stock' ? (
        <Table rows={locs} columns={[
          { label: 'Location', render: (l) => <div><b>{l.name}</b> <span className="text-xs text-stone-500">({l.code})</span></div> },
          { label: 'Type', render: (l) => <Badge>{l.kind}</Badge> },
          { label: 'On hand', num: true, render: (l) => qty(inv.find((x) => x.item_id === id && x.location_id === l.id)?.qty || 0) },
          { label: 'Value', num: true, render: (l) => money((inv.find((x) => x.item_id === id && x.location_id === l.id)?.qty || 0) * it.avg_cost) },
        ]} />
      ) : (
        <Table rows={ledger.data || []} maxHeight={360} dense columns={[
          { label: 'When', render: (t) => fmtDateTime(t.ts) },
          { label: 'Type', render: (t) => <Badge color={t.qty > 0 ? 'green' : 'gray'}>{t.txn_type.replace('_', ' ')}</Badge> },
          { label: 'Location', render: (t) => t.location.name },
          { label: 'Qty', num: true, render: (t) => <span className={t.qty > 0 ? 'text-emerald-700' : 'text-stone-700'}>{t.qty > 0 ? '+' : ''}{qty(t.qty)}</span> },
          { label: 'Unit cost', num: true, render: (t) => money(t.unit_cost) },
          { label: 'Reason', render: (t) => t.reason_code || '' },
          { label: 'Ref', render: (t) => t.note || '' },
          { label: 'User', render: (t) => t.user_name },
        ]} />
      )}
    </Modal>
  )
}

export function InvActionModal({ action, onClose, onDone }) {
  const locs = useLocations().data || []
  const inv = useInventory().data || []
  const reasons = (useReasons().data || []).filter((r) => r.category === 'adjustment' || r.code.startsWith('QF'))
  const [f, setF] = useState({})
  useEffect(() => { setF({ from: '', to: '', loc: '', qty: '', reason: action?.type === 'count' ? 'CC' : 'DMG', direction: '-', note: '' }) }, [action])
  const it = action?.item
  const onHand = (lid) => Number(inv.find((x) => x.item_id === it?.id && x.location_id === Number(lid))?.qty || 0)
  const run = useAction(async () => {
    if (action.type === 'transfer') return rpc('transfer_inventory', { p_item: it.id, p_from: Number(f.from), p_to: Number(f.to), p_qty: Number(f.qty), p_note: f.note || null })
    if (action.type === 'adjust') return rpc('adjust_inventory', { p_item: it.id, p_loc: Number(f.loc), p_qty_change: Number(f.qty) * (f.direction === '-' ? -1 : 1), p_reason: f.reason, p_note: f.note || null })
    return rpc('cycle_count', { p_item: it.id, p_loc: Number(f.loc), p_counted: Number(f.qty), p_reason: f.reason, p_note: f.note || null })
  }, { success: (d) => (action.type === 'count' ? `Count saved — variance ${d > 0 ? '+' : ''}${qty(d)} (${f.reason}). Showing the new record in the item's history.`
        : action.type === 'transfer' ? `Transferred ${qty(f.qty)} ${it.uom} — company inventory value unchanged. Showing the movement in the item's history.`
        : `Adjusted ${f.direction}${qty(f.qty)} ${it.uom} with reason ${f.reason}. Showing the record in the item's history.`),
      onSuccess: () => { onClose(); onDone?.(it.id) } })
  if (!action) return null
  const title = { transfer: 'Transfer between locations', adjust: 'Inventory adjustment', count: 'Cycle count' }[action.type]
  const locOpts = locs.map((l) => ({ value: l.id, label: `${l.name} (on hand ${qty(onHand(l.id))})` }))
  const nm = (lid) => locs.find((l) => l.id === Number(lid))?.name
  const q = Number(f.qty || 0)
  const cost = Number(it.avg_cost || it.standard_cost || 0)
  const preview = action.type === 'transfer' ? (f.from && f.to && q > 0 && <>
      <div>{nm(f.from)}: <b>{qty(onHand(f.from))} → {qty(onHand(f.from) - q)}</b> {it.uom}{onHand(f.from) - q < 0 && <span className="ml-1 font-semibold text-red-600">not enough stock</span>}</div>
      <div>{nm(f.to)}: <b>{qty(onHand(f.to))} → {qty(onHand(f.to) + q)}</b> {it.uom}</div>
      <div className="text-xs text-stone-500">Total company inventory value unchanged ($0) — the stock just moves.</div></>)
    : action.type === 'adjust' ? (f.loc && q > 0 && <>
      <div>{nm(f.loc)}: <b>{qty(onHand(f.loc))} → {qty(onHand(f.loc) + (f.direction === '-' ? -q : q))}</b> {it.uom}</div>
      <div className="text-xs text-stone-500">Inventory {f.direction === '-' ? '▼' : '▲'} {money(q * cost)} at average cost {money(cost)} · reason <b>{f.reason}</b> saved on the record</div></>)
    : (f.loc && f.qty !== '' && <>
      <div>{nm(f.loc)}: system <b>{qty(onHand(f.loc))}</b> → counted <b>{qty(q)}</b> = variance <b className={q - onHand(f.loc) < 0 ? 'text-red-700' : 'text-emerald-700'}>{q - onHand(f.loc) > 0 ? '+' : ''}{qty(q - onHand(f.loc))}</b></div>
      <div className="text-xs text-stone-500">Inventory {q - onHand(f.loc) < 0 ? '▼' : '▲'} {money(Math.abs(q - onHand(f.loc)) * cost)} · reason <b>{f.reason}</b> saved on the record</div></>)
  return (
    <Modal open={!!action} onClose={onClose} title={`${title}: ${it.name}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={run.isPending} onClick={() => run.mutate()}>Save</Button></>}>
      <div className="space-y-3">
        {action.type === 'transfer' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="From"><Select placeholder="Choose…" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} options={locOpts} /></Field>
            <Field label="To"><Select placeholder="Choose…" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} options={locOpts} /></Field>
          </div>
        ) : (
          <Field label="Location"><Select placeholder="Choose…" value={f.loc} onChange={(e) => setF({ ...f, loc: e.target.value })} options={locOpts} /></Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          {action.type === 'adjust' && <Field label="Direction"><Select value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })} options={[{ value: '-', label: 'Decrease (−)' }, { value: '+', label: 'Increase (+)' }]} /></Field>}
          <Field label={action.type === 'count' ? 'Counted quantity' : 'Quantity'} hint={action.type === 'count' && f.loc ? `System shows ${qty(onHand(f.loc))} — variance ${qty(Number(f.qty || 0) - onHand(f.loc))}` : null}>
            <Input type="number" min="0" step="any" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} autoFocus /></Field>
          {action.type !== 'transfer' && <Field label="Reason code"><Select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} options={reasons.map((r) => ({ value: r.code, label: `${r.code} — ${r.description}` }))} /></Field>}
        </div>
        <Field label="Note"><Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {preview && <div className="rounded-lg border border-brand-200 bg-brand-50/50 p-3 text-sm"><div className="text-xs font-semibold uppercase tracking-wide text-stone-500">Preview of the change</div>{preview}</div>}
        {action.type !== 'transfer' && <p className="text-xs text-stone-500">Adjustments are valued at weighted-average cost and posted to the “Inventory Shrinkage &amp; Adjustments” expense account on the P&amp;L.</p>}
      </div>
    </Modal>
  )
}

// Every open order line that is due but can't be filled from stock: who is waiting, since when, and where it goes
function BackorderList({ open, onClose }) {
  const nav = useNavigate()
  const { data = [], isLoading } = useQuery({ enabled: open, queryKey: ['backorders'], queryFn: () => rpc('backorder_list').then((rs) => rs.map((r, i) => ({ ...r, _k: i }))) })
  const [tab, setTab] = useState('need')
  // fully covered = an open PO / production order will bring enough for this line
  const covered = data.filter((r) => r.cover_ref && Number(r.uncovered) === 0)
  const need = data.filter((r) => !(r.cover_ref && Number(r.uncovered) === 0))
  const rows = tab === 'need' ? need : covered
  return (
    <Modal open={open} onClose={onClose} title={`Backordered items — ${data.length} order line${data.length === 1 ? '' : 's'} waiting`} size="2xl">
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'need', label: `Needs ordering (${need.length})` }, { value: 'onorder', label: `Already on order (${covered.length})` }]} />
      {tab === 'need' && need.length > 0 && <p className="mb-2 text-xs text-amber-700">Nothing incoming covers these yet — click a row and use <b>Order the missing items</b> on the sales order.</p>}
      {tab === 'onorder' && covered.length > 0 && <p className="mb-2 text-xs text-emerald-700">An open purchase or production order will cover these — no action needed except to follow up if it runs late.</p>}
      {isLoading ? <p className="py-6 text-center text-sm text-stone-500">Loading…</p> : (
        <Table rows={rows} rowKey="_k" empty={tab === 'need' ? (data.length ? 'Every backordered line is already covered by an incoming order. ✓' : 'Nothing on backorder — every due order can be filled from stock. 🎉') : 'Nothing is on order for the backordered lines yet.'} onRowClick={(r) => { onClose(); nav(`/sales/${r.order_id}`) }} columns={[
          { label: 'Item', sort: (r) => r.item, render: (r) => <div><div className="font-medium">{r.item}</div><div className="text-xs text-stone-500">{r.sku}</div></div> },
          { label: 'Short', num: true, sort: (r) => Number(r.short), render: (r) => <span className="font-semibold text-red-700">{qty(r.short)} <span className="text-xs font-normal text-stone-500">of {qty(r.ordered)} {r.uom}</span></span> },
          { label: 'Order', sort: (r) => r.number, render: (r) => <div><div className="font-medium text-brand-700">{r.number}</div><div className="text-xs text-stone-500">ordered {fmtDate(r.placed)}{r.split_from ? ` · split from ${r.split_from}` : ''}</div></div> },
          { label: 'Customer', sort: (r) => r.customer || '', render: (r) => <div>{r.customer || 'Walk-in'}{r.phone && <div className="text-xs text-stone-500">{r.phone}</div>}</div> },
          { label: 'On backorder since', sort: (r) => r.since, render: (r) => <span>{fmtDate(r.since)}<span className="block text-xs text-red-600">{Math.max(0, Math.round((Date.now() - new Date(r.since + 'T12:00:00')) / 864e5))} days</span></span> },
          { label: 'Deliver to', render: (r) => <span className="block min-w-[170px] max-w-[230px] whitespace-normal text-xs">{r.deliver_to}</span> },
          { label: 'Est. available', sort: (r) => r.eta, render: (r) => <div><b>{fmtDate(r.eta)}</b>
              <div className={cx('mt-0.5 max-w-[200px] whitespace-normal text-[11px]', r.cover_ref ? 'text-emerald-700' : 'text-amber-700')}>{r.cover_ref ? <>Based on open order <b>{r.cover_ref}</b> due {fmtDate(r.cover_due)}</> : r.eta_basis}</div>
              {Number(r.uncovered) > 0 && Number(r.incoming_total) > 0 && <div className="text-[11px] font-semibold text-red-700">{qty(r.uncovered)} still uncovered by any order</div>}</div> },
        ]} />
      )}
      <p className="mt-3 text-xs text-stone-500">An order line is backordered when its due date has arrived and there isn't enough stock to fill it (orders due first get stock first). The estimated date comes from open purchase / production orders, or the supplier's lead time if nothing is on order. Click a row to open the order.</p>
    </Modal>
  )
}

// Live strip: the last 3 purchases — customers buying from us (sales) or us buying from suppliers (PO receipts) —
// and what each did to that item's stock. Refreshes automatically via realtime when inventory changes.
function RecentPurchases({ onOpen }) {
  const { data = [] } = useQuery({ queryKey: ['recent_purchases'], queryFn: async () => {
    const rows = await sel(supabase.from('inv_txns').select('id, ts, qty, unit_cost, txn_type, note, user_name, item_id, location_id, item:items(name, sku, uom), location:locations(name)')
      .in('txn_type', ['sale', 'receipt']).order('id', { ascending: false }).limit(3))
    // stock at that location right after each transaction = running total of the item's movements there
    return Promise.all(rows.map(async (t) => {
      const mv = await sel(supabase.from('inv_txns').select('qty').eq('item_id', t.item_id).eq('location_id', t.location_id).lte('id', t.id))
      const after = mv.reduce((x, m) => x + Number(m.qty), 0)
      return { ...t, after, before: after - Number(t.qty) }
    }))
  } })
  return (
    <div className="mt-5 rounded-xl border border-brand-200 bg-brand-50/50 p-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-sm font-semibold">Latest purchases and their effect on stock</div>
        <span className="flex items-center gap-1.5 text-[11px] text-emerald-700"><span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Live — updates as sales and receipts post</span>
      </div>
      {data.length === 0 ? <p className="text-xs text-stone-500">No purchases yet.</p> : (
        <div className="grid gap-3 md:grid-cols-3">
          {data.map((t) => {
            const sale = t.txn_type === 'sale'
            return (
              <button key={t.id} onClick={() => onOpen(t.item_id)} className="rounded-lg border border-stone-200 bg-white p-3 text-left text-sm hover:border-brand-300">
                <div className="flex items-center justify-between gap-2">
                  <Badge color={sale ? 'blue' : 'green'}>{sale ? 'Customer bought' : 'We bought (PO receipt)'}</Badge>
                  <span className="text-[11px] text-stone-500">{fmtDateTime(t.ts)}</span>
                </div>
                <div className="mt-1.5 font-medium">{t.item.name}</div>
                <div className="text-xs text-stone-500">{t.note || ''} · {t.location.name}</div>
                <div className="mt-2 flex items-baseline justify-between">
                  <span className={cx('text-lg font-bold tabular-nums', sale ? 'text-orange-700' : 'text-emerald-700')}>{sale ? '−' : '+'}{qty(Math.abs(t.qty))} {t.item.uom}</span>
                  <span className="text-xs tabular-nums text-stone-600">stock {qty(t.before)} → <b>{qty(t.after)}</b></span>
                </div>
                <div className="text-[11px] text-stone-500">Inventory value {sale ? '−' : '+'}{money(Math.abs(t.qty) * Number(t.unit_cost))} at {money(t.unit_cost)}/{t.item.uom}</div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
