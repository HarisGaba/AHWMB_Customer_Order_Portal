-- Purchase Report -> Accounts: "Edit" on an account card (name and area).
-- Functions only, safe to run twice: no table, column or row is changed by running it.
-- Purchase Report entries find their account by supplier NAME. After a rename, editing an old purchase would
-- have made a second account under the old name and moved the bill there. Now entries stay with the
-- account they already belong to, and new purchases under the old name also go to the renamed account.
begin;

create or replace function public.rename_purchase_account(p_id uuid, p_name text, p_area text)
returns public.purchase_accounts
language plpgsql security definer set search_path = public as $$
declare v public.purchase_accounts;
begin
  if not public.has_perm('purchase_report') then raise exception 'Not authorized'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Enter the supplier / party name.'; end if;
  update public.purchase_accounts set name = trim(p_name), area = trim(coalesce(p_area, ''))
   where id = p_id and archived_at is null returning * into v;
  if not found then raise exception 'This account was not found. Refresh and try again.'; end if;
  return v;
end $$;
revoke all on function public.rename_purchase_account(uuid, text, text) from public, anon;
grant execute on function public.rename_purchase_account(uuid, text, text) to authenticated;

create or replace function public.sync_purchase_to_account() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_acc uuid; v_qty text := coalesce(to_jsonb(new)->>'quantity', ''); v_num boolean;
begin
  begin
    -- Same supplier as before: stay on the account this purchase is already on.
    if tg_op = 'UPDATE' then
      if lower(trim(new.party)) = lower(trim(old.party)) then
        select a.id into v_acc from public.purchase_lines l
          join public.purchase_accounts a on a.id = l.account_id and a.archived_at is null
         where l.id = new.id;
      end if;
    end if;
    if v_acc is null then
      select id into v_acc from public.purchase_accounts
       where archived_at is null and lower(trim(name)) = lower(trim(new.party)) limit 1;
    end if;
    -- No account has this name: use the (renamed) account that holds this supplier's other purchases.
    if v_acc is null then
      select a.id into v_acc from public.purchases p
        join public.purchase_lines l on l.id = p.id
        join public.purchase_accounts a on a.id = l.account_id and a.archived_at is null
       where lower(trim(p.party)) = lower(trim(new.party))
       order by l.created_at desc limit 1;
    end if;
    if v_acc is null and new.archived_at is null and length(trim(new.party)) > 0 then
      insert into public.purchase_accounts (name, area) values (trim(new.party), coalesce(new.area, '')) returning id into v_acc;
    end if;
    if v_acc is null then return new; end if;
    if new.archived_at is not null then
      update public.purchase_lines set archived_at = now() where id = new.id and archived_at is null;
      return new;
    end if;
    v_num := v_qty ~ '^\s*[0-9]+(\.[0-9]+)?\s*$';
    insert into public.purchase_lines (id, account_id, date, item, quantity, rate, amount, note)
    values (new.id, v_acc, new.date, coalesce(new.item, ''),
            case when v_num then v_qty::numeric end,
            case when v_num and v_qty::numeric > 0 then round(new.amount / v_qty::numeric, 2) end,
            new.amount,
            case when v_qty <> '' and not v_num then 'Quantity: ' || v_qty else '' end)
    on conflict (id) do update set account_id = excluded.account_id, date = excluded.date, item = excluded.item,
      quantity = excluded.quantity, rate = excluded.rate, amount = excluded.amount, note = excluded.note, archived_at = null;
  exception when others then
    null; -- the purchase itself must always save
  end;
  return new;
end $$;
revoke all on function public.sync_purchase_to_account() from public, anon, authenticated;

create or replace function public.sync_deposit_to_account() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_acc uuid;
begin
  begin
    -- The account that holds this deposit's purchase; otherwise the account with the supplier's name.
    select a.id into v_acc from public.purchase_lines l
      join public.purchase_accounts a on a.id = l.account_id and a.archived_at is null
     where l.id = new.purchase_id;
    if v_acc is null then
      select a.id into v_acc from public.purchases p
        join public.purchase_accounts a on a.archived_at is null and lower(trim(a.name)) = lower(trim(p.party))
       where p.id = new.purchase_id limit 1;
    end if;
    if v_acc is null then return new; end if;
    insert into public.purchase_account_deposits (id, account_id, date, amount, method, archived_at)
    values (new.id, v_acc, new.date, new.amount, coalesce(to_jsonb(new)->>'method', 'Cash'), new.archived_at)
    on conflict (id) do update set account_id = excluded.account_id, date = excluded.date, amount = excluded.amount,
      method = excluded.method, archived_at = excluded.archived_at;
  exception when others then
    null; -- the deposit itself must always save
  end;
  return new;
end $$;
revoke all on function public.sync_deposit_to_account() from public, anon, authenticated;

commit;

notify pgrst, 'reload schema';
