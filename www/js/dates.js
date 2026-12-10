// Date helpers. All dates are handled as local calendar dates and keyed as "YYYY-MM-DD".

export const DAY_MS = 24 * 60 * 60 * 1000;

const pad = (n) => String(n).padStart(2, '0');

/** Date -> "YYYY-MM-DD" (local). */
export function toKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** "YYYY-MM-DD" -> Date at local midnight. */
export function fromKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function addDays(date, n) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
  return d;
}

export function addDaysKey(key, n) {
  return toKey(addDays(fromKey(key), n));
}

/** Monday of the week containing `date` (weeks run Mon–Sun). */
export function startOfWeek(date) {
  const day = date.getDay(); // 0 = Sun
  const diff = day === 0 ? -6 : 1 - day;
  return addDays(date, diff);
}

export function weekKeyOf(key) {
  return toKey(startOfWeek(fromKey(key)));
}

/** The five school days (Mon–Fri) of the week starting at monday key. */
export function weekdaysOf(mondayKey) {
  return [0, 1, 2, 3, 4].map((i) => addDaysKey(mondayKey, i));
}

export function isWeekend(key) {
  const d = fromKey(key).getDay();
  return d === 0 || d === 6;
}

/** MealViewer uses MM-DD-YYYY in URLs. */
export function toMealViewerDate(date) {
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${date.getFullYear()}`;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function dayName(key) {
  return DAY_NAMES[fromKey(key).getDay()];
}

export function shortDayName(key) {
  return dayName(key).slice(0, 3);
}

export function prettyDate(key) {
  const d = fromKey(key);
  return `${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

/** "Today", "Tomorrow", or the weekday name, relative to todayKey. */
export function relativeDayName(key, todayKey) {
  if (key === todayKey) return 'Today';
  if (key === addDaysKey(todayKey, 1)) return 'Tomorrow';
  if (key === addDaysKey(todayKey, -1)) return 'Yesterday';
  return dayName(key);
}

export function weekLabel(mondayKey, todayKey) {
  const thisWeek = weekKeyOf(todayKey);
  if (mondayKey === thisWeek) return 'This week';
  if (mondayKey === addDaysKey(thisWeek, 7)) return 'Next week';
  if (mondayKey === addDaysKey(thisWeek, -7)) return 'Last week';
  return `Week of ${prettyDate(mondayKey)}`;
}

/** "HH:MM" -> {h, m} */
export function parseTime(hhmm) {
  const [h, m] = String(hhmm || '0:0').split(':').map(Number);
  return { h: h || 0, m: m || 0 };
}

export function atTime(key, hhmm) {
  const { h, m } = parseTime(hhmm);
  const d = fromKey(key);
  d.setHours(h, m, 0, 0);
  return d;
}

/** The weekday (Mon–Fri) after / before a date key. */
export function nextWeekdayKey(key) {
  let k = addDaysKey(key, 1);
  while (isWeekend(k)) k = addDaysKey(k, 1);
  return k;
}
export function prevWeekdayKey(key) {
  let k = addDaysKey(key, -1);
  while (isWeekend(k)) k = addDaysKey(k, -1);
  return k;
}

/** Whole days from key a to key b (b later = positive). */
export function daysBetween(a, b) {
  return Math.round((fromKey(b) - fromKey(a)) / DAY_MS);
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "2026-12-09" -> "2026-12" */
export function monthKeyOf(key) {
  return key.slice(0, 7);
}

export function addMonths(monthKey, n) {
  const [y, m] = monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

/** "2026-12" -> "December 2026" (or just "December" with short: true) */
export function monthLabel(monthKey, { short = false } = {}) {
  const [y, m] = monthKey.split('-').map(Number);
  return short ? MONTH_NAMES[m - 1] : `${MONTH_NAMES[m - 1]} ${y}`;
}

/**
 * School-week rows for a month calendar: each row is [Mon..Fri] date keys,
 * with null for days that belong to the month before or after.
 */
export function monthWeeks(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const first = toKey(new Date(y, m - 1, 1));
  const last = toKey(new Date(y, m, 0));
  const rows = [];
  for (let mon = weekKeyOf(first); mon <= last; mon = addDaysKey(mon, 7)) {
    const row = weekdaysOf(mon).map((k) => (k >= first && k <= last ? k : null));
    if (row.some(Boolean)) rows.push(row);
  }
  return rows;
}
