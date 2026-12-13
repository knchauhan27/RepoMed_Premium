-- Curated PYT lists: one stored source of truth per subject, with a version
-- history. Each version holds the reviewed content, the analysis metrics and
-- the finished PDF without any user details. Downloads only add the
-- "Downloaded by" stamp, watermark and footer; nothing is rebuilt from the
-- question bank at download time.
--
-- A new version is added only by scripts/pyt/publish-pyt-list.mjs (service
-- role) after the subject has been analysed again. Versions are never edited.
begin;

create table if not exists public.pyt_lists (
  id uuid primary key default gen_random_uuid(),
  subject text not null check (char_length(subject) between 1 and 60),
  version integer not null check (version >= 1),
  is_current boolean not null default false,
  analysed_at timestamptz not null,
  -- What the analysis was based on, e.g. "IMP lists v2 + question bank".
  source text not null default '' check (char_length(source) <= 300),
  -- Reviewer notes on what changed from the previous version.
  notes text not null default '' check (char_length(notes) <= 4000),
  -- {basis, rule, sections: [{name, questions, tip, cases?, topics: [{name, tier, details, asked?, stars?}]}], dropped}
  content jsonb not null,
  -- {questions, marks, topics, subtopics, years, tiers: {Gold, Silver, Bronze}, sections, treemap, ...}
  metrics jsonb not null,
  -- Finished PDF without user details (about 40-60 KB).
  pdf bytea not null check (octet_length(pdf) between 1000 and 5000000),
  pdf_sha256 text not null check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  page_count integer not null check (page_count between 1 and 200),
  created_at timestamptz not null default now(),
  unique (subject, version)
);

create unique index if not exists pyt_lists_one_current_per_subject
  on public.pyt_lists (subject) where is_current;

-- Versions are history: only the is_current flag may change after insert.
create or replace function public.pyt_lists_freeze_versions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'PYT list versions cannot be deleted';
  end if;
  if (new.subject, new.version, new.analysed_at, new.source, new.notes, new.content, new.metrics, new.pdf, new.pdf_sha256, new.page_count, new.created_at)
     is distinct from
     (old.subject, old.version, old.analysed_at, old.source, old.notes, old.content, old.metrics, old.pdf, old.pdf_sha256, old.page_count, old.created_at) then
    raise exception 'PYT list versions cannot be edited; publish a new version instead';
  end if;
  return new;
end;
$$;

drop trigger if exists pyt_lists_freeze on public.pyt_lists;
create trigger pyt_lists_freeze
before update or delete on public.pyt_lists
for each row execute function public.pyt_lists_freeze_versions();

alter table public.pyt_lists enable row level security;
-- No policies: the table (including the PDF) is reachable only through the
-- service role, i.e. the export-pyt Edge Function and the publish script.
revoke all on public.pyt_lists from public, anon, authenticated;

-- Adds the next version for a subject and makes it current, atomically.
create or replace function public.publish_pyt_list(
  p_subject text,
  p_expected_version integer,
  p_analysed_at timestamptz,
  p_source text,
  p_notes text,
  p_content jsonb,
  p_metrics jsonb,
  p_pdf_base64 text,
  p_pdf_sha256 text,
  p_page_count integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version integer;
  v_pdf bytea := decode(p_pdf_base64, 'base64');
  v_id uuid;
begin
  if encode(pg_catalog.sha256(v_pdf), 'hex') <> p_pdf_sha256 then
    raise exception 'PDF checksum does not match';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('pyt_lists:' || p_subject, 0));

  select coalesce(max(version), 0) + 1 into v_version
  from public.pyt_lists where subject = p_subject;

  -- The PDF prints its version number, so it must match the row it goes into.
  if v_version <> p_expected_version then
    raise exception 'Next % version is %, but the PDF was built as version %', p_subject, v_version, p_expected_version;
  end if;

  update public.pyt_lists set is_current = false
  where subject = p_subject and is_current;

  insert into public.pyt_lists (subject, version, is_current, analysed_at, source, notes, content, metrics, pdf, pdf_sha256, page_count)
  values (p_subject, v_version, true, p_analysed_at, coalesce(p_source, ''), coalesce(p_notes, ''), p_content, p_metrics, v_pdf, p_pdf_sha256, p_page_count)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'subject', p_subject, 'version', v_version);
end;
$$;

-- Points a subject back at an earlier version (for example if a new version
-- has a mistake). History is kept either way.
create or replace function public.set_current_pyt_list(p_subject text, p_version integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('pyt_lists:' || p_subject, 0));
  if not exists (select 1 from public.pyt_lists where subject = p_subject and version = p_version) then
    return false;
  end if;
  update public.pyt_lists set is_current = false where subject = p_subject and is_current;
  update public.pyt_lists set is_current = true where subject = p_subject and version = p_version;
  return true;
end;
$$;

-- Version label and headline numbers for the website (no list content, no PDF).
create or replace function public.pyt_list_summary(p_subject text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'subject', subject,
    'version', version,
    'analysed_at', analysed_at,
    'page_count', page_count,
    'questions', metrics -> 'questions',
    'marks', metrics -> 'marks',
    'years', metrics -> 'years',
    'tiers', metrics -> 'tiers'
  )
  from public.pyt_lists
  where subject = p_subject and is_current;
$$;

-- Download log and a separate daily limit, so PYT downloads do not use the
-- 3-per-day question export quota.
create table if not exists public.pyt_downloads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  subject text not null,
  version integer not null,
  usage_date date not null,
  created_at timestamptz not null default now()
);

create index if not exists pyt_downloads_user_day on public.pyt_downloads (user_id, usage_date);
alter table public.pyt_downloads enable row level security;
revoke all on public.pyt_downloads from public, anon, authenticated;

create or replace function public.reserve_pyt_download(p_user_id uuid, p_subject text, p_version integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_usage_date date := (now() at time zone 'Asia/Kolkata')::date;
  v_limit constant integer := 5;
  v_count integer;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('pyt:' || p_user_id::text || ':' || v_usage_date::text, 0));
  select count(*) into v_count from public.pyt_downloads where user_id = p_user_id and usage_date = v_usage_date;
  if v_count >= v_limit then
    return jsonb_build_object('allowed', false, 'limit', v_limit, 'remaining', 0);
  end if;
  insert into public.pyt_downloads (user_id, subject, version, usage_date)
  values (p_user_id, p_subject, p_version, v_usage_date)
  returning id into v_id;
  return jsonb_build_object('allowed', true, 'download_id', v_id, 'limit', v_limit, 'remaining', v_limit - v_count - 1);
end;
$$;

-- Gives the slot back when stamping fails.
create or replace function public.release_pyt_download(p_download_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.pyt_downloads where id = p_download_id and user_id = p_user_id returning 1
  )
  select exists (select 1 from gone);
$$;

revoke all on function public.publish_pyt_list(text, integer, timestamptz, text, text, jsonb, jsonb, text, text, integer) from public, anon, authenticated;
revoke all on function public.set_current_pyt_list(text, integer) from public, anon, authenticated;
revoke all on function public.reserve_pyt_download(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.release_pyt_download(uuid, uuid) from public, anon, authenticated;
revoke all on function public.pyt_list_summary(text) from public, anon;
grant execute on function public.publish_pyt_list(text, integer, timestamptz, text, text, jsonb, jsonb, text, text, integer) to service_role;
grant execute on function public.set_current_pyt_list(text, integer) to service_role;
grant execute on function public.reserve_pyt_download(uuid, text, integer) to service_role;
grant execute on function public.release_pyt_download(uuid, uuid) to service_role;
grant execute on function public.pyt_list_summary(text) to authenticated, service_role;

commit;
