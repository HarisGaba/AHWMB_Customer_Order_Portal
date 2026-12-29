-- POS checkout "Previous Balance": the customer's old dues, added to this sale's total at checkout
-- and printed on the receipt (Previous Balance / Total Amount / Paid / Balance).
-- Additive only, safe to run twice: one new column with default 0 (every existing sale keeps 0 = unchanged),
-- one new function, and edit_sale_payment allows "paid" up to sale total + previous balance.
-- No row, sale, payment or total is changed by this script.
begin;

alter table public.sales add column if not exists previous_balance numeric(12, 2) not null default 0;

-- Called right after a sale is saved: stores the previous balance and the cash received for the whole amount due.
create or replace function public.set_sale_previous_balance(p_id uuid, p_previous numeric, p_payment text, p_paid numeric)
returns public.sales
language plpgsql security definer set search_path = public as $$
declare v public.sales; v_due numeric;
begin
  if not (public.has_perm('pos_billing') or public.has_perm('pos_summary')) then raise exception 'Not authorized'; end if;
  if p_payment not in ('Cash', 'Balance') then raise exception 'Payment must be Cash or Balance'; end if;
  if p_previous is null or p_previous < 0 then raise exception 'Previous balance cannot be negative'; end if;
  select * into v from public.sales where id = p_id for update;
  if not found then raise exception 'Sale not found'; end if;
  if to_jsonb(v)->>'reversed_at' is not null then raise exception 'This sale was voided/refunded and cannot be edited'; end if;
  v_due := v.total + p_previous;
  if p_paid is null or p_paid < 0 or p_paid > v_due then
    raise exception 'Paid amount must be between 0 and %', v_due;
  end if;
  update public.sales set
    previous_balance = p_previous,
    payment = p_payment,
    paid_amount = p_paid,
    payment_edit_log = coalesce(payment_edit_log, '[]'::jsonb) || jsonb_build_object(
      'at', now(), 'by', coalesce(auth.jwt()->>'email', ''), 'what', 'previous_balance',
      'old_payment', v.payment, 'old_paid', v.paid_amount, 'old_previous', to_jsonb(v)->'previous_balance',
      'new_payment', p_payment, 'new_paid', p_paid, 'new_previous', p_previous)
  where id = p_id
  returning * into v;
  return v;
end $$;
revoke all on function public.set_sale_previous_balance(uuid, numeric, text, numeric) from public, anon;
grant execute on function public.set_sale_previous_balance(uuid, numeric, text, numeric) to authenticated;

-- Total Summary -> Edit: cash received may now cover the previous balance too.
create or replace function public.edit_sale_payment(p_id uuid, p_payment text, p_paid numeric)
returns public.sales
language plpgsql security definer set search_path = public as $$
declare v public.sales; v_due numeric;
begin
  if not public.has_perm('pos_summary') then raise exception 'Not authorized'; end if;
  if p_payment not in ('Cash', 'Balance') then raise exception 'Payment must be Cash or Balance'; end if;
  select * into v from public.sales where id = p_id for update;
  if not found then raise exception 'Sale not found'; end if;
  if to_jsonb(v)->>'reversed_at' is not null then raise exception 'This sale was voided/refunded and cannot be edited'; end if;
  v_due := v.total + coalesce((to_jsonb(v)->>'previous_balance')::numeric, 0);
  if p_paid is null or p_paid < 0 or p_paid > v_due then
    raise exception 'Paid amount must be between 0 and %', v_due;
  end if;
  update public.sales set
    payment = p_payment,
    paid_amount = p_paid,
    payment_edit_log = coalesce(payment_edit_log, '[]'::jsonb) || jsonb_build_object(
      'at', now(), 'by', coalesce(auth.jwt()->>'email', ''),
      'old_payment', v.payment, 'old_paid', v.paid_amount,
      'new_payment', p_payment, 'new_paid', p_paid)
  where id = p_id
  returning * into v;
  return v;
end $$;
revoke all on function public.edit_sale_payment(uuid, text, numeric) from public, anon;
grant execute on function public.edit_sale_payment(uuid, text, numeric) to authenticated;

notify pgrst, 'reload schema';
commit;
