"""Group previous-year questions into concepts and rank them into study tiers.

Usage:
    python scripts/pyt/pyt_tiers.py <export.xls|.xlsx|.csv> <subject> <out_dir>

Input: an export of public.questions (id, subject, topic, subtopic, exam, type,
year, college, part, marks, question).
Output: <out_dir>/<subject>_PYT.xlsx. It contains question text, so keep it out
of the repository.

Pipeline
1. Concept grouping, per topic (subtopic tags are not always consistent):
   - strip instruction phrases ("Write short notes on", "Describe ... under
     following headings") to get each question's core phrase;
   - strip aspect phrases ("Boundaries and contents of X" -> X);
   - short cores form a vocabulary of concept names;
   - long questions (LAQ, case) are matched to the longest vocabulary name
     they contain;
   - a name that contains a more general name ("median nerve in hand" contains
     "median nerve") is folded into it, and near-identical spellings are merged.
2. Score: sum over a concept's questions of
       marks x exam weight x recency weight / that year's total marks
   so years with more collected papers do not dominate.
3. Tiers by cumulative share of score (Pareto):
   Gold   - top concepts up to GOLD_SHARE, asked in >= GOLD_MIN_YEARS years
   Silver - next concepts up to SILVER_SHARE, asked in >= 2 sittings
   Recent one-timer - asked once, within the last RECENT_YEARS exam years
   Bronze - everything else
4. Backtest: rebuild tiers from earlier years only and measure how many of the
   next year's marks land in Gold + Silver.
"""
import re
import sys
from collections import Counter, defaultdict

import pandas as pd
from rapidfuzz import fuzz

GOLD_SHARE = 0.60
SILVER_SHARE = 0.88
GOLD_MIN_YEARS = 3
RECENT_YEARS = 3          # last N exam years count as "recent"
HALF_LIFE = 5.0           # years for recency weight to halve
EXAM_WEIGHT = {"University": 1.0, "Supplementary": 0.9, "Prelim": 0.7, "Internal": 0.5}
FUZZY_MERGE = 92

INSTRUCTIONS = [
    r"write (?:a )?(?:short )?notes? (?:on|about)", r"write (?:a )?long answer on",
    r"write (?:the )?(?:applied|clinical) (?:anatomy|significance|importance) of",
    r"write (?:about|on)", r"short notes? on", r"describe(?: the| in detail)?",
    r"explain(?: the)?", r"discuss(?: the)?", r"define(?: the)?", r"what (?:is|are)(?: the| a| an)?",
    r"enumerate(?: the)?", r"mention(?: the)?", r"name(?: the| any (?:two|three|four)| two| three)?",
    r"give(?: two| any two)? examples? of", r"list(?: the)?", r"draw (?:and label|a (?:neat )?labell?ed diagram of)(?: a| the)?",
    r"(?:applied|clinical|gross|surface) anatomy of", r"anatomy of", r"histology of", r"note on",
    r"write", r"classify(?: the)?", r"compare and contrast", r"differentiate between",
]
INSTR_RE = re.compile(r"^(?:" + "|".join(INSTRUCTIONS) + r")[\s:.-]+", re.I)
CUT_RE = re.compile(
    r"\s+(?:under (?:the )?following|under (?:the )?headings?|in detail|with (?:a )?(?:neat )?(?:labell?ed )?diagram"
    r"|and (?:its|their) (?:applied|clinical)|with (?:its )?(?:applied|clinical))|[:;?]|\s\(?[a-e1-5][.)]\s|\.\s", re.I)
GENERIC = set("""nerve nerves artery arteries vein veins muscle muscles bone bones joint joints gland glands ligament
cell cells tissue epithelium cartilage development anatomy structure structures function branch branches root
value layer layers part parts type types space fossa triangle canal membrane duct lobe region wall nucleus tract
sinus plexus ganglion foramen fascia septum valve lymph node blood supply heart brain liver lung kidney eye ear
nose skin spleen ovary uterus testis""".split())


def norm(text):
    t = str(text).lower().replace("’", "'")
    t = re.sub(r"'s\b|'", "", t)
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    words = []
    for w in t.split():
        if w in ("the", "a", "an"):
            continue
        if len(w) > 3 and w.endswith("s") and not w.endswith(("ss", "us", "is", "as", "os", "ys")):
            w = w[:-1]
        words.append(w)
    return " ".join(words)


ASPECT_WORDS = set("""boundary boundaries content contents relation relations branch branches blood arterial venous
nerve nerves supply supplies innervation lymphatic drainage applied clinical surgical gross anatomy function functions
component components functional part parts structure structures passing through piercing root value values action
actions lining epithelium features feature course origin insertion attachment attachments formation composition
circulation surface marking markings histology microanatomy micro type types layer layers derivative derivatives any
one two three four importance significance location position situation extent capsule capsules tributaries
distribution relevance and or the its their name names of""".split())
ASPECT_RE = re.compile(r"^([a-z ,/&-]+?)\s+of\s+(?:the\s+)?(.+)$", re.I)
ANOMALY_RE = re.compile(r"^(?:congenital |developmental )?anomal(?:y|ies) of ", re.I)


def strip_aspects(q):
    m = ASPECT_RE.match(q)
    if m and all(w in ASPECT_WORDS for w in re.split(r"[\s,/&-]+", m.group(1).lower()) if w):
        return m.group(2)
    return q


def core(question):
    q = re.sub(r"\s+", " ", str(question)).strip()
    for _ in range(3):
        q2 = INSTR_RE.sub("", q).strip()
        if q2 == q:
            break
        q = q2
    q = CUT_RE.split(q, maxsplit=1)[0]
    q = re.split(r"\s+OR\s+", q, maxsplit=1)[0]
    q = ANOMALY_RE.sub("development of ", q.strip(" .,-"))
    for _ in range(2):
        q = strip_aspects(q).strip(" .,-")
    return q


def usable(key):
    words = key.split()
    if not words:
        return False
    if len(words) == 1:
        return len(key) >= 5 and key not in GENERIC
    return not all(w in GENERIC or len(w) <= 2 for w in words)


def contains(haystack, needle):
    return re.search(r"(?<![a-z0-9])" + re.escape(needle) + r"(?![a-z0-9])", haystack) is not None


def group_concepts(df):
    df = df.copy()
    df["core"] = df.question.map(core)
    df["core_key"] = df.core.map(norm)
    df["full_key"] = df.question.map(norm)
    df["is_short"] = df.core_key.str.split().str.len().between(1, 6) & df.type.isin(["SAQ", "VSQ", "LAQ"])

    concept_of = {}
    for sub, g in df.groupby("topic"):
        vocab = {k for k in g.loc[g.is_short, "core_key"] if usable(k)}

        # Fold specific names into the most specific more-general name they contain.
        parent = {}
        for k in vocab:
            inner = [v for v in vocab if v != k and len(v) < len(k) and contains(k, v)]
            if inner:
                parent[k] = max(inner, key=len)

        def root(k):
            seen = set()
            while k in parent and k not in seen:
                seen.add(k)
                k = parent[k]
            return k

        roots = sorted({root(k) for k in vocab}, key=len)
        # Merge near-identical spellings (Hesselbachs / Hasselbach).
        alias = {}
        for i, a in enumerate(roots):
            if a in alias:
                continue
            for b in roots[i + 1:]:
                if b not in alias and fuzz.ratio(a, b) >= FUZZY_MERGE:
                    alias[b] = a

        def resolve(k):
            r = root(k)
            return alias.get(r, r)

        ordered = sorted(vocab, key=len, reverse=True)
        for idx, r in g.iterrows():
            if r.core_key in vocab:
                concept_of[idx] = (sub, resolve(r.core_key), "exact")
                continue
            hit = next((v for v in ordered if contains(r.core_key, v)), None)
            how = "core match"
            if hit is None:
                hit = next((v for v in ordered if contains(r.full_key, v)), None)
                how = "text match"
            if hit is None and len(r.core_key) >= 8:
                best = max(((fuzz.ratio(r.core_key, v), v) for v in ordered if len(v) >= 8), default=(0, None))
                if best[0] >= FUZZY_MERGE - 4:
                    hit, how = best[1], "spelling match"
            if hit is not None:
                concept_of[idx] = (sub, resolve(hit), how)
            else:
                own = " ".join(r.core_key.split()[:8]) or r.full_key[:60]
                concept_of[idx] = (sub, own, "unmatched")

    df["concept_key"] = [concept_of[i][1] for i in df.index]
    df["match"] = [concept_of[i][2] for i in df.index]
    df["concept_id"] = df.topic + " :: " + df.concept_key

    # Label: the most common original wording among questions whose core is the concept name.
    labels = {}
    for cid, g in df.groupby("concept_id"):
        exact = g.loc[g.core_key == g.concept_key.iloc[0], "core"]
        pool = exact if len(exact) else g.core
        lab = Counter(s.strip() for s in pool).most_common(1)[0][0]
        labels[cid] = lab[:1].upper() + lab[1:] if lab else g.concept_key.iloc[0]
    df["concept"] = df.concept_id.map(labels)
    return df


def score_and_tier(df):
    df = df.copy()
    latest = int(df.year.max())
    year_total = df.groupby("year").marks.sum()
    mean_total = year_total.mean()
    df["w"] = (df.marks * df.exam.map(EXAM_WEIGHT).fillna(0.6)
               * 0.5 ** ((latest - df.year) / HALF_LIFE)
               * mean_total / df.year.map(year_total))
    df["sitting"] = (df.year.astype(int).astype(str) + " " + df.exam.fillna("") + " "
                     + df.college.fillna("") + " P" + df.part.fillna(0).astype(int).astype(str))

    c = df.groupby("concept_id").agg(
        topic=("topic", "first"), subtopic=("subtopic", lambda s: s.mode().iloc[0]), concept=("concept", "first"),
        score=("w", "sum"), marks=("marks", "sum"), questions=("id", "count"),
        sittings=("sitting", "nunique"), years=("year", "nunique"),
        first_year=("year", "min"), last_year=("year", "max"),
        years_list=("year", lambda s: ", ".join(str(int(y)) for y in sorted(set(s), reverse=True))),
        types=("type", lambda s: ", ".join(f"{k}x{v}" for k, v in Counter(s).most_common())),
    ).sort_values("score", ascending=False)
    c["cum_before"] = c.score.cumsum().shift(fill_value=0) / c.score.sum()

    recent_from = sorted(df.year.unique())[-RECENT_YEARS] if df.year.nunique() >= RECENT_YEARS else df.year.min()

    def tier(r):
        if r.cum_before < GOLD_SHARE and r.years >= GOLD_MIN_YEARS:
            return "Gold"
        if r.cum_before < SILVER_SHARE and r.sittings >= 2:
            return "Silver"
        if r.sittings == 1 and r.last_year >= recent_from:
            return "Recent one-timer"
        return "Bronze"

    c["tier"] = c.apply(tier, axis=1)
    return c, int(recent_from)


def coverage(df, tiers):
    t = df.concept_id.map(tiers.tier).fillna("New concept")
    out = []
    for name in ["Gold", "Silver", "Recent one-timer", "Bronze", "New concept"]:
        m = t == name
        out.append({"Tier": name, "Concepts": int((tiers.tier == name).sum()) if name in tiers.tier.values else 0,
                    "Questions": int(m.sum()), "Marks": float(df.marks[m].sum()),
                    "% of marks": round(100 * df.marks[m].sum() / df.marks.sum(), 1) if len(df) else 0})
    return pd.DataFrame(out)


def backtest(df, test_year):
    train, test = df[df.year < test_year], df[df.year == test_year]
    if len(train) == 0 or len(test) == 0:
        return None
    tiers, _ = score_and_tier(train)
    cov = coverage(test, tiers)
    gs = cov.loc[cov.Tier.isin(["Gold", "Silver"]), "% of marks"].sum()
    return {"Test year": test_year, "Train years": f"{int(train.year.min())}-{test_year - 1}",
            "Test questions": len(test), "Test marks": float(test.marks.sum()),
            **{f"{r.Tier} %": r["% of marks"] for _, r in cov.iterrows()},
            "Gold+Silver %": round(gs, 1)}


def main(src, subject, out_dir):
    raw = pd.read_csv(src) if src.endswith(".csv") else pd.read_excel(src)
    df = raw[raw.subject == subject].dropna(subset=["question", "marks", "year"]).copy()
    df["year"] = df.year.astype(int)
    df = group_concepts(df)
    tiers, recent_from = score_and_tier(df)
    df["tier"] = df.concept_id.map(tiers.tier)

    cov = coverage(df, tiers)
    tests = [b for y in sorted(df.year.unique())[-2:] if (b := backtest(df, y))]

    order = {"Gold": 0, "Silver": 1, "Recent one-timer": 2, "Bronze": 3}
    pyt = tiers.reset_index().assign(o=lambda x: x.tier.map(order)).sort_values(["o", "score"], ascending=[True, False])
    pyt = pyt[["tier", "topic", "subtopic", "concept", "sittings", "years", "years_list", "last_year",
               "marks", "questions", "types", "score", "cum_before"]]
    pyt.columns = ["Tier", "Topic", "Subtopic", "Concept", "Times asked", "Distinct years", "Years asked",
                   "Last asked", "Total marks", "Questions", "Question types", "Score", "Cumulative share before"]
    pyt["Score"] = pyt.Score.round(1)
    pyt["Cumulative share before"] = (100 * pyt["Cumulative share before"]).round(1)

    q = df.assign(o=df.tier.map(order)).sort_values(["o", "concept_id", "year"], ascending=[True, True, False])
    q = q[["tier", "topic", "subtopic", "concept", "match", "id", "year", "exam", "college", "type", "marks", "question"]]
    q.columns = ["Tier", "Topic", "Subtopic", "Concept", "How matched", "ID", "Year", "Exam", "College", "Type", "Marks", "Question"]

    by_topic = (df.pivot_table(index="topic", columns="tier", values="marks", aggfunc="sum", fill_value=0)
                  .reindex(columns=[t for t in order if t in df.tier.unique()]))
    by_topic["Total marks"] = by_topic.sum(axis=1)
    by_topic = by_topic.sort_values("Total marks", ascending=False)

    match_stats = df.match.value_counts().rename_axis("How matched").reset_index(name="Questions")
    settings = pd.DataFrame({"Setting": ["Gold share", "Silver share", "Gold min distinct years", "Recent = from year",
                                         "Recency half-life (years)", "Exam weights", "Fuzzy merge threshold"],
                             "Value": [GOLD_SHARE, SILVER_SHARE, GOLD_MIN_YEARS, recent_from, HALF_LIFE,
                                       str(EXAM_WEIGHT), FUZZY_MERGE]})

    path = f"{out_dir}/{subject}_PYT.xlsx"
    with pd.ExcelWriter(path, engine="openpyxl") as w:
        pyt.to_excel(w, sheet_name="PYT list", index=False)
        cov.to_excel(w, sheet_name="Summary", index=False)
        r = len(cov) + 3
        pd.DataFrame(tests).to_excel(w, sheet_name="Summary", index=False, startrow=r)
        r += len(tests) + 3
        match_stats.to_excel(w, sheet_name="Summary", index=False, startrow=r)
        r += len(match_stats) + 3
        settings.to_excel(w, sheet_name="Summary", index=False, startrow=r)
        by_topic.to_excel(w, sheet_name="By topic")
        q.to_excel(w, sheet_name="Questions", index=False)
        q[q["How matched"].isin(["unmatched", "text match", "spelling match"])].to_excel(w, sheet_name="Review", index=False)
        fills = {"Gold": "FFE699", "Silver": "D9D9D9", "Recent one-timer": "C6E0B4", "Bronze": "F4B183"}
        from openpyxl.styles import PatternFill, Font
        for name, ws in w.sheets.items():
            ws.freeze_panes = "A2"
            for cell in ws[1]:
                cell.font = Font(bold=True)
            for col in ws.columns:
                width = max(len(str(c.value)) if c.value is not None else 0 for c in col[:400])
                ws.column_dimensions[col[0].column_letter].width = min(max(10, width + 2), 70)
            if name in ("PYT list", "Questions", "Review"):
                for row in ws.iter_rows(min_row=2):
                    f = fills.get(row[0].value)
                    if f:
                        row[0].fill = PatternFill("solid", fgColor=f)

    print(f"Questions: {len(df)}  Concepts: {len(tiers)}  Recent from: {recent_from}")
    print(match_stats.to_string(index=False))
    print(cov.to_string(index=False))
    print(pd.DataFrame(tests).to_string(index=False))
    print("Wrote", path)


if __name__ == "__main__":
    main(*sys.argv[1:4])
