begin;

-- Administrator-authorized Gold access recovery.  This deliberately does not
-- extend an already active Gold entitlement if one is present.
do $$
declare
  v_user_id uuid;
  v_gold_id uuid;
begin
  select id into v_user_id
  from auth.users
  where lower(email) = 'krishp22012005@gmail.com';

  if v_user_id is null then
    raise exception 'No RepoMed account exists for krishp22012005@gmail.com';
  end if;

  select id into v_gold_id
  from public.products
  where code = 'GOLD' and active = true;

  if v_gold_id is null then
    raise exception 'Active RepoMed Gold product was not found';
  end if;

  if not exists (
    select 1
    from public.user_entitlements
    where user_id = v_user_id
      and product_id = v_gold_id
      and status = 'active'
      and revoked_at is null
      and expires_at > now()
  ) then
    perform public.grant_product_entitlement(v_user_id, v_gold_id, 'admin', null);
  end if;
end;
$$;

commit;
