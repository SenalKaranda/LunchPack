import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeMenu } from '../www/js/menu.js';
import { buildReminders } from '../www/js/reminders.js';
import { defaultState, exportState, importState } from '../www/js/store.js';

const menu = normalizeMenu(JSON.parse(readFileSync(new URL('./fixtures/menu-dec-jan.json', import.meta.url))));

function stateWith(extra = {}) {
  const s = defaultState();
  s.settings.kidName = 'Sam';
  Object.assign(s, extra);
  return s;
}

test('pack reminder the evening before each pack day, with lunchbox contents', () => {
  const s = stateWith({ plan: { '2026-12-10': { choice: 'pack', pack: ['wrap', 'apple'] } } });
  const now = new Date(2026, 11, 9, 8, 0); // Wed 8am
  const rs = buildReminders(s, menu, now).filter((r) => r.kind === 'pack');
  assert.equal(rs.length, 1);
  assert.equal(rs[0].at.getTime(), new Date(2026, 11, 9, 19, 0).getTime());
  assert.match(rs[0].title, /Sam/);
  assert.match(rs[0].body, /Wrap, .*Apple/);
});

test('auto pack days (nope foods) also get reminders; past times are skipped', () => {
  const s = stateWith({ ratings: { 'deli sandwich on bun': 'nope', 'chef salad': 'nope' } });
  const now = new Date(2026, 11, 7, 20, 0); // Mon 8pm: Tue reminder time (Mon 7pm) already passed
  const rs = buildReminders(s, menu, now).filter((r) => r.kind === 'pack');
  assert.ok(!rs.some((r) => r.at <= now));
  const s2 = stateWith({ ratings: { 'deli sandwich on bun': 'nope', 'chef salad': 'nope' } });
  const rs2 = buildReminders(s2, menu, new Date(2026, 11, 7, 9, 0)).filter((r) => r.kind === 'pack');
  assert.equal(rs2[0].at.getTime(), new Date(2026, 11, 7, 19, 0).getTime());
  assert.match(rs2[0].body, /pick what goes/);
});

test('weekly planning nudge on chosen day, counts undecided days, skips weeks with no school', () => {
  const s = stateWith();
  const now = new Date(2026, 11, 9, 8, 0);
  const nudges = buildReminders(s, menu, now).filter((r) => r.kind === 'nudge');
  // Sun Dec 13 (for Dec 14-18), then Dec 20 and Dec 27 are skipped (whole weeks of winter break),
  // then Sun Jan 3 for the week school starts again.
  assert.deepEqual(nudges.map((n) => n.at.getDate()), [13, 3]);
  assert.equal(nudges[0].at.getDay(), 0);
  assert.equal(nudges[0].at.getHours(), 17);
  assert.match(nudges[0].body, /4 days next week/ /* Fri Dec 18 is winter break */);
  assert.match(nudges[0].title, /planning time/);
  assert.match(nudges[1].title, /School's back next week, Sam/);
  assert.match(nudges[1].body, /4 days next week/ /* Mon Jan 4 is a staff day */);
  assert.equal(new Set(nudges.map((n) => n.id)).size, 2);
});

test('day-off heads-up the evening before a break, with the back-to-school date', () => {
  const s = stateWith();
  const rs = buildReminders(s, menu, new Date(2026, 11, 9, 8, 0)).filter((r) => r.kind === 'dayoff');
  assert.equal(rs.length, 1);
  assert.equal(rs[0].at.getTime(), new Date(2026, 11, 17, 19, 0).getTime()); // Thu before Fri Dec 18
  assert.equal(rs[0].title, '🎉 No school tomorrow, Sam!');
  assert.equal(rs[0].body, 'Winter Break starts! ❄️ Back to school Tue Jan 5.');
  // A single holiday gets a heads-up too (MLK day, Mon Jan 18 -> Sunday evening).
  const jan = buildReminders(s, menu, new Date(2027, 0, 10, 8, 0)).filter((r) => r.kind === 'dayoff');
  assert.equal(jan[0].at.getTime(), new Date(2027, 0, 17, 19, 0).getTime());
  assert.equal(jan[0].body, 'MLK Jr. Holiday 🎉 Back to school Tue Jan 19.');
  // ...but no "back to school" after a single day off.
  assert.ok(!buildReminders(s, menu, new Date(2027, 0, 10, 8, 0)).some((r) => r.kind === 'back'));
});

test('back-to-school reminder after a break says what lunch is', () => {
  const s = stateWith();
  const now = new Date(2026, 11, 28, 8, 0);
  const back = buildReminders(s, menu, now).filter((r) => r.kind === 'back');
  assert.equal(back.length, 1);
  assert.equal(back[0].at.getTime(), new Date(2027, 0, 4, 19, 0).getTime()); // Mon Jan 4 evening (staff day)
  assert.equal(back[0].title, '🏫 Back to school tomorrow, Sam!');
  assert.match(back[0].body, /choose/);
  // A pack day after the break: one reminder, the pack one, with a back-to-school title.
  const s2 = stateWith({ plan: { '2027-01-05': { choice: 'pack', pack: ['wrap'] } } });
  const rs = buildReminders(s2, menu, now).filter((r) => r.at.getDate() === 4 && r.at.getMonth() === 0);
  assert.deepEqual(rs.map((r) => r.kind), ['pack']);
  assert.match(rs[0].title, /Back to school tomorrow, Sam! It's a pack-lunch day/);
  assert.match(rs[0].body, /Wrap/);
});

test('notification ids never collide across kinds', () => {
  const s = stateWith({ plan: { '2027-01-05': { choice: 'pack' } } });
  const rs = buildReminders(s, menu, new Date(2026, 11, 9, 8, 0), 40);
  assert.equal(new Set(rs.map((r) => r.id)).size, rs.length);
  assert.ok(rs.every((r) => Number.isInteger(r.id) && r.id > 999999 && r.id < 2 ** 31));
});

test('reminders can be switched off', () => {
  const s = stateWith({ plan: { '2026-12-10': { choice: 'pack' } } });
  s.settings.reminders.packEvening = false;
  s.settings.reminders.weeklyNudge = false;
  s.settings.reminders.daysOff = false;
  assert.equal(buildReminders(s, menu, new Date(2026, 11, 9, 8)).length, 0);
});

test('hidden grown-up foods never drive a reminder', () => {
  // Thu Dec 10's only liked food is hidden: no school-lunch reason left, so it becomes a pack day.
  const day = menu.days['2026-12-10'];
  const s = stateWith({ ratings: Object.fromEntries(day.entrees.map((e) => [e.key, 'nope'])) });
  const liked = day.entrees.find((e) => e.key !== 'cheese pizza');
  s.ratings[liked.key] = 'love';
  const at = (st) => buildReminders(st, menu, new Date(2026, 11, 9, 8)).filter((r) => r.kind === 'pack' && r.at.getDate() === 9);
  assert.equal(at(s).length, 0);
  s.settings.hiddenFoods = { [liked.key]: true };
  assert.equal(at(s).length, 1);
});

test('backup export/import round-trips and rejects junk', () => {
  const s = stateWith({ ratings: { 'cheese pizza': 'love' } });
  s.menuCache = { big: true };
  const text = exportState(s);
  assert.ok(!text.includes('"big"'));
  const back = importState(text);
  assert.equal(back.ratings['cheese pizza'], 'love');
  assert.equal(back.settings.kidName, 'Sam');
  assert.throws(() => importState('{"hello":1}'));
});
