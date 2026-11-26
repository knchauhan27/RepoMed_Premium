begin;

with codes(code) as (
  select unnest(array[
    'Z1BERD','R7O2NN','7DXDE5','3LIM3A','RL18AL','7HFGUT','01SYWW',
    'SZW9VG','PDIH2A','GENEK3','ZYZWN3','020UUK','STG0YC'
  ]::text[])
), upserted as (
  insert into public.referral_codes (
    code, max_uses, max_uses_per_user, discount_percent, active, campaign_metadata
  )
  select code, 1, 1, 50, true, '{"campaign":"all-plan-half-price-single-use"}'::jsonb
  from codes
  on conflict (code) do update
  set max_uses = excluded.max_uses,
      max_uses_per_user = excluded.max_uses_per_user,
      discount_percent = excluded.discount_percent,
      active = excluded.active,
      campaign_metadata = excluded.campaign_metadata
  returning id
)
insert into public.referral_code_products (referral_code_id, product_id)
select referral.id, product.id
from public.referral_codes as referral
join codes on codes.code = referral.code
cross join public.products as product
where product.active = true
on conflict do nothing;

commit;
