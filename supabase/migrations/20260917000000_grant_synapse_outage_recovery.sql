begin;

-- Manual outage-recovery grant. This intentionally records an admin source
-- rather than inventing a payment record that was not server-verified.
do $$
declare
  v_user_id uuid;
  v_product_id uuid;
begin
  select id into v_user_id
  from auth.users
  where lower(email) = 'nishchaypandeyy@gmail.com';

  if v_user_id is null then
    raise notice 'Outage-recovery account was not found; no entitlement granted.';
    return;
  end if;

  select id into v_product_id
  from public.products
  where code = 'SYNAPSE' and active = true;

  if v_product_id is null then
    raise exception 'RepoMed Synapse is not available';
  end if;

  perform public.grant_product_entitlement(v_user_id, v_product_id, 'admin', null);
end;
$$;

commit;
