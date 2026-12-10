import { test } from 'node:test';
import assert from 'node:assert/strict';
import { starBalance, earnTry, earnWeek, giftStars, spendStars, owedRewards, markGiven, refund, creditTriedFoods, DEFAULT_REWARDS }
  from '../www/js/stars.js';

test('trying a new food earns stars once per food', () => {
  let { ledger, entry } = earnTry([], { key: 'tacos', name: 'Tacos', date: '2026-12-09' }, 3);
  assert.equal(entry.n, 3);
  ({ ledger, entry } = earnTry(ledger, { key: 'tacos', name: 'Tacos', date: '2026-12-10' }, 3));
  assert.equal(entry, null);
  assert.equal(starBalance(ledger), 3);
  assert.equal(earnTry([], { key: 'x', date: 'd' }, 0).entry, null); // challenge switched off
});

test('changing what a try is worth does not rewrite old stars', () => {
  let { ledger } = earnTry([], { key: 'a', date: 'd' }, 3);
  ({ ledger } = earnTry(ledger, { key: 'b', date: 'd' }, 5));
  assert.equal(starBalance(ledger), 8);
});

test('a planned week pays once', () => {
  let { ledger } = earnWeek([], { week: '2026-12-14', date: '2026-12-11' }, 2);
  ({ ledger } = earnWeek(ledger, { week: '2026-12-14', date: '2026-12-12' }, 2));
  ({ ledger } = earnWeek(ledger, { week: '2026-12-21', date: '2026-12-12' }, 2));
  assert.equal(starBalance(ledger), 4);
});

test('spending: needs enough stars, then waits for a grown-up; undo gives stars back', () => {
  let { ledger } = giftStars([], { n: 6, date: 'd' });
  const movie = DEFAULT_REWARDS.find((r) => r.id === 'movie'); // 8 stars
  assert.equal(spendStars(ledger, movie, 'd').why, 'not-enough');
  const game = DEFAULT_REWARDS.find((r) => r.id === 'game'); // 5 stars
  const res = spendStars(ledger, game, 'd');
  assert.ok(res.ok);
  ledger = res.ledger;
  assert.equal(starBalance(ledger), 1);
  assert.equal(owedRewards(ledger).length, 1);
  assert.equal(owedRewards(markGiven(ledger, res.entry.id)).length, 0);
  assert.equal(starBalance(markGiven(ledger, res.entry.id)), 1); // handing it over doesn't refund
  const undone = refund(ledger, res.entry.id);
  assert.equal(starBalance(undone), 6);
  assert.equal(owedRewards(undone).length, 0);
});

test('grown-ups can take stars away, but never below zero', () => {
  let { ledger } = giftStars([], { n: 4, date: 'd' });
  ({ ledger } = giftStars(ledger, { n: -10, date: 'd' }));
  assert.equal(starBalance(ledger), 0);
  assert.equal(giftStars(ledger, { n: -1, date: 'd' }).entry, null);
});

test('turning stars on credits foods already tried, once each, keeping what was earned', () => {
  const tasted = [{ key: 'a', date: 'd1' }, { key: 'b', date: 'd2' }, { key: 'a', date: 'd3' }];
  const ledger = creditTriedFoods([], tasted, 3, { a: { name: 'Apple pie' } });
  assert.equal(starBalance(ledger), 6);
  assert.equal(ledger[0].name, 'Apple pie');
  // Off and on again: nothing is paid twice.
  assert.equal(starBalance(creditTriedFoods(ledger, tasted, 5)), 6);
  // A new try since then is credited at the current value.
  assert.equal(starBalance(creditTriedFoods(ledger, [...tasted, { key: 'c', date: 'd4' }], 5)), 11);
});

test('default rewards are not food', () => {
  for (const r of DEFAULT_REWARDS) assert.doesNotMatch(r.name, /candy|ice cream|treat|dessert|cookie|snack/i);
});

test('a grown-up tapping + several times in a day makes one history entry', () => {
  let { ledger } = giftStars([], { n: 1, date: 'd1' });
  ({ ledger } = giftStars(ledger, { n: 1, date: 'd1' }));
  ({ ledger } = giftStars(ledger, { n: 1, date: 'd1' }));
  assert.deepEqual(ledger.map((e) => e.n), [3]);
  ({ ledger } = giftStars(ledger, { n: -3, date: 'd1' }));
  assert.equal(ledger.length, 0); // undone completely
  ({ ledger } = giftStars(ledger, { n: 2, date: 'd1' }));
  ({ ledger } = giftStars(ledger, { n: 1, date: 'd2' }));
  assert.deepEqual(ledger.map((e) => e.n), [2, 1]);
});
