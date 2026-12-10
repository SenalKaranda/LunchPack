// School breaks and holidays, worked out from the menu's no-school days.
// MealViewer marks every day off ("Winter Break: No School", "Staff Work Day - No School"),
// so a run of no-school weekdays is a break, and the first school day after it is "back to school".
// Pure functions only.

import { isWeekend, nextWeekdayKey, prevWeekdayKey, shortDayName, prettyDate, daysBetween } from './dates.js';

/** "Winter Break: No School" -> "Winter Break", "Staff Work Day - No School" -> "Staff Work Day" */
export function breakName(label) {
  const s = String(label || '')
    .replace(/^\s*no school\s*[-–:]\s*/i, '')
    .replace(/\s*[-–:]\s*no school\b.*$/i, '')
    .replace(/[\s!.]+$/, '')
    .trim();
  return s && !/^no school$/i.test(s) ? s : 'Day off';
}

export function breakEmoji(name) {
  const n = String(name || '').toLowerCase();
  if (/winter|christmas/.test(n)) return '❄️';
  if (/spring/.test(n)) return '🌷';
  if (/summer/.test(n)) return '☀️';
  if (/thanksgiving/.test(n)) return '🦃';
  return '🎉';
}

/** The most common cleaned-up name in a run ("Winter Break" beats one "Staff Work Day"). */
function nameOf(labels) {
  const counts = new Map();
  for (const l of labels) {
    const n = breakName(l);
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  let best = null;
  for (const [n, c] of counts) if (!best || c > best[1]) best = [n, c];
  return best ? best[0] : 'Day off';
}

/**
 * Runs of no-school weekdays; a weekend in the middle doesn't end a run.
 * @returns {{start:string, end:string, days:number, name:string, emoji:string, back:string|null}[]}
 *   days = weekdays off; back = first school day after the run, or null if its menu isn't out yet.
 */
export function findBreaks(menu) {
  const days = menu?.days || {};
  const dates = Object.keys(days).filter((k) => !isWeekend(k)).sort();
  const runs = [];
  let cur = null;
  for (const date of dates) {
    if (!days[date].noSchool) continue;
    if (cur && prevWeekdayKey(date) === cur.end) {
      cur.end = date;
      cur.labels.push(days[date].label);
    } else {
      cur = { start: date, end: date, labels: [days[date].label] };
      runs.push(cur);
    }
  }
  return runs.map(({ start, end, labels }) => {
    const after = nextWeekdayKey(end);
    const name = nameOf(labels);
    return {
      start,
      end,
      days: labels.length,
      name,
      emoji: breakEmoji(name),
      back: days[after] && !days[after].noSchool ? after : null,
    };
  });
}

/** The break a date falls in (weekends inside a break count). */
export function breakOn(breaks, date) {
  return breaks.find((b) => b.start <= date && date <= b.end) || null;
}

/** The next break starting after `date`, if it starts within `withinDays`. */
export function upcomingBreak(breaks, date, withinDays = 14) {
  const b = breaks.find((x) => x.start > date);
  return b && daysBetween(date, b.start) <= withinDays ? b : null;
}

/** Is this date the first school day after a break of at least `minDays` weekdays? */
export function backFrom(breaks, date, minDays = 3) {
  return breaks.find((b) => b.back === date && b.days >= minDays) || null;
}

const dayAndDate = (k) => `${shortDayName(k)} ${prettyDate(k)}`;

/** "Back to school Tue Jan 5", or '' when the return date isn't known yet. */
export function backText(b) {
  return b?.back ? `Back to school ${dayAndDate(b.back)}` : '';
}

/** "Fri Dec 18 – Mon Jan 4", or just "Mon Jan 18" for a single day. */
export function breakSpan(b) {
  return b.start === b.end ? dayAndDate(b.start) : `${dayAndDate(b.start)} – ${dayAndDate(b.end)}`;
}
