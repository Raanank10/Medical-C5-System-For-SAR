// C5 Sentinel-SAR secure QR handover consume endpoint - docs/API_SURFACE_v1.2.md's
// "Medical Handover Event (MIST / ATMIST)" secure_qr_token path.
//
// Design notes:
// - Anon-callable by design (verify_jwt=false at deploy time): a receiving unit (MDA crew,
//   another platform) has no Supabase account and must be able to open this link from any
//   device, including a plain browser tapping a scanned QR code - custom authentication is
//   the token itself (a random secret only the sending device ever held), not a JWT.
// - The token issuer is the CLIENT (index.html's generateHandoverToken()), not this function -
//   there is no "issue" endpoint. The client generates a random secret fully offline, computes
//   its SHA-256 hash locally, and pushes the hash (never the secret) through the normal
//   offline-first sync-log push as part of an ordinary PATIENT_HANDED_OVER event.
//   project_patient_state() (database) inserts the patient_handover_tokens row when that event
//   lands. This means a freshly-generated link may not validate here until sync completes -
//   an honest offline-first failure mode, not a bug, and reported as such below.
// - token_hash is used as the lookup key (patient_handover_tokens.token_hash is UNIQUE), not an
//   opaque server-issued id, since the client can only know a value it computed itself before
//   any network round trip. It is not sensitive on its own (it's a hash); proof of possession
//   of the underlying secret is what this endpoint actually checks.
// - Runs entirely on the service-role client: patient_handover_tokens/patients/events are not
//   readable by anon/authenticated for this purpose (see docs/RLS_AUDIT_v1.md's follow-up
//   section - patient_handover_tokens has zero grants to anon/authenticated by design), so a
//   service-role client is the only way this function can do its job, matching the same
//   narrow, single-purpose use already established for sync-log's own service-role client.
// - The page the receiving crew sees is handover.html, served next to the app. This function cannot
//   serve it: without a custom domain Supabase rewrites text/html GET responses to text/plain.
// - Opening the link never consumes it: a messaging app's link preview opens it too. GET only
//   redirects to the page (links made by phones before V2.99.124 point here); the crew taps a button
//   there, which sends the POST that consumes.
// - The token is consumed by ONE conditional update whose returned row decides. Two crews that tap
//   together: one gets the casualty, the other "already consumed". The casualty is read before the
//   update, so a failed read never burns the link.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PAGE_URL = "https://raanank10.github.io/Medical-C5-System-For-SAR/handover.html";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
};

const MIST_FIELDS = ["injury_time", "injury_time_source", "injury_time_estimated", "mechanism", "injuries", "signs", "treatment"];

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// Structured logging (docs/OBSERVABILITY_REVIEW.md): outcome + non-sensitive ids only. Never
// log the secret (s), the token_hash (so error codes, not messages: those can quote the request), patient visual_id, or MIST clinical text - only the
// patient_id uuid (already used as a bare key throughout sync_ingestion_errors/watchdog_alerts/
// conflict_log in this schema, not treated as sensitive on its own in this system's model).
function logEvent(event: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({ event, fn: "handover-consume", ...fields }));
}

// null: not base64 at all.
async function sha256OfSecret(secret: string): Promise<string | null> {
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(secret.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  } catch (_e) {
    return null;
  }
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function consume(h: string, s: string): Promise<Response> {
  // Proof of possession of the secret, not just knowledge of its (non-sensitive) hash.
  if (await sha256OfSecret(s) !== h) {
    logEvent("verification_failed", {});
    return json({ status: "invalid" }, 403);
  }

  const serviceClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);
  const token = await serviceClient
    .from("patient_handover_tokens")
    .select("id, patient_id, incident_id, source_event_id, destination_facility, receiving_unit_transport, expires_at, consumed_at")
    .eq("token_hash", h)
    .maybeSingle();
  if (token.error) {
    logEvent("token_lookup_failed", { code: token.error.code });
    return json({ status: "error" }, 500);
  }
  const row = token.data;
  if (!row) {
    // Honest offline-first failure mode: the sending device may simply not have synced yet.
    logEvent("token_not_found", {});
    return json({ status: "not_found" }, 404);
  }
  const ids = { token_id: row.id, patient_id: row.patient_id };
  if (row.consumed_at) {
    logEvent("already_consumed", ids);
    return json({ status: "already_consumed", consumed_at: row.consumed_at }, 410);
  }
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    logEvent("expired", ids);
    return json({ status: "expired" }, 410);
  }

  const [patient, sourceEvent] = await Promise.all([
    serviceClient.from("patients").select("visual_id, current_triage").eq("id", row.patient_id).maybeSingle(),
    row.source_event_id
      ? serviceClient.from("events").select("payload_json").eq("id", row.source_event_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (patient.error || sourceEvent.error) {
    logEvent("patient_read_failed", { ...ids, code: (patient.error ?? sourceEvent.error)?.code });
    return json({ status: "error" }, 500);
  }

  // The decision. Postgres runs this as one statement: of two requests only one gets a row back.
  const now = new Date().toISOString();
  const won = await serviceClient
    .from("patient_handover_tokens")
    .update({ consumed_at: now })
    .eq("id", row.id)
    .is("consumed_at", null)
    .gt("expires_at", now)
    .select("id")
    .maybeSingle();
  if (won.error) {
    logEvent("consume_failed", { ...ids, code: won.error.code });
    return json({ status: "error" }, 500);
  }
  if (!won.data) {
    logEvent("already_consumed", { ...ids, race: true });
    return json({ status: "already_consumed" }, 410);
  }

  const sent = (sourceEvent.data?.payload_json as Record<string, unknown> | undefined)?.mist_summary as
    | Record<string, unknown>
    | undefined;
  logEvent("consumed", { ...ids, incident_id: row.incident_id });
  return json({
    status: "consumed",
    consumed_at: now,
    visual_id: patient.data?.visual_id ?? null,
    triage: patient.data?.current_triage ?? null,
    destination_facility: row.destination_facility,
    receiving_unit_transport: row.receiving_unit_transport,
    mist: sent ? Object.fromEntries(MIST_FIELDS.map((k) => [k, sent[k] ?? null])) : null,
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }
  if (req.method === "GET" || req.method === "HEAD") {
    // The secret goes in the fragment, which browsers never send to the page's server.
    const params = new URL(req.url).searchParams;
    const hash = new URLSearchParams({ h: params.get("h") ?? "", s: params.get("s") ?? "" });
    return new Response(null, {
      status: 303,
      headers: { ...CORS_HEADERS, "Location": `${PAGE_URL}#${hash}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  }
  if (req.method !== "POST") {
    return json({ status: "error" }, 405);
  }
  // deno-lint-ignore no-explicit-any
  let body: any = null;
  try {
    body = await req.json();
  } catch (_e) { /* answered below */ }
  if (typeof body?.h !== "string" || typeof body?.s !== "string" || !body.h || !body.s) {
    logEvent("missing_params", {});
    return json({ status: "invalid" }, 400);
  }
  try {
    return await consume(body.h, body.s);
  } catch (e) {
    logEvent("unhandled_exception", { name: e instanceof Error ? e.name : typeof e });
    return json({ status: "error" }, 500);
  }
});
