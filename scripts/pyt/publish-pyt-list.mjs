#!/usr/bin/env node

/**
 * Publishes a new version of a subject's curated PYT list to public.pyt_lists.
 *
 * The reviewed list data (a JSON file kept outside the repository, because the
 * repository is public) is rendered once into the finished PDF without user
 * details, then stored in the database with its metrics and version number.
 * Downloads (export-pyt) only stamp that stored PDF.
 *
 * Usage:
 *   node scripts/pyt/publish-pyt-list.mjs --data analysis/imp-data/Anatomy.json \
 *     --source "IMP lists v2 + question bank" --notes "First version" [--out preview.pdf]
 *       -> dry run: builds the PDF (and a sample stamped copy) without writing anything
 *
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/pyt/publish-pyt-list.mjs ... --apply
 *       -> stores it as the next version and makes it current
 *
 * Needs pdf-lib: run `npm install` in scripts/pyt once.
 */

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import * as PDFLib from "pdf-lib";
import { buildImpBasePdf, stampImpPdf } from "../../supabase/functions/_shared/imp-pdf.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, arg, i, all) => {
  if (arg.startsWith("--")) acc.push([arg.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true]);
  return acc;
}, []));
const APPLY = args.apply === true;
if (typeof args.data !== "string") throw new Error("--data <subject JSON> is required");

const data = JSON.parse(await readFile(args.data, "utf8"));
const subject = data.subject;
const analysedAt = new Date(typeof args["analysed-at"] === "string" ? args["analysed-at"] : Date.now());
if (Number.isNaN(analysedAt.getTime())) throw new Error("--analysed-at is not a valid date");

// ---- validate the list ----
const TIERS = ["Gold", "Silver", "Bronze"];
if (!subject || !Array.isArray(data.sections) || !data.db) throw new Error("Data needs subject, sections and db");
const topics = data.sections.flatMap((s) => s.topics ?? []);
for (const t of topics) {
  if (!TIERS.includes(t.tier)) throw new Error(`${t.name}: tier must be Gold, Silver or Bronze`);
  if (data.basis === "count" && !(t.asked >= 2)) throw new Error(`${t.name}: topics asked once must be left out`);
}

// ---- metrics stored with the version ----
const tiers = Object.fromEntries(TIERS.map((k) => [k, topics.filter((t) => t.tier === k).length]));
const metrics = {
  questions: data.db.questions, marks: data.db.marks, topics: data.db.topics, subtopics: data.db.subtopics, years: data.db.years,
  sections: data.sections.filter((s) => s.topics?.length).length, listed_topics: topics.length, tiers,
  basis: data.basis, rule: data.rule, dropped_as_single: data.dropped ?? [],
  section_counts: data.sections.map((s) => ({ name: s.name, questions: s.questions ?? null, ...Object.fromEntries(TIERS.map((k) => [k, (s.topics ?? []).filter((t) => t.tier === k).length])) })),
  treemap: data.db.treemap,
};
const content = { basis: data.basis, rule: data.rule, analysed: data.analysed ?? null, sections: data.sections, dropped: data.dropped ?? [] };

// ---- next version number ----
// Asks for the key without echoing it, so it never lands in shell history.
async function askHidden(question) {
  if (!process.stdin.isTTY) return "";
  process.stdout.write(question);
  process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding("utf8");
  return await new Promise((resolve) => {
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          // Drop bracketed-paste markers (ESC[200~ / ESC[201~) some terminals wrap pastes in.
          const clean = value.replace(/\u001b\[20[01]~/g, "").trim();
          if (!clean) { value = ""; continue; } // ignore an Enter before anything was pasted
          process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("data", onData);
          process.stdout.write(`\n(received ${clean.length} characters)\n`); resolve(clean); return;
        }
        if (ch === "\u0003") { process.stdout.write("\n"); process.exit(1); }
        if (ch === "\u007f") value = value.slice(0, -1); else value += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}
// Public project URL (same as supabase-config.js); override with SUPABASE_URL.
const url = process.env.SUPABASE_URL || "https://hkludzlqmousehefgnrt.supabase.co";
let key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (APPLY && !key) key = await askHidden("Service role key (hidden): ");
// Newer "sb_secret_..." keys go only in the apikey header; legacy service_role JWTs also go in Authorization.
const headers = { apikey: key, "Content-Type": "application/json", ...(key.startsWith("sb_") ? {} : { Authorization: `Bearer ${key}` }) };
let version = 1;
if (APPLY) {
  if (!url || !key) throw new Error("--apply needs the service role key");
  const res = await fetch(`${url}/rest/v1/pyt_lists?select=version&subject=eq.${encodeURIComponent(subject)}&order=version.desc&limit=1`, { headers });
  if (!res.ok) throw new Error(`Could not read existing versions: ${res.status} ${await res.text()}`);
  version = ((await res.json())[0]?.version ?? 0) + 1;
}

// ---- build once ----
const pdfBytes = await buildImpBasePdf(PDFLib, { ...data, version, analysedAt });
const pageCount = (await PDFLib.PDFDocument.load(pdfBytes)).getPageCount();
const sha256 = createHash("sha256").update(pdfBytes).digest("hex");
console.log(`${subject} v${version}: ${pageCount} pages, ${(pdfBytes.length / 1024).toFixed(0)} KB, ${topics.length} topics`, tiers);

if (typeof args.out === "string") {
  await writeFile(args.out, pdfBytes);
  const sample = await stampImpPdf(PDFLib, pdfBytes, { subject, user: { name: "Sample Student", email: "student@example.com" } });
  await writeFile(args.out.replace(/\.pdf$/i, "") + "_stamped_sample.pdf", sample);
  console.log(`Wrote ${args.out} and a stamped sample`);
}

if (!APPLY) {
  console.log("Dry run: nothing stored. Add --apply to publish.");
  process.exit(0);
}

const res = await fetch(`${url}/rest/v1/rpc/publish_pyt_list`, {
  method: "POST", headers,
  body: JSON.stringify({
    p_subject: subject, p_expected_version: version, p_analysed_at: analysedAt.toISOString(),
    p_source: typeof args.source === "string" ? args.source : "", p_notes: typeof args.notes === "string" ? args.notes : "",
    p_content: content, p_metrics: metrics, p_pdf_base64: Buffer.from(pdfBytes).toString("base64"),
    p_pdf_sha256: sha256, p_page_count: pageCount,
  }),
});
if (!res.ok) throw new Error(`Publish failed: ${res.status} ${await res.text()}`);
console.log("Published", await res.json());
