begin;

-- One-time, Gold-only complimentary access code.  Keep the code and product
-- mapping in the same transaction so it cannot appear valid but fail at checkout.
do $$
declare
  v_gold_id uuid;
  v_coupon_id uuid;
begin
  select id into v_gold_id
  from public.products
  where code = 'GOLD' and active = true;

  if v_gold_id is null then
    raise exception 'Active RepoMed Gold product was not found';
  end if;

  insert into public.referral_codes (
    code, max_uses, max_uses_per_user, discount_percent, active, campaign_metadata
  ) values (
    '2P1570', 1, 1, 100, true, '{"campaign":"gold-free-single-use"}'::jsonb
  )
  on conflict (code) do update
  set max_uses = excluded.max_uses,
      max_uses_per_user = excluded.max_uses_per_user,
      discount_percent = excluded.discount_percent,
      active = excluded.active,
      campaign_metadata = excluded.campaign_metadata
  returning id into v_coupon_id;

  -- Gold only: remove any stale mappings before adding the authoritative one.
  delete from public.referral_code_products
  where referral_code_id = v_coupon_id and product_id <> v_gold_id;

  insert into public.referral_code_products (referral_code_id, product_id)
  values (v_coupon_id, v_gold_id)
  on conflict do nothing;

  if not exists (
    select 1 from public.referral_code_products
    where referral_code_id = v_coupon_id and product_id = v_gold_id
  ) then
    raise exception 'Gold product mapping could not be created for coupon 2P1570';
  end if;
end;
$$;

commit;
