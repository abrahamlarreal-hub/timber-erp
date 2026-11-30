import { useEffect, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Undo2, Search, Camera } from 'lucide-react'
import { supabase, sel, rpc } from '../lib/supabase'
import { useItems, useReasons, useInventory, useAction, useSettings } from '../lib/hooks'
import { money, fmtDate, qty } from '../lib/format'
import { Button, Card, PageHeader, Table, StatusBadge, Input, Select, Field, Textarea, Badge, Explain } from '../components/ui.jsx'
import { CameraScanner } from '../components/Barcode.jsx'
import LineEditor from '../components/LineEditor.jsx'

export default function Returns() {
  const [params] = useSearchParams()
  const [lookup, setLookup] = useState('')
  const [search, setSearch] = useState('')
  const [orderId, setOrderId] = useState(params.get('order') ? Number(params.get('order')) : null)
  const [cam, setCam] = useState(false)
  const recent = useQuery({ queryKey: ['returns'], queryFn: () => sel(supabase.from('returns').select('*, order:sales_orders!returns_sales_order_id_fkey(number, id), lines:return_lines(qty, reason_code, disposition, item:items(name))').order('ts', { ascending: false }).limit(50)) })
  const found = useQuery({ queryKey: ['find_sales', search], queryFn: () => rpc('find_sales', { p_q: search, p_limit: 30 }) })
  const find = async (code) => {
    const c = (code ?? lookup).trim()
    if (!c) return
    // exact receipt / order number → open it; anything else (name, phone, e-mail) → show matching sales
    const r = await sel(supabase.from('sales_orders').select('id').eq('number', c.toUpperCase()).maybeSingle())
    if (r) { setOrderId(r.id); setSearch('') } else setSearch(c)
  }
  return (
    <>
      <PageHeader icon={Undo2} title="Returns & Exchanges" subtitle="Find the sale, choose what comes back and why (you can split one line across reasons), then refund or exchange." />
      <Card title="1 · Find the original sale" subtitle="Scan or type the receipt number — or search by the customer's name, phone or e-mail (digital receipts are saved to the sale)">
        <div className="flex flex-wrap gap-2">
          <Input className="max-w-sm" placeholder="POS-52310 · Emily Carter · 801-555-0201 · name@email.com" value={lookup} onChange={(e) => setLookup(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} />
          <Button onClick={() => find()}><Search className="h-4 w-4" />Find</Button>
          <Button variant="secondary" onClick={() => setCam(true)}><Camera className="h-4 w-4" />Scan receipt</Button>
          {search && <Button variant="ghost" onClick={() => { setSearch(''); setLookup('') }}>Show all recent sales</Button>}
        </div>
        {!orderId && (
          <div className="mt-3 rounded-lg border border-stone-200">
            <div className="border-b border-stone-100 bg-stone-50 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-stone-500">{search ? `Sales matching "${search}"` : 'Recent sales'} — click one to start a return</div>
            <Table rows={found.data || []} dense maxHeight={300} empty={search ? 'No sales match — try the phone number or e-mail on the receipt.' : 'No sales yet.'} onRowClick={(o) => setOrderId(o.id)} columns={[
              { label: 'Receipt', render: (o) => <span className="font-medium">{o.number}</span> },
              { label: 'Date', render: (o) => fmtDate(o.date) },
              { label: 'Customer', render: (o) => <div>{o.customer || 'Walk-in'}{o.contact && <div className="text-xs text-stone-500">{o.contact}</div>}</div> },
              { label: 'Items', render: (o) => <span className="whitespace-normal text-xs">{o.items}</span> },
              { label: 'Total', num: true, render: (o) => money(o.total) },
              { label: 'Returnable', num: true, render: (o) => (Number(o.returnable) > 0 ? qty(o.returnable) : <Badge>Fully returned</Badge>) },
            ]} />
          </div>
        )}
      </Card>
      <CameraScanner open={cam} onClose={() => setCam(false)} onDetected={(t) => { setLookup(t); find(t) }} />
      {orderId && <ReturnForm key={orderId} orderId={orderId} onDone={() => setOrderId(null)} />}
      <Card className="mt-5" title="Recent returns & exchanges" padded={false}>
        <Table rows={recent.data || []} maxHeight={420} columns={[
          { label: 'RMA', render: (r) => <span className="font-medium">{r.number}</span> },
          { label: 'Type', render: (r) => <StatusBadge status={r.kind} /> },
          { label: 'Date', render: (r) => fmtDate(r.ts) },
          { label: 'Original sale', render: (r) => <Link className="text-brand-700 hover:underline" to={`/sales/${r.order?.id}`}>{r.order?.number}</Link> },
          { label: 'Items / reason', render: (r) => r.lines.map((l, i) => <div key={i} className="text-xs">{qty(l.qty)}× {l.item.name} — <b>{l.reason_code}</b> → {l.disposition}</div>) },
          { label: 'Refund', num: true, render: (r) => money(r.refund_amount) },
          { label: 'Net due from customer', num: true, render: (r) => money(r.net_due_from_customer) },
        ]} />
      </Card>
    </>
  )
}

function ReturnForm({ orderId, onDone }) {
  const items = useItems().data || []
  const inv = useInventory().data || []
  const taxRate = Number(useSettings().data?.map.tax_rate || 0)
  const reasons = (useReasons().data || []).filter((r) => ['return', 'quality'].includes(r.category) && !r.code.startsWith('SC-') && !r.code.startsWith('RW-'))
  const { data: o } = useQuery({ queryKey: ['order', orderId], queryFn: () => sel(supabase.from('sales_orders').select('*, customer:customers(name), location:locations(*), lines:sales_order_lines(*, item:items(name, sku))').eq('id', orderId).single()) })
  const [sel_, setSel] = useState({}) // so_line_id -> [{qty, reason, disposition}]
  const [exch, setExch] = useState([])
  const [notes, setNotes] = useState('')
  useEffect(() => { setSel({}) }, [orderId])
  const process = useAction(() => rpc('process_return', {
    p_order: orderId,
    p_lines: Object.entries(sel_).flatMap(([id, parts]) => parts.filter((v) => Number(v.qty) > 0).map((v) => ({ so_line_id: Number(id), qty: Number(v.qty), reason_code: v.reason, disposition: v.disposition }))),
    p_exchange_lines: exch.length ? exch.map((l) => ({ item_id: l.item_id, qty: Number(l.qty) })) : null,
    p_notes: notes || null,
  }), { success: (rid) => `Return processed — inventory and financials updated`, onSuccess: onDone })
  if (!o) return null
  if (!['Fulfilled', 'Closed'].includes(o.status)) return <Card className="mt-5"><p className="text-sm">Order {o.number} is <StatusBadge status={o.status} /> — only fulfilled sales can be returned.</p></Card>
  const parts = (l) => sel_[l.id] || [{ qty: '', reason: 'CHG', disposition: 'Restock' }]
  const taken = (l) => parts(l).reduce((s, p) => s + Number(p.qty || 0), 0)
  const refund = o.lines.reduce((s, l) => s + (Number(l.net_amount) + Number(l.tax_amount)) / Number(l.qty) * taken(l), 0)
  const over = o.lines.some((l) => taken(l) > Number(l.qty) - Number(l.qty_returned))
  const exTotal = exch.reduce((s, l) => s + Number(l.qty) * Number(l.unit_price), 0) * (1 + taxRate)
  const setPart = (l, i, patch) => setSel({ ...sel_, [l.id]: parts(l).map((p, j) => (j === i ? { ...p, ...patch } : p)) })
  const addPart = (l) => setSel({ ...sel_, [l.id]: [...parts(l), { qty: '', reason: 'DAMAGED', disposition: 'Quality Hold' }] })
  const delPart = (l, i) => setSel({ ...sel_, [l.id]: parts(l).filter((_, j) => j !== i) })
  const reasonOpts = reasons.map((r) => ({ value: r.code, label: `${r.code} — ${r.description}` }))
  return (
    <Card className="mt-5" title={`Return against ${o.number}`} subtitle={`${o.customer?.name || 'Walk-in'} · ${o.location.name} · sold ${fmtDate(o.fulfilled_at)}`}>
      <div className="space-y-3">
        {o.lines.map((l) => {
          const left = Number(l.qty) - Number(l.qty_returned)
          return (
            <div key={l.id} className={`rounded-lg border p-3 ${taken(l) > left ? 'border-red-300 bg-red-50' : 'border-stone-200'}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div><span className="font-medium">{l.item.name}</span> <span className="text-xs text-stone-500">{l.item.sku} · paid {money((Number(l.net_amount) + Number(l.tax_amount)) / Number(l.qty))}/ea incl. tax</span></div>
                <div className="text-xs text-stone-500">Sold <b>{qty(l.qty)}</b> · returnable <b>{qty(left)}</b>{taken(l) > 0 && <> · returning <b className={taken(l) > left ? 'text-red-700' : 'text-brand-700'}>{qty(taken(l))}</b></>}</div>
              </div>
              {left <= 0 ? <p className="mt-1 text-xs text-stone-400">Already fully returned.</p> : (
                <div className="mt-2 space-y-1.5">
                  {parts(l).map((p, i) => (
                    <div key={i} className="flex flex-wrap items-center gap-2">
                      <Input type="number" min="0" max={left} placeholder="Qty" className="w-20 py-1" value={p.qty} onChange={(e) => setPart(l, i, { qty: e.target.value })} />
                      <span className="text-xs text-stone-500">because</span>
                      <Select className="w-64 py-1" value={p.reason} onChange={(e) => { const r = e.target.value; setPart(l, i, { reason: r, disposition: r.startsWith('QF') || r === 'DAMAGED' ? 'Quality Hold' : 'Restock' }) }} options={reasonOpts} />
                      <Select className="w-52 py-1" value={p.disposition} onChange={(e) => setPart(l, i, { disposition: e.target.value })} options={[{ value: 'Restock', label: 'Restock (sellable)' }, { value: 'Quality Hold', label: 'Quality Hold' }]} />
                      {parts(l).length > 1 && <button type="button" className="text-xs text-stone-400 hover:text-red-600" onClick={() => delPart(l, i)}>remove</button>}
                    </div>
                  ))}
                  <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => addPart(l)}>+ Split — some of these for a different reason</button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <div className="mt-4">
        <div className="label">Exchange for (optional)</div>
        <LineEditor items={items.filter((i) => i.sellable && Number(i.price) > 0)} lines={exch} setLines={setExch}
          stockFor={(id) => Number(inv.find((r) => r.item_id === id && r.location_id === o.location_id)?.qty || 0)} />
      </div>
      <Field label="Notes" className="mt-3"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-stone-50 p-3">
        <div className="text-sm">
          Refund <b>{money(refund)}</b>{exch.length > 0 && <> · Exchange items ≈ <b>{money(exTotal)}</b> · {exTotal - refund >= 0 ? <>Customer pays <b>{money(exTotal - refund)}</b></> : <>Refund difference <b>{money(refund - exTotal)}</b></>}</>}
        </div>
        <div className="flex gap-2"><Button variant="secondary" onClick={onDone}>Cancel</Button>
          <Button loading={process.isPending} disabled={refund <= 0 || over} onClick={() => process.mutate()}>{exch.length ? 'Process exchange' : 'Process return'}</Button></div>
      </div>
      <div className="mt-3"><Explain title="What happens in the books">
        <p><b>Inventory:</b> returned units go back to {o.location.name} at their original cost — or to <b>Quality Hold</b> (not sellable) when the reason is a quality failure, so defects are inspected before restocking or scrapping.</p>
        <p><b>Revenue:</b> the net price paid is debited to <i>Sales Returns &amp; Allowances</i> (a contra-revenue account, so the P&amp;L shows gross sales, returns and net sales separately) and sales tax is reversed.</p>
        <p><b>Cost:</b> COGS is credited and Inventory debited by the original unit cost, so gross margin is corrected.</p>
        <p><b>Exchange:</b> the replacement is recorded as a new sale (inventory out, revenue, COGS) linked to this RMA; the customer pays or receives the difference.</p>
      </Explain></div>
    </Card>
  )
}
