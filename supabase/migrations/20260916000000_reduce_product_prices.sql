begin;

-- Product prices are authoritative in the database. New Razorpay orders and
-- referral quotes read these values server-side.
update public.products
set price_paise = case code
  when 'EMBRYO' then 20000
  when 'SYNAPSE' then 20000
  when 'NEXUS' then 20000
  when 'APEX' then 20000
  when 'GOLD' then 50000
  else price_paise
end,
updated_at = now()
where code in ('EMBRYO', 'SYNAPSE', 'NEXUS', 'APEX', 'GOLD');

commit;
