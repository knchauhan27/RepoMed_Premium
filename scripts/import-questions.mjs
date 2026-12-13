#!/usr/bin/env node

/**
 * Imports RepoMed's JSON question bank into public.questions through the
 * Supabase REST API. It intentionally requires a service-role key at runtime;
 * never add that key to this repository or browser code.
 *
 * Usage:
 *   node scripts/import-questions.mjs --dry-run
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... \
 *     node scripts/import-questions.mjs --apply
 *
 * New papers (one JSON array, kept out of git because it holds question text):
 *   node scripts/import-questions.mjs --file <questions.json> [--dry-run | --apply]
 * With --file, rows are only inserted: an id already in the table is left as it
 * is, and the run reads every id back afterwards to confirm it landed. Without
 * SUPABASE_SERVICE_ROLE_KEY, --apply asks for the key without echoing it.
 */

import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const DRY_RUN = args.includes("--dry-run") || !APPLY;
const BATCH_SIZE = 500;
const ROOT = resolve(import.meta.dirname, "..");
const DATA_DIRECTORY = resolve(ROOT, "data");
const fileIndex = args.indexOf("--file");
const FILE = fileIndex >= 0 ? args[fileIndex + 1] : null;

const known = args.filter((argument, index) => index !== fileIndex + 1 || fileIndex < 0);
if (
  (fileIndex >= 0 && (!FILE || FILE.startsWith("--"))) ||
  known.some((argument) => !["--apply", "--dry-run", "--file"].includes(argument))
) {
  throw new Error("Usage: node scripts/import-questions.mjs [--file <questions.json>] [--dry-run | --apply]");
}

function requiredString(value, field, source) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${source}: ${field} must be a non-empty string`);
  }
  return value.trim();
}

function optionalString(value, field, source) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new Error(`${source}: ${field} must be a string or null`);
  return value.trim() || null;
}

function optionalInteger(value, field, source) {
  if (value === null || value === undefined || value === "") return null;
  if (!Number.isInteger(value)) throw new Error(`${source}: ${field} must be an integer or null`);
  return value;
}

function requiredNumber(value, field, source) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`${source}: ${field} must be a non-negative number`);
  }
  if (Math.round(value * 100) !== value * 100) {
    throw new Error(`${source}: ${field} can have at most two decimal places`);
  }
  return value;
}

function normalizeQuestion(record, source) {
  const marks = requiredNumber(record.marks, "marks", source);

  const part = optionalInteger(record.part, "part", source);
  if (part !== null && part < 1) throw new Error(`${source}: part must be positive`);

  const year = optionalInteger(record.year, "year", source);
  if (year !== null && (year < 1900 || year > 2100)) {
    throw new Error(`${source}: year must be between 1900 and 2100`);
  }

  return {
    id: requiredString(record.id, "id", source),
    college: optionalString(record.college, "college", source),
    subject: requiredString(record.subject, "subject", source),
    part,
    year,
    exam: optionalString(record.exam, "exam", source),
    marks,
    type: requiredString(record.type, "type", source),
    topic: requiredString(record.topic, "topic", source),
    subtopic: requiredString(record.subtopic, "subtopic", source),
    question: requiredString(record.question, "question", source),
  };
}

async function loadQuestions() {
  const sources = FILE
    ? [[FILE, resolve(FILE)]]
    : (await readdir(DATA_DIRECTORY))
        .filter((filename) => filename.endsWith(".json"))
        .sort()
        .map((filename) => [`data/${filename}`, resolve(DATA_DIRECTORY, filename)]);

  const ids = new Set();
  const questions = [];
  const fileCounts = [];

  for (const [source, path] of sources) {
    const parsed = JSON.parse(await readFile(path, "utf8"));
    if (!Array.isArray(parsed)) throw new Error(`${source}: expected a JSON array`);

    for (const [index, record] of parsed.entries()) {
      if (record === null || typeof record !== "object" || Array.isArray(record)) {
        throw new Error(`${source}[${index}]: expected an object`);
      }
      const question = normalizeQuestion(record, `${source}[${index}]`);
      if (ids.has(question.id)) throw new Error(`${source}[${index}]: duplicate id ${question.id}`);
      ids.add(question.id);
      questions.push(question);
    }
    fileCounts.push([source, parsed.length]);
  }

  return { questions, fileCounts };
}

function chunks(items, size) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}

// Asks for the key without echoing it, so it never lands in shell history.
async function askHidden(prompt) {
  if (!process.stdin.isTTY) return "";
  process.stdout.write(prompt);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf8");
  return await new Promise((resolveKey) => {
    let value = "";
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          // Drop bracketed-paste markers (ESC[200~ / ESC[201~) some terminals wrap pastes in.
          const clean = value.replace(/\u001b\[20[01]~/g, "").trim();
          if (!clean) { value = ""; continue; }
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off("data", onData);
          process.stdout.write(`\n(received ${clean.length} characters)\n`);
          resolveKey(clean);
          return;
        }
        if (ch === "\u0003") { process.stdout.write("\n"); process.exit(1); }
        if (ch === "\u007f") value = value.slice(0, -1); else value += ch;
      }
    };
    process.stdin.on("data", onData);
  });
}

function authHeaders(key) {
  // Newer "sb_secret_..." keys go only in the apikey header; legacy service_role JWTs also go in Authorization.
  return { apikey: key, ...(key.startsWith("sb_") ? {} : { Authorization: `Bearer ${key}` }) };
}

async function writeBatch(url, key, batch, attempt = 1) {
  const response = await fetch(`${url}/rest/v1/questions?on_conflict=id`, {
    method: "POST",
    headers: {
      ...authHeaders(key),
      "Content-Type": "application/json",
      // --file only adds rows: an id that already exists is left untouched.
      Prefer: `resolution=${FILE ? "ignore" : "merge"}-duplicates,return=minimal`,
    },
    body: JSON.stringify(batch),
  });

  if (response.ok) return;

  const detail = await response.text();
  if (attempt < 3 && response.status >= 500) {
    await new Promise((resolveDelay) => setTimeout(resolveDelay, attempt * 750));
    return writeBatch(url, key, batch, attempt + 1);
  }
  throw new Error(`Supabase returned HTTP ${response.status}: ${detail}`);
}

// Reads the rows back and reports any id that is missing or differs from the file.
async function verify(url, key, questions) {
  const fields = ["id", "subject", "topic", "subtopic", "question"];
  const found = new Map();
  for (const batch of chunks(questions, 100)) {
    const list = batch.map((q) => `"${q.id}"`).join(",");
    const response = await fetch(
      `${url}/rest/v1/questions?select=${fields.join(",")}&id=in.(${encodeURIComponent(list)})`,
      { headers: authHeaders(key) },
    );
    if (!response.ok) throw new Error(`Read-back failed: HTTP ${response.status} ${await response.text()}`);
    for (const row of await response.json()) found.set(row.id, row);
  }
  const missing = questions.filter((q) => !found.has(q.id)).map((q) => q.id);
  const differs = questions
    .filter((q) => found.has(q.id) && fields.some((f) => found.get(q.id)[f] !== q[f]))
    .map((q) => q.id);
  return { found: found.size, missing, differs };
}

const { questions, fileCounts } = await loadQuestions();
console.log(`Validated ${questions.length} unique questions from ${fileCounts.length} JSON files.`);
console.table(fileCounts.map(([file, count]) => ({ file, count })));

if (DRY_RUN) {
  console.log("Dry run complete. No records were sent to Supabase.");
  if (!APPLY) console.log("Re-run with --apply to import.");
  process.exit(0);
}

// Public project URL (same as supabase-config.js); override with SUPABASE_URL.
const url = (process.env.SUPABASE_URL || "https://hkludzlqmousehefgnrt.supabase.co").replace(/\/$/, "");
let key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!key) key = await askHidden("Service role key (hidden): ");
if (!key) throw new Error("--apply needs the service role key");

const batches = chunks(questions, BATCH_SIZE);
for (const [index, batch] of batches.entries()) {
  await writeBatch(url, key, batch);
  console.log(`Sent batch ${index + 1}/${batches.length} (${batch.length} records).`);
}

if (!FILE) {
  console.log(`Import complete: ${questions.length} records upserted into public.questions.`);
  process.exit(0);
}

const { found, missing, differs } = await verify(url, key, questions);
console.log(`Read back ${found}/${questions.length} ids.`);
if (differs.length) {
  console.log(`${differs.length} ids already existed with different content and were left unchanged: ${differs.join(", ")}`);
}
if (missing.length) throw new Error(`${missing.length} ids are missing after the import: ${missing.join(", ")}`);
if (!differs.length) console.log(`Import complete: all ${questions.length} questions are in public.questions.`);
