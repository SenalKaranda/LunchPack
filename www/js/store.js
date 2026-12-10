// App state, persisted in this device's storage. Nothing leaves the device except
// menu requests to MealViewer.

import { DEFAULT_REWARDS, ledgerFromTasted } from './stars.js';

const STORAGE_KEY = 'lunchpack:v1';

export const DEFAULT_PACK_ITEMS = [
  { id: 'sandwich', emoji: '🥪', name: 'Sandwich', cat: 'main' },
  { id: 'wrap', emoji: '🌯', name: 'Wrap', cat: 'main' },
  { id: 'pasta', emoji: '🍝', name: 'Pasta (thermos)', cat: 'main' },
  { id: 'leftovers', emoji: '🥡', name: 'Leftovers', cat: 'main' },
  { id: 'snackplate', emoji: '🧀', name: 'Cheese & crackers', cat: 'main' },
  { id: 'apple', emoji: '🍎', name: 'Apple', cat: 'fruit' },
  { id: 'grapes', emoji: '🍇', name: 'Grapes', cat: 'fruit' },
  { id: 'banana', emoji: '🍌', name: 'Banana', cat: 'fruit' },
  { id: 'carrots', emoji: '🥕', name: 'Carrot sticks', cat: 'fruit' },
  { id: 'cucumber', emoji: '🥒', name: 'Cucumber', cat: 'fruit' },
  { id: 'yogurt', emoji: '🥣', name: 'Yogurt', cat: 'snack' },
  { id: 'pretzels', emoji: '🥨', name: 'Pretzels', cat: 'snack' },
  { id: 'cheesestick', emoji: '🧀', name: 'Cheese stick', cat: 'snack' },
  { id: 'cookie', emoji: '🍪', name: 'Cookie', cat: 'snack' },
  { id: 'juice', emoji: '🧃', name: 'Juice box', cat: 'drink' },
  { id: 'water', emoji: '💧', name: 'Water bottle', cat: 'drink' },
  { id: 'milk', emoji: '🥛', name: 'Milk', cat: 'drink' },
];

export const PACK_CATEGORIES = [
  { id: 'main', label: 'Main', emoji: '🥪' },
  { id: 'fruit', label: 'Fruit & veggies', emoji: '🍎' },
  { id: 'snack', label: 'Snacks', emoji: '🥨' },
  { id: 'drink', label: 'Drinks', emoji: '🧃' },
];

export function defaultState() {
  return {
    version: 1,
    settings: {
      schoolId: '',
      schoolName: '',
      setupDone: false, // grown-up setup + kid's name finished
      kidName: '',
      avatar: '🦖',
      passLimit: 2,
      backupOverrides: {},
      hiddenFoods: {}, // foodKey -> true: grown-up-only entrées LunchPack ignores
      starsPerTry: 3, // brave-taster challenge
      starsPerWeek: 1, // every day of a week planned (paid at the week reveal)
      sounds: true,
      reminders: {
        packEvening: true,
        packTime: '19:00',
        weeklyNudge: true,
        nudgeDay: 0, // Sunday
        nudgeTime: '17:00',
        daysOff: true, // "no school tomorrow" / "back to school tomorrow", at packTime
      },
    },
    ratings: {}, // foodKey -> 'love' | 'okay' | 'nope'
    foodInfo: {}, // foodKey -> { name, img } (remember foods after they leave the menu)
    plan: {}, // 'YYYY-MM-DD' -> { choice, viaPass, tryNew: [], pack: [] }
    packItems: DEFAULT_PACK_ITEMS.map((p) => ({ ...p })),
    tasted: [], // [{ key, date, rating }] new foods tried at school
    stars: [], // star ledger, see stars.js
    rewards: DEFAULT_REWARDS.map((r) => ({ ...r })), // [{ id, emoji, name, cost }] set by grown-ups
    dismissedPrompts: {}, // 'date|key' -> true
    revealed: {}, // mondayKey -> true
    shoppingChecked: {}, // mondayKey -> { itemId: true }
    menuCache: null, // { schoolId, fetchedAt, start, schoolName, logo, days }
  };
}

function merge(base, saved) {
  if (!saved || typeof saved !== 'object') return base;
  const out = { ...base, ...saved };
  out.settings = { ...base.settings, ...(saved.settings || {}) };
  out.settings.reminders = { ...base.settings.reminders, ...(saved.settings?.reminders || {}) };
  // Saved before setupDone existed: a connected school means setup was finished.
  if (saved.settings?.setupDone === undefined) out.settings.setupDone = !!out.settings.schoolId;
  // Saved before day-off reminders existed: follow the other reminders (all off stays all off).
  if (saved.settings?.reminders && saved.settings.reminders.daysOff === undefined) {
    out.settings.reminders.daysOff = !!(out.settings.reminders.packEvening || out.settings.reminders.weeklyNudge);
  }
  // Saved before stars existed: foods already tried still count.
  if (!Array.isArray(saved.stars)) {
    out.stars = ledgerFromTasted(out.tasted || [], out.settings.starsPerTry, out.foodInfo || {});
  }
  return out;
}

export function loadState(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return merge(defaultState(), raw ? JSON.parse(raw) : null);
  } catch {
    return defaultState();
  }
}

export function saveState(state, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** Backup text the parent can copy somewhere safe (no menu cache, it's re-downloadable). */
export function exportState(state) {
  const { menuCache, ...rest } = state;
  return JSON.stringify({ app: 'LunchPack', exportedAt: new Date().toISOString(), state: rest });
}

export function importState(text) {
  const parsed = JSON.parse(text);
  const st = parsed?.app === 'LunchPack' ? parsed.state : parsed;
  if (!st || typeof st !== 'object' || !st.settings || !st.ratings) {
    throw new Error('That doesn’t look like a LunchPack backup.');
  }
  return merge(defaultState(), st);
}
