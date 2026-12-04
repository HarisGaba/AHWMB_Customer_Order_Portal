-- Customer accounts for the Customer Order Portal: sign up with Name, Phone and Address; sign in again
-- on another device with Phone + Name; view and edit the profile. Additive only, safe to run twice.
-- Nobody can read the table directly. Each signed-in browser keeps a private key (token) that only
-- lets it read and change ITS OWN profile, through the functions below.
begin;

create table if not exists public.customer_profiles (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  phone text not null,
  address text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists customer_profiles_phone_key on public.customer_profiles (phone);
alter table public.customer_profiles enable row level security;
revoke all on public.customer_profiles from public, anon, authenticated;
-- Staff can see customer accounts (for orders); customers only through the functions.
grant select on public.customer_profiles to authenticated;
drop policy if exists "Staff view customer profiles" on public.customer_profiles;
create policy "Staff view customer profiles" on public.customer_profiles for select to authenticated using (public.has_perm('orders'));

-- 03xx / +92 3xx / 92 3xx -> 923xxxxxxxxx
create or replace function public._customer_phone(p text) returns text language sql immutable as $$
  select case when d ~ '^0' then '92' || substring(d from 2) else d end
  from (select regexp_replace(coalesce(p, ''), '[^0-9]', '', 'g') as d) x;
$$;

create or replace function public._customer_json(c public.customer_profiles) returns jsonb language sql immutable as $$
  select jsonb_build_object('token', c.token, 'name', c.name, 'phone', c.phone, 'address', c.address);
$$;

create or replace function public.customer_signup(p_name text, p_phone text, p_address text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_phone text := public._customer_phone(p_phone); c public.customer_profiles;
begin
  if nullif(trim(coalesce(p_name, '')), '') is null then raise exception 'Enter your name'; end if;
  if v_phone !~ '^923[0-9]{9}$' then raise exception 'Enter a valid mobile number (03xx xxxxxxx)'; end if;
  if nullif(trim(coalesce(p_address, '')), '') is null then raise exception 'Enter your address'; end if;
  select * into c from public.customer_profiles where phone = v_phone;
  if found then
    if lower(trim(c.name)) <> lower(trim(p_name)) then
      raise exception 'This mobile number already has an account. Use Sign in with the same name.';
    end if;
    update public.customer_profiles set address = trim(p_address), updated_at = now() where id = c.id returning * into c;
    return public._customer_json(c);
  end if;
  insert into public.customer_profiles (name, phone, address) values (trim(p_name), v_phone, trim(p_address)) returning * into c;
  return public._customer_json(c);
end $$;

create or replace function public.customer_signin(p_phone text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.customer_profiles;
begin
  select * into c from public.customer_profiles
   where phone = public._customer_phone(p_phone) and lower(trim(name)) = lower(trim(coalesce(p_name, '')));
  if not found then raise exception 'No account found with this mobile number and name. Check them, or Sign up.'; end if;
  return public._customer_json(c);
end $$;

create or replace function public.customer_profile_get(p_token uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c public.customer_profiles;
begin
  select * into c from public.customer_profiles where token = p_token;
  if not found then return null; end if;
  return public._customer_json(c);
end $$;

create or replace function public.customer_profile_update(p_token uuid, p_name text, p_phone text, p_address text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_phone text := public._customer_phone(p_phone); c public.customer_profiles;
begin
  if nullif(trim(coalesce(p_name, '')), '') is null then raise exception 'Enter your name'; end if;
  if v_phone !~ '^923[0-9]{9}$' then raise exception 'Enter a valid mobile number (03xx xxxxxxx)'; end if;
  if exists (select 1 from public.customer_profiles where phone = v_phone and token <> p_token) then
    raise exception 'Another account already uses this mobile number.';
  end if;
  update public.customer_profiles set name = trim(p_name), phone = v_phone, address = trim(coalesce(p_address, '')), updated_at = now()
   where token = p_token returning * into c;
  if not found then raise exception 'Please sign in again.'; end if;
  return public._customer_json(c);
end $$;

do $$
declare f text;
begin
  foreach f in array array['customer_signup(text, text, text)', 'customer_signin(text, text)', 'customer_profile_get(uuid)', 'customer_profile_update(uuid, text, text, text)'] loop
    execute 'revoke all on function public.' || f || ' from public';
    execute 'grant execute on function public.' || f || ' to anon, authenticated';
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
