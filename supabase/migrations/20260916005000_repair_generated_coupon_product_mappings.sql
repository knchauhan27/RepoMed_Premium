begin;

-- Repair product mappings for all generated coupon campaigns. This is a
-- direct, idempotent mapping insert; no coupon or redemption data is changed.
insert into public.referral_code_products (referral_code_id, product_id)
select referral.id, product.id
from public.referral_codes as referral
cross join public.products as product
where product.active = true
  and referral.campaign_metadata ->> 'campaign' in (
    'early-20-all-products',
    'all-plan-half-price-single-use'
  )
on conflict do nothing;

insert into public.referral_code_products (referral_code_id, product_id)
select referral.id, gold.id
from public.referral_codes as referral
join public.products as gold on gold.code = 'GOLD' and gold.active = true
where referral.campaign_metadata ->> 'campaign' in (
  'gold-single-use',
  'gold-free-single-use'
)
on conflict do nothing;

commit;
