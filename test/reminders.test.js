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

test('weekly planning nudge on chosen day, counts undecided days', () => {
  const s = stateWith();
  const now = new Date(2026, 11, 9, 8, 0);
  const nudges = buildReminders(s, menu, now).filter((r) => r.kind === 'nudge');
  assert.equal(nudges.length, 3);
  assert.equal(nudges[0].at.getDay(), 0);
  assert.equal(nudges[0].at.getHours(), 17);
  assert.match(nudges[0].body, /4 days next week/ /* Fri Dec 18 is winter break */);
  assert.equal(new Set(nudges.map((n) => n.id)).size, 3);
});

test('reminders can be switched off', () => {
  const s = stateWith({ plan: { '2026-12-10': { choice: 'pack' } } });
  s.settings.reminders.packEvening = false;
  s.settings.reminders.weeklyNudge = false;
  assert.equal(buildReminders(s, menu, new Date(2026, 11, 9, 8)).length, 0);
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
