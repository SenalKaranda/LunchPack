// Words and emoji shared by the app screens, the reminders and the home-screen widget,
// so all three describe a lunch the same way.

const FOOD_EMOJI = [
  [/pizza/, '🍕'], [/taco/, '🌮'], [/burrito|wrap/, '🌯'], [/quesadilla/, '🫓'], [/corn dog|hot dog/, '🌭'],
  [/burger|cheeseburger/, '🍔'], [/nugget|tender|chicken|smacker/, '🍗'], [/fish|pollock/, '🐟'],
  [/spaghetti|pasta|mac/, '🍝'], [/salad/, '🥗'], [/peanut|pb&j|jelly/, '🥜'], [/sandwich|sub|deli|bun/, '🥪'],
  [/cheese/, '🧀'], [/turkey|holiday/, '🦃'], [/rib|bbq|pork/, '🍖'], [/soup|chili/, '🍲'], [/egg/, '🍳'],
  [/pancake|waffle|french toast/, '🥞'], [/rice/, '🍚'], [/potato|fries/, '🍟'],
];

/** A best-guess emoji for a food name (used when there's no photo, and on the widget). */
export function foodEmoji(name) {
  const n = String(name || '').toLowerCase();
  for (const [re, e] of FOOD_EMOJI) if (re.test(n)) return e;
  return '🍽️';
}

/** What the weekly pass is called: a "pizza pass" when pizza is one of the every-day foods. */
export function passInfo(backups) {
  const pizza = [...(backups || [])].some((k) => /pizza/.test(k));
  return pizza ? { emoji: '🍕', name: 'pizza pass', Name: 'Pizza pass' } : { emoji: '🎟️', name: 'backup pass', Name: 'Backup pass' };
}

/** The pack items picked for a day's lunchbox (unknown ids are skipped). */
export function lunchboxItems(entry, packItems) {
  const byId = new Map((packItems || []).map((p) => [p.id, p]));
  return (entry?.pack || []).map((id) => byId.get(id)).filter(Boolean);
}

/** "🥪 Sandwich, 🍎 Apple", or null when nothing is picked yet. */
export function lunchboxText(entry, packItems) {
  const items = lunchboxItems(entry, packItems);
  return items.length ? items.map((p) => `${p.emoji} ${p.name}`).join(', ') : null;
}

/**
 * The food a school-lunch day is about (res from engine.resolveDay): the loved special,
 * the every-day food a pass pays for, or the new food the kid is going to try.
 */
export function schoolMeal(res, day) {
  const s = res.suggestion;
  return s.loved?.[0]
    || (res.viaPass ? s.backupOption || s.backups?.[0] : null)
    || s.fresh?.[0] || s.okay?.[0] || s.star || day?.entrees?.[0] || null;
}
