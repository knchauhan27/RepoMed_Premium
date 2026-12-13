// Downloads the current curated PYT list for a subject. The list PDF is built
// once per version and stored in public.pyt_lists; this function only adds the
// "Downloaded by" details, the email watermark and the footer.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import * as PDFLib from "https://esm.sh/pdf-lib@1.17.1";
import { stampImpPdf } from "../_shared/imp-pdf.mjs";

const defaultAllowedOrigins = "https://repomed.in,https://www.repomed.in,http://localhost:5500,http://127.0.0.1:5500";
const allowedOrigins = new Set((Deno.env.get("ALLOWED_ORIGINS") ?? defaultAllowedOrigins).split(",").map((value) => value.trim()).filter(Boolean));
// Site subject keys -> subject names used in the database (same as export-questions).
const subjectMap: Record<string, string> = {
  Anatomy: "Anatomy", Physiology: "Physiology", Biochemistry: "Biochemistry", Patho: "Pathology",
  Pharmac: "Pharmacology", Micro: "Microbiology", "PSM/CM": "PSM", FM: "FMT", ENT: "ENT",
  Ophthal: "Ophthalmology", Pediatrics: "Pediatrics", Medicine: "Medicine", Surgery: "Surgery",
  Obstetrics: "Obstetrics", Gynaecology: "Gynaecology", Orthopedics: "Orthopedics",
  Anesthesia: "Anesthesia", Dermatology: "Dermatology", Psychiatry: "Psychiatry", Radiology: "Radiology",
};

function corsHeaders(request: Request) {
  const origin = request.headers.get("origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-repomed-device",
    "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Max-Age": "86400", Vary: "Origin",
  };
  if (allowedOrigins.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}
function json(request: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(request), "Content-Type": "application/json" } });
}
async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
// PostgREST returns bytea as "\x" followed by hex.
function byteaToBytes(value: string) {
  const hex = value.startsWith("\\x") ? value.slice(2) : value;
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

async function handleRequest(request: Request) {
  if (request.method !== "POST") return json(request, { error: "Method not allowed" }, 405);
  // Default-deny release switch, kept server-side like EXPORTS_ENABLED.
  if (Deno.env.get("PYT_DOWNLOADS_ENABLED") !== "true") return json(request, { error: "PYT list downloads are temporarily unavailable" }, 503);
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return json(request, { error: "Authentication required" }, 401);
  const url = Deno.env.get("SUPABASE_URL") ?? ""; const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceRoleKey) return json(request, { error: "Server configuration error" }, 500);
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(authorization.slice(7));
  if (userError || !userData.user) return json(request, { error: "Invalid session" }, 401);
  const user = userData.user;

  let subject: string | undefined;
  try { const body = await request.json(); subject = typeof body?.subject === "string" ? subjectMap[body.subject.trim()] : undefined; } catch { /* handled below */ }
  if (!subject) return json(request, { error: "subject is invalid" }, 400);

  const { data: subjectAccess, error: entitlementError } = await admin.rpc("has_subject_entitlement", { p_user_id: user.id, p_subject_key: subject });
  if (entitlementError) return json(request, { error: "Unable to check access" }, 500);
  if (!subjectAccess) return json(request, { error: "An active plan for this subject is required to download the PYT list" }, 403);
  const deviceToken = request.headers.get("x-repomed-device") ?? "";
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(deviceToken)) return json(request, { error: "This premium account needs a registered device" }, 403);
  const { data: device, error: deviceError } = await admin.rpc("bind_premium_device", { p_user_id: user.id, p_token_hash: await sha256Hex(deviceToken), p_label: "browser" });
  if (deviceError) { console.error("Unable to validate PYT device", { userId: user.id, message: deviceError.message }); return json(request, { error: "Unable to validate this device" }, 500); }
  if (!device?.allowed) return json(request, { error: "Premium access is limited to two registered devices. Replace an existing device to continue." }, 403);

  const { data: list, error: listError } = await admin.from("pyt_lists").select("version, pdf").eq("subject", subject).eq("is_current", true).maybeSingle();
  if (listError) { console.error("Unable to load PYT list", { subject, message: listError.message }); return json(request, { error: "Unable to load the PYT list" }, 500); }
  if (!list) return json(request, { error: `The ${subject} PYT list is not available yet` }, 404);

  const { data: reservation, error: reservationError } = await admin.rpc("reserve_pyt_download", { p_user_id: user.id, p_subject: subject, p_version: list.version });
  if (reservationError) { console.error("Unable to reserve PYT download", { userId: user.id, message: reservationError.message }); return json(request, { error: "Unable to start the download" }, 500); }
  if (!reservation?.allowed) return json(request, { error: `Daily limit reached. You can download up to ${reservation?.limit ?? 5} PYT lists per day (Asia/Kolkata).` }, 429);

  try {
    const { data: profile } = await admin.from("profiles").select("full_name").eq("id", user.id).maybeSingle();
    const bytes = await stampImpPdf(PDFLib, byteaToBytes(list.pdf as string), {
      subject, user: { name: profile?.full_name ?? "", email: user.email ?? "Premium member" }, downloadedAt: new Date(),
    });
    console.info("PYT list downloaded", { userId: user.id, subject, version: list.version });
    return new Response(bytes, { status: 200, headers: { ...corsHeaders(request), "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${subject.replace(/[^A-Za-z0-9_-]/g, "_")}_PYT_List_v${list.version}_RepoMed.pdf"`, "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("PYT stamp failed", { userId: user.id, subject, message: error instanceof Error ? error.message : "unknown" });
    await admin.rpc("release_pyt_download", { p_download_id: reservation.download_id, p_user_id: user.id });
    return json(request, { error: "Unable to prepare the PDF. This download was not counted." }, 500);
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    if (!allowedOrigins.has(request.headers.get("origin") ?? "")) return new Response(null, { status: 403, headers: { Vary: "Origin" } });
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  try { return await handleRequest(request); }
  catch (error) { console.error("Unhandled PYT export error", { message: error instanceof Error ? error.message : "unknown" }); return json(request, { error: "Unable to prepare the PDF" }, 500); }
});
