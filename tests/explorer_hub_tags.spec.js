// Lineup Explorer hub: date tags are worked out from each card.
const { test, expect } = require('@playwright/test');

const tagsOf = (page, slug) => page.locator(`a.event-card[href="/lineup-explorer/${slug}"] .event-tag`).allTextContents();

test('the hub tags what is close, archives what is over, and says nothing otherwise', async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
  await page.clock.setFixedTime(new Date(2026, 11, 26, 21, 0)); // evening, when UTC is already tomorrow
  await page.goto('/lineup-explorer/index.html');
  expect(await tagsOf(page, 'jackpot-festival-2026')).toEqual(['On now']);
  expect(await tagsOf(page, 'eternal-nye-2026')).toEqual(['In 4 days', 'Set times out']);
  expect(await tagsOf(page, 'countdown-nye-2026')).toEqual(['In 5 days']); // "Dec 31, 2026 – Jan 1, 2027"
  expect(await tagsOf(page, 'electric-forest-2027')).toEqual([]);
  expect(await tagsOf(page, 'hard-summer-2026')).toEqual(['Archived']);
  await expect(page.locator('.event-tag', { hasText: /^(Active|New)$/ })).toHaveCount(0);
});

test('every hub card has a start date the tags can read', async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
  await page.goto('/lineup-explorer/index.html');
  const bad = await page.evaluate(() => cards.filter(c => !startDate(c)).map(c => c.getAttribute('href')));
  expect(bad).toEqual([]);
});
