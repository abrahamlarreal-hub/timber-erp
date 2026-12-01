import { Info, Database, Bot, Code2, Radio, ScanLine, ShieldCheck, GitBranch, Sparkles, Mic } from 'lucide-react'
import { Card, PageHeader } from '../components/ui.jsx'

const Row = ({ icon: Icon, title, children }) => (
  <div className="flex gap-3"><div className="rounded-lg bg-brand-50 p-2 text-brand-700"><Icon className="h-4 w-4" /></div><div><div className="font-medium">{title}</div><div className="text-sm text-stone-600">{children}</div></div></div>
)

export default function About() {
  return (
    <>
      <PageHeader icon={Info} title="About this system" subtitle="Timpanogos Timber Co. ERP — tools, architecture and how the modules connect" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Tools used to build it">
          <div className="space-y-4">
            <Row icon={Bot} title="AI coding tool: Claude Code (Anthropic)">Generated the database schema, business logic functions, seed-data simulator and React front end from our requirements. Every feature was then tested and verified by the team against hand calculations (see “How we verified it”).</Row>
            <Row icon={Database} title="Database: Supabase (PostgreSQL 15+)">Tables, views and PL/pgSQL functions hold all business logic so every transaction is atomic. Supabase Auth handles logins; Row Level Security separates employees from customers.</Row>
            <Row icon={Radio} title="Realtime: Supabase Realtime">Database changes stream to every logged-in browser, so a sale on one screen updates inventory, dashboards and reports on all others within a second.</Row>
            <Row icon={Code2} title="Front end: React 18 + Vite + Tailwind CSS">Charts with Recharts, data caching with TanStack Query, code on GitHub, hosted on Netlify (every push rebuilds the live site).</Row>
            <Row icon={Mic} title="Separate AI agent: JARVIS (our own Python assistant)">A standalone assistant the team built in Python with Claude Code, run from a team laptop. Its <code>connect_erp.py</code> module signs in to this ERP with a normal staff login (never a database secret key), so it can only see and do what an employee can, and every action it takes is recorded under that user's name. It also connects to Gmail and Google, and has a hands-free voice mode.</Row>
            <Row icon={ScanLine} title="Barcodes: JsBarcode + ZXing">Code 128 labels are generated and printed in the app; scanning works with any USB/Bluetooth keyboard-wedge scanner or a phone/laptop camera (ZXing decoder).</Row>
          </div>
        </Card>
        <Card title="How the modules connect">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-700">
            <li><b>Sales (POS / Sales Orders / Portal)</b> → fulfillment relieves inventory at weighted-average cost and posts Revenue, Discounts, Sales Tax, COGS and Cash/A-R to the general ledger.</li>
            <li><b>Inventory</b> is a perpetual ledger: every movement (sale, return, receipt, transfer, adjustment, production issue/receipt) is a row in <code>inv_txns</code> with its unit cost.</li>
            <li><b>Demand forecast</b> reads the same ledger weekly, back-tests four forecasting methods (incl. a wedding &amp; holiday seasonal calendar) and flags items that will run out before their lead time.</li>
            <li><b>Replenishment</b> reads that ledger: 180-day usage → average & standard deviation → safety stock, reorder point, EOQ, periodic order-up-to level.</li>
            <li><b>MRP</b> takes confirmed sales orders, explodes them through the BOMs level by level, nets on-hand and open POs/production orders, and offsets by lead time to plan buys and builds.</li>
            <li><b>Purchasing</b> receipts raise inventory, update weighted-average cost, and create payables due per supplier terms; the <b>supplier scorecard</b> is computed from that PO history.</li>
            <li><b>Production</b> issues components (Inventory → WIP), then receives good units at rolled-up cost and expenses scrap.</li>
            <li><b>Financials</b> (P&amp;L, valuation, turnover) are computed on demand from the ledger — nothing is typed in.</li>
            <li><b>Cash-flow forecast</b> ties it together: open invoices (sales), supplier bills and open POs (purchasing), payroll and rent (finance) project the bank balance 8 weeks out.</li>
          </ol>
        </Card>
        <Card title="AI assistants — what is active (see AI Assistants page)" className="lg:col-span-2">
          <div className="grid gap-4 text-sm text-stone-700 md:grid-cols-2">
            <Row icon={Sparkles} title="Timbrina Carpenter (Ask Timbrina button) — ACTIVE, rule-based, free">Nine preset manager questions (what to reorder, MRP buys/builds, late POs, backorders, supplier risk, sales vs last month, cash outlook, production quality). Each answer is computed instantly from the database with fixed rules — no AI involved — and reorder/MRP answers can be turned into orders with one approval.</Row>
            <Row icon={Bot} title="Timbrina AI mode — Claude Opus 5.5 (Anthropic API) · built, SWITCHED OFF">Free-form questions (hidden until an API key is added — we use JARVIS as our AI agent instead). A Supabase Edge Function (<code>ask-timber</code>) holds the API key and gives Claude 12 read-only tools (overview, inventory policy, stock by location, MRP, supplier scorecard, open POs/SOs, P&amp;L + turnover, cash forecast, sales report, demand history, production) plus <code>propose_orders</code>. Tools run with the signed-in employee's permissions; proposals are only created when a person clicks Approve. Customers can't use it.</Row>
          </div>
          <p className="mt-3 text-sm text-stone-700"><b>JARVIS — ACTIVE, external:</b> the team's Python voice agent runs on a laptop and uses this ERP through a normal staff login (Supabase Auth + the same database functions people use). It is not part of this website's code.</p>
          <div className="mt-4 rounded-lg bg-stone-50 p-3 text-xs text-stone-600">
            <b>Turn on AI mode:</b> (1) console.anthropic.com → Billing → add credits (≈5–10¢ per question) and set a monthly limit → API keys → create key.
            (2) Supabase → Edge Functions → Deploy a new function → name <code>ask-timber</code> → paste <code>supabase/functions/ask-timber/index.ts</code> → turn off "Verify JWT" (the function checks the employee itself) → Deploy.
            (3) Edge Functions → Secrets → add <code>ANTHROPIC_API_KEY</code>. Until then, Ask AI says it isn't switched on and Quick answers keep working.
          </div>
        </Card>
        <Card title="How we verified it">
          <ul className="list-disc space-y-1.5 pl-5 text-sm text-stone-700">
            <li>The general ledger’s debits and credits always sum to $0.00 (trial balance on the Financials page).</li>
            <li>GL Inventory balance matches Σ(on-hand × average cost) and Σ(inventory ledger value) to within rounding.</li>
            <li>Hand-checked EOQ, ROP and safety stock for several items against the formulas shown on the Replenishment page.</li>
            <li>Ran test scenarios: sale → return → exchange; PO partial receipt → close short (fill rate drops); production with scrap (scrap expense appears in P&amp;L); MRP after adding a large sales order.</li>
            <li>Two browsers logged in as different users to confirm realtime updates.</li>
            <li>Financial Activity totals for an account reconcile to the Profit &amp; Loss for the same dates (shown with a ✓ when you drill into a P&amp;L line).</li>
            <li>Return and exchange previews use the same database calculation as the posting, so preview, posted amounts and receipt agree to the cent.</li>
          </ul>
        </Card>
        <Card title="Starting data">
          <div className="space-y-3 text-sm text-stone-700">
            <Row icon={GitBranch} title="Simulated, not random">About 6½ months of history was generated by simulating the business day by day through the same functions the app uses: daily POS traffic with weekday and seasonal patterns (closed Sundays, Mother’s/Father’s Day, holiday ramp), weekly wholesale orders, reorder-point purchasing with each supplier’s real delivery behavior, production with scrap and rework, returns, cycle counts and payroll.</Row>
            <Row icon={ShieldCheck} title="Security">Employees and customers sign in with Supabase Auth. Customers can only see the catalog, stock availability and their own orders; all inventory/financial changes go through audited database functions that record the user’s name.</Row>
          </div>
        </Card>
      </div>
    </>
  )
}
