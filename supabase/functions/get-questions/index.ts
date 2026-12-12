import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { resolveOffset, resolveResultLimit, scopeQueryToAccess } from "../_shared/question-access.mjs";
import { computeFacetOptions } from "../_shared/filter-facets.mjs";

type RequestBody = {
  subject?: unknown;
  years?: unknown;
  parts?: unknown;
  topics?: unknown;
  subtopics?: unknown;
  exams?: unknown;
  marks?: unknown;
  types?: unknown;
  search?: unknown;
  sortBy?: unknown;
  sortOrder?: unknown;
  page?: unknown;
  pageSize?: unknown;
  includeOptions?: unknown;
  includeTotal?: unknown;
  loadAll?: unknown;
};

const defaultAllowedOrigins =
  "https://repomed.in,https://www.repomed.in,http://localhost:5500,http://127.0.0.1:5500";
const allowedOrigins = new Set(
  (Deno.env.get("ALLOWED_ORIGINS") ?? defaultAllowedOrigins)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);

const subjectMap: Record<string, string> = {
  Anatomy: "Anatomy",
  Physiology: "Physiology",
  Biochemistry: "Biochemistry",
  Patho: "Pathology",
  Pharmac: "Pharmacology",
  Micro: "Microbiology",
  "PSM/CM": "PSM",
  FM: "FMT",
  ENT: "ENT",
  Ophthal: "Ophthalmology",
  Pediatrics: "Pediatrics",
  Medicine: "Medicine",
  Surgery: "Surgery",
  Obstetrics: "Obstetrics",
  Gynaecology: "Gynaecology",
  Orthopedics: "Orthopedics",
  Anesthesia: "Anesthesia",
  Dermatology: "Dermatology",
  Psychiatry: "Psychiatry",
  Radiology: "Radiology",
};

function corsHeaders(request: Request) {
  const origin = request.headers.get("origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-repomed-device",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  // Never reflect arbitrary origins and never use a wildcard with auth headers.
  if (allowedOrigins.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function isAllowedOrigin(request: Request) {
  return allowedOrigins.has(request.headers.get("origin") ?? "");
}

function forbiddenPreflight(request: Request) {
  return new Response(null, {
    status: 403,
    headers: { Vary: "Origin" },
  });
}

function json(request: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(request), "Content-Type": "application/json" },
  });
}

function getServerApiKey() {
  // New Supabase secret API keys are not JWTs, avoiding the legacy service-role
  // JWT validation path that can fail with PGRST303 clock-skew errors.
  const secretKeysJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeysJson) {
    try {
      const secretKeys = JSON.parse(secretKeysJson) as Record<string, unknown>;
      const secretKey = secretKeys.default ?? Object.values(secretKeys)[0];
      if (typeof secretKey === "string" && secretKey.trim()) return secretKey;
    } catch (error) {
      console.error("Unable to read Supabase secret API keys", {
        message: error instanceof Error ? error.message : "Invalid secret key configuration",
      });
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function requiredString(value: unknown, name: string, maxLength = 120) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > maxLength) {
    throw new Error(`${name} is invalid`);
  }
  return value.trim();
}

function stringArray(value: unknown, name: string, maxItems = 50) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) throw new Error(`${name} is invalid`);
  return value.map((item) => requiredString(item, name));
}

function integerArray(value: unknown, name: string, maxItems = 50) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems || value.some((item) => !Number.isInteger(item))) {
    throw new Error(`${name} is invalid`);
  }
  return value;
}

function normalizeRequest(body: RequestBody) {
  const sortBy = ["year", "marks", "topic", "subtopic"].includes(String(body.sortBy))
    ? String(body.sortBy)
    : "year";
  const requestedSubject = requiredString(body.subject, "subject");
  const subject = subjectMap[requestedSubject];
  if (!subject) throw new Error("subject is invalid");
  const marks = body.marks === undefined || body.marks === null || body.marks === "" ? null : Number(body.marks);
  if (marks !== null && (!Number.isFinite(marks) || marks < 0)) throw new Error("marks is invalid");
  return {
    subject,
    years: integerArray(body.years, "years"),
    parts: integerArray(body.parts, "parts", 5),
    topics: stringArray(body.topics, "topics"),
    subtopics: stringArray(body.subtopics, "subtopics"),
    exams: stringArray(body.exams, "exams"),
    types: stringArray(body.types, "types"),
    marks,
    search: body.search === undefined || body.search === null || body.search === "" ? "" : requiredString(body.search, "search", 200),
    sortBy,
    ascending: String(body.sortOrder) === "asc",
    page: body.page,
    pageSize: body.pageSize,
    includeOptions: body.includeOptions !== false,
    includeTotal: body.includeTotal !== false,
    loadAll: body.loadAll === true,
  };
}

function applyFilters(query: any, filters: ReturnType<typeof normalizeRequest>) {
  query = query.eq("subject", filters.subject);
  if (filters.years.length) query = query.in("year", filters.years);
  if (filters.parts.length) query = query.in("part", filters.parts);
  if (filters.topics.length) query = query.in("topic", filters.topics);
  if (filters.subtopics.length) query = query.in("subtopic", filters.subtopics);
  if (filters.exams.length) query = query.in("exam", filters.exams);
  if (filters.types.length) query = query.in("type", filters.types);
  if (filters.marks !== null && Number.isFinite(filters.marks)) query = query.eq("marks", filters.marks);
  if (filters.search) query = query.ilike("question", `%${filters.search.replaceAll("%", "\\%").replaceAll("_", "\\_")}%`);
  return query;
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function validatePremiumDevice(admin: any, userId: string, deviceToken: string) {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(deviceToken)) {
    console.warn("Premium device denied", { userId, reason: "missing_or_invalid_device_token" });
    return { allowed: false, status: 403, error: "This premium account needs a registered device" };
  }
  const tokenHash = await sha256Hex(deviceToken);
  const { data: device, error } = await admin.rpc("bind_premium_device", {
    p_user_id: userId,
    p_token_hash: tokenHash,
    p_label: "browser",
  });
  if (error) {
    console.error("Unable to validate premium device", { userId, message: error.message });
    return { allowed: false, status: 500, error: "Unable to validate this device" };
  }
  if (!device?.allowed) {
    console.warn("Premium device denied", { userId, reason: device?.reason ?? "device_limit_reached" });
    return { allowed: false, status: 403, error: "Premium access is limited to two registered devices. Replace an existing device to continue." };
  }
  return { allowed: true };
}

const QUESTION_COLUMNS = "id, college, subject, part, year, exam, marks, type, topic, subtopic, question";
const FACET_COLUMNS = "year, part, topic, subtopic, exam, marks, type";

// Reads every row of a subject: one count, then all 1000-row pages in parallel.
async function fetchSubjectRows(admin: any, subject: string, columns: string) {
  const { count, error } = await admin.from("questions").select("id", { count: "exact", head: true }).eq("subject", subject);
  if (error) throw error;
  const pageSize = 1000;
  const pages = Math.ceil((count ?? 0) / pageSize);
  const results = await Promise.all(
    Array.from({ length: pages }, (_, index) =>
      admin.from("questions").select(columns).eq("subject", subject).order("id")
        .range(index * pageSize, index * pageSize + pageSize - 1)
    ),
  );
  const rows: any[] = [];
  for (const result of results) {
    if (result.error) throw result.error;
    rows.push(...result.data);
  }
  return rows;
}

// Filter-option rows per subject, kept in this function instance's memory so a
// filter click does not re-read the whole subject. Options can lag a question
// import by up to the TTL.
const FACET_CACHE_TTL_MS = 5 * 60 * 1000;
const facetRowCache = new Map<string, { at: number; rows: Promise<any[]> }>();
function cachedFacetRows(admin: any, subject: string) {
  const hit = facetRowCache.get(subject);
  if (hit && Date.now() - hit.at < FACET_CACHE_TTL_MS) return hit.rows;
  const rows = fetchSubjectRows(admin, subject, FACET_COLUMNS);
  facetRowCache.set(subject, { at: Date.now(), rows });
  rows.catch(() => facetRowCache.delete(subject));
  return rows;
}

async function handleRequest(request: Request) {
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);

  const authorization = request.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json(request, { error: "Authentication required" }, 401);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serverApiKey = getServerApiKey();
  if (!url || !serverApiKey) return json(request, { error: "Server configuration error" }, 500);

  const admin = createClient(url, serverApiKey, { auth: { persistSession: false } });
  const token = authorization.slice("Bearer ".length);
  const [{ data: userData, error: userError }, body] = await Promise.all([
    admin.auth.getUser(token),
    request.json().catch(() => null),
  ]);
  if (userError || !userData.user) return json(request, { error: "Invalid session" }, 401);

  let filters;
  try {
    filters = normalizeRequest(body ?? {});
  } catch (error) {
    return json(request, { error: error instanceof Error ? error.message : "Invalid request" }, 400);
  }

  // Start reading filter-option rows now (usually a cache hit) so it overlaps
  // the entitlement checks below.
  const facetRowsPromise = filters.includeOptions ? cachedFacetRows(admin, filters.subject) : null;
  facetRowsPromise?.catch(() => {});

  // Do not put an RPC in the request hot path. The service-role Edge Function
  // can safely evaluate normalized entitlements with ordinary read queries.
  const now = new Date().toISOString();
  const { data: entitlementRows, error: entitlementError } = await admin
    .from("user_entitlements")
    .select("product_id")
    .eq("user_id", userData.user.id)
    .eq("status", "active")
    .is("revoked_at", null)
    .lte("starts_at", now)
    .gt("expires_at", now);
  if (entitlementError) {
    console.error("Unable to load product entitlements", {
      userId: userData.user.id,
      code: entitlementError.code,
      message: entitlementError.message,
      details: entitlementError.details,
      hint: entitlementError.hint,
    });
    return json(request, { error: "Unable to check access" }, 500);
  }
  const productIds = (entitlementRows ?? []).map((row: { product_id: string }) => row.product_id);
  let isPremium = false;
  if (productIds.length) {
    // One query for active products and the subjects each one covers.
    const { data: products, error: productsError } = await admin
      .from("products")
      .select("id, all_access, product_subjects(subject_key)")
      .in("id", productIds)
      .eq("active", true);
    if (productsError) return json(request, { error: "Unable to check access" }, 500);
    isPremium = (products ?? []).some((product: { all_access: boolean; product_subjects?: { subject_key: string }[] }) =>
      product.all_access || (product.product_subjects ?? []).some((mapping) => mapping.subject_key === filters.subject)
    );
  }
  if (isPremium) {
    const device = await validatePremiumDevice(admin, userData.user.id, request.headers.get("x-repomed-device") ?? "");
    if (!device.allowed) return json(request, { error: device.error }, device.status);
  }

  // Premium users can load the whole subject once and filter in the browser.
  // They already have access to every row; free users never take this path.
  if (isPremium && filters.loadAll) {
    const rows = await fetchSubjectRows(admin, filters.subject, QUESTION_COLUMNS);
    return json(request, {
      mode: "all",
      questions: rows,
      total: rows.length,
      limit: rows.length,
      offset: 0,
      page: 0,
      hasMore: false,
      access: { isPremium: true, previewLimit: null, freeSampleOnly: false },
      options: computeFacetOptions(rows, filters),
    });
  }
  const pageSize = resolveResultLimit(isPremium, filters.pageSize);
  const offset = resolveOffset(isPremium, filters.page, pageSize);
  // Free users: rows come only from the fixed preview sample, while the total
  // still counts every match so the page can show what Premium unlocks.
  const resultPromise = scopeQueryToAccess(
    applyFilters(
      admin.from("questions").select(
        QUESTION_COLUMNS,
        isPremium && filters.includeTotal ? { count: "exact" } : undefined,
      ),
      filters,
    ),
    isPremium,
  )
    .order(filters.sortBy, { ascending: filters.ascending, nullsFirst: false })
    .order("id", { ascending: true })
    .range(offset, offset + pageSize - 1);
  const matchCountPromise = !isPremium && filters.includeTotal
    ? applyFilters(admin.from("questions").select("id", { count: "exact", head: true }), filters)
    : Promise.resolve(null);
  const optionsPromise = facetRowsPromise
    ? facetRowsPromise.then((rows) => computeFacetOptions(rows, filters))
    : Promise.resolve(undefined);
  const [result, matchCount, options] = await Promise.all([resultPromise, matchCountPromise, optionsPromise]);

  if (result.error || matchCount?.error) return json(request, { error: "Unable to load questions" }, 500);

  const questions = result.data ?? [];
  const total = !filters.includeTotal ? null : isPremium ? result.count ?? 0 : matchCount?.count ?? 0;
  const page = isPremium ? Math.floor(offset / pageSize) : 0;
  const hasMore = isPremium && (filters.includeTotal
    ? offset + questions.length < (total ?? 0)
    : questions.length === pageSize);
  const payload: Record<string, unknown> = {
    questions,
    total,
    limit: pageSize,
    offset,
    page,
    hasMore,
    access: {
      isPremium,
      previewLimit: isPremium ? null : pageSize,
      freeSampleOnly: !isPremium,
    },
  };

  // Filter options are needed for the initial render only. Skipping the
  // auxiliary scan on subsequent pages keeps large premium subjects fast.
  if (filters.includeOptions) payload.options = options;
  return json(request, payload);
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    if (!isAllowedOrigin(request)) return forbiddenPreflight(request);
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  try {
    return await handleRequest(request);
  } catch (error) {
    console.error("Unhandled get-questions error:", error);
    return json(request, { error: "Internal server error" }, 500);
  }
});
