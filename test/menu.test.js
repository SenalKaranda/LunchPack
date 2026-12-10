import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeMenu, parseSchoolId, foodKey, fetchMenu, SchoolNotFoundError, menuUrl, menuRange } from '../www/js/menu.js';
import { monthWeeks, addMonths, monthLabel, nextWeekdayKey, prevWeekdayKey } from '../www/js/dates.js';

const raw = JSON.parse(readFileSync(new URL('./fixtures/menu-dec-jan.json', import.meta.url)));
const menu = normalizeMenu(raw);

test('parseSchoolId accepts URLs and bare IDs', () => {
  assert.equal(parseSchoolId('https://schools.mealviewer.com/school/MySchoolElementary'), 'MySchoolElementary');
  assert.equal(parseSchoolId('schools.mealviewer.com/school/MySchool?x=1'), 'MySchool');
  assert.equal(parseSchoolId('  MySchool  '), 'MySchool');
  assert.equal(parseSchoolId('/MySchool/'), 'MySchool');
  assert.equal(parseSchoolId(''), '');
});

test('foodKey normalizes case and whitespace', () => {
  assert.equal(foodKey('Sweet Potato  Cinnamon Roll '), 'sweet potato cinnamon roll');
});

test('normal school day has entrees and sides, lunch only', () => {
  const d = menu.days['2026-12-07'];
  assert.equal(d.noSchool, false);
  assert.deepEqual(d.entrees.map((e) => e.name), ['Popcorn Chicken Smackers', 'Cheese Pizza']);
  assert.equal(d.entrees[0].line2, 'w/ Dinner Roll');
  assert.match(d.entrees[0].img, /^https:\/\/custcdn\.mealviewer\.com\/fooditemimages\//);
  assert.ok(d.sides.some((s) => s.name === 'Green Beans'));
  assert.ok(!d.entrees.some((e) => /cereal/i.test(e.name)), 'breakfast items must not leak in');
});

test('holidays become noSchool days with a label', () => {
  assert.deepEqual(
    { noSchool: menu.days['2026-12-21'].noSchool, label: menu.days['2026-12-21'].label },
    { noSchool: true, label: 'Winter Break: No School' },
  );
  assert.equal(menu.days['2027-01-18'].label, 'MLK Jr. Holiday: No School');
  assert.equal(menu.days['2027-01-01'].noSchool, true); // ANNOUNCEMENT-only day
});

test('weekends are omitted', () => {
  assert.equal(menu.days['2026-12-05'], undefined);
  assert.equal(menu.days['2026-12-06'], undefined);
});

test('blacked-out blocks are no-school days', () => {
  const m = normalizeMenu({
    menuSchedules: [{ dateInformation: { dateFull: '2026-12-08T00:00:00' },
      menuBlocks: [{ blockName: 'Lunch', blackedOut: true, noScheduleText: 'Snow Day', cafeteriaLineList: { data: [] } }] }],
  });
  assert.deepEqual(m.days['2026-12-08'].noSchool, true);
  assert.equal(m.days['2026-12-08'].label, 'Snow Day');
});

test('menuUrl uses MM-DD-YYYY', () => {
  assert.equal(
    menuUrl('X', new Date(2026, 11, 7), new Date(2027, 0, 10)),
    'https://api.mealviewer.com/api/v4/school/X/12-07-2026/01-10-2027/',
  );
});

test('fetchMenu throws SchoolNotFoundError for unknown school', async () => {
  const fakeFetch = async () => ({ ok: true, json: async () => ({ physicalLocation: null, menuSchedules: [] }) });
  await assert.rejects(fetchMenu('Nope', new Date(2026, 11, 7), 5, fakeFetch), SchoolNotFoundError);
});

test('fetchMenu normalizes a good response', async () => {
  const fakeFetch = async (url) => {
    assert.match(url, /\/school\/Sample\/12-07-2026\/12-11-2026\/$/);
    return { ok: true, json: async () => raw };
  };
  const m = await fetchMenu('Sample', new Date(2026, 11, 7), 5, fakeFetch);
  assert.equal(m.schoolName, 'Sample Elementary School');
  assert.ok(m.days['2026-12-09']);
});

test('menu range: last week through the end of the month after next', () => {
  const r = menuRange(new Date(2026, 11, 9, 10)); // Wed Dec 9
  assert.equal(r.startKey, '2026-11-30'); // last week's Monday (before Dec 1)
  assert.equal(r.endKey, '2027-02-28');
  assert.equal(r.numDays, 91);
  const late = menuRange(new Date(2026, 11, 28, 10)); // Mon Dec 28: Dec 1 is earlier than last Monday
  assert.equal(late.startKey, '2026-12-01');
  assert.equal(late.endKey, '2027-02-28');
});

test('month calendar rows are Mon-Fri with blanks outside the month', () => {
  const dec = monthWeeks('2026-12');
  assert.deepEqual(dec[0], [null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']); // Dec 1 is a Tuesday
  assert.deepEqual(dec[dec.length - 1], ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null]);
  assert.equal(dec.length, 5);
  // A month starting on a Saturday doesn't get an empty first row.
  assert.equal(monthWeeks('2026-08')[0][0], '2026-08-03');
  assert.equal(addMonths('2026-12', 1), '2027-01');
  assert.equal(addMonths('2027-01', -1), '2026-12');
  assert.equal(monthLabel('2027-02'), 'February 2027');
  assert.equal(nextWeekdayKey('2026-12-18'), '2026-12-21');
  assert.equal(prevWeekdayKey('2026-12-21'), '2026-12-18');
});
