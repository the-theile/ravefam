// SSRF-guarded fetch for edge functions that load URLs someone else chose.
// Public http(s) hosts only, checked again at every redirect hop.
//
// Same guard as link-preview's in-file copy; link-preview can switch to this
// module the next time it's deployed.

const MAX_REDIRECTS = 4;

export function isPrivateIp(ip: string): boolean {
  if (ip.includes(":")) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    if (v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80")) return true;
    const mapped = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

export async function assertPublic(u: URL) {
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("scheme");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("port");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".")) throw new Error("host");
  if (/^[\d.]+$/.test(host) || host.includes(":")) { if (isPrivateIp(host)) throw new Error("ip"); return; }
  const addrs: string[] = [];
  for (const type of ["A", "AAAA"] as const) {
    try { addrs.push(...(await Deno.resolveDns(host, type))); } catch { /* no record of this type */ }
  }
  if (!addrs.length || addrs.some(isPrivateIp)) throw new Error("dns");
}

// Follows redirects by hand so every hop is checked.
export async function safeFetch(start: string, headers: Record<string, string>, timeoutMs = 6000): Promise<Response> {
  let url = new URL(start);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    await assertPublic(url);
    const res = await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    const loc = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && loc) { await res.body?.cancel(); url = new URL(loc, url); continue; }
    return res;
  }
  throw new Error("redirects");
}
