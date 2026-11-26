begin;

-- This block is deliberately atomic: every generated code is configured as a
-- one-time 100% Gold coupon and verified to have exactly the required Gold
-- product mapping before the migration can commit.
do $$
declare
  v_codes text[] := array[
    'V1ED8L','GE5RFC','VH7FJS','IJ8KRV','S149Q3','3W0D7E','A5J9QU','XL84KU','IGP1NL','HMY7RK',
    '657KT2','ATBI7I','R1NV97','VCYHR1','50X1UX','D72RHT','J3EL5D','PO0GXP','IA87AQ','Z3WL73',
    'ABH2KW','GF4ADP','MD1Y0S','0VG46U','AF11N7','738O2D','E2MV5M','7QU7M7','KOQO16','D1XFQK',
    'HUGJ51','GGJH6A','F0HMJM','AC6SCA','RPR6HA','R4JEWB','KBZ2M9','7NC8UI','3J1XY5','IDVAY6',
    'S6H45A','K9YLSK','F0U3NF','VK2HFD','KTP5TW','M26IXR','UX4Z4G','Z31IP1','K02A97','53NNDY',
    '8C81NZ','SOYJT1','ODH4AH','I0X2OL','CYZH88','2745CK','HVPI5D','JZQL2L','P3FE98','LVPQX4',
    'DC4ZIO','2I3MNI','WQW497'
  ];
  v_gold_id uuid;
  v_missing_count integer;
begin
  select id into v_gold_id
  from public.products
  where code = 'GOLD' and active = true;

  if v_gold_id is null then
    raise exception 'Active RepoMed Gold product was not found';
  end if;

  insert into public.referral_codes (
    code, max_uses, max_uses_per_user, discount_percent, active, campaign_metadata
  )
  select generated.code, 1, 1, 100, true, '{"campaign":"gold-free-single-use-verified"}'::jsonb
  from unnest(v_codes) as generated(code)
  on conflict (code) do update
  set max_uses = excluded.max_uses,
      max_uses_per_user = excluded.max_uses_per_user,
      discount_percent = excluded.discount_percent,
      active = excluded.active,
      campaign_metadata = excluded.campaign_metadata;

  -- A code must be Gold-only, even if a previous partial setup linked it to
  -- another product.
  delete from public.referral_code_products as mapping
  using public.referral_codes as referral
  where mapping.referral_code_id = referral.id
    and referral.code = any(v_codes)
    and mapping.product_id <> v_gold_id;

  insert into public.referral_code_products (referral_code_id, product_id)
  select referral.id, v_gold_id
  from public.referral_codes as referral
  where referral.code = any(v_codes)
  on conflict do nothing;

  select count(*) into v_missing_count
  from unnest(v_codes) as expected(code)
  left join public.referral_codes as referral on referral.code = expected.code
  left join public.referral_code_products as mapping
    on mapping.referral_code_id = referral.id and mapping.product_id = v_gold_id
  where referral.id is null
     or mapping.product_id is null
     or referral.discount_percent <> 100
     or referral.max_uses <> 1
     or referral.max_uses_per_user <> 1
     or referral.active is not true;

  if v_missing_count <> 0 then
    raise exception 'Gold coupon verification failed for % code(s)', v_missing_count;
  end if;
end;
$$;

commit;
