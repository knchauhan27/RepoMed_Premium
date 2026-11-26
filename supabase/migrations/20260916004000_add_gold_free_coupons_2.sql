begin;

with codes(code) as (
  select unnest(array['2KQII1','0BUVPZ','OE5KBR','F0W8TP','2H2OZJ']::text[])
), upserted as (
  insert into public.referral_codes (
    code, max_uses, max_uses_per_user, discount_percent, active, campaign_metadata
  )
  select code, 1, 1, 100, true, '{"campaign":"gold-free-single-use"}'::jsonb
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
select referral.id, gold.id
from public.referral_codes as referral
join codes on codes.code = referral.code
join public.products as gold on gold.code = 'GOLD' and gold.active = true
on conflict do nothing;

commit;
