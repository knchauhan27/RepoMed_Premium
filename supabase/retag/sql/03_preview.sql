-- Retag migration, step 3: read-only checks. Run before 04_apply.sql.
-- Expect: staged = 25080, missing = 0, drifted = 0.
select count(*) as staged from public.question_retag;
select count(*) as missing from public.question_retag r where not exists (select 1 from public.questions q where q.id = r.id);
-- Rows edited in production since the source JSON was exported. They are skipped by the apply step.
select q.id, q.subject, q.topic, q.subtopic, q.exam, q.type, q.part,
       r.subject_old, r.topic_old, r.subtopic_old, r.exam_old, r.type_old, r.part_old
from public.question_retag r join public.questions q on q.id = r.id
where not (q.subject is not distinct from r.subject_old and q.topic is not distinct from r.topic_old and q.subtopic is not distinct from r.subtopic_old and q.exam is not distinct from r.exam_old and q.type is not distinct from r.type_old and q.part is not distinct from r.part_old)
limit 200;
-- Questions in production that the diff does not know about (left untouched).
select subject, count(*) from public.questions q
where not exists (select 1 from public.question_retag r where r.id = q.id)
group by subject order by subject;
-- Per-subject result after applying.
select subject_new, count(*) as questions, count(distinct topic_new) as topics, count(distinct subtopic_new) as subtopics
from public.question_retag group by subject_new order by subject_new;
