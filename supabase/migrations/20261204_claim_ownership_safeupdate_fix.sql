-- API requests run with the safeupdate extension, which rejects a DELETE
-- without WHERE (even inside functions). The bare delete made the first claim fail.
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
  delete from public.app_owner_setup where singleton;
  -- First claim: remove the temporary open access for good.
  foreach t in array array['assets_liabilities','current_accounts','debts','income_data',
                           'income_transactions','investment_transactions','settings','stock_holdings'] loop
    execute format('drop policy if exists %I on public.%I', 'open until owner signs in', t);
    execute format('revoke all on table public.%I from anon', t);
  end loop;
  return 'owner';
end;
$fn$;

revoke all on function public.claim_ownership(text) from public, anon, authenticated;
grant execute on function public.claim_ownership(text) to authenticated;
