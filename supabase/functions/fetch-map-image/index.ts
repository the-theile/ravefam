// Supabase Edge Function: fetch-map-image
//
// Downloads the image of a pending map finding (lineup_candidates with
// change_type 'map') for the Scout tab, which can't fetch organizer sites
// itself (no CORS). Called with sb.functions.invoke('fetch-map-image',
// { body: { candidate_id } }) and returns the raw bytes as
// application/octet-stream; the app checks the bytes and compresses them
// before uploading to festival-maps with the moderator's own session.
//
// - Takes a candidate id, never a URL: the finding is read with the caller's
//   own token, so lineup_candidates RLS (moderators only) decides access.
// - SSRF guard on every redirect hop (_shared/safe-fetch.ts).
// - JPEG, PNG or WebP only, checked by magic bytes, at most 10 MB (the
//   festival-maps bucket's own limits).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { safeFetch } from "../_shared/safe-fetch.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 15000;
const UA = "RaveFAM-MapFetch/1.0 (+https://myravefam.com)";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
}

function imageKind(b: Uint8Array): "jpeg" | "png" | "webp" | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
      b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "webp";
  return null;
}

async function readCapped(res: Response): Promise<Uint8Array | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    total += value.length;
    if (total > MAX_BYTES) { reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { all.set(c, off); off += c.length; }
  return all;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const auth = req.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "");
  const { data: { user } } = await createClient(SUPABASE_URL, ANON_KEY).auth.getUser(token);
  if (!user) return json({ error: "auth" }, 401);

  let id = "";
  try { id = String((await req.json())?.candidate_id || ""); } catch { /* fallthrough */ }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return json({ error: "candidate_id" }, 400);

  // Caller's own token: RLS only lets moderators read lineup_candidates.
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, { global: { headers: { Authorization: auth } } });
  const { data: cand } = await asCaller.from("lineup_candidates")
    .select("payload").eq("id", id).eq("change_type", "map").eq("status", "pending").maybeSingle();
  const imageUrl = cand?.payload?.image_url;
  if (typeof imageUrl !== "string" || !imageUrl.startsWith("https://")) return json({ error: "not_found" }, 404);

  let res: Response;
  try {
    res = await safeFetch(imageUrl, { "User-Agent": UA, Accept: "image/jpeg,image/png,image/webp" }, TIMEOUT_MS);
  } catch {
    return json({ error: "fetch" }, 502);
  }
  if (!res.ok) { await res.body?.cancel(); return json({ error: "upstream", status: res.status }, 502); }
  const len = Number(res.headers.get("content-length") || 0);
  if (len > MAX_BYTES) { await res.body?.cancel(); return json({ error: "too_big" }, 413); }

  const bytes = await readCapped(res);
  if (!bytes) return json({ error: "too_big" }, 413);
  if (!imageKind(bytes)) return json({ error: "not_image" }, 415);

  // bytes is a fresh array of exactly the image, so its buffer is the image.
  return new Response(bytes.buffer as ArrayBuffer, {
    headers: { ...CORS, "Content-Type": "application/octet-stream", "Cache-Control": "no-store" },
  });
});
