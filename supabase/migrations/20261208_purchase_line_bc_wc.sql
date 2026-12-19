-- Purchase Report → Accounts: "B.C / W.C" on each bill line of a supplier ledger.
-- Additive only, safe to run twice: one new OPTIONAL column. Existing lines keep every value and
-- simply have no B.C / W.C yet (shown as "—"); nothing is rewritten, removed or recalculated.
begin;

alter table public.purchase_lines
  add column if not exists bc_wc text check (bc_wc is null or bc_wc in ('B.C', 'W.C'));

commit;
