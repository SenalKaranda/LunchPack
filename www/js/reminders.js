// Decide which reminder notifications should exist. Pure: (state, menu, now) -> list.
// notify.js hands the list to the Android notification scheduler.

import { toKey, addDaysKey, atTime, weekKeyOf, fromKey } from './dates.js';
import { suggestDay, resolveDay, backupSet, weekSummary } from './engine.js';

const ID_PACK = 100000; // + yyyymmdd offset
const ID_NUDGE = 200000;

function dateNum(key) {
  // 2026-12-07 -> 261207 (fits comfortably in a 32-bit int)
  return Number(key.slice(2).replace(/-/g, ''));
}

function lunchboxText(entry, packItems) {
  const byId = new Map((packItems || []).map((p) => [p.id, p]));
  const names = (entry?.pack || []).map((id) => byId.get(id)).filter(Boolean).map((p) => `${p.emoji} ${p.name}`);
  return names.length ? names.join(', ') : null;
}

/**
 * @returns {{id:number, at:Date, title:string, body:string, kind:string}[]}
 */
export function buildReminders(state, menu, now = new Date(), horizonDays = 21) {
  const out = [];
  const r = state.settings.reminders;
  const todayKey = toKey(now);
  const backups = backupSet(menu, state.settings.backupOverrides);
  const name = state.settings.kidName ? `, ${state.settings.kidName}` : '';

  if (r.packEvening) {
    for (let i = 1; i <= horizonDays; i++) {
      const date = addDaysKey(todayKey, i);
      const day = menu?.days?.[date];
      const res = resolveDay(suggestDay(day, state.ratings, backups), state.plan[date]);
      if (res.choice !== 'pack') continue;
      const at = atTime(addDaysKey(date, -1), r.packTime);
      if (at <= now) continue;
      const box = lunchboxText(res.entry, state.packItems);
      out.push({
        id: ID_PACK + dateNum(date),
        at,
        kind: 'pack',
        title: `🎒 Tomorrow is a pack-lunch day${name}!`,
        body: box ? `Your lunchbox: ${box}` : 'Open LunchPack to pick what goes in your lunchbox.',
      });
    }
  }

  if (r.weeklyNudge) {
    // Next few occurrences of the chosen weekday/time.
    const wanted = Number(r.nudgeDay); // 0 = Sunday ... 6 = Saturday
    let added = 0;
    for (let i = 0; i <= horizonDays + 7 && added < 3; i++) {
      const date = addDaysKey(todayKey, i);
      if (fromKey(date).getDay() !== wanted) continue;
      const at = atTime(date, r.nudgeTime);
      if (at <= now) continue;
      // Remind about the week that starts after this nudge.
      const nextMonday = weekKeyOf(addDaysKey(date, wanted === 0 ? 1 : 7 - wanted + 1));
      const summary = weekSummary({ mondayKey: nextMonday, menu, ratings: state.ratings, backups, plan: state.plan });
      const left = summary.undecided.length;
      out.push({
        id: ID_NUDGE + dateNum(date),
        at,
        kind: 'nudge',
        title: `📅 Lunch planning time${name}!`,
        body: left
          ? `${left} day${left === 1 ? '' : 's'} next week need${left === 1 ? 's' : ''} your choice. Let's plan!`
          : 'Check next week’s menu and get your lunchbox ready.',
      });
      added += 1;
    }
  }

  return out.sort((a, b) => a.at - b.at);
}
