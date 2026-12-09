// Supabase Edge Function: send-poll-push
//
// Invoked directly (not cron-polled) by the crew_polls_notify trigger
// (supabase/migrations/20261209000000_crew_poll_notifications.sql) right after
// a crew poll is created -> { poll_id, room_id }.
//
// A structural clone of send-mention-push. Recipients are read back from the
// 'crew_poll' bell rows the trigger just wrote, so the bell and the push
// always reach the same crewmates (blocks and Crew vote eligibility applied
// there). Opt-in is email_preferences.poll_push_opt_in, which defaults ON
// (no row also counts as on), like rave checks.
//
// The tap opens the crew's Main Huddle (crewId/roomId, the same payload the
// mention push uses), where the poll card lets them vote in place.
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

// Lazy VAPID setup, for the reason spelled out in send-mention-push: a throw
// at module scope kills the worker with an opaque WORKER_ERROR.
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

const MAX_BODY = 140;

async function logOutcome(pollId: string, userId: string, status: "sent" | "skipped" | "failed", error?: string) {
  await sb.from("poll_push_log").upsert(
    { poll_id: pollId, user_id: userId, status, error: error ?? null },
    { onConflict: "poll_id,user_id" }
  );
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  const denied = requireServiceRole(req);
  if (denied) return denied;
  const { poll_id: pollId, room_id: roomId } = await req.json();
  if (!pollId) return json({ error: "poll_id required" }, 400);

  const { data: poll } = await sb
    .from("crew_polls")
    .select("id, crew_id, created_by, question, deleted_at")
    .eq("id", pollId)
    .maybeSingle();
  if (!poll || poll.deleted_at) return json({ skipped: "not_found" });

  const vapidFailure = ensureVapid();
  if (vapidFailure) {
    console.error(`send-poll-push: VAPID config unusable -- ${vapidFailure}`);
    return json({ error: "vapid_config", detail: vapidFailure }, 500);
  }

  const { data: bellRows } = await sb
    .from("notifications")
    .select("user_id")
    .eq("type", "crew_poll")
    .eq("data->>poll_id", pollId);
  const recipientUids = Array.from(new Set((bellRows ?? []).map((r: any) => r.user_id as string)))
    .filter((uid) => uid && uid !== poll.created_by);
  if (!recipientUids.length) return json({ recipients: 0 });

  const { data: crew } = await sb.from("crews").select("name").eq("id", poll.crew_id).maybeSingle();
  const crewName = crew?.name ?? "your crew";
  const { data: creator } = await sb.from("ravers").select("name")
    .eq("claimed_by", poll.created_by).is("merged_into", null).is("deleted_at", null)
    .order("is_you", { ascending: false }).limit(1).maybeSingle();
  const who = (creator?.name ?? "Someone").split(" ")[0];

  const title = `🗳️ ${who} started a poll in ${crewName}`;
  const q = poll.question ?? "";
  const body = (q.length > MAX_BODY ? `${q.slice(0, MAX_BODY - 1)}…` : q) + " Tap to vote.";
  const payload = JSON.stringify({ title, body, crewId: poll.crew_id, roomId: roomId ?? null });
  const apnsMessage: ApnsMessage = {
    title, body,
    data: { crewId: poll.crew_id, roomId: roomId ?? null, pollId: poll.id },
    threadId: `crew-${poll.crew_id}`,
    collapseId: `poll-${poll.id}`,
    ttlSeconds: 86400,
  };

  let sent = 0, skipped = 0, failed = 0;
  for (const userId of recipientUids) {
    try {
      const { data: prefs } = await sb
        .from("email_preferences")
        .select("poll_push_opt_in")
        .eq("user_id", userId)
        .maybeSingle();
      if (prefs && prefs.poll_push_opt_in === false) {
        await logOutcome(pollId, userId, "skipped", "opted_out");
        skipped++;
        continue;
      }

      const { data: subs } = await sb.from("push_subscriptions").select("endpoint, p256dh, auth").eq("user_id", userId);
      const native = await sendToUserDevices(sb, userId, apnsMessage);
      if ((!subs || subs.length === 0) && !native.devices) {
        await logOutcome(pollId, userId, "skipped", "no_subscription");
        skipped++;
        continue;
      }

      let userSent = native.sent > 0, userFailed = native.failed > 0;
      for (const sub of subs ?? []) {
        try {
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
          userSent = true;
        } catch (err: any) {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            await sb.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
          } else {
            userFailed = true;
          }
        }
      }

      if (userSent) { await logOutcome(pollId, userId, "sent"); sent++; }
      else if (userFailed) { await logOutcome(pollId, userId, "failed", "send_failed"); failed++; }
      else { await logOutcome(pollId, userId, "skipped", "all_subscriptions_expired"); skipped++; }
    } catch (err) {
      await logOutcome(pollId, userId, "failed", String(err));
      failed++;
    }
  }

  return json({ recipients: recipientUids.length, sent, skipped, failed });
});
