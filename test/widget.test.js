import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeMenu } from '../www/js/menu.js';
import { defaultState } from '../www/js/store.js';
import { buildWidgetSnapshot, syncWidget, widgetSupported } from '../www/js/widget.js';

const menu = normalizeMenu(JSON.parse(readFileSync(new URL('./fixtures/menu-dec-jan.json', import.meta.url))));
const WED = new Date(2026, 11, 9, 7, 30); // Wed Dec 9, 7:30am

function stateWith(extra = {}) {
  const s = defaultState();
  s.settings.schoolId = 'SampleElementarySchool';
  Object.assign(s, extra);
  return s;
}

test('no school set up yet: empty snapshot (widget shows "open the app")', () => {
  const s = defaultState();
  assert.deepEqual(buildWidgetSnapshot(s, menu, WED), { v: 1, days: {} });
  assert.deepEqual(buildWidgetSnapshot(stateWith(), null, WED), { v: 1, days: {} });
});

test('covers weekdays from today on, skipping weekends', () => {
  const snap = buildWidgetSnapshot(stateWith(), menu, WED, 7);
  assert.deepEqual(Object.keys(snap.days), ['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16']);
});

test('a loved special is a school-lunch day with the food and its emoji', () => {
  const s = stateWith({ ratings: { 'beef soft taco with shredded cheese': 'love' } });
  const d = buildWidgetSnapshot(s, menu, WED).days['2026-12-09'];
  assert.equal(d.k, 'school');
  assert.equal(d.t, 'School lunch');
  assert.match(d.d, /taco/i);
  assert.equal(d.e, '🌮');
  assert.equal(d.x, '');
});

test('pack day lists the lunchbox, or asks the kid to pick one', () => {
  const s = stateWith({ plan: { '2026-12-10': { choice: 'pack', pack: ['wrap', 'apple'] } } });
  let d = buildWidgetSnapshot(s, menu, WED).days['2026-12-10'];
  assert.equal(d.k, 'pack');
  assert.equal(d.e, '🎒');
  assert.match(d.d, /Wrap.*Apple/);
  s.plan['2026-12-10'].pack = [];
  d = buildWidgetSnapshot(s, menu, WED).days['2026-12-10'];
  assert.equal(d.d, 'Pick your lunchbox!');
});

test('undecided day with new foods says "Time to choose!"', () => {
  const d = buildWidgetSnapshot(stateWith(), menu, WED).days['2026-12-11'];
  assert.equal(d.k, 'decide');
  assert.equal(d.t, 'Time to choose!');
  assert.equal(d.x, '🌟 New food!');
  assert.ok(d.d.length > 0);
});

test('try-it day and pizza-pass day get an extra line', () => {
  const s = stateWith({
    ratings: { 'chicken tenders with dinner roll': 'nope', 'cheese pizza': 'love' },
    plan: {
      '2026-12-11': { choice: 'school', tryNew: ['fish treasures with dinner roll'] },
      '2026-12-14': { choice: 'school', tryNew: [] },
    },
  });
  const days = buildWidgetSnapshot(s, menu, WED).days;
  assert.equal(days['2026-12-11'].x, '🌟 Try-it challenge!');
  assert.equal(days['2026-12-14'].k, 'school');
  assert.match(days['2026-12-14'].d, /pizza/i);
  assert.equal(days['2026-12-14'].x, '🍕 Using a pizza pass');
});

test('holidays show the school’s label; days past the menu are "not out yet"', () => {
  const days = buildWidgetSnapshot(stateWith(), menu, WED, 120).days;
  assert.equal(days['2026-12-18'].k, 'noschool');
  assert.match(days['2026-12-18'].d, /Winter Break/);
  const last = Object.keys(days).at(-1);
  assert.equal(days[last].k, 'unknown');
});

test('in a browser the widget sync does nothing', async () => {
  delete globalThis.capacitorExports;
  assert.equal(widgetSupported(), false);
  assert.deepEqual(await syncWidget({ v: 1, days: {} }), { ok: false, reason: 'web' });
});

test('on Android it sends the snapshot as JSON, and skips unchanged snapshots', async () => {
  const sent = [];
  let fail = false;
  globalThis.capacitorExports = {
    Capacitor: { isNativePlatform: () => true },
    registerPlugin: (name) => {
      assert.equal(name, 'LunchWidget');
      return { update: async ({ snapshot }) => { if (fail) throw new Error('not implemented'); sent.push(snapshot); return { widgets: 1 }; } };
    },
  };
  const snap = buildWidgetSnapshot(stateWith(), menu, WED, 3);
  assert.deepEqual(await syncWidget(snap), { ok: true, widgets: 1 });
  assert.deepEqual(JSON.parse(sent[0]), snap);
  assert.deepEqual(await syncWidget(snap), { ok: true, unchanged: true });
  assert.equal(sent.length, 1);
  // An older APK without the widget plugin: report it, don't throw.
  fail = true;
  const res = await syncWidget(buildWidgetSnapshot(stateWith(), menu, WED, 5));
  assert.equal(res.ok, false);
  assert.match(res.reason, /not implemented/);
  delete globalThis.capacitorExports;
});

test('days off show the break name and when school is back', () => {
  const snap = buildWidgetSnapshot(stateWith(), menu, new Date(2026, 11, 17, 16, 0), 30);
  assert.deepEqual(snap.days['2026-12-18'], { k: 'noschool', e: '❄️', t: 'No school!', d: 'Winter Break', x: 'Back to school Tue Jan 5' });
  assert.deepEqual(snap.days['2027-01-04'], { k: 'noschool', e: '❄️', t: 'No school!', d: 'Winter Break', x: 'Back to school Tue Jan 5' });
  const mlk = buildWidgetSnapshot(stateWith(), menu, new Date(2027, 0, 15, 16, 0), 5).days['2027-01-18'];
  assert.deepEqual(mlk, { k: 'noschool', e: '🎉', t: 'No school!', d: 'MLK Jr. Holiday', x: 'Back to school Tue Jan 19' });
});

test('hidden foods never show on the widget', () => {
  const s = stateWith({ ratings: { 'chef salad': 'love' } });
  const day = Object.keys(menu.days).find((k) => k >= '2026-12-09' && menu.days[k].entrees.some((e) => e.key === 'chef salad'));
  const now = new Date(2026, 11, 9, 7, 0);
  assert.match(buildWidgetSnapshot(s, menu, now).days[day].d, /Chef Salad/i);
  s.settings.hiddenFoods = { 'chef salad': true };
  assert.doesNotMatch(buildWidgetSnapshot(s, menu, now).days[day].d, /Chef Salad/i);
});
