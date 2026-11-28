// My Spot (2.57.0): the Your spot card on the Rave mode screen, the Drop my
// spot sheet, and the floating 📍 chip. The RPCs (upsert_my_spot,
// extend_my_spot, end_my_spot) are recorded by the stub; a live spot is
// simulated by seeding raver_spots / raver_spot_shares.
const { test, expect } = require('@playwright/test');
const { bootAuthedApp, seedData, collectPageErrors, TEST_UID } = require('./helpers');

const DAY = 86400000;
const MAP = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#0b1410"/></svg>');

const guidance = (raveMode) => ({
  v: 2, first_seen: Date.now() - 3 * DAY, help_level: 'pro',
  realms: { crews: 'claimed', raves: 'claimed', ravers: 'claimed', stats: 'claimed', village: 'claimed' },
  zones: {}, realm_tips_off: {}, tips: {}, hints: {}, setup_items: {},
  quests: { welcome_2_0: true, first_rsvp: true }, skips: 0, fewer_tips_offered: true,
  rave_mode: raveMode ? { festival_id: 'f-today', until: Date.now() + 6 * 3600000 } : null, found_during_rave: [],
});

function todayData({ map = false } = {}) {
  const d = seedData();
  const t = new Date();
  const iso = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
  d.festivals.push({ id: 'f-today', name: 'Solstice Grove', date: iso, days: 2, location: 'Riverside Fields', deleted_at: null, map_url: map ? MAP : null });
  d.raver_festivals.push({ raver_id: 'r-you', festival_id: 'f-today' }, { raver_id: 'r-sam', festival_id: 'f-today' });
  d.raver_spots = [];
  d.raver_spot_shares = [];
  d.raver_spot_heading = [];
  return d;
}

const lastCall = (page, fn) => page.evaluate(f => [...(window.__store.__rpcCalls || [])].reverse().find(c => c.fn === f)?.args || null, fn);

test.describe('My Spot', () => {
  test('empty card and chip, then sharing a described spot to the crew at the rave', async ({ page }) => {
    const errors = collectPageErrors(page);
    await bootAuthedApp(page, { sessionOver: { user_metadata: { guidance: guidance(true) } }, data: todayData() });
    await expect(page.locator('#rave-mode-panel')).toContainText('Let your FAM find you');
    await expect(page.locator('#spot-fab')).toHaveText('📍 Drop my spot');

    await page.locator('#rave-mode-panel >> text=Drop my spot').click();
    const sheet = page.locator('#spot-sheet-overlay');
    await expect(sheet).toHaveClass(/open/);
    await expect(sheet).toContainText('No festival map for Solstice Grove');
    // The crew with someone going is ticked for you.
    await expect(sheet.locator('.ms-crew.on')).toContainText('Bass Syndicate');
    const share = page.locator('#spot-share-btn');
    await expect(share).toBeDisabled();
    await page.fill('#spot-note', 'Main Stage sound booth');
    await page.fill('#spot-landmark', 'pink octopus totem');
    await expect(share).toBeEnabled();
    await expect(share).toHaveText('Share spot with 1 crew');
    await share.click();

    const args = await lastCall(page, 'upsert_my_spot');
    expect(args).toMatchObject({ p_festival_id: 'f-today', p_mode: 'meet', p_map_kind: 'none', p_note: 'Main Stage sound booth', p_landmark: 'pink octopus totem', p_crew_ids: ['c1'] });
    expect(typeof args.p_meet_at).toBe('string');
    await expect(sheet).not.toHaveClass(/open/);
    expect(errors).toEqual([]);
  });

  test('a pinned spot on the festival map, and I\'m here now with a duration', async ({ page }) => {
    await bootAuthedApp(page, { sessionOver: { user_metadata: { guidance: guidance(true) } }, data: todayData({ map: true }) });
    await page.locator('#spot-fab').click();
    const sheet = page.locator('#spot-sheet-overlay');
    await expect(sheet.locator('.ms-map')).toContainText('Tap to place your pin');
    await sheet.locator('text=I\'m here now').click();
    await sheet.locator('.ms-chips >> text=2 hr').click();
    // The map picker's confirm hands the pin back to the sheet.
    await sheet.locator('.ms-map').click();
    await expect(page.locator('#meetup-map-overlay')).toHaveClass(/open/);
    await page.evaluate(() => { mapPinState.pin = { x: 0.5, y: 0.4 }; confirmMeetupMapPin(); });
    await expect(sheet.locator('.ms-map')).toContainText('Tap to move your pin');
    await page.locator('#spot-share-btn').click();
    const args = await lastCall(page, 'upsert_my_spot');
    expect(args).toMatchObject({ p_mode: 'here', p_map_kind: 'festival', p_pin_x: 0.5, p_pin_y: 0.4, p_here_minutes: 120, p_meet_at: null });
  });

  test('a live spot shows on the card with who is heading over; +1 hour and Clear call the RPCs', async ({ page }) => {
    const errors = collectPageErrors(page);
    const d = todayData();
    d.raver_spots.push({ id: 's1', user_id: 'test-user-id', festival_id: 'f-today', mode: 'meet', map_kind: 'none', note: 'Bar by the Ferris wheel', landmark: 'Green flag', status: 'on_way', meet_at: new Date(Date.now() + 3600000).toISOString(), expires_at: new Date(Date.now() + 7200000).toISOString(), ended_at: null });
    d.raver_spot_shares.push({ spot_id: 's1', crew_id: 'c1', removed_at: null });
    await bootAuthedApp(page, { sessionOver: { user_metadata: { guidance: guidance(true) } }, data: d });
    // The stub's user id comes from helpers' TEST_UID.
    const uid = await page.evaluate(() => currentUser.id);
    await page.evaluate(id => { window.__store.raver_spots[0].user_id = id; window.__store.raver_spot_heading.push({ spot_id: 's1', user_id: window.__store.ravers.find(r => r.id === 'r-sam').claimed_by || 'x', guest_name: null, state: 'heading' }); return loadMySpot(true); }, uid);
    const card = page.locator('#rave-mode-panel .ms-live');
    await expect(card).toContainText('Bar by the Ferris wheel');
    await expect(card).toContainText('Shared with Bass Syndicate');
    await expect(card).toContainText('Look for: Green flag');
    await expect(card).toContainText('heading to you');
    await expect(page.locator('#spot-fab')).toContainText('My spot');

    await card.getByRole('button', { name: '+1 hour' }).click();
    expect(await lastCall(page, 'extend_my_spot')).toEqual({ p_minutes: 60 });
    await page.evaluate(() => { window.__store.raver_spots[0].ended_at = new Date().toISOString(); });
    await card.getByRole('button', { name: 'Clear' }).click();
    expect(await lastCall(page, 'end_my_spot')).toEqual({ p_reason: 'cleared' });
    await expect(page.locator('#rave-mode-panel')).toContainText('Let your FAM find you');
    expect(errors).toEqual([]);
  });

  test('turning on Rave mode offers to drop a spot; Not now closes it; off removes the chip', async ({ page }) => {
    await bootAuthedApp(page, { sessionOver: { user_metadata: { guidance: guidance(false) } }, data: todayData() });
    await page.evaluate(() => switchTab('events'));
    await expect(page.locator('#spot-fab')).toHaveCount(0);
    await page.locator('#rave-mode-panel >> text=Turn on Rave mode').click();
    const sheet = page.locator('#spot-sheet-overlay');
    await expect(sheet).toHaveClass(/open/);
    await expect(sheet).toContainText('Rave mode is on.');
    await sheet.locator('text=Not now').click();
    await expect(sheet).not.toHaveClass(/open/);
    await expect(page.locator('#spot-fab')).toHaveCount(1);
    await page.locator('#rave-mode-panel >> text=Turn off').click();
    await expect(page.locator('#spot-fab')).toHaveCount(0);
  });

  // ── Live cards in the Huddle (2.58.0) ──
  function huddleData() {
    const d = todayData({ map: true });
    const soon = new Date(Date.now() + 3600000).toISOString();
    d.huddle_rooms = [{ id: 'room-main', crew_id: 'c1', room_key: 'main', kind: 'main', name: 'Main Huddle', festival_id: null, created_by: TEST_UID, created_at: '2024-01-01T00:00:00Z' }];
    d.huddle_messages = [
      { id: 'hm1', room_id: 'room-main', crew_id: 'c1', sender_id: 'kai-uid', kind: 'meetup', body: 'Bass Tent rail', spot_id: 's-kai', reactions: {}, created_at: new Date(Date.now() - 600000).toISOString(), deleted_at: null, mentions: [] },
      { id: 'hm2', room_id: 'room-main', crew_id: 'c1', sender_id: 'kai-uid', kind: 'meetup', body: 'Old spot by the bar', spot_id: 's-gone', reactions: {}, created_at: new Date(Date.now() - 900000).toISOString(), deleted_at: null, mentions: [] },
    ];
    d.raver_spots.push({ id: 's-kai', user_id: 'kai-uid', festival_id: 'f-today', mode: 'meet', map_kind: 'festival', pin_x: 0.3, pin_y: 0.5, note: 'Bass Tent rail', landmark: 'Big inflatable duck', status: 'on_way', meet_at: soon, expires_at: new Date(Date.now() + 7200000).toISOString(), ended_at: null });
    return d;
  }
  async function openHuddleWith(page, d) {
    await bootAuthedApp(page, { sessionOver: { user_metadata: { guidance: guidance(true) } }, data: d });
    await page.evaluate(async () => { await openHuddle('c1'); });
    await expect(page.locator('#huddle-screen')).toHaveClass(/open/);
  }

  test('a crewmate\'s live spot card: Heading to you, then I made it', async ({ page }) => {
    const errors = collectPageErrors(page);
    await openHuddleWith(page, huddleData());
    const card = page.locator('.hs-card').filter({ hasText: 'Bass Tent rail' }).first();
    await expect(card).toContainText('LIVE');
    await expect(card).toContainText('📍 Meeting point');
    await expect(card).toContainText('Big inflatable duck');
    await expect(card.locator('.hs-map img')).toHaveCount(1);
    await card.getByRole('button', { name: '🏃 Heading to you' }).click();
    expect(await lastCall(page, 'set_spot_heading')).toEqual({ p_spot_id: 's-kai', p_state: 'heading' });
    await expect(card).toContainText('You heading there');
    await card.getByRole('button', { name: '🙌 I made it' }).click();
    expect(await lastCall(page, 'set_spot_heading')).toEqual({ p_spot_id: 's-kai', p_state: 'arrived' });
    await expect(card).toContainText('You made it');
    expect(errors).toEqual([]);
  });

  test('a spot the crew can no longer see shows as ended, with no map or location', async ({ page }) => {
    await openHuddleWith(page, huddleData());
    const card = page.locator('.hs-card.ended');
    await expect(card).toContainText('SPOT ENDED');
    await expect(card).toContainText('Old spot by the bar');
    await expect(card).toContainText('stopped sharing this spot here');
    await expect(card.locator('img')).toHaveCount(0);
  });

  test('your own card has Move / +1 hour / Clear, and a live update changes it in place', async ({ page }) => {
    const d = huddleData();
    d.raver_spots[0].user_id = TEST_UID;
    d.huddle_messages[0].sender_id = TEST_UID;
    await openHuddleWith(page, d);
    const card = page.locator('.hs-card').filter({ hasText: 'LIVE' }).first();
    await expect(card).toContainText('Your spot');
    await expect(card.getByRole('button', { name: 'Move' })).toBeVisible();
    await expect(card.getByRole('button', { name: '+1 hour' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Clear' })).toBeVisible();
    // Moved from another device: realtime refetches and the card shows MOVED.
    await page.evaluate(() => {
      const s = window.__store.raver_spots[0];
      Object.assign(s, { note: 'Sunset Deck stairs', prev_pin_x: 0.3, prev_pin_y: 0.5, pin_x: 0.7, pin_y: 0.4, moved_at: new Date().toISOString() });
      handleHuddleSpotRealtime({ new: { id: 's-kai' } });
    });
    await expect(card).toContainText('Sunset Deck stairs');
    await expect(card.locator('.hs-moved')).toHaveText('MOVED');
    await expect(card.locator('.hs-ghost')).toHaveCount(1);
  });
});
