begin;

-- Individually distributed, single-use 50%-discount codes for any active
-- RepoMed product, including the all-access GOLD bundle.
with codes(code) as (
  select unnest(array[
    'BCW1OR','HED6JW','TGI3K7','ZKLK68','KSA5E7','SWY8S2','QIP7GM','PQA6S1','FKH6RP','PSX3MZ',
    'IA3SOF','R3CZPJ','248I29','7UG3Q3','G5RFUK','2C1N25','E1KPP6','O51GVU','HAOO83','UIMPI9',
    'L8OLKZ','XDWWZ5','17S7B7','4W9W3K','E81PZ4','ULUU76','KOPLM3','DDTA9S','2V43SW','L2AW31',
    '6QB4E5','G9BR6K','N1I3B6','0ANU21','UKKD7I','7NY90V','1WYL2S','W63VNT','36KXHJ','7KLQYC',
    'E2EFS6','KMFFF6','0CUWCE','N4W9MI','BC9IFF','T7I3MV','I81704','ZX5BV0','K80FCY','ALFS5X',
    'KDMEK1','TM4M44','00GCBZ','AAQQL6','PHIOB0','MBE4AF','Y0DOXO','L8VBP6','H0VOBE','UD41GA',
    'B1BZUX','BGEJG3','SKJ1WD','ASE143','Y23YEM','NW30AT','AKIR7D','0PPWRU','GSG248','56LU5H',
    'UA60RE','ARPRX0','UYM9HA','GUR3S1','HJD810','ID4DZ5','B885RT','E0EYY8','J7EOW8','5CHSOO',
    'UD0793','25M152','0VGMQY','QYS3WC','T6SQIO','Y9CFHV','ASFQ8W','NVBH1A','UFK010','G5B2T6',
    '6RW6T7','NI65C8','ZK6KZB','KWSVY6','B34HXM','WAPJ0I','1JPIYI','R1963J','28G1J2','5IOSXM',
    'YYQ9TR','84DGFB','AYCP4K','2F01J5','5EFOGE','M4FYWF','32ZPYF','L8N8NH','BXGXY5','5NIZZK',
    'U4DEYV','I6I1T6','4EG3IW','XY50H3','PUY312','XDNS9W','KBLO1I','VFJVG8','56ZB70','6RQVH2',
    'R0LM8Z','4WHNGC','SNJ1G4','99TZE2','HPSCR1','ZFQK2E','9MX3XW','X77XMS','Q3X6VE','5V9AER',
    'KGV61D','OBN3VX','ODR5VG','G4Q0HR','2VFACT','WX7L85','WHL9EL','CAT6CP','L947SX','KK81KV',
    '98BGSJ','34YARZ','4DHQJ7','N9BSJL','QSYH89','5GER81','RQ92AO','JW2BB1','1KSERY','T9DRU1',
    'VCBIM9','W7GNOF','LDVR4Y','3OEKA0','Z6PUT9','1PVN5P','4HUT5E','KI02AQ','0V5CGL','GY5I48',
    '3C5HIX','KSXS34','9RC0RG','GA2GXL','0A9CVY','2IKULP','V1FRB3','NQJ295','KBZDF3','PCVV0U',
    'G7XT40','E89VZ8','P7QSP5','HL63EL','G84ER6','7WQ6HP','8GD8L8','8ALODR','8K41FC','5FMNIF',
    '1Q7W1E','KZJ8AX','8UMB5C','ZYA803','Z7CHZJ','Z5H9AP','YDMJR4','PBB1K6','0DDWYX'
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
