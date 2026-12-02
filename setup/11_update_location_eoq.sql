-- Update: per-facility EOQ replenishment for What to Order (reorder point + EOQ per location, transfer/buy/build in one click).
-- Safe to run on the existing database — keeps all your data. Run AFTER 10.

-- =====================================================================
-- Per-facility replenishment: every item has its own usage, safety stock,
-- reorder point and EOQ at each location. When a location's position falls
-- to its reorder point, What to Order refills it to its max level
-- (reorder point + EOQ) by the cheapest route: transfer surplus from another
-- facility, buy from the supplier straight into that location, or build.
-- Safe to re-run.
-- =====================================================================

-- a production order can be built for another facility (e.g. the store)
alter table public.production_orders add column if not exists for_location_id int references public.locations(id);

drop view if exists public.v_location_policy;
create view public.v_location_policy with (security_invoker = true) as
with p as (
  select coalesce(public.setting_num('history_days'), 180)::int as n, public.app_today() as today,
         public.setting_num('ordering_cost') as order_cost, public.setting_num('holding_cost_rate') as hold_rate,
         public.setting_num('service_level_z') as z),
locs as (select id, code, name, kind from public.locations where kind <> 'quarantine'),
daily as (   -- what each facility gives out: sales, production use, and transfers it sends to other facilities
  select t.item_id, t.location_id, (t.ts at time zone 'America/Denver')::date as d, sum(-t.qty) as used
    from public.inv_txns t, p
   where t.txn_type in ('sale', 'production_issue', 'transfer_out') and t.qty < 0
     and t.ts >= public.day_start(p.today - p.n) and t.ts < public.day_start(p.today)
   group by 1, 2, 3),
usage as (
  select i.id as item_id, l.id as location_id,
         coalesce(sum(d.used), 0) / p.n as avg_daily,
         sqrt(greatest(0, (coalesce(sum(d.used * d.used), 0) - p.n * power(coalesce(sum(d.used), 0) / p.n, 2)) / greatest(p.n - 1, 1))) as sd_daily
    from public.items i cross join locs l cross join p
    left join daily d on d.item_id = i.id and d.location_id = l.id
   where i.active
   group by i.id, l.id, p.n),
fed as (     -- facilities that normally get this item by transfer from another facility
  select distinct t.item_id, t.location_id from public.inv_txns t, p
   where t.txn_type = 'transfer_in' and t.ts >= public.day_start(p.today - p.n)),
stock as (select item_id, location_id, qty from public.inventory),
onord as (
  select pl.item_id, po.location_id, sum(pl.qty_ordered - pl.qty_received) as q, min(po.expected_date) as next_due
    from public.po_lines pl join public.purchase_orders po on po.id = pl.po_id
   where po.status in ('Draft', 'Sent', 'Partially Received') and pl.qty_ordered > pl.qty_received group by 1, 2
  union all
  select item_id, coalesce(for_location_id, location_id), sum(case when status = 'Planned' then qty_planned else qty_started end), min(due_date)
    from public.production_orders where status in ('Planned', 'In Progress') group by 1, 2),
onord2 as (select item_id, location_id, sum(q) as q, min(next_due) as next_due from onord group by 1, 2),
alloc as (   -- promised to open customer orders at that facility + components needed by planned builds there
  select l.item_id, o.location_id, sum(l.qty) as q
    from public.sales_order_lines l join public.sales_orders o on o.id = l.order_id where o.status = 'Placed' group by 1, 2
  union all
  select b.component_item_id, m.location_id, sum(b.qty_per * m.qty_planned)
    from public.production_orders m join public.bom_lines b on b.parent_item_id = m.item_id where m.status = 'Planned' group by 1, 2),
alloc2 as (select item_id, location_id, sum(q) as q from alloc group by 1, 2),
base as (
  select i.id as item_id, i.sku, i.name, i.uom, i.category, i.item_type, i.supplier_id, s.name as supplier_name, i.min_order_qty,
         exists (select 1 from public.bom_lines b where b.parent_item_id = i.id) as is_made,
         l.id as location_id, l.code as location_code, l.name as location_name, l.kind as location_kind,
         u.avg_daily, u.sd_daily,
         case when i.avg_cost > 0 then i.avg_cost else i.standard_cost end as unit_cost,
         (f.item_id is not null and l.kind <> 'production') as transfer_fed,
         coalesce(st.qty, 0) as on_hand, coalesce(oo.q, 0) as on_order, oo.next_due, coalesce(al.q, 0) as allocated,
         i.lead_time_days as item_lead, p.*
    from public.items i cross join locs l cross join p
    join usage u on u.item_id = i.id and u.location_id = l.id
    left join public.suppliers s on s.id = i.supplier_id
    left join fed f on f.item_id = i.id and f.location_id = l.id
    left join stock st on st.item_id = i.id and st.location_id = l.id
    left join onord2 oo on oo.item_id = i.id and oo.location_id = l.id
    left join alloc2 al on al.item_id = i.id and al.location_id = l.id
   where i.active),
calc as (
  select b.*,
         -- how this facility is refilled and how long that takes
         case when b.transfer_fed then 'transfer' when b.is_made then 'build' else 'buy' end as normal_route,
         case when b.transfer_fed then 1 else b.item_lead end as lead_time_days,
         b.on_hand + b.on_order - b.allocated as position,
         b.z * b.sd_daily * sqrt((case when b.transfer_fed then 1 else b.item_lead end)::numeric) as safety_stock,
         b.avg_daily * 365 as annual_demand,
         b.hold_rate * b.unit_cost as holding_cost_unit
    from base b),
calc2 as (
  select c.*,
         ceil(c.avg_daily * c.lead_time_days + c.safety_stock) as reorder_point,
         case when c.annual_demand > 0 and c.holding_cost_unit > 0 then ceil(sqrt(2 * c.annual_demand * c.order_cost / c.holding_cost_unit)) else 0 end as eoq
    from calc c),
calc3 as (
  select c.*, c.reorder_point + c.eoq as max_level,
         ((c.avg_daily > 0 and c.position <= c.reorder_point) or c.position < 0) as needs_reorder,
         -- spare stock this facility could send elsewhere while staying at its own reorder point
         greatest(0, c.on_hand - c.allocated - c.reorder_point) as surplus
    from calc2 c),
calc4 as (
  select c.*,
         -- refill to the max level (reorder point + EOQ): exactly one EOQ when we're right at the reorder point
         case when c.needs_reorder then greatest(c.eoq, ceil(c.max_level - c.position),
                                                 case when c.normal_route = 'buy' then coalesce(c.min_order_qty, 1) else 1 end) else 0 end as suggested_qty
    from calc3 c)
select c.item_id, c.sku, c.name, c.uom, c.category, c.item_type, c.is_made, c.supplier_id, c.supplier_name, c.min_order_qty,
       c.location_id, c.location_code, c.location_name, c.location_kind, c.transfer_fed,
       round(c.avg_daily, 3) as avg_daily, round(c.sd_daily, 3) as sd_daily, c.lead_time_days, c.normal_route,
       round(c.on_hand, 2) as on_hand, round(c.allocated, 2) as allocated, round(c.on_order, 2) as on_order, c.next_due,
       round(c.position, 2) as position, round(c.safety_stock, 1) as safety_stock, c.reorder_point, c.eoq, c.max_level,
       c.needs_reorder, round(c.surplus, 2) as surplus, round(c.unit_cost, 4) as unit_cost, c.order_cost, c.hold_rate,
       c.suggested_qty,
       -- cheapest route: move spare stock from another facility if it can at least get us back above the reorder point;
       -- otherwise build (made items) or buy from the supplier straight into this facility
       src.location_id as source_location_id, src.name as source_location_name, coalesce(src.surplus, 0) as source_surplus,
       case when c.needs_reorder and coalesce(src.surplus, 0) >= greatest(1, least(c.suggested_qty, c.reorder_point - c.position + 1)) then 'transfer'
            when c.is_made then 'build' else 'buy' end as route,
       case when c.needs_reorder and coalesce(src.surplus, 0) >= greatest(1, least(c.suggested_qty, c.reorder_point - c.position + 1))
            then least(c.suggested_qty, floor(src.surplus)) else c.suggested_qty end as route_qty,
       case when c.avg_daily > 0 then c.today + floor(greatest(c.position - c.reorder_point, 0) / c.avg_daily)::int else c.today end as order_by_date,
       case when c.avg_daily > 0 then round(c.on_hand / c.avg_daily, 1) end as days_of_supply
  from calc4 c
  left join lateral (select c2.location_id, c2.location_name as name, c2.surplus from calc3 c2
                      where c2.item_id = c.item_id and c2.location_id <> c.location_id and c2.surplus > 0
                      order by c2.surplus desc limit 1) src on true
 where c.avg_daily > 0 or c.allocated > 0 or c.on_order > 0;

-- one click from What to Order: transfers, purchase orders (delivered to the facility) and builds
-- p_lines: [{item_id, location_id, qty, route: 'transfer'|'buy'|'build', from_location_id}]
create or replace function public.replenish_locations(p_lines jsonb, p_source text default 'What to order') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; g record; v_id int; v_pos text[] := '{}'; v_mos text[] := '{}'; v_trf text[] := '{}';
        v_wks int := public.loc_by_kind('production'); v_avail numeric;
begin
  perform public.require_staff();
  -- transfers happen immediately
  for r in select * from jsonb_to_recordset(p_lines) x(item_id int, location_id int, qty numeric, route text, from_location_id int)
            where x.route = 'transfer' and x.qty > 0 loop
    select coalesce(qty, 0) into v_avail from public.inventory where item_id = r.item_id and location_id = r.from_location_id;
    if coalesce(v_avail, 0) < r.qty then raise exception 'Only % available to transfer for item %', coalesce(v_avail, 0), r.item_id; end if;
    perform public.transfer_inventory(r.item_id, r.from_location_id, r.location_id, r.qty, p_source);
    v_trf := v_trf || format('%s %s → %s', public.fq(r.qty), (select sku from public.items where id = r.item_id), (select code from public.locations where id = r.location_id));
  end loop;
  -- builds at the workshop, earmarked for the facility that needs them
  for r in select * from jsonb_to_recordset(p_lines) x(item_id int, location_id int, qty numeric, route text)
            where x.route = 'build' and x.qty > 0 loop
    v_id := public.create_production_order(r.item_id, r.qty, v_wks, public.app_today() + (select lead_time_days from public.items where id = r.item_id),
              'For ' || (select name from public.locations where id = r.location_id) || ' — ' || p_source, p_source);
    update public.production_orders set for_location_id = case when r.location_id = v_wks then null else r.location_id end where id = v_id;
    v_mos := v_mos || (select number from public.production_orders where id = v_id);
  end loop;
  -- one PO per supplier and delivery location
  for g in select i.supplier_id, x.location_id,
                  jsonb_agg(jsonb_build_object('item_id', x.item_id, 'qty', x.qty)) as lines
             from jsonb_to_recordset(p_lines) x(item_id int, location_id int, qty numeric, route text)
             join public.items i on i.id = x.item_id
            where x.route = 'buy' and x.qty > 0 group by i.supplier_id, x.location_id loop
    if g.supplier_id is null then raise exception 'An item has no supplier set — choose one under Items & BOMs'; end if;
    v_id := public.create_purchase_order(g.supplier_id, g.location_id, g.lines, true, 'Refill to EOQ level — ' || p_source, p_source);
    v_pos := v_pos || (select number from public.purchase_orders where id = v_id);
  end loop;
  return jsonb_build_object('purchase_orders', to_jsonb(v_pos), 'production_orders', to_jsonb(v_mos), 'transfers', to_jsonb(v_trf));
end $$;
revoke execute on function public.replenish_locations(jsonb, text) from public, anon;
grant execute on function public.replenish_locations(jsonb, text) to authenticated;

notify pgrst, 'reload schema';
