const { test, expect } = require('@playwright/test');
const { bootAuthedApp, seedData, TEST_UID } = require('./helpers');

// Scout map findings (change_type 'map'): the card shows the organizer's
// image via the fetch-map-image edge function (stubbed), and Approve uploads
// a compressed JPEG to festival-maps under a new file name, then calls
// approve_map_candidate. A finding that would replace a map asks first.

// 2x2 red PNG.
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==';

function seed(currentMap) {
  const data = seedData();
  data.moderators = [{ user_id: TEST_UID, added_at: '2024-01-01T00:00:00Z', added_by: null }];
  data.lineup_candidates = [{
    id: '0b6a2c1e-0000-4000-8000-000000000001', festival_id: 'f1', festival_name: 'Tomorrowland', festival_year: 2099,
    change_type: 'map', status: 'pending', auto_applied: false,
    payload: { image_url: 'https://tomorrowland.example/map.png', current_map_url: currentMap },
    source_urls: ['https://tomorrowland.example/info'], confidence: 'high', confidence_score: null,
    source_trust: 'official', notes: 'Festival map posted on the info page', flags: currentMap ? ['replaces_map'] : [],
    created_at: '2099-01-01T00:00:00Z',
  }];
  data.__rpc = { approve_map_candidate: { kind: 'map', festival_id: 'f1', replaced: !!currentMap } };
  return data;
}

async function stubMapFetch(page) {
  await page.evaluate((b64) => {
    window.__invokes = [];
    window.__uploads = [];
    sb.functions = { invoke: async (name, { body }) => {
      window.__invokes.push({ name, body });
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      return { data: new Blob([bytes], { type: 'application/octet-stream' }), error: null };
    } };
    // Like the real approve_map_candidate, mark the finding approved so the
    // dashboard's reload no longer lists it.
    const rpc = sb.rpc.bind(sb);
    sb.rpc = (fn, args) => {
      if (fn === 'approve_map_candidate') {
        const row = (window.__store.lineup_candidates || []).find(r => r.id === args.p_id);
        if (row) row.status = 'approved';
      }
      return rpc(fn, args);
    };
    sb.storage = { from(bucket) { return {
      upload(path, blob, opts) { window.__uploads.push({ bucket, path, type: blob.type, upsert: opts && opts.upsert }); return Promise.resolve({ data: { path }, error: null }); },
      getPublicUrl(path) { return { data: { publicUrl: `https://tvpgopciioqbqmjjjigh.supabase.co/storage/v1/object/public/${bucket}/${path}` } }; },
    }; } };
  }, PNG_B64);
}

test('a map finding shows the found image and Approve saves it as this moderator', async ({ page }) => {
  await bootAuthedApp(page, { data: seed(null) });
  await stubMapFetch(page);
  await page.evaluate(async () => { modDashTab = 'scout'; await openModDashboard(); });

  const card = page.locator('#scout-cand-0b6a2c1e-0000-4000-8000-000000000001');
  await expect(card.locator('img')).toBeVisible();
  expect(await page.evaluate(() => window.__invokes)).toEqual([{ name: 'fetch-map-image', body: { candidate_id: '0b6a2c1e-0000-4000-8000-000000000001' } }]);

  await card.getByRole('button', { name: /Approve/ }).click();
  await expect(card).toHaveCount(0);

  const uploads = await page.evaluate(() => window.__uploads);
  expect(uploads).toHaveLength(1);
  expect(uploads[0].bucket).toBe('festival-maps');
  expect(uploads[0].path).toMatch(/^festivals\/f1-\d+\.jpg$/);
  expect(uploads[0].type).toBe('image/jpeg');
  expect(uploads[0].upsert).toBe(false);

  const calls = await page.evaluate(() => window.__store.__rpcCalls.filter(c => /candidate/.test(c.fn)));
  expect(calls).toHaveLength(1);
  expect(calls[0].fn).toBe('approve_map_candidate');
  expect(calls[0].args.p_map_url).toBe(`https://tvpgopciioqbqmjjjigh.supabase.co/storage/v1/object/public/festival-maps/${uploads[0].path}`);
  expect(await page.evaluate(() => getFestival('f1').mapUrl)).toBe(calls[0].args.p_map_url);
});

test('approving a map that replaces one asks first, and Cancel saves nothing', async ({ page }) => {
  await bootAuthedApp(page, { data: seed('https://tvpgopciioqbqmjjjigh.supabase.co/storage/v1/object/public/festival-maps/festivals/f1.jpg') });
  await stubMapFetch(page);
  await page.evaluate(async () => { modDashTab = 'scout'; await openModDashboard(); });

  const card = page.locator('#scout-cand-0b6a2c1e-0000-4000-8000-000000000001');
  await expect(card).toContainText('Replaces current map');
  await expect(card.locator('img')).toBeVisible();

  await card.getByRole('button', { name: /Approve/ }).click();
  await expect(page.locator('#confirm-overlay')).toHaveClass(/open/);
  await expect(page.locator('#confirm-title')).toHaveText('Replace the map?');
  await page.locator('#confirm-cancel-btn').click();
  expect(await page.evaluate(() => window.__uploads)).toHaveLength(0);

  await card.getByRole('button', { name: /Approve/ }).click();
  await page.locator('#confirm-ok-btn').click();
  await expect(card).toHaveCount(0);
  expect(await page.evaluate(() => window.__uploads)).toHaveLength(1);
});

test('a finding whose image fails to load says so and stays reviewable', async ({ page }) => {
  await bootAuthedApp(page, { data: seed(null) });
  await page.evaluate(() => { sb.functions = { invoke: async () => ({ data: null, error: new Error('upstream') }) }; });
  await page.evaluate(async () => { modDashTab = 'scout'; await openModDashboard(); });

  const card = page.locator('#scout-cand-0b6a2c1e-0000-4000-8000-000000000001');
  await expect(card).toContainText("Couldn't load this image");
  await expect(card.getByRole('button', { name: /Reject/ })).toBeVisible();
});
