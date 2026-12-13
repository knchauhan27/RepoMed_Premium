// Renders the "<Subject> PYT List" PDF.
//
// buildPytPdf(PDFLib, data) -> Uint8Array
//   PDFLib: the pdf-lib module (esm.sh in Edge Functions, npm in local scripts).
//   data: {
//     subject, user: { name, email }, generatedAt: Date,
//     totals: { marks, questions, topics, subtopics, years: [from, to] },
//     coverage: { Gold, Silver, "Recent one-timer", Bronze },   // % of past marks
//     backtest: [{ year, gs }],                                  // Gold+Silver % of that year
//     topics: [{ name, children: [{ name, marks }] }],
//     concepts: [{ tier, topic, subtopic, name, score }],
//   }
//
// Layout (A4 portrait):
//   page 1  title, downloaded-by, metrics, tier cards, coverage
//   page 2  treemap of topics + ranked topic bars
//   page 3+ one page per topic: Gold | Silver on top, Bronze | Recent below,
//           text scaled down just enough to fit the topic on one page
// Every page carries the user's email as a faint watermark and in the footer.

const W = 595.28, H = 841.89, M = 36, CW = W - 2 * M, FOOT = 46;

export const TIERS = [
  { key: "Gold", label: "GOLD", desc: "Can't miss. Asked again and again, carries the most marks.", text: [0.72, 0.47, 0.12], line: [0.96, 0.84, 0.48], col: [0.99, 0.94, 0.78], dot: [0.88, 0.65, 0.15] },
  { key: "Silver", label: "SILVER", desc: "Must do. Repeated regularly with solid weightage.", text: [0.28, 0.33, 0.41], line: [0.80, 0.84, 0.88], col: [0.91, 0.92, 0.94], dot: [0.58, 0.64, 0.72] },
  { key: "Bronze", label: "BRONZE", desc: "For full coverage of every past question.", text: [0.60, 0.29, 0.11], line: [0.94, 0.71, 0.55], col: [0.98, 0.87, 0.80], dot: [0.85, 0.48, 0.24] },
  { key: "Recent one-timer", label: "RECENT ONE-TIMER", desc: "Asked once, but in the last 3 exam years.", text: [0.06, 0.46, 0.43], line: [0.49, 0.83, 0.78], col: [0.83, 0.96, 0.91], dot: [0.08, 0.72, 0.65] },
];
const SUMMARY_ORDER = ["Gold", "Silver", "Recent one-timer", "Bronze"];
const PALETTE = ["#4c5bd4", "#8b5cf6", "#0ea5e9", "#14b8a6", "#22a35a", "#e0a526", "#ef6c3c", "#e24d7a", "#6b7a99", "#a16207"];

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

export async function buildPytPdf(PDFLib, data) {
  const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${data.subject} PYT List`);
  pdf.setAuthor("RepoMed");
  pdf.setSubject(`Downloaded by ${data.user.email}`);
  const reg = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const C = (a) => rgb(a[0], a[1], a[2]);
  const DARK = C([0.06, 0.09, 0.16]), MUTED = C([0.45, 0.50, 0.58]), SOFT = C([0.58, 0.64, 0.72]);
  const PURPLE = C([0.36, 0.30, 0.96]), BORDER = C([0.89, 0.90, 0.94]), SURFACE = C([0.965, 0.97, 0.985]);

  // Standard fonts only encode WinAnsi; replace anything else.
  const okCache = new Map();
  const safe = (s) => [...String(s ?? "").replace(/\s+/g, " ").trim()].map((ch) => {
    if (!okCache.has(ch)) { try { reg.widthOfTextAtSize(ch, 10); bold.widthOfTextAtSize(ch, 10); okCache.set(ch, true); } catch { okCache.set(ch, false); } }
    return okCache.get(ch) ? ch : ch === "–" || ch === "—" ? "-" : "?";
  }).join("");
  const width = (t, f, s) => f.widthOfTextAtSize(t, s);
  function wrap(text, font, size, maxW, maxLines = 99) {
    const words = safe(text).split(" "); const lines = []; let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (width(next, font, size) <= maxW || !line) line = next; else { lines.push(line); line = w; }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) { const cut = lines.slice(0, maxLines); cut[maxLines - 1] = fit(cut[maxLines - 1] + "...", font, size, maxW); return cut; }
    return lines.map((l) => fit(l, font, size, maxW));
  }
  function fit(text, font, size, maxW) {
    let t = safe(text);
    if (width(t, font, size) <= maxW) return t;
    while (t.length > 1 && width(t + "...", font, size) > maxW) t = t.slice(0, -1);
    return t + "...";
  }
  // Rounded rectangle; (x, top) is the top-left corner in PDF coordinates.
  function box(page, x, top, w, h, r, { fill, border, bw = 1 } = {}) {
    r = Math.min(r, w / 2, h / 2);
    const p = `M ${r} 0 L ${w - r} 0 Q ${w} 0 ${w} ${r} L ${w} ${h - r} Q ${w} ${h} ${w - r} ${h} L ${r} ${h} Q 0 ${h} 0 ${h - r} L 0 ${r} Q 0 0 ${r} 0 Z`;
    page.drawSvgPath(p, { x, y: top, color: fill, borderColor: border, borderWidth: border ? bw : 0 });
  }
  const text = (page, t, x, y, size, font = reg, color = DARK) => page.drawText(safe(t), { x, y, size, font, color });
  const center = (page, t, y, size, font, color) => text(page, t, (W - width(safe(t), font, size)) / 2, y, size, font, color);

  const pages = [];
  const newPage = () => { const p = pdf.addPage([W, H]); pages.push(p); return p; };

  // ---------- page 1: cover + metrics ----------
  let p = newPage();
  box(p, 0, H, W, 250, 0, { fill: C([0.95, 0.94, 1]) });
  text(p, "RepoMed  |  PYQ Repository by Brainspire", M, H - 44, 10, bold, PURPLE);
  center(p, `${data.subject} PYT List`, H - 130, 40, bold, DARK);
  center(p, "Important previous-year topics, ranked from every past paper", H - 156, 11, reg, MUTED);
  center(p, `Downloaded by: ${data.user.name || data.user.email}`, H - 196, 12, bold, PURPLE);
  center(p, `Email: ${data.user.email}`, H - 213, 12, bold, PURPLE);
  center(p, `Generated ${fmtDate(data.generatedAt)}`, H - 232, 9, reg, MUTED);

  let y = H - 290;
  text(p, "Metrics", M, y, 15, bold, DARK); y -= 14;
  const t = data.totals;
  const stats = [[fmtNum(t.marks), "marks asked"], [fmtNum(t.questions), "questions"], [String(t.topics), "topics"], [String(t.subtopics), "subtopics"], [`${t.years[0]}-${t.years[1]}`, "years covered"]];
  const sw = (CW - 4 * 8) / 5;
  stats.forEach(([v, l], i) => {
    const x = M + i * (sw + 8);
    box(p, x, y, sw, 52, 8, { fill: C([1, 1, 1]), border: BORDER });
    text(p, v, x + 10, y - 24, 17, bold, DARK);
    text(p, l, x + 10, y - 40, 8.5, reg, SOFT);
  });
  y -= 76;

  text(p, "Tiers", M, y, 15, bold, DARK); y -= 14;
  const tw = (CW - 3 * 8) / 4;
  SUMMARY_ORDER.forEach((key, i) => {
    const tier = TIERS.find((x) => x.key === key);
    const n = data.concepts.filter((c) => c.tier === key).length;
    const x = M + i * (tw + 8);
    box(p, x, y, tw, 112, 9, { fill: C([1, 1, 1]), border: C(tier.line), bw: 1.4 });
    p.drawCircle({ x: x + 15, y: y - 18, size: 4.5, color: C(tier.dot) });
    text(p, key === "Recent one-timer" ? "Recent one-timer" : key, x + 24, y - 21, 10.5, bold, C(tier.text));
    text(p, String(n), x + 11, y - 46, 20, bold, DARK);
    wrap(tier.desc, reg, 8, tw - 22, 3).forEach((l, k) => text(p, l, x + 11, y - 62 - k * 10.5, 8, reg, MUTED));
    text(p, `${data.coverage[key]}%`, x + 11, y - 100, 8.5, bold, DARK);
    text(p, "of past marks", x + 13 + width(`${data.coverage[key]}%`, bold, 8.5), y - 100, 8.5, reg, MUTED);
  });
  y -= 128;

  box(p, M, y, CW, 118, 10, { fill: SURFACE });
  const gs = (data.coverage.Gold + data.coverage.Silver).toFixed(1);
  text(p, `Gold + Silver cover ${gs}% of all past ${data.subject} marks.`, M + 14, y - 22, 11, bold, DARK);
  let bx = M + 14; const bw = CW - 28;
  SUMMARY_ORDER.forEach((key) => {
    const tier = TIERS.find((x) => x.key === key); const w = (bw * data.coverage[key]) / 100;
    p.drawRectangle({ x: bx, y: y - 40, width: w, height: 9, color: C(tier.dot) }); bx += w;
  });
  let lx = M + 14;
  SUMMARY_ORDER.forEach((key) => {
    const tier = TIERS.find((x) => x.key === key); const label = `${key} ${data.coverage[key]}%`;
    p.drawRectangle({ x: lx, y: y - 56, width: 7, height: 7, color: C(tier.dot) });
    text(p, label, lx + 11, y - 55, 8.5, reg, MUTED); lx += width(label, reg, 8.5) + 26;
  });
  const bt = data.backtest || [];
  const btText = bt.length
    ? `Tested on real papers: lists built from earlier years caught ${bt.map((b) => `${b.gs}% of ${b.year}`).join(" and ")} marks in Gold + Silver. About a third of each new paper is concepts never asked before, so also read the heavy chapters on the next page.`
    : "Also read the heavy chapters on the next page: new concepts appear in every paper.";
  wrap(btText, reg, 9, CW - 28).forEach((l, k) => text(p, l, M + 14, y - 76 - k * 12.5, 9, reg, MUTED));
  y -= 140;

  text(p, "How to use this list", M, y, 13, bold, DARK); y -= 18;
  [
    "1.  Finish every Gold topic first. They are the most repeated, highest-mark topics.",
    "2.  Then cover Silver. Gold + Silver together give you the core of every paper.",
    "3.  Revise Recent one-timers just before the exam: examiners have started asking them.",
    "4.  Bronze completes coverage of every question ever asked, if time allows.",
  ].forEach((l) => { text(p, l, M + 4, y, 9.5, reg, DARK); y -= 15; });

  // ---------- page 2: treemap ----------
  p = newPage(); y = H - 56;
  text(p, "Where the marks come from", M, y, 18, bold, DARK); y -= 18;
  text(p, `Each block's size is the topic's share of all ${data.subject} marks.`, M, y, 10, reg, MUTED); y -= 16;
  const topicMarks = data.topics.map((tp, i) => ({ name: tp.name, v: tp.children.reduce((a, c) => a + c.marks, 0), color: hex(PALETTE[i % PALETTE.length]) }))
    .sort((a, b) => b.v - a.v);
  const total = topicMarks.reduce((a, r) => a + r.v, 0);
  const mapH = 400;
  squarify(topicMarks, { x: M, y: y - mapH, w: CW, h: mapH }).forEach((r) => {
    const g = 2;
    box(p, r.x + g, r.y + r.h - g, r.w - 2 * g, r.h - 2 * g, 6, { fill: C(r.item.color) });
    if (r.w > 40 && r.h > 26) {
      text(p, fit(r.item.name, bold, 10, r.w - 14), r.x + 8, r.y + r.h - 17, 10, bold, C([1, 1, 1]));
      text(p, `${((100 * r.item.v) / total).toFixed(1)}%`, r.x + 8, r.y + r.h - 29, 8.5, reg, C([1, 1, 1]));
    }
  });
  y -= mapH + 26;
  const maxV = topicMarks[0].v;
  topicMarks.forEach((r) => {
    text(p, fit(r.name, bold, 10, 150), M + 2, y, 10, bold, DARK);
    box(p, M + 160, y + 8, CW - 220, 7, 3.5, { fill: SURFACE });
    box(p, M + 160, y + 8, Math.max(7, ((CW - 220) * r.v) / maxV), 7, 3.5, { fill: C(r.color) });
    const pct = `${((100 * r.v) / total).toFixed(1)}%`;
    text(p, pct, M + CW - width(pct, reg, 10), y, 10, reg, MUTED);
    y -= 19;
  });

  // ---------- page 3+: one page per topic, 2x2 tier grid ----------
  // Top row: Gold | Silver. Bottom row: Bronze | Recent one-timer.
  // Each row has 4 item columns shared by its two quadrants (2+2 by default,
  // 3+1 or 1+3 when one side is much longer). Items flow left to right, then down.
  // Text shrinks step by step until the whole topic fits on one page; only if it
  // still does not fit at the smallest size does the topic continue on a new page.
  const GRID = [["Gold", "Silver"], ["Bronze", "Recent one-timer"]].map((r) => r.map((k) => TIERS.find((t) => t.key === k)));
  const QGAP = 10, ROWGAP = 12, PAD = 6, IGAP = 3.5, BADGE = 25;
  // Fit attempts in order: shrink with subtopic lines, then drop subtopic lines.
  const FITS = [1, 0.95, 0.9, 0.85, 0.8].map((sc) => ({ sc, sub: true }))
    .concat([0.95, 0.9, 0.85, 0.8, 0.76, 0.72].map((sc) => ({ sc, sub: false })));
  const LAST = FITS[FITS.length - 1];
  const SPLITS = [[2, 2], [3, 1], [1, 3]];
  const TOP = H - 50, HEADER = 34, BOTTOM = FOOT + 8;
  const AVAIL = TOP - HEADER - BOTTOM;
  const unit = (CW - QGAP) / 4; // width of one item column incl. its share of the gap

  const measureCache = new Map();
  function measure(c, w, { sc, sub }) {
    const key = `${c.topic}|${c.name}|${w.toFixed(1)}|${sc}|${sub}`;
    if (measureCache.has(key)) return measureCache.get(key);
    const nf = 8.3 * sc, sf = 6.8 * sc;
    const nl = wrap(c.name, bold, nf, w - 10, sc >= 0.82 ? 3 : 2);
    const sl = sub ? wrap(c.subtopic, reg, sf, w - 10, sc >= 0.88 ? 2 : 1) : [];
    const m = { c, nl, sl, nf, sf, h: (4.5 + nl.length * 9.6 + sl.length * 8 + 2.5) * sc };
    measureCache.set(key, m);
    return m;
  }
  const quadW = (cols) => cols * unit;
  const itemWidth = (cols) => (quadW(cols) - 2 * PAD - (cols - 1) * IGAP) / cols;
  function quadContent(items, cols, sc) {
    if (!items.length) return { rows: [], h: 16 };
    const w = itemWidth(cols); const rows = []; let h = 0;
    for (let i = 0; i < items.length; i += cols) {
      const row = items.slice(i, i + cols).map((c) => measure(c, w, sc));
      const rh = Math.max(...row.map((m) => m.h));
      rows.push({ row, h: rh }); h += rh + IGAP;
    }
    return { rows, h, w };
  }
  function planRow(left, right, sc) {
    let best = null;
    for (const [a, b] of SPLITS) {
      if ((a > 2 && left.length <= right.length) || (b > 2 && right.length <= left.length)) continue;
      const L = quadContent(left, a, sc), R = quadContent(right, b, sc);
      const h = BADGE + Math.max(L.h, R.h, 40) + PAD;
      if (!best || h < best.h - 0.5) best = { split: [a, b], L, R, h };
      if (a === 2 && h <= AVAIL / 2) break; // keep the even 2+2 look whenever it is comfortable
    }
    return best;
  }
  function plan(lists, sc) {
    const top = planRow(lists[0], lists[1], sc), bot = planRow(lists[2], lists[3], sc);
    return { sc: sc.sc, fitMode: sc, top, bot, h: top.h + ROWGAP + bot.h };
  }
  function bestPlan(lists) {
    for (const f of FITS) { const pl = plan(lists, f); if (pl.h <= AVAIL) return pl; }
    return null;
  }

  const topicTotal = (tp) => tp.children.reduce((s, c) => s + c.marks, 0);
  for (const tp of [...data.topics].sort((a, b) => topicTotal(b) - topicTotal(a))) {
    const list = data.concepts.filter((c) => c.topic === tp.name);
    if (!list.length) continue;
    const byTier = (k) => list.filter((c) => c.tier === k).sort((a, b) => b.score - a.score);
    let rest = [byTier("Gold"), byTier("Silver"), byTier("Bronze"), byTier("Recent one-timer")];
    let part = 0;
    while (part === 0 || rest.some((l) => l.length)) {
      let pl = bestPlan(rest), take = rest;
      if (!pl) {
        // Too long for one page even at the smallest size: put as much as fits here.
        let lo = 0, hi = 1;
        for (let k = 0; k < 14; k++) {
          const f = (lo + hi) / 2;
          const t = rest.map((l) => l.slice(0, Math.ceil(l.length * f)));
          plan(t, LAST).h <= AVAIL ? (lo = f) : (hi = f);
        }
        take = rest.map((l) => l.slice(0, Math.max(l.length ? 1 : 0, Math.ceil(l.length * lo))));
        pl = plan(take, LAST);
      }
      rest = rest.map((l, i) => l.slice(take[i].length));
      if (data.debug) console.log(tp.name, "part", part + 1, "fit", pl.fitMode, "splits", pl.top.split, pl.bot.split, "left", rest.reduce((a, l) => a + l.length, 0));

      p = newPage(); y = TOP;
      box(p, M, y, CW, 26, 7, { fill: SURFACE });
      text(p, fit(part ? `${tp.name} (continued)` : tp.name, bold, 13, CW - 170), M + 10, y - 17.5, 13, bold, DARK);
      const meta = `${list.length} concepts  |  ${fmtNum(topicTotal(tp))} marks`;
      text(p, meta, M + CW - 10 - width(meta, reg, 9.5), y - 16.5, 9.5, reg, SOFT);
      y -= HEADER;

      [pl.top, pl.bot].forEach((row, r) => {
        const [a, b] = row.split;
        [[GRID[r][0], row.L, a, M], [GRID[r][1], row.R, b, M + quadW(a) + QGAP]].forEach(([tier, content, cols, x]) => {
          const w = quadW(cols);
          box(p, x, y, w, row.h, 8, { fill: C(tier.col), border: C(tier.line), bw: 1 });
          const label = part && !content.rows.length ? `${tier.label}` : tier.label;
          const lw = width(label, bold, 7) + 20;
          box(p, x + (w - lw) / 2, y - 7, lw, 14, 7, { fill: C([1, 1, 1]) });
          p.drawCircle({ x: x + (w - lw) / 2 + 8, y: y - 14, size: 2.8, color: C(tier.dot) });
          text(p, label, x + (w - lw) / 2 + 13.5, y - 16.5, 7, bold, C(tier.text));
          if (!content.rows.length) { text(p, part ? "Done on previous page" : "None", x + PAD + 3, y - BADGE - 10, 7.5, reg, SOFT); return; }
          let iy = y - BADGE;
          content.rows.forEach(({ row: items, h }) => {
            items.forEach((m, k) => {
              const ix = x + PAD + k * (content.w + IGAP);
              box(p, ix, iy, content.w, h, 4, { fill: C([1, 1, 1]) });
              let ty = iy - (4.5 + 6.6) * pl.sc;
              m.nl.forEach((l) => { text(p, l, ix + 5, ty, m.nf, bold, DARK); ty -= 9.6 * pl.sc; });
              m.sl.forEach((l) => { text(p, l, ix + 5, ty + 0.8 * pl.sc, m.sf, reg, SOFT); ty -= 8 * pl.sc; });
            });
            iy -= h + IGAP;
          });
        });
        y -= row.h + ROWGAP;
      });
      part++;
    }
  }

  // ---------- watermark + footer on every page ----------
  const wm = safe(data.user.email);
  const wmSize = 30;
  pages.forEach((pg, i) => {
    pg.drawText(wm, { x: W / 2 - (width(wm, bold, wmSize) * 0.707) / 2, y: H / 2 - (width(wm, bold, wmSize) * 0.707) / 2, size: wmSize, font: bold, color: C([0.36, 0.30, 0.96]), opacity: 0.05, rotate: degrees(45) });
    pg.drawLine({ start: { x: M, y: 34 }, end: { x: W - M, y: 34 }, thickness: 0.5, color: BORDER });
    text(pg, `${data.subject} PYT List  |  Downloaded by ${data.user.email}  |  repomed.in`, M, 20, 7.5, reg, SOFT);
    const pn = `Page ${i + 1} of ${pages.length}`;
    text(pg, pn, W - M - width(pn, reg, 7.5), 20, 7.5, reg, SOFT);
  });
  text(pages[0], "For personal study only. Not for redistribution.", M, 8, 7, reg, SOFT);

  return await pdf.save();
}

function fmtNum(n) { return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ","); }
function fmtDate(d) {
  const m = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getDate()} ${m[d.getMonth()]} ${d.getFullYear()}`;
}

// Squarified treemap (Bruls et al.). items: [{v}] sorted desc. Returns [{x,y,w,h,item}] in PDF coords.
export function squarify(items, rect) {
  const total = items.reduce((a, i) => a + i.v, 0);
  const scale = (rect.w * rect.h) / total;
  const nodes = items.map((item) => ({ item, a: item.v * scale }));
  const out = [];
  let { x, y, w, h } = rect;
  const worst = (row, side) => {
    const s = row.reduce((a, n) => a + n.a, 0);
    const mx = Math.max(...row.map((n) => n.a)), mn = Math.min(...row.map((n) => n.a));
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  let row = [];
  const layout = () => {
    const s = row.reduce((a, n) => a + n.a, 0);
    if (w >= h) { // column on the left
      const cw = s / h; let cy = y + h;
      row.forEach((n) => { const nh = n.a / cw; cy -= nh; out.push({ x, y: cy, w: cw, h: nh, item: n.item }); });
      x += cw; w -= cw;
    } else { // row on the top
      const rh = s / w; let cx = x;
      row.forEach((n) => { const nw = n.a / rh; out.push({ x: cx, y: y + h - rh, w: nw, h: rh, item: n.item }); cx += nw; });
      h -= rh;
    }
    row = [];
  };
  for (const n of nodes) {
    const side = Math.min(w, h);
    if (!row.length || worst([...row, n], side) <= worst(row, side)) row.push(n);
    else { layout(); row.push(n); }
  }
  if (row.length) layout();
  return out;
}
