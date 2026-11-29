// api/spot.js: /s/:token is the live link page for a shared spot (My Spot).
// The handler gets stubbed-RPC tests for each response shape, the guest
// "Heading there" POST, and the privacy rules: the link preview never
// carries a name or location, and nothing is cached.
const { test, expect } = require('@playwright/test');

const TOKEN = '0123456789abcdef';
const live = (extra = {}) => ({
  status: 'live', owner_name: 'Jay', owner_avatar_url: null, owner_gradient: 'linear-gradient(135deg,#FF2D78,#BF00FF)',
  festival_name: 'Solstice Grove', festival_location: 'Riverside Fields', festival_map_url: 'https://example.com/map.png',
  mode: 'meet', map_kind: 'festival', status_ring: 'on_way', pin_x: 0.5, pin_y: 0.3, lat: null, lng: null, accuracy_m: null,
  note: 'Main Stage sound booth', landmark: 'Pink octopus totem', landmark_photo_url: null,
  meet_at: new Date(Date.now() + 3600000).toISOString(), expires_at: new Date(Date.now() + 7200000).toISOString(),
  updated_at: new Date().toISOString(), moved_at: null, ...extra,
});

async function call({ query, method = 'GET', body }, rpcResult, { ok = true } = {}) {
  const handler = require('../api/spot.js');
  const prevFetch = global.fetch;
  const prevKey = process.env.SUPABASE_ANON_KEY;
  const calls = [];
  process.env.SUPABASE_ANON_KEY = 'test-anon';
  global.fetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    const r = typeof rpcResult === 'function' ? rpcResult(url, JSON.parse(opts.body)) : rpcResult;
    return { ok, json: async () => r };
  };
  try {
    const out = { headers: {}, status: 200 };
    await handler({ query, method, body }, {
      setHeader(k, v) { out.headers[k] = v; },
      set statusCode(c) { out.status = c; },
      get statusCode() { return out.status; },
      end(b) { out.body = b; },
    });
    return { ...out, calls };
  } finally {
    global.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY = prevKey;
  }
}

test.describe('spot live link page (api/spot.js)', () => {
  test('a live spot: map pin, note, landmark, guest box; never cached', async () => {
    const r = await call({ query: { t: TOKEN } }, live());
    expect(r.status).toBe(200);
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(r.body).toContain('Jay’s meeting point');
    expect(r.body).toContain('Main Stage sound booth');
    expect(r.body).toContain('Pink octopus totem');
    expect(r.body).toContain('https://example.com/map.png');
    expect(r.body).toContain('id="guest"');
    expect(r.calls[0].url).toMatch(/rpc\/get_shared_spot$/);
    expect(r.calls[0].body).toEqual({ p_token: TOKEN });
  });

  test('the link preview is a plain branded card: no name, festival or location in the head', async () => {
    const r = await call({ query: { t: TOKEN } }, live());
    const head = r.body.split('<body>')[0];
    expect(head).toContain('og:title" content="📍 A spot was shared with you"');
    for (const leak of ['Jay', 'Solstice', 'Main Stage', 'map.png', 'octopus']) expect(head).not.toContain(leak);
  });

  test('a street spot draws OSM tiles and the accuracy; text is escaped', async () => {
    const r = await call({ query: { t: TOKEN } }, live({ map_kind: 'street', pin_x: null, pin_y: null, lat: 28.543, lng: -81.3801, accuracy_m: 25, note: 'Side door <script>x</script>' }));
    expect(r.body).toMatch(/tile\.openstreetmap\.org\/17\//);
    expect(r.body).toContain('±25 m');
    expect(r.body).toContain('Side door &lt;script&gt;x&lt;/script&gt;');
    expect(r.body).not.toContain('Side door <script>');
  });

  test('ended and unknown spots show no location and no guest box', async () => {
    const ended = await call({ query: { t: TOKEN } }, { status: 'ended', owner_name: 'Jay', festival_name: 'Solstice Grove' });
    expect(ended.status).toBe(410);
    expect(ended.body).toContain('This spot has ended');
    expect(ended.body).not.toContain('id="guest"');
    const gone = await call({ query: { t: TOKEN } }, { status: 'not_found' });
    expect(gone.status).toBe(404);
    expect(gone.body).toContain('doesn’t exist');
  });

  test('a malformed token never reaches the database', async () => {
    const r = await call({ query: { t: 'not-a-token' } }, live());
    expect(r.status).toBe(404);
    expect(r.calls).toHaveLength(0);
  });

  test('?json=1 returns the payload for the live refresh', async () => {
    const r = await call({ query: { t: TOKEN, json: '1' } }, live());
    expect(r.headers['Cache-Control']).toBe('no-store');
    expect(JSON.parse(r.body).status).toBe('live');
  });

  test('guest Heading there posts to guest_set_heading and hands back the key; bad keys are dropped', async () => {
    const key = '11111111-2222-3333-4444-555555555555';
    const ok = await call({ query: { t: TOKEN }, method: 'POST', body: { name: 'Sam', state: 'heading', key: 'not-a-uuid' } }, key);
    expect(JSON.parse(ok.body)).toEqual({ ok: true, key });
    expect(ok.calls[0].url).toMatch(/rpc\/guest_set_heading$/);
    expect(ok.calls[0].body).toEqual({ p_token: TOKEN, p_name: 'Sam', p_guest_key: null, p_state: 'heading' });
    const cancel = await call({ query: { t: TOKEN }, method: 'POST', body: { name: 'Sam', state: 'cancelled', key } }, key);
    expect(cancel.calls[0].body).toMatchObject({ p_guest_key: key, p_state: 'cancelled' });
  });

  test('guest errors come back as short codes the page understands', async () => {
    const r = await call({ query: { t: TOKEN }, method: 'POST', body: { name: 'Sam', state: 'heading' } }, { message: 'spot_ended' }, { ok: false });
    expect(r.status).toBe(400);
    expect(JSON.parse(r.body)).toEqual({ ok: false, error: 'spot_ended' });
  });
});
