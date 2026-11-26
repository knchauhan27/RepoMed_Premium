begin;

-- One discount per account; up to 100 successful uses across every active
-- RepoMed product, including the all-access GOLD plan.
insert into public.referral_codes (
  code, max_uses, max_uses_per_user, discount_percent, active, campaign_metadata
)
values (
  'EARLY20', 100, 1, 20, true, '{"campaign":"early-20-all-products"}'::jsonb
)
on conflict (code) do update
set max_uses = excluded.max_uses,
    max_uses_per_user = excluded.max_uses_per_user,
    discount_percent = excluded.discount_percent,
    active = excluded.active,
    campaign_metadata = excluded.campaign_metadata;

insert into public.referral_code_products (referral_code_id, product_id)
select referral.id, product.id
from public.referral_codes as referral
cross join public.products as product
where referral.code = 'EARLY20'
  and product.active = true
on conflict do nothing;

commit;
