// Landing page hero: on a phone the headline and both buttons come before the app shot.
const { test, expect } = require('@playwright/test');

test.use({ viewport: { width: 375, height: 667 } });

test('phone: headline and both buttons fit the first screen, with no sideways scroll', async ({ page }) => {
  await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
  await page.goto('/index.html');
  const bottom = async sel => { const b = await page.locator(sel).boundingBox(); return b.y + b.height; };
  expect(await bottom('h1.hero-h')).toBeLessThan(400);
  expect(await bottom('[data-cta="hero-signup"]')).toBeLessThan(620);
  expect(await bottom('[data-cta="hero-lineup"]')).toBeLessThan(620);
  expect((await page.locator('.hero-phone').boundingBox()).y).toBeGreaterThan(await bottom('[data-cta="hero-signup"]'));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await expect(page.locator('.hero .btn')).toHaveCount(2);
});

for (const width of [320, 393, 820]) {
  test(`the header fits on one line at ${width}px`, async ({ page }) => {
    await page.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, r => r.abort());
    await page.setViewportSize({ width, height: 700 });
    await page.goto('/index.html');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    expect((await page.locator('[data-cta="nav-signup"]').boundingBox()).height).toBeLessThan(50);
    await expect(page.locator('#hamburger')).toBeInViewport({ ratio: 1 });
  });
}
