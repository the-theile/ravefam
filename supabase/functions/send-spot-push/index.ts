// Supabase Edge Function: send-spot-push
//
// Every Rave day push goes through here. Two callers, both database-side:
//   * raver_spot_heading_notify_push trigger (20261128000000_my_spot.sql), when a
//     crewmate or a guest on the live link marks Heading to you / I made it
//                                   -> { heading_id, kind: "heading" | "arrived" }
//     Goes to the spot's owner. Logged once per heading row per kind in
//     spot_push_log, so toggling Heading on and off can't spam the owner.
//   * queue_rave_day_pushes() (20261128100000_rave_day_push.sql), every 5 minutes
//                                   -> { kind: "rave_day", log_ids: [...] }
//     "It's <festival> day", once per user per festival, rows already queued in
//     rave_day_push_log.
//
// Opt-out: email_preferences.spot_push_opt_in (defaults on; no row counts as on).
// Structure follows send-rave-check-push: web push to every browser
// subscription plus native iOS through _shared/apns.ts.
//
// Taps open /app.html?ravemode=<slug>, which lands on the Rave mode screen.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { requireServiceRole } from "../_shared/require-service-role.ts";
import webpush from "npm:web-push@3.6.7";
import { sendToUserDevices, type ApnsMessage } from "../_shared/apns.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const VAPID_PUBLIC_KEY = Deno.env.get("VAPID_PUBLIC_KEY");
const VAPID_PRIVATE_KEY = Deno.env.get("VAPID_PRIVATE_KEY");
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:hello@myravefam.com";

const sb = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

// Lazy VAPID setup (a throw at module scope kills the worker with an opaque
// WORKER_ERROR; see send-mention-push).
let vapidReady = false;
let vapidError: string | null = null;
function ensureVapid(): string | null {
  if (vapidReady) return null;
  if (vapidError) return vapidError;
  const missing: string[] = [];
  if (!VAPID_PUBLIC_KEY) missing.push("VAPID_PUBLIC_KEY");
  if (!VAPID_PRIVATE_KEY) missing.push("VAPID_PRIVATE_KEY");
  if (missing.length) {
    vapidError = `missing secrets: ${missing.join(", ")}`;
    return vapidError;
  }
  try {
    webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY!, VAPID_PRIVATE_KEY!);
    vapidReady = true;
    return null;
  } catch (err) {
    vapidError = String((err as Error)?.message ?? err);
    return vapidError;
  }
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

type Outcome = "sent" | "failed" | "no_subscription" | "all_subscriptions_expired";

async function optedOut(userId: string): Promise<boolean> {
  const { data } = await sb.from("email_preferences").select("spot_push_opt_in").eq("user_id", userId).maybeSingle();
  return !!data && data.spot_push_opt_in === false;
}

async function firstName(userId: string): Promise<string> {
  const { data } = await sb.from("ravers").select("name")
    .eq("claimed_by", userId).is("merged_into", null).is("deleted_at", null)
    .order("is_you", { ascending: false }).limit(1).maybeSingle();
  return (data?.name ?? "Someone").split(" ")[0];
}

function ravemodeUrl(slug: string | null | undefined): string {
  return slug ? `/app.html?ravemode=${encodeURIComponent(slug)}` : "/app.html";
}

// Web push to every browser subscription + native iOS.
async function sendToUser(userId: string, title: string, body: string, url: string, tag: string,
                          ttlSeconds: number, data: Record<string, string>): Promise<Outcome> {
  const payload = JSON.stringify({ title, body, url, tag });
  const apnsMessage: ApnsMessage = { title, body, data: { url, ...data }, collapseId: tag, threadId: tag, ttlSeconds };

  const { data: subs } = await sb.from("push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", userId);
  const native = await sendToUserDevices(sb, userId, apnsMessage);
  if ((!subs || subs.length === 0) && !native.devices) return "no_subscription";

  let sent = native.sent > 0, failed = native.failed > 0;
  for (const sub of subs ?? []) {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload,
        { TTL: ttlSeconds });
      sent = true;
    } catch (err: any) {
      if (err?.statusCode === 404 || err?.statusCode === 410) {
        await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
      } else {
        failed = true;
      }
    }
  }
  if (sent) return "sent";
  if (failed) return "failed";
  return "all_subscriptions_expired";
}

// ── Heading to you / I made it ──────────────────────────────────────────

async function logHeading(headingId: string, kind: "heading" | "arrived", status: "sent" | "skipped" | "failed", error?: string) {
  await sb.from("spot_push_log").upsert(
    { heading_id: headingId, kind, status, error: error ?? null },
    { onConflict: "heading_id,kind" }
  );
}

async function handleHeading(headingId: string, kind: "heading" | "arrived") {
  const { data: prior } = await sb.from("spot_push_log").select("id").eq("heading_id", headingId).eq("kind", kind).maybeSingle();
  if (prior) return json({ skipped: "already_sent" });

  const { data: h } = await sb.from("raver_spot_heading")
    .select("id, spot_id, user_id, guest_name, state")
    .eq("id", headingId).maybeSingle();
  if (!h) return json({ skipped: "not_found" });
  // Changed again in the seconds before this ran.
  if (h.state !== kind) { await logHeading(headingId, kind, "skipped", "state_changed"); return json({ skipped: "state_changed" }); }

  const { data: spot } = await sb.from("raver_spots")
    .select("id, user_id, festival_id, note, ended_at, expires_at")
    .eq("id", h.spot_id).maybeSingle();
  if (!spot) { await logHeading(headingId, kind, "skipped", "spot_not_found"); return json({ skipped: "spot_not_found" }); }
  if (spot.ended_at || new Date(spot.expires_at).getTime() <= Date.now()) {
    await logHeading(headingId, kind, "skipped", "spot_ended");
    return json({ skipped: "spot_ended" });
  }

  const ownerId = spot.user_id as string;
  if (await optedOut(ownerId)) { await logHeading(headingId, kind, "skipped", "opted_out"); return json({ skipped: "opted_out" }); }

  const { data: fest } = await sb.from("festivals").select("name, slug").eq("id", spot.festival_id).maybeSingle();
  const who = h.user_id ? await firstName(h.user_id) : `${h.guest_name} (guest)`;
  const where = spot.note || "Your spot";
  const title = kind === "arrived" ? `🙌 ${who} made it to your spot` : `🏃 ${who} is heading to your spot`;
  const body = h.user_id ? `${where} · ${fest?.name ?? "Rave mode"}` : `${where} · via your shared link`;
  const tag = `spot-${spot.id}`;

  try {
    const outcome = await sendToUser(ownerId, title, body, ravemodeUrl(fest?.slug), tag, 3600,
      { spotId: String(spot.id), festivalId: String(spot.festival_id), headingId: String(h.id) });
    if (outcome === "sent") { await logHeading(headingId, kind, "sent"); return json({ sent: 1 }); }
    if (outcome === "failed") { await logHeading(headingId, kind, "failed", "send_failed"); return json({ failed: 1 }); }
    await logHeading(headingId, kind, "skipped", outcome);
    return json({ skipped: outcome });
  } catch (err) {
    await logHeading(headingId, kind, "failed", String(err));
    return json({ failed: 1, error: String(err) }, 500);
  }
}

// ── It's <festival> day ─────────────────────────────────────────────────

async function handleRaveDay(logIds: number[]) {
  const { data: rows } = await sb.from("rave_day_push_log")
    .select("id, user_id, festival_id, status")
    .in("id", logIds).eq("status", "queued");
  if (!rows?.length) return json({ skipped: "nothing_queued" });

  const festIds = [...new Set(rows.map((r) => r.festival_id))];
  const { data: fests } = await sb.from("festivals").select("id, name, slug").in("id", festIds);
  const festById = new Map((fests ?? []).map((f) => [f.id, f]));

  const counts = { sent: 0, skipped: 0, failed: 0 };
  for (const r of rows) {
    const mark = async (status: "sent" | "skipped" | "failed", error?: string) => {
      counts[status]++;
      await sb.from("rave_day_push_log")
        .update({ status, error: error ?? null, sent_at: status === "sent" ? new Date().toISOString() : null })
        .eq("id", r.id);
    };
    try {
      if (await optedOut(r.user_id)) { await mark("skipped", "opted_out"); continue; }
      const fest = festById.get(r.festival_id);
      const name = fest?.name ?? "Rave";
      const outcome = await sendToUser(r.user_id,
        `It’s ${name} day 🎉`,
        "Turn on Rave mode so your FAM can find you.",
        ravemodeUrl(fest?.slug), `rave-day-${r.festival_id}`, 6 * 3600,
        { festivalId: String(r.festival_id), raveDay: "1" });
      if (outcome === "sent") await mark("sent");
      else if (outcome === "failed") await mark("failed", "send_failed");
      else await mark("skipped", outcome);
    } catch (err) {
      await mark("failed", String(err));
    }
  }
  return json(counts);
}

Deno.serve(async (req) => {
  const denied = requireServiceRole(req);
  if (denied) return denied;
  const payload = await req.json().catch(() => ({}));
  const kind = payload?.kind;

  const vapidFailure = ensureVapid();
  if (vapidFailure) {
    console.error(`send-spot-push: VAPID config unusable -- ${vapidFailure}`);
    return json({ error: "vapid_config", detail: vapidFailure }, 500);
  }

  if (kind === "heading" || kind === "arrived") {
    if (!payload.heading_id) return json({ error: "heading_id required" }, 400);
    return handleHeading(String(payload.heading_id), kind);
  }
  if (kind === "rave_day") {
    const ids = Array.isArray(payload.log_ids) ? payload.log_ids.map(Number).filter(Number.isFinite).slice(0, 500) : [];
    if (!ids.length) return json({ error: "log_ids required" }, 400);
    return handleRaveDay(ids);
  }
  return json({ error: "unknown kind" }, 400);
});
