// Stars: earned for brave tasting (and planning the week), spent on rewards the grown-ups set.
// Off unless a grown-up turns it on (settings.starsOn); while off nothing is earned.
// A ledger, not a counter, so changing how many stars something is worth never rewrites the past,
// and grown-ups can see where every star came from. Pure functions only: each returns a new ledger.
//
// Entry: { id, date, kind, n, ... }
//   kind 'try'   n > 0, key, name     a new food tried at school
//   kind 'week'  n > 0, week          a week fully planned (awarded at the week reveal)
//   kind 'gift'  n != 0, note         stars a grown-up added or took away
//   kind 'spend' n < 0, reward, given a reward the kid picked; given = a grown-up handed it over

export const DEFAULT_REWARDS = [
  { id: 'game', emoji: '🎲', name: 'Pick the family game', cost: 5 },
  { id: 'movie', emoji: '📺', name: 'Choose movie night', cost: 8 },
  { id: 'bedtime', emoji: '🌙', name: '15 minutes later bedtime', cost: 10 },
  { id: 'park', emoji: '🛝', name: 'Extra trip to the park', cost: 12 },
];

let seq = 0;
const newId = (kind) => `${kind}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

export function starBalance(ledger = []) {
  return ledger.reduce((sum, e) => sum + (Number(e.n) || 0), 0);
}

/** Stars for trying a new food. One award per food, however often it's tasted. */
export function earnTry(ledger, { key, name, date }, perTry) {
  if (!(perTry > 0) || ledger.some((e) => e.kind === 'try' && e.key === key)) return { ledger, entry: null };
  const entry = { id: newId('try'), date, kind: 'try', n: perTry, key, name };
  return { ledger: [...ledger, entry], entry };
}

/** Stars for a fully planned week. Once per week, so re-watching the reveal doesn't pay twice. */
export function earnWeek(ledger, { week, date }, perWeek) {
  if (!(perWeek > 0) || ledger.some((e) => e.kind === 'week' && e.week === week)) return { ledger, entry: null };
  const entry = { id: newId('week'), date, kind: 'week', n: perWeek, week };
  return { ledger: [...ledger, entry], entry };
}

/**
 * A grown-up adds (n > 0) or takes away (n < 0) stars. The balance never goes below zero.
 * Taps on the same day fold into one entry, so +1 +1 +1 shows as one "+3" in the history.
 */
export function giftStars(ledger, { n, date, note = '' }) {
  const amount = Math.max(n, -starBalance(ledger));
  if (!amount) return { ledger, entry: null };
  const last = ledger[ledger.length - 1];
  if (last?.kind === 'gift' && last.date === date) {
    const total = last.n + amount;
    const rest = ledger.slice(0, -1);
    if (!total) return { ledger: rest, entry: null };
    const entry = { ...last, n: total };
    return { ledger: [...rest, entry], entry };
  }
  const entry = { id: newId('gift'), date, kind: 'gift', n: amount, note };
  return { ledger: [...ledger, entry], entry };
}

/** The kid spends stars on a reward. */
export function spendStars(ledger, reward, date) {
  const cost = Number(reward?.cost) || 0;
  if (cost <= 0) return { ok: false, why: 'bad-reward', ledger };
  if (starBalance(ledger) < cost) return { ok: false, why: 'not-enough', ledger };
  const entry = { id: newId('spend'), date, kind: 'spend', n: -cost, reward: { emoji: reward.emoji, name: reward.name }, given: false };
  return { ok: true, ledger: [...ledger, entry], entry };
}

/** Rewards the kid picked that a grown-up hasn't handed over yet. */
export function owedRewards(ledger = []) {
  return ledger.filter((e) => e.kind === 'spend' && !e.given);
}

export function markGiven(ledger, id) {
  return ledger.map((e) => (e.id === id && e.kind === 'spend' ? { ...e, given: true } : e));
}

/** Undo a reward: the stars go back. */
export function refund(ledger, id) {
  return ledger.filter((e) => !(e.id === id && e.kind === 'spend'));
}

/**
 * Credit foods already tried (state.tasted) that have no stars yet. Used when a grown-up turns stars on,
 * so tries made before (or while stars were off) still count. One award per food, as with earnTry.
 */
export function creditTriedFoods(ledger, tasted = [], perTry, foodInfo = {}) {
  let out = ledger;
  for (const t of tasted) {
    ({ ledger: out } = earnTry(out, { key: t.key, name: foodInfo[t.key]?.name || t.key, date: t.date }, perTry));
  }
  return out;
}
