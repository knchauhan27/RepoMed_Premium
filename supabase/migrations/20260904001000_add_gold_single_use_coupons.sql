begin;

-- Single-use 100%-discount Gold coupons. They are intentionally linked only
-- to the all-access GOLD product, not to the academic bundles.
insert into public.referral_codes (
  code, max_uses, max_uses_per_user, discount_percent, active, campaign_metadata
)
values
  ('5DDFLD', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('4QDID6', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('KKNOT8', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('4L6E8U', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('X1HZRS', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('S6A9PC', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('7L6R4A', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('ULLG4U', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('Y5MD1E', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('PGA0MM', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('X2BRMU', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('65NUOQ', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('TOF36T', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('LN8YEJ', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('Y5H3M1', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('IVCR9U', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('TZI3Q6', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('1L8RO3', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('2S7ID6', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('NU2GYT', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('ELG0MZ', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('B7NGA8', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('0G5GUA', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('IR26J5', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('94SAFC', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('3DEE1X', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('AD2XS4', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('O947YT', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('K2JHIQ', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('MMZD49', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('XUQ3OX', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('2CIHSD', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('VYOF61', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('AY5I5B', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('F9A7EH', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('D6QBF0', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('B5LTMP', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('XTFQ6Y', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('CO6W20', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('1IBSS3', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('QK348A', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('SBHP2N', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('P4F2OT', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('8FADH3', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('OQP2GX', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('4IHVYU', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('5MRE9D', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('298SC0', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('51H8I2', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb),
  ('6U6WGJ', 1, 1, 100, true, '{"campaign":"gold-single-use"}'::jsonb)
on conflict (code) do update
set max_uses = excluded.max_uses,
    max_uses_per_user = excluded.max_uses_per_user,
    discount_percent = excluded.discount_percent,
    active = excluded.active,
    campaign_metadata = excluded.campaign_metadata;

insert into public.referral_code_products (referral_code_id, product_id)
select referral.id, gold.id
from public.referral_codes as referral
cross join public.products as gold
where referral.code in (
  '5DDFLD','4QDID6','KKNOT8','4L6E8U','X1HZRS','S6A9PC','7L6R4A','ULLG4U','Y5MD1E','PGA0MM',
  'X2BRMU','65NUOQ','TOF36T','LN8YEJ','Y5H3M1','IVCR9U','TZI3Q6','1L8RO3','2S7ID6','NU2GYT',
  'ELG0MZ','B7NGA8','0G5GUA','IR26J5','94SAFC','3DEE1X','AD2XS4','O947YT','K2JHIQ','MMZD49',
  'XUQ3OX','2CIHSD','VYOF61','AY5I5B','F9A7EH','D6QBF0','B5LTMP','XTFQ6Y','CO6W20','1IBSS3',
  'QK348A','SBHP2N','P4F2OT','8FADH3','OQP2GX','4IHVYU','5MRE9D','298SC0','51H8I2','6U6WGJ'
)
and gold.code = 'GOLD'
on conflict do nothing;

commit;
