-- Fixed free-preview sample.
--
-- Free users previously received the first 10 rows of *whatever matched their
-- filters*, so changing filters revealed a new set of 10 each time and the
-- whole bank could be read piece by piece. Free users are now limited to a
-- fixed set of questions per subject (is_free_preview = true); filters only
-- narrow that set. get-questions enforces this server-side.

begin;

alter table public.questions
  add column if not exists is_free_preview boolean not null default false;

create index if not exists questions_subject_free_preview_idx
  on public.questions (subject)
  where is_free_preview;

-- Tops up every subject to p_per_subject preview questions. Picks are spread
-- across topics first (one per topic before a second from any topic) and are
-- stable: the order comes from a hash of the question id, not random().
-- Existing picks are kept, so curated choices are never overwritten.
-- Run again after importing a new subject:  select public.ensure_free_preview_questions();
create or replace function public.ensure_free_preview_questions(p_per_subject integer default 10)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_added integer;
begin
  if p_per_subject is null or p_per_subject < 1 or p_per_subject > 50 then
    raise exception 'p_per_subject must be between 1 and 50';
  end if;

  with existing as (
    select subject, count(*) filter (where is_free_preview) as picked
    from public.questions
    group by subject
  ),
  candidates as (
    select
      q.id,
      q.subject,
      row_number() over (
        partition by q.subject, q.topic
        order by md5('repomed-free-preview:' || q.id)
      ) as topic_rank
    from public.questions q
    where not q.is_free_preview
  ),
  ordered as (
    select
      c.id,
      c.subject,
      row_number() over (
        partition by c.subject
        order by c.topic_rank, md5('repomed-free-preview-order:' || c.id)
      ) as n
    from candidates c
  ),
  picked as (
    select o.id
    from ordered o
    join existing e on e.subject = o.subject
    where o.n <= greatest(p_per_subject - e.picked, 0)
  )
  update public.questions q
  set is_free_preview = true
  from picked p
  where q.id = p.id;

  get diagnostics v_added = row_count;
  return v_added;
end;
$$;

revoke all on function public.ensure_free_preview_questions(integer) from public, anon, authenticated;

select public.ensure_free_preview_questions(10);

commit;
