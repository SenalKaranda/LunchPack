import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Fake Capacitor runtime + LocalNotifications plugin, as www/vendor/capacitor.js would provide on Android.
let calls;
let perm;
let pending;
function installFakeNative({ native = true } = {}) {
  calls = [];
  const ln = {
    checkPermissions: async () => { calls.push(['checkPermissions']); return { display: perm }; },
    requestPermissions: async () => { calls.push(['requestPermissions']); perm = perm === 'prompt' ? 'granted' : perm; return { display: perm }; },
    createChannel: async (c) => { calls.push(['createChannel', c]); },
    getPending: async () => { calls.push(['getPending']); return { notifications: pending }; },
    cancel: async (o) => { calls.push(['cancel', o]); },
    schedule: async (o) => { calls.push(['schedule', o]); return { notifications: o.notifications.map((n) => ({ id: n.id })) }; },
  };
  globalThis.capacitorExports = {
    Capacitor: { isNativePlatform: () => native },
    registerPlugin: (name) => { calls.push(['registerPlugin', name]); return ln; },
  };
}

beforeEach(() => {
  perm = 'prompt';
  pending = [{ id: 1 }, { id: 2 }];
});

test('in a browser, reminders are unsupported and nothing is called', async () => {
  installFakeNative({ native: false });
  const { remindersSupported, syncReminders } = await import(`../www/js/notify.js?web`);
  assert.equal(remindersSupported(), false);
  assert.deepEqual(await syncReminders([]), { ok: false, reason: 'web' });
  assert.equal(calls.length, 0);
});

test('on Android: asks permission, replaces pending reminders, schedules inexact', async () => {
  installFakeNative();
  const { syncReminders } = await import(`../www/js/notify.js?native1`);
  const at = new Date(2026, 11, 9, 19, 0);
  const res = await syncReminders([{ id: 100261210, at, title: 'T', body: 'B' }]);
  assert.deepEqual(res, { ok: true, count: 1 });
  const names = calls.map((c) => c[0]);
  assert.deepEqual(names, ['registerPlugin', 'checkPermissions', 'requestPermissions', 'createChannel', 'getPending', 'cancel', 'schedule']);
  assert.deepEqual(calls.find((c) => c[0] === 'cancel')[1], { notifications: [{ id: 1 }, { id: 2 }] });
  const n = calls.find((c) => c[0] === 'schedule')[1].notifications[0];
  assert.equal(n.isExactNotification, false, 'must not trigger the exact-alarm settings screen');
  assert.equal(n.schedule.at, at);
  assert.equal(n.channelId, 'lunchpack-reminders');
  assert.equal(n.smallIcon, 'ic_stat_lunchpack');
});

test('on Android: denied permission schedules nothing', async () => {
  installFakeNative();
  perm = 'denied';
  const { syncReminders } = await import(`../www/js/notify.js?native2`);
  assert.deepEqual(await syncReminders([{ id: 1, at: new Date(), title: 'T', body: 'B' }]), { ok: false, reason: 'denied' });
  assert.ok(!calls.some((c) => c[0] === 'schedule'));
});

test('nothing to schedule (reminders off): clears old ones without asking for permission', async () => {
  installFakeNative();
  perm = 'prompt';
  const { syncReminders } = await import(`../www/js/notify.js?native3`);
  const res = await syncReminders([]);
  assert.deepEqual(res, { ok: true, count: 0 });
  assert.ok(!calls.some(([c]) => c === 'checkPermissions' || c === 'requestPermissions'));
  assert.ok(calls.some(([c]) => c === 'cancel'));
});
