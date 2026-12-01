// Captures the Cyclops Cove 4 lead-up carousel screens.
//  - explorer-search.png: the real Lineup Explorer hub (lineup-explorer/index.html),
//    logged out, searched for "Cyclops" so only Cyclops Cove 4 shows.
//  - explorer-list.png: the real Cyclops Cove 4 Lineup Explorer page
//    (lineup-explorer/cyclops-cove-4-2026.html), logged out, no picks seeded.
//  - gameplan.png / poll.png: the real app.html UI on the mocked harness from
//    scripts/capture-landing-screenshots.js (stubbed Supabase, the fictional demo
//    crew, no real user data). The crew's upcoming rave is the real Cyclops Cove 4
//    row (Dec 4 2026, 3 days, Boca Raton FL) with headliners from the Explorer page.
// Run from the repo root: node marketing/cyclops-cove-2026/leadup/_build/capture.js
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('@playwright/test');
const { startServer, stopServer, demoData, clearChrome, BASE_URL } = require('../../../../scripts/capture-landing-screenshots');
const { bootAuthedApp, TEST_UID } = require('../../../../tests/helpers');

const OUT = path.join(__dirname, 'shots');
const ONLY = process.argv[2]; // optional: capture one shot by name
const HIDE_LP = '.cta-bar, .lp-toast, .a2hs-btn, .lp-sheet, .lp-coach { display: none !important; }';

// The demo crew's upcoming rave becomes Cyclops Cove 4 (id kept so RSVPs carry over).
function coveData() {
  const data = demoData();
  const f = data.festivals.find((x) => x.id === 'f-edc');
  Object.assign(f, { name: 'Cyclops Cove 4', date: '2026-12-04', days: 3, location: 'Boca Raton, FL', color: '#00F5FF' });
  // Headliners exactly as starred on lineup-explorer/cyclops-cove-4-2026.html.
  [['Subtronics', ['tearout'], 'sat'], ['RL Grime', ['trap'], 'sat'], ['Peekaboo', ['riddim'], 'sat'],
   ['Seven Lions', ['melodic'], 'sun']].forEach(([name, genres], i) => {
    const id = `cc-${i}`;
    data.artists.push({ id, name, genres });
    (data.artist_festival_appearances ||= []).push({ artist_id: id, festival_id: 'f-edc', is_headliner: true, night: null, note: null });
  });
  return data;
}

function pollData() {
  const data = coveData();
  const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();
  data.crew_polls = [{
    id: 'poll-meet', crew_id: 'c1', created_by: 'uid-dani', question: 'Where do we meet if we get split up? 📍',
    poll_type: 'choice', options: ['Main entrance', 'Merch line', 'Left of the sound booth', "Marco's car"],
    is_anonymous: false, expires_at: null, deleted_at: null, created_at: ago(2),
  }];
  data.crew_poll_votes = [[TEST_UID, '2'], ['uid-dani', '2'], ['uid-priya', '0'], ['uid-kai', '2'], ['uid-marco', '3'], ['uid-tess', '2']]
    .map(([voter_user_id, vote_value]) => ({ poll_id: 'poll-meet', voter_user_id, vote_value }));
  return data;
}

async function shot(browser, name, data, run) {
  if (ONLY && ONLY !== name) return;
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: 'dark' });
  try {
    const page = await context.newPage();
    if (data) {
      await bootAuthedApp(page, { data, sessionOver: { user_metadata: { guidance_dismissed: true, seen_tips: { beacon: true } } } });
    }
    await run(page);
    await page.waitForTimeout(700);
    if (data) await clearChrome(page);
    await page.addStyleTag({ content: '*, *::before, *::after { animation-play-state: paused !important; caret-color: transparent !important; }' });
    await page.screenshot({ path: path.join(OUT, name + '.png') });
    console.log('wrote', name);
  } finally { await context.close(); }
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await startServer();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium' });
  try {
    // Explorer hub, filtered to Cyclops Cove 4 via its own search box.
    await shot(browser, 'explorer-search', null, async (p) => {
      await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      await p.goto('/lineup-explorer/index.html');
      await p.evaluate(() => document.fonts.ready);
      await p.addStyleTag({ content: HIDE_LP });
      await p.locator('#globalQ').fill('Cyclops');
      await p.evaluate(() => document.activeElement && document.activeElement.blur());
      await p.waitForTimeout(400);
      await p.evaluate(() => window.scrollTo(0, document.getElementById('globalQ').getBoundingClientRect().top + scrollY - 140));
    });

    // Cyclops Cove 4 page, scrolled so the artist list fills the screen.
    await shot(browser, 'explorer-list', null, async (p) => {
      await p.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
      await p.goto('/lineup-explorer/cyclops-cove-4-2026.html');
      await p.waitForSelector('.act');
      await p.evaluate(() => document.fonts.ready);
      await p.addStyleTag({ content: HIDE_LP });
      await p.evaluate(() => window.scrollTo(0, document.getElementById('count').getBoundingClientRect().top + scrollY - 16));
    });

    // Game Plan tab for Cyclops Cove 4 with a few crew tasks: once at the rave
    // card (name + countdown), once at the task list.
    for (const [name, lift] of [['gameplan', 560], ['gameplan-tasks', 200]]) {
      await shot(browser, name, coveData(), async (p) => {
        await p.evaluate(async (me) => {
          window.scrollTo(0, 0);
          const gp = await dbGetOrCreateGamePlan('c1', 'f-edc');
          const rows = [
            { kind: 'task', added_by: 'uid-dani', text: '3-day passes for everyone', is_done: true },
            { kind: 'task', added_by: me, text: 'Book the Airbnb in Boca', is_done: true },
            { kind: 'task', added_by: 'uid-tess', text: 'Earplugs + hydration packs', is_done: false },
            { kind: 'task', added_by: 'uid-priya', text: 'Totem for Subtronics night', is_done: false },
          ];
          for (const r of rows) {
            const { data } = await sb.from('game_plan_items').insert({ game_plan_id: gp.id, crew_id: 'c1', ...r }).select().single();
            gamePlanItems.push(data);
          }
          await openDetail('c1', { tab: 'gameplan', festivalId: 'f-edc' });
        }, TEST_UID);
        await p.waitForTimeout(600);
        await p.evaluate((lift) => {
          const el = document.querySelector('#crew-feature-panel-raveplan');
          if (el) window.scrollTo(0, el.getBoundingClientRect().top + scrollY - lift);
        }, lift);
      });
    }

    await shot(browser, 'poll', pollData(), async (p) => {
      await p.evaluate(() => { window.scrollTo(0, 0); openDetail('c1'); });
      await p.waitForTimeout(600);
      await p.evaluate(() => openCrewFeedItem('poll', 'poll-meet'));
      await p.waitForTimeout(900);
    });
  } finally {
    await browser.close();
    stopServer();
  }
})();
