-- Fixes: Invoice Editor date change failing with: column "version" does not exist.
-- Additive only, safe to run twice. No order is deleted or reset; items, amounts, dates, customers and
-- status stay exactly as they are. Orders only gain a version number (1).
begin;

-- 1) The missing column. Existing orders get 1.
alter table public.orders add column if not exists version integer not null default 1;
update public.orders set version = 1 where version is null; -- only if the column already existed with gaps
alter table public.orders alter column version set default 1;
alter table public.orders alter column version set not null;

-- 2) Date change that works with or without the version column (it is read through JSON, never by name).
create or replace function public.set_order_date(p_id uuid, p_version integer, p_date timestamptz)
returns public.orders
language plpgsql security definer set search_path = public as $$
declare v public.orders;
begin
  if not public.has_perm('orders') then raise exception 'Not authorized'; end if;
  if p_date is null then raise exception 'Enter a valid invoice date'; end if;
  if p_date > now() + interval '366 days' or p_date < timestamptz '2000-01-01' then
    raise exception 'The invoice date is out of range';
  end if;
  select * into v from public.orders where id = p_id for update;
  if not found then raise exception 'Order not found. Refresh the order list and try again.'; end if;
  if p_version is not null and (to_jsonb(v)->>'version')::integer <> p_version then
    raise exception 'This order changed in another tab. Reload the order and try again. Nothing was changed.';
  end if;
  update public.orders set created_at = p_date where id = p_id returning * into v;
  return v;
end $$;
revoke all on function public.set_order_date(uuid, integer, timestamptz) from public, anon;
grant execute on function public.set_order_date(uuid, integer, timestamptz) to authenticated;

-- 3) Invoice items and date in ONE step: both are saved, or neither.
create or replace function public.save_order_invoice_dated(
  p_id uuid, p_items jsonb, p_balance numeric, p_deposit numeric, p_date timestamptz, p_version integer default null)
returns public.orders
language plpgsql security definer set search_path = public as $$
declare v public.orders;
begin
  v := public.set_order_date(p_id, p_version, p_date); -- checks permission, date and version
  v := public.save_order_invoice(p_id, p_items, p_balance, p_deposit);
  return v;
end $$;
revoke all on function public.save_order_invoice_dated(uuid, jsonb, numeric, numeric, timestamptz, integer) from public, anon;
grant execute on function public.save_order_invoice_dated(uuid, jsonb, numeric, numeric, timestamptz, integer) to authenticated;

commit;

notify pgrst, 'reload schema';
