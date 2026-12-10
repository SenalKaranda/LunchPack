import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeMenu } from '../www/js/menu.js';
import { breakName, findBreaks, breakOn, upcomingBreak, backFrom, backText, breakSpan } from '../www/js/breaks.js';

const menu = normalizeMenu(JSON.parse(readFileSync(new URL('./fixtures/menu-dec-jan.json', import.meta.url))));

test('break names drop the "No School" boilerplate', () => {
  assert.equal(breakName('Winter Break: No School'), 'Winter Break');
  assert.equal(breakName('Winter Break!'), 'Winter Break');
  assert.equal(breakName('Staff Work Day - No School'), 'Staff Work Day');
  assert.equal(breakName('MLK Jr. Holiday: No School'), 'MLK Jr. Holiday');
  assert.equal(breakName("President's Day Holiday: No School"), "President's Day Holiday");
  assert.equal(breakName('No School - Teacher Workday'), 'Teacher Workday');
  assert.equal(breakName('Summer Break'), 'Summer Break');
  assert.equal(breakName('No school'), 'Day off');
  assert.equal(breakName(''), 'Day off');
});

test('winter break runs over weekends and into the staff day; school is back Tue Jan 5', () => {
  const breaks = findBreaks(menu);
  const winter = breaks[0];
  assert.deepEqual(
    { start: winter.start, end: winter.end, days: winter.days, name: winter.name, emoji: winter.emoji, back: winter.back },
    { start: '2026-12-18', end: '2027-01-04', days: 12, name: 'Winter Break', emoji: '❄️', back: '2027-01-05' },
  );
  assert.equal(backText(winter), 'Back to school Tue Jan 5');
  assert.equal(breakSpan(winter), 'Fri Dec 18 – Mon Jan 4');
  const mlk = breaks[1];
  assert.deepEqual([mlk.start, mlk.end, mlk.days, mlk.name, mlk.back], ['2027-01-18', '2027-01-18', 1, 'MLK Jr. Holiday', '2027-01-19']);
  assert.equal(breakSpan(mlk), 'Mon Jan 18');
  assert.equal(breaks.length, 2);
});

test('looking up breaks by date', () => {
  const breaks = findBreaks(menu);
  assert.equal(breakOn(breaks, '2026-12-26').name, 'Winter Break'); // a Saturday inside the break
  assert.equal(breakOn(breaks, '2026-12-17'), null);
  assert.equal(upcomingBreak(breaks, '2026-12-09').name, 'Winter Break'); // 9 days away
  assert.equal(upcomingBreak(breaks, '2026-12-01', 7), null); // 17 days away
  assert.equal(backFrom(breaks, '2027-01-05').name, 'Winter Break');
  assert.equal(backFrom(breaks, '2027-01-19'), null); // one day off isn't a "break"
});

test('return date is unknown when the menu after a break is not out yet', () => {
  const days = {
    '2027-06-03': { date: '2027-06-03', noSchool: false, entrees: [{ key: 'x', name: 'X' }] },
    '2027-06-04': { date: '2027-06-04', noSchool: true, label: 'Summer Break', entrees: [] },
  };
  const [summer] = findBreaks({ days });
  assert.equal(summer.back, null);
  assert.equal(summer.emoji, '☀️');
  assert.equal(backText(summer), '');
});
