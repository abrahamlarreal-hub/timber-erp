import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Bot, Sparkles, Mic } from 'lucide-react'
import { supabase, sel } from '../lib/supabase'
import { fmtDateTime } from '../lib/format'
import { Button, Card, PageHeader, Table, Input, Badge } from '../components/ui.jsx'

// Entry points for the two AI helpers, what each one is for, and the ERP records behind their work
export default function Assistants() {
  const [who, setWho] = useState('Jordan Lee')
  const { data: acts = [] } = useQuery({ queryKey: ['agent_activity', who], queryFn: () => sel(supabase.from('activity_log').select('*').ilike('user_name', `%${who}%`).order('ts', { ascending: false }).limit(25)) })
  const linkFor = (a) => ({ sales_order: `/sales/${a.ref_id}`, purchase_order: `/purchasing/${a.ref_id}`, return: '/returns', production_order: '/production', supplier: '/suppliers' }[a.ref_type])
  return (
    <>
      <PageHeader icon={Bot} title="AI Assistants" subtitle="Two helpers, each with one clear business job. Both only see and do what a normal ERP login allows, and everything they touch is a stored ERP record you can open." />
      <div className="grid gap-5 lg:grid-cols-2">
        <Card title={<span className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-brand-700" />Timbrina Carpenter — in-app manager assistant</span>}>
          <p className="text-sm"><b>Business task:</b> the manager's morning briefing. In one click she answers: what needs attention today, what to reorder, what MRP says to buy or build, which POs are late, which suppliers to watch, how sales compare with last month, and how production quality is trending.</p>
          <ul className="mt-2 list-disc pl-5 text-sm text-stone-600">
            <li>Every answer is computed live from ERP data (each answer names its data source).</li>
            <li>Each answer links to the screen a manager uses next — What to Order, MRP, Purchase Orders, Suppliers, Reports.</li>
            <li>Reorder and MRP answers can create the POs / production orders after a person clicks <i>Approve</i>.</li>
            <li>Runs on fixed rules — no AI service and no cost. (An AI mode using Claude is built but switched off.)</li>
          </ul>
          <div className="mt-3 flex gap-2"><Button onClick={() => window.dispatchEvent(new Event('open-timbrina'))}><Sparkles className="h-4 w-4" />Open Timbrina</Button><span className="self-center text-xs text-stone-500">or the “Ask Timbrina” button at the bottom-right of every screen</span></div>
        </Card>
        <Card title={<span className="flex items-center gap-2"><Mic className="h-4 w-4 text-brand-700" />JARVIS — the team's voice agent</span>}>
          <p className="text-sm"><b>Business task:</b> hands-free operations on the shop floor — look up stock, check what to order, and place routine orders by voice while your hands are busy.</p>
          <ul className="mt-2 list-disc pl-5 text-sm text-stone-600">
            <li>A separate Python program on a team laptop (start it with <code>Start JARVIS.command</code>).</li>
            <li>Signs in to this ERP with a normal staff login — never a database key — so it can only do what that employee can.</li>
            <li>Every order or change it makes is a normal ERP record stamped with that login's name, listed below.</li>
          </ul>
          <p className="mt-3 text-xs text-stone-500">Tip: give JARVIS its own login (e.g. “Jarvis”) under Settings &amp; Users so its actions are easy to tell apart from people's.</p>
        </Card>
      </div>
      <Card className="mt-5" padded={false} title="What the agent did — recent ERP activity by its login" subtitle="Records created or changed by the login JARVIS uses. Click a row to open the record."
        actions={<Input className="w-56 py-1.5" value={who} onChange={(e) => setWho(e.target.value)} placeholder="Login name (e.g. Jarvis)" />}>
        <Table rows={acts} empty="No activity for that login yet." onRowClick={(a) => linkFor(a) && (window.location.href = linkFor(a))} columns={[
          { label: 'When', render: (a) => fmtDateTime(a.ts) },
          { label: 'Area', render: (a) => <Badge>{a.kind}</Badge> },
          { label: 'What happened', render: (a) => <span className="text-sm">{a.message}</span> },
          { label: 'By', render: (a) => a.user_name },
          { label: '', render: (a) => linkFor(a) && <Link className="text-xs font-medium text-brand-700 hover:underline" to={linkFor(a)} onClick={(e) => e.stopPropagation()}>Open →</Link> },
        ]} />
      </Card>
    </>
  )
}
