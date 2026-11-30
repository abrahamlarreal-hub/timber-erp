-- Update: subscriptions with a subscriber discount, pickup times, e-mail/text receipts + returns lookup,
-- split return reasons (DAMAGED code), and former suppliers (drop with a reason). Safe to run on the existing
-- database — keeps all your data. Run AFTER 07.

-- =====================================================================
-- Subscriptions with a discount, pickup times, former suppliers (dropped +
-- why), receipt contact for e-mail/text receipts, and a sales lookup for
-- returns. Safe to re-run.
-- =====================================================================

-- ---------------------------------------------------------------- settings
insert into public.settings(key, value, label, description, sort) values
 ('subscription_discount_pct', 10, 'Subscriber discount %',
  'Discount on every monthly repeat (subscription) order, applied to each line', 15)
on conflict (key) do nothing;
-- customers can see the subscriber discount (to show "Subscribe & save 10%")
drop policy if exists cust_settings on public.settings;
create policy cust_settings on public.settings for select to authenticated
  using (key in ('tax_rate', 'company_name', 'subscription_discount_pct'));

-- return reason for items that arrive or are found damaged (goes to Quality Hold)
insert into public.reason_codes(code, description, category) values
 ('DAMAGED', 'Damaged / broken when received by customer', 'return')
on conflict (code) do nothing;

-- ---------------------------------------------------------------- columns
alter table public.sales_orders     add column if not exists pickup_time   time;
alter table public.sales_orders     add column if not exists receipt_email text;
alter table public.sales_orders     add column if not exists receipt_phone text;
alter table public.recurring_orders add column if not exists discount_pct  numeric(5,2) not null default 0;
alter table public.recurring_orders add column if not exists pickup_time   time;
alter table public.suppliers        add column if not exists dropped_at    date;
alter table public.suppliers        add column if not exists drop_reason   text;

-- pickup times must fall inside store hours (9:00 – 18:00)
create or replace function public.check_pickup_time(p time) returns time language plpgsql immutable as $$
begin
  if p is not null and (p < time '09:00' or p > time '18:00') then
    raise exception 'Pickup time must be between 9:00 AM and 6:00 PM';
  end if;
  return p;
end $$;

-- apply a line-level subscriber discount to an order and recalc totals
create or replace function public.apply_line_discount(p_order int, p_pct numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(p_pct, 0) <= 0 then return; end if;
  update public.sales_order_lines set discount_pct = greatest(discount_pct, least(p_pct, 100)) where order_id = p_order;
  perform public.recalc_sales_order(p_order);
end $$;
revoke execute on function public.apply_line_discount(int, numeric) from public, anon, authenticated;

-- ---------------------------------------------------------------- portal order
drop function if exists public.place_customer_order(int, jsonb, date, text, boolean, text, boolean);
create or replace function public.place_customer_order(p_location int, p_lines jsonb, p_pickup date default null,
  p_notes text default null, p_pay_now boolean default false, p_promo text default null,
  p_repeat_monthly boolean default false, p_pickup_time time default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_cust int; v_id int; v_total numeric; v_num text; v_due date; v_sub numeric := 0;
begin
  v_cust := public.my_customer_id();
  if v_cust is null then
    if public.is_staff() then raise exception 'Use Sales Orders to enter orders for customers'; end if;
    raise exception 'Your login is not linked to a customer account';
  end if;
  if not exists (select 1 from public.locations where id = p_location and pickup) then
    raise exception 'That location is not a pickup location';
  end if;
  perform public.check_pickup_time(p_pickup_time);
  v_due := greatest(coalesce(p_pickup, public.app_today() + 1), public.app_today());
  v_id := public.create_sales_order(v_cust, p_location, p_lines, 'WEB', 0, v_due, p_notes);
  update public.sales_orders set pickup_time = p_pickup_time where id = v_id;
  if p_repeat_monthly then
    v_sub := coalesce(public.setting_num('subscription_discount_pct'), 0);
    perform public.apply_line_discount(v_id, v_sub);
  end if;
  if nullif(trim(coalesce(p_promo, '')), '') is not null then perform public.apply_promo(v_id, p_promo); end if;
  select total, number into v_total, v_num from public.sales_orders where id = v_id;
  if p_pay_now then
    perform public.gl_post('Cash', v_total, 0, 'Online prepayment ' || v_num, 'sales_order', v_id);
    perform public.gl_post('Customer Deposits', 0, v_total, 'Online prepayment ' || v_num, 'sales_order', v_id);
    update public.sales_orders set prepaid_amount = v_total, payment_method = 'Card (paid online)' where id = v_id;
    perform public.log_activity('sales', format('%s paid online ($%s) — pickup order', v_num, v_total), 'sales_order', v_id);
  else
    update public.sales_orders set payment_method = 'Pay at pickup' where id = v_id;
  end if;
  if p_repeat_monthly then
    insert into public.recurring_orders(customer_id, location_id, lines, day_of_month, next_date, last_order_id, discount_pct, pickup_time)
    select v_cust, p_location, jsonb_agg(jsonb_build_object('item_id', x.item_id, 'qty', x.qty)),
           least(extract(day from v_due)::int, 28), public.next_monthly(v_due, least(extract(day from v_due)::int, 28)), v_id,
           v_sub, p_pickup_time
      from jsonb_to_recordset(p_lines) x(item_id int, qty numeric) where x.qty > 0;
    perform public.log_activity('sales', format('%s subscribed to a monthly repeat order (day %s, %s%% off)',
      (select name from public.customers where id = v_cust), least(extract(day from v_due)::int, 28), v_sub), 'sales_order', v_id);
  end if;
  return v_id;
end $$;
revoke execute on function public.place_customer_order(int, jsonb, date, text, boolean, text, boolean, time) from public, anon;
grant execute on function public.place_customer_order(int, jsonb, date, text, boolean, text, boolean, time) to authenticated;

-- subscriptions: carry the discount and pickup time onto every generated order
create or replace function public.run_recurring_orders() returns int
language plpgsql security definer set search_path = public as $$
declare s record; v_id int; v_num text; n int := 0; v_today date := public.app_today(); v_due date;
begin
  for s in select * from public.recurring_orders where active and next_date <= v_today + 7 for update skip locked loop
    v_due := greatest(s.next_date, v_today);
    begin
      v_id := public.create_sales_order(s.customer_id, s.location_id, s.lines, 'WEB', 0, v_due,
                'Monthly subscription #' || s.id || case when s.discount_pct > 0 then format(' (%s%% subscriber discount)', s.discount_pct) else '' end);
      perform public.apply_line_discount(v_id, s.discount_pct);
      update public.sales_orders set payment_method = 'Pay at pickup', pickup_time = s.pickup_time where id = v_id returning number into v_num;
      update public.recurring_orders set last_order_id = v_id, next_date = public.next_monthly(v_due, day_of_month) where id = s.id;
      perform public.log_activity('sales', format('Subscription order %s created for %s', v_num,
        (select name from public.customers where id = s.customer_id)), 'sales_order', v_id);
      n := n + 1;
    exception when others then
      update public.recurring_orders set active = false where id = s.id;
    end;
  end loop;
  return n;
end $$;
revoke execute on function public.run_recurring_orders() from public, anon;
grant execute on function public.run_recurring_orders() to authenticated;

-- staff can set up a subscription for a customer (e.g. by phone)
create or replace function public.create_subscription(p_customer int, p_location int, p_lines jsonb, p_day int,
  p_pickup_time time default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_id int; v_next date;
begin
  perform public.require_staff();
  if p_day < 1 or p_day > 28 then raise exception 'Pick a day between 1 and 28'; end if;
  perform public.check_pickup_time(p_pickup_time);
  v_next := case when public.app_today() < date_trunc('month', public.app_today())::date + p_day - 1
                 then date_trunc('month', public.app_today())::date + p_day - 1
                 else public.next_monthly(public.app_today(), p_day) end;
  insert into public.recurring_orders(customer_id, location_id, lines, day_of_month, next_date, discount_pct, pickup_time)
  values (p_customer, p_location, p_lines, p_day, v_next, coalesce(public.setting_num('subscription_discount_pct'), 0), p_pickup_time)
  returning id into v_id;
  perform public.log_activity('sales', format('Subscription set up for %s (day %s)', (select name from public.customers where id = p_customer), p_day), 'customer', p_customer);
  return v_id;
end $$;
revoke execute on function public.create_subscription(int, int, jsonb, int, time) from public, anon;
grant execute on function public.create_subscription(int, int, jsonb, int, time) to authenticated;

-- ---------------------------------------------------------------- pickup time on staff orders
drop function if exists public.pos_reserve_for_pickup(int, int, jsonb, numeric, date);
create or replace function public.pos_reserve_for_pickup(p_customer int, p_location int, p_lines jsonb,
  p_discount_pct numeric default 0, p_pickup date default null, p_pickup_time time default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_id int; v_num text;
begin
  perform public.require_staff();
  if p_customer is null then raise exception 'Choose the customer who will pick up and pay'; end if;
  perform public.check_pickup_time(p_pickup_time);
  v_id := public.create_sales_order(p_customer, p_location, p_lines, 'SO', p_discount_pct,
            greatest(coalesce(p_pickup, public.app_today() + 1), public.app_today()), 'Reserved at the store — pay at pickup');
  update public.sales_orders set payment_method = 'Pay at pickup', pickup_time = p_pickup_time where id = v_id returning number into v_num;
  perform public.log_activity('sales', format('%s reserved for pickup — customer pays when collecting', v_num), 'sales_order', v_id);
  return v_id;
end $$;
revoke execute on function public.pos_reserve_for_pickup(int, int, jsonb, numeric, date, time) from public, anon;
grant execute on function public.pos_reserve_for_pickup(int, int, jsonb, numeric, date, time) to authenticated;

-- staff (or the ordering customer, while the order is open) can set / change the pickup time
create or replace function public.set_pickup_time(p_order int, p_time time) returns void
language plpgsql security definer set search_path = public as $$
declare o record;
begin
  select * into o from public.sales_orders where id = p_order for update;
  if o.id is null then raise exception 'Order not found'; end if;
  if not public.is_staff() and o.customer_id is distinct from public.my_customer_id() then raise exception 'Not allowed'; end if;
  if o.status <> 'Placed' then raise exception 'Pickup time can only be changed on open orders'; end if;
  perform public.check_pickup_time(p_time);
  update public.sales_orders set pickup_time = p_time where id = p_order;
end $$;
revoke execute on function public.set_pickup_time(int, time) from public, anon;
grant execute on function public.set_pickup_time(int, time) to authenticated;

-- ---------------------------------------------------------------- receipts
create or replace function public.set_receipt_contact(p_order int, p_email text default null, p_phone text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_staff();
  update public.sales_orders
     set receipt_email = coalesce(nullif(trim(p_email), ''), receipt_email),
         receipt_phone = coalesce(nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9+]', '', 'g'), ''), receipt_phone)
   where id = p_order;
  perform public.log_activity('sales', format('Receipt for %s sent to %s',
    (select number from public.sales_orders where id = p_order),
    concat_ws(' / ', nullif(trim(p_email), ''), nullif(trim(p_phone), ''))), 'sales_order', p_order);
end $$;
revoke execute on function public.set_receipt_contact(int, text, text) from public, anon;
grant execute on function public.set_receipt_contact(int, text, text) to authenticated;

-- find returnable sales by receipt number, customer name, e-mail or phone
create or replace function public.find_sales(p_q text, p_limit int default 25) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare q text := lower(trim(coalesce(p_q, ''))); digits text := regexp_replace(coalesce(p_q, ''), '[^0-9]', '', 'g');
begin
  perform public.require_staff();
  return coalesce((select jsonb_agg(x order by x->>'date' desc) from (
    select jsonb_build_object('id', o.id, 'number', o.number, 'status', o.status, 'source', o.source,
             'date', coalesce(o.fulfilled_at, o.order_date), 'total', o.total, 'customer', c.name,
             'contact', coalesce(o.receipt_email, o.receipt_phone, c.email, c.phone),
             'items', (select string_agg(fq(l.qty) || '× ' || i.name, ', ') from public.sales_order_lines l join public.items i on i.id = l.item_id where l.order_id = o.id),
             'returnable', (select coalesce(sum(l.qty - l.qty_returned), 0) from public.sales_order_lines l where l.order_id = o.id)) as x
      from public.sales_orders o left join public.customers c on c.id = o.customer_id
     where o.status in ('Fulfilled', 'Closed') and o.source <> 'EXCHANGE'
       and (q = '' or lower(o.number) like '%' || q || '%'
            or lower(coalesce(c.name, '')) like '%' || q || '%'
            or lower(coalesce(c.email, '')) like '%' || q || '%'
            or lower(coalesce(o.receipt_email, '')) like '%' || q || '%'
            or (length(digits) >= 4 and (regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g') like '%' || digits || '%'
                                      or coalesce(o.receipt_phone, '') like '%' || digits || '%')))
     order by coalesce(o.fulfilled_at, o.order_date) desc
     limit greatest(1, least(coalesce(p_limit, 25), 100))) t), '[]'::jsonb);
end $$;
revoke execute on function public.find_sales(text, int) from public, anon;
grant execute on function public.find_sales(text, int) to authenticated;

-- ---------------------------------------------------------------- dropping suppliers
create or replace function public.drop_supplier(p_id int, p_reason text, p_replacement int default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_name text; v_moved int;
begin
  perform public.require_staff();
  if public.my_role() <> 'manager' then raise exception 'Only a manager can drop a supplier'; end if;
  if nullif(trim(coalesce(p_reason, '')), '') is null then raise exception 'Give a reason for dropping this supplier'; end if;
  if p_replacement = p_id then raise exception 'Pick a different supplier as the replacement'; end if;
  if p_replacement is not null and not exists (select 1 from public.suppliers where id = p_replacement and active) then
    raise exception 'Replacement supplier must be active';
  end if;
  update public.suppliers set active = false, dropped_at = public.app_today(), drop_reason = trim(p_reason)
   where id = p_id returning name into v_name;
  if v_name is null then raise exception 'Supplier not found'; end if;
  update public.items set supplier_id = p_replacement where supplier_id = p_id and p_replacement is not null;
  get diagnostics v_moved = row_count;
  perform public.log_activity('purchasing', format('Supplier %s dropped: %s%s', v_name, trim(p_reason),
    case when v_moved > 0 then format(' — %s items moved to %s', v_moved, (select name from public.suppliers where id = p_replacement)) else '' end),
    'supplier', p_id);
  return v_moved;
end $$;
revoke execute on function public.drop_supplier(int, text, int) from public, anon;
grant execute on function public.drop_supplier(int, text, int) to authenticated;

create or replace function public.reinstate_supplier(p_id int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_staff();
  if public.my_role() <> 'manager' then raise exception 'Only a manager can reinstate a supplier'; end if;
  update public.suppliers set active = true, dropped_at = null, drop_reason = null where id = p_id;
  perform public.log_activity('purchasing', format('Supplier %s reinstated', (select name from public.suppliers where id = p_id)), 'supplier', p_id);
end $$;
revoke execute on function public.reinstate_supplier(int) from public, anon;
grant execute on function public.reinstate_supplier(int) to authenticated;

notify pgrst, 'reload schema';
