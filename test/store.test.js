import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, loadState, importState, exportState } from '../www/js/store.js';

const memory = (obj) => ({ getItem: () => (obj ? JSON.stringify(obj) : null) });

test('a fresh install starts in setup', () => {
  assert.equal(defaultState().settings.setupDone, false);
  assert.equal(loadState(memory(null)).settings.setupDone, false);
});

test('data saved before setupDone existed: connected school means setup was finished', () => {
  const old = { settings: { schoolId: 'SampleSchool', kidName: 'Sam' }, ratings: {} };
  assert.equal(loadState(memory(old)).settings.setupDone, true);
  const noSchool = { settings: { kidName: 'Sam' }, ratings: {} };
  assert.equal(loadState(memory(noSchool)).settings.setupDone, false);
});

test('setup still in progress stays in progress', () => {
  const mid = { settings: { schoolId: 'SampleSchool', setupDone: false }, ratings: {} };
  assert.equal(loadState(memory(mid)).settings.setupDone, false);
});

test('restoring an old backup skips setup; a new backup keeps its flag', () => {
  const oldBackup = JSON.stringify({ app: 'LunchPack', state: { settings: { schoolId: 'SampleSchool' }, ratings: { pizza: 'love' } } });
  assert.equal(importState(oldBackup).settings.setupDone, true);
  const s = defaultState();
  s.settings.schoolId = 'SampleSchool';
  s.settings.setupDone = true;
  assert.equal(importState(exportState(s)).settings.setupDone, true);
});

test('older data: day-off reminders follow the other reminders', () => {
  const on = { settings: { schoolId: 'S', reminders: { packEvening: true, weeklyNudge: false } }, ratings: {} };
  assert.equal(loadState(memory(on)).settings.reminders.daysOff, true);
  const off = { settings: { schoolId: 'S', reminders: { packEvening: false, weeklyNudge: false } }, ratings: {} };
  assert.equal(loadState(memory(off)).settings.reminders.daysOff, false);
});

test('stars & rewards start off, for new and older data alike', () => {
  assert.equal(defaultState().settings.starsOn, false);
  const tried = { settings: { schoolId: 'S' }, ratings: {}, tasted: [{ key: 'tacos', date: '2026-12-01', rating: 'love' }] };
  const st = loadState(memory(tried));
  assert.equal(st.settings.starsOn, false);
  assert.deepEqual(st.stars, []); // nothing earned while off; turning on credits past tries
  assert.equal(st.rewards.length, 4);
  assert.deepEqual(st.settings.hiddenFoods, {});
  const turnedOn = { settings: { schoolId: 'S', starsOn: true }, ratings: {}, stars: [{ id: 'g', kind: 'gift', n: 2, date: 'd' }] };
  assert.equal(loadState(memory(turnedOn)).settings.starsOn, true);
  assert.equal(loadState(memory(turnedOn)).stars.length, 1);
});
