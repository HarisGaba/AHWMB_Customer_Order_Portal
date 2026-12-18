-- Invoice Editor: change the date of one order/invoice (e.g. 15/12/2026 -> 12/12/2026).
-- Additive only, safe to run twice: one new function; no table, column or row is changed by running it.
-- Staff may not update orders.created_at directly (only name/phone/address are updatable), so the date
-- goes through this checked function:
--   * only staff with the "orders" permission (or the admin);
--   * only that one order, and only its date (items, amounts, customer and status are untouched);
--   * with the order's version number, a screen showing an older copy of the order changes nothing;
--   * the old date is kept: every change to orders is recorded (before and after) in public.activity_log.
begin;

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
  update public.orders set created_at = p_date
   where id = p_id and (p_version is null or version = p_version)
  returning * into v;
  if not found then
    raise exception 'This order changed in another tab. Reload the order and try again. Nothing was changed.';
  end if;
  return v;
end $$;

revoke all on function public.set_order_date(uuid, integer, timestamptz) from public, anon;
grant execute on function public.set_order_date(uuid, integer, timestamptz) to authenticated;

commit;
