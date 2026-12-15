const CACHE = 'ravefam-v14';
// jsQR is no longer precached — the app fetches it on demand, and only on
// browsers without BarcodeDetector, so precaching it cost every install ~250KB
// for a decoder most never use. The cache-first handler below still stores it
// the first time someone actually opens the scanner.
const PRECACHE = [
  '/',
  '/app.html',
  '/qrcode.min.js',
  // The app's first statement is supabase.createClient(): without this file
  // in the cache the cached app.html can't boot offline.
  '/supabase-2.117.3.min.js',
  // Offline set alerts (iOS app). Small; the app runs without it.
  '/native-set-alerts.js',
  '/manifest.json',
  // Self-hosted fonts (M10): the latin files, so an offline cold start draws
  // in the real fonts. latin-ext files are cached by the cache-first handler
  // the first time a page needs them. File names aren't versioned: bump CACHE
  // when webfonts/ changes.
  '/webfonts/fonts.css',
  '/webfonts/dm-sans-latin-400-700.woff2',
  '/webfonts/outfit-latin-400-900.woff2',
  '/webfonts/urbanist-latin-800-900.woff2',
  '/webfonts/fraunces-latin-700-900.woff2',
  '/webfonts/orbitron-latin-400-900.woff2',
  '/webfonts/courier-prime-latin-400.woff2',
  '/webfonts/courier-prime-latin-700.woff2',
];

// How long a page load waits on the network before the cached copy is shown.
// A festival connection is often "up" but crawling; without a limit the cached
// app is never reached and the loader spins.
const HTML_TIMEOUT_MS = 4000;
// Same idea for the Google Fonts stylesheet the Lineup Explorer pages link in
// <head>: it blocks the first paint, so a crawling connection left the page
// blank. After this long the page draws with the cached (or system) fonts.
const FONT_CSS_TIMEOUT_MS = 3000;

// A copy stored from a followed redirect (/app.html -> /app above) is marked
// redirected, and browsers refuse such a response for a page load: the app
// opened to a blank error instead of the cached copy. Serve its body plain.
async function plainResponse(res) {
  if (!res || !res.redirected) return res;
  const body = await res.blob();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

// The iOS app opens /app (capacitor.config.json server.url); the installed
// web app opens /app.html, which Vercel's cleanUrls redirects to /app. /app
// only exists behind cleanUrls (not on a plain static server), so it's cached
// best-effort: one missing URL in addAll would fail the whole install.
const PRECACHE_OPTIONAL = ['/app'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(PRECACHE).then(() => Promise.all(PRECACHE_OPTIONAL.map(u => c.add(u).catch(() => {})))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function isExplorer(url) {
  try {
    const u = new URL(url);
    return u.origin === self.location.origin && u.pathname.startsWith('/lineup-explorer/');
  } catch (e) { return false; }
}

// The Lineup Explorer asks for its page and assets to be kept for offline use
// once a member opens it (the first visit happens before this worker controls
// the page, so the fetch handler never saw it). Same-origin paths only.
self.addEventListener('message', e => {
  const d = e.data || {};
  if (d.type !== 'rf-cache-urls' || !Array.isArray(d.urls)) return;
  const urls = d.urls.filter(u => isExplorer(new URL(u, self.location.origin).href)).slice(0, 10);
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(urls.map(u =>
    fetch(u, { credentials: 'same-origin' }).then(res => { if (res.ok) return c.put(u, res); }).catch(() => {})
  ))));
});

function isHTMLRequest(req) {
  return req.mode === 'navigate' ||
    (req.headers.get('accept') || '').includes('text/html');
}

const PASSTHROUGH_HOSTS = [
  'supabase.co',
  'challenges.cloudflare.com', // Turnstile — Cloudflare forbids caching api.js
  'nominatim.openstreetmap.org',
  'open-meteo.com',
];

// Always go to network for the Supabase API and external resources — includes
// Nominatim (rave location autocomplete + geocoding) and Open-Meteo (rave
// weather chips), whose responses shouldn't be served from the SW cache.
// Matched on the parsed hostname: testing the whole URL for 'cdn.' also matched
// same-origin URLs that merely mentioned it in a path or query string, quietly
// taking them out of the cache.
function isPassthrough(url) {
  let host;
  try { host = new URL(url).hostname; } catch (e) { return false; }
  if (host.startsWith('fonts.') || host.startsWith('cdn.')) return true;
  return PASSTHROUGH_HOSTS.some(h => host === h || host.endsWith('.' + h));
}

function isGoogleFontCSS(url) {
  try { return new URL(url).hostname === 'fonts.googleapis.com'; } catch (e) { return false; }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = req.url;
  if (req.method === 'GET' && isGoogleFontCSS(url)) {
    const net = fetch(req).then(res => {
      // A plain <link> fetches it no-cors, so a good answer is opaque.
      if (res && (res.ok || res.type === 'opaque')) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(req, clone));
      }
      return res;
    });
    e.respondWith((async () => {
      let first = null;
      try {
        first = await Promise.race([net, new Promise(resolve => setTimeout(() => resolve(null), FONT_CSS_TIMEOUT_MS))]);
      } catch (err) { /* offline */ }
      return first || (await caches.match(req)) || new Response('', { headers: { 'Content-Type': 'text/css' } });
    })());
    e.waitUntil(net.catch(() => {}));
    return;
  }
  if (isPassthrough(url)) return;
  if (req.method !== 'GET') return;

  // Network-first for HTML/navigation: the whole app lives in app.html,
  // so this guarantees every new deploy is picked up on reload. We fall
  // back to the cached copy when the network is unavailable, or slower than
  // HTML_TIMEOUT_MS.
  if (isHTMLRequest(req)) {
    const net = fetch(req).then(res => {
      if (res && res.ok) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(req, clone));
      }
      return res;
    });
    const cachedCopy = async () => plainResponse(
      (await caches.match(req)) ||
      // A Lineup Explorer page opened from a reminder (?view=now) or with any
      // other query string still has its plain copy cached.
      (isExplorer(url) && await caches.match(req, { ignoreSearch: true })) ||
      // An app page with a query string (?rave=…, ?crew=…, ?join=…) opens the
      // cached app, which reads the query itself.
      (await caches.match('/app')) ||
      (await caches.match('/app.html')) ||
      (await caches.match('/')));
    e.respondWith((async () => {
      try {
        const slow = new Promise(resolve => setTimeout(() => resolve(null), HTML_TIMEOUT_MS));
        const first = await Promise.race([net, slow]);
        if (first) return first;
        // Network is slow: show what we have. The fetch keeps going (waitUntil
        // below) and refreshes the cache for the next load.
        return (await cachedCopy()) || (await net);
      } catch (err) {
        return (await cachedCopy()) || Response.error();
      }
    })());
    e.waitUntil(net.catch(() => {}));
    return;
  }

  // Network-first for the Lineup Explorer's shared script and styles: they
  // change with every explorer release but keep the same URL, so cache-first
  // pinned phones to whatever version they first saw. The cached copy is the
  // offline fallback (Phase 4b: the page works at the festival without signal).
  if (isExplorer(url)) {
    e.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE).then(c => c.put(req, clone));
        }
        return res;
      }).catch(async () => (await caches.match(req)) || Response.error())
    );
    return;
  }

  // Cache-first for other same-origin static assets (vendor libs, icons).
  e.respondWith(
    caches.match(req).then(cached => cached || fetch(req).then(res => {
      if (res.ok) {
        const clone = res.clone();
        caches.open(CACHE).then(c => c.put(req, clone));
      }
      return res;
    }))
  );
});

self.addEventListener('push', e => {
  const data = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(data.title || 'RaveFAM', {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: data.tag,
    data: { crewId: data.crewId, roomId: data.roomId, messageId: data.messageId, briefing: data.briefing, url: data.url }
  }));
});

// Same project/anon key app.html uses (SUPA_URL/SUPA_KEY there) -- public by
// design, just enough to call the rate-limited log_push_click RPC.
const SUPA_URL = 'https://tvpgopciioqbqmjjjigh.supabase.co';
const SUPA_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InR2cGdvcGNpaW9xYnFtampqaWdoIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA3NTY2OTUsImV4cCI6MjA5NjMzMjY5NX0.DAgcx2UsGV1gUCQzHdGmv1Pu0rXlJdQxhn-bf1wGsiI';

function logPushClick(messageId, crewId) {
  return fetch(`${SUPA_URL}/rest/v1/rpc/log_push_click`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'apikey': SUPA_ANON_KEY, 'Authorization': `Bearer ${SUPA_ANON_KEY}` },
    body: JSON.stringify({ p_message_id: messageId || null, p_crew_id: crewId || null })
  }).catch(() => {});
}

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const { messageId, crewId, roomId, briefing, url: target } = e.notification.data || {};

  // Set reminders (send-set-reminders) carry their own page: the explorer's
  // On deck view. Reuse a tab already on that lineup, else open one.
  if (target && isExplorer(new URL(target, self.location.origin).href)) {
    const path = new URL(target, self.location.origin).pathname;
    e.waitUntil(clients.matchAll({ type: 'window' }).then(list => {
      for (const c of list) {
        if (new URL(c.url).pathname === path && 'navigate' in c) return c.navigate(target).then(w => (w || c).focus()).catch(() => clients.openWindow(target));
      }
      return clients.openWindow(target);
    }));
    return;
  }

  // Carry the notification's target through to the app. A cold start gets it as
  // query params; an already-open window gets it by postMessage, because
  // focusing a client doesn't navigate it — which is why tapping a push used to
  // drop you wherever you happened to be.
  // The post-fest push (send-lineup-alerts) opens a rave: /app.html?rave=<slug>.
  // Rave day / spot pushes (send-spot-push) open Rave mode: /app.html?ravemode=<slug>.
  let rave = null, ravemode = null;
  try {
    if (target) {
      const sp = new URL(target, self.location.origin).searchParams;
      rave = sp.get('rave');
      ravemode = sp.get('ravemode');
    }
  } catch (err) {}
  const params = new URLSearchParams();
  if (crewId)    params.set('crew', crewId);
  if (roomId)    params.set('room', roomId);
  if (messageId) params.set('msg', messageId);
  if (briefing)  params.set('briefing', briefing);  // Mission Briefing nudge (send-lineup-alerts)
  if (rave && !crewId) params.set('rave', rave);
  if (ravemode && !crewId) params.set('ravemode', ravemode);
  const qs = params.toString();
  const url = qs ? `/app.html?${qs}` : '/app.html';

  e.waitUntil(Promise.all([
    logPushClick(messageId, crewId),
    clients.matchAll({ type: 'window' }).then(list => {
      for (const c of list) {
        if ('focus' in c) {
          if (crewId) c.postMessage({ type: 'rf-huddle-deeplink', crewId, roomId, messageId, briefing });
          else if (rave) c.postMessage({ type: 'rf-rave-deeplink', slug: rave });
          else if (ravemode) c.postMessage({ type: 'rf-ravemode-deeplink', slug: ravemode });
          return c.focus();
        }
      }
      return clients.openWindow(url);
    })
  ]));
});
