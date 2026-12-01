import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Building2, Plus, Pencil, Phone, Mail, UserX, RotateCcw } from 'lucide-react'
import { supabase, sel, rpc } from '../lib/supabase'
import { useAction, useSuppliers, useItems } from '../lib/hooks'
import { useAuth } from '../lib/auth.jsx'
import { money, fmtDate, pct, num, daysBetween, qty, isoDate, addDays } from '../lib/format'
import { Button, Card, PageHeader, Table, Modal, Field, Input, Textarea, Badge, StatusBadge, Explain, Select, Tabs, cx } from '../components/ui.jsx'
import { productImage } from '../lib/productArt'

const ratingColor = { Keep: 'border-emerald-300 bg-emerald-50', Watch: 'border-amber-300 bg-amber-50', Replace: 'border-red-300 bg-red-50', New: 'border-stone-200 bg-white' }

function Meter({ value, good = 90, warn = 75 }) {
  const v = Math.max(0, Math.min(100, Number(value || 0)))
  return (
    <div className="h-1.5 w-full rounded-full bg-stone-200">
      <div className={cx('h-1.5 rounded-full', v >= good ? 'bg-emerald-500' : v >= warn ? 'bg-amber-500' : 'bg-red-500')} style={{ width: `${v}%` }} />
    </div>
  )
}

export default function Suppliers() {
  const { data: all = [] } = useQuery({ queryKey: ['scorecard'], queryFn: () => sel(supabase.from('v_supplier_scorecard').select('*').order('score', { ascending: false, nullsFirst: false })) })
  const sups = useSuppliers().data || []
  const items = useItems().data || []
  const { isManager } = useAuth()
  const info = Object.fromEntries(sups.map((x) => [x.id, x]))
  const cards = all.filter((c) => c.active && !info[c.supplier_id]?.is_backup)
  const [tab, setTab] = useState('primary')
  const [skus, setSkus] = useState(null)
  const former = all.filter((c) => !c.active).map((c) => ({ ...c, dropped_at: info[c.supplier_id]?.dropped_at, drop_reason: info[c.supplier_id]?.drop_reason }))
    .sort((a, b) => String(b.dropped_at).localeCompare(String(a.dropped_at)))
  const [edit, setEdit] = useState(null)
  const [detail, setDetail] = useState(null)
  const [drop, setDrop] = useState(null)
  const reinstate = useAction((id) => rpc('reinstate_supplier', { p_id: id }), { success: 'Supplier reinstated' })
  return (
    <>
      <PageHeader icon={Building2} title="Suppliers & Scorecard" subtitle="Every measure is computed from purchase order history — receipts vs. expected dates, quantities, and payments."
        actions={<Button onClick={() => setEdit({})}><Plus className="h-4 w-4" />Add supplier</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'primary', label: `Scorecard (${cards.length})` }, { value: 'backup', label: `Back-up suppliers (${all.filter((c) => c.active && info[c.supplier_id]?.is_backup).length})` }]} />
      {tab === 'backup' ? <BackupSuppliers all={all} info={info} items={items} onSkus={setSkus} /> : <>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <div key={c.supplier_id} className={cx('rounded-xl border-2 p-4 shadow-sm', ratingColor[c.rating])}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <button onClick={() => setDetail(c)} className="text-left font-semibold hover:underline">{c.name}</button>
                <div className="text-xs text-stone-600">{c.contact_name} · Net {c.payment_terms_days} · quoted {c.quoted_lead_days}d</div>
              </div>
              <div className="text-right">
                <div className="text-3xl font-bold tabular-nums leading-none">{c.score ?? '—'}</div>
                <div className="mt-1"><StatusBadge status={c.rating} /> <Badge>Grade {c.grade}</Badge></div>
              </div>
            </div>
            <div className="mt-4 space-y-2.5 text-sm">
              <div><div className="flex justify-between"><span>On-time delivery</span><b>{pct(c.on_time_pct)}</b></div><Meter value={c.on_time_pct} /></div>
              <div><div className="flex justify-between"><span>Fill rate (received ÷ ordered)</span><b>{pct(c.fill_pct)}</b></div><Meter value={c.fill_pct} good={98} warn={92} /></div>
              <div><div className="flex justify-between"><span>Avg actual vs quoted lead time</span><b className={Number(c.avg_actual_lead) > c.quoted_lead_days ? 'text-red-700' : 'text-emerald-700'}>{num(c.avg_actual_lead, 1)}d vs {c.quoted_lead_days}d</b></div>
                <Meter value={Math.min(100, (c.quoted_lead_days / Math.max(0.5, Number(c.avg_actual_lead || c.quoted_lead_days))) * 100)} /></div>
              <div className="grid grid-cols-3 gap-2 border-t border-black/5 pt-2 text-xs">
                <div><div className="text-stone-500">Owed</div><div className="font-semibold">{money(c.owed)}</div></div>
                <div><div className="text-stone-500">Overdue</div><div className={cx('font-semibold', Number(c.overdue) > 0 && 'text-red-700')}>{money(c.overdue)}</div></div>
                <div><div className="text-stone-500">Next due</div><div className="font-semibold">{fmtDate(c.next_due_date)}</div></div>
              </div>
              <div className="flex justify-between text-xs text-stone-500"><span>{c.pos_received} POs received · {c.pos_open} open{c.pos_late_open ? ` (${c.pos_late_open} late)` : ''}</span><span>Spend {money(c.total_spend)}</span></div>
              <div className="flex items-center justify-between border-t border-black/5 pt-2 text-xs text-stone-500">
                <span className="flex gap-3"><button className="font-medium text-brand-700 hover:underline" onClick={() => setDetail(c)}>Full scorecard & bills →</button><button className="font-medium text-brand-700 hover:underline" onClick={() => setSkus(c)}>Supplies {items.filter((i) => i.supplier_id === c.supplier_id).length} SKUs →</button></span>
                {isManager && <button className="flex items-center gap-1 text-stone-500 hover:text-red-700" onClick={() => setDrop(c)}><UserX className="h-3.5 w-3.5" />Drop supplier</button>}
              </div>
            </div>
          </div>
        ))}
      </div>
      <Card className="mt-6" title={`Former suppliers (${former.length})`} subtitle="Suppliers we stopped using — their scorecard at the time and why we dropped them" padded={false}>
        <Table rows={former} empty="No former suppliers." columns={[
          { label: 'Supplier', render: (c) => <div><button onClick={() => setDetail(c)} className="font-medium hover:underline">{c.name}</button><div className="text-xs text-stone-500">quoted {c.quoted_lead_days}d · Net {c.payment_terms_days}</div></div> },
          { label: 'Dropped', sort: (c) => c.dropped_at, render: (c) => fmtDate(c.dropped_at) },
          { label: 'Score', num: true, render: (c) => <span className="inline-flex items-center gap-1.5"><b>{c.score ?? '—'}</b><StatusBadge status={c.rating} /></span> },
          { label: 'On-time', num: true, render: (c) => <span className={Number(c.on_time_pct) < 75 ? 'text-red-700' : ''}>{pct(c.on_time_pct)}</span> },
          { label: 'Lead time actual vs quoted', num: true, render: (c) => <span className={Number(c.avg_actual_lead) > c.quoted_lead_days ? 'text-red-700' : ''}>{num(c.avg_actual_lead, 1)}d vs {c.quoted_lead_days}d</span> },
          { label: 'Fill', num: true, render: (c) => pct(c.fill_pct) },
          { label: 'POs', num: true, render: (c) => c.po_count },
          { label: 'Why we dropped them', render: (c) => <span className="block max-w-md whitespace-normal text-xs text-stone-700">{c.drop_reason || '—'}</span> },
          { label: '', render: (c) => isManager && <Button size="sm" variant="ghost" onClick={() => confirm(`Reinstate ${c.name}?`) && reinstate.mutate(c.supplier_id)}><RotateCcw className="h-3.5 w-3.5" />Reinstate</Button> },
        ]} />
      </Card>
      <div className="mt-5"><Explain title="How the overall rating is computed">
        <p><b>Score (0–100)</b> = 40% × on-time delivery rate + 30% × fill rate + 30% × lead-time accuracy (quoted ÷ actual average lead time, capped at 100%).</p>
        <p><b>Keep</b> ≥ 90 · <b>Watch</b> 75–89 · <b>Replace</b> &lt; 75. On-time = first receipt on or before the expected date (order date + quoted lead time). Fill rate uses completed (received/closed) POs. Owed = value received − payments; due date = receipt date + payment terms.</p>
      </Explain></div>
      </>}
      <SupplierSkus s={skus} items={items} onClose={() => setSkus(null)} />
      <SupplierModal s={edit} onClose={() => setEdit(null)} />
      <DropSupplier s={drop} onClose={() => setDrop(null)} suppliers={cards} items={items} />
      <SupplierHistory s={detail} onClose={() => setDetail(null)} onEdit={(s) => { setDetail(null); setEdit(s) }} />
    </>
  )
}

function SupplierHistory({ s, onClose, onEdit }) {
  const nav = useNavigate()
  const { data = [] } = useQuery({ enabled: !!s, queryKey: ['sup_pos', s?.supplier_id], queryFn: () => sel(supabase.from('purchase_orders').select('*, lines:po_lines(qty_ordered, qty_received, unit_cost)').eq('supplier_id', s.supplier_id).neq('status', 'Draft').neq('status', 'Cancelled').order('order_date', { ascending: false })) })
  const bills = useQuery({ enabled: !!s, queryKey: ['sup_bills', s?.supplier_id], queryFn: () => sel(supabase.from('v_payables').select('*').eq('supplier_id', s.supplier_id).order('due_date', { ascending: false })) }).data || []
  const full = useQuery({ enabled: !!s, queryKey: ['supplier', s?.supplier_id], queryFn: () => sel(supabase.from('suppliers').select('*').eq('id', s.supplier_id).single()) }).data
  if (!s) return null
  const rec = data.filter((p) => p.first_receipt_date)
  const onTime = rec.filter((p) => p.first_receipt_date <= p.expected_date)
  const done = data.filter((p) => ['Received', 'Closed'].includes(p.status))
  const ord = done.reduce((a, p) => a + p.lines.reduce((x, l) => x + Number(l.qty_ordered), 0), 0)
  const got = done.reduce((a, p) => a + p.lines.reduce((x, l) => x + Number(l.qty_received), 0), 0)
  const open = bills.filter((b) => Number(b.balance) > 0.005)
  const owed = open.reduce((a, b) => a + Number(b.balance), 0)
  const overdue = open.filter((b) => b.pay_status === 'Overdue')
  const next = open.map((b) => b.due_date).sort()[0]
  const Metric = ({ label, value, how, tone }) => (
    <div className="rounded-lg border border-stone-200 bg-white p-3"><div className="text-[11px] uppercase tracking-wide text-stone-500">{label}</div>
      <div className={cx('text-xl font-bold', tone)}>{value}</div><div className="text-[11px] text-stone-500">{how}</div></div>)
  return (
    <Modal open onClose={onClose} title={<span className="flex items-center gap-2">{s.name} <StatusBadge status={s.rating} /> <span className="text-sm font-normal text-stone-500">score {s.score ?? '—'}</span></span>} size="xl" footer={<Button variant="secondary" onClick={() => onEdit(full)}><Pencil className="h-4 w-4" />Edit supplier</Button>}>
      {full && <div className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-stone-600"><span className="font-medium text-stone-800">{full.contact_name}</span><span className="flex items-center gap-1"><Mail className="h-3.5 w-3.5" />{full.email}</span><span className="flex items-center gap-1"><Phone className="h-3.5 w-3.5" />{full.phone}</span><span>{full.address}</span></div>}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Metric label="Quoted lead time" value={`${s.quoted_lead_days} days`} how={`Payment terms Net ${s.payment_terms_days}`} />
        <Metric label="On-time delivery" value={pct(rec.length ? onTime.length / rec.length * 100 : null, 0)} how={`${onTime.length} of ${rec.length} received POs arrived by the expected date`} tone={rec.length && onTime.length / rec.length < 0.75 ? 'text-red-700' : ''} />
        <Metric label="Actual vs quoted lead time" value={`${num(s.avg_actual_lead, 1)} vs ${s.quoted_lead_days} d`} how={`average order → first receipt over ${rec.length} POs`} tone={Number(s.avg_actual_lead) > s.quoted_lead_days ? 'text-red-700' : 'text-emerald-700'} />
        <Metric label="Fill rate" value={pct(ord ? got / ord * 100 : null, 1)} how={`${qty(got)} received ÷ ${qty(ord)} ordered on ${done.length} completed POs`} />
        <Metric label="Outstanding balance" value={money(owed)} how={`${open.length} unpaid bill${open.length === 1 ? '' : 's'}${overdue.length ? ` · ${overdue.length} overdue` : ''}`} tone={overdue.length ? 'text-red-700' : ''} />
        <Metric label="Next payment due" value={fmtDate(next)} how="receipt date + payment terms" />
        <Metric label="Total spend" value={money(s.total_spend)} how="value of goods received" />
        <Metric label="Overall rating" value={`${s.rating} · ${s.score ?? '—'}`} how="40% on-time + 30% fill + 30% lead-time accuracy" tone={s.rating === 'Keep' ? 'text-emerald-700' : s.rating === 'Watch' ? 'text-amber-700' : 'text-red-700'} />
      </div>
      <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-stone-500">Purchase orders used ({data.length}) — click to open</div>
      <Table rows={data} maxHeight={300} dense onRowClick={(p) => { onClose(); nav(`/purchasing/${p.id}`) }} columns={[
        { label: 'PO', key: 'number' }, { label: 'Status', render: (p) => <StatusBadge status={p.status} /> },
        { label: 'Ordered', render: (p) => fmtDate(p.order_date) }, { label: 'Expected', render: (p) => fmtDate(p.expected_date) },
        { label: 'Received', render: (p) => fmtDate(p.first_receipt_date) },
        { label: 'Actual lead', num: true, render: (p) => (p.first_receipt_date ? `${daysBetween(p.order_date, p.first_receipt_date)}d` : '') },
        { label: 'vs expected', render: (p) => { if (!p.first_receipt_date) return ''; const d = daysBetween(p.expected_date, p.first_receipt_date); return d > 0 ? <Badge color="red">+{d}d late</Badge> : <Badge color="green">on time</Badge> } },
        { label: 'Received / ordered', num: true, render: (p) => `${qty(p.lines.reduce((a, l) => a + Number(l.qty_received), 0))} / ${qty(p.lines.reduce((a, l) => a + Number(l.qty_ordered), 0))}` },
        { label: 'Value', num: true, render: (p) => money(p.lines.reduce((a, l) => a + l.qty_ordered * l.unit_cost, 0)) },
      ]} />
      <div className="mt-4 text-xs font-semibold uppercase tracking-wide text-stone-500">Bills (payables) used ({bills.length})</div>
      <Table rows={bills} rowKey="po_id" maxHeight={240} dense onRowClick={(b) => { onClose(); nav(`/purchasing/${b.po_id}`) }} columns={[
        { label: 'Bill for', key: 'number' }, { label: 'Invoiced', render: (b) => fmtDate(b.invoice_date) }, { label: 'Due', render: (b) => fmtDate(b.due_date) },
        { label: 'Amount', num: true, render: (b) => money(b.amount) }, { label: 'Paid', num: true, render: (b) => money(b.paid) },
        { label: 'Balance', num: true, render: (b) => <b>{money(b.balance)}</b> }, { label: 'Status', render: (b) => <StatusBadge status={b.pay_status} /> },
      ]} />
    </Modal>
  )
}

function SupplierModal({ s, onClose }) {
  const [f, setF] = useState({})
  useEffect(() => { if (s) setF({ lead_time_days: 7, payment_terms_days: 30, active: true, ...s }) }, [s])
  const save = useAction(async () => {
    const row = { name: f.name, contact_name: f.contact_name, email: f.email, phone: f.phone, address: f.address, notes: f.notes,
      lead_time_days: Number(f.lead_time_days), payment_terms_days: Number(f.payment_terms_days), active: !!f.active }
    const { error } = s.id ? await supabase.from('suppliers').update(row).eq('id', s.id) : await supabase.from('suppliers').insert(row)
    if (error) throw new Error(error.message)
  }, { success: 'Supplier saved', onSuccess: onClose })
  if (!s) return null
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  return (
    <Modal open onClose={onClose} title={s.id ? `Edit ${s.name}` : 'New supplier'} wide footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Company name"><Input value={f.name || ''} onChange={set('name')} /></Field>
        <Field label="Contact person"><Input value={f.contact_name || ''} onChange={set('contact_name')} /></Field>
        <Field label="Email"><Input value={f.email || ''} onChange={set('email')} /></Field>
        <Field label="Phone"><Input value={f.phone || ''} onChange={set('phone')} /></Field>
        <Field label="Address" className="sm:col-span-2"><Input value={f.address || ''} onChange={set('address')} /></Field>
        <Field label="Quoted lead time (days)" hint="Drives PO expected dates, MRP order-by dates and reorder points"><Input type="number" value={f.lead_time_days} onChange={set('lead_time_days')} /></Field>
        <Field label="Payment terms (Net days)" hint="e.g. 30 = Net 30"><Input type="number" value={f.payment_terms_days} onChange={set('payment_terms_days')} /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={f.notes || ''} onChange={set('notes')} /></Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!f.active} onChange={set('active')} />Active</label>
      </div>
      <p className="mt-3 text-xs text-stone-500">Tip: changing the quoted lead time updates every purchased item’s reorder point and MRP order-by dates immediately; existing POs keep the lead time quoted when they were sent.</p>
    </Modal>
  )
}

function DropSupplier({ s, onClose, suppliers, items }) {
  const [reason, setReason] = useState('')
  const [rep, setRep] = useState('')
  useEffect(() => { setReason(''); setRep('') }, [s])
  const go = useAction(() => rpc('drop_supplier', { p_id: s.supplier_id, p_reason: reason, p_replacement: rep ? Number(rep) : null }),
    { success: (n) => `${s.name} moved to former suppliers${n ? ` — ${n} SKUs now ordered from the replacement` : ''}`, onSuccess: onClose })
  if (!s) return null
  const theirs = items.filter((i) => i.supplier_id === s.supplier_id)
  const quick = [`Late deliveries — on-time only ${pct(s.on_time_pct)}`, `Lead time ${num(s.avg_actual_lead, 1)} days vs ${s.quoted_lead_days} quoted`, `Short shipments — fill rate ${pct(s.fill_pct)}`, 'Price increase', 'Quality problems']
  return (
    <Modal open onClose={onClose} title={`Drop ${s.name}?`} wide
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="danger" disabled={!reason.trim() || (theirs.length > 0 && !rep)} loading={go.isPending} onClick={() => go.mutate()}>Drop supplier</Button></>}>
      <div className="space-y-3 text-sm">
        <p className="text-stone-600">Score <b>{s.score ?? '—'}</b> ({s.rating}). Dropping keeps all their PO history and scorecard, and lists them under <b>Former suppliers</b> with your reason. Open POs and bills still to pay are not affected.</p>
        <Field label="Why are we dropping them?">
          <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Late on most deliveries and short-shipped twice" />
        </Field>
        <div className="flex flex-wrap gap-1.5">{quick.map((q) => <button key={q} type="button" className="rounded-full border border-stone-200 px-2 py-0.5 text-xs hover:bg-stone-50" onClick={() => setReason((r) => (r ? r + '; ' : '') + q)}>+ {q}</button>)}</div>
        {theirs.length > 0 && (
          <Field label={`Order these ${theirs.length} SKUs from instead`} hint={theirs.map((i) => i.name).join(', ')}>
            <Select placeholder="Choose replacement supplier…" value={rep} onChange={(e) => setRep(e.target.value)}
              options={suppliers.filter((x) => x.supplier_id !== s.supplier_id).map((x) => ({ value: x.supplier_id, label: `${x.name} — score ${x.score ?? '—'}, ${x.quoted_lead_days}d lead time` }))} />
          </Field>
        )}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------- SKUs a supplier provides
function SupplierSkus({ s, items, onClose }) {
  const { data = [] } = useQuery({ enabled: !!s, queryKey: ['sup_skus', s?.supplier_id], queryFn: () => sel(supabase.from('po_lines')
    .select('item_id, qty_ordered, qty_received, unit_cost, po:purchase_orders!inner(supplier_id, number, status, order_date, first_receipt_date)')
    .eq('po.supplier_id', s.supplier_id).neq('po.status', 'Draft').neq('po.status', 'Cancelled').limit(5000)) })
  const backs = useQuery({ enabled: !!s, queryKey: ['sup_backs', s?.supplier_id], queryFn: () => sel(supabase.from('supplier_backups').select('item_id').eq('backup_supplier_id', s.supplier_id)) }).data || []
  if (!s) return null
  const mine = items.filter((i) => i.supplier_id === s.supplier_id || backs.some((b) => b.item_id === i.id) || data.some((l) => l.item_id === i.id))
  const days = (a, b) => (new Date(b) - new Date(a)) / 864e5
  const rows = mine.map((it) => {
    const ls = data.filter((l) => l.item_id === it.id).sort((a, b) => String(a.po.order_date).localeCompare(String(b.po.order_date)))
    const dates = [...new Set(ls.map((l) => String(l.po.order_date).slice(0, 10)))]
    const gaps = dates.slice(1).map((d, i) => days(dates[i], d))
    const leads = ls.filter((l) => l.po.first_receipt_date).map((l) => days(String(l.po.order_date).slice(0, 10), l.po.first_receipt_date))
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)
    return { ...it, role: it.supplier_id === s.supplier_id ? 'Primary' : backs.some((b) => b.item_id === it.id) ? 'Back-up' : 'Former', orders: dates.length,
      avgQty: avg(ls.map((l) => Number(l.qty_ordered))), lastCost: ls.length ? Number(ls[ls.length - 1].unit_cost) : Number(it.standard_cost),
      total: ls.reduce((x, l) => x + Number(l.qty_received) * Number(l.unit_cost), 0), interval: avg(gaps), lead: avg(leads),
      fill: ls.length ? ls.reduce((x, l) => x + Number(l.qty_received), 0) / ls.reduce((x, l) => x + Number(l.qty_ordered), 0) * 100 : null, last: dates[dates.length - 1] }
  }).sort((a, b) => a.role.localeCompare(b.role) || b.orders - a.orders)
  return (
    <Modal open onClose={onClose} title={`SKUs from ${s.name}`} size="xl">
      <p className="mb-3 text-sm text-stone-600">Quoted lead time <b>{s.quoted_lead_days} days</b> · Net {s.payment_terms_days} · everything below is computed from this supplier's purchase-order history.</p>
      <Table rows={rows} empty="This supplier has no SKUs or orders yet." columns={[
        { label: 'SKU', sort: (r) => r.name, render: (r) => <div className="flex min-w-[230px] items-center gap-2"><img src={productImage(r)} alt="" className="h-8 w-10 shrink-0 rounded object-cover" /><div className="whitespace-normal"><div className="font-medium">{r.name}</div><div className="text-xs text-stone-500">{r.sku} · {r.uom}</div></div></div> },
        { label: 'Role', render: (r) => <Badge color={r.role === 'Primary' ? 'green' : r.role === 'Back-up' ? 'blue' : 'gray'}>{r.role}</Badge> },
        { label: 'Price paid', num: true, sort: (r) => r.lastCost, render: (r) => <span>{money(r.lastCost)}<span className="block text-[11px] text-stone-500">per {r.uom}</span></span> },
        { label: 'Typical order', num: true, sort: (r) => r.avgQty, render: (r) => (r.avgQty ? `${num(r.avgQty, 0)} ${r.uom}` : '—') },
        { label: 'Orders', num: true, sort: (r) => r.orders, render: (r) => r.orders },
        { label: 'Time between orders', num: true, sort: (r) => r.interval, render: (r) => (r.interval ? `every ~${num(r.interval, 0)} days` : '—') },
        { label: 'Time to deliver', num: true, sort: (r) => r.lead, render: (r) => (r.lead != null ? <span className={r.lead > s.quoted_lead_days ? 'text-red-700' : 'text-emerald-700'}>{num(r.lead, 1)} days</span> : '—') },
        { label: 'Fill', num: true, render: (r) => (r.fill != null ? pct(r.fill, 0) : '—') },
        { label: 'Bought (total)', num: true, sort: (r) => r.total, render: (r) => money(r.total) },
        { label: 'Last ordered', render: (r) => fmtDate(r.last) },
      ]} />
      <p className="mt-3 text-xs text-stone-500"><b>Time to deliver</b> = average days from sending the PO to the first delivery (the supplier's real make-and-ship time for that SKU) vs. the {s.quoted_lead_days} days they quote. <b>Time between orders</b> = average days between our POs for that SKU.</p>
    </Modal>
  )
}

// ---------------------------------------------------------------- back-up suppliers
function BackupSuppliers({ all, info, items, onSkus }) {
  const backs = useQuery({ queryKey: ['supplier_backups'], queryFn: () => sel(supabase.from('supplier_backups').select('*')) }).data || []
  const stepIns = useQuery({ queryKey: ['backup_pos'], queryFn: async () => {
    const pos = await sel(supabase.from('purchase_orders')
      .select('id, number, status, order_date, expected_date, first_receipt_date, backup_reason, supplier_id, covers_po_id, lines:po_lines(item_id, qty_ordered, unit_cost)')
      .eq('source', 'Back-up supplier').order('order_date', { ascending: false }))
    const ids = [...new Set(pos.map((x) => x.covers_po_id).filter(Boolean))]
    const covered = ids.length ? await sel(supabase.from('purchase_orders').select('id, number, expected_date, first_receipt_date, supplier_id').in('id', ids)) : []
    return pos.map((x) => ({ ...x, covers: covered.find((c) => c.id === x.covers_po_id) || null }))
  } }).data || []
  const open = useQuery({ queryKey: ['open_primary_pos'], queryFn: () => sel(supabase.from('purchase_orders')
    .select('id, number, status, order_date, expected_date, supplier_id, location_id, lines:po_lines(item_id, qty_ordered, qty_received)').in('status', ['Sent', 'Partially Received'])) }).data || []
  const [order, setOrder] = useState(null)
  const sc = Object.fromEntries(all.map((c) => [c.supplier_id, c]))
  const itemBy = Object.fromEntries(items.map((i) => [i.id, i]))
  const backupIds = [...new Set(backs.map((b) => b.backup_supplier_id))]
  const today = isoDate()
  const covered = new Set(stepIns.map((p) => p.covers?.number).filter(Boolean))
  // primary POs that are late (or will be) where a back-up could deliver sooner
  const risks = open.filter((po) => !info[po.supplier_id]?.is_backup && !covered.has(po.number)).flatMap((po) => po.lines
    .filter((l) => Number(l.qty_ordered) > Number(l.qty_received))
    .flatMap((l) => backs.filter((b) => b.item_id === l.item_id && b.backup_supplier_id !== po.supplier_id).map((b) => {
      const bLead = sc[b.backup_supplier_id]?.quoted_lead_days || 0
      const backupBy = addDays(today, bLead)
      return { key: po.number + l.item_id + b.backup_supplier_id, po, item: itemBy[l.item_id], qty: Number(l.qty_ordered) - Number(l.qty_received), b, backupBy, late: daysBetween(po.expected_date, today) }
    })))
    .filter((r) => r.late > 0 || r.backupBy < r.po.expected_date)
    .sort((a, b) => b.late - a.late)
  return (
    <div className="space-y-5">
      <div className="grid gap-4 lg:grid-cols-2">
        {backupIds.map((id) => {
          const c = sc[id] || {}; const sup = info[id] || {}
          const mine = backs.filter((b) => b.backup_supplier_id === id)
          const ins = stepIns.filter((p) => p.supplier_id === id)
          const spend = ins.reduce((s, p) => s + p.lines.reduce((x, l) => x + Number(l.qty_ordered) * Number(l.unit_cost), 0), 0)
          return (
            <div key={id} className="rounded-xl border-2 border-sky-200 bg-sky-50/40 p-4 shadow-sm">
              <div className="flex items-start justify-between gap-3">
                <div><div className="flex items-center gap-2 font-semibold">{c.name || sup.name}<Badge color="blue">Back-up</Badge>{!sup.is_backup && <Badge>also a primary</Badge>}</div>
                  <div className="text-xs text-stone-600">{sup.contact_name} · {sup.phone} · Net {sup.payment_terms_days}</div></div>
                <div className="text-right"><div className="text-2xl font-bold">{c.score ?? '—'}</div><div className="text-[11px] text-stone-500">score</div></div>
              </div>
              {sup.backup_reason && <p className="mt-2 rounded-lg bg-white/70 p-2 text-xs text-stone-700"><b>Why a back-up:</b> {sup.backup_reason}</p>}
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                <div className="rounded-lg bg-white p-2"><div className="text-stone-500">Quoted</div><div className="text-base font-semibold">{sup.lead_time_days}d</div></div>
                <div className="rounded-lg bg-white p-2"><div className="text-stone-500">Actual avg</div><div className="text-base font-semibold">{c.avg_actual_lead != null ? `${num(c.avg_actual_lead, 1)}d` : '—'}</div></div>
                <div className="rounded-lg bg-white p-2"><div className="text-stone-500">On time</div><div className="text-base font-semibold">{pct(c.on_time_pct, 0)}</div></div>
                <div className="rounded-lg bg-white p-2"><div className="text-stone-500">Stepped in</div><div className="text-base font-semibold">{ins.length}×</div></div>
              </div>
              <table className="mt-3 w-full text-xs">
                <thead><tr className="text-left text-stone-500"><th className="py-1">Covers</th><th>Primary (actual)</th><th className="text-right">Saves</th><th className="text-right">Premium</th><th /></tr></thead>
                <tbody className="divide-y divide-sky-100">{mine.map((b) => { const it = itemBy[b.item_id] || {}; const pc = sc[it.supplier_id] || {}; const pl = Number(pc.avg_actual_lead ?? pc.quoted_lead_days ?? 0); const bl = Number(c.avg_actual_lead ?? sup.lead_time_days)
                  return (
                    <tr key={b.id}>
                      <td className="py-1.5"><div className="font-medium">{it.name}</div><div className="text-stone-500">{b.reason}</div></td>
                      <td>{pc.name || '—'}<div className="text-stone-500">{pl ? `${num(pl, 1)} days` : ''}</div></td>
                      <td className="text-right font-semibold text-emerald-700">{pl > bl ? `${num(pl - bl, 1)} days faster` : '—'}</td>
                      <td className="text-right">+{num(b.cost_premium_pct, 0)}%</td>
                      <td className="text-right"><Button size="sm" variant="ghost" onClick={() => setOrder({ b, item: it, qty: it.min_order_qty || 1, reason: `${pc.name || 'Primary supplier'} at capacity` })}>Order</Button></td>
                    </tr>) })}</tbody>
              </table>
              <div className="mt-2 flex justify-between text-xs text-stone-500"><span>Spent with them as back-up: <b>{money(spend)}</b></span><button className="text-brand-700 hover:underline" onClick={() => onSkus(c)}>SKU details →</button></div>
            </div>
          )
        })}
      </div>

      <Card padded={false} title={`Can a back-up help right now? (${risks.length})`} subtitle="Open primary POs that are late — or that a back-up could beat — for items that have a back-up supplier">
        <Table rows={risks} rowKey="key" empty="No late primary orders with a back-up option right now." columns={[
          { label: 'Primary PO', render: (r) => <div><div className="font-medium">{r.po.number}</div><div className="text-xs text-stone-500">{info[r.po.supplier_id]?.name}</div></div> },
          { label: 'Item', render: (r) => <div>{r.item?.name}<div className="text-xs text-stone-500">{qty(r.qty)} {r.item?.uom} still to come</div></div> },
          { label: 'Primary expected', render: (r) => <span>{fmtDate(r.po.expected_date)}{r.late > 0 && <Badge className="ml-1" color="red">{r.late}d late</Badge>}</span> },
          { label: 'Back-up could deliver', render: (r) => <span><b className="text-emerald-700">{fmtDate(r.backupBy)}</b><div className="text-xs text-stone-500">{info[r.b.backup_supplier_id]?.name} · +{num(r.b.cost_premium_pct, 0)}% cost</div></span> },
          { label: '', render: (r) => <Button size="sm" onClick={() => setOrder({ b: r.b, item: r.item, qty: r.qty, po: r.po, reason: r.late > 0 ? `${r.po.number} from ${info[r.po.supplier_id]?.name} is ${r.late} days late` : `Faster than ${r.po.number} (expected ${fmtDate(r.po.expected_date)})` })}>Order from back-up</Button> },
        ]} />
      </Card>

      <Card padded={false} title={`Times a back-up stepped in (${stepIns.length})`} subtitle="Every back-up purchase order — why it was needed and how fast it arrived compared with the primary">
        <Table rows={stepIns} empty="No back-up orders yet." columns={[
          { label: 'Back-up PO', render: (p) => <div><div className="font-medium">{p.number}</div><div className="text-xs text-stone-500">{fmtDate(p.order_date)}</div></div> },
          { label: 'Supplier', render: (p) => info[p.supplier_id]?.name },
          { label: 'Items', render: (p) => <span className="text-xs">{p.lines.map((l) => `${qty(l.qty_ordered)} ${itemBy[l.item_id]?.uom || ''} ${itemBy[l.item_id]?.name || ''}`).join(', ')}</span> },
          { label: 'Why', render: (p) => <span className="block max-w-xs whitespace-normal text-xs">{p.backup_reason}</span> },
          { label: 'Back-up delivered in', num: true, render: (p) => (p.first_receipt_date ? <b className="text-emerald-700">{daysBetween(p.order_date, p.first_receipt_date)} days</b> : <Badge color="amber">{p.status}</Badge>) },
          { label: 'Primary order it covered', render: (p) => (p.covers ? <span className="text-xs">{p.covers.number} ({info[p.covers.supplier_id]?.name}) — {p.covers.first_receipt_date ? `arrived ${daysBetween(p.covers.expected_date, p.covers.first_receipt_date)} days late` : 'still not delivered'}</span> : <span className="text-xs text-stone-500">Primary at capacity</span>) },
        ]} />
      </Card>
      <Explain title="Why keep back-up suppliers?">
        <p>A back-up costs more per unit, so it isn't the everyday choice — but a stock-out costs far more (lost sales, idle workshop, missed wedding and holiday orders). Back-ups step in when (1) a primary PO is late and stock is running out, or (2) the primary is <b>at capacity</b> during peaks and can't take more orders. Their lead time, on-time % and how often they've stepped in are all computed from purchase-order history.</p>
      </Explain>
      <BackupOrder o={order} onClose={() => setOrder(null)} />
    </div>
  )
}

function BackupOrder({ o, onClose }) {
  const [f, setF] = useState({})
  useEffect(() => { if (o) setF({ qty: o.qty, reason: o.reason }) }, [o])
  const go = useAction(() => rpc('create_backup_po', { p_item: o.item.id, p_qty: Number(f.qty), p_backup: o.b.backup_supplier_id, p_reason: f.reason, p_covers_po: o.po?.id || null }),
    { success: (id) => 'Back-up PO created and sent', onSuccess: onClose })
  if (!o) return null
  return (
    <Modal open onClose={onClose} title={`Order ${o.item.name} from the back-up supplier`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!f.reason || !(Number(f.qty) > 0)} loading={go.isPending} onClick={() => go.mutate()}>Create & send PO</Button></>}>
      <div className="space-y-3">
        <Field label={`Quantity (${o.item.uom})`}><Input type="number" value={f.qty ?? ''} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        <Field label="Reason (recorded on the PO and in the back-up history)"><Textarea rows={2} value={f.reason || ''} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <p className="text-xs text-stone-500">Price = current cost {money(o.item.standard_cost)} + {num(o.b.cost_premium_pct, 0)}% back-up premium = <b>{money(Number(o.item.standard_cost) * (1 + Number(o.b.cost_premium_pct) / 100))}</b> per {o.item.uom}.</p>
      </div>
    </Modal>
  )
}
