// Captures the Eternal NYE set-times carousel screens from the real Eternal NYE
// 2026 Lineup Explorer page (lineup-explorer/eternal-nye-2026.html), logged out.
//  - explorer.png: the Dec 31 filter, cards showing the official set times.
//  - schedule.png: "My schedule" for a demo set of Dec 31 picks seeded into
//    this browser's localStorage only (no account, no real user data), with
//    the page's clash warnings.
// Run from the repo root: node marketing/eternal-nye-2026/_build/capture.js
'use strict';
const path = require('path');
const fs = require('fs');
const { chromium } = require('@playwright/test');
const { startServer, stopServer, BASE_URL } = require('../../../scripts/capture-landing-screenshots');

const OUT = path.join(__dirname, 'shots');
const ONLY = process.argv[2]; // optional: capture one shot by name
const PICKS = ['Vincent Antone', 'Shöckface', 'G Jones b2b EPROM', 'Whipped Cream', 'Space Laces', 'NGHTMRE', 'LSDREAM', 'Zeds Dead'];
const HIDE = '.cta-bar, .lp-toast, .a2hs-btn, .lp-sheet, .lp-coach { display: none !important; }'
  + ' *, *::before, *::after { animation-play-state: paused !important; caret-color: transparent !important; }';

async function shot(browser, name, { picks = null } = {}, run) {
  if (ONLY && ONLY !== name) return;
  const context = await browser.newContext({ baseURL: BASE_URL, viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, colorScheme: 'dark' });
  try {
    const page = await context.newPage();
    await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => r.abort());
    if (picks) {
      await page.addInitScript((n) => localStorage.setItem('rf_picks', JSON.stringify({
        'eternal-nye-2026': { n, t: 'Eternal NYE 2026', d: '2026-12-30', at: new Date().toISOString() } })), picks);
    }
    await page.goto('/lineup-explorer/eternal-nye-2026.html');
    await page.waitForSelector('.act');
    await page.evaluate(() => document.fonts.ready);
    await page.addStyleTag({ content: HIDE });
    await run(page);
    await page.waitForTimeout(700);
    await page.screenshot({ path: path.join(OUT, name + '.png') });
    console.log('wrote', name);
  } finally { await context.close(); }
}

const toCount = (p) => p.evaluate(() => window.scrollTo(0, document.getElementById('count').getBoundingClientRect().top + scrollY - 16));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  await startServer();
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium' });
  try {
    await shot(browser, 'explorer', {}, async (p) => {
      await p.locator('.night[data-key="dec31"]').click();
      await toCount(p);
    });
    await shot(browser, 'schedule', { picks: PICKS }, async (p) => {
      await p.getByRole('button', { name: /My schedule/ }).click();
      await p.waitForTimeout(500);
      await toCount(p);
    });
  } finally {
    await browser.close();
    stopServer();
  }
})();
