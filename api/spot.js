// ===== MY SPOT LIVE LINK (/s/:token) =====
// The page a friend without RaveFAM opens from a shared spot: where the spot
// is right now (festival map pin, street map, or just the description), the
// landmark hint, and "Heading there" so the owner sees "Sam (guest) is
// heading to you". Ends the moment the spot does.
//   GET  /s/<token>           page
//   GET  /s/<token>?json=1    get_shared_spot payload (the page refreshes from it)
//   POST /s/<token>           { name, key?, state: 'heading' | 'cancelled' } → guest_set_heading
// Data comes only from the get_shared_spot / guest_set_heading RPCs (anon
// role, safe fields; see supabase/migrations/20261128000000_my_spot.sql).
// The link preview is a plain branded card: no name, festival or location,
// so a cached preview can never show an old or unintended spot.
// Env: SUPABASE_ANON_KEY (same public anon key app.html uses).
'use strict';

const { SUPABASE_URL } = require('./_public-rave');
const SITE = 'https://myravefam.com';
const TOKEN_RE = /^[a-f0-9]{16}$/;

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

async function rpc(fn, body) {
  if (!process.env.SUPABASE_ANON_KEY) return { error: 'unavailable' };
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: {
        apikey: process.env.SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + process.env.SUPABASE_ANON_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    const data = await r.json().catch(() => null);
    if (!r.ok) return { error: (data && (data.message || data.hint)) || 'failed' };
    return { data };
  } catch (e) {
    console.error(fn + ' failed', e);
    return { error: 'unavailable' };
  }
}

// { status: 'live' | 'ended' | 'not_found', ... } or null when unreachable.
async function fetchSpot(token) {
  if (!TOKEN_RE.test(token || '')) return { status: 'not_found' };
  const { data, error } = await rpc('get_shared_spot', { p_token: token });
  if (error || !data || !data.status) return null;
  return data;
}

// Rendered on the server for the first paint and shipped to the browser
// (toString) for the live refresh, so both draw the same thing.
function renderSpot(d) {
  const e = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const first = e(d.owner_name || 'Your friend');
  if (d.status !== 'live') {
    return `<div class="dead"><div class="moon">🌙</div><h1>This spot has ended</h1>
      <p>${d.status === 'ended' ? `${first}’s spot${d.festival_name ? ` at ${e(d.festival_name)}` : ''} isn’t live any more.` : 'This spot link doesn’t exist. Check you copied the whole thing.'}
      Ask them where they are now, or get RaveFAM to see your friends’ spots live.</p></div>`;
  }
  const tz = undefined;
  const time = (iso) => { try { return new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone: tz }); } catch (x) { return ''; } };
  const ago = (iso) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : Math.round(m / 60) + ' hr ago'; };
  const ring = d.status_ring === 'here' ? 'here' : 'onway';
  const av = d.owner_avatar_url
    ? `<img class="av" src="${e(d.owner_avatar_url)}" alt="">`
    : `<span class="av" style="background:${/^linear-gradient\([#0-9a-z,%.\s()-]+\)$/i.test(d.owner_gradient || '') ? d.owner_gradient : 'linear-gradient(135deg,#FF2D78,#BF00FF)'}">${first.charAt(0).toUpperCase()}</span>`;
  const pin = `<span class="pin ${ring}">${av}<i></i></span>`;
  let map = '';
  if (d.map_kind === 'festival' && d.festival_map_url && d.pin_x != null) {
    map = `<div class="map"><img src="${e(d.festival_map_url)}" alt="Festival map"><span class="at" style="left:${Number(d.pin_x) * 100}%;top:${Number(d.pin_y) * 100}%">${pin}</span></div>`;
  } else if (d.map_kind === 'street' && d.lat != null) {
    const z = 17, n = Math.pow(2, z), T = 256, H = 260;
    const merc = (la, lo) => { const r = la * Math.PI / 180; return [(lo + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n]; };
    const p = merc(Number(d.lat), Number(d.lng));
    const tx = Math.floor(p[0]), ty = Math.floor(p[1]);
    let tiles = '';
    for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) {
      const x = ((tx + dx) % n + n) % n, y = ty + dy;
      tiles += `<img src="https://tile.openstreetmap.org/${z}/${x}/${y}.png" alt="" style="left:calc(50% + ${Math.round((tx + dx - p[0]) * T)}px);top:${Math.round(H * 0.6 + (y - p[1]) * T)}px">`;
    }
    map = `<div class="map street" style="height:${H}px">${tiles}<span class="at" style="left:50%;top:${Math.round(H * 0.6)}px">${pin}</span>
      ${d.accuracy_m ? `<span class="acc">±${Math.round(d.accuracy_m)} m</span>` : ''}<span class="attr">© OpenStreetMap</span></div>`;
  }
  const when = d.mode === 'meet' && d.meet_at ? `Meet at ${time(d.meet_at)}` : 'Here now';
  return `<div class="who">${av}<div><h1>${first}’s ${d.mode === 'meet' ? 'meeting point' : 'spot'}</h1><div class="sub">${e(d.festival_name || '')}${d.festival_location ? ' · ' + e(d.festival_location) : ''}</div></div><span class="live">LIVE</span></div>
    ${map}
    <div class="title">${e(d.note || (map ? 'Pinned on the map' : 'Shared a spot'))}</div>
    <div class="when">${when} · ${d.moved_at ? 'moved ' + ago(d.moved_at) : 'updated ' + ago(d.updated_at)}</div>
    ${(d.landmark || d.landmark_photo_url) ? `<div class="lm">${d.landmark_photo_url ? `<img src="${e(d.landmark_photo_url)}" alt="Landmark photo">` : ''}<div><b>LOOK FOR</b>${e(d.landmark || 'See photo')}</div></div>` : ''}
    <div class="fine">This page updates if ${first} moves their spot, and stops working when it ends (${time(d.expires_at)} at the latest).</div>`;
}

const STYLE = `
:root{color-scheme:dark;--pink:#FF2D78;--cyan:#00F5FF;--yellow:#FFE600;--purple:#BF00FF;--green:#39FF14;--bg:#050509;--surface:#0E0E16;--surface2:#16161F;--text:#F0EEFF;--muted:#8585A5;--line:rgba(255,255,255,.08)}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--text);font-family:'DM Sans','Outfit',system-ui,sans-serif}
body{padding:calc(env(safe-area-inset-top,0px) + 16px) max(16px,env(safe-area-inset-right,0px)) calc(env(safe-area-inset-bottom,0px) + 24px) max(16px,env(safe-area-inset-left,0px))}
.wrap{max-width:520px;margin:0 auto;display:flex;flex-direction:column;gap:12px}
.brand{font-family:'Urbanist',sans-serif;font-weight:900;letter-spacing:1.5px;font-size:.95rem}.brand b{color:var(--pink)}
.who{display:flex;gap:12px;align-items:center}.who h1{font-family:'Outfit',sans-serif;font-weight:800;font-size:1.25rem;margin:0;line-height:1.2}
.sub{font-size:.8rem;color:var(--muted);margin-top:2px}
.av{width:42px;height:42px;border-radius:50%;object-fit:cover;display:inline-flex;align-items:center;justify-content:center;font-weight:800;color:#fff;flex-shrink:0}
.live{margin-left:auto;font:700 .62rem ui-monospace,Menlo,monospace;letter-spacing:.6px;color:#000;background:var(--green);padding:3px 7px;border-radius:6px}
.map{position:relative;border-radius:16px;overflow:hidden;border:1px solid var(--line);background:var(--surface)}
.map>img{display:block;width:100%}
.map.street>img{position:absolute;width:256px;height:256px;max-width:none;filter:invert(1) hue-rotate(180deg) brightness(.92) contrast(.9) saturate(.55)}
.at{position:absolute;transform:translate(-50%,-100%)}
.pin{display:flex;flex-direction:column;align-items:center}
.pin .av{width:30px;height:30px;font-size:.8rem;border:2px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.5)}
.pin.here .av{outline:2px solid #22c55e;outline-offset:2px}.pin.onway .av{outline:2px dotted #9ca3af;outline-offset:2px}
.pin i{width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:8px solid #fff;margin-top:3px}
.acc{position:absolute;left:8px;top:8px;font:600 .66rem ui-monospace,Menlo,monospace;background:rgba(5,5,9,.8);color:#93c5fd;border-radius:6px;padding:2px 6px}
.attr{position:absolute;right:6px;bottom:4px;font-size:.55rem;color:rgba(255,255,255,.6)}
.title{font-family:'Outfit',sans-serif;font-weight:800;font-size:1.15rem;color:var(--yellow);overflow-wrap:anywhere}
.when{font-size:.8rem;color:var(--muted)}
.lm{display:flex;gap:10px;align-items:center;background:rgba(191,0,255,.08);border:1px solid rgba(191,0,255,.35);border-radius:12px;padding:8px;font-size:.9rem;overflow-wrap:anywhere}
.lm img{width:52px;height:52px;border-radius:9px;object-fit:cover;flex-shrink:0}.lm b{display:block;font:700 .6rem ui-monospace,Menlo,monospace;letter-spacing:.6px;color:var(--purple)}
.fine{font-size:.72rem;color:var(--muted);line-height:1.5}
.guest{background:rgba(0,245,255,.06);border:1px solid rgba(0,245,255,.35);border-radius:14px;padding:12px}
.guest h2{font-size:.92rem;margin:0}.guest p{font-size:.78rem;color:var(--muted);margin:2px 0 8px}
.row{display:flex;gap:8px}.row input{flex:1;min-width:0;background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:10px 12px;color:var(--text);font:inherit;font-size:16px}
button{font:inherit;font-weight:700;border-radius:10px;padding:10px 14px;border:0;cursor:pointer}
.go{background:var(--cyan);color:#000}.ghost{background:var(--surface2);color:var(--text);border:1px solid var(--line)}
.err{color:#ff8fb3;font-size:.78rem;margin-top:6px}
.cta{display:flex;gap:12px;align-items:center;background:var(--surface);border:1px solid var(--line);border-radius:16px;padding:12px;font-size:.84rem;margin-top:6px}
.cta span{color:var(--muted);font-size:.74rem}.cta a{margin-left:auto;background:var(--pink);color:#fff;text-decoration:none;font-weight:800;border-radius:12px;padding:10px 14px;white-space:nowrap}
.dead{text-align:center;padding:40px 8px}.dead .moon{font-size:2.4rem}.dead h1{font-family:'Outfit',sans-serif;font-size:1.3rem}.dead p{color:var(--muted);line-height:1.55;font-size:.9rem}
`;

function guestBoxHTML() {
  return `<div class="guest" id="guest"></div>`;
}

const CTA = `<div class="cta"><div><b>Find your FAM at every rave</b><br><span>Shared spots, crew Huddles, set times.</span></div><a href="${SITE}/">Get RaveFAM</a></div>`;

function page({ title, desc, body, script }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta property="og:type" content="website">
<meta property="og:site_name" content="RaveFAM">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${SITE}/og-image.png">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#050509">
<link rel="icon" href="/favicon.ico">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Urbanist:wght@900&family=Outfit:wght@700;800&family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet">
<style>${STYLE}</style>
</head>
<body>
<div class="wrap">
  <div class="brand">RAVE<b>FAM</b></div>
  ${body}
</div>
${script || ''}
</body>
</html>`;
}

// The live refresh and the guest "Heading there" box. The guest's key lives in
// their browser (localStorage) so they can cancel or re-send.
function clientScript(data, token) {
  return `<script>
${renderSpot.toString()}
(function () {
  var data = ${JSON.stringify(data).replace(/</g, '\\u003c')};
  var token = ${JSON.stringify(token)};
  var KEY = 'rf_spot_guest_' + token;
  var spot = document.getElementById('spot');
  var guest = document.getElementById('guest');
  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { return null; } }
  function save(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); } catch (e) {} }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function drawGuest(err) {
    if (!guest) return;
    if (data.status !== 'live') { guest.remove(); guest = null; return; }
    var me = load();
    var who = esc(data.owner_name || 'them');
    guest.innerHTML = me && me.heading
      ? '<h2>🏃 You’re on the way</h2><p>' + who + ' can see “' + esc(me.name) + ' (guest) is heading to you”.</p><button class="ghost" id="g-cancel">Cancel</button>'
      : '<h2>Heading there?</h2><p>Let ' + who + ' know you’re on the way.</p><div class="row"><input id="g-name" maxlength="24" placeholder="Your first name" autocomplete="given-name" value="' + esc(me ? me.name : '') + '"><button class="go" id="g-go">🏃 Heading there</button></div>'
        + (err ? '<div class="err">' + esc(err) + '</div>' : '');
    var go = document.getElementById('g-go'), cancel = document.getElementById('g-cancel');
    if (go) go.onclick = function () { send('heading'); };
    if (cancel) cancel.onclick = function () { send('cancelled'); };
  }
  function send(state) {
    var me = load() || {};
    var name = state === 'heading' ? (document.getElementById('g-name') || {}).value || '' : me.name || '';
    name = name.trim();
    if (state === 'heading' && !name) { drawGuest('Add your first name so they know who’s coming.'); return; }
    fetch(location.pathname, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name, key: me.key || null, state: state }) })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.ok) {
          var msg = res && res.error === 'spot_ended' ? 'This spot just ended.' : res && res.error === 'too_many_guests' ? 'Lots of people are already heading there.' : res && res.error === 'bad_name' ? 'Use up to 24 characters for your name.' : 'Couldn’t send that. Try again.';
          drawGuest(msg); return;
        }
        save({ key: res.key, name: name, heading: state === 'heading' });
        drawGuest();
      })
      .catch(function () { drawGuest('Couldn’t send that. Check your connection.'); });
  }
  function draw() { spot.innerHTML = renderSpot(data); drawGuest(); }
  drawGuest();
  // Live: re-read every 20s while the page is visible, and right away on return.
  function refresh() {
    if (document.hidden) return;
    fetch(location.pathname + '?json=1', { cache: 'no-store' }).then(function (r) { return r.json(); })
      .then(function (d) { if (d && d.status) { data = d; draw(); } }).catch(function () {});
  }
  setInterval(refresh, 20000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  setInterval(function () { if (data.status === 'live') spot.innerHTML = renderSpot(data); }, 30000);
})();
</script>`;
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch (e) { return {}; } }
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 4096) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch (e) { resolve({}); } });
    req.on('error', () => resolve({}));
  });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GUEST_ERRORS = ['spot_ended', 'too_many_guests', 'bad_name', 'bad_state', 'spot_not_found', 'content_not_allowed'];

module.exports = async (req, res) => {
  const q = req.query || {};
  const token = String(q.t || '').slice(0, 32);

  if (req.method === 'POST') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    if (!TOKEN_RE.test(token)) { res.statusCode = 404; return res.end(JSON.stringify({ ok: false, error: 'spot_not_found' })); }
    const b = await readBody(req);
    const state = b.state === 'cancelled' ? 'cancelled' : 'heading';
    const key = UUID_RE.test(b.key || '') ? b.key : null;
    const name = String(b.name || '').slice(0, 40);
    const { data, error } = await rpc('guest_set_heading', { p_token: token, p_name: name, p_guest_key: key, p_state: state });
    if (error) {
      const code = GUEST_ERRORS.find((c) => String(error).includes(c)) || 'failed';
      res.statusCode = code === 'failed' ? 502 : 400;
      return res.end(JSON.stringify({ ok: false, error: code }));
    }
    return res.end(JSON.stringify({ ok: true, key: data }));
  }

  const data = await fetchSpot(token);

  if (q.json) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.statusCode = data ? 200 : 502;
    return res.end(JSON.stringify(data || { status: 'unavailable' }));
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Never cache a location: an ended spot must stop showing straight away.
  res.setHeader('Cache-Control', 'no-store');
  const title = '📍 A spot was shared with you';
  const desc = 'Open to see where to meet. It updates live and ends when the spot does.';

  if (!data) {
    res.statusCode = 503;
    return res.end(page({ title, desc, body: '<div class="dead"><h1>Can’t reach the dance floor</h1><p>Couldn’t load this spot just now. Try again in a minute.</p></div>' }));
  }
  if (data.status !== 'live') {
    res.statusCode = data.status === 'ended' ? 410 : 404;
    return res.end(page({ title, desc, body: `<div id="spot">${renderSpot(data)}</div>${CTA}` }));
  }
  res.statusCode = 200;
  return res.end(page({
    title, desc,
    body: `<div id="spot">${renderSpot(data)}</div>${guestBoxHTML()}${CTA}`,
    script: clientScript(data, token),
  }));
};

module.exports._renderSpot = renderSpot;
