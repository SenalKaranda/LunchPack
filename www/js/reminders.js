// Decide which reminder notifications should exist. Pure: (state, menu, now) -> list.
// notify.js hands the list to the Android notification scheduler.

import { toKey, addDaysKey, atTime, weekKeyOf, fromKey } from './dates.js';
import { suggestDay, resolveDay, backupSet, weekSummary, withoutHidden } from './engine.js';
import { findBreaks, backFrom, backText } from './breaks.js';
import { lunchboxText, schoolMeal } from './labels.js';

// Notification ids: kind * 1,000,000 + yymmdd, so kinds never collide.
const ID_PACK = 1000000;
const ID_NUDGE = 2000000;
const ID_DAYOFF = 3000000;
const ID_BACK = 4000000;

function dateNum(key) {
  // 2026-12-07 -> 261207
  return Number(key.slice(2).replace(/-/g, ''));
}

/**
 * @returns {{id:number, at:Date, title:string, body:string, kind:string}[]}
 *   kind: pack (evening before a pack day) | nudge (weekly planning) |
 *         dayoff (evening before a break or holiday) | back (evening before school starts again)
 */
export function buildReminders(state, rawMenu, now = new Date(), horizonDays = 21) {
  const out = [];
  const r = state.settings.reminders;
  const menu = withoutHidden(rawMenu, state.settings.hiddenFoods);
  const todayKey = toKey(now);
  const backups = backupSet(menu, state.settings.backupOverrides);
  const breaks = findBreaks(menu);
  const name = state.settings.kidName ? `, ${state.settings.kidName}` : '';
  const resolve = (date) => resolveDay(suggestDay(menu?.days?.[date], state.ratings, backups), state.plan[date]);
  const eveningBefore = (date) => atTime(addDaysKey(date, -1), r.packTime);

  if (r.packEvening) {
    for (let i = 1; i <= horizonDays; i++) {
      const date = addDaysKey(todayKey, i);
      const res = resolve(date);
      if (res.choice !== 'pack') continue;
      const at = eveningBefore(date);
      if (at <= now) continue;
      const box = lunchboxText(res.entry, state.packItems);
      out.push({
        id: ID_PACK + dateNum(date),
        at,
        kind: 'pack',
        title: backFrom(breaks, date)
          ? `🎒 Back to school tomorrow${name}! It's a pack-lunch day.`
          : `🎒 Tomorrow is a pack-lunch day${name}!`,
        body: box ? `Your lunchbox: ${box}` : 'Open LunchPack to pick what goes in your lunchbox.',
      });
    }
  }

  if (r.daysOff) {
    for (const b of breaks) {
      // Heads-up the evening before the first day off.
      const at = eveningBefore(b.start);
      if (at > now && b.start <= addDaysKey(todayKey, horizonDays)) {
        const what = b.days >= 3 ? `${b.name} starts! ${b.emoji}` : `${b.name} ${b.emoji}`;
        out.push({
          id: ID_DAYOFF + dateNum(b.start),
          at,
          kind: 'dayoff',
          title: `🎉 No school tomorrow${name}!`,
          body: [what, backText(b) ? `${backText(b)}.` : ''].filter(Boolean).join(' '),
        });
      }
      // "Back to school tomorrow" after a real break (not after a single holiday).
      // Pack days already get one from the pack reminder above.
      if (!b.back || b.days < 3 || b.back > addDaysKey(todayKey, horizonDays)) continue;
      const backAt = eveningBefore(b.back);
      const res = resolve(b.back);
      if (backAt <= now || (res.choice === 'pack' && r.packEvening)) continue;
      let body;
      if (res.choice === 'school') body = `School lunch tomorrow: ${schoolMeal(res, menu.days[b.back])?.name || 'yum'}! 🏫`;
      else if (res.choice === 'pack') body = `It's a pack-lunch day. ${lunchboxText(res.entry, state.packItems) || 'Pick your lunchbox in LunchPack.'}`;
      else body = 'School lunch or lunchbox? Open LunchPack to choose.';
      out.push({ id: ID_BACK + dateNum(b.back), at: backAt, kind: 'back', title: `🏫 Back to school tomorrow${name}!`, body });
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
      // A whole week off (a break): nothing to plan, so no nudge.
      if (summary.days.every((d) => d.suggestion.status === 'noschool')) continue;
      const left = summary.undecided.length;
      const returning = summary.schoolDays.some((d) => backFrom(breaks, d.date));
      out.push({
        id: ID_NUDGE + dateNum(date),
        at,
        kind: 'nudge',
        title: returning ? `📅 School's back next week${name}!` : `📅 Lunch planning time${name}!`,
        body: left
          ? `${left} day${left === 1 ? '' : 's'} next week need${left === 1 ? 's' : ''} your choice. Let's plan!`
          : 'Check next week’s menu and get your lunchbox ready.',
      });
      added += 1;
    }
  }

  return out.sort((a, b) => a.at - b.at);
}
