-- Update: tax-exempt sales, one shared backorder definition, order-missing-items (transfer first), assemble-now and
-- fulfil-backorders. Safe to run on the existing database — keeps all your data. Run AFTER 11.

-- =====================================================================
-- Tax-exempt sales, one shared backorder definition, "order the missing
-- items" (transfer first, then buy/build), what to assemble now, and
-- fulfilling waiting backorders. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------- tax exemption
alter table public.customers    add column if not exists tax_exempt boolean not null default false;
alter table public.customers    add column if not exists tax_exempt_id text;          -- e.g. resale / nonprofit certificate #
alter table public.sales_orders add column if not exists tax_exempt boolean not null default false;

-- orders for a tax-exempt customer are exempt automatically
create or replace function public.so_default_tax_exempt() returns trigger language plpgsql as $$
begin
  if new.customer_id is not null and exists (select 1 from public.customers where id = new.customer_id and tax_exempt) then
    new.tax_exempt := true;
  end if;
  return new;
end $$;
drop trigger if exists sales_orders_tax_exempt on public.sales_orders;
create trigger sales_orders_tax_exempt before insert on public.sales_orders for each row execute function public.so_default_tax_exempt();

create or replace function public.recalc_sales_order(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare v_odisc numeric; v_tax numeric; v_ex boolean;
begin
  select discount_pct, tax_exempt into v_odisc, v_ex from public.sales_orders where id = p_id;
  v_tax := case when v_ex then 0 else coalesce(public.setting_num('tax_rate'), 0) end;
  update public.sales_order_lines l
     set net_amount = round(l.qty * l.unit_price * (1 - l.discount_pct/100) * (1 - v_odisc/100), 2),
         tax_amount = round(round(l.qty * l.unit_price * (1 - l.discount_pct/100) * (1 - v_odisc/100), 2) * v_tax, 2)
   where l.order_id = p_id;
  update public.sales_orders o set
    subtotal = s.gross, discount = s.gross - s.net, tax = s.tax, total = s.net + s.tax
  from (select coalesce(sum(round(qty*unit_price,2)),0) gross, coalesce(sum(net_amount),0) net,
               coalesce(sum(tax_amount),0) tax
          from public.sales_order_lines where order_id = p_id) s
  where o.id = p_id;
end $$;

-- staff can mark an open order exempt (or not) before it is fulfilled
create or replace function public.set_tax_exempt(p_order int, p_exempt boolean) returns void
language plpgsql security definer set search_path = public as $$
declare o record;
begin
  perform public.require_staff();
  select * into o from public.sales_orders where id = p_order for update;
  if o.id is null then raise exception 'Order not found'; end if;
  if o.status <> 'Placed' then raise exception 'Tax exemption can only be changed before the order is fulfilled'; end if;
  if coalesce(o.prepaid_amount, 0) > 0 then raise exception 'This order was prepaid online — refund and re-place it instead'; end if;
  update public.sales_orders set tax_exempt = p_exempt where id = p_order;
  perform public.recalc_sales_order(p_order);
  perform public.log_activity('sales', format('%s marked %s', o.number, case when p_exempt then 'tax exempt' else 'taxable' end), 'sales_order', p_order);
end $$;
revoke execute on function public.set_tax_exempt(int, boolean) from public, anon;
grant execute on function public.set_tax_exempt(int, boolean) to authenticated;

-- POS checkout with an optional tax exemption (and store credit, as before)
drop function if exists public.pos_checkout(int, int, jsonb, numeric, text, text);
create or replace function public.pos_checkout(p_customer int, p_location int, p_lines jsonb,
  p_discount_pct numeric default 0, p_payment_method text default 'Card', p_credit_code text default null,
  p_tax_exempt boolean default false)
returns int language plpgsql security definer set search_path = public as $$
declare v_id int; v_num text; v_total numeric; v_sc_id int; v_sc_code text; v_sc_bal numeric; v_use numeric := 0;
begin
  perform public.require_staff();
  if nullif(trim(coalesce(p_credit_code, '')), '') is not null then
    select id, code, balance into v_sc_id, v_sc_code, v_sc_bal from public.store_credits where code = upper(trim(p_credit_code)) for update;
    if v_sc_id is null then raise exception 'Store credit % not found', p_credit_code; end if;
    if v_sc_bal <= 0 then raise exception 'Store credit % has no balance left', v_sc_code; end if;
  end if;
  v_id := public.create_sales_order(p_customer, p_location, p_lines, 'POS', p_discount_pct, public.app_today(), null);
  if p_tax_exempt then
    update public.sales_orders set tax_exempt = true where id = v_id;
    perform public.recalc_sales_order(v_id);
  end if;
  perform public.fulfill_sales_order(v_id, p_payment_method);
  perform public.close_sales_order(v_id, p_payment_method);
  select number, total into v_num, v_total from public.sales_orders where id = v_id;
  if v_sc_id is not null then
    v_use := least(v_sc_bal, v_total);
    perform public.gl_post('Store Credit Liability', v_use, 0, 'Store credit ' || v_sc_code || ' used on ' || v_num, 'sales_order', v_id);
    perform public.gl_post('Cash', 0, v_use, 'Store credit ' || v_sc_code || ' used on ' || v_num, 'sales_order', v_id);
    update public.store_credits set balance = balance - v_use, last_used_at = public.app_now() where id = v_sc_id;
    update public.sales_orders set store_credit_applied = v_use,
           payment_method = case when v_use >= v_total then 'Store credit ' || v_sc_code else p_payment_method || ' + store credit ' || v_sc_code end
     where id = v_id;
  end if;
  perform public.log_activity('pos', format('POS sale %s — $%s%s%s', v_num, v_total,
    case when p_tax_exempt then ' (tax exempt)' else '' end,
    case when v_use > 0 then format(' ($%s store credit)', v_use) else '' end), 'sales_order', v_id);
  return v_id;
end $$;
revoke execute on function public.pos_checkout(int, int, jsonb, numeric, text, text, boolean) from public, anon;
grant execute on function public.pos_checkout(int, int, jsonb, numeric, text, text, boolean) to authenticated;

-- the return quote charges no tax on a replacement for an exempt order
create or replace function public.quote_return(p_order int, p_lines jsonb, p_exchange_lines jsonb default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_tax numeric; v_rlines jsonb := '[]'; v_xlines jsonb := '[]'; r record; l record; it record;
        v_net numeric := 0; v_rtax numeric := 0; v_xnet numeric := 0; v_xtax numeric := 0; n numeric; t numeric;
begin
  perform public.require_staff();
  -- the replacement is a new sale for the same customer: exempt only if that customer is exempt
  select case when coalesce(c.tax_exempt, false) then 0 else coalesce(public.setting_num('tax_rate'), 0) end into v_tax
    from public.sales_orders o left join public.customers c on c.id = o.customer_id where o.id = p_order;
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
  return jsonb_build_object('returned', v_rlines, 'replacement', v_xlines,
    'refund_net', v_net, 'refund_tax', v_rtax, 'refund_total', v_net + v_rtax,
    'replacement_net', v_xnet, 'replacement_tax', v_xtax, 'replacement_total', v_xnet + v_xtax,
    'balance', (v_xnet + v_xtax) - (v_net + v_rtax),
    'outcome', case when (v_xnet + v_xtax) - (v_net + v_rtax) > 0.004 then 'Customer owes'
                    when (v_xnet + v_xtax) - (v_net + v_rtax) < -0.004 then 'Customer receives' else 'Even exchange' end,
    'tax_rate', v_tax);
end $$;

-- ---------------------------------------------------------------- one backorder definition
-- An open order line is BACKORDERED when the stock at its own location can't cover it after the
-- orders due before it at that location take their share. Sales orders, the Backorder tab, the
-- Action Center count and Production all use this same function.
create or replace function public.backorder_lines() returns table (
  so_line_id int, order_id int, number text, source text, item_id int, location_id int, qty numeric, short numeric,
  order_date timestamptz, due_date date, pickup_time time, customer_id int, backorder_of int)
language sql stable security definer set search_path = public as $$
  with lines as (
    select l.id, l.item_id, l.qty, o.id as order_id, o.number, o.source, o.order_date, o.due_date, o.pickup_time,
           o.location_id, o.customer_id, o.backorder_of,
           sum(l.qty) over (partition by l.item_id, o.location_id order by o.due_date, o.id, l.id) as running
      from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
     where o.status = 'Placed')
  select ln.id, ln.order_id, ln.number, ln.source, ln.item_id, ln.location_id, ln.qty,
         least(ln.qty, ln.running - coalesce(inv.qty, 0)), ln.order_date, ln.due_date, ln.pickup_time, ln.customer_id, ln.backorder_of
    from lines ln left join public.inventory inv on inv.item_id = ln.item_id and inv.location_id = ln.location_id
   where ln.running - coalesce(inv.qty, 0) > 0
$$;
revoke execute on function public.backorder_lines() from public, anon;
grant execute on function public.backorder_lines() to authenticated;

create or replace function public.backorder_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_staff();
  return coalesce((select jsonb_agg(x order by x->>'due', x->>'number') from (
    with bo as (select b.*, sum(b.short) over (partition by b.item_id order by b.due_date, b.order_id, b.so_line_id) as cum_short from public.backorder_lines() b),
    supply as (
      select item_id, ref, due, qty, sum(qty) over (partition by item_id order by due, ref) as cum from (
        select pl.item_id, po.number as ref, po.expected_date as due, pl.qty_ordered - pl.qty_received as qty
          from public.po_lines pl join public.purchase_orders po on po.id = pl.po_id
         where po.status in ('Sent', 'Partially Received') and pl.qty_ordered > pl.qty_received
        union all
        select item_id, number, coalesce(due_date, public.app_today()), case when status = 'Planned' then qty_planned else qty_started end
          from public.production_orders where status in ('Planned', 'In Progress')) s),
    spare as (   -- stock at other locations not promised to orders there
      select i.item_id, i.location_id, greatest(0, i.qty - coalesce((select sum(l.qty) from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
                                                                     where o.status = 'Placed' and o.location_id = i.location_id and l.item_id = i.item_id), 0)) as free
        from public.inventory i join public.locations lc on lc.id = i.location_id where lc.kind <> 'quarantine')
    select jsonb_build_object(
             'order_id', b.order_id, 'number', b.number, 'source', b.source, 'so_line_id', b.so_line_id,
             'item', it.name, 'sku', it.sku, 'uom', it.uom, 'item_id', it.id, 'is_made', exists (select 1 from public.bom_lines where parent_item_id = it.id),
             'ordered', b.qty, 'short', b.short, 'placed', b.order_date, 'due', b.due_date,
             'since', b.order_date::date, 'overdue', b.due_date < public.app_today(),
             'customer', c.name, 'phone', c.phone, 'location_id', b.location_id, 'location', lc.name,
             'deliver_to', case when b.source in ('WEB', 'POS') or lc.kind = 'retail'
                                then 'Pickup at ' || lc.name || coalesce(' · ' || to_char(b.pickup_time, 'FMHH12:MI AM'), '')
                                else 'Ship from ' || lc.name || ' to ' || coalesce(c.address, c.name) end,
             'spare_elsewhere', coalesce((select sum(free) from spare s where s.item_id = b.item_id and s.location_id <> b.location_id), 0),
             'cover_ref', cov.ref, 'cover_due', cov.due,
             'incoming_total', coalesce((select sum(qty) from supply sp where sp.item_id = b.item_id), 0),
             'uncovered', greatest(0, least(b.short, b.cum_short - coalesce((select sum(qty) from supply sp where sp.item_id = b.item_id), 0))),
             'eta', coalesce(greatest(cov.due, public.app_today() + 1), public.app_today() + it.lead_time_days),
             'eta_basis', case when cov.ref is not null then 'Open order ' || cov.ref || ' due ' || to_char(cov.due, 'Mon DD')
                               when exists (select 1 from supply sp where sp.item_id = b.item_id)
                                 then 'Incoming orders cover only part of the shortage; the rest is an estimate from the ' || it.lead_time_days || '-day lead time'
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

-- ---------------------------------------------------------------- order the missing items for one sales order
-- Plan: move spare stock from other locations first (stock not promised to orders there),
-- then buy (PO delivered to the order's location) or build (production order for that location).
create or replace function public.plan_order_missing(p_order int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b record; s record; v_left numeric; v_plan jsonb := '[]'; v_tr jsonb; it record; v_made boolean; v_onord numeric;
begin
  perform public.require_staff();
  for b in select * from public.backorder_lines() where order_id = p_order order by so_line_id loop
    select * into it from public.items where id = b.item_id;
    v_made := exists (select 1 from public.bom_lines where parent_item_id = b.item_id);
    v_left := b.short; v_tr := '[]';
    for s in select i.location_id, lc.name, greatest(0, i.qty - coalesce((select sum(l.qty) from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
                                                     where o.status = 'Placed' and o.location_id = i.location_id and l.item_id = i.item_id), 0)) as free
               from public.inventory i join public.locations lc on lc.id = i.location_id
              where i.item_id = b.item_id and i.location_id <> b.location_id and lc.kind <> 'quarantine' order by 3 desc loop
      exit when v_left <= 0;
      if s.free <= 0 then continue; end if;
      v_tr := v_tr || jsonb_build_object('from_location_id', s.location_id, 'from', s.name, 'qty', least(v_left, floor(s.free)));
      v_left := v_left - least(v_left, floor(s.free));
    end loop;
    -- already on its way to this location
    select coalesce(sum(pl.qty_ordered - pl.qty_received), 0) into v_onord from public.po_lines pl join public.purchase_orders po on po.id = pl.po_id
     where pl.item_id = b.item_id and po.location_id = b.location_id and po.status in ('Draft','Sent','Partially Received');
    v_onord := v_onord + coalesce((select sum(case when status = 'Planned' then qty_planned else qty_started end) from public.production_orders
                                    where item_id = b.item_id and coalesce(for_location_id, location_id) = b.location_id and status in ('Planned','In Progress')), 0);
    v_plan := v_plan || jsonb_build_object('item_id', b.item_id, 'name', it.name, 'uom', it.uom, 'short', b.short,
      'transfers', v_tr, 'already_on_order', v_onord,
      'make_qty', case when greatest(v_left - v_onord, 0) > 0 then greatest(ceil(v_left - v_onord), case when v_made then 1 else coalesce(it.min_order_qty, 1) end) else 0 end,
      'route', case when v_made then 'build' else 'buy' end, 'supplier', (select name from public.suppliers where id = it.supplier_id),
      'lead_time_days', it.lead_time_days);
  end loop;
  return jsonb_build_object('order_id', p_order, 'location_id', (select location_id from public.sales_orders where id = p_order),
                            'location', (select l.name from public.sales_orders o join public.locations l on l.id = o.location_id where o.id = p_order), 'lines', v_plan);
end $$;
revoke execute on function public.plan_order_missing(int) from public, anon;
grant execute on function public.plan_order_missing(int) to authenticated;

-- ---------------------------------------------------------------- what to assemble now
-- For each product we make: customer orders waiting on it, spare finished stock that could be moved,
-- builds already planned, how many to build now, and how many the workshop's parts allow.
create or replace function public.build_now() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_staff();
  return coalesce((select jsonb_agg(x order by (x->>'build_now')::numeric desc, x->>'name') from (
    with made as (select distinct parent_item_id as item_id from public.bom_lines),
    bo as (select item_id, sum(short) as short, count(distinct order_id) as orders, min(due_date) as first_due from public.backorder_lines() group by 1),
    inprod as (select item_id, sum(case when status = 'Planned' then qty_planned else qty_started end) as q from public.production_orders
                where status in ('Planned', 'In Progress') group by 1),
    spare as (select i.item_id, sum(greatest(0, i.qty - coalesce((select sum(l.qty) from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id
                                                     where o.status = 'Placed' and o.location_id = i.location_id and l.item_id = i.item_id), 0))) as free
                from public.inventory i join public.locations lc on lc.id = i.location_id where lc.kind <> 'quarantine' group by 1),
    buildable as (   -- how many units the workshop's component stock allows
      select b.parent_item_id as item_id, floor(min(coalesce(inv.qty, 0) / b.qty_per)) as max_units,
             jsonb_agg(jsonb_build_object('item_id', c.id, 'name', c.name, 'uom', c.uom, 'qty_per', b.qty_per, 'on_hand', coalesce(inv.qty, 0)) order by c.name) as parts
        from public.bom_lines b join public.items c on c.id = b.component_item_id
        left join public.inventory inv on inv.item_id = b.component_item_id and inv.location_id = public.loc_by_kind('production')
       group by 1)
    select jsonb_build_object('item_id', i.id, 'name', i.name, 'sku', i.sku, 'uom', i.uom, 'category', i.category,
             'is_kit', i.category = 'Gift Sets' or i.name ilike '%set%',
             'waiting_qty', coalesce(bo.short, 0), 'waiting_orders', coalesce(bo.orders, 0), 'first_due', bo.first_due,
             'in_production', coalesce(ip.q, 0), 'spare_finished', coalesce(sp.free, 0),
             -- waiting orders − spare finished stock we can move (via Fulfil waiting orders) − builds already planned
             'build_now', greatest(0, coalesce(bo.short, 0) - least(coalesce(sp.free, 0), coalesce(bo.short, 0)) - coalesce(ip.q, 0)),
             'can_build', coalesce(bu.max_units, 0), 'parts', bu.parts) as x
      from made m join public.items i on i.id = m.item_id
      left join bo on bo.item_id = i.id left join inprod ip on ip.item_id = i.id
      left join spare sp on sp.item_id = i.id left join buildable bu on bu.item_id = i.id
     where i.active) t), '[]'::jsonb);
end $$;
revoke execute on function public.build_now() from public, anon;
grant execute on function public.build_now() to authenticated;

-- build now: create the production order and, if the parts are there, start it immediately
create or replace function public.build_for_backorders(p_item int, p_qty numeric, p_start boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_id int; v_started boolean := false; v_num text;
begin
  perform public.require_staff();
  if coalesce(p_qty, 0) <= 0 then raise exception 'Enter how many to build'; end if;
  v_id := public.create_production_order(p_item, p_qty, public.loc_by_kind('production'), public.app_today() + 1, 'Build for waiting customer orders', 'Backorders');
  if p_start then
    begin
      perform public.start_production_order(v_id, p_qty);
      v_started := true;
    exception when others then v_started := false;   -- not enough parts yet: leave it Planned
    end;
  end if;
  select number into v_num from public.production_orders where id = v_id;
  return jsonb_build_object('production_order_id', v_id, 'number', v_num, 'started', v_started);
end $$;
revoke execute on function public.build_for_backorders(int, numeric, boolean) from public, anon;
grant execute on function public.build_for_backorders(int, numeric, boolean) to authenticated;

-- fulfil waiting backorders: move finished stock to each order's location, then fulfil the orders that are
-- now complete (wholesale/staff orders post revenue + COGS now; pickup orders become "ready for pickup")
create or replace function public.fulfill_backorders(p_item int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b record; s record; v_need numeric; v_moved jsonb := '[]'; v_done text[] := '{}'; v_ready text[] := '{}'; o record; q numeric;
begin
  perform public.require_staff();
  for b in select * from public.backorder_lines() where p_item is null or item_id = p_item order by due_date, order_id loop
    v_need := b.short;
    for s in select i.location_id, greatest(0, i.qty - coalesce((select sum(l.qty) from public.sales_order_lines l join public.sales_orders so on so.id = l.order_id
                                                  where so.status = 'Placed' and so.location_id = i.location_id and l.item_id = i.item_id), 0)) as free
               from public.inventory i join public.locations lc on lc.id = i.location_id
              where i.item_id = b.item_id and i.location_id <> b.location_id and lc.kind <> 'quarantine' order by 2 desc loop
      exit when v_need <= 0;
      if s.free <= 0 then continue; end if;
      q := least(v_need, s.free);
      perform public.transfer_inventory(b.item_id, s.location_id, b.location_id, q, 'For backorder ' || b.number);
      v_moved := v_moved || jsonb_build_object('order', b.number, 'item_id', b.item_id, 'qty', q, 'from', s.location_id, 'to', b.location_id);
      v_need := v_need - q;
    end loop;
  end loop;
  -- orders that can now be filled completely from their own location
  for o in select so.* from public.sales_orders so where so.status = 'Placed'
             and exists (select 1 from jsonb_array_elements(v_moved) m where m->>'order' = so.number)
             and not exists (select 1 from public.backorder_lines() bl where bl.order_id = so.id) loop
    if o.source = 'WEB' or o.payment_method = 'Pay at pickup' or coalesce(o.prepaid_amount, 0) > 0 then
      v_ready := v_ready || o.number;      -- customer pays / collects at pickup
    else
      perform public.fulfill_sales_order(o.id);
      v_done := v_done || o.number;
    end if;
  end loop;
  return jsonb_build_object('transfers', v_moved, 'fulfilled', to_jsonb(v_done), 'ready_for_pickup', to_jsonb(v_ready));
end $$;
revoke execute on function public.fulfill_backorders(int) from public, anon;
grant execute on function public.fulfill_backorders(int) to authenticated;

-- dashboard/Action Center backorder count uses the same definition
create or replace function public.backordered_item_count() returns int language sql stable security definer set search_path = public as $$
  select count(distinct item_id)::int from public.backorder_lines()
$$;
grant execute on function public.backordered_item_count() to authenticated;

notify pgrst, 'reload schema';
