// Home-screen widget (Android only).
// The widget can't read the app's storage, so after every change the app hands it a small
// snapshot: the words and emoji to show for each school day over the next few weeks.
// The native side (TodayLunchWidget.java) only picks which day to show, so the widget stays
// right even if the app isn't opened for days.

import { toKey, addDaysKey, isWeekend } from './dates.js';
import { suggestDay, resolveDay, backupSet, withoutHidden } from './engine.js';
import { findBreaks, breakOn, breakName, breakEmoji, backText } from './breaks.js';
import { foodEmoji, passInfo, lunchboxText, schoolMeal } from './labels.js';
import { nativePlugin } from './native.js';

export const WIDGET_VERSION = 1;

/**
 * One widget line-up for a day: { k: kind, e: emoji, t: title, d: detail, x: extra line }.
 * kind is school | pack | decide | noschool | unknown (it picks the widget's colour).
 * brk: the break this day falls in (breaks.js), for "Winter Break · Back to school Tue Jan 5".
 */
export function describeDay(res, day, { pass, packItems, brk = null }) {
  const s = res.suggestion;
  if (s.status === 'noschool') {
    const name = brk?.name || (s.label ? breakName(s.label) : 'Enjoy your day off!');
    return { k: 'noschool', e: brk?.emoji || breakEmoji(name), t: 'No school!', d: name, x: backText(brk) };
  }
  if (s.status === 'unknown') return { k: 'unknown', e: '🔮', t: 'No menu yet', d: 'Check back soon!', x: '' };
  if (res.choice === 'school') {
    const food = schoolMeal(res, day);
    let x = '';
    if (res.entry?.tryNew?.length) x = '🌟 Try-it challenge!';
    else if (res.viaPass) x = `${pass.emoji} Using a ${pass.name}`;
    return { k: 'school', e: foodEmoji(food?.name), t: 'School lunch', d: food?.name || '', x };
  }
  if (res.choice === 'pack') {
    return { k: 'pack', e: '🎒', t: 'Pack lunch', d: lunchboxText(res.entry, packItems) || 'Pick your lunchbox!', x: '' };
  }
  const star = s.star;
  return {
    k: 'decide',
    e: foodEmoji(star?.name),
    t: 'Time to choose!',
    d: star?.name || '',
    x: s.reason === 'new' ? '🌟 New food!' : '',
  };
}

/** Snapshot for the widget: every weekday from today for `horizonDays` days. Pure. */
export function buildWidgetSnapshot(state, rawMenu, now = new Date(), horizonDays = 42) {
  const days = {};
  if (!state.settings.schoolId || !rawMenu) return { v: WIDGET_VERSION, days };
  const menu = withoutHidden(rawMenu, state.settings.hiddenFoods);
  const today = toKey(now);
  const backups = backupSet(menu, state.settings.backupOverrides);
  const breaks = findBreaks(menu);
  const ctx = { pass: passInfo(backups), packItems: state.packItems };
  for (let i = 0; i <= horizonDays; i++) {
    const date = addDaysKey(today, i);
    if (isWeekend(date)) continue;
    const day = menu.days?.[date];
    const res = resolveDay(suggestDay(day, state.ratings, backups), state.plan[date]);
    days[date] = describeDay(res, day, { ...ctx, brk: breakOn(breaks, date) });
  }
  return { v: WIDGET_VERSION, days };
}

export function widgetSupported() {
  return !!nativePlugin('LunchWidget');
}

let lastSent = null;

/** Hand the snapshot to the native widget. Skips the call when nothing changed. Returns { ok, ... }. */
export async function syncWidget(snapshot) {
  const plugin = nativePlugin('LunchWidget');
  if (!plugin) return { ok: false, reason: 'web' };
  const json = JSON.stringify(snapshot);
  if (json === lastSent) return { ok: true, unchanged: true };
  try {
    const res = await plugin.update({ snapshot: json });
    lastSent = json;
    return { ok: true, widgets: res?.widgets ?? 0 };
  } catch (err) {
    // e.g. an older APK without the widget: nothing to update.
    return { ok: false, reason: String(err?.message || err) };
  }
}
