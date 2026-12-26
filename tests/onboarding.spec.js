const { test, expect } = require('@playwright/test');
const { installSupabaseStub, makeSession, seedData } = require('./helpers');

const EMPTY = { festivals: [], ravers: [], crews: [], crew_members: [], raver_festivals: [], raver_festival_interest: [] };

// Signup is one screen, name + handle, then "What's your next rave?" in the
// Add Rave sheet. Genres live in the Raves tab's "Find your sound" sheet, the
// help level in ❔, and a second login method in Settings.
test.describe('onboarding', () => {
  test('a brand-new user (not onboarded, no profile) sees the onboarding wizard', async ({ page }) => {
    await installSupabaseStub(page, {
      session: makeSession({ user_metadata: { onboarded: false } }),
      data: EMPTY,
    });
    await page.goto('/app.html');
    await page.locator('#main-app').waitFor({ state: 'visible' });
    await expect(page.locator('#onboarding-screen')).toHaveClass(/show/, { timeout: 4000 });
    await expect(page.locator('#ob-step2')).toBeVisible();
  });

  test('an onboarded user with a profile does NOT see the wizard', async ({ page }) => {
    await installSupabaseStub(page, { session: makeSession(), data: seedData() });
    await page.goto('/app.html');
    await page.locator('#main-app').waitFor({ state: 'visible' });
    await page.waitForTimeout(800);
    await expect(page.locator('#onboarding-screen')).not.toHaveClass(/show/);
  });

  test('signup starts on name + handle, with no genre step', async ({ page }) => {
    await installSupabaseStub(page, {
      session: makeSession({ user_metadata: { onboarded: false } }),
      data: EMPTY,
    });
    await page.goto('/app.html');
    await page.locator('#main-app').waitFor({ state: 'visible' });
    await expect(page.locator('#ob-step2')).toBeVisible({ timeout: 4000 });
    await expect(page.locator('#ob-name-input')).toBeVisible();
    await expect(page.locator('#ob-step1')).toHaveCount(0);
    await expect(page.locator('#onboarding-screen .ob-genre-chip')).toHaveCount(0);
  });

  const seedNoProfile = () => ({ ...EMPTY, festivals: seedData().festivals });
  async function signUp(page, data, url = '/app.html') {
    await installSupabaseStub(page, { session: makeSession({ user_metadata: { onboarded: false, guidance: null } }), data });
    await page.goto(url);
    await expect(page.locator('#ob-step2')).toBeVisible({ timeout: 4000 });
    // The wizard focuses the name field ~100ms after it shows. Filling sooner can
    // have that focus land mid-fill and send the tag into the name field.
    await expect(page.locator('#ob-name-input')).toBeFocused();
    await page.fill('#ob-name-input', 'Jo');
    await page.fill('#ob-handle-input', 'jo_raves');
    await expect(page.locator('#ob-step2-btn')).toBeEnabled();
    await page.click('#ob-step2-btn');
    await expect(page.locator('#onboarding-screen')).not.toHaveClass(/show/);
  }

  test('name + handle leads to the next-rave question, then to starting a crew', async ({ page }) => {
    await signUp(page, seedNoProfile());
    const sheet = page.locator('#add-rave-overlay');
    await expect(sheet).toHaveClass(/open/);
    await expect(sheet).toContainText('What’s your next rave?');
    await sheet.getByRole('button', { name: "I'm in" }).first().click();
    await expect(sheet).not.toHaveClass(/open/);
    await expect.poll(() => page.evaluate(() => window.__store.raver_festivals.length)).toBe(1);
    await expect(page.locator('.gk-sheet').last()).toContainText('Who’s going with you?');
    await page.locator('.gk-sheet').last().getByRole('button', { name: 'Start a crew' }).click();
    await expect(page.locator('#modal-overlay')).toHaveClass(/open/);
    // The empty Crews tab now asks about that rave instead of offering to find one.
    await expect(page.locator('#crews-empty-state')).toContainText('Who’s going to Tomorrowland with you?');
    await expect(page.locator('#crews-empty-state')).not.toContainText('Find my rave');
  });

  test('"Not sure yet" lands on an empty Crews tab with three ways in', async ({ page }) => {
    await signUp(page, seedNoProfile());
    await page.getByRole('button', { name: 'Not sure yet' }).click();
    await expect(page.locator('#add-rave-overlay')).not.toHaveClass(/open/);
    await expect(page.locator('#crews-empty-state button')).toHaveText(['Find my rave', 'Start a crew', 'Enter invite code']);
    await expect(page.locator('.crew-search-row')).toBeHidden();
    await expect(page.locator('#qr-fab')).toBeHidden();
    await page.click('text=Enter invite code');
    await expect(page.locator('#scanner-pane-code')).toBeVisible();
  });

  test('someone who came through a rave link is not asked for their next rave', async ({ page }) => {
    const data = seedNoProfile();
    data.festivals[0].slug = 'tomorrowland-2099';
    await signUp(page, data, '/app.html?rave=tomorrowland-2099');
    await expect(page.locator('#rave-focus-overlay')).toHaveClass(/open/, { timeout: 4000 });
    await expect(page.locator('#add-rave-overlay')).not.toHaveClass(/open/);
  });

  test('a profile that already has a tag skips the wizard', async ({ page }) => {
    await installSupabaseStub(page, { session: makeSession({ user_metadata: { onboarded: false } }), data: seedData() });
    await page.goto('/app.html');
    await page.locator('#main-app').waitFor({ state: 'visible' });
    await page.evaluate(() => showOnboarding());
    await expect(page.locator('#onboarding-screen')).not.toHaveClass(/show/);
    expect(await page.evaluate(() => isOnboarding)).toBe(false);
  });

  // New phone-only account (no email, just created, no profile) whose verified
  // number the server says is on someone else's profile.
  const newPhoneUser = () => makeSession({
    user: { email: '', phone: '14155550134', created_at: new Date().toISOString() },
    user_metadata: { onboarded: false },
  });

  test('a new phone login whose number is on an existing profile gets the "already on RaveFAM" banner', async ({ page }) => {
    await installSupabaseStub(page, { session: newPhoneUser(), data: { ...EMPTY, phone_profile_match: true } });
    await page.goto('/app.html');
    await page.locator('#main-app').waitFor({ state: 'visible' });
    await expect(page.locator('#ob-step2')).toBeVisible({ timeout: 4000 });
    await expect(page.locator('#ob-existing-match')).toBeVisible();
    await expect(page.locator('#ob-have-account')).toBeHidden();

    await page.click('#ob-existing-match >> text=I\'m new here');
    await expect(page.locator('#ob-existing-match')).toBeHidden();
  });

  test('no banner when the number is not on any other profile', async ({ page }) => {
    await installSupabaseStub(page, { session: newPhoneUser(), data: EMPTY });
    await page.goto('/app.html');
    await page.locator('#main-app').waitFor({ state: 'visible' });
    await expect(page.locator('#ob-step2')).toBeVisible({ timeout: 4000 });
    await page.waitForTimeout(300);
    await expect(page.locator('#ob-existing-match')).toBeHidden();
    // The quieter "Already on RaveFAM with your email?" link is still there.
    await expect(page.locator('#ob-have-account')).toBeVisible();
  });
});
