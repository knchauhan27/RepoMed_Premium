-- Retag migration, step 4: apply. One transaction; safe to re-run.
-- Only rows whose live values still equal the diff's old values are changed.
begin;
update public.questions q
set subject = r.subject_new, topic = r.topic_new, subtopic = r.subtopic_new,
    exam = r.exam_new, type = r.type_new, part = r.part_new
from public.question_retag r
where q.id = r.id and q.subject is not distinct from r.subject_old and q.topic is not distinct from r.topic_old and q.subtopic is not distinct from r.subtopic_old and q.exam is not distinct from r.exam_old and q.type is not distinct from r.type_old and q.part is not distinct from r.part_old;

-- Give the new subjects (and any subject that lost preview rows) a fixed
-- free-preview sample, as migration 20261212000000 does for every subject.
select public.ensure_free_preview_questions(10);

select subject, count(*) as questions, count(*) filter (where is_free_preview) as preview
from public.questions group by subject order by subject;
commit;
