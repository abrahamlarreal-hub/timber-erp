import { useEffect, useState } from 'react'
import { useSearchParams, Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Undo2, Search, Camera } from 'lucide-react'
import { supabase, sel, rpc } from '../lib/supabase'
import { useItems, useReasons, useInventory, useAction, useSettings, useCustomers, useLocations } from '../lib/hooks'
import { fmtTime } from '../lib/pickup'
import { money, fmtDate, qty } from '../lib/format'
import { Button, Card, PageHeader, Table, StatusBadge, Input, Select, Field, Textarea, Badge, Explain, Tabs } from '../components/ui.jsx'
import { CameraScanner, ScanInput, BarcodeSvg } from '../components/Barcode.jsx'
import LineEditor from '../components/LineEditor.jsx'

export default function Returns() {
  const [params] = useSearchParams()
  const [mode, setMode] = useState('receipt')
  const [lookup, setLookup] = useState('')
  const [f, setF] = useState({ q: '', of: '', ot: '', df: '', dt: '' })
  const [orderId, setOrderId] = useState(params.get('order') ? Number(params.get('order')) : null)
  const [cam, setCam] = useState(false)
  const recent = useQuery({ queryKey: ['returns'], queryFn: () => sel(supabase.from('returns').select('*, order:sales_orders!returns_sales_order_id_fkey(number, id), credit:store_credits!returns_store_credit_id_fkey(code, balance), lines:return_lines(qty, reason_code, disposition, item:items(name))').order('ts', { ascending: false }).limit(50)) })
  const found = useQuery({ queryKey: ['find_sales', f], queryFn: () => rpc('find_sales', { p_q: f.q || null, p_limit: 100,
    p_order_from: f.of || null, p_order_to: f.ot || null, p_done_from: f.df || null, p_done_to: f.dt || null }) })
  // scanning / typing an exact receipt number opens that receipt's return page straight away
  const find = async (code) => {
    const c = (code ?? lookup).trim()
    const r = c ? await sel(supabase.from('sales_orders').select('id').eq('number', c.toUpperCase()).maybeSingle()) : null
    if (r) { setOrderId(r.id); setLookup('') } else setF({ ...f, q: c })
  }
  const anyFilter = f.q || f.of || f.ot || f.df || f.dt
  return (
    <>
      <PageHeader icon={Undo2} title="Returns & Exchanges" subtitle="Return against a receipt (refund or exchange), or without a receipt for store credit. Split one line across reasons when needed." />
      <Tabs value={mode} onChange={(m) => { setMode(m); setOrderId(null) }} tabs={[{ value: 'receipt', label: 'With a receipt' }, { value: 'noreceipt', label: 'No receipt → store credit' }, { value: 'credits', label: 'Store credits issued' }]} />
      {mode === 'noreceipt' ? <NoReceiptReturn /> : mode === 'credits' ? <CreditList /> : (<>
      <Card title="1 · Find the receipt" subtitle="Scan the barcode on the receipt (opens it straight away), or filter every past receipt by item, customer, phone/e-mail, order date or pickup/fulfilment date">
        <div className="flex flex-wrap gap-2">
          <Input autoFocus className="max-w-md" placeholder="Scan or type: POS-52310 · item name · customer · phone · e-mail" value={lookup} onChange={(e) => setLookup(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && find()} />
          <Button onClick={() => find()}><Search className="h-4 w-4" />Find</Button>
          <Button variant="secondary" onClick={() => setCam(true)}><Camera className="h-4 w-4" />Scan receipt</Button>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Item / customer / receipt"><Input value={f.q} placeholder="e.g. walnut, Emily" onChange={(e) => setF({ ...f, q: e.target.value })} /></Field>
          <Field label="Ordered from"><Input type="date" value={f.of} onChange={(e) => setF({ ...f, of: e.target.value })} /></Field>
          <Field label="Ordered to"><Input type="date" value={f.ot} onChange={(e) => setF({ ...f, ot: e.target.value })} /></Field>
          <Field label="Picked up / fulfilled from"><Input type="date" value={f.df} onChange={(e) => setF({ ...f, df: e.target.value })} /></Field>
          <Field label="Picked up / fulfilled to"><Input type="date" value={f.dt} onChange={(e) => setF({ ...f, dt: e.target.value })} /></Field>
        </div>
        {anyFilter && <button className="mt-2 text-xs text-brand-700 hover:underline" onClick={() => { setF({ q: '', of: '', ot: '', df: '', dt: '' }); setLookup('') }}>Clear filters</button>}
        {!orderId && (
          <div className="mt-3 rounded-lg border border-stone-200">
            <div className="border-b border-stone-100 bg-stone-50 px-3 py-1.5 text-xs font-semibold uppercase tracking-wide text-stone-500">{anyFilter ? `${(found.data || []).length} matching receipts` : 'Most recent receipts'} — click one to start the return</div>
            <Table rows={found.data || []} dense maxHeight={340} empty="No receipts match — try fewer filters, or use 'No receipt → store credit'." onRowClick={(o) => setOrderId(o.id)} columns={[
              { label: 'Receipt', sort: (o) => o.number, render: (o) => <span className="font-medium">{o.number}</span> },
              { label: 'Ordered', sort: (o) => o.ordered, render: (o) => fmtDate(o.ordered) },
              { label: 'Picked up / fulfilled', sort: (o) => o.date, render: (o) => <span>{fmtDate(o.date)}{o.pickup_time && <span className="block text-xs text-stone-500">pickup {fmtTime(o.pickup_time)}</span>}</span> },
              { label: 'Customer', sort: (o) => o.customer || '', render: (o) => <div>{o.customer || 'Walk-in'}{o.contact && <div className="text-xs text-stone-500">{o.contact}</div>}</div> },
              { label: 'Items', render: (o) => <span className="whitespace-normal text-xs">{o.items}</span> },
              { label: 'Total', num: true, sort: (o) => Number(o.total), render: (o) => money(o.total) },
              { label: 'Returnable', num: true, render: (o) => (Number(o.returnable) > 0 ? qty(o.returnable) : <Badge>Fully returned</Badge>) },
            ]} />
          </div>
        )}
      </Card>
      <CameraScanner open={cam} onClose={() => setCam(false)} onDetected={(t) => { setLookup(t); find(t) }} />
      {orderId && <ReturnForm key={orderId} orderId={orderId} onDone={() => setOrderId(null)} />}
      </>)}
      <Card className="mt-5" title="Recent returns & exchanges" padded={false}>
        <Table rows={recent.data || []} maxHeight={420} columns={[
          { label: 'RMA', render: (r) => <span className="font-medium">{r.number}</span> },
          { label: 'Type', render: (r) => <StatusBadge status={r.kind} /> },
          { label: 'Date', render: (r) => fmtDate(r.ts) },
          { label: 'Original sale', render: (r) => (r.order ? <Link className="text-brand-700 hover:underline" to={`/sales/${r.order.id}`}>{r.order.number}</Link> : <span className="text-xs text-stone-500">No receipt{r.credit ? ` · credit ${r.credit.code}` : ''}</span>) },
          { label: 'Items / reason', render: (r) => r.lines.map((l, i) => <div key={i} className="text-xs">{qty(l.qty)}× {l.item.name} — <b>{l.reason_code}</b> → {l.disposition}</div>) },
          { label: 'Refund / credit', num: true, render: (r) => money(r.refund_amount) },
          { label: 'Net due from customer', num: true, render: (r) => money(r.net_due_from_customer) },
        ]} />
      </Card>
    </>
  )
}

// Return without a receipt: items go back to stock (or Quality Hold) and the customer gets store credit for today's price
function NoReceiptReturn() {
  const items = (useItems().data || []).filter((i) => i.sellable && Number(i.price) > 0)
  const customers = useCustomers().data || []
  const locs = (useLocations().data || []).filter((l) => l.sellable)
  const reasons = (useReasons().data || []).filter((r) => ['return', 'quality'].includes(r.category) && !r.code.startsWith('SC-') && !r.code.startsWith('RW-'))
  const [cust, setCust] = useState('')
  const [loc, setLoc] = useState('')
  const [lines, setLines] = useState([])
  const [notes, setNotes] = useState('')
  const [done, setDone] = useState(null)
  const location = Number(loc || locs.find((l) => l.kind === 'retail')?.id)
  const add = (it) => setLines((ls) => (ls.some((l) => l.item_id === it.id) ? ls.map((l) => (l.item_id === it.id ? { ...l, qty: Number(l.qty) + 1 } : l)) : [...ls, { item_id: it.id, qty: 1, reason: 'GIFT', disposition: 'Restock' }]))
  const upd = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)))
  const credit = lines.reduce((s, l) => s + Number(l.qty || 0) * Number(items.find((i) => i.id === l.item_id)?.price || 0), 0)
  const go = useAction(() => rpc('process_noreceipt_return', { p_customer: cust ? Number(cust) : null, p_location: location,
    p_lines: lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty), reason_code: l.reason, disposition: l.disposition })), p_notes: notes || null }),
  { success: (r) => `Store credit ${r.credit_code} issued for ${money(r.amount)}`, onSuccess: (r) => { setDone(r); setLines([]); setNotes('') } })
  return (
    <Card title="Return without a receipt" subtitle="No original sale to refund against, so the customer gets store credit for the item's current price (no cash back). Items go back to stock, or to Quality Hold if damaged.">
      {done && <div className="mb-4 rounded-lg border-2 border-emerald-300 bg-emerald-50 p-4 text-center">
        <div className="text-xs uppercase tracking-wide text-emerald-700">Store credit issued</div>
        <div className="font-mono text-3xl font-bold">{done.credit_code}</div>
        <div className="text-lg">{money(done.amount)}</div>
        <div className="mt-2 flex justify-center"><BarcodeSvg value={done.credit_code} height={40} /></div>
        <p className="mt-1 text-xs text-stone-600">Give the customer this code. At the POS, enter or scan it under “Store credit” to pay with it. {done.number}</p>
      </div>}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Customer (optional)" hint="Links the credit to their account"><Select placeholder="Walk-in / unknown" value={cust} onChange={(e) => setCust(e.target.value)} options={customers.map((c) => ({ value: c.id, label: c.name }))} /></Field>
        <Field label="Returned at"><Select value={location || ''} onChange={(e) => setLoc(e.target.value)} options={locs.map((l) => ({ value: l.id, label: l.name }))} /></Field>
        <Field label="Scan or pick the item"><ScanInput items={items} onItem={add} continuous placeholder="Scan item barcode…" /></Field>
      </div>
      <select className="input mt-2" value="" onChange={(e) => e.target.value && add(items.find((i) => i.id === Number(e.target.value)))}>
        <option value="">+ Add item…</option>
        {[...new Set(items.map((i) => i.category))].sort().map((c) => <optgroup key={c} label={c}>{items.filter((i) => i.category === c).map((i) => <option key={i.id} value={i.id}>{i.name} — {money(i.price)}</option>)}</optgroup>)}
      </select>
      {lines.length > 0 && <div className="mt-3 space-y-2">{lines.map((l, i) => { const it = items.find((x) => x.id === l.item_id); return (
        <div key={l.item_id} className="flex flex-wrap items-center gap-2 rounded-lg border border-stone-200 p-2">
          <span className="min-w-[180px] flex-1 font-medium">{it?.name} <span className="text-xs text-stone-500">{money(it?.price)}/ea</span></span>
          <Input type="number" min="1" className="w-20 py-1" value={l.qty} onChange={(e) => upd(i, { qty: e.target.value })} />
          <Select className="w-60 py-1" value={l.reason} onChange={(e) => { const r = e.target.value; upd(i, { reason: r, disposition: r.startsWith('QF') || r === 'DAMAGED' ? 'Quality Hold' : 'Restock' }) }} options={reasons.map((r) => ({ value: r.code, label: `${r.code} — ${r.description}` }))} />
          <Select className="w-48 py-1" value={l.disposition} onChange={(e) => upd(i, { disposition: e.target.value })} options={[{ value: 'Restock', label: 'Restock (sellable)' }, { value: 'Quality Hold', label: 'Quality Hold' }]} />
          <span className="w-20 text-right tabular-nums">{money(Number(l.qty || 0) * Number(it?.price || 0))}</span>
          <button className="text-xs text-stone-400 hover:text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}>remove</button>
        </div>) })}</div>}
      <Field label="Notes" className="mt-3"><Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Gift, no receipt — customer showed ID" /></Field>
      <div className="mt-4 flex items-center justify-between rounded-lg bg-stone-50 p-3">
        <span className="text-sm">Store credit to issue: <b className="text-lg">{money(credit)}</b></span>
        <Button disabled={!lines.length} loading={go.isPending} onClick={() => go.mutate()}>Issue store credit</Button>
      </div>
      <div className="mt-3"><Explain title="What happens in the books">
        <p><b>Revenue</b> is reduced through <i>Sales Returns &amp; Allowances</i> for the item's current price, and the same amount is added to <i>Store Credit Liability</i> — money we owe the customer in goods, not cash. <b>Inventory</b> goes back up (and COGS down) at average cost. When the credit is spent at the POS, the liability goes down instead of cash coming in.</p>
      </Explain></div>
    </Card>
  )
}

function CreditList() {
  const { data = [] } = useQuery({ queryKey: ['store_credits'], queryFn: () => sel(supabase.from('store_credits').select('*').order('created_at', { ascending: false })) })
  const owed = data.reduce((s, c) => s + Number(c.balance), 0)
  return (
    <Card title={`Store credits issued — ${money(owed)} still owed to customers`} padded={false}>
      <Table rows={data} empty="No store credit issued yet." columns={[
        { label: 'Code', render: (c) => <span className="font-mono font-semibold">{c.code}</span> },
        { label: 'Issued', sort: (c) => c.created_at, render: (c) => fmtDate(c.created_at) },
        { label: 'Customer', render: (c) => c.customer_name || 'Walk-in' },
        { label: 'Amount', num: true, render: (c) => money(c.amount) },
        { label: 'Balance', num: true, render: (c) => <b className={Number(c.balance) > 0 ? '' : 'text-stone-400'}>{money(c.balance)}</b> },
        { label: 'Last used', render: (c) => fmtDate(c.last_used_at) },
        { label: 'By', render: (c) => c.created_by },
      ]} />
    </Card>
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
  const [posted, setPosted] = useState(null)
  useEffect(() => { setSel({}) }, [orderId])
  const retLines = Object.entries(sel_).flatMap(([id, parts]) => parts.filter((v) => Number(v.qty) > 0).map((v) => ({ so_line_id: Number(id), qty: Number(v.qty), reason_code: v.reason, disposition: v.disposition })))
  const exLines = exch.filter((l) => Number(l.qty) > 0).map((l) => ({ item_id: l.item_id, qty: Number(l.qty) }))
  // the same calculation the database uses when it posts — preview, posting and receipt always agree
  const quote = useQuery({ enabled: retLines.length > 0, queryKey: ['quote_return', orderId, retLines, exLines], queryFn: () => rpc('quote_return', { p_order: orderId, p_lines: retLines, p_exchange_lines: exLines }) }).data
  const process = useAction(() => rpc('process_return', {
    p_order: orderId, p_lines: retLines, p_exchange_lines: exLines.length ? exLines : null, p_notes: notes || null,
  }), { success: () => 'Return posted — inventory and financials updated', onSuccess: (rid) => setPosted(rid) })
  if (!o) return null
  if (posted) return <PostedReturn id={posted} onDone={onDone} />
  if (!['Fulfilled', 'Closed'].includes(o.status)) return <Card className="mt-5"><p className="text-sm">Order {o.number} is <StatusBadge status={o.status} /> — only fulfilled sales can be returned.</p></Card>
  const parts = (l) => sel_[l.id] || [{ qty: '', reason: 'CHG', disposition: 'Restock' }]
  const taken = (l) => parts(l).reduce((s, p) => s + Number(p.qty || 0), 0)
  const over = o.lines.some((l) => taken(l) > Number(l.qty) - Number(l.qty_returned))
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
                      <Select className="w-52 py-1" value={p.disposition} onChange={(e) => setPart(l, i, { disposition: e.target.value })} options={[{ value: 'Restock', label: 'Restock (sellable)' }, { value: 'Quality Hold', label: 'Quality Hold (not sellable)' }]} />
                      {parts(l).length > 1 && <button type="button" className="text-xs text-stone-400 hover:text-red-600" onClick={() => delPart(l, i)}>remove</button>}
                      {Number(p.qty) > 0 && <span className={`w-full pl-1 text-[11px] ${p.disposition === 'Quality Hold' ? 'text-amber-700' : 'text-emerald-700'}`}>{p.disposition === 'Quality Hold'
                        ? `→ Quality Hold: unavailable for sale while it is inspected (moved to the QA area, not ${o.location.name}).`
                        : `→ Restock: back on the shelf at ${o.location.name} and available to sell — use for items in good condition.`}</span>}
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
      <div className="mt-4 rounded-lg border border-stone-200 bg-stone-50 p-3">
        {!quote ? <p className="text-sm text-stone-500">Enter a quantity to return to see the refund.</p> : (
          <div className="grid gap-4 md:grid-cols-[1fr_auto]">
            <table className="w-full max-w-md text-sm tabular-nums">
              <tbody>
                <tr><td className="py-0.5 text-stone-600">Original amount paid (returned items)</td><td className="text-right">{money(quote.refund_total)}</td></tr>
                <tr><td className="py-0.5 pl-4 text-xs text-stone-500">price paid after discounts</td><td className="text-right text-xs text-stone-500">{money(quote.refund_net)}</td></tr>
                <tr><td className="py-0.5 pl-4 text-xs text-stone-500">sales tax reversed</td><td className="text-right text-xs text-stone-500">{money(quote.refund_tax)}</td></tr>
                {quote.replacement.length > 0 && <>
                  <tr><td className="py-0.5 text-stone-600">Replacement total</td><td className="text-right">{money(quote.replacement_total)}</td></tr>
                  <tr><td className="py-0.5 pl-4 text-xs text-stone-500">{quote.replacement.map((x) => `${qty(x.qty)} × ${x.name}`).join(', ')}</td><td className="text-right text-xs text-stone-500">{money(quote.replacement_net)} + {money(quote.replacement_tax)} tax</td></tr>
                </>}
                <tr className="border-t border-stone-300 font-semibold">
                  <td className="pt-1.5">{quote.replacement.length ? quote.outcome : 'Customer receives'}</td>
                  <td className={`pt-1.5 text-right text-lg ${quote.balance > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>{money(Math.abs(quote.replacement.length ? quote.balance : quote.refund_total))}</td>
                </tr>
                {quote.replacement.length > 0 && <tr><td colSpan={2} className="pt-0.5 text-[11px] text-stone-500">{money(quote.replacement_total)} replacement − {money(quote.refund_total)} returned = {money(quote.balance)}</td></tr>}
              </tbody>
            </table>
            <div className="flex items-end gap-2"><Button variant="secondary" onClick={onDone}>Cancel</Button>
              <Button loading={process.isPending} disabled={!retLines.length || over} onClick={() => process.mutate()}>{exLines.length ? 'Process exchange' : 'Process return'}</Button></div>
          </div>
        )}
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

// Shown right after a return/exchange posts: what happened, where it went, and where to verify it
function PostedReturn({ id, onDone }) {
  const { data: r } = useQuery({ queryKey: ['posted_return', id], queryFn: () => sel(supabase.from('returns')
    .select('*, order:sales_orders!returns_sales_order_id_fkey(id, number), exch:sales_orders!returns_exchange_order_id_fkey(id, number, total), lines:return_lines(qty, reason_code, disposition, refund_net, refund_tax, item:items(id, name, uom), location:locations(name))').eq('id', id).single()) })
  if (!r) return <Card className="mt-5"><p className="text-sm text-stone-500">Loading…</p></Card>
  const bal = Number(r.net_due_from_customer)
  return (
    <Card className="mt-5 border-2 border-emerald-300" title={<span className="flex items-center gap-2">✅ {r.number} posted — {r.kind}</span>} subtitle={`Against ${r.order?.number || 'no receipt'} · ${fmtDate(r.ts)} · by ${r.created_by_name}`}>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs uppercase text-stone-500"><th className="py-1">Returned item</th><th className="text-right">Qty</th><th>Reason</th><th>Destination</th><th className="text-right">Refund (incl. tax)</th><th></th></tr></thead>
        <tbody className="divide-y divide-stone-100">{r.lines.map((l, i) => (
          <tr key={i}><td className="py-1.5 font-medium">{l.item.name}</td><td className="text-right">{qty(l.qty)} {l.item.uom}</td><td>{l.reason_code}</td>
            <td>{l.disposition === 'Quality Hold' ? <Badge color="amber">Quality Hold — {l.location.name}</Badge> : <Badge color="green">Restocked — {l.location.name}</Badge>}</td>
            <td className="text-right tabular-nums">{money(Number(l.refund_net) + Number(l.refund_tax))}</td>
            <td className="text-right"><Link className="text-xs text-brand-700 hover:underline" to={`/inventory?item=${l.item.id}`}>Inventory movement →</Link></td></tr>))}</tbody>
      </table>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-stone-50 p-3 text-sm">
        <div>
          {r.exch && <div>Replacement sale <Link className="font-medium text-brand-700 hover:underline" to={`/sales/${r.exch.id}`}>{r.exch.number}</Link>: {money(r.exch.total)}</div>}
          <div className="text-base font-semibold">{bal > 0.004 ? `Customer owes ${money(bal)}` : bal < -0.004 ? `Customer receives ${money(-bal)}` : 'Even exchange — nothing to pay'}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/financials?tab=activity&q=${r.number}`}><Button size="sm" variant="secondary">Financial posting →</Button></Link>
          {r.order && <Link to={`/sales/${r.order.id}`}><Button size="sm" variant="secondary">Original sale {r.order.number}</Button></Link>}
          <Button size="sm" onClick={onDone}>Done</Button>
        </div>
      </div>
    </Card>
  )
}
