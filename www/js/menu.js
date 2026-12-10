// Fetching and normalizing menus from MealViewer's public JSON endpoint.
//
// Endpoint (unofficial but public, no auth, CORS-enabled):
//   https://api.mealviewer.com/api/v4/school/{SchoolId}/{MM-DD-YYYY}/{MM-DD-YYYY}/
// Shape we rely on:
//   menuSchedules[].dateInformation.dateFull
//   menuSchedules[].menuBlocks[].blockName ("Breakfast" | "Lunch")
//   menuSchedules[].menuBlocks[].cafeteriaLineList.data[].foodItemList.data[]
//     .item_Name, .item_Name_Line_2, .item_Type ("Entrée (Choose 1)", "Vegetables", ...),
//     .description, .imageFileName

import { addDays, toMealViewerDate, isWeekend, startOfWeek, toKey, DAY_MS } from './dates.js';

export const API_BASE = 'https://api.mealviewer.com/api/v4/school';
export const CDN_BASE = 'https://custcdn.mealviewer.com';

/** Normalize a food name into a stable key used for ratings. */
export function foodKey(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim();
}

/**
 * Accepts a MealViewer school URL or a bare ID and returns the ID.
 * e.g. "https://schools.mealviewer.com/school/MySchool" -> "MySchool"
 */
export function parseSchoolId(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  const m = s.match(/mealviewer\.com\/school\/([^/?#\s]+)/i);
  const id = m ? m[1] : s.replace(/^\/+|\/+$/g, '');
  try {
    return decodeURIComponent(id).replace(/[^A-Za-z0-9_-]/g, '');
  } catch {
    return id.replace(/[^A-Za-z0-9_-]/g, '');
  }
}

export function imageUrl(imageFileName, width = 229) {
  if (!imageFileName) return null;
  return `${CDN_BASE}/fooditemimages/${encodeURI(imageFileName)}?w=${width}&quality=75`;
}

export function logoUrl(schoolLogo) {
  if (!schoolLogo) return null;
  return `${CDN_BASE}/schoollogo/${encodeURI(schoolLogo)}?w=125&h=125`;
}

function isEntreeType(type) {
  return /entr/i.test(String(type || ''));
}

function itemsOfBlock(block) {
  const lines = block?.cafeteriaLineList?.data || [];
  const out = [];
  for (const line of lines) {
    for (const it of line?.foodItemList?.data || []) out.push(it);
  }
  return out;
}

function toFood(it) {
  const name = cleanName(it.item_Name);
  return {
    key: foodKey(name),
    name,
    line2: cleanName(it.item_Name_Line_2) || null,
    desc: cleanName(it.description) || null,
    type: cleanName(it.item_Type) || null,
    img: imageUrl(it.imageFileName),
  };
}

/**
 * Turn a raw MealViewer response into:
 * { schoolName, logo, days: { "YYYY-MM-DD": Day } }
 * Day = { date, noSchool, label, entrees: Food[], sides: Food[] }
 * Weekends with no menu are omitted. Days missing from the response are simply absent
 * (meaning "menu not published yet"), which is different from noSchool.
 */
export function normalizeMenu(raw) {
  const days = {};
  for (const sched of raw?.menuSchedules || []) {
    const date = String(sched?.dateInformation?.dateFull || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const lunch = (sched.menuBlocks || []).find((b) => /lunch/i.test(b?.blockName || ''));
    if (!lunch) continue; // weekends / no data

    if (lunch.blackedOut) {
      days[date] = { date, noSchool: true, label: cleanName(lunch.noScheduleText) || 'No school', entrees: [], sides: [] };
      continue;
    }

    const items = itemsOfBlock(lunch);
    const entrees = [];
    const sides = [];
    const seen = new Set();
    for (const it of items) {
      if (!it || !cleanName(it.item_Name)) continue;
      const food = toFood(it);
      if (isEntreeType(it.item_Type)) {
        if (seen.has(food.key)) continue;
        seen.add(food.key);
        entrees.push(food);
      } else if (it.item_Type && !/announcement/i.test(it.item_Type)) {
        sides.push(food);
      }
    }

    if (entrees.length === 0) {
      // "Winter Break: No School", "MLK Jr. Holiday: No School", announcements, etc.
      const label = items.map((it) => cleanName(it?.item_Name)).find(Boolean) || 'No school';
      if (items.length === 0 && isWeekend(date)) continue;
      days[date] = { date, noSchool: true, label, entrees: [], sides: [] };
      continue;
    }

    days[date] = { date, noSchool: false, label: null, entrees, sides };
  }

  const loc = raw?.physicalLocation || null;
  return {
    schoolName: loc?.name || null,
    logo: logoUrl(loc?.schoolSettings?.schoolLogo),
    days,
  };
}

/**
 * Which days to download: from last week's Monday (or the 1st of this month, if earlier) to the end of
 * the month after next. Last week keeps Monday's "how was it?" prompts working; three months feed the
 * calendar. About 160 KB compressed for three months.
 */
export function menuRange(now = new Date()) {
  const lastMonday = addDays(startOfWeek(now), -7);
  const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const start = firstOfMonth < lastMonday ? firstOfMonth : lastMonday;
  const end = new Date(now.getFullYear(), now.getMonth() + 3, 0);
  return { start, end, startKey: toKey(start), endKey: toKey(end), numDays: Math.round((end - start) / DAY_MS) + 1 };
}

export function menuUrl(schoolId, start, end) {
  return `${API_BASE}/${encodeURIComponent(schoolId)}/${toMealViewerDate(start)}/${toMealViewerDate(end)}/`;
}

export class SchoolNotFoundError extends Error {
  constructor(id) {
    super(`No MealViewer school called "${id}"`);
    this.name = 'SchoolNotFoundError';
  }
}

/**
 * Fetch `numDays` of menus starting at `start` (a Date).
 * Throws SchoolNotFoundError if MealViewer doesn't know the school.
 */
export async function fetchMenu(schoolId, start, numDays = 35, fetchImpl = globalThis.fetch) {
  const end = addDays(start, numDays - 1);
  const res = await fetchImpl(menuUrl(schoolId, start, end), { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`MealViewer answered ${res.status}`);
  const raw = await res.json();
  if (!raw || !raw.physicalLocation) throw new SchoolNotFoundError(schoolId);
  return normalizeMenu(raw);
}
