// RaveFAM offline set alerts (iOS app) — window.RFSetAlerts
//
// The "On deck" set reminder is a server push (send-set-reminders), so a phone
// with no signal never gets it. In the iOS app this file mirrors the member's
// pending set_reminders rows as iOS local notifications
// (@capacitor/local-notifications), which fire on time like an alarm, with or
// without signal. The phone then tells the server which ones it holds
// (ack_local_set_reminders) and send-set-reminders skips APNs to this phone
// for those sets, so the alert comes once.
//
// The server stays the source of truth: every change (pick, Fam Fave, clash
// choice, moved set time, 🔔 off) is a row added or deleted there, and the
// next sync cancels or schedules to match. With no signal, sync keeps what's
// already scheduled.
//
// Loaded by app.html, and by lineup-explorer/lineup-common.js inside the app
// only. Does nothing on the web, and nothing on App Store builds without the
// plugin: available() is false and every call resolves without side effects.
//
//   RFSetAlerts.available()           plugin present in this app build
//   RFSetAlerts.sync(sb, token, opts) debounced; opts.foreground skips if a
//                                     sync finished under 2 min ago, opts.now
//                                     skips the debounce
//   RFSetAlerts.clear(sb, token)      log out: cancel ours + empty ack
//   RFSetAlerts.rememberToken(token)  APNs token, so the explorer can ack too
//   RFSetAlerts.localTime(iso, tz)    "11 PM" / "11:30 PM", as the push shows it
(function () {
  "use strict";
  if (window.RFSetAlerts) return;

  var ID_BASE = 700000000;          // local id = ID_BASE + set_reminders.id; also the APNs collapse id
  var ID_MAX = 2147483647;          // iOS plugin ids are 32-bit ints
  var LEAD_MS = 15 * 60000;         // same lead as queue_set_reminders
  var MIN_AHEAD_MS = 30000;         // don't schedule an alert due in under 30 s
  var MAX_PENDING = 60;             // iOS keeps 64 pending per app; leave 4 spare
  var DEBOUNCE_MS = 1500;
  var FOREGROUND_GAP_MS = 2 * 60000;
  var TOKEN_KEY = "rf_native_push_token";

  var timer = null, running = null, job = null, waiters = [], lastDone = 0, epoch = 0;

  function plugin() {
    var C = window.Capacitor;
    if (!C || !C.isNativePlatform || !C.isNativePlatform()) return null;
    if (C.isPluginAvailable && !C.isPluginAvailable("LocalNotifications")) return null;
    return (C.Plugins && C.Plugins.LocalNotifications) || null;
  }

  function available() { return !!plugin(); }

  function rememberToken(token) {
    if (!token) return;
    try { localStorage.setItem(TOKEN_KEY, String(token).toLowerCase()); } catch (e) {}
  }

  function storedToken() {
    try { return localStorage.getItem(TOKEN_KEY) || null; } catch (e) { return null; }
  }

  // Festival's own zone, like the server push; no zone on the festival →
  // the phone's own time rather than UTC.
  function localTime(iso, tz) {
    var d = new Date(iso);
    var fmt = function (zone) {
      var o = { hour: "numeric", minute: "2-digit" };
      if (zone) o.timeZone = zone;
      return new Intl.DateTimeFormat("en-US", o).format(d).replace(":00", "");
    };
    try { return fmt(tz || null); } catch (e) {
      try { return fmt(null); } catch (e2) { return ""; }
    }
  }

  function localId(r) { return ID_BASE + Number(r.id); }

  function isOurs(n) {
    if (!n) return false;
    if (n.extra && typeof n.extra === "object") return n.extra.rf === "set";
    var id = Number(n.id);
    return id >= ID_BASE && id <= ID_MAX;
  }

  function toNotification(r) {
    return {
      id: localId(r),
      title: "🎧 On deck: " + r.name + " in 15 min",
      body: [r.stage, localTime(r.start_at, r.tz), r.kind === "fam" ? "⭐ Fam Fave" : "📋 your pick"]
        .filter(Boolean).join(" · "),
      // An absolute instant, never date components: a phone that changes time
      // zone on the way to the festival still fires at the same moment.
      schedule: { at: new Date(+new Date(r.start_at) - LEAD_MS), allowWhileIdle: true },
      extra: { rf: "set", reminderId: Number(r.id), url: r.slug ? "/lineup-explorer/" + r.slug + "?view=now" : "/lineup-explorer/" },
      threadIdentifier: "sets-" + (r.slug || "ravefam"),
    };
  }

  // The soonest MAX_PENDING sets whose alert is still ahead.
  function wanted(rows) {
    var now = Date.now();
    return (Array.isArray(rows) ? rows : []).filter(function (r) {
      if (!r || r.id == null || !r.name || !r.start_at) return false;
      var id = localId(r);
      if (!(id >= ID_BASE && id <= ID_MAX)) return false;
      return +new Date(r.start_at) - LEAD_MS - now >= MIN_AHEAD_MS;
    }).sort(function (a, b) {
      return (+new Date(a.start_at)) - (+new Date(b.start_at)) || Number(a.id) - Number(b.id);
    }).slice(0, MAX_PENDING);
  }

  function pendingOurs(LN) {
    return LN.getPending().then(function (res) {
      return ((res && res.notifications) || []).filter(isOurs);
    });
  }

  function ack(sb, token, ids) {
    if (!sb || !token) return Promise.resolve(null);
    return Promise.resolve(sb.rpc("ack_local_set_reminders", { p_token: token, p_ids: ids }))
      .then(function (res) {
        if (res && res.error) console.warn("set alerts: ack failed", res.error);
        return res;
      }, function (e) { console.warn("set alerts: ack failed", e); return null; });
  }

  function run(sb, token, ep) {
    var LN = plugin();
    if (!LN || !sb) return Promise.resolve({ ok: false, reason: "unavailable" });
    return LN.checkPermissions().then(function (p) {
      // No permission: schedule nothing, ack nothing, so the server push stays
      // the path. Never prompts; the push opt-in flows do that.
      if (!p || p.display !== "granted") return { ok: false, reason: "permission" };
      return Promise.resolve(sb.rpc("get_my_set_reminders")).then(function (res) {
        // No signal or an error: keep whatever is already scheduled.
        if (!res || res.error || !Array.isArray(res.data)) return { ok: false, reason: "fetch" };
        var rows = wanted(res.data);
        var byId = {};
        rows.forEach(function (r) { byId[localId(r)] = toNotification(r); });
        return pendingOurs(LN).then(function (pend) {
          if (ep !== epoch) return { ok: false, reason: "cleared" };
          var have = {}, cancel = [];
          pend.forEach(function (n) {
            var id = Number(n.id), want = byId[id];
            if (!want) cancel.push({ id: id });
            else if (n.title === want.title && n.body === want.body) have[id] = true;
          });
          // Same id, new copy (stage renamed, time zone filled in): scheduling
          // again replaces it.
          var add = Object.keys(byId).filter(function (id) { return !have[id]; }).map(function (id) { return byId[id]; });
          return (cancel.length ? LN.cancel({ notifications: cancel }) : Promise.resolve())
            .then(function () { return add.length ? LN.schedule({ notifications: add }) : null; })
            .then(function () {
              if (ep !== epoch) return { ok: false, reason: "cleared" };
              var ids = rows.map(function (r) { return Number(r.id); });
              return ack(sb, token, ids).then(function () {
                return { ok: true, scheduled: add.length, cancelled: cancel.length, pending: ids.length };
              });
            });
        });
      });
    });
  }

  function settle(list, result) { list.forEach(function (w) { w(result); }); }

  function kick() {
    timer = null;
    if (running) { timer = setTimeout(kick, DEBOUNCE_MS); return; }
    var j = job, ws = waiters;
    job = null; waiters = [];
    if (!j) { settle(ws, { ok: false, reason: "idle" }); return; }
    var ep = epoch;
    running = run(j.sb, j.token, ep).catch(function (e) {
      console.warn("set alerts: sync failed", e);
      return { ok: false, reason: "error" };
    }).then(function (result) {
      running = null;
      if (ep === epoch) lastDone = Date.now();
      settle(ws, result);
      return result;
    });
  }

  function sync(sb, token, opts) {
    opts = opts || {};
    if (!available() || !sb) return Promise.resolve({ ok: false, reason: "unavailable" });
    if (opts.foreground && !timer && Date.now() - lastDone < FOREGROUND_GAP_MS) {
      return Promise.resolve({ ok: false, reason: "recent" });
    }
    var t = token || storedToken();
    if (token) rememberToken(token);
    job = { sb: sb, token: t ? String(t).toLowerCase() : null };
    return new Promise(function (resolve) {
      waiters.push(resolve);
      clearTimeout(timer);
      timer = setTimeout(kick, opts.now ? 0 : DEBOUNCE_MS);
    });
  }

  // Log out / switch account: the next person on this phone mustn't get the
  // last one's set alerts. Never throws, so sign-out is never blocked.
  function clear(sb, token) {
    var LN = plugin();
    if (!LN) return Promise.resolve({ ok: false, reason: "unavailable" });
    epoch++;
    clearTimeout(timer); timer = null;
    var ws = waiters; job = null; waiters = [];
    settle(ws, { ok: false, reason: "cleared" });
    var t = token || storedToken();
    return Promise.resolve(running).catch(function () {}).then(function () {
      return pendingOurs(LN);
    }).then(function (pend) {
      if (pend.length) return LN.cancel({ notifications: pend.map(function (n) { return { id: Number(n.id) }; }) });
    }).then(function () {
      return ack(sb, t ? String(t).toLowerCase() : null, []);
    }).then(function () { lastDone = 0; return { ok: true }; }, function (e) {
      console.warn("set alerts: clear failed", e);
      return { ok: false, reason: "error" };
    });
  }

  window.RFSetAlerts = {
    available: available,
    sync: sync,
    clear: clear,
    rememberToken: rememberToken,
    localTime: localTime,
    ID_BASE: ID_BASE,
    MAX_PENDING: MAX_PENDING,
  };
})();
