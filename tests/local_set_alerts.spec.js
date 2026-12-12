// Offline set alerts in the iOS app (native-set-alerts.js, window.RFSetAlerts).
// The phone mirrors the member's pending set_reminders rows as local
// notifications (@capacitor/local-notifications) and acks them so
// send-set-reminders skips APNs to that phone. The native bridge is stubbed:
// window.Capacitor with a LocalNotifications plugin whose calls and pending
// list live on window.__ln.
const { test, expect } = require('@playwright/test');
const { bootAuthedApp, seedData, collectPageErrors, TEST_UID } = require('./helpers');

const ID_BASE = 700000000;
const TOKEN = 'AB'.repeat(32);

async function installNativeStub(page, { display = 'granted', plugin = true, pending = [] } = {}) {
  await page.addInitScript(({ display, plugin, pending, token }) => {
    const ln = window.__ln = { calls: [], pending: pending.slice(), display };
    const listeners = {};
    const addListener = (event, fn) => { (listeners[event] = listeners[event] || []).push(fn); return Promise.resolve({ remove() {} }); };
    window.__nativeFire = (event, payload) => (listeners[event] || []).forEach(fn => fn(payload));
    const Plugins = {
      App: { addListener, getLaunchUrl: async () => undefined },
      PushNotifications: {
        addListener,
        checkPermissions: async () => ({ receive: display }),
        requestPermissions: async () => ({ receive: display }),
        register: async () => { setTimeout(() => window.__nativeFire('registration', { value: token }), 20); },
      },
    };
    if (plugin) {
      Plugins.LocalNotifications = {
        addListener,
        checkPermissions: async () => { ln.calls.push({ name: 'checkPermissions' }); return { display: ln.display }; },
        getPending: async () => { ln.calls.push({ name: 'getPending' }); return { notifications: ln.pending.map(n => ({ ...n })) }; },
        schedule: async ({ notifications }) => {
          ln.calls.push({ name: 'schedule', notifications: notifications.map(n => ({ ...n, at: +n.schedule.at, allowWhileIdle: n.schedule.allowWhileIdle })) });
          notifications.forEach(n => {
            ln.pending = ln.pending.filter(p => p.id !== n.id);
            ln.pending.push({ id: n.id, title: n.title, body: n.body, extra: n.extra });
          });
          return { notifications: notifications.map(n => ({ id: n.id })) };
        },
        cancel: async ({ notifications }) => {
          const ids = notifications.map(n => n.id);
          ln.calls.push({ name: 'cancel', ids });
          ln.pending = ln.pending.filter(p => !ids.includes(p.id));
        },
      };
    }
    window.Capacitor = { isNativePlatform: () => true, isPluginAvailable: (n) => !!Plugins[n], Plugins };
  }, { display, plugin, pending, token: TOKEN });
}

// A set `mins` from now at Eternal NYE (Eastern time).
function row(id, mins, over = {}) {
  return {
    id, name: `Artist ${id}`, stage: 'Main Stage', kind: 'pick',
    start_at: new Date(Date.now() + mins * 60000).toISOString(),
    slug: 'eternal-nye-2026', festival: 'Eternal NYE 2026', tz: 'America/New_York', ...over,
  };
}

// Loads only the scheduler on a plain page and runs one sync against a fake
// Supabase client. Returns the plugin calls and the RPC calls.
async function runSync(page, rows, { fetchError = false, token = TOKEN } = {}) {
  return page.evaluate(async ({ rows, fetchError, token }) => {
    const rpc = [];
    const sb = {
      rpc: async (fn, args) => {
        rpc.push({ fn, args: JSON.parse(JSON.stringify(args || {})) });
        if (fn === 'get_my_set_reminders') return fetchError ? { data: null, error: { message: 'Failed to fetch' } } : { data: rows, error: null };
        if (fn === 'ack_local_set_reminders') return { data: { ok: true }, error: null };
        return { data: null, error: { message: 'unknown rpc' } };
      },
    };
    const result = await window.RFSetAlerts.sync(sb, token, { now: true });
    return { result, rpc, ln: window.__ln ? window.__ln.calls : [] };
  }, { rows, fetchError, token });
}

async function openScheduler(page, opts) {
  await installNativeStub(page, opts);
  await page.goto('/404.html');
  await page.addScriptTag({ url: '/native-set-alerts.js' });
}

const scheduled = (ln) => ln.filter(c => c.name === 'schedule').flatMap(c => c.notifications);
const cancelled = (ln) => ln.filter(c => c.name === 'cancel').flatMap(c => c.ids);
const acks = (rpc) => rpc.filter(c => c.fn === 'ack_local_set_reminders');

test.describe('Offline set alerts · scheduler', () => {
  test('schedules each upcoming set 15 min ahead with the push copy, then acks them', async ({ page }) => {
    await openScheduler(page);
    const rows = [row(3, 120), row(1, 40, { kind: 'fam' }), row(2, 60, { stage: null })];
    const { result, rpc, ln } = await runSync(page, rows);
    expect(result.ok).toBe(true);
    const n = scheduled(ln);
    expect(n.map(x => x.id).sort()).toEqual([ID_BASE + 1, ID_BASE + 2, ID_BASE + 3]);
    const first = n.find(x => x.id === ID_BASE + 1);
    expect(first.title).toBe('🎧 On deck: Artist 1 in 15 min');
    expect(first.body).toMatch(/^Main Stage · \d{1,2}(:\d\d)?\s?[AP]M · ⭐ Fam Fave$/);
    expect(first.at).toBe(+new Date(rows[1].start_at) - 15 * 60000);
    expect(first.allowWhileIdle).toBe(true);
    expect(first.extra).toEqual({ rf: 'set', reminderId: 1, url: '/lineup-explorer/eternal-nye-2026?view=now' });
    expect(first.threadIdentifier).toBe('sets-eternal-nye-2026');
    expect(n.find(x => x.id === ID_BASE + 2).body).toMatch(/^\d{1,2}(:\d\d)?\s?[AP]M · 📋 your pick$/);
    const a = acks(rpc);
    expect(a).toHaveLength(1);
    expect(a[0].args.p_token).toBe(TOKEN.toLowerCase());
    expect(a[0].args.p_ids.sort()).toEqual([1, 2, 3]);
  });

  test('the shown time uses the festival zone, or the phone\'s own time when it has none', async ({ browser }) => {
    // Phone on Pacific time, festival in Orlando: 11 PM Eastern is 8 PM Pacific.
    const ctx = await browser.newContext({ timezoneId: 'America/Los_Angeles' });
    const page = await ctx.newPage();
    await openScheduler(page);
    const at = await page.evaluate(() => {
      const d = new Date(Date.now() + 3 * 86400000);
      d.setUTCHours(4, 0, 0, 0);   // 11 PM Eastern, 8 PM Pacific
      return d.toISOString();
    });
    const { ln } = await runSync(page, [{ ...row(1, 0), start_at: at }, { ...row(2, 0), start_at: at, tz: null }]);
    const n = scheduled(ln);
    expect(n.find(x => x.id === ID_BASE + 1).body).toBe('Main Stage · 11 PM · 📋 your pick');
    expect(n.find(x => x.id === ID_BASE + 2).body).toBe('Main Stage · 8 PM · 📋 your pick');
    await ctx.close();
  });

  test('a set that left the list is cancelled; other apps\' notifications are left alone', async ({ page }) => {
    await openScheduler(page, {
      pending: [
        { id: ID_BASE + 5, title: '🎧 On deck: Gone in 15 min', body: 'x', extra: { rf: 'set', reminderId: 5 } },
        { id: 42, title: 'Something else', body: 'y', extra: { kind: 'other' } },
      ],
    });
    const { ln, rpc } = await runSync(page, [row(1, 40)]);
    expect(cancelled(ln)).toEqual([ID_BASE + 5]);
    expect(scheduled(ln).map(x => x.id)).toEqual([ID_BASE + 1]);
    expect(acks(rpc)[0].args.p_ids).toEqual([1]);
    const left = await page.evaluate(() => window.__ln.pending.map(p => p.id).sort());
    expect(left).toEqual([42, ID_BASE + 1]);
  });

  test('an unchanged alert is not scheduled again; changed copy is replaced', async ({ page }) => {
    await openScheduler(page);
    await runSync(page, [row(1, 40), row(2, 50)]);
    await page.evaluate(() => { window.__ln.calls = []; });
    const { ln } = await runSync(page, [row(1, 40), row(2, 50, { stage: 'Arena' })]);
    expect(scheduled(ln).map(x => x.id)).toEqual([ID_BASE + 2]);
    expect(scheduled(ln)[0].body).toMatch(/^Arena · /);
    expect(cancelled(ln)).toEqual([]);
  });

  test('70 sets: the soonest 60 are scheduled and acked (iOS keeps 64 pending)', async ({ page }) => {
    await openScheduler(page);
    const rows = Array.from({ length: 70 }, (_, i) => row(100 + i, 30 + (69 - i) * 10));
    const { ln, rpc } = await runSync(page, rows);
    const ids = scheduled(ln).map(x => x.id - ID_BASE).sort((a, b) => a - b);
    expect(ids).toHaveLength(60);
    // Row 169 is soonest (30 min), row 100 the latest; the 10 latest are left to the server push.
    expect(ids[0]).toBe(110);
    expect(ids[59]).toBe(169);
    expect(acks(rpc)[0].args.p_ids).toHaveLength(60);
  });

  test('sets under 15 min away (or whose alert is under 30 s away) are not scheduled', async ({ page }) => {
    await openScheduler(page);
    const { ln, rpc } = await runSync(page, [row(1, 10), row(2, 15.3), row(3, 20)]);
    expect(scheduled(ln).map(x => x.id)).toEqual([ID_BASE + 3]);
    expect(acks(rpc)[0].args.p_ids).toEqual([3]);
  });

  test('notifications not allowed: nothing scheduled, nothing acked', async ({ page }) => {
    await openScheduler(page, { display: 'denied' });
    const { result, rpc, ln } = await runSync(page, [row(1, 40)]);
    expect(result).toEqual({ ok: false, reason: 'permission' });
    expect(scheduled(ln)).toHaveLength(0);
    expect(rpc).toHaveLength(0);
  });

  test('no signal: keeps what is already scheduled', async ({ page }) => {
    await openScheduler(page, { pending: [{ id: ID_BASE + 5, title: 't', body: 'b', extra: { rf: 'set', reminderId: 5 } }] });
    const { result, rpc, ln } = await runSync(page, [], { fetchError: true });
    expect(result.reason).toBe('fetch');
    expect(cancelled(ln)).toHaveLength(0);
    expect(acks(rpc)).toHaveLength(0);
  });

  test('today\'s App Store build (no plugin): no calls, no errors', async ({ page }) => {
    const errors = collectPageErrors(page);
    await openScheduler(page, { plugin: false });
    expect(await page.evaluate(() => window.RFSetAlerts.available())).toBe(false);
    const { result, rpc } = await runSync(page, [row(1, 40)]);
    expect(result.reason).toBe('unavailable');
    expect(rpc).toHaveLength(0);
    expect(errors).toEqual([]);
  });

  test('on the web: unavailable and silent', async ({ page }) => {
    await page.goto('/404.html');
    await page.addScriptTag({ url: '/native-set-alerts.js' });
    expect(await page.evaluate(() => window.RFSetAlerts.available())).toBe(false);
  });

  test('clear cancels every set alert and sends an empty ack', async ({ page }) => {
    await openScheduler(page, { pending: [{ id: 42, title: 'Other', body: '', extra: { kind: 'other' } }] });
    await runSync(page, [row(1, 40), row(2, 50)]);
    const out = await page.evaluate(async (token) => {
      const rpc = [];
      const sb = { rpc: async (fn, args) => { rpc.push({ fn, args }); return { data: { ok: true }, error: null }; } };
      const before = window.__ln.calls.length;
      await window.RFSetAlerts.clear(sb, token);
      return { rpc, calls: window.__ln.calls.slice(before), pending: window.__ln.pending.map(p => p.id) };
    }, TOKEN);
    expect(cancelled(out.calls).sort()).toEqual([ID_BASE + 1, ID_BASE + 2]);
    expect(out.pending).toEqual([42]);
    expect(out.rpc).toEqual([{ fn: 'ack_local_set_reminders', args: { p_token: TOKEN.toLowerCase(), p_ids: [] } }]);
  });
});

test.describe('Offline set alerts · in the app', () => {
  function data() {
    const d = seedData();
    d.email_preferences = [{ user_id: TEST_UID, beacon_push_opt_in: true, mention_push_opt_in: true }];
    d.__rpc = {
      register_device_push_token: { ok: true },
      get_my_set_reminders: [row(11, 45), row(12, 90, { kind: 'fam' })],
      ack_local_set_reminders: { ok: true, n: 2 },
    };
    return d;
  }

  test('boot mirrors the reminders as local alerts and acks them with this phone\'s token', async ({ page }) => {
    await installNativeStub(page);
    const errors = await bootAuthedApp(page, { data: data() });
    await expect.poll(() => page.evaluate(() => window.__ln.pending.map(p => p.id).sort()), { timeout: 10000 })
      .toEqual([ID_BASE + 11, ID_BASE + 12]);
    await expect.poll(() => page.evaluate(() => (window.__store.__rpcCalls || [])
      .filter(c => c.fn === 'ack_local_set_reminders' && c.args.p_ids.length === 2).length), { timeout: 10000 }).toBeGreaterThan(0);
    const ack = await page.evaluate(() => window.__store.__rpcCalls.filter(c => c.fn === 'ack_local_set_reminders').pop());
    expect(ack.args.p_token).toBe(TOKEN.toLowerCase());
    expect(errors).toEqual([]);
  });

  test('log out cancels the alerts and clears the ack before signing out', async ({ page }) => {
    await installNativeStub(page);
    await bootAuthedApp(page, { data: data() });
    await expect.poll(() => page.evaluate(() => window.__ln.pending.length), { timeout: 10000 }).toBe(2);
    await page.evaluate(() => doLogout());
    expect(await page.evaluate(() => window.__ln.pending.length)).toBe(0);
    const last = await page.evaluate(() => window.__store.__rpcCalls.filter(c => c.fn === 'ack_local_set_reminders').pop());
    expect(last.args.p_ids).toEqual([]);
  });

  test('a tapped alert opens the same place the push would', async ({ page }) => {
    await installNativeStub(page);
    await bootAuthedApp(page, { data: data() });
    await page.evaluate(() => window.__nativeFire('localNotificationActionPerformed', {
      actionId: 'tap', notification: { id: 700000011, extra: { rf: 'set', reminderId: 11, url: '/lineup-explorer/eternal-nye-2026?view=now' } },
    }));
    await page.waitForURL(/\/lineup-explorer\/eternal-nye-2026\?view=now$/);
  });

  test('without the plugin (today\'s App Store build) the app boots and schedules nothing', async ({ page }) => {
    await installNativeStub(page, { plugin: false });
    const errors = await bootAuthedApp(page, { data: data() });
    await page.waitForTimeout(2500);
    const calls = await page.evaluate(() => (window.__store.__rpcCalls || []).filter(c => /set_reminders$/.test(c.fn) && c.fn !== 'set_set_reminders').length);
    expect(calls).toBe(0);
    expect(errors).toEqual([]);
  });
});
