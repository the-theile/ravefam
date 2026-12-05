const { test, expect } = require('@playwright/test');
const { bootAuthedApp, seedData, TEST_UID } = require('./helpers');
const withRpc = rpc => { const d = seedData(); d.__rpc = rpc; return d; };

// Destructive-action UX — delete policy v2: deletes are free unless they
// impact another real user (delete_impact RPC); then the creator archives or
// asks a mod (request_delete). See showDeleteRaveConfirm, guardedDelete,
// deleteRave, archiveFestival, festivalPerms.
const rpcCalls = (page, fn) => page.evaluate(f => (window.__store.__rpcCalls || []).filter(c => c.fn === f).map(c => c.args), fn);

test.describe('festival delete UX', () => {
  test('a delete that impacts nobody needs no reason', async ({ page }) => {
    await bootAuthedApp(page);
    // f2 has no linked goers in the default seed — make TEST_UID its creator
    // so festivalPerms().canEdit is true and the no-goers delete modal shows.
    // delete_impact isn't seeded, so the stub answers null (free delete).
    await page.evaluate(async (uid) => {
      window.__store.festivals.find(f => f.id === 'f2').created_by = uid;
      await loadAllData();
    }, TEST_UID);

    await page.evaluate(() => { openRaveEditor('f2'); showDeleteRaveConfirm(); });
    const confirmBtn = page.getByRole('button', { name: 'Yes, delete it' });
    await expect(confirmBtn).toBeEnabled();
    await expect(page.locator('#fest-delete-reason')).toHaveCount(0);
    await confirmBtn.click();

    await expect
      .poll(async () => page.evaluate(() => window.__store.festivals.find(f => f.id === 'f2')?.deleted_at))
      .toBeTruthy();
    const audit = await page.evaluate(() =>
      window.__store.audit_logs.filter(a => a.action === 'festival.soft_delete' && a.entity_id === 'f2'));
    expect(audit.length).toBe(1);
  });

  test('another person\'s RSVP routes to Archive or a mod request, never a direct delete', async ({ page }) => {
    await bootAuthedApp(page, { data: withRpc({ delete_impact: 'interacted', request_delete: 'req-1' }) });
    // f1 already has r-you (TEST_UID) going; link r-kai (owned by a different
    // auth user, kai-uid) so the delete impacts someone else.
    await page.evaluate((uid) => {
      window.__store.festivals.find(f => f.id === 'f1').created_by = uid;
      window.__store.raver_festivals.push({ raver_id: 'r-kai', festival_id: 'f1' });
    }, TEST_UID);
    await page.evaluate(async () => { await loadAllData(); renderEvents(); });

    await page.evaluate(() => { activeFestId = 'f1'; showDeleteRaveConfirm(); });
    await expect(page.locator('#delete-rave-sheet-overlay')).toHaveClass(/open/);
    const sheet = page.locator('#delete-rave-sheet-content');
    await expect(sheet).toContainText('Kai');
    await expect(sheet.getByRole('button', { name: /^Delete$/ })).toHaveCount(0);

    // Asking a mod needs a reason, sends request_delete, and deletes nothing.
    const askBtn = page.locator('#fest-delete-confirm-btn');
    await expect(askBtn).toBeDisabled();
    await page.fill('#fest-delete-reason', 'event got cancelled');
    await askBtn.click();
    await expect.poll(() => rpcCalls(page, 'request_delete')).toEqual([{ p_table: 'festivals', p_id: 'f1', p_reason: 'event got cancelled' }]);
    const fest = await page.evaluate(() => window.__store.festivals.find(f => f.id === 'f1'));
    expect(fest.deleted_at).toBeFalsy();
  });

  test('Archive instead stays one tap and keeps RSVPs', async ({ page }) => {
    await bootAuthedApp(page, { data: withRpc({ delete_impact: 'interacted' }) });
    await page.evaluate((uid) => {
      window.__store.festivals.find(f => f.id === 'f1').created_by = uid;
      window.__store.raver_festivals.push({ raver_id: 'r-kai', festival_id: 'f1' });
    }, TEST_UID);
    await page.evaluate(async () => { await loadAllData(); renderEvents(); });

    await page.evaluate(() => { activeFestId = 'f1'; showDeleteRaveConfirm(); });
    await page.locator('#delete-rave-sheet-content').getByRole('button', { name: /Archive instead/ }).click();

    await expect
      .poll(async () => page.evaluate(() => window.__store.festivals.find(f => f.id === 'f1')?.archived_at))
      .toBeTruthy();
    const stillRsvped = await page.evaluate(() =>
      window.__store.raver_festivals.some(r => r.raver_id === 'r-kai' && r.festival_id === 'f1'));
    expect(stillRsvped).toBe(true);
    await expect(page.locator('#events-list')).not.toContainText('Tomorrowland');
  });
});

test.describe('crew content delete policy', () => {
  const PIN = { id: 'pin-x', crew_id: 'c9', added_by: TEST_UID, label: 'Sunrise set', hyped_by: [], created_at: new Date().toISOString(), deleted_at: null };

  test('a free delete is a plain confirm with no reason', async ({ page }) => {
    await bootAuthedApp(page);
    await page.evaluate((pin) => { window.__store.dream_board_pins = [...(window.__store.dream_board_pins || []), pin]; }, PIN);
    await page.evaluate(() => deleteDreamPin('pin-x', 'c9'));
    await expect(page.locator('#confirm-overlay')).toHaveClass(/open/);
    await expect(page.locator('#confirm-reason-wrap')).toBeHidden();
    await page.click('#confirm-ok-btn');
    await expect
      .poll(async () => page.evaluate(() => window.__store.dream_board_pins.find(p => p.id === 'pin-x')?.deleted_at))
      .toBeTruthy();
  });

  test('an impacting delete becomes a mod request with a reason', async ({ page }) => {
    await bootAuthedApp(page, { data: withRpc({ delete_impact: 'interacted', request_delete: 'req-2' }) });
    await page.evaluate((pin) => { window.__store.dream_board_pins = [...(window.__store.dream_board_pins || []), pin]; }, PIN);
    await page.evaluate(() => deleteDreamPin('pin-x', 'c9'));
    await expect(page.locator('#confirm-title')).toHaveText('Ask a mod to remove this?');
    await expect(page.locator('#confirm-ok-btn')).toBeDisabled();
    await page.fill('#confirm-reason-input', 'duplicate');
    await page.click('#confirm-ok-btn');
    await expect.poll(() => rpcCalls(page, 'request_delete')).toEqual([{ p_table: 'dream_board_pins', p_id: 'pin-x', p_reason: 'duplicate' }]);
    const pin = await page.evaluate(() => window.__store.dream_board_pins.find(p => p.id === 'pin-x'));
    expect(pin.deleted_at).toBeFalsy();
  });

  test('the crew lead skips the impact check in their own crew', async ({ page }) => {
    await bootAuthedApp(page, { data: withRpc({ delete_impact: 'interacted' }) });
    // TEST_UID leads c1 in the default seed.
    await page.evaluate((pin) => { window.__store.dream_board_pins = [...(window.__store.dream_board_pins || []), { ...pin, crew_id: 'c1' }]; }, PIN);
    await page.evaluate(() => deleteDreamPin('pin-x', 'c1'));
    await expect(page.locator('#confirm-reason-wrap')).toBeHidden();
    await page.click('#confirm-ok-btn');
    await expect
      .poll(async () => page.evaluate(() => window.__store.dream_board_pins.find(p => p.id === 'pin-x')?.deleted_at))
      .toBeTruthy();
    expect(await rpcCalls(page, 'delete_impact')).toEqual([]);
  });
});
