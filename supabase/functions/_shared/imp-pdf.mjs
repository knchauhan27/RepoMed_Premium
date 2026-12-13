// Renders the curated "<Subject> PYT List" PDF: broad topics in Gold / Silver /
// Bronze with a "what gets asked" line under each.
//
// Two steps, so the list is built once per version and only stamped per download:
//   buildImpBasePdf(PDFLib, data) -> Uint8Array   the finished list, no user details
//   stampImpPdf(PDFLib, baseBytes, { subject, user: { name, email }, downloadedAt })
//       -> Uint8Array   adds "Downloaded by", the email watermark, footer and page numbers
//
//   data: {
//     subject, version, analysedAt: Date,
//     basis: "count" | "stars", rule: string, analysed: number|null,
//     db: { marks, questions, topics, subtopics, years: [a, b], treemap: [{ name, children: [{ name, marks }] }] },
//     sections: [{ name, questions, tip, cases?: string[],
//                  topics: [{ name, tier, details, asked?, stars?, types? }] }],
//   types: question formats the topic was asked in (LAQ, SAQ, VSQ, MCQ, Case), drawn as pills
//   }
//
// Layout (A4 portrait):
//   page 1  title, downloaded-by, metrics, tier cards, contents
//   page 2  treemap of where the marks come from (from the question bank)
//   page 3+ one page per section: Gold, Silver, Bronze bands with two columns
//           of topic cards, then the section's exam tip. Text shrinks just enough
//           to keep a section on one page; very long sections continue overleaf.

import { squarify } from "./pyt-pdf.mjs";

const W = 595.28, H = 841.89, M = 36, CW = W - 2 * M, FOOT = 46;
const TIERS = {
  Gold: { label: "GOLD", desc: "Can't miss. Highest weightage, asked again and again.", text: [0.72, 0.47, 0.12], line: [0.96, 0.84, 0.48], col: [0.99, 0.94, 0.78], dot: [0.88, 0.65, 0.15] },
  Silver: { label: "SILVER", desc: "Must do. Moderate weightage, asked regularly.", text: [0.28, 0.33, 0.41], line: [0.80, 0.84, 0.88], col: [0.91, 0.92, 0.94], dot: [0.58, 0.64, 0.72] },
  Bronze: { label: "BRONZE", desc: "Complete these to cover every repeated question.", text: [0.60, 0.29, 0.11], line: [0.94, 0.71, 0.55], col: [0.98, 0.87, 0.80], dot: [0.85, 0.48, 0.24] },
};
const CASE = { label: "CLINICAL CASES", text: [0.36, 0.30, 0.96], line: [0.78, 0.75, 0.99], col: [0.95, 0.94, 1], dot: [0.36, 0.30, 0.96] };
const ORDER = ["Gold", "Silver", "Bronze"];
// Question-format pills on each topic card: [fill, text]
const TYPE_PILL = {
  LAQ: [[0.88, 0.91, 0.99], [0.20, 0.32, 0.80]], SAQ: [[0.86, 0.96, 0.88], [0.13, 0.50, 0.25]],
  VSQ: [[0.86, 0.95, 0.96], [0.05, 0.45, 0.50]], MCQ: [[0.92, 0.93, 0.95], [0.35, 0.40, 0.48]],
  Case: [[0.99, 0.89, 0.93], [0.75, 0.15, 0.38]],
};
const PALETTE = ["#4c5bd4", "#8b5cf6", "#0ea5e9", "#14b8a6", "#22a35a", "#e0a526", "#ef6c3c", "#e24d7a", "#6b7a99", "#a16207", "#3f8f8a", "#b45309", "#7c3aed", "#475569"];
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dateLabel = (d) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
// Download date and time in Indian time, whatever the server's own time zone: "13 Dec 2026, 4:35 PM IST".
function downloadLabel(d) {
  const part = Object.fromEntries(new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${part.day} ${MONTHS[Number(part.month) - 1]} ${part.year}, ${part.hour}:${part.minute} ${String(part.dayPeriod).toUpperCase()} IST`;
}
const WARNING = "This PYT list is the property of RepoMed. Unauthorised distribution could lead to suspension of your account.";
const USE_NOTE = "Use this PYT list together with the RepoMed dataset. Students should also read the PYQs themselves, to get a holistic idea of how the questions were actually asked.";
// Where the stamp writes on the cover; the base build leaves these lines empty.
const STAMP_NAME_Y = H - 196, STAMP_EMAIL_Y = H - 213, STAMP_DATE_Y = H - 243;
const MAP = { "–": "-", "—": "-", "→": "->", "★": "*", "≤": "<=", "≥": ">=", "α": "alpha", "β": "beta", "γ": "gamma", "₂": "2" };
// Standard PDF fonts only cover WinAnsi; swap anything else for a readable stand-in.
function makeSafe(fonts) {
  const okCache = new Map();
  return (s) => [...String(s ?? "").replace(/\s+/g, " ").trim()].map((ch) => {
    if (!okCache.has(ch)) { try { fonts.forEach((f) => f.widthOfTextAtSize(ch, 10)); okCache.set(ch, true); } catch { okCache.set(ch, false); } }
    return okCache.get(ch) ? ch : MAP[ch] ?? "?";
  }).join("");
}

export async function buildImpBasePdf(PDFLib, data) {
  const { PDFDocument, StandardFonts, rgb } = PDFLib;
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${data.subject} PYT List`);
  pdf.setAuthor("RepoMed");
  pdf.setSubject(`${data.subject} PYT List, version ${data.version}`);
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const obl = await pdf.embedFont(StandardFonts.HelveticaOblique);
  const C = (a) => rgb(a[0], a[1], a[2]);
  const WHITE = C([1, 1, 1]), DARK = C([0.06, 0.09, 0.16]), BODY = C([0.24, 0.29, 0.37]), MUTED = C([0.45, 0.50, 0.58]), SOFT = C([0.58, 0.64, 0.72]);
  const PURPLE = C([0.36, 0.30, 0.96]), BORDER = C([0.89, 0.90, 0.94]), SURFACE = C([0.965, 0.97, 0.985]);

  const safe = makeSafe([reg, bold, obl]);
  const width = (t, f, s) => f.widthOfTextAtSize(t, s);
  const fit = (t, f, s, maxW) => { t = safe(t); if (width(t, f, s) <= maxW) return t; while (t.length > 1 && width(t + "...", f, s) > maxW) t = t.slice(0, -1); return t + "..."; };
  function wrap(t, f, s, maxW, maxLines = 99) {
    const words = safe(t).split(" "); const lines = []; let line = "";
    for (const w of words) { const n = line ? `${line} ${w}` : w; if (width(n, f, s) <= maxW || !line) line = n; else { lines.push(line); line = w; } }
    if (line) lines.push(line);
    if (lines.length > maxLines) { const cut = lines.slice(0, maxLines); cut[maxLines - 1] = fit(cut[maxLines - 1] + "...", f, s, maxW); return cut; }
    return lines.map((l) => fit(l, f, s, maxW));
  }
  function box(page, x, top, w, h, r, { fill, border, bw = 1 } = {}) {
    r = Math.min(r, w / 2, h / 2);
    const p = `M ${r} 0 L ${w - r} 0 Q ${w} 0 ${w} ${r} L ${w} ${h - r} Q ${w} ${h} ${w - r} ${h} L ${r} ${h} Q 0 ${h} 0 ${h - r} L 0 ${r} Q 0 0 ${r} 0 Z`;
    page.drawSvgPath(p, { x, y: top, color: fill, borderColor: border, borderWidth: border ? bw : 0 });
  }
  const text = (page, t, x, y, size, font = reg, color = DARK) => page.drawText(safe(t), { x, y, size, font, color });
  const center = (page, t, y, size, font, color) => text(page, t, (W - width(safe(t), font, size)) / 2, y, size, font, color);
  const fmt = (n) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const pages = []; const newPage = () => { const p = pdf.addPage([W, H]); pages.push(p); return p; };
  const allTopics = data.sections.flatMap((s) => s.topics);
  const counted = data.basis === "count";

  // ---------- page 1 ----------
  const cover = newPage(); let p = cover;
  box(p, 0, H, W, 250, 0, { fill: C([0.95, 0.94, 1]) });
  text(p, "RepoMed  |  PYQ Repository by Brainspire", M, H - 44, 10, bold, PURPLE);
  center(p, `${data.subject} PYT List`, H - 130, 40, bold, DARK);
  center(p, "Important previous-year topics, and what gets asked from each", H - 156, 11, reg, MUTED);
  // "Downloaded by" and "Email" go at STAMP_NAME_Y / STAMP_EMAIL_Y, added per download.
  center(p, `Version ${data.version}  |  Analysis of ${dateLabel(data.analysedAt)}`, H - 230, 9, reg, MUTED);

  // Ownership warning, in red, just under the title band.
  const RED = C([0.80, 0.11, 0.11]);
  box(p, M, H - 262, CW, 26, 6, { fill: C([0.996, 0.93, 0.93]), border: C([0.95, 0.60, 0.60]) });
  text(p, fit(WARNING, bold, 9.2, CW - 24), M + 12, H - 278.5, 9.2, bold, RED);

  let y = H - 318;
  text(p, "Metrics", M, y, 15, bold); y -= 14;
  const db = data.db;
  const stats = [[fmt(db.questions), "questions in bank"], [fmt(db.marks), "marks asked"], [String(data.sections.filter((s) => s.topics.length).length), "broad sections"], [String(allTopics.length), "important topics"], [`${db.years[0]}-${db.years[1]}`, "years covered"]];
  const sw = (CW - 32) / 5;
  stats.forEach(([v, l], i) => { const x = M + i * (sw + 8); box(p, x, y, sw, 52, 8, { fill: WHITE, border: BORDER }); text(p, v, x + 10, y - 24, 16, bold); text(p, l, x + 10, y - 40, 8.5, reg, SOFT); });
  y -= 74;

  text(p, "Tiers", M, y, 15, bold); y -= 14;
  const tw = (CW - 16) / 3;
  ORDER.forEach((k, i) => {
    const t = TIERS[k]; const list = allTopics.filter((x) => x.tier === k); const x = M + i * (tw + 8);
    box(p, x, y, tw, 96, 9, { fill: WHITE, border: C(t.line), bw: 1.4 });
    p.drawCircle({ x: x + 15, y: y - 18, size: 4.5, color: C(t.dot) });
    text(p, k, x + 24, y - 21, 11, bold, C(t.text));
    text(p, String(list.length), x + 11, y - 46, 20, bold);
    text(p, "topics", x + 15 + width(String(list.length), bold, 20), y - 46, 9, reg, MUTED);
    wrap(t.desc, reg, 8.3, tw - 22, 2).forEach((l, j) => text(p, l, x + 11, y - 62 - j * 10.5, 8.3, reg, MUTED));
  });
  y -= 114;
  text(p, safe(data.rule), M, y, 8.5, reg, MUTED); y -= 12;
  if (counted) text(p, "Topics asked only once are left out of this list.", M, y, 8.5, reg, MUTED);
  y -= 14;
  // How to use the list alongside the dataset.
  const note = wrap(USE_NOTE, reg, 8.8, CW - 24, 3); const nh = 22 + note.length * 11;
  box(p, M, y, CW, nh, 7, { fill: SURFACE, border: BORDER });
  text(p, "HOW TO USE THIS LIST", M + 12, y - 14, 7.5, bold, PURPLE);
  note.forEach((l, i) => text(p, l, M + 12, y - 26 - i * 11, 8.8, reg, BODY));
  y -= nh + 22;
  const contentsTop = y; // contents is drawn once page numbers are known

  // ---------- page 2: treemap ----------
  p = newPage(); y = H - 56;
  text(p, "Where the marks come from", M, y, 18, bold); y -= 18;
  text(p, `Each block's size is the topic's share of all ${data.subject} marks in the question bank.`, M, y, 10, reg, MUTED); y -= 16;
  const tm = db.treemap.map((t) => ({ name: t.name, v: t.children.reduce((a, c) => a + c.marks, 0) })).sort((a, b) => b.v - a.v).map((t, i) => ({ ...t, color: hex(PALETTE[i % PALETTE.length]) }));
  const total = tm.reduce((a, r) => a + r.v, 0);
  const mapH = 390;
  squarify(tm, { x: M, y: y - mapH, w: CW, h: mapH }).forEach((r) => {
    box(p, r.x + 2, r.y + r.h - 2, r.w - 4, r.h - 4, 6, { fill: C(r.item.color) });
    if (r.w > 40 && r.h > 26) { text(p, fit(r.item.name, bold, 10, r.w - 14), r.x + 8, r.y + r.h - 17, 10, bold, WHITE); text(p, `${((100 * r.item.v) / total).toFixed(1)}%`, r.x + 8, r.y + r.h - 29, 8.5, reg, WHITE); }
  });
  y -= mapH + 24;
  const rowH = Math.min(19, (y - FOOT - 10) / tm.length);
  tm.forEach((r) => {
    text(p, fit(r.name, bold, 9.5, 150), M + 2, y, 9.5, bold);
    box(p, M + 160, y + 7.5, CW - 220, 7, 3.5, { fill: SURFACE });
    box(p, M + 160, y + 7.5, Math.max(7, ((CW - 220) * r.v) / tm[0].v), 7, 3.5, { fill: C(r.color) });
    const pct = `${((100 * r.v) / total).toFixed(1)}%`; text(p, pct, M + CW - width(pct, reg, 9.5), y, 9.5, reg, MUTED);
    y -= rowH;
  });

  // ---------- section pages ----------
  const TOP = H - 50, HEADER = 34, BOTTOM = FOOT + 8, AVAIL = TOP - HEADER - BOTTOM;
  const PAD = 7, GAP = 6, BADGE = 25, BANDGAP = 10, COLS = 2;
  const cardW = (CW - 2 * PAD - (COLS - 1) * GAP) / COLS;
  const SCALES = [1, 0.95, 0.9, 0.85, 0.8, 0.76, 0.72];
  const tag = (t) => (counted ? `${t.asked}x` : t.stars ? "*".repeat(t.stars) : "");
  const tagWidth = (t, sc) => (counted ? width(tag(t), bold, 7.5 * sc) + 9 * sc : t.stars ? (t.stars * 8 + 6) * sc : 0);
  const starPath = (r) => Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    return `${i ? "L" : "M"} ${(r + rr * Math.cos(a)).toFixed(2)} ${(r + rr * Math.sin(a)).toFixed(2)}`;
  }).join(" ") + " Z";
  const pillTypes = (t) => (t.types ?? []).filter((k) => TYPE_PILL[k]);
  const pillW = (k, sc) => width(k.toUpperCase(), bold, 6.4 * sc) + 9 * sc;
  const pillsWidth = (t, sc) => pillTypes(t).reduce((a, k) => a + pillW(k, sc) + 3 * sc, 0);
  function measure(t, sc) {
    const nf = 9.4 * sc, df = 7.9 * sc, pw = pillsWidth(t, sc), tagW = tagWidth(t, sc) + 4 * sc + (pw ? pw + 2 * sc : 0);
    const nl = wrap(t.name, bold, nf, cardW - 14 - tagW, pw ? 3 : 2);
    const dl = t.details ? wrap(t.details, reg, df, cardW - 14, 5) : [];
    return { t, nl, dl, nf, df, sc, h: (7 + nl.length * 11 + (dl.length ? 3 + dl.length * 9.6 : 0) + 5) * sc };
  }
  function band(items, sc) { // rows of two cards
    const ms = items.map((t) => measure(t, sc)); const rows = []; let h = 0;
    for (let i = 0; i < ms.length; i += COLS) { const r = ms.slice(i, i + COLS); const rh = Math.max(...r.map((m) => m.h)); rows.push({ r, h: rh }); h += rh + GAP; }
    return { rows, h: BADGE + h + PAD - GAP + 2 };
  }
  function tipBox(tip, sc) { if (!tip) return { lines: [], h: 0 }; const lines = wrap(tip, obl, 8.6 * sc, CW - 28, 6); return { lines, h: (22 + lines.length * 11) * sc + 6 }; }
  function plan(groups, tip, sc) {
    const bands = groups.filter((g) => g.items.length).map((g) => ({ ...g, ...band(g.items, sc) }));
    const tb = tipBox(tip, sc);
    return { sc, bands, tb, h: bands.reduce((a, b) => a + b.h + BANDGAP, 0) + tb.h };
  }
  const sectionStart = {};

  for (const s of data.sections) {
    const groups0 = s.cases
      ? [{ tier: null, style: CASE, items: s.cases.map((c) => ({ name: c, details: "" })) }]
      : ORDER.map((k) => ({ tier: k, style: TIERS[k], items: s.topics.filter((t) => t.tier === k) }));
    if (!groups0.some((g) => g.items.length)) continue;
    let rest = groups0.map((g) => g.items.slice()); let part = 0;
    while (part === 0 || rest.some((r) => r.length)) {
      const groups = groups0.map((g, i) => ({ ...g, items: rest[i] }));
      let pl = null;
      for (const sc of SCALES) { const x = plan(groups, s.tip, sc); if (x.h <= AVAIL) { pl = x; break; } }
      let taken = rest;
      if (!pl) { // continue overleaf: take as many items as fit at the smallest size, tip goes on the last part
        const sc = SCALES[SCALES.length - 1]; let n = rest.reduce((a, r) => a + r.length, 0);
        while (n > 1) {
          let left = n; taken = rest.map((r) => { const k = Math.min(r.length, left); left -= k; return r.slice(0, k); });
          const x = plan(groups0.map((g, i) => ({ ...g, items: taken[i] })), "", sc);
          if (x.h <= AVAIL) { pl = x; break; } n--;
        }
      }
      rest = rest.map((r, i) => r.slice(taken[i].length));
      if (rest.some((r) => r.length) && pl.tb.h) pl = plan(groups0.map((g, i) => ({ ...g, items: taken[i] })), "", pl.sc);

      p = newPage(); y = TOP;
      if (!part) sectionStart[s.name] = pages.length;
      box(p, M, y, CW, 26, 7, { fill: SURFACE });
      text(p, fit(part ? `${s.name} (continued)` : s.name, bold, 13, CW - 190), M + 10, y - 17.5, 13, bold);
      const meta = s.cases ? `${s.cases.length} cases` : `${s.topics.length} topics${counted && s.questions ? `  |  ${fmt(s.questions)} questions` : ""}`;
      text(p, meta, M + CW - 10 - width(meta, reg, 9.5), y - 16.5, 9.5, reg, SOFT);
      y -= HEADER;
      for (const b of pl.bands) {
        const st = b.style;
        box(p, M, y, CW, b.h, 8, { fill: C(st.col), border: C(st.line), bw: 1 });
        const label = part ? `${st.label} (CONTINUED)` : st.label; const lw = width(label, bold, 7.2) + 22;
        box(p, M + (CW - lw) / 2, y - 6.5, lw, 14, 7, { fill: WHITE });
        p.drawCircle({ x: M + (CW - lw) / 2 + 8.5, y: y - 13.5, size: 2.8, color: C(st.dot) });
        text(p, label, M + (CW - lw) / 2 + 14, y - 16, 7.2, bold, C(st.text));
        let ry = y - BADGE;
        for (const { r, h } of b.rows) {
          r.forEach((m, k) => {
            const x = M + PAD + k * (cardW + GAP), sc = m.sc;
            box(p, x, ry, cardW, h, 5, { fill: WHITE });
            let ty = ry - (7 + 7.4) * sc;
            m.nl.forEach((l) => { text(p, l, x + 7, ty, m.nf, bold); ty -= 11 * sc; });
            const tg = tag(m.t);
            let px = x + cardW - 6 - (tg ? tagWidth(m.t, sc) + 4 * sc : 0);
            for (const k of pillTypes(m.t).slice().reverse()) {
              const w = pillW(k, sc); px -= w; const [fill, ink] = TYPE_PILL[k];
              box(p, px, ry - 5 * sc, w, 12 * sc, 6 * sc, { fill: C(fill) });
              text(p, k.toUpperCase(), px + 4.5 * sc, ry - 13.4 * sc, 6.4 * sc, bold, C(ink));
              px -= 3 * sc;
            }
            if (tg) {
              const tgw = tagWidth(m.t, sc), tx = x + cardW - 6 - tgw;
              box(p, tx, ry - 5 * sc, tgw, 12 * sc, 6 * sc, { fill: C(st.col) });
              if (counted) text(p, tg, tx + 4.5 * sc, ry - 13.6 * sc, 7.5 * sc, bold, C(st.text));
              else for (let k = 0; k < m.t.stars; k++) p.drawSvgPath(starPath(3.6 * sc), { x: tx + (3 + k * 8) * sc, y: ry - 7.2 * sc, color: C(st.dot) });
            }
            if (m.dl.length) { ty -= 2 * sc; m.dl.forEach((l) => { text(p, l, x + 7, ty, m.df, reg, BODY); ty -= 9.6 * sc; }); }
          });
          ry -= h + GAP;
        }
        y -= b.h + BANDGAP;
      }
      if (pl.tb.h) {
        const sc = pl.sc;
        box(p, M, y, CW, pl.tb.h - 6, 8, { fill: SURFACE, border: BORDER });
        text(p, "EXAM TIP", M + 14, y - 15 * sc, 7.5 * sc, bold, PURPLE);
        pl.tb.lines.forEach((l, i) => text(p, l, M + 14, y - (27 + i * 11) * sc, 8.6 * sc, obl, BODY));
      }
      part++;
    }
  }

  // ---------- contents on page 1 ----------
  p = cover; y = contentsTop;
  text(p, "Contents", M, y, 15, bold); y -= 8;
  const secs = data.sections.filter((s) => sectionStart[s.name]);
  const half = Math.ceil(secs.length / 2), colW = (CW - 16) / 2, lineH = Math.min(17, (y - FOOT - 20) / half);
  secs.forEach((s, i) => {
    const x = M + (i < half ? 0 : colW + 16), yy = y - 14 - (i % half) * lineH;
    const g = s.topics.filter((t) => t.tier === "Gold").length;
    const right = `${g ? `${g} Gold  ` : ""}p. ${sectionStart[s.name]}`;
    text(p, fit(s.name, reg, 9.5, colW - width(right, reg, 9) - 14), x, yy, 9.5, reg);
    text(p, right, x + colW - width(right, reg, 9), yy, 9, reg, MUTED);
    p.drawLine({ start: { x, y: yy - 4.5 }, end: { x: x + colW, y: yy - 4.5 }, thickness: 0.4, color: BORDER });
  });

  return await pdf.save();
}

export async function stampImpPdf(PDFLib, baseBytes, { subject, user, downloadedAt = new Date() }) {
  const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
  const pdf = await PDFDocument.load(baseBytes);
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const safe = makeSafe([reg, bold]);
  const PURPLE = rgb(0.36, 0.30, 0.96), MUTED = rgb(0.45, 0.50, 0.58), SOFT = rgb(0.58, 0.64, 0.72), BORDER = rgb(0.89, 0.90, 0.94);
  const email = safe(user.email).slice(0, 80), name = safe(user.name).slice(0, 60) || email;
  pdf.setSubject(`Downloaded by ${email}`);
  const pages = pdf.getPages();
  const centered = (pg, t, y, size, font, color) => pg.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color });
  const cover = pages[0];
  centered(cover, `Downloaded by: ${name}`, STAMP_NAME_Y, 12, bold, PURPLE);
  centered(cover, `Email: ${email}`, STAMP_EMAIL_Y, 12, bold, PURPLE);
  centered(cover, `Downloaded on ${downloadLabel(downloadedAt)}`, STAMP_DATE_Y, 9, reg, MUTED);
  const ws = 30, diag = bold.widthOfTextAtSize(email, ws) * 0.707;
  const foot = `${safe(subject)} PYT List  |  Downloaded by ${email}  |  repomed.in`;
  pages.forEach((pg, i) => {
    pg.drawText(email, { x: W / 2 - diag / 2, y: H / 2 - diag / 2, size: ws, font: bold, color: PURPLE, opacity: 0.05, rotate: degrees(45) });
    pg.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, thickness: 0.5, color: BORDER });
    pg.drawText(foot, { x: M, y: 20, size: 7.5, font: reg, color: SOFT });
    const pn = `Page ${i + 1} of ${pages.length}`;
    pg.drawText(pn, { x: W - M - reg.widthOfTextAtSize(pn, 7.5), y: 20, size: 7.5, font: reg, color: SOFT });
  });
  cover.drawText("For personal study only. Not for redistribution.", { x: M, y: 8, size: 7, font: reg, color: SOFT });
  return await pdf.save();
}
