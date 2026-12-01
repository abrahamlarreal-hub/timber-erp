-- Update: store credit (returns without a receipt), receipt search filters, backorder list,
-- back-up suppliers, and a fix so POS sales keep working with store credit. Safe to run on the
-- existing database — keeps all your data. Run AFTER 08.

-- =====================================================================
-- Store credit for returns without a receipt, receipt search filters,
-- backorder list, and back-up suppliers. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------- receipt search
drop function if exists public.find_sales(text, int);
create or replace function public.find_sales(p_q text default null, p_limit int default 25,
  p_order_from date default null, p_order_to date default null,
  p_done_from date default null, p_done_to date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_q, ''))); digits text := regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g');
begin
  perform public.require_staff();
  return coalesce((select jsonb_agg(x order by x->>'date' desc) from (
    select jsonb_build_object('id', o.id, 'number', o.number, 'status', o.status, 'source', o.source,
             'ordered', o.order_date, 'date', coalesce(o.fulfilled_at, o.order_date), 'pickup_time', o.pickup_time,
             'total', o.total, 'customer', c.name,
             'contact', coalesce(o.receipt_email, o.receipt_phone, c.email, c.phone),
             'items', (select string_agg(fq(l.qty) || '× ' || i.name, ', ') from public.sales_order_lines l join public.items i on i.id = l.item_id where l.order_id = o.id),
             'returnable', (select coalesce(sum(l.qty - l.qty_returned), 0) from public.sales_order_lines l where l.order_id = o.id)) as x
      from public.sales_orders o left join public.customers c on c.id = o.customer_id
     where o.status in ('Fulfilled', 'Closed') and o.source <> 'EXCHANGE'
       and (p_order_from is null or o.order_date >= p_order_from)
       and (p_order_to   is null or o.order_date <  p_order_to + 1)
       and (p_done_from  is null or o.fulfilled_at >= p_done_from)
       and (p_done_to    is null or o.fulfilled_at <  p_done_to + 1)
       and (q = '' or lower(o.number) like '%' || q || '%'
            or lower(coalesce(c.name, '')) like '%' || q || '%'
            or lower(coalesce(c.email, '')) like '%' || q || '%'
            or lower(coalesce(o.receipt_email, '')) like '%' || q || '%'
            or exists (select 1 from public.sales_order_lines l join public.items i on i.id = l.item_id
                        where l.order_id = o.id and (lower(i.name) like '%' || q || '%' or lower(i.sku) like '%' || q || '%'))
            or (length(digits) >= 4 and (regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') like '%' || digits || '%'
                                      or coalesce(o.receipt_phone, '') like '%' || digits || '%')))
     order by coalesce(o.fulfilled_at, o.order_date) desc
     limit greatest(1, least(coalesce(p_limit, 25), 200))) t), '[]'::jsonb);
end $$;
revoke execute on function public.find_sales(text, int, date, date, date, date) from public, anon;
grant execute on function public.find_sales(text, int, date, date, date, date) to authenticated;

-- ---------------------------------------------------------------- store credit
create table if not exists public.store_credits (
  id            serial primary key,
  code          text unique not null,
  customer_id   int references public.customers(id),
  customer_name text,
  amount        numeric(12,2) not null check (amount > 0),
  balance       numeric(12,2) not null check (balance >= 0),
  return_id     int,
  created_at    timestamptz not null default public.app_now(),
  created_by    text,
  last_used_at  timestamptz
);
alter table public.store_credits enable row level security;
drop policy if exists staff_read on public.store_credits;
drop policy if exists own_read on public.store_credits;
create policy staff_read on public.store_credits for select to authenticated using (public.is_staff());
create policy own_read on public.store_credits for select to authenticated using (customer_id = public.my_customer_id());
grant select on public.store_credits to authenticated;

-- a return without a receipt has no original sale line
alter table public.returns alter column sales_order_id drop not null;
alter table public.return_lines alter column so_line_id drop not null;
alter table public.returns add column if not exists store_credit_id int references public.store_credits(id);
alter table public.returns drop constraint if exists returns_kind_check;
alter table public.returns add constraint returns_kind_check check (kind in ('Return','Exchange','Store Credit'));
alter table public.sales_orders add column if not exists store_credit_applied numeric(12,2) not null default 0;
create sequence if not exists public.credit_seq start 4101;

-- no receipt: put the items back (or on Quality Hold) and give store credit for today's price
create or replace function public.process_noreceipt_return(p_customer int, p_location int, p_lines jsonb, p_notes text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; it record; v_rid int; v_num text; v_loc int; v_qa int; v_amt numeric := 0; v_cost numeric := 0;
        v_line numeric; v_uc numeric; v_cid int; v_code text; v_n int := 0;
begin
  perform public.require_staff();
  v_qa := public.loc_by_kind('quarantine');
  v_num := 'RMA-' || nextval('rt_seq');
  insert into public.returns(number, sales_order_id, kind, ts, notes, created_by_name)
  values (v_num, null, 'Store Credit', public.app_now(), coalesce(p_notes, 'No receipt — store credit issued'), public.current_user_name())
  returning id into v_rid;
  for r in select * from jsonb_to_recordset(p_lines) as x(item_id int, qty numeric, reason_code text, disposition text) loop
    if coalesce(r.qty, 0) <= 0 then continue; end if;
    select * into it from public.items where id = r.item_id;
    if it.id is null or not it.sellable then raise exception 'Item % is not a product we sell', r.item_id; end if;
    if r.reason_code is null then raise exception 'Reason code required for each returned item'; end if;
    v_loc := case when r.disposition = 'Quality Hold' then v_qa else p_location end;
    v_uc := case when it.avg_cost > 0 then it.avg_cost else it.standard_cost end;
    v_line := round(it.price * r.qty, 2);
    perform public.post_inv(it.id, v_loc, r.qty, 'return', v_uc, r.reason_code, 'return', v_rid, v_num);
    insert into public.return_lines(return_id, so_line_id, item_id, qty, reason_code, disposition, location_id, refund_net, refund_tax, unit_cost)
    values (v_rid, null, it.id, r.qty, r.reason_code, coalesce(r.disposition, 'Restock'), v_loc, v_line, 0, v_uc);
    v_amt := v_amt + v_line; v_cost := v_cost + round(r.qty * v_uc, 2); v_n := v_n + 1;
  end loop;
  if v_n = 0 then raise exception 'Add at least one item being returned'; end if;
  v_code := 'SC-' || nextval('credit_seq');
  insert into public.store_credits(code, customer_id, customer_name, amount, balance, return_id, created_by)
  values (v_code, p_customer, (select name from public.customers where id = p_customer), v_amt, v_amt, v_rid, public.current_user_name())
  returning id into v_cid;
  -- revenue reversed into store credit owed to the customer (a liability), cost back into inventory
  perform public.gl_post('Sales Returns & Allowances', v_amt, 0, 'No-receipt return ' || v_num, 'return', v_rid);
  perform public.gl_post('Store Credit Liability', 0, v_amt, 'Store credit ' || v_code, 'return', v_rid);
  perform public.gl_post('Inventory', v_cost, 0, 'No-receipt return ' || v_num, 'return', v_rid);
  perform public.gl_post('Cost of Goods Sold', 0, v_cost, 'No-receipt return ' || v_num, 'return', v_rid);
  update public.returns set refund_amount = v_amt, net_due_from_customer = -v_amt, store_credit_id = v_cid where id = v_rid;
  perform public.log_activity('returns', format('%s: no-receipt return — store credit %s for $%s', v_num, v_code, v_amt), 'return', v_rid);
  return jsonb_build_object('return_id', v_rid, 'number', v_num, 'credit_code', v_code, 'amount', v_amt);
end $$;
revoke execute on function public.process_noreceipt_return(int, int, jsonb, text) from public, anon;
grant execute on function public.process_noreceipt_return(int, int, jsonb, text) to authenticated;

create or replace function public.check_store_credit(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('valid', balance > 0, 'code', code, 'balance', balance, 'customer', customer_name)
                     from public.store_credits where code = upper(trim(p_code))), jsonb_build_object('valid', false))
$$;
revoke execute on function public.check_store_credit(text) from public, anon;
grant execute on function public.check_store_credit(text) to authenticated;

-- POS checkout that can be paid (partly) with store credit
drop function if exists public.pos_checkout(int, int, jsonb, numeric, text);
create or replace function public.pos_checkout(p_customer int, p_location int, p_lines jsonb,
  p_discount_pct numeric default 0, p_payment_method text default 'Card', p_credit_code text default null)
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
  perform public.fulfill_sales_order(v_id, p_payment_method);
  perform public.close_sales_order(v_id, p_payment_method);
  select number, total into v_num, v_total from public.sales_orders where id = v_id;
  if v_sc_id is not null then
    v_use := least(v_sc_bal, v_total);
    -- the customer paid part of the sale with credit instead of cash
    perform public.gl_post('Store Credit Liability', v_use, 0, 'Store credit ' || v_sc_code || ' used on ' || v_num, 'sales_order', v_id);
    perform public.gl_post('Cash', 0, v_use, 'Store credit ' || v_sc_code || ' used on ' || v_num, 'sales_order', v_id);
    update public.store_credits set balance = balance - v_use, last_used_at = public.app_now() where id = v_sc_id;
    update public.sales_orders set store_credit_applied = v_use,
           payment_method = case when v_use >= v_total then 'Store credit ' || v_sc_code else p_payment_method || ' + store credit ' || v_sc_code end
     where id = v_id;
  end if;
  perform public.log_activity('pos', format('POS sale %s — $%s%s', v_num, v_total,
    case when v_use > 0 then format(' ($%s store credit)', v_use) else '' end), 'sales_order', v_id);
  return v_id;
end $$;
revoke execute on function public.pos_checkout(int, int, jsonb, numeric, text, text) from public, anon;
grant execute on function public.pos_checkout(int, int, jsonb, numeric, text, text) to authenticated;

-- ---------------------------------------------------------------- backorders
-- every open order line that is due but can't be filled from stock (oldest due first gets stock first)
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
               where lc.kind <> 'quarantine' group by item_id)
    select jsonb_build_object(
             'order_id', ln.order_id, 'number', ln.number, 'source', ln.source,
             'item', it.name, 'sku', it.sku, 'uom', it.uom, 'item_id', it.id,
             'ordered', ln.qty, 'short', least(ln.qty, ln.running - coalesce(s.on_hand, 0)),
             'placed', ln.order_date, 'due', ln.due_date,
             'since', case when ln.backorder_of is not null then ln.order_date::date else ln.due_date end,
             'customer', c.name, 'phone', c.phone,
             'deliver_to', case when ln.source in ('WEB', 'POS') or lc.kind = 'retail'
                                then 'Pickup at ' || lc.name || coalesce(' · ' || to_char(ln.pickup_time, 'FMHH12:MI AM'), '')
                                else 'Ship from ' || lc.name || ' to ' || coalesce(c.address, c.name) end,
             'eta', public.est_available_date(it.id, least(ln.qty, ln.running - coalesce(s.on_hand, 0))),
             'split_from', (select number from public.sales_orders where id = ln.backorder_of)) as x
      from lines ln join public.items it on it.id = ln.item_id
      join public.locations lc on lc.id = ln.location_id
      left join public.customers c on c.id = ln.customer_id
      left join stock s on s.item_id = ln.item_id
     where ln.running - coalesce(s.on_hand, 0) > 0) t), '[]'::jsonb);
end $$;
revoke execute on function public.backorder_list() from public, anon;
grant execute on function public.backorder_list() to authenticated;

-- ---------------------------------------------------------------- back-up suppliers
create table if not exists public.supplier_backups (
  id                 serial primary key,
  item_id            int not null references public.items(id) on delete cascade,
  backup_supplier_id int not null references public.suppliers(id),
  cost_premium_pct   numeric(5,2) not null default 0,   -- how much more the backup charges
  reason             text not null,
  unique (item_id, backup_supplier_id)
);
alter table public.supplier_backups enable row level security;
drop policy if exists staff_read on public.supplier_backups;
drop policy if exists staff_write on public.supplier_backups;
create policy staff_read on public.supplier_backups for select to authenticated using (public.is_staff());
create policy staff_write on public.supplier_backups for all to authenticated using (public.is_staff()) with check (public.is_staff());
grant select, insert, update, delete on public.supplier_backups to authenticated;
alter table public.suppliers add column if not exists is_backup boolean not null default false;
alter table public.suppliers add column if not exists backup_reason text;
alter table public.purchase_orders add column if not exists covers_po_id int references public.purchase_orders(id);
alter table public.purchase_orders add column if not exists backup_reason text;

-- order from the back-up supplier, e.g. because the primary's PO is late or the primary is at capacity
create or replace function public.create_backup_po(p_item int, p_qty numeric, p_backup int, p_reason text,
  p_covers_po int default null, p_location int default null) returns int
language plpgsql security definer set search_path = public as $$
declare b record; v_id int; v_cost numeric; v_loc int;
begin
  perform public.require_staff();
  select * into b from public.supplier_backups where item_id = p_item and backup_supplier_id = p_backup;
  if b.id is null then raise exception 'That supplier is not set up as a back-up for this item'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Enter a quantity'; end if;
  select round(standard_cost * (1 + b.cost_premium_pct / 100), 4) into v_cost from public.items where id = p_item;
  v_loc := coalesce(p_location, (select location_id from public.purchase_orders where id = p_covers_po),
                    case when (select item_type from public.items where id = p_item) = 'resale' then public.loc_by_kind('warehouse') else public.loc_by_kind('production') end);
  v_id := public.create_purchase_order(p_backup, v_loc, jsonb_build_array(jsonb_build_object('item_id', p_item, 'qty', p_qty, 'unit_cost', v_cost)),
            true, 'Back-up order: ' || p_reason, 'Back-up supplier');
  update public.purchase_orders set covers_po_id = p_covers_po, backup_reason = p_reason where id = v_id;
  return v_id;
end $$;
revoke execute on function public.create_backup_po(int, numeric, int, text, int, int) from public, anon;
grant execute on function public.create_backup_po(int, numeric, int, text, int, int) to authenticated;

notify pgrst, 'reload schema';
