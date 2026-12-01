import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Star, Zap, Check } from 'lucide-react'
import { useScorecard, useSuppliers } from '../lib/hooks'
import { num, pct } from '../lib/format'
import { cx } from './ui.jsx'

const DOT = { Keep: 'bg-emerald-500', Watch: 'bg-amber-500', Replace: 'bg-red-500', New: 'bg-stone-300' }
const TEXT = { Keep: 'text-emerald-700', Watch: 'text-amber-700', Replace: 'text-red-700', New: 'text-stone-500' }

// Supplier dropdown that shows each supplier's scorecard rating (colour), score and lead time,
// and tags the best-rated and fastest options. `itemIds` highlights suppliers that carry those items.
export default function SupplierPicker({ value, onChange, items = [], itemIds = [] }) {
  const all = (useScorecard().data || []).filter((s) => s.active)
  const backupIds = new Set((useSuppliers().data || []).filter((s) => s.is_backup).map((s) => s.id))
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState(null)
  const ref = useRef(null)
  const btn = useRef(null)
  useEffect(() => {
    const h = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', h); window.addEventListener('resize', close); document.addEventListener('scroll', close, true)
    return () => { document.removeEventListener('mousedown', h); window.removeEventListener('resize', close); document.removeEventListener('scroll', close, true) }
  }, [])
  // float above the modal (fixed position) so the list is never cut off by the dialog's scroll area
  const toggle = () => {
    const r = btn.current.getBoundingClientRect()
    const width = Math.min(Math.max(r.width, 560), window.innerWidth - 16)
    const below = window.innerHeight - r.bottom - 12
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), width, top: r.bottom + 4, maxHeight: Math.max(240, Math.min(520, below)) })
    setOpen((o) => !o)
  }
  const lead = (s) => Number(s.avg_actual_lead ?? s.quoted_lead_days)
  const scored = all.filter((s) => s.score != null)
  const best = scored.length ? Math.max(...scored.map((s) => s.score)) : null
  const fastest = all.length ? Math.min(...all.map(lead)) : null
  const carries = (s) => itemIds.filter((id) => items.find((i) => i.id === id)?.supplier_id === s.supplier_id).length
  const rows = [...all].sort((a, b) => carries(b) - carries(a) || (b.score ?? -1) - (a.score ?? -1))
  const cur = all.find((s) => s.supplier_id === Number(value))
  const Tags = ({ s }) => (
    <span className="flex flex-wrap gap-1">
      {s.score != null && s.score === best && <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800"><Star className="h-2.5 w-2.5" />Best rated</span>}
      {lead(s) === fastest && <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800"><Zap className="h-2.5 w-2.5" />Fastest</span>}
      {backupIds.has(s.supplier_id) && <span className="rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200">Back-up · costs more</span>}
      {carries(s) > 0 && <span className="rounded-full bg-brand-100 px-1.5 py-0.5 text-[10px] font-semibold text-brand-800">Supplies {carries(s)} of your items</span>}
    </span>
  )
  return (
    <div ref={ref} className="relative">
      <button ref={btn} type="button" onClick={toggle} className="input flex w-full items-center gap-2 text-left">
        {cur ? <><span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', DOT[cur.rating])} /><span className="flex-1 truncate">{cur.name}</span>
          <span className={cx('text-xs font-semibold', TEXT[cur.rating])}>{cur.score ?? '—'}</span><span className="text-xs text-stone-500">· {cur.quoted_lead_days}d</span></>
          : <span className="flex-1 text-stone-400">Choose supplier…</span>}
        <ChevronDown className="h-4 w-4 text-stone-400" />
      </button>
      {open && pos && (
        <div style={{ position: 'fixed', top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }} className="z-[80] overflow-y-auto rounded-lg border border-stone-200 bg-white p-1 shadow-2xl">
          <div className="grid grid-cols-[1fr_auto_auto] gap-2 px-2 pb-1 pt-1.5 text-[10px] font-semibold uppercase tracking-wide text-stone-400"><span>Supplier</span><span className="w-32 text-right">Score</span><span className="w-28 text-right">Lead time</span></div>
          {rows.map((s) => (
            <button key={s.supplier_id} type="button" onClick={() => { onChange(String(s.supplier_id)); setOpen(false) }}
              className={cx('grid w-full grid-cols-[1fr_auto_auto] items-center gap-2 rounded-md px-2 py-2 text-left hover:bg-stone-50', Number(value) === s.supplier_id && 'bg-brand-50')}>
              <span className="min-w-0">
                <span className="flex items-center gap-2"><span className={cx('h-2.5 w-2.5 shrink-0 rounded-full', DOT[s.rating])} /><span className="truncate font-medium">{s.name}</span>{Number(value) === s.supplier_id && <Check className="h-3.5 w-3.5 text-brand-700" />}</span>
                <span className="ml-[18px] mt-0.5 block"><Tags s={s} /></span>
              </span>
              <span className="w-32 text-right"><span className={cx('text-sm font-bold', TEXT[s.rating])}>{s.score ?? '—'}</span><span className={cx('block text-[10px]', TEXT[s.rating])}>{s.rating}{s.on_time_pct != null && ` · ${pct(s.on_time_pct, 0)} on time`}</span></span>
              <span className="w-28 text-right text-sm">{s.quoted_lead_days}d quoted<span className={cx('block text-[10px]', lead(s) > s.quoted_lead_days ? 'text-red-600' : 'text-stone-500')}>{s.avg_actual_lead != null ? `actually ~${num(s.avg_actual_lead, 1)}d` : 'no history yet'}</span></span>
            </button>
          ))}
          <div className="border-t border-stone-100 px-2 py-1.5 text-[10px] text-stone-400"><span className="mr-2 inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-500" />Keep</span><span className="mr-2 inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-500" />Watch</span><span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-red-500" />Replace</span> · score from on-time %, fill rate and lead-time accuracy (Suppliers & Scorecard)</div>
        </div>
      )}
    </div>
  )
}
