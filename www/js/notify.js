// Bridge to Android notifications via Capacitor's LocalNotifications plugin.
// In a normal browser this quietly does nothing (web apps can't reliably schedule reminders).

const CHANNEL_ID = 'lunchpack-reminders';
const SMALL_ICON = 'ic_stat_lunchpack';

let localNotifications = null;

function plugin() {
  // capacitorExports comes from www/vendor/capacitor.js (Capacitor's standalone runtime).
  const cx = globalThis.capacitorExports;
  const cap = cx?.Capacitor || globalThis.Capacitor;
  if (!cap?.isNativePlatform?.()) return null;
  if (!localNotifications) {
    const register = cx?.registerPlugin || cap.registerPlugin;
    localNotifications = register ? register('LocalNotifications') : cap.Plugins?.LocalNotifications || null;
  }
  return localNotifications;
}

export function remindersSupported() {
  return !!plugin();
}

let channelReady = false;

async function ensureChannel(ln) {
  if (channelReady) return;
  try {
    await ln.createChannel({
      id: CHANNEL_ID,
      name: 'Lunch reminders',
      description: 'Pack-lunch and weekly planning reminders',
      importance: 4,
      visibility: 1,
      vibration: true,
    });
  } catch {
    /* older Android: channels not needed */
  }
  channelReady = true;
}

/** Ask for notification permission (Android 13+ shows a prompt). Returns true if allowed. */
export async function ensurePermission() {
  const ln = plugin();
  if (!ln) return false;
  let perm = await ln.checkPermissions();
  if (perm.display === 'prompt' || perm.display === 'prompt-with-rationale') {
    perm = await ln.requestPermissions();
  }
  return perm.display === 'granted';
}

/**
 * Replace all scheduled reminders with `list` (from reminders.js buildReminders).
 * Returns { ok, reason?, count? }.
 */
export async function syncReminders(list) {
  const ln = plugin();
  if (!ln) return { ok: false, reason: 'web' };
  try {
    if (!(await ensurePermission())) return { ok: false, reason: 'denied' };
    await ensureChannel(ln);
    const pending = await ln.getPending();
    if (pending?.notifications?.length) {
      await ln.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    }
    if (list.length) {
      await ln.schedule({
        notifications: list.map((r) => ({
          id: r.id,
          title: r.title,
          body: r.body,
          largeBody: r.body,
          channelId: CHANNEL_ID,
          smallIcon: SMALL_ICON,
          // Inexact is fine for "around 7pm" and never sends the kid to Android's
          // "Alarms & reminders" settings screen (exact alarms are denied by default on Android 14+).
          isExactNotification: false,
          schedule: { at: r.at, allowWhileIdle: true },
        })),
      });
    }
    return { ok: true, count: list.length };
  } catch (err) {
    return { ok: false, reason: String(err?.message || err) };
  }
}

export async function testNotification() {
  const ln = plugin();
  if (!ln) return { ok: false, reason: 'web' };
  if (!(await ensurePermission())) return { ok: false, reason: 'denied' };
  await ensureChannel(ln);
  await ln.schedule({
    notifications: [{
      id: 999999,
      title: '🎒 LunchPack test',
      body: 'Reminders are working!',
      channelId: CHANNEL_ID,
      smallIcon: SMALL_ICON,
      isExactNotification: false,
      schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
    }],
  });
  return { ok: true };
}
