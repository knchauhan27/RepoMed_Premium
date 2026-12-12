-- Retag migration, step 1 of 5: staging table for old -> new question tags.
-- Server-only: no client role can read it. Drop it after the retag is final.
create table if not exists public.question_retag (
  id text primary key references public.questions(id) on delete cascade,
  subject_old text, topic_old text, subtopic_old text, exam_old text, type_old text, part_old smallint,
  subject_new text not null, topic_new text not null, subtopic_new text not null,
  exam_new text, type_new text not null, part_new smallint,
  confidence text
);
alter table public.question_retag enable row level security;
revoke all on public.question_retag from public, anon, authenticated;
truncate public.question_retag;
-- 25080 of 25128 questions change.
