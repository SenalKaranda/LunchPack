// The "should I pack or eat school lunch?" brain. Pure functions only; easy to unit-test.

import { weekdaysOf, addDaysKey } from './dates.js';

export const LOVE = 'love';
export const OKAY = 'okay';
export const NOPE = 'nope';

export const RATING_ORDER = { [LOVE]: 3, [OKAY]: 2, [NOPE]: 1 };

/**
 * The menu without the foods grown-ups hid (e.g. entrées only adults can get).
 * hidden: { foodKey: true }. Returns the same menu object when nothing is hidden.
 */
export function withoutHidden(menu, hidden = {}) {
  const keys = Object.keys(hidden || {}).filter((k) => hidden[k]);
  if (!menu?.days || !keys.length) return menu;
  const set = new Set(keys);
  const days = {};
  for (const [date, day] of Object.entries(menu.days)) {
    days[date] = day.noSchool ? day : { ...day, entrees: day.entrees.filter((e) => !set.has(e.key)) };
  }
  return { ...menu, days };
}

/**
 * Items served on most school days (e.g. Cheese Pizza) are "backup" items.
 * They only make a day a school-lunch day by spending a limited weekly pass.
 */
export function detectEverydayItems(menu, { threshold = 0.5, minDays = 5 } = {}) {
  const schoolDays = Object.values(menu?.days || {}).filter((d) => !d.noSchool && d.entrees.length);
  const result = new Set();
  if (schoolDays.length < minDays) return result;
  const counts = new Map();
  for (const day of schoolDays) {
    for (const e of day.entrees) counts.set(e.key, (counts.get(e.key) || 0) + 1);
  }
  for (const [key, n] of counts) {
    if (n / schoolDays.length >= threshold) result.add(key);
  }
  return result;
}

/** Auto-detected backups, adjusted by the parent's overrides ({key: true|false}). */
export function backupSet(menu, overrides = {}) {
  const set = detectEverydayItems(menu);
  for (const [key, on] of Object.entries(overrides || {})) {
    if (on) set.add(key);
    else set.delete(key);
  }
  return set;
}

function bestOf(foods, ratings) {
  let best = null;
  for (const f of foods) {
    const r = RATING_ORDER[ratings[f.key]] || 0;
    if (!best || r > (RATING_ORDER[ratings[best.key]] || 0)) best = f;
  }
  return best;
}

/**
 * Suggest what to do for one day.
 * status: 'unknown' (no menu yet) | 'noschool' | 'school' | 'pack' | 'decide'
 * reason: 'love' | 'new' | 'okay' | 'nope' | 'none' (no kids' entrée left after hiding grown-up foods)
 */
export function suggestDay(day, ratings = {}, backups = new Set()) {
  if (!day) return { status: 'unknown' };
  if (day.noSchool) return { status: 'noschool', label: day.label };
  if (!day.entrees.length) {
    return { status: 'pack', reason: 'none', specials: [], backups: [], loved: [], okay: [], nope: [], fresh: [], backupOption: null, star: null };
  }

  const specials = day.entrees.filter((e) => !backups.has(e.key));
  const backupFoods = day.entrees.filter((e) => backups.has(e.key));
  const by = (r) => specials.filter((e) => ratings[e.key] === r);
  const loved = by(LOVE);
  const okay = by(OKAY);
  const nope = by(NOPE);
  const fresh = specials.filter((e) => !ratings[e.key]);
  const likedBackups = backupFoods.filter((e) => ratings[e.key] === LOVE || ratings[e.key] === OKAY);
  const base = {
    specials,
    backups: backupFoods,
    loved,
    okay,
    nope,
    fresh,
    backupOption: bestOf(likedBackups, ratings),
  };

  if (loved.length) return { ...base, status: 'school', reason: 'love', star: loved[0] };
  if (fresh.length) return { ...base, status: 'decide', reason: 'new', star: fresh[0] };
  if (okay.length) return { ...base, status: 'decide', reason: 'okay', star: okay[0] };
  return { ...base, status: 'pack', reason: 'nope', star: nope[0] || null };
}

/**
 * Combine the suggestion with what the kid chose.
 * Returns { choice: 'school'|'pack'|null, by: 'kid'|'auto'|null, viaPass, entry, suggestion }
 * choice is null when there's no school, no menu, or the kid still has to decide.
 * viaPass is derived from *current* ratings, so re-rating a food never leaves a stale pass behind.
 */
export function resolveDay(suggestion, entry) {
  if (suggestion.status === 'noschool' || suggestion.status === 'unknown') {
    return { choice: null, by: null, viaPass: false, entry: null, suggestion };
  }
  if (entry && (entry.choice === 'school' || entry.choice === 'pack')) {
    const viaPass = entry.choice === 'school' && needsPass(suggestion);
    return { choice: entry.choice, by: 'kid', viaPass, entry, suggestion };
  }
  if (suggestion.status === 'school' || suggestion.status === 'pack') {
    return { choice: suggestion.status, by: 'auto', viaPass: false, entry: entry || null, suggestion };
  }
  return { choice: null, by: null, viaPass: false, entry: entry || null, suggestion };
}

/** Does choosing school lunch on this day spend a backup pass? */
export function needsPass(suggestion) {
  return suggestion?.status === 'pack';
}

/** Passes left in a week (from weekSummary), not counting `exceptDate`. */
export function passesLeft(summary, limit, exceptDate = null) {
  const used = summary.days.filter((d) => d.date !== exceptDate && d.viaPass).length;
  return Math.max(0, limit - used);
}

/**
 * Build a plan entry for a kid's choice, enforcing the pass limit.
 * `left` = passes left this week excluding this day. Returns { ok: true, entry } or { ok: false, why }.
 */
export function makeChoice({ choice, suggestion, left, previous }) {
  const entry = { ...(previous || {}), choice };
  delete entry.viaPass;
  if (choice === 'school') {
    if (suggestion.reason === 'none') return { ok: false, why: 'no-food' };
    if (needsPass(suggestion) && left <= 0) return { ok: false, why: 'no-passes' };
    entry.tryNew = suggestion.reason === 'new' ? suggestion.fresh.map((f) => f.key) : [];
  } else {
    entry.tryNew = [];
    entry.pack = entry.pack || [];
  }
  return { ok: true, entry };
}

/** Plan status for a whole week. */
export function weekSummary({ mondayKey, menu, ratings, backups, plan }) {
  const days = weekdaysOf(mondayKey).map((date) => {
    const suggestion = suggestDay(menu?.days?.[date], ratings, backups);
    return { date, ...resolveDay(suggestion, plan[date]) };
  });
  const schoolDays = days.filter((d) => d.suggestion.status !== 'noschool' && d.suggestion.status !== 'unknown');
  const undecided = schoolDays.filter((d) => !d.choice);
  const packDays = schoolDays.filter((d) => d.choice === 'pack');
  const needLunchbox = packDays.filter((d) => !(d.entry?.pack?.length));
  return {
    days,
    schoolDays,
    undecided,
    packDays,
    needLunchbox,
    passesUsed: days.filter((d) => d.viaPass).length,
    hasMenu: schoolDays.length > 0,
    complete: schoolDays.length > 0 && undecided.length === 0,
    counts: {
      school: schoolDays.filter((d) => d.choice === 'school').length,
      pack: packDays.length,
    },
  };
}

/** Aggregate lunchbox picks across the week's pack days into a shopping list. */
export function shoppingList(summary, packItems) {
  const byId = new Map(packItems.map((p) => [p.id, p]));
  const rows = new Map();
  for (const d of summary.packDays) {
    for (const id of d.entry?.pack || []) {
      const item = byId.get(id);
      if (!item) continue;
      const row = rows.get(id) || { item, count: 0, dates: [] };
      row.count += 1;
      row.dates.push(d.date);
      rows.set(id, row);
    }
  }
  const order = ['main', 'fruit', 'snack', 'drink'];
  return [...rows.values()].sort(
    (a, b) => order.indexOf(a.item.cat) - order.indexOf(b.item.cat) || a.item.name.localeCompare(b.item.name),
  );
}

/**
 * "How was it?" prompts: foods the kid planned to try on a recent past school day
 * and hasn't rated yet. Most recent first.
 */
export function pendingTastePrompts({ todayKey, menu, ratings, plan, dismissed = {}, lookbackDays = 7 }) {
  const prompts = [];
  for (let i = 1; i <= lookbackDays; i++) {
    const date = addDaysKey(todayKey, -i);
    const entry = plan[date];
    const day = menu?.days?.[date];
    if (!entry || entry.choice !== 'school' || !day || day.noSchool) continue;
    for (const key of entry.tryNew || []) {
      if (ratings[key] || dismissed[`${date}|${key}`]) continue;
      const food = day.entrees.find((f) => f.key === key);
      if (food) prompts.push({ date, food });
    }
  }
  return prompts;
}

/** All distinct foods in the menu, with how often they're served. */
export function foodCatalog(menu, backups = new Set(), todayKey = null) {
  const map = new Map();
  const dates = Object.keys(menu?.days || {}).sort();
  for (const date of dates) {
    const day = menu.days[date];
    if (day.noSchool) continue;
    for (const f of day.entrees) {
      const row = map.get(f.key) || { ...f, count: 0, next: null, backup: backups.has(f.key) };
      row.count += 1;
      if (!row.img && f.img) row.img = f.img;
      if (todayKey && date >= todayKey && !row.next) row.next = date;
      map.set(f.key, row);
    }
  }
  return [...map.values()];
}
