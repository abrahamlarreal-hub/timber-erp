import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, PieChart, Pie, Cell, ComposedChart, Line, ReferenceLine } from 'recharts'
import { Landmark, Plus } from 'lucide-react'
import { supabase, sel, rpc } from '../lib/supabase'
import { useRpcQuery, useAction, useLocations } from '../lib/hooks'
import { money, money0, pct, num, isoDate, addDays, fmtDateTime, qty, fmtShort, fmtDate } from '../lib/format'
import { Card, PageHeader, Tabs, DateRange, Stat, Table, Spinner, Explain, Button, Modal, Field, Select, Input, Badge, cx } from '../components/ui.jsx'

const COLORS = ['#7a5632', '#2f7a55', '#c2a47a', '#0ea5e9', '#a855f7', '#f59e0b', '#64748b']

const PRIMARY = [{ value: 'overview', label: 'Overview' }, { value: 'pnl', label: 'Profit & Loss' }, { value: 'inventory', label: 'Inventory' }, { value: 'activity', label: 'Financial Activity' }]
const SECONDARY = [{ value: 'cash', label: 'Cash flow' }, { value: 'daily', label: 'Daily account changes' }, { value: 'prices', label: 'Price & cost history' }, { value: 'gl', label: 'General ledger' }]
// P&L lines → the ledger account behind them (for click-through to Financial Activity)
const PNL_ACCT = { gross_sales: 'Sales Revenue', discounts: 'Sales Discounts', returns: 'Sales Returns & Allowances', cogs: 'Cost of Goods Sold', wages: 'Wages', rent: 'Rent',
  utilities: 'Utilities', marketing: 'Marketing', production_scrap: 'Production Scrap', shrinkage: 'Inventory Shrinkage & Adjustments', other: 'Other Operating Expense' }

export default function Financials() {
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'overview'
  const r = { from: params.get('from') || addDays(isoDate(), -29), to: params.get('to') || isoDate() }
  const go = (patch) => { const n = new URLSearchParams(params); Object.entries(patch).forEach(([k, v]) => (v == null || v === '' ? n.delete(k) : n.set(k, v))); setParams(n) }
  const setTab = (t) => go({ tab: t, q: null, account: null, kind: null })
  // open Financial Activity filtered to the ledger account behind a total, for the same dates
  const drill = (account) => go({ tab: 'activity', account, q: null, kind: null })
  const dated = ['overview', 'pnl', 'inventory', 'activity', 'gl'].includes(tab)
  return (
    <>
      <PageHeader icon={Landmark} title="Financials" subtitle="How is the business doing, and which transactions changed the numbers? Everything is computed live from the general ledger." />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-stone-200">
        <div className="flex flex-wrap gap-1">
          {PRIMARY.map((t) => <button key={t.value} onClick={() => setTab(t.value)} className={cx('-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold', tab === t.value ? 'border-brand-700 text-brand-800' : 'border-transparent text-stone-500 hover:text-stone-800')}>{t.label}</button>)}
        </div>
        <div className="flex flex-wrap items-center gap-1 pb-1.5 text-xs">
          <span className="text-stone-400">More:</span>
          {SECONDARY.map((t) => <button key={t.value} onClick={() => setTab(t.value)} className={cx('rounded-full px-2.5 py-1', tab === t.value ? 'bg-brand-100 font-semibold text-brand-800' : 'text-stone-600 hover:bg-stone-100')}>{t.label}</button>)}
        </div>
      </div>
      {dated && <Card className="mb-5"><div className="flex flex-wrap items-center justify-between gap-3">
        <DateRange from={r.from} to={r.to} onChange={(from, to) => go({ from, to })} />
        <span className="text-xs text-stone-500">Period figures cover <b>{fmtShort(r.from)} – {fmtShort(r.to)}</b> · balances are as of the end of <b>{fmtShort(r.to)}</b> · same dates on every tab</span>
      </div></Card>}
      {tab === 'overview' && <Overview r={r} drill={drill} setTab={setTab} />}
      {tab === 'pnl' && <PnL r={r} drill={drill} />}
      {tab === 'inventory' && <div className="space-y-6"><Valuation /><Turnover r={r} /></div>}
      {tab === 'activity' && <FinancialActivity r={r} params={params} go={go} />}
      {tab === 'cash' && <CashForecast />}
      {tab === 'daily' && <DailyTransactions />}
      {tab === 'prices' && <PriceHistory />}
      {tab === 'gl' && <Ledger r={r} />}
    </>
  )
}

function Overview({ r, drill, setTab }) {
  const { data: p } = useRpcQuery('pnl', { p_from: r.from, p_to: r.to })
  const { data: b } = useRpcQuery('balances_asof', { p_date: r.to })
  const { data: act } = useRpcQuery('financial_activity', { p_from: r.from, p_to: r.to, p_limit: 8 })
  if (!p || !b) return <Spinner />
  const Tile = ({ label, value, sub, onClick, tone }) => (
    <button onClick={onClick} className="rounded-xl border border-stone-200 bg-white p-4 text-left shadow-sm hover:border-brand-300">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-500">{label}</div>
      <div className={cx('mt-1 text-2xl font-bold tabular-nums', tone)}>{value}</div>
      <div className="text-[11px] text-stone-500">{sub}</div>
    </button>)
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile label="Net sales" value={money0(p.net_sales)} sub="period · sales − discounts − returns" onClick={() => drill('Sales Revenue')} />
        <Tile label="Gross profit" value={money0(p.gross_profit)} sub={`period · ${pct(p.gross_margin_pct)} margin`} onClick={() => setTab('pnl')} />
        <Tile label="Net income" value={money0(p.net_income)} sub="period · after operating expenses" tone={p.net_income >= 0 ? 'text-emerald-700' : 'text-red-700'} onClick={() => setTab('pnl')} />
        <Tile label="Cash on hand" value={money0(b.cash)} sub={`balance as of ${fmtShort(b.as_of)}`} onClick={() => drill('Cash')} />
        <Tile label="Inventory value" value={money0(b.inventory)} sub={`balance as of ${fmtShort(b.as_of)} · weighted avg cost`} onClick={() => setTab('inventory')} />
      </div>
      <div className="grid gap-5 lg:grid-cols-5">
        <Card className="lg:col-span-3" title="Monthly results" subtitle="Net sales, cost of goods sold, operating expenses and net income by month in the selected period">
          <div className="h-64"><ResponsiveContainer><BarChart data={p.months.map((m) => ({ ...m, profit: m.net_sales - m.cogs - m.expenses }))}>
            <CartesianGrid strokeDasharray="3 3" stroke="#eee" /><XAxis dataKey="month" tick={{ fontSize: 11 }} /><YAxis tickFormatter={(v) => '$' + Math.round(v / 1000) + 'k'} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v) => money(v)} /><Legend />
            <Bar dataKey="net_sales" name="Net sales" fill="#c2a47a" /><Bar dataKey="cogs" name="COGS" fill="#7a5632" /><Bar dataKey="expenses" name="Operating exp." fill="#94a3b8" /><Bar dataKey="profit" name="Net income" fill="#2f7a55" />
          </BarChart></ResponsiveContainer></div>
        </Card>
        <Card className="lg:col-span-2" title="Other balances" subtitle={`as of ${fmtShort(b.as_of)}`}>
          {[['Customers owe us (Receivables)', b.receivables, 'Accounts Receivable'], ['We owe suppliers (Payables)', b.payables, 'Accounts Payable'], ['Sales tax collected, not yet paid', b.sales_tax, 'Sales Tax Payable'], ['Work in process', b.wip, 'Work in Process']].map(([l, v, a]) => (
            <button key={l} onClick={() => drill(a)} className="flex w-full justify-between border-b border-stone-100 py-2 text-sm hover:bg-stone-50"><span className="text-stone-600">{l}</span><span className="font-semibold tabular-nums">{money(v)}</span></button>))}
          <p className="mt-2 text-[11px] text-stone-500">Click any figure to see the transactions behind it.</p>
        </Card>
      </div>
      <Card padded={false} title="Latest posted transactions" subtitle="The most recent events that changed the books" actions={<Button size="sm" variant="secondary" onClick={() => setTab('activity')}>Open Financial Activity →</Button>}>
        <ActivityTable rows={act?.rows || []} compact />
      </Card>
    </div>
  )
}

function PnL({ r, drill }) {
  const { data: p } = useRpcQuery('pnl', { p_from: r.from, p_to: r.to })
  const [exp, setExp] = useState(false)
  const [open, setOpen] = useState({ sales: false, opex: true })
  if (!p) return <Spinner />
  const Amt = ({ k, v, neg }) => (PNL_ACCT[k]
    ? <button title="See the transactions behind this total" onClick={() => drill(PNL_ACCT[k])} className="tabular-nums text-brand-800 underline decoration-dotted underline-offset-2 hover:text-brand-600">{neg ? `(${money(v)})` : money(v)}</button>
    : <span className="tabular-nums">{neg ? `(${money(v)})` : money(v)}</span>)
  const Row = ({ label, k, v, neg, indent, bold, border, toggle, isOpen }) => (
    <div className={cx('flex items-center justify-between py-1.5 text-sm', bold && 'font-semibold', border && 'border-t border-stone-300', indent && 'pl-6 text-stone-600')}>
      <span className="flex items-center gap-1">{toggle && <button onClick={toggle} className="text-stone-400">{isOpen ? '▾' : '▸'}</button>}{label}</span><Amt k={k} v={v} neg={neg} />
    </div>)
  const opex = [['Wages', 'wages'], ['Rent', 'rent'], ['Utilities', 'utilities'], ['Marketing', 'marketing'], ['Production scrap', 'production_scrap'], ['Inventory shrinkage & adjustments', 'shrinkage'], ['Other', 'other']].filter(([, k]) => Number(p[k]) !== 0)
  return (
    <div className="grid gap-5 lg:grid-cols-5">
      <Card className="lg:col-span-3" title="Income statement" subtitle={`${fmtDate(r.from)} → ${fmtDate(r.to)} · click any underlined amount to see the transactions behind it`} actions={<Button size="sm" variant="secondary" onClick={() => setExp(true)}><Plus className="h-3.5 w-3.5" />Record expense</Button>}>
        <Row label="Sales (gross)" k="gross_sales" v={p.gross_sales} toggle={() => setOpen({ ...open, sales: !open.sales })} isOpen={open.sales} />
        {open.sales && <><Row label="Less: discounts" k="discounts" v={p.discounts} indent neg /><Row label="Less: returns & allowances" k="returns" v={p.returns} indent neg /></>}
        {!open.sales && <Row label="Less: discounts and returns" v={Number(p.discounts) + Number(p.returns)} indent neg toggle={() => setOpen({ ...open, sales: true })} isOpen={false} />}
        <Row label="Net sales" v={p.net_sales} bold border />
        <Row label="Less: cost of goods sold" k="cogs" v={p.cogs} indent neg />
        <Row label={`Gross profit (${pct(p.gross_margin_pct)} margin)`} v={p.gross_profit} bold border />
        <Row label="Operating expenses" v={p.operating_expenses} neg toggle={() => setOpen({ ...open, opex: !open.opex })} isOpen={open.opex} />
        {open.opex && opex.map(([l, k]) => <Row key={k} label={l} k={k} v={p[k]} indent />)}
        <div className={cx('mt-2 flex justify-between rounded-lg px-3 py-2 text-base font-bold', p.net_income >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-red-50 text-red-800')}><span>Net income</span><span className="tabular-nums">{money(p.net_income)}</span></div>
        <p className="mt-2 text-[11px] text-stone-500">Sales → Discounts and Returns → Net Sales → COGS → Gross Profit → Operating Expenses → Net Income. Amounts in parentheses reduce profit.</p>
      </Card>
      <div className="space-y-5 lg:col-span-2">
        <div className="grid grid-cols-2 gap-3">
          <Stat label="Gross margin" value={pct(p.gross_margin_pct)} /><Stat label="Net margin" value={pct(p.net_sales ? (p.net_income / p.net_sales) * 100 : null)} tone={p.net_income >= 0 ? 'good' : 'bad'} />
        </div>
        <Explain title="Where these numbers come from" defaultOpen>
          <p><b>Net sales</b> = credits to Sales Revenue − Sales Discounts − Sales Returns &amp; Allowances posted in the period (POS sales and fulfilled orders post revenue; returns post to the contra account).</p>
          <p><b>COGS</b> = units shipped × weighted-average cost at the moment each sale posted; returns reverse it at the original cost.</p>
          <p><b>Operating expenses</b> = payroll, rent, utilities and marketing postings, plus production scrap and inventory adjustments.</p>
          <p>Click any underlined amount: Financial Activity opens filtered to that account and these dates, and its total reconciles to the amount shown here.</p>
        </Explain>
      </div>
      <ExpenseModal open={exp} onClose={() => setExp(false)} />
    </div>
  )
}

// ---------------------------------------------------------------- Financial Activity
const KIND_COLOR = { 'POS sale': 'green', 'Sales order fulfilled': 'green', 'Customer payment': 'blue', 'Customer prepayment': 'blue', 'Purchase receipt': 'brown', 'Supplier payment': 'amber', 'Return / refund': 'red', 'Return / exchange': 'red', 'Return — store credit': 'red', 'Exchange — replacement sale': 'green', 'Inventory adjustment': 'amber', 'Operating expense': 'gray', 'Sales tax paid': 'gray' }
function impact(e) {
  const out = []; const n = (v) => Math.abs(Number(v)) > 0.004
  const netSales = Number(e.revenue) - Number(e.discounts) - Number(e.returns)
  if (n(netSales)) out.push([netSales > 0 ? 'Revenue' : 'Revenue reversed', netSales])
  if (n(e.tax)) out.push(['Sales tax', Number(e.tax)])
  if (n(e.cogs)) out.push(['COGS', Number(e.cogs)])
  if (n(e.inventory)) out.push(['Inventory', Number(e.inventory)])
  if (n(e.wip)) out.push(['Work in process', Number(e.wip)])
  if (n(e.cash)) out.push(['Cash', Number(e.cash)])
  if (n(e.receivables)) out.push(['Receivables', Number(e.receivables)])
  if (n(e.payables)) out.push(['Payables', Number(e.payables)])
  if (n(e.expense)) out.push(['Expense', Number(e.expense)])
  if (n(e.other_liab)) out.push(['Customer credit/deposit', Number(e.other_liab)])
  return out
}
function explain(e) {
  const m = (v) => money(Math.abs(Number(v)))
  const ns = Number(e.revenue) - Number(e.discounts) - Number(e.returns)
  switch (e.kind) {
    case 'POS sale': return `Sold for ${m(ns)} + ${m(e.tax)} tax; customer paid ${m(e.cash)}${Number(e.other_liab) < 0 ? ' (part with store credit)' : ''}. Goods costing ${m(e.cogs)} left inventory.`
    case 'Sales order fulfilled': case 'Exchange — replacement sale': return `Shipped/handed over: revenue ${m(ns)} + ${m(e.tax)} tax${Number(e.receivables) ? `, customer owes ${m(e.receivables)}` : Number(e.other_liab) ? ', paid from their prepayment' : ''}. COGS ${m(e.cogs)}, inventory down ${m(e.inventory)}.`
    case 'Customer payment': return `Collected ${m(e.cash)}; the customer's balance (receivables) went down by ${m(e.receivables)}.`
    case 'Customer prepayment': return `Customer paid ${m(e.cash)} online before pickup — held as a deposit until the order is handed over.`
    case 'Purchase receipt': return `Goods received: inventory up ${m(e.inventory)}; we now owe the supplier ${m(e.payables)}.`
    case 'Supplier payment': return `Paid the supplier ${m(e.cash)}; payables down ${m(e.payables)}.`
    case 'Production started — components issued': return `Components worth ${m(e.wip)} moved from inventory into work in process.`
    case 'Production completed': return `Finished goods received into inventory at rolled-up cost ${m(e.inventory)}${Number(e.expense) ? `; scrap of ${m(e.expense)} expensed` : ''}.`
    case 'Return / refund': case 'Return / exchange': return `Revenue reversed ${m(ns)} and tax ${m(e.tax)}; ${Number(e.cash) ? `refund ${m(e.cash)} in cash` : Number(e.receivables) ? `customer balance reduced ${m(e.receivables)}` : 'refunded'}. Original cost ${m(e.cogs)} back into inventory.${e.related ? ` Replacement sale ${e.related}.` : ''}`
    case 'Return — store credit': return `No-receipt return: revenue reversed ${m(ns)}, store credit of ${m(e.other_liab)} owed to the customer; cost ${m(e.inventory)} back into inventory.`
    case 'Inventory adjustment': return `${e.memo}: inventory ${Number(e.inventory) >= 0 ? 'up' : 'down'} ${m(e.inventory)} (shrinkage & adjustments expense ${Number(e.expense) >= 0 ? '+' : '−'}${m(e.expense)}).`
    case 'Operating expense': return `${e.memo}: expense ${m(e.expense)} paid from cash.`
    case 'Sales tax paid': return `Remitted ${m(e.cash)} of collected sales tax to the state.`
    case 'Transfer (no financial change)': return `${e.memo} (${e.location}). Stock moved between locations — $0 change in total inventory value.`
    default: return e.memo
  }
}
function ActivityTable({ rows: raw, compact }) {
  const [open, setOpen] = useState(null)
  // events posted in the same second (e.g. a one-step build) can share a key — make every row's key unique
  const rows = raw.map((e, i) => ({ ...e, k: `${e.k}#${i}` }))
  return (
    <Table rows={rows} rowKey="k" dense={compact} maxHeight={compact ? undefined : '68vh'} empty="No posted transactions match."
      expanded={open} onRowClick={(e) => setOpen(open === e.k ? null : e.k)}
      renderExpanded={(e) => (
        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <div>
            <div className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">Ledger lines (debits = credits)</div>
            <table className="text-xs"><thead><tr className="text-left text-stone-500"><th className="pr-6">Account</th><th className="pr-4 text-right">Debit</th><th className="pr-4 text-right">Credit</th><th>Memo</th></tr></thead>
              <tbody>{e.lines.map((l, i) => <tr key={i}><td className="pr-6">{l.account}</td><td className="pr-4 text-right tabular-nums">{Number(l.debit) ? money(l.debit) : ''}</td><td className="pr-4 text-right tabular-nums">{Number(l.credit) ? money(l.credit) : ''}</td><td className="text-stone-500">{l.memo}</td></tr>)}
                {e.lines.length > 0 && <tr className="border-t font-semibold"><td>Total</td><td className="pr-4 text-right tabular-nums">{money(e.lines.reduce((s, l) => s + Number(l.debit), 0))}</td><td className="pr-4 text-right tabular-nums">{money(e.lines.reduce((s, l) => s + Number(l.credit), 0))}</td><td /></tr>}</tbody></table>
          </div>
          <div className="flex flex-col gap-2">{e.link && <Link to={e.link}><Button size="sm">Open {e.record} →</Button></Link>}
            {e.related && <Link to={`/financials?tab=activity&q=${e.related}`}><Button size="sm" variant="secondary">Related {e.related}</Button></Link>}</div>
        </div>
      )}
      columns={[
        { label: 'When', sort: (e) => e.ts, render: (e) => <span className="whitespace-nowrap text-xs">{fmtDateTime(e.ts)}</span> },
        { label: 'Action', sort: (e) => e.kind, render: (e) => <Badge color={KIND_COLOR[e.kind] || 'gray'}>{e.kind}</Badge> },
        { label: 'Record', sort: (e) => e.record, render: (e) => <div><div className="font-medium">{e.record}</div>{e.related && <div className="text-[11px] text-stone-500">with {e.related}</div>}</div> },
        ...(compact ? [] : [{ label: 'Customer / supplier', sort: (e) => e.party || '', render: (e) => (e.party ? <div className="text-xs">{e.party}<div className="text-stone-400">{e.party_type}{e.location ? ` · ${e.location}` : ''}</div></div> : '') }]),
        { label: 'What changed', render: (e) => <div className="max-w-[440px] whitespace-normal text-xs">{explain(e)}
            <div className="mt-1 flex flex-wrap gap-1">{impact(e).map(([l, v]) => <span key={l} className={cx('rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums', v >= 0 ? 'bg-emerald-50 text-emerald-800' : 'bg-orange-50 text-orange-800')}>{l} {v >= 0 ? '▲' : '▼'} {money(Math.abs(v))}</span>)}</div></div> },
      ]} />
  )
}

function FinancialActivity({ r, params, go }) {
  const locs = useLocations().data || []
  const q = params.get('q') || '', account = params.get('account') || '', kind = params.get('kind') || '', loc = params.get('loc') || '', party = params.get('party') || ''
  const [text, setText] = useState(q)
  useEffect(() => { setText(q) }, [q])
  const { data, isFetching } = useRpcQuery('financial_activity', { p_from: r.from, p_to: r.to, p_q: q || null, p_kind: kind || null, p_location: loc ? Number(loc) : null,
    p_party: party || null, p_account: account || null, p_limit: 500, p_include_transfers: !account })
  const pnl = useRpcQuery('pnl', { p_from: r.from, p_to: r.to }, { enabled: !!account }).data
  const t = data?.totals
  const pnlKey = Object.entries(PNL_ACCT).find(([, a]) => a === account)?.[0]
  return (
    <div className="space-y-4">
      <Card>
        <div className="grid gap-3 md:grid-cols-6">
          <Field label="Search record ID, customer, supplier" className="md:col-span-2"><Input placeholder="e.g. POS-52714, PO-3198, RMA-1007, Emily" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && go({ q: text })} onBlur={() => text !== q && go({ q: text })} /></Field>
          <Field label="Action"><Select value={kind} onChange={(e) => go({ kind: e.target.value })} placeholder="All actions" options={(t?.kinds || []).map((k) => ({ value: k, label: k }))} /></Field>
          <Field label="Location"><Select value={loc} onChange={(e) => go({ loc: e.target.value })} placeholder="All locations" options={locs.map((l) => ({ value: l.id, label: l.name }))} /></Field>
          <Field label="Customer / supplier"><Input value={party} placeholder="name" onChange={(e) => go({ party: e.target.value })} /></Field>
          <Field label="Touches account"><Select value={account} onChange={(e) => go({ account: e.target.value })} placeholder="Any account" options={Object.keys(ACCT).map((a) => ({ value: a, label: a }))} /></Field>
        </div>
        {(q || kind || loc || party || account) && <button className="mt-2 text-xs text-brand-700 hover:underline" onClick={() => go({ q: null, kind: null, loc: null, party: null, account: null })}>Clear filters</button>}
      </Card>
      {account && t && (
        <div className="rounded-xl border border-brand-200 bg-brand-50/50 p-3 text-sm">
          <b>{account}</b>: net change <b className="tabular-nums">{money(t.account_change)}</b> across {t.events} posted events, {fmtDate(r.from)} – {fmtDate(r.to)}.
          {pnlKey && pnl && <> Profit &amp; Loss shows <b className="tabular-nums">{money(pnl[pnlKey])}</b> — {Math.abs(Number(pnl[pnlKey]) - Number(t.account_change)) < 0.01 ? <span className="font-semibold text-emerald-700">✓ reconciles</span> : <span className="font-semibold text-red-700">differs (other filters applied)</span>}.</>}
        </div>
      )}
      <Card padded={false} title={`${t?.events ?? '…'} posted events${isFetching ? ' (updating…)' : ''}`} subtitle="One row per posted business event, newest first. Click a row for the debit/credit lines and a link to the source record.">
        <ActivityTable rows={data?.rows || []} />
      </Card>
      <Explain title="How to read Financial Activity">
        <p>Each row groups the ledger lines that one action posted together — a POS sale, a purchase receipt, a supplier payment, a return… <b>▲/▼</b> show the direction each balance moved: Revenue, COGS, Inventory, Cash, Receivables (customers owe us) and Payables (we owe suppliers). Expand a row to see the exact accounts, debits and credits.</p>
        <p>Operational steps such as <i>PO Sent</i> or <i>Sales Order Placed</i> don't appear here because they don't post to the ledger — they're commitments. Fulfilment, receipts, payments, returns, production and adjustments do. Transfers are listed with $0 change because stock only moves between locations.</p>
      </Explain>
    </div>
  )
}

function ExpenseModal({ open, onClose }) {
  const [f, setF] = useState({ account: 'Utilities', amount: '', memo: '' })
  const save = useAction(() => rpc('record_expense', { p_account: f.account, p_amount: Number(f.amount), p_memo: f.memo || null }), { success: 'Expense recorded', onSuccess: onClose })
  return (
    <Modal open={open} onClose={onClose} title="Record operating expense" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="grid gap-3">
        <Field label="Account"><Select value={f.account} onChange={(e) => setF({ ...f, account: e.target.value })} options={['Rent', 'Wages', 'Utilities', 'Marketing', 'Other Operating Expense'].map((v) => ({ value: v, label: v }))} /></Field>
        <Field label="Amount"><Input type="number" step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label="Memo"><Input value={f.memo} onChange={(e) => setF({ ...f, memo: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

function Valuation() {
  const { data = [] } = useQuery({ queryKey: ['valuation'], queryFn: () => sel(supabase.from('v_inventory_valuation').select('*').order('value', { ascending: false })) })
  const total = data.reduce((s, r) => s + Number(r.value), 0)
  const group = (k) => Object.entries(data.reduce((a, r) => ({ ...a, [r[k]]: (a[r[k]] || 0) + Number(r.value) }), {})).map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  const byItem = Object.values(data.reduce((a, r) => { const x = a[r.item_id] || { ...r, qty: 0, value: 0 }; x.qty += Number(r.qty); x.value += Number(r.value); a[r.item_id] = x; return a }, {})).sort((a, b) => b.value - a.value)
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-3">
        <Stat label="Total inventory value" value={money(total)} sub="On-hand qty × weighted-average cost" />
        {[['location_name', 'By location'], ['category', 'By category']].map(([k, t]) => (
          <Card key={k} title={t}><div className="flex items-center gap-3"><div className="h-36 w-36"><ResponsiveContainer><PieChart><Pie data={group(k)} dataKey="value" nameKey="name" innerRadius={35} outerRadius={65}>{group(k).map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v) => money(v)} /></PieChart></ResponsiveContainer></div>
            <ul className="flex-1 space-y-1 text-xs">{group(k).map((g, i) => <li key={g.name} className="flex justify-between gap-2"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: COLORS[i % COLORS.length] }} />{g.name}</span><b>{money0(g.value)}</b></li>)}</ul></div></Card>
        ))}
      </div>
      <Card title="Valuation by item (weighted average cost)" padded={false}>
        <Table rows={byItem} rowKey="item_id" maxHeight="60vh" columns={[
          { label: 'SKU', key: 'sku' }, { label: 'Item', key: 'name' }, { label: 'Type', key: 'item_type' },
          { label: 'Qty on hand', num: true, render: (r) => qty(r.qty) }, { label: 'Avg cost', num: true, render: (r) => money(r.avg_cost) },
          { label: 'Value', num: true, render: (r) => <b>{money(r.value)}</b> }, { label: '% of total', num: true, render: (r) => pct((r.value / total) * 100) },
        ]} footer={<tr><td className="td" colSpan={5}>Total</td><td className="td num">{money(total)}</td><td /></tr>} />
      </Card>
    </div>
  )
}

function Turnover({ r }) {
  const { data: t } = useRpcQuery('inventory_turnover', { p_from: r.from, p_to: r.to })
  if (!t) return <Spinner />
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Inventory turnover (period)" value={`${num(t.turnover, 2)}×`} sub={`${t.days} days`} />
        <Stat label="Annualized turnover" value={`${num(t.annualized_turnover, 2)}×`} sub="per year" />
        <Stat label="Days of inventory" value={num(t.days_inventory, 1)} sub="avg days to sell through" />
        <Stat label="COGS in period" value={money0(t.cogs)} />
      </div>
      <Card title="Calculation">
        <div className="grid gap-3 text-sm sm:grid-cols-4">
          <div className="rounded-lg bg-stone-50 p-3"><div className="text-xs text-stone-500">Beginning inventory ({r.from})</div><div className="text-lg font-semibold">{money(t.begin_value)}</div></div>
          <div className="rounded-lg bg-stone-50 p-3"><div className="text-xs text-stone-500">Ending inventory ({r.to})</div><div className="text-lg font-semibold">{money(t.end_value)}</div></div>
          <div className="rounded-lg bg-stone-50 p-3"><div className="text-xs text-stone-500">Average inventory</div><div className="text-lg font-semibold">{money(t.avg_value)}</div></div>
          <div className="rounded-lg bg-brand-50 p-3"><div className="text-xs text-stone-500">Turnover = COGS ÷ avg inventory</div><div className="text-lg font-semibold">{money0(t.cogs)} ÷ {money0(t.avg_value)} = {num(t.turnover, 2)}×</div></div>
        </div>
        <p className="mt-3 text-xs text-stone-500">Beginning and ending values are rebuilt from the inventory ledger: current value minus the value of every movement after that date. Annualized = turnover × 365 ÷ days in period.</p>
      </Card>
      <Card title="Turnover by category" padded={false}>
        <Table rows={t.by_category} rowKey="category" columns={[
          { label: 'Category', key: 'category' }, { label: 'Begin', num: true, render: (c) => money(c.begin) }, { label: 'End', num: true, render: (c) => money(c.end) },
          { label: 'COGS (sold)', num: true, render: (c) => money(c.cogs) }, { label: 'Turnover', num: true, render: (c) => (c.turnover == null ? '—' : `${num(c.turnover, 2)}×`) },
          { label: 'Annualized', num: true, render: (c) => (c.annualized == null ? '—' : `${num(c.annualized, 2)}×`) },
        ]} />
        <p className="px-4 py-2 text-xs text-stone-500">Raw materials don’t show COGS directly — they’re consumed into finished goods by production, then sold.</p>
      </Card>
    </div>
  )
}

function Ledger({ r }) {
  const { data = [] } = useQuery({ queryKey: ['gl', r], queryFn: () => sel(supabase.from('gl_entries').select('*').gte('ts', r.from).lte('ts', r.to + 'T23:59:59').order('id', { ascending: false }).limit(400)) })
  const bal = useQuery({ queryKey: ['tb'], queryFn: async () => {
    const rows = await sel(supabase.from('gl_entries').select('account, debit, credit'))
    const m = {}; rows.forEach((x) => { m[x.account] = (m[x.account] || 0) + Number(x.debit) - Number(x.credit) })
    return Object.entries(m).map(([account, balance]) => ({ account, balance })).sort((a, b) => a.account.localeCompare(b.account))
  } }).data || []
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card title="Trial balance (all time)" subtitle="Debits − credits; balances to zero" padded={false}>
        <Table rows={bal} rowKey="account" dense columns={[{ label: 'Account', key: 'account' }, { label: 'Balance', num: true, render: (b) => money(b.balance) }]}
          footer={<tr><td className="td">Total</td><td className="td num">{money(bal.reduce((s, b) => s + b.balance, 0))}</td></tr>} />
      </Card>
      <Card className="lg:col-span-2" title="Journal entries (latest 400 in range)" padded={false}>
        <Table rows={data} maxHeight="70vh" dense columns={[
          { label: 'When', render: (g) => fmtDateTime(g.ts) }, { label: 'Account', key: 'account' }, { label: 'Debit', num: true, render: (g) => (Number(g.debit) ? money(g.debit) : '') },
          { label: 'Credit', num: true, render: (g) => (Number(g.credit) ? money(g.credit) : '') }, { label: 'Memo', key: 'memo' },
        ]} />
      </Card>
    </div>
  )
}

export function CashForecast() {
  const { data: f } = useRpcQuery('cash_forecast', { p_weeks: 8 })
  if (!f) return <Spinner />
  const rows = f.weeks.map((w) => ({ ...w, ending: Number(w.ending), inflow: Number(w.in_sales) + Number(w.in_receivables) + Number(w.in_orders),
    outflow: -(Number(w.out_payables) + Number(w.out_open_pos) + Number(w.out_payroll) + Number(w.out_rent) + Number(w.out_overhead) + Number(w.out_sales_tax)) }))
  const low = Number(f.lowest_balance)
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Cash today" value={money0(f.opening_cash)} sub="general ledger Cash balance" />
        <Stat label="Lowest projected (8 wks)" value={money0(low)} tone={low < 10000 ? 'bad' : 'good'} sub={f.lowest_week ? `in week ${f.lowest_week}` : 'today'} />
        <Stat label="Customers owe us (A/R)" value={money0(f.receivables_open)} />
        <Stat label="We owe suppliers (A/P)" value={money0(f.payables_open)} />
      </div>
      <Card title="Projected cash by week" subtitle="Bars = money in / out each week · line = projected bank balance">
        <div className="h-80"><ResponsiveContainer><ComposedChart data={rows}>
          <CartesianGrid strokeDasharray="3 3" stroke="#eee" /><XAxis dataKey="start" tickFormatter={(d) => 'Wk of ' + fmtShort(d)} tick={{ fontSize: 11 }} />
          <YAxis tickFormatter={(v) => '$' + Math.round(v / 1000) + 'k'} tick={{ fontSize: 11 }} /><Tooltip formatter={(v) => money(v)} labelFormatter={(d) => 'Week of ' + fmtShort(d)} /><Legend />
          <ReferenceLine y={0} stroke="#999" />
          <Bar dataKey="inflow" name="Cash in" fill="#2f7a55" /><Bar dataKey="outflow" name="Cash out" fill="#c2a47a" />
          <Line type="monotone" dataKey="ending" name="Projected balance" stroke="#5f422a" strokeWidth={2.5} isAnimationActive={false} />
        </ComposedChart></ResponsiveContainer></div>
      </Card>
      <Card title="Weekly detail" padded={false}>
        <Table rows={f.weeks} rowKey="week" dense columns={[
          { label: 'Week of', render: (w) => fmtShort(w.start) },
          { label: '+ Store/portal sales', num: true, render: (w) => money0(w.in_sales) },
          { label: '+ Invoices collected', num: true, render: (w) => money0(w.in_receivables) },
          { label: '+ Confirmed orders', num: true, render: (w) => money0(w.in_orders) },
          { label: '− Supplier bills', num: true, render: (w) => money0(w.out_payables) },
          { label: '− Open POs', num: true, render: (w) => money0(w.out_open_pos) },
          { label: '− Payroll', num: true, render: (w) => money0(w.out_payroll) },
          { label: '− Rent', num: true, render: (w) => money0(w.out_rent) },
          { label: '− Sales tax', num: true, render: (w) => money0(w.out_sales_tax) },
          { label: '− Overhead', num: true, render: (w) => money0(w.out_overhead) },
          { label: 'Net', num: true, render: (w) => <span className={w.net < 0 ? 'text-red-600' : 'text-emerald-700'}>{money0(w.net)}</span> },
          { label: 'Ending cash', num: true, render: (w) => <b>{money0(w.ending)}</b> },
        ]} />
      </Card>
      <Explain title="How the forecast is built (all from data already in the system)">
        <p><b>Cash in:</b> store + portal sales at the average of the last 8 weeks; open wholesale invoices collected 30 days after shipment; confirmed (Placed) wholesale orders collected 30 days after their requested date.</p>
        <p><b>Cash out:</b> supplier bills on their due dates (receipt date + payment terms); open purchase orders paid at expected receipt + terms; payroll and overhead at their 12-week average; rent on the 1st; sales tax collected is remitted on the 20th.</p>
        <p>Why it matters: purchasing, MRP and sales decisions all hit the bank account. Placing a big PO or landing a wholesale order changes this chart immediately.</p>
      </Explain>
    </div>
  )
}

const FIELD_LABEL = { price: 'Selling price', standard_cost: 'Purchase cost', avg_cost: 'Average cost', production: 'Production cost' }
const FIELD_COLOR = { price: '#2f7a55', standard_cost: '#0ea5e9', avg_cost: '#7a5632', production: '#f59e0b' }

export function PriceHistory() {
  const { data: hist = [] } = useQuery({ queryKey: ['price_history'], queryFn: () => sel(supabase.from('price_history').select('*, item:items(id, sku, name, category, item_type, uom)').order('changed_at', { ascending: false }).limit(5000)) })
  const { data: mos = [] } = useQuery({ queryKey: ['mo_costs'], queryFn: () => sel(supabase.from('production_orders').select('number, item_id, unit_cost, qty_good, finished_at').eq('status', 'Completed').order('finished_at')) })
  const [cat, setCat] = useState('')
  const [itemId, setItemId] = useState('')
  const [kind, setKind] = useState('changes')
  const items = Object.values(Object.fromEntries(hist.map((h) => [h.item_id, h.item])))
  const cats = [...new Set(items.map((i) => i.category))].sort()
  const shown = items.filter((i) => !cat || i.category === cat).sort((a, b) => a.name.localeCompare(b.name))
  const sel_ = Number(itemId || shown.find((i) => hist.some((h) => h.item_id === i.id && h.field === 'price' && h.old_value != null))?.id || shown[0]?.id)
  const it = items.find((i) => i.id === sel_)

  // timeline for the chart: carry each value forward until it changes
  const series = (() => {
    const ev = hist.filter((h) => h.item_id === sel_).slice().reverse()
    const cur = {}; const rows = []
    ev.forEach((h) => { cur[h.field] = Number(h.new_value) || (h.field === 'price' ? 0 : null); rows.push({ t: new Date(h.changed_at).getTime(), ...cur }) })
    mos.filter((m) => m.item_id === sel_).forEach((m) => rows.push({ t: new Date(m.finished_at).getTime(), production: Number(m.unit_cost) }))
    rows.sort((a, b) => a.t - b.t)
    const out = []; const last = {}
    rows.forEach((r) => { Object.assign(last, Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'production' && k !== 't'))); out.push({ ...last, t: r.t, production: r.production }) })
    if (out.length) out.push({ ...last, t: Date.now() })
    return out
  })()
  const monthTicks = (() => {
    if (!series.length) return []
    const d = new Date(series[0].t); d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() + 1)
    const ticks = []; for (; d.getTime() <= series[series.length - 1].t; d.setMonth(d.getMonth() + 1)) ticks.push(d.getTime())
    return ticks
  })()

  const log = hist.filter((h) => h.old_value != null && !(h.field !== 'price' && Number(h.new_value) === 0) && (!cat || h.item.category === cat) && (!itemId || h.item_id === sel_)
    && (kind === 'all' ? true : kind === 'changes' ? h.field !== 'avg_cost' : h.field === kind))
  const first = (field) => { const r = hist.filter((h) => h.item_id === sel_ && h.field === field); return r.length ? Number(r[r.length - 1].new_value) : null }
  const now = (field) => { const r = hist.find((h) => h.item_id === sel_ && h.field === field); return r ? Number(r.new_value) : null }
  // made items carry no purchase cost (0) — don't show it as a -100% change
  const chg = (a, b) => (a && b != null ? ((b - a) / a) * 100 : null)
  const moCosts = mos.filter((m) => m.item_id === sel_)
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Product group"><Select className="w-48" value={cat} onChange={(e) => { setCat(e.target.value); setItemId('') }} placeholder="All groups" options={cats.map((c) => ({ value: c, label: c }))} /></Field>
          <Field label="Item"><Select className="w-72" value={itemId} onChange={(e) => setItemId(e.target.value)} placeholder="All items (chart: first with changes)" options={shown.map((i) => ({ value: i.id, label: `${i.name} (${i.sku})` }))} /></Field>
          <Field label="Show changes to"><Select className="w-56" value={kind} onChange={(e) => setKind(e.target.value)} options={[{ value: 'changes', label: 'Selling prices & purchase costs' }, { value: 'price', label: 'Selling prices only' }, { value: 'standard_cost', label: 'Purchase costs only' }, { value: 'avg_cost', label: 'Average-cost recalculations' }, { value: 'all', label: 'Everything' }]} /></Field>
        </div>
      </Card>
      {it && (
        <div className="grid gap-5 lg:grid-cols-3">
          <Card className="lg:col-span-2" title={`${it.name} — price & cost over time`} subtitle="Step lines change on the day a new price/cost took effect; orange dots are the rolled-up unit cost of each completed production order">
            <div className="h-72"><ResponsiveContainer><ComposedChart data={series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
              <XAxis dataKey="t" type="number" scale="time" domain={['dataMin', 'dataMax']} ticks={monthTicks} tickFormatter={(t) => new Date(t).toLocaleDateString('en-US', { month: 'short' })} tick={{ fontSize: 11 }} />
              <YAxis tickFormatter={(v) => '$' + v} tick={{ fontSize: 11 }} />
              <Tooltip labelFormatter={(t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })} formatter={(v, n) => [money(v), n]} />
              <Legend />
              {['price', 'standard_cost', 'avg_cost'].filter((f) => series.some((r) => r[f] > 0)).map((f) => (
                <Line key={f} type="stepAfter" dataKey={f} name={FIELD_LABEL[f]} stroke={FIELD_COLOR[f]} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />))}
              {moCosts.length > 0 && <Line dataKey="production" name="Production cost (per order)" stroke={FIELD_COLOR.production} strokeWidth={0} dot={{ r: 3, fill: FIELD_COLOR.production }} isAnimationActive={false} />}
            </ComposedChart></ResponsiveContainer></div>
          </Card>
          <Card title="Then vs now">
            <dl className="space-y-2 text-sm">
              {[['Selling price', first('price'), now('price')], ['Purchase / standard cost', first('standard_cost'), now('standard_cost')], ['Average cost', first('avg_cost') ?? first('standard_cost'), now('avg_cost')]].filter(([, a, b]) => b > 0).map(([l, a, b]) => (
                <div key={l} className="flex items-center justify-between gap-2 border-b border-stone-100 pb-1.5">
                  <dt className="text-stone-500">{l}</dt>
                  <dd className="text-right tabular-nums">{money(a)} → <b>{money(b)}</b>{chg(a, b) != null && Math.abs(chg(a, b)) >= 0.05 && <span className={cx('ml-1 text-xs', chg(a, b) > 0 ? 'text-red-600' : 'text-emerald-700')}>{chg(a, b) > 0 ? '+' : ''}{num(chg(a, b), 1)}%</span>}</dd>
                </div>))}
              {moCosts.length > 0 && <div className="flex items-center justify-between gap-2"><dt className="text-stone-500">Production cost / unit</dt><dd className="text-right tabular-nums">{money(moCosts[0].unit_cost)} → <b>{money(moCosts[moCosts.length - 1].unit_cost)}</b> <span className="text-xs text-stone-400">({moCosts.length} builds)</span></dd></div>}
              {now('price') > 0 && (now('avg_cost') || now('standard_cost')) && <div className="flex items-center justify-between gap-2 pt-1"><dt className="text-stone-500">Gross margin now</dt><dd className="font-semibold">{pct((1 - (now('avg_cost') || now('standard_cost')) / now('price')) * 100)}</dd></div>}
            </dl>
          </Card>
        </div>
      )}
      <Card title={`Change log (${log.length})`} subtitle="Every price and cost change, newest first — with who made it and why" padded={false}>
        <Table rows={log} maxHeight="55vh" dense defaultSort={null} empty="No changes recorded yet." columns={[
          { label: 'When', sort: (h) => h.changed_at, render: (h) => fmtDateTime(h.changed_at) },
          { label: 'Item', sort: (h) => h.item.name, render: (h) => <button className="text-left hover:underline" onClick={() => setItemId(String(h.item_id))}>{h.item.name}<div className="text-xs text-stone-500">{h.item.category}</div></button> },
          { label: 'What changed', sort: (h) => h.field, render: (h) => <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: FIELD_COLOR[h.field] }} />{FIELD_LABEL[h.field]}</span> },
          { label: 'Old', num: true, render: (h) => money(h.old_value) },
          { label: 'New', num: true, render: (h) => <b>{money(h.new_value)}</b> },
          { label: 'Change', num: true, sort: (h) => chg(Number(h.old_value), Number(h.new_value)), render: (h) => { const c = chg(Number(h.old_value), Number(h.new_value)); return c == null ? '' : <span className={c > 0 ? (h.field === 'price' ? 'text-emerald-700' : 'text-red-600') : (h.field === 'price' ? 'text-red-600' : 'text-emerald-700')}>{c > 0 ? '+' : ''}{num(c, 1)}%</span> } },
          { label: 'By', render: (h) => h.changed_by },
          { label: 'Why / source', render: (h) => <span className="whitespace-normal text-xs text-stone-600">{h.source}</span> },
        ]} />
      </Card>
      <Explain title="How price history is captured">
        <p>A database trigger records every change to an item's <b>selling price</b>, <b>purchase (standard) cost</b> and <b>weighted-average cost</b>: old value, new value, when, who, and why (a manual edit's reason, or the purchase order whose receipt set a new supplier cost). <b>Production cost</b> comes from each completed production order's rolled-up component cost. Use it to see how supplier increases flow into average cost and margin, and when prices were raised to protect margin.</p>
      </Explain>
    </div>
  )
}

// Normal balance of each account: 'D' = a debit makes it go UP (assets, expenses, contra-revenue); 'C' = a credit makes it go UP
const ACCT = {
  'Cash': ['D', 'Asset'], 'Accounts Receivable': ['D', 'Asset'], 'Inventory': ['D', 'Asset'], 'Work in Process': ['D', 'Asset'],
  'Accounts Payable': ['C', 'Liability'], 'Sales Tax Payable': ['C', 'Liability'], 'Customer Deposits': ['C', 'Liability'], 'Store Credit Liability': ['C', 'Liability'],
  "Owner's Equity": ['C', 'Equity'], 'Sales Revenue': ['C', 'Revenue'],
  'Sales Discounts': ['D', 'Contra-revenue'], 'Sales Returns & Allowances': ['D', 'Contra-revenue'],
  'Cost of Goods Sold': ['D', 'Expense'], 'Wages': ['D', 'Expense'], 'Inventory Shrinkage & Adjustments': ['D', 'Expense'], 'Production Scrap': ['D', 'Expense'],
  'Rent': ['D', 'Expense'], 'Utilities': ['D', 'Expense'], 'Marketing': ['D', 'Expense'], 'Other Operating Expense': ['D', 'Expense'],
}
// the accounts shown as columns, in statement order
const DAILY_COLS = ['Cash', 'Accounts Receivable', 'Inventory', 'Work in Process', 'Sales Tax Payable', "Owner's Equity", 'Sales Revenue', 'Sales Discounts', 'Sales Returns & Allowances', 'Cost of Goods Sold', 'Inventory Shrinkage & Adjustments', 'Wages']
const KIND = { opening: 'Opening balance', tax: 'Sales tax paid', sales_order: 'Sale', return: 'Return', purchase_order: 'Purchase', po_receipt: 'Receipt', supplier_payment: 'Supplier payment', production_order: 'Production', adjustment: 'Inventory adjustment', expense: 'Expense', inventory: 'Inventory' }
const effect = (acct, debit, credit) => { const [side] = ACCT[acct] || ['D']; return side === 'D' ? debit - credit : credit - debit } // + = account increased

export function DailyTransactions() {
  const [day, setDay] = useState(isoDate())
  const [focus, setFocus] = useState('')
  // same local-day window and event grouping as Financial Activity and the P&L
  const { data: rows = [], isLoading } = useQuery({ queryKey: ['gl_day', day], queryFn: async () => {
    const r = await rpc('financial_activity', { p_from: day, p_to: day, p_limit: 2000 })
    return r.rows.slice().reverse().flatMap((e) => e.lines.map((l) => ({ ...l, ts: e.ts, ref_type: e.ref_type, ref_id: e.k, memo: l.memo })))
  } })
  // one transaction = all ledger lines for the same document (sale, receipt, return…) posted that day
  const txns = (() => {
    const m = new Map()
    rows.forEach((g) => {
      const k = g.ref_type && g.ref_id ? `${g.ref_type}:${g.ref_id}` : `memo:${g.memo}`
      if (!m.has(k)) m.set(k, { k, ts: g.ts, ref_type: g.ref_type, memo: g.memo, lines: [], eff: {} })
      const t = m.get(k); t.lines.push(g)
      t.eff[g.account] = (t.eff[g.account] || 0) + effect(g.account, Number(g.debit), Number(g.credit))
    })
    return [...m.values()].filter((t) => !focus || Math.abs(t.eff[focus] || 0) > 0.004)
  })()
  const totals = {}; txns.forEach((t) => Object.entries(t.eff).forEach(([a, v]) => { totals[a] = (totals[a] || 0) + v }))
  const others = Object.keys(totals).filter((a) => !DAILY_COLS.includes(a))
  const cols = [...DAILY_COLS, ...others]
  const Cell = ({ v }) => (Math.abs(v || 0) < 0.005 ? <span className="text-stone-200">·</span>
    : <span className={cx('whitespace-nowrap tabular-nums', v > 0 ? 'text-emerald-700' : 'text-orange-700')}>{v > 0 ? '▲' : '▼'} {money(Math.abs(v))}</span>)
  return (
    <div className="space-y-5">
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Day"><Input type="date" value={day} max={isoDate()} onChange={(e) => setDay(e.target.value)} /></Field>
          <div className="flex gap-1 pb-0.5">
            <Button size="sm" variant="secondary" onClick={() => setDay(addDays(day, -1))}>← Previous day</Button>
            <Button size="sm" variant="secondary" disabled={day >= isoDate()} onClick={() => setDay(addDays(day, 1))}>Next day →</Button>
            <Button size="sm" variant="ghost" onClick={() => setDay(isoDate())}>Today</Button>
          </div>
          <Field label="Only transactions that touch"><Select className="w-64" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Any account" options={cols.map((a) => ({ value: a, label: a }))} /></Field>
          <span className="pb-2 text-xs text-stone-500"><span className="text-emerald-700">▲ increase</span> · <span className="text-orange-700">▼ decrease</span> in the account's balance</span>
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
        {DAILY_COLS.map((a) => (
          <button key={a} onClick={() => setFocus(focus === a ? '' : a)} className={cx('rounded-xl border bg-white p-3 text-left shadow-sm hover:border-brand-300', focus === a ? 'border-brand-500 ring-1 ring-brand-300' : 'border-stone-200')}>
            <div className="text-[11px] font-medium uppercase tracking-wide text-stone-500">{a}</div>
            <div className="mt-1 text-lg font-semibold"><Cell v={totals[a] || 0} /></div>
            <div className="text-[10px] text-stone-400">{ACCT[a]?.[1]} · net change today</div>
          </button>
        ))}
      </div>
      <Card padded={false} title={`${txns.length} transactions on ${new Date(day + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`}
        subtitle="Each row is one business event (a sale, receipt, return, payment…) and how it moved each account. The bottom row is the day's net change.">
        {isLoading ? <Spinner /> : (
          <div className="max-h-[65vh] overflow-auto">
            <table className="min-w-full text-xs">
              <thead className="sticky top-0 z-[1] bg-stone-50"><tr>
                <th className="th sticky left-0 z-[2] bg-stone-50">Time · transaction</th>
                {cols.map((a) => <th key={a} className="th text-right"><span className="block max-w-[92px] whitespace-normal leading-tight">{a}</span></th>)}
              </tr></thead>
              <tbody className="divide-y divide-stone-100 bg-white">
                {txns.length === 0 && <tr><td colSpan={cols.length + 1} className="px-3 py-8 text-center text-sm text-stone-400">No transactions on this day{focus ? ` touching ${focus}` : ''}.</td></tr>}
                {txns.map((t) => (
                  <tr key={t.k} className="hover:bg-stone-50">
                    <td className="td sticky left-0 bg-white">
                      <div className="flex items-center gap-1.5"><span className="text-stone-400">{new Date(t.ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span><Badge>{KIND[t.ref_type] || 'Journal'}</Badge></div>
                      <div className="max-w-[230px] truncate font-medium" title={t.lines.map((l) => l.memo).filter((v, i, a) => a.indexOf(v) === i).join(' · ')}>{t.memo}</div>
                    </td>
                    {cols.map((a) => <td key={a} className="td text-right"><Cell v={t.eff[a]} /></td>)}
                  </tr>
                ))}
              </tbody>
              {txns.length > 0 && <tfoot className="sticky bottom-0 bg-stone-100 font-semibold"><tr>
                <td className="td sticky left-0 bg-stone-100">Net change for the day</td>
                {cols.map((a) => <td key={a} className="td text-right"><Cell v={totals[a]} /></td>)}
              </tr></tfoot>}
            </table>
          </div>
        )}
      </Card>
      <Explain title="How to read this — debits, credits and why each account moves">
        <p><b>Assets</b> (Cash, Accounts Receivable, Inventory, Work in Process) and <b>expenses</b> (Cost of Goods Sold, Wages, Shrinkage) go <b>up with a debit</b>. <b>Liabilities</b> (Sales Tax Payable, Accounts Payable, Store Credit), <b>Owner's Equity</b> and <b>Sales Revenue</b> go <b>up with a credit</b>. <b>Sales Discounts</b> and <b>Sales Returns &amp; Allowances</b> are contra-revenue: they go up with a debit and reduce net sales.</p>
        <p><b>A POS sale:</b> Cash ▲ (total paid), Sales Revenue ▲ (list price), Sales Discounts ▲ (any discount), Sales Tax Payable ▲ (tax we owe the state), and at cost: Cost of Goods Sold ▲, Inventory ▼. <b>A wholesale order</b> does the same with Accounts Receivable ▲ instead of Cash, and Cash ▲ / A/R ▼ when the customer pays.</p>
        <p><b>A return:</b> Sales Returns &amp; Allowances ▲, Sales Tax Payable ▼, Cash or A/R ▼ (refund), Inventory ▲, COGS ▼. <b>A PO receipt:</b> Inventory ▲, Accounts Payable ▲; paying the supplier: A/P ▼, Cash ▼. <b>Production:</b> starting moves Inventory ▼ → Work in Process ▲; finishing moves WIP ▼ → Inventory ▲ (scrap to Production Scrap). <b>Cycle count / damage:</b> Inventory ▼, Inventory Shrinkage &amp; Adjustments ▲. <b>Payroll:</b> Wages ▲, Cash ▼. <b>Owner investment:</b> Cash ▲, Owner's Equity ▲.</p>
        <p>Every row balances: total debits = total credits, which is why the trial balance is always $0.00.</p>
      </Explain>
    </div>
  )
}
