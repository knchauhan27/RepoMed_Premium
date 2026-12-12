-- Retag migration rollback: restores the old tags for rows still holding the new ones.
begin;
update public.questions q
set subject = r.subject_old, topic = r.topic_old, subtopic = r.subtopic_old,
    exam = r.exam_old, type = r.type_old, part = r.part_old
from public.question_retag r
where q.id = r.id and q.subject is not distinct from r.subject_new and q.topic is not distinct from r.topic_new and q.subtopic is not distinct from r.subtopic_new and q.exam is not distinct from r.exam_new and q.type is not distinct from r.type_new and q.part is not distinct from r.part_new;
commit;
