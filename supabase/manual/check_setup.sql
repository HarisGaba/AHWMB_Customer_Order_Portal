-- READ-ONLY health check. Changes nothing. Run in the Supabase SQL Editor and read the "status" column.
-- Every row should say OK. A MISSING row names the migration file to run.
select item, case when ok then 'OK' else 'MISSING - run ' || fix end as status
from (values
  ('submit_order (orders from the form)',      exists(select 1 from pg_proc where proname = 'submit_order'),                     '20261107_user_permissions.sql'),
  ('save_order_invoice 4-arg (invoice save)',   exists(select 1 from pg_proc where proname = 'save_order_invoice' and pronargs = 4), '20261116_save_order_invoice.sql'),
  ('record_sale (POS checkout)',               exists(select 1 from pg_proc where proname in ('record_sale', 'record_sale_v2')),  '20261102_pos_tables.sql'),
  ('reverse_sale (Total Summary void/refund)', exists(select 1 from pg_proc where proname = 'reverse_sale'),                     '20261122_reverse_sale.sql'),
  ('edit_sale_payment (Total Summary edit)',   exists(select 1 from pg_proc where proname = 'edit_sale_payment'),                '20261120_sale_payment_edit.sql'),
  ('transfer Site Area to Jodia', exists(select 1 from pg_proc where proname = 'transfer_stock' and prosrc like '%(''Site Area Godown'', ''Jodia Bazaar Godown'')%'), '20261119_site_to_jodia_transfer.sql'),
  ('delete_transfer keeps history',            exists(select 1 from pg_proc where proname = 'delete_transfer' and prosrc like '%cancel_result%'), '20261121_audit_fixes.sql'),
  ('orders.notes column (direct orders)',       exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'notes'), '20261121_audit_fixes.sql'),
  ('owner admins + expired-login message',     exists(select 1 from pg_proc where proname = 'submit_order' and prosrc like '%login has expired%'), '20261123_admin_orders.sql'),
  ('transfers merge with same item',      exists(select 1 from pg_proc where proname = '_stock_add'), '20261124_transfer_merge.sql'),
  ('short order numbers',          exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'order_no'), '20261125_order_numbers.sql'),
  ('purchases + date-wise deposits',          exists(select 1 from pg_proc where proname = 'add_purchase_deposit'), '20261126_purchase_deposits.sql'),
  ('activity history',                         exists(select 1 from information_schema.tables where table_schema = 'public' and table_name = 'activity_log'), '20261127_activity_log.sql'),
  ('purchase quantity + delete',               exists(select 1 from pg_proc where proname = 'archive_purchase'), '20261128_purchase_quantity.sql'),
  ('deposit payment method',                   exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'purchase_deposits' and column_name = 'method'), '20261129_deposit_method.sql'),
  ('product edit + delete',                    exists(select 1 from pg_proc where proname = 'save_product'), '20261130_products_edit.sql'),
  ('purchase supplier accounts',               exists(select 1 from information_schema.tables where table_schema = 'public' and table_name = 'purchase_accounts'), '20261201_purchase_accounts.sql'),
  ('purchase report to accounts link',         exists(select 1 from pg_proc where proname = 'sync_purchase_to_account'), '20261203_purchase_account_link.sql'),
  ('suppliers synced to accounts',           exists(select 1 from pg_proc where proname = 'sync_purchase_to_account' and prosrc like '%insert into public.purchase_accounts%'), '20261204_sync_suppliers_to_accounts.sql'),
  ('orders allow zero or typed amounts',        exists(select 1 from pg_proc where proname = 'validate_order_lines' and prosrc like '%cannot be negative%'), '20261205_orders_allow_zero.sql'),
  ('customer accounts',                        exists(select 1 from pg_proc where proname = 'customer_signup'), '20261206_customer_profiles.sql'),
  ('sales.paid_amount column',                 exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'sales' and column_name = 'paid_amount'), '20261120_sale_payment_edit.sql'),
  ('orders.version column',                    exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'orders' and column_name = 'version'), '20261210_order_version_and_date.sql'),
  ('invoice date saved with the invoice',      exists(select 1 from pg_proc where proname = 'save_order_invoice_dated'), '20261210_order_version_and_date.sql'),
  ('purchase lines B.C / W.C',                 exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'purchase_lines' and column_name = 'bc_wc'), '20261208_purchase_line_bc_wc.sql'),
  ('customer account delete',                  exists(select 1 from information_schema.columns where table_schema = 'public' and table_name = 'customers' and column_name = 'archived_at'), '20261209_customer_archive.sql'),
  ('purchase account edit',                    exists(select 1 from pg_proc where proname = 'rename_purchase_account'), '20261211_rename_purchase_account.sql')
) as t(item, ok, fix);
