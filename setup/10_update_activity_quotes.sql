-- Update: exact return/exchange quotes, backorder date sources, Financial Activity, balances. Safe to run on
-- the existing database — keeps all your data. Run AFTER 09.

-- =====================================================================
-- Authoritative return/exchange quote (same math as posting), and the
-- Financial Activity feed (one row per posted business event). Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------- return / exchange quote
-- Uses exactly the rounding that process_return + create_sales_order use, so the preview,
-- the posted transaction and the receipt always agree to the cent.
create or replace function public.quote_return(p_order int, p_lines jsonb, p_exchange_lines jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_tax numeric := coalesce(public.setting_num('tax_rate'), 0);
        v_rlines jsonb := '[]'; v_xlines jsonb := '[]'; r record; l record; it record;
        v_net numeric := 0; v_rtax numeric := 0; v_xnet numeric := 0; v_xtax numeric := 0; n numeric; t numeric;
begin
  perform public.require_staff();
  for r in select * from jsonb_to_recordset(coalesce(p_lines, '[]')) as x(so_line_id int, qty numeric) loop
    if coalesce(r.qty, 0) <= 0 then continue; end if;
    select sl.*, i.name into l from public.sales_order_lines sl join public.items i on i.id = sl.item_id
     where sl.id = r.so_line_id and sl.order_id = p_order;
    if l.id is null then continue; end if;
    n := round(l.net_amount / l.qty * r.qty, 2); t := round(l.tax_amount / l.qty * r.qty, 2);
    v_net := v_net + n; v_rtax := v_rtax + t;
    v_rlines := v_rlines || jsonb_build_object('so_line_id', l.id, 'name', l.name, 'qty', r.qty, 'net', n, 'tax', t, 'paid', n + t);
  end loop;
  for r in select * from jsonb_to_recordset(coalesce(p_exchange_lines, '[]')) as x(item_id int, qty numeric) loop
    if coalesce(r.qty, 0) <= 0 then continue; end if;
    select id, name, price into it from public.items where id = r.item_id;
    if it.id is null then continue; end if;
    n := round(r.qty * it.price, 2); t := round(n * v_tax, 2);
    v_xnet := v_xnet + n; v_xtax := v_xtax + t;
    v_xlines := v_xlines || jsonb_build_object('item_id', it.id, 'name', it.name, 'qty', r.qty, 'unit_price', it.price, 'net', n, 'tax', t, 'total', n + t);
  end loop;
  return jsonb_build_object(
    'returned', v_rlines, 'replacement', v_xlines,
    'refund_net', v_net, 'refund_tax', v_rtax, 'refund_total', v_net + v_rtax,
    'replacement_net', v_xnet, 'replacement_tax', v_xtax, 'replacement_total', v_xnet + v_xtax,
    'balance', (v_xnet + v_xtax) - (v_net + v_rtax),   -- + customer owes, - customer receives
    'outcome', case when (v_xnet + v_xtax) - (v_net + v_rtax) > 0.004 then 'Customer owes'
                    when (v_xnet + v_xtax) - (v_net + v_rtax) < -0.004 then 'Customer receives'
                    else 'Even exchange' end,
    'tax_rate', v_tax);
end $$;
revoke execute on function public.quote_return(int, jsonb, jsonb) from public, anon;
grant execute on function public.quote_return(int, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------- backorders with the basis of each date
create or replace function public.backorder_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_staff();
  return coalesce((select jsonb_agg(x order by x->>'since', x->>'number') from (
    with lines as (
      select l.id, l.item_id, l.qty, o.id as order_id, o.number, o.source, o.order_date, o.due_date, o.pickup_time,
             o.location_id, o.customer_id, o.backorder_of,
             sum(l.qty) over (partition by l.item_id order by o.due_date, o.id, l.id) as running
        from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
       where o.status = 'Placed' and o.due_date <= public.app_today()),
    stock as (select item_id, sum(qty) as on_hand from public.inventory i join public.locations lc on lc.id = i.location_id
               where lc.kind <> 'quarantine' group by item_id),
    supply as (   -- open incoming supply per item, earliest first
      select item_id, ref, due, qty, sum(qty) over (partition by item_id order by due, ref) as cum from (
        select pl.item_id, po.number as ref, po.expected_date as due, pl.qty_ordered - pl.qty_received as qty
          from public.po_lines pl join public.purchase_orders po on po.id = pl.po_id
         where po.status in ('Sent', 'Partially Received') and pl.qty_ordered > pl.qty_received
        union all
        select item_id, number, coalesce(due_date, public.app_today()), case when status = 'Planned' then qty_planned else qty_started end
          from public.production_orders where status in ('Planned', 'In Progress')) s),
    bo as (
      select ln.*, least(ln.qty, ln.running - coalesce(s.on_hand, 0)) as short,
             sum(least(ln.qty, ln.running - coalesce(s.on_hand, 0))) over (partition by ln.item_id order by ln.due_date, ln.order_id, ln.id) as cum_short
        from lines ln left join stock s on s.item_id = ln.item_id
       where ln.running - coalesce(s.on_hand, 0) > 0)
    select jsonb_build_object(
             'order_id', b.order_id, 'number', b.number, 'source', b.source,
             'item', it.name, 'sku', it.sku, 'uom', it.uom, 'item_id', it.id,
             'ordered', b.qty, 'short', b.short, 'placed', b.order_date, 'due', b.due_date,
             'since', case when b.backorder_of is not null then b.order_date::date else b.due_date end,
             'customer', c.name, 'phone', c.phone,
             'deliver_to', case when b.source in ('WEB', 'POS') or lc.kind = 'retail'
                                then 'Pickup at ' || lc.name || coalesce(' · ' || to_char(b.pickup_time, 'FMHH12:MI AM'), '')
                                else 'Ship from ' || lc.name || ' to ' || coalesce(c.address, c.name) end,
             -- the incoming order that covers this line (first one whose running total reaches it)
             'cover_ref', cov.ref, 'cover_due', cov.due,
             'incoming_total', coalesce((select sum(qty) from supply sp where sp.item_id = b.item_id), 0),
             'uncovered', greatest(0, least(b.short, b.cum_short - coalesce((select sum(qty) from supply sp where sp.item_id = b.item_id), 0))),
             'eta', coalesce(greatest(cov.due, public.app_today() + 1), public.app_today() + it.lead_time_days),
             'eta_basis', case when cov.ref is not null then 'Open order ' || cov.ref || ' due ' || to_char(cov.due, 'Mon DD')
                               when exists (select 1 from supply sp where sp.item_id = b.item_id)
                                 then 'Incoming orders cover only part of the shortage; the rest is an estimate from the '
                                      || it.lead_time_days || '-day lead time'
                               else 'Estimate: ' || case when exists (select 1 from public.bom_lines where parent_item_id = it.id) then 'production' else 'supplier' end
                                    || ' lead time of ' || it.lead_time_days || ' days — nothing on order yet' end,
             'split_from', (select number from public.sales_orders where id = b.backorder_of)) as x
      from bo b join public.items it on it.id = b.item_id
      join public.locations lc on lc.id = b.location_id
      left join public.customers c on c.id = b.customer_id
      left join lateral (select ref, due from supply sp where sp.item_id = b.item_id and sp.cum >= b.cum_short order by sp.due, sp.ref limit 1) cov on true) t), '[]'::jsonb);
end $$;
revoke execute on function public.backorder_list() from public, anon;
grant execute on function public.backorder_list() to authenticated;
notify pgrst, 'reload schema';

-- ---------------------------------------------------------------- Financial Activity
-- One row per posted business event: all ledger lines posted together for the same source record.
-- p_account limits to events touching that account; totals.account_change reconciles to the P&L.
create or replace function public.financial_activity(p_from date, p_to date, p_q text default null, p_kind text default null,
  p_location int default null, p_party text default null, p_account text default null, p_limit int default 300,
  p_include_transfers boolean default false) returns jsonb
language plpgsql volatile security definer set search_path = public as $$
declare v_q text := lower(nullif(trim(coalesce(p_q, '')), '')); v_party text := lower(nullif(trim(coalesce(p_party, '')), ''));
        v_rows jsonb; v_tot jsonb;
begin
  perform public.require_staff();
  create temp table if not exists _fa (k text, ts timestamptz, kind text, ref_type text, ref_id int, record text, link text,
    party text, party_type text, location_id int, location text, related text, memo text, lines jsonb,
    revenue numeric, discounts numeric, returns numeric, tax numeric, cogs numeric, inventory numeric, wip numeric,
    cash numeric, receivables numeric, payables numeric, expense numeric, other_liab numeric, acct_change numeric) on commit drop;
  truncate _fa;
  insert into _fa
  with g as (
    select e.ref_type, e.ref_id, e.ts, case when e.ref_id is null then e.memo end as mkey,
           min(e.memo) as memo,
           bool_or(e.memo like 'Payment %') as is_payment, bool_or(e.memo like 'Online prepayment%') as is_prepay,
           bool_or(e.memo like 'Issue %') as is_issue, bool_or(e.memo like 'Receipt %') as is_receipt,
           jsonb_agg(jsonb_build_object('account', e.account, 'debit', e.debit, 'credit', e.credit, 'memo', e.memo) order by e.id) as lines,
           sum(case when e.account = 'Sales Revenue' then e.credit - e.debit else 0 end) as revenue,
           sum(case when e.account = 'Sales Discounts' then e.debit - e.credit else 0 end) as discounts,
           sum(case when e.account = 'Sales Returns & Allowances' then e.debit - e.credit else 0 end) as returns,
           sum(case when e.account = 'Sales Tax Payable' then e.credit - e.debit else 0 end) as tax,
           sum(case when e.account = 'Cost of Goods Sold' then e.debit - e.credit else 0 end) as cogs,
           sum(case when e.account = 'Inventory' then e.debit - e.credit else 0 end) as inventory,
           sum(case when e.account = 'Work in Process' then e.debit - e.credit else 0 end) as wip,
           sum(case when e.account = 'Cash' then e.debit - e.credit else 0 end) as cash,
           sum(case when e.account = 'Accounts Receivable' then e.debit - e.credit else 0 end) as receivables,
           sum(case when e.account = 'Accounts Payable' then e.credit - e.debit else 0 end) as payables,
           sum(case when e.account in ('Wages','Rent','Utilities','Marketing','Other Operating Expense','Production Scrap','Inventory Shrinkage & Adjustments') then e.debit - e.credit else 0 end) as expense,
           sum(case when e.account in ('Customer Deposits','Store Credit Liability') then e.credit - e.debit else 0 end) as other_liab,
           sum(case when e.account = p_account then
                 case when p_account in ('Sales Revenue','Sales Tax Payable','Accounts Payable','Customer Deposits','Store Credit Liability','Owner''s Equity') then e.credit - e.debit else e.debit - e.credit end
               else 0 end) as acct_change,
           bool_or(e.account = p_account) as touches
      from public.gl_entries e
     where e.ts >= public.day_start(p_from) and e.ts < public.day_start(p_to + 1)   -- same local-day window as the P&L
     group by e.ref_type, e.ref_id, e.ts, case when e.ref_id is null then e.memo end)
  select g.ref_type || ':' || coalesce(g.ref_id::text, g.mkey) || ':' || extract(epoch from g.ts)::bigint,
         g.ts,
         case g.ref_type
           when 'sales_order' then case when g.is_payment then 'Customer payment' when g.is_prepay then 'Customer prepayment'
                                        when so.source = 'POS' then 'POS sale' when so.source = 'EXCHANGE' then 'Exchange — replacement sale'
                                        else 'Sales order fulfilled' end
           when 'purchase_order' then case when g.is_receipt then 'Purchase receipt' else 'Supplier payment' end
           when 'production_order' then case when g.is_issue then 'Production started — components issued' else 'Production completed' end
           when 'return' then case rt.kind when 'Exchange' then 'Return / exchange' when 'Store Credit' then 'Return — store credit' else 'Return / refund' end
           when 'adjustment' then 'Inventory adjustment'
           when 'expense' then 'Operating expense'
           when 'tax' then 'Sales tax paid'
           when 'opening' then 'Opening balance'
           else initcap(replace(g.ref_type, '_', ' ')) end,
         g.ref_type, g.ref_id,
         coalesce(so.number, po.number, mo.number, rt.number, case when g.ref_type = 'adjustment' then 'ADJ-' || g.ref_id end, g.memo),
         case g.ref_type when 'sales_order' then '/sales/' || g.ref_id when 'purchase_order' then '/purchasing/' || g.ref_id
                         when 'production_order' then '/production?mo=' || mo.number
                         when 'return' then coalesce('/sales/' || rt.sales_order_id, '/returns')
                         when 'adjustment' then '/inventory?item=' || ix.item_id
                         when 'expense' then '/financials?tab=pnl' else null end,
         coalesce(soc.name, sup.name, rtc.name, mi.name, ai.name),
         case when soc.name is not null or rtc.name is not null then 'Customer' when sup.name is not null then 'Supplier'
              when mi.name is not null or ai.name is not null then 'Item' end,
         coalesce(so.location_id, po.location_id, mo.location_id, rso.location_id, ix.location_id),
         (select name from public.locations where id = coalesce(so.location_id, po.location_id, mo.location_id, rso.location_id, ix.location_id)),
         coalesce(xr.number, ex.number),
         case when g.ref_type = 'adjustment' then g.memo || ' · ' || ai.name || ' ' || public.fq(ix.qty) || ' ' || ai.uom
              when g.ref_type = 'production_order' then g.memo || ' · ' || mi.name else g.memo end,
         g.lines, g.revenue, g.discounts, g.returns, g.tax, g.cogs, g.inventory, g.wip, g.cash, g.receivables, g.payables, g.expense, g.other_liab, g.acct_change
    from g
    left join public.sales_orders so on g.ref_type = 'sales_order' and so.id = g.ref_id
    left join public.customers soc on soc.id = so.customer_id
    left join public.returns xr on so.source = 'EXCHANGE' and xr.exchange_order_id = so.id
    left join public.purchase_orders po on g.ref_type = 'purchase_order' and po.id = g.ref_id
    left join public.suppliers sup on sup.id = po.supplier_id
    left join public.production_orders mo on g.ref_type = 'production_order' and mo.id = g.ref_id
    left join public.items mi on mi.id = mo.item_id
    left join public.returns rt on g.ref_type = 'return' and rt.id = g.ref_id
    left join public.sales_orders rso on rso.id = rt.sales_order_id
    left join public.customers rtc on rtc.id = rso.customer_id
    left join public.sales_orders ex on ex.id = rt.exchange_order_id
    left join public.inv_txns ix on g.ref_type = 'adjustment' and ix.id = g.ref_id
    left join public.items ai on ai.id = ix.item_id
   where (p_account is null or g.touches);

  -- transfers move stock between locations with no change in company inventory value
  if p_include_transfers and p_account is null then
    insert into _fa
    select 'transfer:' || t.id, t.ts, 'Transfer (no financial change)', 'transfer', t.id, 'TRF-' || t.id, '/inventory?item=' || t.item_id,
           i.name, 'Item', t.location_id, l.name || ' → ' || coalesce((select l2.name from public.inv_txns t2 join public.locations l2 on l2.id = t2.location_id
                                                                     where t2.txn_type = 'transfer_in' and t2.item_id = t.item_id and t2.ts = t.ts limit 1), '?'),
           null, 'Moved ' || public.fq(-t.qty) || ' ' || i.uom || ' ' || i.name, '[]'::jsonb, 0,0,0,0,0,0,0,0,0,0,0,0,0
      from public.inv_txns t join public.items i on i.id = t.item_id join public.locations l on l.id = t.location_id
     where t.txn_type = 'transfer_out' and t.ts >= public.day_start(p_from) and t.ts < public.day_start(p_to + 1);
  end if;

  delete from _fa where (v_q is not null and not (lower(coalesce(record, '')) like '%' || v_q || '%' or lower(coalesce(related, '')) like '%' || v_q || '%'
                                                  or lower(coalesce(party, '')) like '%' || v_q || '%' or lower(coalesce(memo, '')) like '%' || v_q || '%'))
                     or (p_kind is not null and kind <> p_kind)
                     or (p_location is not null and location_id is distinct from p_location)
                     or (v_party is not null and lower(coalesce(party, '')) not like '%' || v_party || '%');

  select jsonb_build_object('events', count(*), 'account', p_account, 'account_change', round(coalesce(sum(acct_change), 0), 2),
           'revenue', round(sum(revenue), 2), 'net_sales', round(sum(revenue - discounts - returns), 2), 'cogs', round(sum(cogs), 2),
           'cash', round(sum(cash), 2), 'inventory', round(sum(inventory), 2), 'kinds', (select jsonb_agg(distinct kind) from _fa))
    into v_tot from _fa;
  select coalesce(jsonb_agg(to_jsonb(f) - 'acct_change' order by f.ts desc, f.k), '[]'::jsonb) into v_rows
    from (select * from _fa order by ts desc, k limit greatest(1, least(coalesce(p_limit, 300), 2000))) f;
  return jsonb_build_object('totals', v_tot, 'rows', v_rows);
end $$;
revoke execute on function public.financial_activity(date, date, text, text, int, text, text, int, boolean) from public, anon;
grant execute on function public.financial_activity(date, date, text, text, int, text, text, int, boolean) to authenticated;
notify pgrst, 'reload schema';

-- balances as of the end of a day (for the Financials overview)
create or replace function public.balances_asof(p_date date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('as_of', p_date,
    'cash',        coalesce(sum(debit - credit) filter (where account = 'Cash'), 0),
    'inventory',   coalesce(sum(debit - credit) filter (where account = 'Inventory'), 0),
    'wip',         coalesce(sum(debit - credit) filter (where account = 'Work in Process'), 0),
    'receivables', coalesce(sum(debit - credit) filter (where account = 'Accounts Receivable'), 0),
    'payables',    coalesce(sum(credit - debit) filter (where account = 'Accounts Payable'), 0),
    'sales_tax',   coalesce(sum(credit - debit) filter (where account = 'Sales Tax Payable'), 0))
    from public.gl_entries where ts < public.day_start(p_date + 1) and public.is_staff()
$$;
revoke execute on function public.balances_asof(date) from public, anon;
grant execute on function public.balances_asof(date) to authenticated;
notify pgrst, 'reload schema';
