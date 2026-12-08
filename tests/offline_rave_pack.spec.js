// Offline rave pack: after a good load, raves you're going to soon keep their
// lineup, set times, your picks and the crew's Rave Plan on the device, so the
// Rave Plan still opens at the festival with no signal.
const { test, expect } = require('@playwright/test');
const { bootAuthedApp, seedData, TEST_UID } = require('./helpers');

// A reload must reach the stub, not a service-worker copy of supabase-js.
test.use({ serviceWorkers: 'block' });

const PACK_KEY = 'rf_offline_rave_pack_v1';
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// Bass Syndicate (c1) going to Tomorrowland (f1), moved to ten days from now.
function packData() {
  const data = seedData();
  const d = day(10);
  data.festivals[0].date = d;
  data.artists = data.artists.concat([{ id: 'a2', name: 'Amelie Lens', genres: ['techno'] }]);
  data.artist_festival_appearances = [
    { id: 1, artist_id: 'a1', festival_id: 'f1', is_headliner: true, night: null, note: null, start_at: `${d}T20:00:00Z`, end_at: `${d}T21:30:00Z`, stage: 'Mainstage' },
    { id: 2, artist_id: 'a2', festival_id: 'f1', is_headliner: false, night: null, note: null, start_at: `${d}T22:00:00Z`, end_at: `${d}T23:00:00Z`, stage: 'Freedom' },
  ];
  data.raver_artist_plans = [{ raver_id: 'r-you', artist_id: 'a1', festival_id: 'f1' }];
  data.game_plans = [{ id: 'gp1', crew_id: 'c1', festival_id: 'f1', created_by: TEST_UID, theme_text: null }];
  data.game_plan_items = [
    { id: 'gpi1', game_plan_id: 'gp1', crew_id: 'c1', kind: 'task', text: 'Pack the totem lights', is_done: false, deleted_at: null, created_at: '2026-01-01T00:00:00Z' },
  ];
  data.set_meetups = [];
  return data;
}

const pack = page => page.evaluate(k => JSON.parse(localStorage.getItem(k) || 'null'), PACK_KEY);

test('a good load packs the lineup, set times, picks and Rave Plan for upcoming raves', async ({ page }) => {
  await bootAuthedApp(page, { data: packData() });
  await expect.poll(() => pack(page).then(p => p && p.festivalIds), { timeout: 10000 }).toEqual(['f1']);
  const p = await pack(page);
  expect(p.setTimes.f1.map(r => r.artist_id).sort()).toEqual(['a1', 'a2']);
  expect(p.plans.map(r => r.artist_id)).toEqual(['a1']);
  expect(p.artists.map(a => a.name).sort()).toEqual(['Amelie Lens', 'Charlotte de Witte']);
  expect(p.gamePlans['c1|f1'].items.map(i => i.text)).toEqual(['Pack the totem lights']);
});

test('far-off raves are not packed', async ({ page }) => {
  await bootAuthedApp(page);  // seed raves are in 2099
  await page.waitForTimeout(1500);
  expect(await pack(page)).toBeNull();
});

test('with no signal, the Rave Plan opens from the pack with its lineup', async ({ page }) => {
  await bootAuthedApp(page, { data: packData() });
  await expect.poll(() => pack(page).then(p => !!p), { timeout: 10000 }).toBe(true);
  await page.addInitScript(() => { window.__stubOffline = true; });
  await page.reload();
  await page.locator('#main-app').waitFor({ state: 'visible' });
  await expect(page.locator('#offline-banner')).toContainText('Showing saved crews & lineups from');
  await page.evaluate(() => document.querySelectorAll('.modal-overlay.open').forEach(o => o.classList.remove('open')));
  await page.evaluate(async () => { await openDetail('c1', { tab: 'gameplan' }); });
  const panel = page.locator('#crew-feature-panel-raveplan');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('Pack the totem lights');
  await panel.locator('.game-plan-section-tab[data-section="lineup"]').click();
  const names = await page.locator('#game-plan-section-lineup .gp-lineup-name b').allTextContents();
  expect(names).toEqual(['Charlotte de Witte', 'Amelie Lens']);
});

test('signing out removes the pack', async ({ page }) => {
  await bootAuthedApp(page, { data: packData() });
  await expect.poll(() => pack(page).then(p => !!p), { timeout: 10000 }).toBe(true);
  await page.evaluate(() => doLogout());
  await expect(page.locator('#auth-screen')).not.toHaveClass(/hidden/);
  expect(await pack(page)).toBeNull();
});
