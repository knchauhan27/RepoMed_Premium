#!/usr/bin/env python3
"""Re-tags RepoMed questions against the chapter-wise taxonomies in taxonomy/.

Usage:
  python3 scripts/retag/retag.py <dir with the source question JSON files> [out dir]

Reads every *.json question file, assigns each question a canonical
topic/subtopic (and, for Medicine/Surgery, possibly a new standalone subject),
normalises exam/type/part values, and writes to the out dir (default
supabase/retag/):
  diff.csv              one row per question with old -> new values (no question text)
  diff-with-questions.csv  same plus a question excerpt, for local review only (gitignored)
  summary.json          per-subject counts and topic flows
  TAXONOMY.md           the taxonomy with question counts per topic/subtopic
  questions.json        every question with its new tags (full records)
Nothing is written to Supabase; build-sql.py turns diff.csv into SQL.

Taxonomy file format (one per subject, taxonomy/<Subject>.txt):
  # Topic name <= Old topic | Other old topic     (old topics that map here)
  Subtopic name: regex | regex^3 | ...             (separated by ' | '; ^N weights a regex; matched as \\b<regex>, case-insensitive)
  * Fallback subtopic: regex | ...                 (used when nothing in the topic matches)
Lines starting with ';' are comments.
"""
import csv, glob, json, os, re, sys, collections

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))

# Subjects that receive questions moved out of Medicine/Surgery.
NEW_SUBJECTS = ["Orthopedics", "Anesthesia", "Dermatology", "Psychiatry", "Radiology"]
DONORS = {"Medicine", "Surgery"}
# A donor question moves only with this much keyword evidence, and only if it
# beats the best match in its own subject.
MOVE_MIN_SCORE = 3.0
OLD_TOPIC_NAMES = {
    "Orthopedics": {"orthopedics", "orthopaedics", "orthopedic surgery"},
    "Anesthesia": {"anesthesia", "anaesthesia", "anaesthesiology", "anesthesiology"},
    "Dermatology": {"dermatology"},
    "Psychiatry": {"psychiatry"},
    "Radiology": {"radiology", "radiodiagnosis", "radiotherapy"},
}

EXAM_MAP = {
    "uni": "University", "university": "University", "final": "University",
    "pre": "Prelim", "prelim": "Prelim", "prelims": "Prelim", "preliminary": "Prelim",
    "internal": "Internal", "internals": "Internal",
    "supple": "Supplementary", "supplementary": "Supplementary",
    "remedial": "Remedial", "practice": "Practice",
}
TYPE_MAP = {"case": "Case", "laq": "LAQ", "saq": "SAQ", "vsq": "VSQ", "mcq": "MCQ"}

W_QUESTION = 1.0     # keyword found in the question text
W_OLD_SUB = 2.5      # keyword found in the old subtopic label
W_TOPIC_PRIOR = 0.6  # candidate topic is where the old topic maps
W_FALLBACK = 0.3     # multiplier for keywords of a topic's catch-all subtopic
W_GENERIC_SUB = 0.6  # keyword found in an old subtopic that is only a generic word
# Old subtopic labels that say little about the chapter on their own.
GENERIC_SUBS = {
    "anatomy", "physiology", "surgery", "pharmacology", "tumors", "tumours", "oncology",
    "infections", "infection", "examination", "symptoms", "complications", "management",
    "general", "miscellaneous", "misc", "drugs", "diagnosis", "investigations", "treatment",
    "clinical features & management", "indications", "radiology", "pathology", "trauma",
    "congenital lesions", "embryology", "histology", "technology", "definitions", "definition",
    "clinical", "others", "other", "basics", "introduction", "classification", "applied",
}


def specificity(match):
    """Longer matched phrases are better evidence: 'facial nerve' beats 'facial'."""
    return min(1.5, 0.4 + len(match.group(0)) / 20)


class Taxonomy:
    def __init__(self, subject, path):
        self.subject = subject
        self.topics = []          # [(topic, [(subtopic, [regex]), ...], fallback)]
        self.alias = {}           # old topic (lower) -> topic
        topic = None
        for raw in open(path, encoding="utf8"):
            line = raw.strip()
            if not line or line.startswith(";"):
                continue
            if line.startswith("#"):
                name, _, olds = line[1:].partition("<=")
                topic = [name.strip(), [], None]
                self.topics.append(topic)
                for old in [topic[0]] + olds.split("|"):
                    if old.strip():
                        self.alias[old.strip().lower()] = topic[0]
                continue
            fallback = line.startswith("*")
            name, _, pats = line.lstrip("* ").partition(":")
            regs = []
            for p in pats.split(" | "):
                p = p.strip()
                if not p:
                    continue
                weight = 1.0
                m = re.search(r"\^(\d+(?:\.\d+)?)$", p)
                if m:  # "pattern^3" counts three times as much
                    weight, p = float(m.group(1)), p[:m.start()]
                regs.append((re.compile(r"(?<![a-z])" + p, re.I), weight))
            # the subtopic name itself is always a keyword
            regs.append((re.compile(r"(?<![a-z])" + re.escape(name.strip()), re.I), 1.0))
            topic[1].append((name.strip(), regs))
            if fallback:
                topic[2] = name.strip()
        for t in self.topics:
            if t[2] is None:
                raise SystemExit(f"{path}: topic {t[0]} has no * fallback subtopic")

    def score(self, question, old_sub, old_topic):
        prior = self.alias.get((old_topic or "").strip().lower())
        w_sub = W_GENERIC_SUB if (old_sub or "").strip().lower() in GENERIC_SUBS else W_OLD_SUB
        best = []
        for topic, subs, fb in self.topics:
            for sub, regs in subs:
                s = 0.0
                for r, weight in regs:
                    m = r.search(question)
                    if m:
                        s += W_QUESTION * specificity(m) * weight
                    m = old_sub and sub != fb and r.search(old_sub)
                    if m:
                        s += w_sub * specificity(m) * weight
                if sub == fb:
                    s *= W_FALLBACK  # catch-all subtopics only win on weak evidence
                if s:
                    best.append((s + (W_TOPIC_PRIOR if topic == prior else 0), topic, sub))
        best.sort(key=lambda x: -x[0])
        return best, prior

    def fallback_for(self, topic):
        for t, _, fb in self.topics:
            if t == topic:
                return fb
        return None


def load_taxonomies():
    tax = {}
    for path in sorted(glob.glob(os.path.join(HERE, "taxonomy", "*.txt"))):
        subject = os.path.splitext(os.path.basename(path))[0]
        tax[subject] = Taxonomy(subject, path)
    return tax


def classify(q, tax):
    subject = q["subject"]
    t = tax[subject]
    text = q["question"] or ""
    old_sub, old_topic = q.get("subtopic") or "", q.get("topic") or ""
    ranked, prior = t.score(text, old_sub, old_topic)
    new_subject = subject
    if ranked:
        score, topic, sub = ranked[0]
        how = "keywords"
    else:
        score = 0.0
        topic = prior
        how = "old-topic"
        if topic is None:   # unknown old topic and no keyword: first topic's fallback
            topic = t.topics[0][0]
            how = "default"
        sub = t.fallback_for(topic)

    if subject in DONORS:
        own = score
        for ns in NEW_SUBJECTS:
            r2, _ = tax[ns].score(text, old_sub, "")
            # An old topic named after the new subject (e.g. Surgery > Orthopedics)
            # always moves: those topics are exactly what is being split out.
            named = old_topic.strip().lower() in OLD_TOPIC_NAMES[ns]
            if not r2 and not named:
                continue
            if r2:
                s2, tp2, sb2 = r2[0]
            else:
                tp2 = tax[ns].topics[-1][0]
                s2, sb2 = 0.0, tax[ns].fallback_for(tp2)
            if named or (s2 >= MOVE_MIN_SCORE and s2 > own):
                new_subject, topic, sub, score, how = ns, tp2, sb2, s2, "moved"
                own = float("inf") if named else s2
    runner = ranked[1][0] if len(ranked) > 1 else 0.0
    return new_subject, topic, sub, score, how, runner


def norm_exam(v):
    if v is None:
        return None
    return EXAM_MAP.get(v.strip().lower(), v.strip())


def norm_type(v):
    return TYPE_MAP.get(v.strip().lower(), v.strip())


def main():
    src = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(ROOT, "supabase", "retag")
    os.makedirs(out, exist_ok=True)
    tax = load_taxonomies()
    questions = []
    for f in sorted(glob.glob(os.path.join(src, "*.json"))):
        questions += json.load(open(f, encoding="utf8"))

    rows, new_records = [], []
    flows = collections.defaultdict(collections.Counter)
    for q in questions:
        ns, topic, sub, score, how, runner = classify(q, tax)
        part_old = q.get("part")
        part_new = part_old if part_old is not None else q.get("paper")
        exam_new, type_new = norm_exam(q.get("exam")), norm_type(q["type"])
        confidence = "low" if how != "keywords" and how != "moved" else ("medium" if score - runner < 1 else "high")
        rows.append({
            "id": q["id"],
            "subject_old": q["subject"], "subject_new": ns,
            "topic_old": q["topic"], "topic_new": topic,
            "subtopic_old": q["subtopic"], "subtopic_new": sub,
            "exam_old": q.get("exam"), "exam_new": exam_new,
            "type_old": q["type"], "type_new": type_new,
            "part_old": part_old, "part_new": part_new,
            "method": how, "confidence": confidence, "score": round(score, 1),
            "question": re.sub(r"\s+", " ", q["question"] or "")[:200],
        })
        rec = {k: v for k, v in q.items() if k != "paper"}
        rec.update(subject=ns, topic=topic, subtopic=sub, exam=exam_new, type=type_new, part=part_new)
        new_records.append(rec)
        flows[q["subject"]][(q["topic"], ns, topic)] += 1

    # diff.csv is committed to a public repository, so it carries ids and tags
    # only. The local review copy with question excerpts is gitignored.
    public_fields = [k for k in rows[0] if k != "question"]
    with open(os.path.join(out, "diff.csv"), "w", newline="", encoding="utf8") as fh:
        w = csv.DictWriter(fh, fieldnames=public_fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)
    with open(os.path.join(out, "diff-with-questions.csv"), "w", newline="", encoding="utf8") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    json.dump(new_records, open(os.path.join(out, "questions.json"), "w", encoding="utf8"), ensure_ascii=False)

    summary = {}
    for subj in sorted({r["subject_new"] for r in rows} | {r["subject_old"] for r in rows}):
        old = [r for r in rows if r["subject_old"] == subj]
        new = [r for r in rows if r["subject_new"] == subj]
        summary[subj] = {
            "questions_before": len(old), "questions_after": len(new),
            "topics_before": len({r["topic_old"] for r in old}),
            "topics_after": len({r["topic_new"] for r in new}),
            "subtopics_before": len({r["subtopic_old"] for r in old}),
            "subtopics_after": len({r["subtopic_new"] for r in new}),
            "topic_changed": sum(r["topic_old"] != r["topic_new"] for r in old),
            "subtopic_changed": sum(r["subtopic_old"] != r["subtopic_new"] for r in old),
            "moved_out": collections.Counter(r["subject_new"] for r in old if r["subject_new"] != subj),
            "low_confidence": sum(r["confidence"] == "low" for r in new),
            "topic_counts": collections.Counter(r["topic_new"] for r in new).most_common(),
        }
    json.dump(summary, open(os.path.join(out, "summary.json"), "w", encoding="utf8"), indent=1, ensure_ascii=False)
    counts = collections.Counter((r["subject_new"], r["topic_new"], r["subtopic_new"]) for r in rows)
    order = list(tax)
    order.sort(key=lambda s: (s in NEW_SUBJECTS, s))
    with open(os.path.join(out, "TAXONOMY.md"), "w", encoding="utf8") as fh:
        fh.write("# RepoMed chapter-wise taxonomy\n\nGenerated by `scripts/retag/retag.py` from "
                 "`scripts/retag/taxonomy/*.txt`. Numbers are question counts after the retag.\n"
                 "Subtopics ending in \"- Other\" / \"- General\" hold questions that matched no specific chapter.\n")
        for subj in order:
            t = tax[subj]
            total = sum(v for (s, _, _), v in counts.items() if s == subj)
            fh.write(f"\n## {subj} ({total} questions)\n")
            for topic, subs, _ in t.topics:
                tt = sum(v for (s, tp, _), v in counts.items() if s == subj and tp == topic)
                fh.write(f"\n**{topic}** ({tt})\n\n")
                for sub, _ in subs:
                    fh.write(f"- {sub} ({counts.get((subj, topic, sub), 0)})\n")
    for subj, s in summary.items():
        print(f"{subj:15} {s['questions_before']:5}->{s['questions_after']:5} q | topics {s['topics_before']:3}->{s['topics_after']:3} "
              f"| subtopics {s['subtopics_before']:4}->{s['subtopics_after']:4} | low {s['low_confidence']:4} | moved {dict(s['moved_out'])}")


if __name__ == "__main__":
    main()
