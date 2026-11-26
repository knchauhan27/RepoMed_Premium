import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const allowedOrigins = new Set(
  (Deno.env.get("ALLOWED_ORIGINS") ?? "https://repomed.in,https://www.repomed.in,http://localhost:5500,http://127.0.0.1:5500")
    .split(",").map((origin) => origin.trim()).filter(Boolean),
);

function corsHeaders(request: Request) {
  const origin = request.headers.get("origin") ?? "";
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-repomed-device",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (allowedOrigins.has(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function reply(request: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(request), "Content-Type": "application/json" } });
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    if (!allowedOrigins.has(request.headers.get("origin") ?? "")) return new Response(null, { status: 403, headers: { Vary: "Origin" } });
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (request.method !== "POST") return reply(request, { error: "Method not allowed" }, 405);

  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return reply(request, { error: "Authentication required" }, 401);
  const deviceToken = request.headers.get("x-repomed-device") ?? "";
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(deviceToken)) return reply(request, { error: "This browser needs a new device registration" }, 400);

  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !serviceRoleKey) return reply(request, { error: "Server configuration error" }, 500);
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  const { data: userData, error: userError } = await admin.auth.getUser(authorization.slice(7));
  if (userError || !userData.user) return reply(request, { error: "Invalid session" }, 401);

  const { data: entitlement, error: entitlementError } = await admin
    .from("user_entitlements")
    .select("id")
    .eq("user_id", userData.user.id)
    .eq("status", "active")
    .is("revoked_at", null)
    .lte("starts_at", new Date().toISOString())
    .gt("expires_at", new Date().toISOString())
    .limit(1)
    .maybeSingle();
  if (entitlementError) return reply(request, { error: "Unable to check access" }, 500);
  if (!entitlement) return reply(request, { error: "An active RepoMed plan is required" }, 403);

  let body: { label?: unknown } = {};
  try { body = await request.json(); } catch { /* Optional body. */ }
  const label = typeof body.label === "string" ? body.label.slice(0, 80) : "browser";
  const { data, error } = await admin.rpc("replace_oldest_premium_device", {
    p_user_id: userData.user.id,
    p_token_hash: await sha256Hex(deviceToken),
    p_label: label,
  });
  if (error || !data?.allowed) {
    console.error("Unable to replace premium device", { userId: userData.user.id, message: error?.message ?? "not allowed" });
    return reply(request, { error: "Unable to replace a registered device" }, 500);
  }
  return reply(request, { replaced: data.replaced === true, replacedLabel: data.replaced_label ?? null });
});
