-- Customer Report: "Delete" on a customer account card.
-- Additive only, safe to run twice: one new OPTIONAL column. No row is changed or removed.
-- Deleting an account only fills in archived_at, which hides it from Customer Report. The customer and
-- every bill and deposit stay saved (and in the daily backup), so the account can be restored.
begin;

alter table public.customers
  add column if not exists archived_at timestamptz;

commit;

notify pgrst, 'reload schema';
