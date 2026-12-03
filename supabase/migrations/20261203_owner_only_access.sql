-- Owner-only access for CrimsonLens.
-- Until the owner signs in once with the one-time setup code, access stays exactly
-- as open as before (nothing breaks). That first claim pins all data to the owner's
-- login and removes the open access for good.

-- At most one owner (singleton key). No foreign key to auth.users on purpose:
-- deleting the login must never reopen the data (fail closed).
create table if not exists public.app_owner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null,
  claimed_at timestamptz not null default now()
);
-- One-time setup code, set out of band (never committed); deleted on claim.
create table if not exists public.app_owner_setup (
  singleton boolean primary key default true check (singleton),
  code text not null,
  created_at timestamptz not null default now()
);
alter table public.app_owner enable row level security;
alter table public.app_owner_setup enable row level security;
revoke all on table public.app_owner, public.app_owner_setup from public, anon, authenticated;

create or replace function public.owner_exists() returns boolean
language sql stable security definer set search_path = '' as $fn$
  select exists (select 1 from public.app_owner);
$fn$;

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = '' as $fn$
  select exists (select 1 from public.app_owner o where o.user_id = auth.uid());
$fn$;

-- Returns 'owner' | 'taken' | 'bad_code' | 'no_session'.
create or replace function public.claim_ownership(setup_code text) returns text
language plpgsql volatile security definer set search_path = '' as $fn$
declare
  uid uuid := auth.uid();
  norm text := upper(regexp_replace(coalesce(setup_code, ''), '[^A-Za-z0-9]', '', 'g'));
  t text;
begin
  if uid is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    return 'no_session';
  end if;
  if exists (select 1 from public.app_owner) then
    return case when exists (select 1 from public.app_owner o where o.user_id = uid) then 'owner' else 'taken' end;
  end if;
  if norm = '' or not exists (
    select 1 from public.app_owner_setup s
    where upper(regexp_replace(s.code, '[^A-Za-z0-9]', '', 'g')) = norm
  ) then
    return 'bad_code';
  end if;
  insert into public.app_owner (user_id) values (uid) on conflict (singleton) do nothing;
  if not found then  -- lost a race to a simultaneous claim
    return case when exists (select 1 from public.app_owner o where o.user_id = uid) then 'owner' else 'taken' end;
  end if;
  delete from public.app_owner_setup;
  -- First claim: remove the temporary open access for good.
  foreach t in array array['assets_liabilities','current_accounts','debts','income_data',
                           'income_transactions','investment_transactions','settings','stock_holdings'] loop
    execute format('drop policy if exists %I on public.%I', 'open until owner signs in', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
  return 'owner';
end;
$fn$;

revoke all on function public.owner_exists() from public, anon, authenticated;
revoke all on function public.is_owner() from public, anon, authenticated;
revoke all on function public.claim_ownership(text) from public, anon, authenticated;
grant execute on function public.owner_exists() to anon, authenticated;
grant execute on function public.is_owner() to anon, authenticated;
grant execute on function public.claim_ownership(text) to authenticated;

-- The owner signs in as "authenticated": it needs the income id sequence too.
grant usage, select on sequence public.income_transactions_id_seq to authenticated;

do $mig$
declare
  t text;
  p record;
begin
  foreach t in array array['assets_liabilities','current_accounts','debts','income_data',
                           'income_transactions','investment_transactions','settings','stock_holdings'] loop
    for p in select policyname from pg_policies where schemaname = 'public' and tablename = t loop
      execute format('drop policy %I on public.%I', p.policyname, t);
    end loop;
    -- TRUNCATE/TRIGGER/REFERENCES bypass row security; nobody on the public key needs them.
    execute format('revoke truncate, trigger, references on table public.%I from anon, authenticated', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using ((select public.is_owner())) with check ((select public.is_owner()))',
                   'owner full access', t);
    execute format('create policy %I on public.%I for all to anon, authenticated using (not (select public.owner_exists())) with check (not (select public.owner_exists()))',
                   'open until owner signs in', t);
  end loop;
end
$mig$;
