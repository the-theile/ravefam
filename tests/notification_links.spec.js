const { test, expect } = require('@playwright/test');
const { bootAuthedApp } = require('./helpers');

/** Drop a raw notification row into the feed and render it. */
const PROFILE_MSG = "✨ Profile locked in. You're on the grid: scan QR codes, join crews, and let the fam find you in the wild.";

async function seedNotif(page, notif) {
  await page.evaluate(n => {
    _notifications.unshift({ id: 'n-test', timestamp: Date.now(), read: false, ...n });
    openNotifDrawer();
  }, notif);
}

test.describe('notification inline links', () => {
  test('only the entity name becomes a link, not the whole message', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(() =>
      addNotification('🎪 You are locked in for Tomorrowland! Pack your kit.', [nlRave(getFestival('f1'))]));
    await page.evaluate(() => openNotifDrawer());

    const link = page.locator('#notif-list .notif-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveText('Tomorrowland');
    await expect(link).toHaveAttribute('data-nl-kind', 'rave');
    await expect(link).toHaveAttribute('data-nl-id', 'f1');
    // The rest of the sentence stays plain text.
    await expect(page.locator('#notif-list .notif-text').first()).toContainText('Pack your kit.');
  });

  test('tapping a crew link closes the drawer and opens that crew', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(() =>
      addNotification('🎉 You joined Bass Syndicate! Welcome to the fam.', [nlCrew(getCrew('c1'))]));
    await page.evaluate(() => openNotifDrawer());

    await page.locator('#notif-list .notif-link').click();
    await expect(page.locator('#notif-drawer-overlay')).not.toHaveClass(/open/);
    await expect(page.locator('#page-crew-detail')).toHaveClass(/active/);
  });

  test('tapping a rave link opens the rave popup, not the editor', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(() =>
      addNotification('🗓️ Awakenings is on the radar!', [nlRave(getFestival('f2'))]));
    await page.evaluate(() => openNotifDrawer());

    await page.locator('#notif-list .notif-link').click();
    await expect(page.locator('#rave-focus-overlay')).toHaveClass(/open/);
    await expect(page.locator('#rave-edit-overlay')).not.toHaveClass(/open/);
    expect(await page.evaluate(() => _raveFocusTabFestId)).toBe('f2');
  });

  test('a message with a person AND a crew links both, without nesting', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(() =>
      addNotification('🎤 Sam has been added to Bass Syndicate! Share their QR code.', [
        nlRaver(getRaver('r-sam'), 'Sam'),
        nlCrew(getCrew('c1')),
      ]));
    await page.evaluate(() => openNotifDrawer());

    const links = page.locator('#notif-list .notif-link');
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAttribute('data-nl-kind', 'raver');
    await expect(links.nth(1)).toHaveAttribute('data-nl-kind', 'crew');
    // No link span ended up inside another one.
    expect(await page.locator('#notif-list .notif-link .notif-link').count()).toBe(0);
  });

  test('a renamed entity falls back to static text instead of mislinking', async ({ page }) => {
    await bootAuthedApp(page);
    await seedNotif(page, {
      message: '🎉 You joined Bass Syndicate!',
      data: { links: [{ t: 'Some Other Crew', k: 'crew', id: 'c1' }] },
    });
    await expect(page.locator('#notif-list .notif-link')).toHaveCount(0);
    await expect(page.locator('#notif-list')).toContainText('You joined Bass Syndicate!');
  });

  test('trigger-generated rows linkify from type + data alone', async ({ page }) => {
    await bootAuthedApp(page);
    await seedNotif(page, {
      message: '🎪 Kai added you to Tomorrowland! You are on the lineup.',
      type: 'festival_add',
      data: { festival_id: 'f1', raver_id: 'r-you', festival_name: 'Tomorrowland' },
    });
    const link = page.locator('#notif-list .notif-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('data-nl-id', 'f1');
  });

  test('a huddle link carries the room and message ids for the deep link', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate(() =>
      addNotification('💬 Kai mentioned you in Bass Syndicate: "yo"', [nlHuddle(getCrew('c1'), 'room-1', 'msg-9')]));
    await page.evaluate(() => openNotifDrawer());

    const link = page.locator('#notif-list .notif-link');
    await expect(link).toHaveAttribute('data-nl-kind', 'huddle');
    await expect(link).toHaveAttribute('data-nl-room', 'room-1');
    await expect(link).toHaveAttribute('data-nl-msg', 'msg-9');
  });

  test('link text is escaped, not injected as markup', async ({ page }) => {
    await bootAuthedApp(page);
    const evil = '<img src=x onerror="window.__pwned=1">';
    await seedNotif(page, {
      message: `🎉 You joined ${evil}!`,
      data: { links: [{ t: evil, k: 'crew', id: 'c1' }] },
    });
    await expect(page.locator('#notif-list .notif-link')).toHaveCount(1);
    expect(await page.locator('#notif-list img').count()).toBe(0);
    expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
    await expect(page.locator('#notif-list .notif-link')).toHaveText(evil);
  });

  test('rows with an entity but no links keep the whole-row tap fallback', async ({ page }) => {
    await bootAuthedApp(page);
    await seedNotif(page, {
      message: 'Something happened in a crew you cannot name.',
      entityType: 'crew',
      entityId: 'c1',
    });
    await expect(page.locator('#notif-list .notif-link')).toHaveCount(0);
    await page.locator('#notif-list .notif-text').first().click();
    await expect(page.locator('#page-crew-detail')).toHaveClass(/active/);
  });
});

test.describe('PLUR points notification links', () => {
  /** Drop a points notification into the feed and render it. */
  async function seedPoints(page, over = {}) {
    await page.evaluate(o => {
      _notifications.unshift({
        id: 'n-plur', timestamp: Date.now(), read: false,
        message: '☮️ +10 Peace points',
        type: 'points_earned',
        data: { track: 'peace', amount: 10, event_type: 'rsvp', ...o },
      });
      openNotifDrawer();
    }, over);
  }

  test('the track name links to the PLUR breakdown', async ({ page }) => {
    await bootAuthedApp(page);
    await seedPoints(page);

    const link = page.locator('#notif-list .notif-link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveText('Peace points');
    await expect(link).toHaveAttribute('data-nl-kind', 'plur');
    // Resolved at render time to your own raver, not stored on the row.
    await expect(link).toHaveAttribute('data-nl-id', 'r-you');
  });

  test('tapping it opens How PLUR Points Work', async ({ page }) => {
    await bootAuthedApp(page);
    await seedPoints(page);

    await page.locator('#notif-list .notif-link').click();
    await expect(page.locator('#notif-drawer-overlay')).not.toHaveClass(/open/);
    await expect(page.locator('#plur-info-overlay')).toHaveClass(/open/);
    await expect(page.locator('#plur-info-body')).toContainText('How PLUR Points Work');
  });

  test('every track resolves its own label', async ({ page }) => {
    await bootAuthedApp(page);
    for (const [track, label] of [['love', 'Love'], ['unity', 'Unity'], ['respect', 'Respect']]) {
      await page.evaluate(t => { _notifications.length = 0; }, track);
      await page.evaluate(({ t, l }) => {
        _notifications.unshift({
          id: 'n-' + t, timestamp: Date.now(), read: false,
          message: `✨ +5 ${l} points`,
          type: 'points_earned', data: { track: t, amount: 5 },
        });
        renderNotifList();
      }, { t: track, l: label });
      await expect(page.locator('#notif-list .notif-link')).toHaveText(`${label} points`);
    }
  });

  test('an unknown track stays static rather than guessing', async ({ page }) => {
    await bootAuthedApp(page);
    await seedPoints(page, { track: 'chaos' });
    await expect(page.locator('#notif-list .notif-link')).toHaveCount(0);
    await expect(page.locator('#notif-list')).toContainText('+10 Peace points');
  });
  test('the reason names the rave and links to it', async ({ page }) => {
    await bootAuthedApp(page);
    await seedPoints(page, { track: 'love', event_type: 'festival_shared', source_id: 'f1' });
    const more = page.locator('#notif-list .notif-more');
    await expect(more).toHaveText('Raved together with a crewmate at Tomorrowland');
    const link = more.locator('.notif-link');
    await expect(link).toHaveAttribute('data-nl-kind', 'rave');
    await expect(link).toHaveAttribute('data-nl-id', 'f1');
  });

  test('Daily Drop and metadata-driven reasons read specifically', async ({ page }) => {
    await bootAuthedApp(page);
    await seedPoints(page, { track: 'unity', event_type: 'daily_drop_played', meta: { date: '2026-11-28' } });
    await expect(page.locator('#notif-list .notif-more')).toHaveText('Played the Daily Drop');
    await page.evaluate(() => { _notifications.length = 0; });
    await seedPoints(page, { event_type: 'rave_milestone', meta: { raves: 5 } });
    await expect(page.locator('#notif-list .notif-more')).toHaveText('Hit 5 raves');
  });
});

test.describe('PLUR points grouping', () => {
  /** Seed several points rows at once and render them. */
  async function seedMany(page, rows) {
    await page.evaluate(rs => {
      _notifications.length = 0;
      rs.forEach((r, i) => _notifications.push({
        id: 'np-' + i, timestamp: Date.now() - i * 1000, read: false, type: 'points_earned', ...r,
      }));
      openNotifDrawer();
    }, rows);
  }

  test('points from one rave fold into a single row with the total', async ({ page }) => {
    await bootAuthedApp(page);
    await seedMany(page, [
      { message: '💗 +20 Love points', data: { track: 'love', amount: 20, event_type: 'festival_shared', source_id: 'f1' } },
      { message: '✊ +15 Unity points', data: { track: 'unity', amount: 15, event_type: 'crew_bridge_rave', source_id: 'f1' } },
    ]);
    const rows = page.locator('#notif-list .notif-row:not(.notif-sub-row)');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.notif-text')).toHaveText('+35 PLUR points at Tomorrowland');
    await expect(rows.first().locator('.notif-more')).toContainText('Raved together with a crewmate · Raved with more than one of your crews');
    await rows.first().locator('.notif-more-btn').click();
    await expect(page.locator('#notif-list .notif-sub-row')).toHaveCount(2);
  });

  test('Daily Drop points fold into one row per week', async ({ page }) => {
    await bootAuthedApp(page);
    const mk = date => ({ message: '✊ +5 Unity points', data: { track: 'unity', amount: 5, event_type: 'daily_drop_played', meta: { date } } });
    await seedMany(page, [mk('a'), mk('b'), mk('c')]);
    const rows = page.locator('#notif-list .notif-row:not(.notif-sub-row)');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.notif-text')).toHaveText('+15 Unity points from the Daily Drop');
    await expect(rows.first().locator('.notif-more')).toContainText('Played 3 days this week');
  });

  test('a lone points row still renders on its own', async ({ page }) => {
    await bootAuthedApp(page);
    await seedMany(page, [
      { message: '💗 +20 Love points', data: { track: 'love', amount: 20, event_type: 'festival_shared', source_id: 'f1' } },
    ]);
    await expect(page.locator('#notif-list .notif-text').first()).toHaveText('+20 Love points');
    await expect(page.locator('#notif-list .notif-more-btn')).toHaveCount(0);
  });
});

test.describe('new-rave radar alerts', () => {
  const radar = (i, id, name, date) => ({
    id: 'nr-' + i, timestamp: Date.now() - i * 1000, read: false, type: null,
    message: `🗓️ A new rave just dropped on the radar: ${name} on ${date}. Check it out in the Raves tab. Is the crew going?`,
    data: { links: [{ t: name, k: 'rave', id }] },
  });
  async function seed(page, rows) {
    await page.evaluate(rs => { _notifications.length = 0; rs.forEach(r => _notifications.push(r)); openNotifDrawer(); }, rows);
  }

  test('a lone alert shows a readable date instead of ISO', async ({ page }) => {
    await bootAuthedApp(page);
    await seed(page, [radar(0, 'f1', 'Tomorrowland', '2099-07-18')]);
    const text = page.locator('#notif-list .notif-text').first();
    await expect(text).toContainText('Tomorrowland on Jul 18, 2099');
    await expect(text).not.toContainText('2099-07-18');
  });

  test("a week's alerts fold into one row naming the raves", async ({ page }) => {
    await bootAuthedApp(page);
    await seed(page, [radar(0, 'f1', 'Tomorrowland', '2099-07-18'), radar(1, 'f2', 'Awakenings', '2099-10-12')]);
    const rows = page.locator('#notif-list .notif-row:not(.notif-sub-row)');
    await expect(rows).toHaveCount(1);
    await expect(rows.first().locator('.notif-text')).toHaveText('2 new raves on the radar: Tomorrowland and Awakenings');
    await expect(rows.first().locator('.notif-text .notif-link')).toHaveCount(2);
    await expect(rows.first().locator('.notif-more')).toContainText('this week. Is the crew going?');
    await rows.first().locator('.notif-more-btn').click();
    await expect(page.locator('#notif-list .notif-sub-row')).toHaveCount(2);
  });

  test('more than three raves name two and count the rest', async ({ page }) => {
    await bootAuthedApp(page);
    await seed(page, ['A', 'B', 'C', 'D'].map((n, i) => radar(i, 'x' + i, 'Rave ' + n, '2099-01-0' + (i + 1))));
    await expect(page.locator('#notif-list .notif-text').first()).toHaveText('4 new raves on the radar: Rave A, Rave B and 2 more');
  });
});

test.describe('older unlinked rows link by text', () => {
  test('the welcome links to your own profile', async ({ page }) => {
    await bootAuthedApp(page);
    await seedNotif(page, { message: PROFILE_MSG, data: null });
    const link = page.locator('#notif-list .notif-link');
    await expect(link).toHaveText('Profile locked in');
    await expect(link).toHaveAttribute('data-nl-kind', 'raver');
    await expect(link).toHaveAttribute('data-nl-id', 'r-you');
  });

  test('a sparked-crew row links to that crew by name', async ({ page }) => {
    await bootAuthedApp(page);
    await seedNotif(page, { message: '🔥 You sparked a new crew — Bass Syndicate is open and Recruiting. Time to rally the fam!', data: null });
    const link = page.locator('#notif-list .notif-link');
    await expect(link).toHaveText('Bass Syndicate');
    await expect(link).toHaveAttribute('data-nl-kind', 'crew');
    await expect(link).toHaveAttribute('data-nl-id', 'c1');
  });

  test('a sparked-crew row for a crew that is gone stays static', async ({ page }) => {
    await bootAuthedApp(page);
    await seedNotif(page, { message: '🔥 You sparked a new crew — Ghost Crew is open and Recruiting. Time to rally the fam!', data: null });
    await expect(page.locator('#notif-list .notif-link')).toHaveCount(0);
  });
});
