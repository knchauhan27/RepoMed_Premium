begin;

-- Manual recovery for the signed-in RepoMed user ID included in Razorpay order
-- order_Tp6JJAdC3u0IQh. The payment is not synthesized in the local ledger;
-- this records only the administrator-approved access recovery.
do $$
declare
  v_user_id uuid := 'd6ff9061-1488-49f5-8e97-a10759441fbf';
  v_gold_id uuid;
  v_email text;
begin
  select lower(email) into v_email from auth.users where id = v_user_id;
  if v_email is distinct from 'alimaihwish921@gmail.com' then
    raise exception 'The recovery user does not match the Razorpay customer email';
  end if;

  select id into v_gold_id
  from public.products
  where code = 'GOLD' and active = true;
  if v_gold_id is null then
    raise exception 'Active RepoMed Gold product was not found';
  end if;

  perform public.grant_product_entitlement(v_user_id, v_gold_id, 'admin', null);
end;
$$;

commit;
