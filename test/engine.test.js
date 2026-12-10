import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeMenu } from '../www/js/menu.js';
import {
  detectEverydayItems, backupSet, suggestDay, resolveDay, makeChoice, passesLeft,
  weekSummary, shoppingList, pendingTastePrompts, foodCatalog, withoutHidden,
} from '../www/js/engine.js';
import { DEFAULT_PACK_ITEMS } from '../www/js/store.js';

const menu = normalizeMenu(JSON.parse(readFileSync(new URL('./fixtures/menu-dec-jan.json', import.meta.url))));
const backups = backupSet(menu);

test('cheese pizza is auto-detected as an everyday backup item, PB&J is not', () => {
  const every = detectEverydayItems(menu);
  assert.ok(every.has('cheese pizza'));
  assert.ok(!every.has('peanut butter & jelly'));
  assert.ok(!every.has('chef salad'), 'chef salad is ~2x/week, not everyday');
});

test('parent overrides add/remove backups', () => {
  const b = backupSet(menu, { 'cheese pizza': false, 'chef salad': true });
  assert.ok(!b.has('cheese pizza'));
  assert.ok(b.has('chef salad'));
});

test('everyday detection needs enough data', () => {
  const tiny = { days: { '2026-12-07': menu.days['2026-12-07'] } };
  assert.equal(detectEverydayItems(tiny).size, 0);
});

const mon = menu.days['2026-12-07']; // Popcorn Chicken + Cheese Pizza

test('loved special -> school lunch', () => {
  const s = suggestDay(mon, { 'popcorn chicken smackers': 'love' }, backups);
  assert.equal(s.status, 'school');
  assert.equal(s.star.name, 'Popcorn Chicken Smackers');
});

test('unrated special -> kid decides (new food)', () => {
  const s = suggestDay(mon, {}, backups);
  assert.equal(s.status, 'decide');
  assert.equal(s.reason, 'new');
});

test('okay special -> kid decides', () => {
  const s = suggestDay(mon, { 'popcorn chicken smackers': 'okay' }, backups);
  assert.deepEqual([s.status, s.reason], ['decide', 'okay']);
});

test('nope special + loved pizza -> pack, but pizza pass available', () => {
  const s = suggestDay(mon, { 'popcorn chicken smackers': 'nope', 'cheese pizza': 'love' }, backups);
  assert.equal(s.status, 'pack');
  assert.equal(s.backupOption.name, 'Cheese Pizza');
});

test('loving cheese pizza alone does NOT make every day a school day', () => {
  const ratings = { 'cheese pizza': 'love' };
  for (const date of ['2026-12-07', '2026-12-08', '2026-12-09']) {
    assert.notEqual(suggestDay(menu.days[date], ratings, backups).status, 'school');
  }
});

test('no school and unknown days', () => {
  assert.equal(suggestDay(menu.days['2026-12-21'], {}, backups).status, 'noschool');
  assert.equal(suggestDay(undefined, {}, backups).status, 'unknown');
});

test('kid choice overrides suggestion; auto otherwise', () => {
  const s = suggestDay(mon, { 'popcorn chicken smackers': 'love' }, backups);
  assert.deepEqual([resolveDay(s, null).choice, resolveDay(s, null).by], ['school', 'auto']);
  assert.deepEqual([resolveDay(s, { choice: 'pack' }).choice, resolveDay(s, { choice: 'pack' }).by], ['pack', 'kid']);
  const d = suggestDay(mon, {}, backups);
  assert.equal(resolveDay(d, null).choice, null);
});

test('pizza passes are limited per week and derived from current ratings', () => {
  const ratings = { 'cheese pizza': 'love', 'popcorn chicken smackers': 'nope', 'deli sandwich on bun': 'nope',
    'chef salad': 'nope', 'beef soft taco with shredded cheese': 'nope' };
  const plan = {};
  const limit = 2;
  const week = () => weekSummary({ mondayKey: '2026-12-07', menu, ratings, backups, plan });
  for (const date of ['2026-12-07', '2026-12-08']) {
    const s = suggestDay(menu.days[date], ratings, backups);
    const r = makeChoice({ choice: 'school', suggestion: s, left: passesLeft(week(), limit, date) });
    assert.ok(r.ok);
    plan[date] = r.entry;
  }
  assert.equal(week().passesUsed, 2);
  assert.equal(passesLeft(week(), limit), 0);
  const s3 = suggestDay(menu.days['2026-12-09'], ratings, backups);
  assert.deepEqual(makeChoice({ choice: 'school', suggestion: s3, left: passesLeft(week(), limit, '2026-12-09') }), { ok: false, why: 'no-passes' });
  // re-choosing an existing pass day doesn't double count
  const s2 = suggestDay(menu.days['2026-12-08'], ratings, backups);
  assert.ok(makeChoice({ choice: 'school', suggestion: s2, left: passesLeft(week(), limit, '2026-12-08'), previous: plan['2026-12-08'] }).ok);
  // kid later decides they love popcorn chicken: Monday no longer uses a pass
  ratings['popcorn chicken smackers'] = 'love';
  assert.equal(week().passesUsed, 1);
  // next week has fresh passes
  assert.equal(passesLeft(weekSummary({ mondayKey: '2026-12-14', menu, ratings, backups, plan }), limit), 2);
});

test('choosing school on a new-food day records a try-it challenge', () => {
  const s = suggestDay(mon, {}, backups);
  const r = makeChoice({ choice: 'school', suggestion: s, left: 2 });
  assert.deepEqual(r.entry.tryNew, ['popcorn chicken smackers']);
  assert.equal(r.entry.viaPass, undefined);
});

test('week summary counts and completeness', () => {
  const ratings = { 'popcorn chicken smackers': 'love', 'deli sandwich on bun': 'nope', 'chef salad': 'nope',
    'beef soft taco with shredded cheese': 'love', 'cheese bites w/ marinara sauce': 'okay',
    'fish treasures with dinner roll': 'nope', 'peanut butter & jelly': 'nope' };
  const plan = { '2026-12-11': { choice: 'pack', pack: ['wrap', 'apple'] } };
  let w = weekSummary({ mondayKey: '2026-12-07', menu, ratings, backups, plan });
  assert.equal(w.schoolDays.length, 5);
  assert.deepEqual(w.undecided.map((d) => d.date), ['2026-12-10']);
  assert.equal(w.complete, false);
  plan['2026-12-10'] = { choice: 'school' };
  w = weekSummary({ mondayKey: '2026-12-07', menu, ratings, backups, plan });
  assert.equal(w.complete, true);
  assert.deepEqual(w.counts, { school: 3, pack: 2 });
  assert.deepEqual(w.needLunchbox.map((d) => d.date), ['2026-12-08']);
  const list = shoppingList(w, DEFAULT_PACK_ITEMS);
  assert.deepEqual(list.map((r) => [r.item.id, r.count]), [['wrap', 1], ['apple', 1]]);
});

test('winter break week has no school days and is never "complete"', () => {
  const w = weekSummary({ mondayKey: '2026-12-21', menu, ratings: {}, backups, plan: {} });
  assert.equal(w.schoolDays.length, 0);
  assert.equal(w.complete, false);
});

test('taste prompts after trying a new food', () => {
  const plan = { '2026-12-07': { choice: 'school', tryNew: ['popcorn chicken smackers'] } };
  const p = pendingTastePrompts({ todayKey: '2026-12-09', menu, ratings: {}, plan });
  assert.deepEqual(p.map((x) => [x.date, x.food.key]), [['2026-12-07', 'popcorn chicken smackers']]);
  assert.equal(pendingTastePrompts({ todayKey: '2026-12-09', menu, ratings: { 'popcorn chicken smackers': 'love' }, plan }).length, 0);
  assert.equal(pendingTastePrompts({ todayKey: '2026-12-09', menu, ratings: {}, plan, dismissed: { '2026-12-07|popcorn chicken smackers': true } }).length, 0);
});

test('food catalog lists each entree once with next date', () => {
  const cat = foodCatalog(menu, backups, '2026-12-09');
  const pizza = cat.find((f) => f.key === 'cheese pizza');
  assert.ok(pizza.backup);
  assert.ok(pizza.count > 20);
  assert.equal(cat.find((f) => f.key === 'chicken tenders with dinner roll').next, '2026-12-14');
  assert.equal(cat.find((f) => f.key === 'popcorn chicken smackers').next, null, 'not served again in range');
  assert.equal(new Set(cat.map((f) => f.key)).size, cat.length);
});

test('hidden grown-up foods disappear from every day, the catalog and the every-day detection', () => {
  const hidden = withoutHidden(menu, { 'chef salad': true });
  assert.ok(Object.values(hidden.days).every((d) => !d.entrees.some((e) => e.key === 'chef salad')));
  assert.ok(Object.values(menu.days).some((d) => d.entrees.some((e) => e.key === 'chef salad')), 'the original menu is untouched');
  assert.ok(!foodCatalog(hidden).some((f) => f.key === 'chef salad'));
  assert.ok(detectEverydayItems(hidden).has('cheese pizza'));
  assert.equal(withoutHidden(menu, {}), menu);
  assert.equal(withoutHidden(menu, { 'chef salad': false }), menu);
  assert.equal(withoutHidden(null, { x: true }), null);
});

test('a day whose only entrées are hidden is a pack day, and school lunch cannot be picked', () => {
  const day = { date: '2026-12-09', noSchool: false, entrees: [{ key: 'chef salad', name: 'Chef Salad' }], sides: [] };
  const only = withoutHidden({ days: { [day.date]: day } }, { 'chef salad': true }).days[day.date];
  const s = suggestDay(only, { 'chef salad': 'love' }, new Set());
  assert.equal(s.status, 'pack');
  assert.equal(s.reason, 'none');
  assert.equal(resolveDay(s, null).choice, 'pack');
  assert.deepEqual(makeChoice({ choice: 'school', suggestion: s, left: 5 }), { ok: false, why: 'no-food' });
});

test('hiding the loved special changes the suggestion', () => {
  const ratings = { 'chef salad': 'love', 'cheese pizza': 'okay' };
  const date = Object.keys(menu.days).find((k) => menu.days[k].entrees.some((e) => e.key === 'chef salad'));
  assert.equal(suggestDay(menu.days[date], ratings, backups).reason, 'love');
  const hidden = withoutHidden(menu, { 'chef salad': true });
  assert.notEqual(suggestDay(hidden.days[date], ratings, backups).star?.key, 'chef salad');
});
