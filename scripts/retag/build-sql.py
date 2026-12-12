#!/usr/bin/env python3
"""Turns supabase/retag/diff.csv into reviewable SQL for the retag migration.

Usage: python3 scripts/retag/build-sql.py [retag dir]   (default supabase/retag)

Writes to <retag dir>/sql/:
  01_create_staging.sql   staging table public.question_retag (server-only)
  02_load_NN.sql          old -> new values, ~2000 rows per file
  03_preview.sql          read-only checks to run before applying
  04_apply.sql            one transaction: updates only rows whose live values
                          still equal the old values in the diff, then tops up
                          free-preview questions for every subject
  05_rollback.sql         restores the old values for rows still holding the new ones
Each file is small enough for the Supabase SQL editor.
"""
import csv, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
CHUNK = 2000
COLS = ["subject", "topic", "subtopic", "exam", "type", "part"]


def lit(v, numeric=False):
    if v is None or v == "":
        return "null"
    if numeric:
        return str(int(float(v)))
    return "'" + v.replace("'", "''") + "'"


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "supabase", "retag")
    out = os.path.join(base, "sql")
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        os.remove(os.path.join(out, f))
    rows = list(csv.DictReader(open(os.path.join(base, "diff.csv"), encoding="utf8")))
    changed = [r for r in rows if any((r[c + "_old"] or "") != (r[c + "_new"] or "") for c in COLS)]

    open(os.path.join(out, "01_create_staging.sql"), "w").write(f"""-- Retag migration, step 1 of 5: staging table for old -> new question tags.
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
-- {len(changed)} of {len(rows)} questions change.
""")

    header = "insert into public.question_retag (id, subject_old, topic_old, subtopic_old, exam_old, type_old, part_old, subject_new, topic_new, subtopic_new, exam_new, type_new, part_new, confidence) values\n"
    for n, start in enumerate(range(0, len(changed), CHUNK), 1):
        part = changed[start:start + CHUNK]
        values = ",\n".join(
            "(" + ", ".join([lit(r["id"])]
                            + [lit(r[c + "_old"], c == "part") for c in COLS]
                            + [lit(r[c + "_new"], c == "part") for c in COLS]
                            + [lit(r["confidence"])]) + ")"
            for r in part)
        with open(os.path.join(out, f"02_load_{n:02d}.sql"), "w", encoding="utf8") as fh:
            fh.write(f"-- Retag migration, step 2: rows {start + 1}-{start + len(part)} of {len(changed)}.\n")
            fh.write(header + values + "\non conflict (id) do update set\n  " + ",\n  ".join(
                f"{c} = excluded.{c}" for c in
                [c + s for s in ("_old", "_new") for c in COLS] + ["confidence"]) + ";\n")

    match_old = " and ".join(f"q.{c} is not distinct from r.{c}_old" for c in COLS)
    match_new = " and ".join(f"q.{c} is not distinct from r.{c}_new" for c in COLS)
    open(os.path.join(out, "03_preview.sql"), "w").write(f"""-- Retag migration, step 3: read-only checks. Run before 04_apply.sql.
-- Expect: staged = {len(changed)}, missing = 0, drifted = 0.
select count(*) as staged from public.question_retag;
select count(*) as missing from public.question_retag r where not exists (select 1 from public.questions q where q.id = r.id);
-- Rows edited in production since the source JSON was exported. They are skipped by the apply step.
select q.id, q.subject, q.topic, q.subtopic, q.exam, q.type, q.part,
       r.subject_old, r.topic_old, r.subtopic_old, r.exam_old, r.type_old, r.part_old
from public.question_retag r join public.questions q on q.id = r.id
where not ({match_old})
limit 200;
-- Questions in production that the diff does not know about (left untouched).
select subject, count(*) from public.questions q
where not exists (select 1 from public.question_retag r where r.id = q.id)
group by subject order by subject;
-- Per-subject result after applying.
select subject_new, count(*) as questions, count(distinct topic_new) as topics, count(distinct subtopic_new) as subtopics
from public.question_retag group by subject_new order by subject_new;
""")

    open(os.path.join(out, "04_apply.sql"), "w").write(f"""-- Retag migration, step 4: apply. One transaction; safe to re-run.
-- Only rows whose live values still equal the diff's old values are changed.
begin;
update public.questions q
set subject = r.subject_new, topic = r.topic_new, subtopic = r.subtopic_new,
    exam = r.exam_new, type = r.type_new, part = r.part_new
from public.question_retag r
where q.id = r.id and {match_old};

-- Give the new subjects (and any subject that lost preview rows) a fixed
-- free-preview sample, as migration 20261212000000 does for every subject.
select public.ensure_free_preview_questions(10);

select subject, count(*) as questions, count(*) filter (where is_free_preview) as preview
from public.questions group by subject order by subject;
commit;
""")

    open(os.path.join(out, "05_rollback.sql"), "w").write(f"""-- Retag migration rollback: restores the old tags for rows still holding the new ones.
begin;
update public.questions q
set subject = r.subject_old, topic = r.topic_old, subtopic = r.subtopic_old,
    exam = r.exam_old, type = r.type_old, part = r.part_old
from public.question_retag r
where q.id = r.id and {match_new};
commit;
""")
    print(f"{len(changed)} changed rows -> {out}")


if __name__ == "__main__":
    main()
