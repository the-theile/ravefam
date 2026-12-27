const { test, expect } = require('@playwright/test');
const { bootAuthedApp, seedData, TEST_UID } = require('./helpers');

async function refetch(page, expr) {
  return page.evaluate(async (src) => { await loadAllData(); return eval(src); }, expr);
}

test.describe('crews', () => {
  test('crew detail lists both members', async ({ page }) => {
    await bootAuthedApp(page);
    await page.locator('#crew-grid .crew-card .crew-row-open').first().click();
    // The roster lives in the Crew Manifest sheet and shows first names only.
    await page.locator('#page-crew-detail .crew-feed-faces').click();
    const detail = page.locator('#crew-manifest-content');
    await expect(detail).toContainText('Theile');
    await expect(detail).toContainText('Sam');
  });

  test('editing a crew name persists', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(() => {
      showCrewEditModal('c1');
      document.getElementById('crew-edit-name-input').value = 'Bass Syndicate II';
      saveCrewEdit();
    });
    const name = await refetch(page, "crews.find(c=>String(c.id)==='c1').name");
    expect(name).toBe('Bass Syndicate II');
  });

  test('changing crew status persists (recruiting → locked-in)', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(async () => { await sb.from('crews').update({ status: 'locked-in' }).eq('id', 'c1'); });
    const status = await refetch(page, "crews.find(c=>String(c.id)==='c1').status");
    expect(status).toBe('locked-in');
  });

  test('opening a freshly-created crew to recruiting works after the temp id resolves', async ({ page }) => {
    // Regression test: createCrew() renders the detail page immediately with a
    // client-side temp id, then swaps in the real DB id once the insert
    // resolves. If the detail page isn't re-rendered on that swap, the "Open
    // the doors" button keeps calling setStatus() with the
    // stale temp id — getCrew() then finds nothing, and the (sole, actual)
    // Crew Lead gets a misleading "Only the Crew Lead can change the status"
    // toast.
    await bootAuthedApp(page);

    await page.evaluate(() => {
      document.getElementById('crew-name-input').value = 'Our House';
      createCrew();
    });

    // Wait for the temp -> real id swap (the async dbSaveCrew().then()) to land.
    await expect
      .poll(() => page.evaluate(() => crews.find(c => c.name === 'Our House')?.id))
      .not.toMatch(/^temp_/);

    // The status control lives in the roster sheet.
    await page.locator('#page-crew-detail .crew-feed-faces').click();
    await page.locator('#crew-manifest-content .btn-status-cta', { hasText: 'Open the doors' }).click();
    await page.locator('#status-warn-modal .btn-primary').click();

    await expect(page.locator('#toast')).not.toContainText('Only the Crew Lead');
    const status = await page.evaluate(() => crews.find(c => c.name === 'Our House')?.status);
    expect(status).toBe('recruiting');
  });

  test('deleting a crew removes it and its memberships', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(async () => { await deleteCrew('c1', 'test cleanup'); });
    // Soft delete: gone from live app state and future re-fetches, but the
    // underlying rows persist with deleted_at set (see soft_delete.spec.js).
    const gone = await refetch(page, "crews.some(c=>String(c.id)==='c1')");
    expect(gone).toBe(false);
    const crewRow = await page.evaluate(() => window.__store.crews.find(c => c.id === 'c1'));
    expect(crewRow.deleted_at).toBeTruthy();
    expect(crewRow.delete_reason).toBe('test cleanup');
    const members = await page.evaluate(() => window.__store.crew_members.filter(m => m.crew_id === 'c1'));
    expect(members.length).toBeGreaterThan(0);
    expect(members.every(m => m.deleted_at)).toBe(true);

    const audit = await page.evaluate(() =>
      window.__store.audit_logs.filter(a => a.action === 'crew.delete' && a.entity_id === 'c1'));
    expect(audit.length).toBe(1);
    expect(audit[0].reason).toBe('test cleanup');
  });

  test('crew search shows no card for an unknown query, restores on clear', async ({ page }) => {
    await bootAuthedApp(page);
    await page.fill('#crew-search', 'zzz-no-match');
    await page.evaluate(() => renderCrews());
    await expect(page.locator('#crew-grid .crew-card')).toHaveCount(0);
    await page.fill('#crew-search', '');
    await page.evaluate(() => renderCrews());
    await expect(page.locator('#crew-grid .crew-card')).toHaveCount(1);
  });

  // Two crews: c1 (Bass Syndicate, visible) and c2 (a secret crew).
  function seedTwoCrews() {
    const data = seedData();
    data.crews.push({
      id: 'c2', name: 'Night Shift', color: '#00F5FF',
      gradient: 'linear-gradient(90deg,#00F5FF,#BF00FF)', status: 'secret',
      leader_id: TEST_UID, totem_photo_url: null, totem_icon: null, invite_token: 'inv-c2',
      created_at: '2024-02-01T00:00:00Z', deleted_at: null,
    });
    data.crew_members.push({ crew_id: 'c2', raver_id: 'r-you', added_at: '2024-02-01T00:00:00Z', added_by: TEST_UID, deleted_at: null });
    return data;
  }

  test('crew list is an accordion: one row open, tapping toggles it', async ({ page }) => {
    await bootAuthedApp(page, { data: seedTwoCrews() });
    const cards = page.locator('#crew-grid .crew-card');
    await expect(cards).toHaveCount(2);
    await expect(page.locator('#crew-grid .crew-card.is-open')).toHaveCount(1);

    const closed = page.locator('#crew-grid .crew-card:not(.is-open)');
    const closedId = await closed.getAttribute('data-crew-id');
    await closed.locator('.crew-row-toggle').click();
    const nowOpen = page.locator(`#crew-grid .crew-card[data-crew-id="${closedId}"]`);
    await expect(nowOpen).toHaveClass(/is-open/);
    await expect(nowOpen.locator('.crew-row-toggle')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#crew-grid .crew-card.is-open')).toHaveCount(1);

    // Tapping the open row collapses everything, and it stays collapsed across re-renders.
    await nowOpen.locator('.crew-row-toggle').click();
    await expect(page.locator('#crew-grid .crew-card.is-open')).toHaveCount(0);
    await page.evaluate(() => renderCrews());
    await expect(page.locator('#crew-grid .crew-card.is-open')).toHaveCount(0);
  });

  test('visibility eye only shows on the open row, crossed out for secret crews', async ({ page }) => {
    await bootAuthedApp(page, { data: seedTwoCrews() });
    await expect(page.locator('#crew-grid .crew-row-eye')).toHaveCount(1);
    await expect(page.locator('#crew-grid .crew-row-toggle .crew-row-eye')).toHaveCount(0);

    await page.locator('#crew-grid .crew-card[data-crew-id="c2"] .crew-row-toggle').click();
    await expect(page.locator('#crew-grid .crew-card[data-crew-id="c2"] .crew-row-eye.eye-secret')).toHaveCount(1);
    await page.locator('#crew-grid .crew-card[data-crew-id="c1"] .crew-row-toggle').click();
    await expect(page.locator('#crew-grid .crew-card[data-crew-id="c1"] .crew-row-eye.eye-open')).toHaveCount(1);
  });

  test('a collapsed row carries the Huddle unread badge', async ({ page }) => {
    const data = seedTwoCrews();
    data.huddle_rooms = [
      { id: 'room-main', crew_id: 'c1', room_key: 'main', kind: 'main', name: 'Main Huddle', festival_id: null, created_by: TEST_UID, created_at: '2024-01-01T00:00:00Z' },
    ];
    data.huddle_messages = [
      { id: 'm1', room_id: 'room-main', crew_id: 'c1', sender_id: 'kai-uid', kind: 'text', body: 'yo', reactions: {}, created_at: '2099-01-01T00:00:00Z', deleted_at: null },
    ];
    await bootAuthedApp(page, { data });
    await page.evaluate(() => loadHuddleActivityCache());
    await page.locator('#crew-grid .crew-card[data-crew-id="c2"] .crew-row-toggle').click();
    const c1 = page.locator('#crew-grid .crew-card[data-crew-id="c1"]');
    await expect(c1.locator('.crew-row-badge')).toHaveText('1');
    await expect(c1.locator('.huddle-cta-btn')).toHaveCount(0);
  });

  test('collapsed rows show a small avatar stack and dim the stripe of secret crews', async ({ page }) => {
    await bootAuthedApp(page, { data: seedTwoCrews() });
    const c2 = page.locator('#crew-grid .crew-card[data-crew-id="c2"]');
    await expect(c2).not.toHaveClass(/is-open/);
    await expect(c2).toHaveClass(/is-secret/);
    await expect(c2.locator('.crew-row-avs .avatar')).toHaveCount(1);
    const filter = await c2.locator('.crew-row-stripe').evaluate(el => getComputedStyle(el).filter);
    expect(filter).toContain('grayscale');
    // The open row drops the mini stack — the full roster is in its body.
    await expect(page.locator('#crew-grid .crew-card.is-open .crew-row-avs')).toHaveCount(0);
  });

  test('the open row previews the latest Huddle message and opens the Huddle', async ({ page }) => {
    const data = seedData();
    data.huddle_rooms = [
      { id: 'room-main', crew_id: 'c1', room_key: 'main', kind: 'main', name: 'Main Huddle', festival_id: null, created_by: TEST_UID, created_at: '2024-01-01T00:00:00Z' },
    ];
    data.huddle_messages = [
      { id: 'm1', room_id: 'room-main', crew_id: 'c1', sender_id: 'kai-uid', kind: 'text', body: 'who is driving?', reactions: {}, created_at: '2099-01-01T00:00:00Z', deleted_at: null },
    ];
    await bootAuthedApp(page, { data });
    await page.evaluate(() => loadHuddleActivityCache());
    const last = page.locator('#crew-grid .crew-card.is-open .crew-row-last');
    await expect(last).toContainText('who is driving?');
    await last.click();
    await expect(page.locator('#page-crew-detail')).toHaveClass(/active/);
  });

  test('quick RSVP adds the next-up rave to your list when you are not going yet', async ({ page }) => {
    const data = seedData();
    data.raver_festivals = data.raver_festivals.filter(r => r.raver_id !== 'r-you');
    await bootAuthedApp(page, { data });
    const rsvp = page.locator('#crew-grid .crew-card.is-open .crew-row-rsvp:not(.is-interest)');
    await expect(rsvp).toHaveCount(1);
    await rsvp.click();
    await expect(page.locator('#crew-grid .crew-card.is-open .crew-row-rsvp')).toHaveCount(0);
    await expect(page.locator('#crew-grid .crew-card.is-open .crew-row-fest-going')).toContainText('2 going');
    const stored = await page.evaluate(() =>
      (window.__store.raver_festivals || []).some(r => r.raver_id === 'r-you' && r.festival_id === 'f1'));
    expect(stored).toBe(true);
  });

  test('no quick RSVP when you are already going', async ({ page }) => {
    await bootAuthedApp(page);
    await expect(page.locator('#crew-grid .crew-card.is-open .crew-row-fest')).toHaveCount(1);
    await expect(page.locator('#crew-grid .crew-row-rsvp')).toHaveCount(0);
  });

  test('quick RSVP can mark you Interested, and Going then clears it', async ({ page }) => {
    const data = seedData();
    data.raver_festivals = data.raver_festivals.filter(r => r.raver_id !== 'r-you');
    await bootAuthedApp(page, { data });
    const interest = page.locator('#crew-grid .crew-card.is-open .crew-row-rsvp.is-interest');
    await expect(interest).toHaveAttribute('aria-pressed', 'false');
    await interest.click();
    await expect(interest).toHaveAttribute('aria-pressed', 'true');
    const interested = () => page.evaluate(() =>
      (window.__store.raver_festival_interest || []).some(r => r.raver_id === 'r-you' && r.festival_id === 'f1'));
    expect(await interested()).toBe(true);

    await page.locator('#crew-grid .crew-card.is-open .crew-row-rsvp:not(.is-interest)').click();
    await expect(page.locator('#crew-grid .crew-row-rsvp')).toHaveCount(0);
    expect(await interested()).toBe(false);
  });

  test('"+ New crew" sits beside the search bar and opens the create modal', async ({ page }) => {
    await bootAuthedApp(page);
    const btn = page.locator('.crew-search-row .crew-add-card');
    await expect(btn).toHaveText(/New crew/);
    await expect(page.locator('#crew-grid .crew-add-card')).toHaveCount(0);
    const [s, b] = await Promise.all([
      page.locator('.crew-search-row .crew-search-wrap').boundingBox(),
      btn.boundingBox(),
    ]);
    expect(Math.abs((s.y + s.height / 2) - (b.y + b.height / 2))).toBeLessThan(4);
    expect(b.x).toBeGreaterThan(s.x + s.width - 1);
  });

  test('collapsed avatar stack hides on small phones', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await bootAuthedApp(page, { data: seedTwoCrews() });
    await expect(page.locator('#crew-grid .crew-card[data-crew-id="c2"] .crew-row-avs')).toBeHidden();
  });

  test('a crewmate in the Huddle makes their crew row throb with a here-now line', async ({ page }) => {
    await bootAuthedApp(page, { data: seedTwoCrews() });
    const c2 = page.locator('#crew-grid .crew-card[data-crew-id="c2"]');
    const baseSub = await c2.locator('.crew-row-sub').textContent();
    await page.evaluate(() => {
      _crewPresenceState.c2 = [{ userId: 'kai-uid', name: 'Kai', where: 'huddle' }];
      refreshCrewPresenceRow('c2');
    });
    await expect(c2).toHaveClass(/is-live/);
    await expect(c2).toHaveClass(/is-live-huddle/);
    await expect(c2.locator('.crew-row-sub')).toHaveText('💬 Kai is in the Huddle');
    // A full list re-render keeps it lit.
    await page.evaluate(() => renderCrews());
    await expect(c2).toHaveClass(/is-live-huddle/);

    await page.evaluate(() => {
      _crewPresenceState.c2 = [
        { userId: 'kai-uid', name: 'Kai', where: 'huddle' },
        { userId: 'sam-uid', name: 'Sam', where: 'plan' },
      ];
      refreshCrewPresenceRow('c2');
    });
    await expect(c2).toHaveClass(/is-live-mixed/);
    await expect(c2.locator('.crew-row-sub')).toHaveText('✨ Kai + 1 here now');

    await page.evaluate(() => { _crewPresenceState.c2 = []; refreshCrewPresenceRow('c2'); });
    await expect(c2).not.toHaveClass(/is-live/);
    await expect(c2.locator('.crew-row-sub')).toHaveText(baseSub);
  });

  test('Crew activity privacy toggle stops you showing as active', async ({ page }) => {
    await bootAuthedApp(page, { data: seedTwoCrews() });
    const spot = () => page.evaluate(() => {
      _huddleScreenOpen = true; _huddleActiveCrewId = 'c1';
      const s = myCrewPresenceSpot();
      _huddleScreenOpen = false;
      return s;
    });
    expect(await spot()).toEqual({ crewId: 'c1', where: 'huddle' });
    await page.evaluate(() => openPrivacySettingsModal('r-you', 'privacy'));
    const toggle = page.locator('#crew-activity-settings-toggle');
    await expect(toggle).toHaveClass(/\bon\b/);
    await toggle.click();
    await expect(toggle).not.toHaveClass(/\bon\b/);
    expect(await spot()).toBeNull();
  });
});

test.describe('create crew · who is it for', () => {
  async function toStep2(page) {
    await page.evaluate(() => openModal());
    await page.fill('#crew-name-input', 'Night Shift');
    await page.click('#create-crew-actions-1 >> text=Next');
  }

  test('nothing is preselected, and Create waits for a choice', async ({ page }) => {
    await bootAuthedApp(page);
    await toStep2(page);
    await expect(page.locator('input[name="create-crew-mode"]:checked')).toHaveCount(0);
    await expect(page.locator('#create-crew-btn')).toBeDisabled();
    await page.click('text=Just me for now');
    await page.click('#create-crew-btn');
    await expect.poll(() => page.evaluate(() => window.__store.crews.find(c => c.name === 'Night Shift')?.status)).toBe('secret');
    await expect(page.locator('#crew-setup-overlay')).not.toHaveClass(/open/);
  });

  test('"Invite my people" starts Recruiting and opens the add-people sheet for that crew', async ({ page }) => {
    await bootAuthedApp(page);
    await toStep2(page);
    await page.click('text=Invite my people');
    await page.click('#create-crew-btn');
    await expect(page.locator('#crew-setup-overlay')).toHaveClass(/open/);
    await expect(page.locator('#crew-setup-content')).toContainText('Add to Night Shift');
    await expect(page.locator('#crew-setup-content')).toContainText('Crew link');
    expect(await page.evaluate(() => window.__store.crews.find(c => c.name === 'Night Shift').status)).toBe('recruiting');
  });
});

test.describe('header avatar', () => {
  test('a tall photo is cropped to its middle, not pushed off-center', async ({ page }) => {
    const data = seedData();
    data.ravers[0].avatar_url = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="500"><rect width="300" height="500"/></svg>');
    await bootAuthedApp(page, { data });
    const box = await page.locator('#header-me-btn img').boundingBox();
    expect(Math.abs(box.width - box.height)).toBeLessThan(1);
  });

  test('opens Settings, and Log out there still asks first', async ({ page }) => {
    await bootAuthedApp(page);
    await expect(page.locator('#logout-btn')).toHaveCount(0);
    await expect(page.locator('#header-me-btn')).toHaveText('T');
    await page.click('#header-me-btn');
    await expect(page.locator('#privacy-settings-overlay')).toHaveClass(/open/);
    await page.click('#settings-logout-btn');
    await expect(page.locator('#privacy-settings-overlay')).not.toHaveClass(/open/);
    await expect(page.getByText('Log out?')).toBeVisible();
  });
});

test.describe("Today's Drop on the Crews tab", () => {
  const isoIn = days => { const d = new Date(); d.setDate(d.getDate() + days); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  // Every rave the crew is going to starts in `start` days and lasts `length`.
  function seedDrop(start, length = 1) {
    const data = seedData();
    data.festivals.forEach(f => { f.date = isoIn(start); f.days = length; });
    data.__rpc = { daily_drop_today: { date: isoIn(0), kind: 'odd_one_out', question: 'Which artist is not on the lineup?', options: ['A', 'B', 'C', 'D'], removed: [], played: false } };
    return data;
  }
  const dropIsUnderFirstCrew = page => page.evaluate(() => document.querySelector('#crew-grid .crew-card')?.nextElementSibling?.id === 'daily-drop');

  for (const [name, start, length, under] of [
    ['a rave in 7 days', 7, 1, true],
    ['day two of a two-day rave', -1, 2, true],
    ['a rave in 8 days', 8, 1, false],
    ['a rave that ended yesterday', -1, 1, false],
  ]) {
    test(`${name}: the game is ${under ? 'under the first crew' : 'above Your Crews'}`, async ({ page }) => {
      await bootAuthedApp(page, { data: seedDrop(start, length) });
      await expect(page.locator('#daily-drop')).toBeVisible();
      expect(await dropIsUnderFirstCrew(page)).toBe(under);
      // Holds across re-renders, and there is only ever one.
      await page.evaluate(() => { renderCrews(); renderCrews(); });
      expect(await dropIsUnderFirstCrew(page)).toBe(under);
      await expect(page.locator('.drop-card .drop-opt')).toHaveCount(4);
    });
  }

  test('a crew search with no match keeps the game on the page', async ({ page }) => {
    await bootAuthedApp(page, { data: seedDrop(3) });
    await expect(page.locator('#daily-drop')).toBeVisible();
    await page.fill('#crew-search', 'zzz');
    await expect(page.locator('#crew-grid .crew-card')).toHaveCount(0);
    await page.fill('#crew-search', '');
    expect(await dropIsUnderFirstCrew(page)).toBe(true);
  });
});

test('the phone bottom menu is solid', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await bootAuthedApp(page);
  expect(await page.locator('nav').first().evaluate(el => getComputedStyle(el).backgroundColor)).toMatch(/^rgb\(/);
});
