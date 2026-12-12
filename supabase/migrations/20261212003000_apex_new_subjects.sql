-- Orthopedics, Anesthesia, Dermatology, Psychiatry and Radiology become
-- standalone subjects (questions move out of Medicine and Surgery, see
-- supabase/retag/). They are final-year subjects, so they belong to APEX;
-- GOLD is all_access and needs no rows. Apply this BEFORE
-- supabase/retag/sql/04_apply.sql so APEX users never lose access.
begin;
insert into public.product_subjects(product_id, subject_key)
select p.id, s.subject_key
from public.products p
cross join (values ('Orthopedics'), ('Anesthesia'), ('Dermatology'), ('Psychiatry'), ('Radiology')) as s(subject_key)
where p.code = 'APEX'
on conflict do nothing;
commit;
