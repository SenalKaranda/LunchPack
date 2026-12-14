import { toKey, fromKey, addDaysKey, weekKeyOf, weekdaysOf, isWeekend, shortDayName, dayName,
  prettyDate, relativeDayName, weekLabel, daysBetween, monthKeyOf, addMonths, monthLabel, monthWeeks } from './dates.js';
import { fetchMenu, parseSchoolId, SchoolNotFoundError, menuRange } from './menu.js';
import { LOVE, OKAY, NOPE, backupSet, detectEverydayItems, suggestDay, resolveDay, makeChoice, needsPass,
  passesLeft, weekSummary, shoppingList, pendingTastePrompts, foodCatalog, withoutHidden } from './engine.js';
import { loadState, saveState, defaultState, exportState, importState, PACK_CATEGORIES } from './store.js';
import { findBreaks, breakOn, upcomingBreak, backText, breakSpan } from './breaks.js';
import { starBalance, earnTry, earnWeek, giftStars, spendStars, owedRewards, markGiven, refund, creditTriedFoods } from './stars.js';
import { buildReminders } from './reminders.js';
import { remindersSupported, syncReminders, testNotification, ensurePermission } from './notify.js';
import { buildWidgetSnapshot, syncWidget, widgetSupported, describeDay } from './widget.js';
import { foodEmoji, passInfo as passInfoFor, lunchboxItems, schoolMeal } from './labels.js';
import { sfx, confetti, setSoundEnabled } from './fx.js';

/* ============================================================
 * Tiny DOM helper
 * ============================================================ */
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const keep = (kids) => kids.flat(Infinity).filter((k) => k != null && k !== false);
/** Null-safe append / replaceChildren (the DOM versions turn null into the text "null"). */
function add(el, ...kids) {
  el.append(...keep(kids));
}
function fill(el, ...kids) {
  el.replaceChildren(...keep(kids));
}

/* ============================================================
 * State
 * ============================================================ */
const params = new URLSearchParams(location.search);
const DEBUG_TODAY = params.get('today'); // for testing: ?today=2026-12-09
function now() {
  if (DEBUG_TODAY) {
    const d = fromKey(DEBUG_TODAY);
    const t = new Date();
    d.setHours(t.getHours(), t.getMinutes(), t.getSeconds());
    return d;
  }
  return new Date();
}
const todayKey = () => toKey(now());
const SCHOOL_OVER_HOUR = 15; // after 3pm, today's lunch has happened

let state = loadState();
setSoundEnabled(state.settings.sounds);

const ui = {
  tab: 'today',
  weekOffset: null, // weeks from this week; null = auto
  planView: 'week', // week | month | 3mo
  calMonth: 0, // month view: months from this month (0-2)
  rateFilter: 'new',
  modal: null,
  loading: false,
  offline: false,
  menuError: null,
  onboardStep: state.settings.schoolId ? 1 : 0, // resume after the school step if the app was closed mid-setup
  onboardSchool: null,
  onboardError: null,
  settingsMsg: {},
};

/** The saved menu with grown-up-only foods taken out: what every screen works from. */
let menuMemo = { src: undefined, hidden: undefined, out: null, breaks: [] };
function menu() {
  const src = state.menuCache;
  const hidden = state.settings.hiddenFoods;
  if (menuMemo.src !== src || menuMemo.hidden !== hidden) {
    const out = withoutHidden(src, hidden);
    menuMemo = { src, hidden, out, breaks: findBreaks(out) };
  }
  return menuMemo.out;
}
/** Breaks and holidays in the saved menu (breaks.js). */
function breaks() {
  menu();
  return menuMemo.breaks;
}
function backups() {
  return backupSet(menu(), state.settings.backupOverrides);
}
/** Stars & rewards are optional; off until a grown-up turns them on. */
function starsOn() {
  return !!state.settings.starsOn;
}
/** First-run setup still going (grown-up steps, then the kid's name). */
function inSetup() {
  return !state.settings.schoolId || !state.settings.setupDone;
}

function commit(mutate, { reschedule = true, rerender = true } = {}) {
  mutate(state);
  saveState(state);
  if (reschedule) scheduleNativeSync();
  if (rerender) render();
}

/* ============================================================
 * Menu loading
 * ============================================================ */
const MENU_MAX_AGE_MS = 6 * 60 * 60 * 1000;

async function refreshMenu({ force = false } = {}) {
  const id = state.settings.schoolId;
  if (!id) return;
  const cache = state.menuCache;
  const range = menuRange(now());
  const fresh = cache && cache.schoolId === id && cache.start === range.startKey && cache.end === range.endKey
    && Date.now() - cache.fetchedAt < MENU_MAX_AGE_MS;
  if (fresh && !force) return;
  ui.loading = true;
  render();
  try {
    const m = await fetchMenu(id, range.start, range.numDays);
    commit((s) => {
      s.menuCache = { ...m, schoolId: id, start: range.startKey, end: range.endKey, fetchedAt: Date.now() };
      if (m.schoolName) s.settings.schoolName = m.schoolName;
      for (const day of Object.values(m.days)) {
        for (const f of day.entrees) s.foodInfo[f.key] = { name: f.name, img: f.img || s.foodInfo[f.key]?.img || null };
      }
    }, { rerender: false });
    ui.offline = false;
    ui.menuError = null;
  } catch (err) {
    ui.offline = !!state.menuCache;
    ui.menuError = err instanceof SchoolNotFoundError ? 'notfound' : 'network';
  } finally {
    ui.loading = false;
    render();
  }
}

/* ============================================================
 * Native sync: reminders + home-screen widget (Android app only)
 * ============================================================ */
let syncTimer = null;
function scheduleNativeSync() {
  if (!remindersSupported() && !widgetSupported()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    ui.widgetStatus = await syncWidget(buildWidgetSnapshot(state, menu(), now()));
    // During setup the grown-up's reminder step asks for notification permission itself.
    if (!menu() || !state.settings.setupDone) return;
    const list = buildReminders(state, menu(), now());
    const res = await syncReminders(list);
    ui.reminderStatus = res;
  }, 600);
}

/* ============================================================
 * Food visuals
 * ============================================================ */
function foodPic(food, cls = 'food-img') {
  const emojiCls = cls === 'food-thumb' ? 'food-thumb food-emoji' : 'food-emoji';
  const fallback = () => h('div', { class: emojiCls, 'aria-hidden': 'true' }, foodEmoji(food.name));
  if (!food.img) return fallback();
  const img = h('img', { class: cls, src: food.img, alt: '', loading: 'lazy', decoding: 'async' });
  img.addEventListener('error', () => img.replaceWith(fallback()));
  return img;
}
const FACE = { [LOVE]: '😍', [OKAY]: '🙂', [NOPE]: '🤢' };
const FACE_LABEL = { [LOVE]: 'Love it', [OKAY]: 'It’s OK', [NOPE]: 'No thanks' };

function passInfo(bk = backups()) {
  return passInfoFor(bk);
}

/* ============================================================
 * Toast
 * ============================================================ */
let toastTimer = null;
function toast(msg) {
  const root = document.getElementById('toast-root');
  fill(root, h('div', { class: 'toast' }, msg));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => fill(root), 2600);
}

/* ============================================================
 * Navigation (hash routes; Android back button works through history)
 * ============================================================ */
const TABS = [
  { id: 'today', ico: '🏠', label: 'Today' },
  { id: 'plan', ico: '📅', label: 'Plan' },
  { id: 'rate', ico: '⭐', label: 'Rate' },
  { id: 'box', ico: '🛒', label: 'Lunchbox' },
  { id: 'grownups', ico: '⚙️', label: 'Grown-ups' },
];
/** Screens reached from buttons rather than the tab bar. */
const ROUTES = [...TABS.map((t) => t.id), 'rewards'];
const isRoute = (id) => ROUTES.includes(id);

function go(tab) {
  if (tab === ui.tab) return;
  const url = `#${tab}`;
  if (ui.tab === 'today') history.pushState({ lp: 'tab' }, '', url);
  else history.replaceState({ lp: 'tab' }, '', url);
  ui.tab = tab;
  render();
  document.getElementById('main').scrollTo?.(0, 0);
  window.scrollTo(0, 0);
}

function openModal(modal) {
  ui.modal = modal;
  history.pushState({ lp: 'modal' }, '');
  renderModal();
}
function closeModal() {
  if (!ui.modal) return;
  if (history.state?.lp === 'modal') history.back();
  else {
    ui.modal = null;
    renderModal();
  }
}
window.addEventListener('popstate', () => {
  if (ui.modal) {
    const wasReveal = ui.modal.type === 'reveal';
    ui.modal = null;
    renderModal();
    if (wasReveal) render();
    return;
  }
  const tab = (location.hash || '#today').slice(1);
  ui.tab = isRoute(tab) ? tab : 'today';
  render();
});

// MainActivity calls this when the home-screen widget is tapped while the app is already open.
// Leave an open pop-up alone (the kid was in the middle of something).
window.lunchpackOpenTab = (tab) => {
  if (ui.modal || !TABS.some((t) => t.id === tab)) return;
  go(tab);
};

/* ============================================================
 * Actions
 * ============================================================ */
function rate(key, rating, info) {
  const before = state.ratings[key];
  commit((s) => {
    s.ratings[key] = rating;
    if (info) s.foodInfo[key] = { name: info.name, img: info.img || null };
  });
  ({ love: sfx.love, okay: sfx.okay, nope: sfx.nope })[rating]?.();
  if (!before) {
    const unrated = foodCatalog(menu(), backups(), todayKey()).filter((f) => !state.ratings[f.key]).length;
    if (unrated === 0) {
      setTimeout(() => {
        confetti();
        sfx.fanfare();
        toast('You rated every food! 🏆');
      }, 250);
    }
  }
}

function weekOf(date) {
  return weekSummary({ mondayKey: weekKeyOf(date), menu: menu(), ratings: state.ratings, backups: backups(), plan: state.plan });
}

function choose(date, choice) {
  const summary = weekOf(date);
  const day = summary.days.find((d) => d.date === date);
  const left = passesLeft(summary, state.settings.passLimit, date);
  const res = makeChoice({ choice, suggestion: day.suggestion, left, previous: state.plan[date] });
  if (!res.ok) {
    sfx.oops();
    const p = passInfo();
    if (res.why === 'no-food') toast('There’s no kids’ lunch on the menu that day.');
    else toast(state.settings.passLimit === 0 ? `${p.Name}es are turned off.` : `No ${p.name}es left this week! ${p.emoji}`);
    return;
  }
  commit((s) => {
    s.plan[date] = res.entry;
  });
  if (choice === 'school') sfx.school();
  else sfx.pack();
  const opensPicker = choice === 'pack' && !(res.entry.pack || []).length;
  if (opensPicker) setTimeout(() => openModal({ type: 'pack', date }), 250);
  else maybeCelebrateComplete(date, summary.complete);
}

/** Toast once when the last open day of a week gets decided. */
function maybeCelebrateComplete(date, wasComplete) {
  const after = weekOf(date);
  if (after.complete && !wasComplete && !state.revealed[weekKeyOf(date)]) {
    setTimeout(() => toast('Every day is picked! Time for the big reveal 🎉'), 300);
  }
}

/* ============================================================
 * Shared bits
 * ============================================================ */
function faceButtons(food, current, { onRate, size } = {}) {
  return h('div', { class: 'faces', role: 'group', 'aria-label': `Rate ${food.name}` },
    [LOVE, OKAY, NOPE].map((r) => h('button', {
      class: `face ${r} ${current === r ? 'on' : ''}`,
      'aria-pressed': String(current === r),
      'aria-label': `${FACE_LABEL[r]}: ${food.name}`,
      style: size ? { minHeight: `${size}px`, fontSize: `${size * 0.5}px` } : null,
      onClick: (e) => {
        e.currentTarget.classList.add('pop');
        (onRate || ((rt) => rate(food.key, rt, food)))(r);
      },
    }, FACE[r], h('span', {}, FACE_LABEL[r]))));
}

function sayFor(day) {
  const s = day.suggestion;
  const star = s.star?.name;
  const p = passInfo();
  if (s.reason === 'love') return { cls: 'school', text: `😍 You love ${star}!` };
  if (s.reason === 'new') return { cls: 'decide', text: `🆕 New food: ${star}! Try it, or pack?` };
  if (s.reason === 'okay') return { cls: 'decide', text: `🙂 ${star} is OK. You choose!` };
  if (s.reason === 'none') return { cls: 'pack', text: '🍽️ No kids’ lunch on the menu. Pack day!' };
  const not = star ? `🤢 Not a fan of ${star}.` : '🤢 Nothing yummy today.';
  if (s.backupOption && state.settings.passLimit > 0) {
    return { cls: 'pack', text: `${not} Pack, or use a ${p.name} for ${s.backupOption.name}?` };
  }
  return { cls: 'pack', text: `${not} Pack day!` };
}

function lunchboxSummary(entry) {
  return lunchboxItems(entry, state.packItems);
}

/* ============================================================
 * Views: Top bar + tabs
 * ============================================================ */
function renderTopbar() {
  const bar = document.getElementById('topbar');
  const s = state.settings;
  if (inSetup()) {
    fill(bar, h('div', { class: 'hello' }, '🎒 LunchPack'));
    return;
  }
  fill(bar, 
    h('div', { class: 'avatar', 'aria-hidden': 'true' }, s.avatar || '🙂'),
    h('div', {},
      h('div', { class: 'hello' }, s.kidName ? `Hi ${s.kidName}!` : 'Hi there!'),
      h('div', { class: 'school' }, s.schoolName || s.schoolId)),
    h('div', { class: 'spacer' }),
    starsOn() ? h('button', { class: 'star-pill', 'aria-label': `${starBalance(state.stars)} stars. Open rewards.`, onClick: () => { sfx.tap(); go('rewards'); } },
      '⭐ ', String(starBalance(state.stars))) : null,
    ui.loading ? h('span', { class: 'offline-pill' }, '⏳ Updating menu…') : null,
    !ui.loading && ui.offline ? h('span', { class: 'offline-pill', title: 'Couldn’t reach MealViewer' }, '📴 Saved menu') : null,
    menu()?.logo ? h('img', { class: 'logo', src: menu().logo, alt: '', onError: (e) => e.target.remove() }) : null,
  );
}

function renderTabs() {
  const nav = document.getElementById('tabs');
  if (inSetup()) {
    nav.style.display = 'none';
    return;
  }
  nav.style.display = '';
  const thisWeek = weekKeyOf(todayKey());
  const undecided = [0, 7].reduce((n, off) => {
    const w = weekSummary({ mondayKey: addDaysKey(thisWeek, off), menu: menu(), ratings: state.ratings, backups: backups(), plan: state.plan });
    return n + w.undecided.filter((d) => d.date >= todayKey()).length;
  }, 0);
  const unrated = foodCatalog(menu(), backups(), todayKey()).filter((f) => !state.ratings[f.key]).length;
  const dots = { plan: undecided, rate: unrated };
  fill(nav, ...TABS.map((t) => h('button', {
    class: 'tab',
    'aria-current': ui.tab === t.id ? 'page' : null,
    onClick: () => {
      sfx.tap();
      go(t.id);
    },
  }, h('span', { class: 'ico', 'aria-hidden': 'true' }, t.ico), t.label,
  dots[t.id] ? h('span', { class: 'dot', 'aria-label': `${dots[t.id]} to do` }, dots[t.id]) : null)));
}

/* ============================================================
 * View: Onboarding
 * ============================================================ */
const AVATARS = ['🦖', '🦄', '🐱', '🐶', '🐼', '🦊', '🐸', '🐵', '🐙', '🦁', '🐧', '🐰', '🚀', '⚽', '🌈', '🤖'];

/**
 * First-run setup. Grown-up steps first (school, lunch rules, reminders), then ONE hand-over to the kid
 * (hello, name + buddy, then straight into rating foods).
 */
function onboardSteps() {
  // Reminders only exist in the Android app.
  return remindersSupported() ? ['school', 'foods', 'rules', 'reminders', 'hello', 'name'] : ['school', 'foods', 'rules', 'hello', 'name'];
}

function viewOnboarding() {
  const steps = onboardSteps();
  const step = Math.min(ui.onboardStep, steps.length - 1);
  const id = steps[step];
  const s = state.settings;
  const grownUpSteps = steps.indexOf('hello');
  const goStep = (i) => { sfx.tap(); ui.onboardStep = i; render(); window.scrollTo(0, 0); };
  const next = () => goStep(step + 1);
  const back = () => h('button', { class: 'linkbtn', onClick: () => { ui.onboardSchool = null; goStep(step - 1); } }, '← Back');
  const dots = h('div', { class: 'steps', 'aria-hidden': 'true' }, steps.map((_, i) => h('span', { class: i === step ? 'on' : '' })));
  const grownUpLabel = h('p', { class: 'center muted small grownup-step' }, `👋 Grown-up setup · step ${step + 1} of ${grownUpSteps}`);

  if (id === 'school') {
    const area = h('textarea', { class: 'input', 'aria-label': 'Backup text', placeholder: 'Paste a LunchPack backup here' });
    return h('div', { class: 'onboard card stack-lg' },
      grownUpLabel,
      h('h1', { class: 'center' }, 'Grown-ups first'),
      h('p', {}, `A quick setup for you: connect the school’s lunch menu, hide any grown-up-only foods, check the lunch rules${remindersSupported() ? ' and reminders' : ''}. Then hand the tablet to your kid.`),
      schoolFinder({ onConnected: () => { ui.onboardStep = step + 1; } }),
      h('details', { class: 'restore' },
        h('summary', {}, 'Reinstalling? Restore a backup instead'),
        h('div', { class: 'stack' }, area, h('button', { class: 'btn small ghost', onClick: () => restoreBackup(area.value) }, '♻️ Restore'))),
      dots);
  }

  if (id === 'foods') {
    return h('div', { class: 'onboard card stack-lg' },
      grownUpLabel,
      h('h1', { class: 'center' }, '🙈 Any grown-up-only foods?'),
      hiddenFoodsSettings({ heading: false }),
      h('p', { class: 'muted small' }, 'Not sure? Skip this. You can hide foods any time in ⚙️ Grown-ups.'),
      dots,
      h('button', { class: 'btn big block', onClick: next }, 'Next →'),
      back());
  }

  if (id === 'rules') {
    return h('div', { class: 'onboard card stack-lg' },
      grownUpLabel,
      h('h1', { class: 'center' }, '🧠 How LunchPack decides'),
      h('ul', { class: 'rules' },
        h('li', {}, '😍 Your kid loves the day’s special → ', h('strong', {}, 'school lunch')),
        h('li', {}, '🤢 They don’t like it → ', h('strong', {}, 'pack a lunchbox')),
        h('li', {}, '🆕 New, or just OK → ', h('strong', {}, 'your kid decides'), ' (new foods come with a 🌟 try-it challenge)'),
        starsOn() ? h('li', {}, '⭐ Trying a new food earns stars to spend on rewards ', h('strong', {}, 'you'), ' pick (not food treats)') : null),
      passesSettings(),
      h('p', { class: 'muted small' }, 'You can change all of this later in ⚙️ Grown-ups, along with the lunchbox foods you keep at home. Optional stars & rewards are there too (off to start).'),
      dots,
      h('button', { class: 'btn big block', onClick: next }, 'Next →'),
      back());
  }

  if (id === 'reminders') {
    const finish = async (want) => {
      let allowed = false;
      if (want) allowed = await ensurePermission();
      if (!allowed) {
        // No permission (or no reminders wanted): switch them off so the kid is never asked later.
        commit((st) => { st.settings.reminders = { ...st.settings.reminders, packEvening: false, weeklyNudge: false, daysOff: false }; }, { rerender: false });
        if (want) toast('Notifications are blocked. You can turn reminders on later in Grown-ups.');
      }
      next();
    };
    return h('div', { class: 'onboard card stack-lg' },
      grownUpLabel,
      h('h1', { class: 'center' }, '🔔 Reminders'),
      h('p', {}, 'LunchPack can remind your kid the evening before a pack-lunch day or a day off, and once a week to plan (not during breaks). Android will ask you to allow notifications.'),
      reminderSettings(),
      dots,
      h('button', { class: 'btn big block', onClick: () => finish(true) }, '🔔 Turn on reminders'),
      h('div', { class: 'row wrap', style: { justifyContent: 'space-between' } },
        back(),
        h('button', { class: 'linkbtn', onClick: () => finish(false) }, 'No reminders for now')));
  }

  if (id === 'hello') {
    return h('div', { class: 'onboard card stack-lg center' },
      h('div', { class: 'handoff' },
        h('strong', {}, '✅ Grown-up setup done! Now hand the tablet to your kid.'),
        widgetSupported() ? h('div', { class: 'small' }, 'Tip: add the “Today’s lunch” widget too (long-press the home screen → Widgets → LunchPack).') : null),
      h('div', { class: 'mascot', 'aria-hidden': 'true' }, '🎒'),
      h('h1', {}, 'Hi! I’m LunchPack.'),
      h('p', { class: 'muted' }, 'I help you decide: eat school lunch 🏫 or pack a lunchbox 🎒? You tell me which foods you like, and I’ll help plan your week!'),
      dots,
      h('button', { class: 'btn big block', onClick: next }, 'Let’s go! →'),
      back());
  }

  // 'name': the kid's step, then straight into rating foods
  const input = h('input', { class: 'input', id: 'kidname', value: s.kidName, placeholder: 'Your name', autocomplete: 'off', maxlength: '20' });
  return h('div', { class: 'onboard card stack-lg' },
    h('h1', { class: 'center' }, 'What’s your name?'),
    input,
    h('div', { class: 'label' }, 'Pick your buddy:'),
    h('div', { class: 'avatar-grid' }, AVATARS.map((a) => h('button', {
      class: 'avatar-opt', 'aria-pressed': String(s.avatar === a), 'aria-label': `Buddy ${a}`,
      onClick: () => { sfx.tap(); commit((st) => { st.settings.kidName = input.value.trim(); st.settings.avatar = a; }, { reschedule: false }); },
    }, a))),
    dots,
    h('button', { class: 'btn big block', onClick: () => {
      ui.tab = 'rate';
      ui.rateFilter = 'new';
      history.replaceState({ lp: 'tab' }, '', '#rate');
      commit((st) => { st.settings.kidName = input.value.trim(); st.settings.setupDone = true; });
      sfx.fanfare();
      confetti();
      setTimeout(() => toast('Now rate some foods! 😍 🙂 🤢'), 600);
    } }, 'Let’s rate foods! →'),
    back());
}

function schoolFinder({ onConnected }) {
  const wrap = h('div', { class: 'stack' });
  const input = h('input', {
    class: 'input', placeholder: 'https://schools.mealviewer.com/school/YourSchool', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': 'MealViewer school link',
  });
  const msg = h('div', { 'aria-live': 'polite' });
  const btn = h('button', { class: 'btn block' }, '🔎 Find my school');
  const found = ui.onboardSchool;

  btn.addEventListener('click', async () => {
    const id = parseSchoolId(input.value);
    if (!id) {
      fill(msg, h('p', { class: 'err' }, 'Paste your school’s MealViewer link first.'));
      return;
    }
    btn.disabled = true;
    btn.textContent = '⏳ Looking…';
    try {
      const range = menuRange(now());
      const m = await fetchMenu(id, range.start, range.numDays);
      ui.onboardSchool = { id, menu: m, range };
      render();
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '🔎 Find my school';
      fill(msg, h('p', { class: 'err' }, err instanceof SchoolNotFoundError
        ? `MealViewer doesn’t know a school called “${id}”. Check the link.`
        : 'Couldn’t reach MealViewer. Check the internet connection and try again.'));
    }
  });

  if (found) {
    const days = Object.values(found.menu.days).filter((d) => !d.noSchool).length;
    return h('div', { class: 'stack' },
      h('div', { class: 'school-found' },
        found.menu.logo ? h('img', { src: found.menu.logo, alt: '', onError: (e) => e.target.remove() }) : h('div', { style: { fontSize: '40px' } }, '🏫'),
        h('div', {}, h('h3', {}, found.menu.schoolName || found.id), h('p', { class: 'small muted' }, `${days} school-day menus found`))),
      h('button', { class: 'btn school big block', onClick: () => {
        commit((s) => {
          s.settings.schoolId = found.id;
          s.settings.schoolName = found.menu.schoolName || found.id;
          s.menuCache = { ...found.menu, schoolId: found.id, start: found.range.startKey, end: found.range.endKey, fetchedAt: Date.now() };
          for (const day of Object.values(found.menu.days)) {
            for (const f of day.entrees) s.foodInfo[f.key] = { name: f.name, img: f.img };
          }
        }, { rerender: false });
        ui.onboardSchool = null;
        ui.offline = false;
        onConnected?.();
        render();
      } }, '✅ Yes, that’s our school!'),
      h('button', { class: 'linkbtn', onClick: () => { ui.onboardSchool = null; render(); } }, 'No, try another link'));
  }

  add(wrap, 
    h('ol', { class: 'small muted', style: { margin: 0, paddingLeft: '22px' } },
      h('li', {}, 'On a phone or computer, open schools.mealviewer.com'),
      h('li', {}, 'Search for your school and open its menu page'),
      h('li', {}, 'Copy the web address and paste it here')),
    input, btn, msg);
  return wrap;
}

/* ============================================================
 * View: Today
 * ============================================================ */
function nextSchoolDay(afterKey) {
  const m = menu();
  // Far enough to see past summer break when the menu goes that far.
  for (let i = 1; i <= 120; i++) {
    const k = addDaysKey(afterKey, i);
    const d = m?.days?.[k];
    if (d && !d.noSchool) return k;
  }
  return null;
}

/** A day off: which break, and when school is back. */
function breakHero(date, b) {
  const t = todayKey();
  const rel = relativeDayName(date, t);
  const when = rel === dayName(date) ? 'Coming up' : rel;
  const left = b.back ? daysBetween(t, b.back) : null;
  return h('div', { class: 'card day-hero noschool' },
    h('div', { class: 'when' }, `${when} · ${shortDayName(date)} ${prettyDate(date)}`),
    h('div', { class: 'verdict' }, `${b.emoji} No school!`),
    h('div', { class: 'break-name' }, b.name),
    h('p', { class: 'muted' }, b.back ? `${backText(b)}${left > 1 ? ` (in ${left} days)` : ''}` : 'Enjoy your day off!'));
}

function heroCard(date, { big = true } = {}) {
  const t = todayKey();
  const rel = relativeDayName(date, t);
  const when = rel === dayName(date) ? 'Coming up' : rel;
  const day = menu()?.days?.[date];
  const sug = suggestDay(day, state.ratings, backups());
  const res = resolveDay(sug, state.plan[date]);
  const whenLine = h('div', { class: 'when' }, `${when} · ${shortDayName(date)} ${prettyDate(date)}`);

  if (sug.status === 'noschool') {
    return breakHero(date, breakOn(breaks(), date) || { name: sug.label || 'Day off', emoji: '🎉', back: null });
  }
  if (sug.status === 'unknown') {
    return h('div', { class: 'card day-hero' }, whenLine,
      h('div', { class: 'verdict' }, '🔮 Menu not out yet'), h('p', { class: 'muted' }, 'Check back soon!'));
  }
  if (!res.choice) {
    return h('div', { class: 'card day-hero decide' }, whenLine,
      h('div', { class: 'verdict' }, '🤔 You still need to choose!'),
      h('div', { class: 'hero-food' }, foodPic(sug.star, 'food-thumb'), h('div', { class: 'name' }, sug.star.name)),
      h('div', { style: { marginTop: '14px' } }, h('button', { class: 'btn yellow block', onClick: () => { ui.weekOffset = null; planWeekFor(date); go('plan'); } }, 'Choose now →')));
  }
  if (res.choice === 'school') {
    const eat = schoolMeal(res, day);
    return h('div', { class: 'card day-hero school' }, whenLine,
      h('div', { class: 'verdict' }, '🏫 School lunch'),
      h('div', { class: 'hero-food' }, foodPic(eat, 'food-thumb'),
        h('div', {}, h('div', { class: 'name' }, eat.name),
          res.entry?.tryNew?.length ? h('div', { class: 'pill decide', style: { marginTop: '6px', fontSize: '15px' } }, '🌟 Try-it challenge!') : null,
          res.viaPass ? h('div', { class: 'small muted' }, `${passInfo().emoji} Using a ${passInfo().name}`) : null)));
  }
  const items = lunchboxSummary(res.entry);
  return h('div', { class: 'card day-hero pack' }, whenLine,
    h('div', { class: 'verdict' }, '🎒 Pack lunch'),
    items.length
      ? h('div', { class: 'chips' }, items.map((p) => h('span', { class: 'chip' }, p.emoji, ' ', p.name)))
      : h('button', { class: 'btn pack block', onClick: () => openModal({ type: 'pack', date }) }, '🎒 Pick your lunchbox'),
    big && items.length ? h('div', { style: { marginTop: '10px' } }, h('button', { class: 'linkbtn', onClick: () => openModal({ type: 'pack', date }) }, 'Change lunchbox')) : null);
}

function planWeekFor(date) {
  const diff = Math.round((fromKey(weekKeyOf(date)) - fromKey(weekKeyOf(todayKey()))) / (7 * 86400000));
  ui.weekOffset = Math.max(0, diff);
}

function tastePromptCard(p) {
  return h('div', { class: 'card taste-card stack' },
    h('div', { class: 'row' },
      foodPic(p.food, 'food-thumb'),
      h('div', {},
        h('h3', {}, `🌟 You were going to try ${p.food.name} on ${dayName(p.date)}!`),
        h('p', { class: 'muted' }, 'How was it?'))),
    faceButtons(p.food, null, {
      onRate: (r) => {
        let earned = null;
        commit((s) => {
          s.ratings[p.food.key] = r;
          s.tasted.push({ key: p.food.key, date: p.date, rating: r });
          if (!s.settings.starsOn) return;
          const res = earnTry(s.stars, { key: p.food.key, name: p.food.name, date: p.date }, s.settings.starsPerTry);
          s.stars = res.ledger;
          earned = res.entry;
        });
        sfx.fanfare();
        confetti({ count: 90 });
        const stars = earned ? ` +${earned.n} ⭐` : '';
        toast(r === LOVE ? `A new favorite! 🎉${stars}` : `Thanks for being a brave taster!${stars || ' 🌟'}`);
      },
    }),
    h('button', { class: 'linkbtn', onClick: () => commit((s) => { s.dismissedPrompts[`${p.date}|${p.food.key}`] = true; }, { reschedule: false }) }, 'I didn’t try it'));
}

function viewToday() {
  const m = menu();
  if (!m) return loadingOrError();
  const t = todayKey();
  const out = h('div', { class: 'stack-lg' });

  const prompts = pendingTastePrompts({ todayKey: t, menu: m, ratings: state.ratings, plan: state.plan, dismissed: state.dismissedPrompts });
  if (prompts.length) add(out, ...prompts.slice(0, 2).map(tastePromptCard));

  const heroes = [];
  const afterSchool = now().getHours() >= SCHOOL_OVER_HOUR;
  const next = nextSchoolDay(t);
  const brkToday = breakOn(breaks(), t);
  if (isWeekend(t)) {
    heroes.push(brkToday ? breakHero(t, brkToday)
      : h('div', { class: 'card day-hero' }, h('div', { class: 'when' }, `Today · ${dayName(t)}`), h('div', { class: 'verdict' }, '😎 It’s the weekend!'), h('p', { class: 'muted' }, 'No school today.')));
    if (next) heroes.push(heroCard(next, { big: false }));
  } else if (afterSchool && next) {
    // School's out: today's lunch is history, focus on what's coming.
    heroes.push(heroCard(next));
    const later = nextSchoolDay(next);
    if (later) heroes.push(heroCard(later, { big: false }));
  } else {
    heroes.push(heroCard(t));
    if (next) heroes.push(heroCard(next, { big: false }));
  }
  add(out, h('div', { class: 'hero-grid' }, heroes));

  // A break or holiday coming up in the next two weeks.
  const soon = !brkToday && upcomingBreak(breaks(), t, 14);
  if (soon) {
    const inDays = daysBetween(t, soon.start);
    add(out, h('div', { class: 'card row break-soon' },
      h('span', { class: 'big-emoji', 'aria-hidden': 'true' }, soon.emoji),
      h('div', {},
        h('h3', {}, soon.days >= 3 ? `${soon.name} is coming!` : `Day off: ${soon.name}`),
        h('p', { class: 'muted small' }, [`No school ${breakSpan(soon)}`, inDays === 1 ? 'starts tomorrow' : `in ${inDays} days`, backText(soon)].filter(Boolean).join(' · ')))));
  }

  // Things to do
  const thisWeek = weekKeyOf(t);
  const todo = [];
  for (const off of [0, 7]) {
    const mk = addDaysKey(thisWeek, off);
    const w = weekSummary({ mondayKey: mk, menu: m, ratings: state.ratings, backups: backups(), plan: state.plan });
    const left = w.undecided.filter((d) => d.date >= t).length;
    if (left) {
      todo.push(h('button', { class: 'card quick', onClick: () => { ui.weekOffset = off / 7; sfx.tap(); go('plan'); } },
        h('span', { class: 'big-emoji', 'aria-hidden': 'true' }, '📅'),
        h('span', {}, h('h3', {}, `Plan ${weekLabel(mk, t).toLowerCase()}`), h('span', { class: 'muted small' }, `${left} day${left === 1 ? '' : 's'} to choose`))));
    } else if (w.complete && !state.revealed[mk]) {
      todo.push(h('button', { class: 'card quick', onClick: () => openModal({ type: 'reveal', monday: mk }) },
        h('span', { class: 'big-emoji', 'aria-hidden': 'true' }, '🎁'),
        h('span', {}, h('h3', {}, `Reveal ${weekLabel(mk, t).toLowerCase()}!`), h('span', { class: 'muted small' }, 'All days picked'))));
    }
  }
  const unrated = foodCatalog(m, backups(), t).filter((f) => !state.ratings[f.key]).length;
  if (unrated) {
    todo.push(h('button', { class: 'card quick', onClick: () => { ui.rateFilter = 'new'; sfx.tap(); go('rate'); } },
      h('span', { class: 'big-emoji', 'aria-hidden': 'true' }, '⭐'),
      h('span', {}, h('h3', {}, `Rate ${unrated} food${unrated === 1 ? '' : 's'}`), h('span', { class: 'muted small' }, 'So I can plan for you'))));
  }
  if (todo.length) add(out, h('div', {}, h('div', { class: 'section-title' }, h('h2', {}, 'To do')), h('div', { class: 'quick-grid' }, todo)));

  add(out, braveTasterCard());
  return out;
}

/** The try-it challenge on Today; with stars on, also the balance and the way to the rewards. */
function braveTasterCard() {
  const tried = state.tasted.length;
  const shelf = tried ? h('div', { class: 'stars-shelf', 'aria-hidden': 'true' }, state.tasted.slice(-12).map((x) => FACE[x.rating] || '⭐').join('')) : null;
  const title = h('h3', {}, tried ? `Brave taster: ${tried} new food${tried === 1 ? '' : 's'} tried!` : 'Brave taster challenge');
  if (!starsOn()) {
    return h('div', { class: 'card row' },
      h('div', { style: { fontSize: '44px' }, 'aria-hidden': 'true' }, '🌟'),
      h('div', { class: 'grow', style: { flex: 1 } }, title,
        h('p', { class: 'muted small' }, tried ? 'Keep trying new things!' : 'Pick 🌟 Try it! on a new-food day, then tell me how it was.'),
        shelf));
  }
  const bal = starBalance(state.stars);
  const goal = [...state.rewards].filter((r) => r.cost > bal).sort((a, b) => a.cost - b.cost)[0];
  const canGet = state.rewards.some((r) => r.cost <= bal);
  return h('div', { class: 'card row wrap' },
    h('div', { style: { fontSize: '44px' }, 'aria-hidden': 'true' }, '🌟'),
    h('div', { class: 'grow', style: { flex: 1, minWidth: '200px' } },
      title,
      h('p', { class: 'muted small' }, [
        `You have ⭐ ${bal}.`,
        canGet ? 'You can get a reward!' : goal ? `${goal.cost - bal} more for ${goal.emoji} ${goal.name}.` : null,
        tried ? null : 'Pick 🌟 Try it! on a new-food day, then tell me how it was.',
      ].filter(Boolean).join(' ')),
      shelf),
    h('button', { class: `btn ${canGet ? 'yellow' : 'ghost'}`, onClick: () => { sfx.tap(); go('rewards'); } }, '🎁 Rewards'));
}

function loadingOrError() {
  if (ui.loading || !ui.menuError) {
    return h('div', { class: 'loading' }, h('div', { class: 'spin', 'aria-hidden': 'true' }, '🍕'), h('p', {}, 'Getting the lunch menu…'));
  }
  return h('div', { class: 'card empty stack' },
    h('div', { class: 'big-emoji' }, '📡'),
    h('h2', {}, ui.menuError === 'notfound' ? 'School not found' : 'Can’t get the menu'),
    h('p', { class: 'muted' }, ui.menuError === 'notfound' ? 'Ask a grown-up to check the school in Grown-ups.' : 'Check the internet connection.'),
    h('button', { class: 'btn', onClick: () => refreshMenu({ force: true }) }, '🔄 Try again'));
}

/* ============================================================
 * View: Plan week
 * ============================================================ */
/** How many weeks ahead the saved menu goes. */
function maxWeekOffset() {
  const keys = Object.keys(menu()?.days || {});
  if (!keys.length) return 1;
  const last = keys.reduce((a, b) => (a > b ? a : b));
  return Math.max(1, Math.round(daysBetween(weekKeyOf(todayKey()), weekKeyOf(last)) / 7));
}

function currentWeekOffset() {
  if (ui.weekOffset != null) return ui.weekOffset;
  const t = todayKey();
  // On weekends, or once this week's school days are over, jump to next week.
  const remaining = weekdaysOf(weekKeyOf(t)).filter((d) => d >= t && menu()?.days?.[d] && !menu().days[d].noSchool);
  return remaining.length ? 0 : 1;
}

function planSwitch() {
  const opts = [['week', '📆 Week'], ['month', '🗓️ Month'], ['3mo', '3 months']];
  return h('div', { class: 'seg', role: 'group', 'aria-label': 'Calendar view' }, opts.map(([id, label]) => h('button', {
    class: 'seg-btn', 'aria-pressed': String(ui.planView === id),
    onClick: () => { ui.planView = id; sfx.tap(); render(); },
  }, label)));
}

/** A week with no school days to plan: a break, or a menu the school hasn't posted yet. */
function noSchoolDaysCard(summary) {
  const allNoSchool = summary.days.every((d) => d.suggestion.status === 'noschool');
  const b = allNoSchool ? breakOn(breaks(), summary.days[0].date) || breakOn(breaks(), summary.days[4].date) : null;
  return h('div', { class: 'card empty stack' },
    h('div', { class: 'big-emoji' }, b ? b.emoji : allNoSchool ? '🏖️' : '🔮'),
    h('h2', {}, b ? `No school: ${b.name}!` : allNoSchool ? 'No school this week!' : 'Menu not out yet'),
    h('p', { class: 'muted' }, allNoSchool ? (backText(b) || 'Enjoy the break!') : 'The school hasn’t posted this week’s menu yet.'));
}

function viewPlan() {
  const m = menu();
  if (!m) return loadingOrError();
  if (ui.planView !== 'week') return viewCalendar();
  const t = todayKey();
  const off = currentWeekOffset();
  const monday = addDaysKey(weekKeyOf(t), off * 7);
  const summary = weekSummary({ mondayKey: monday, menu: m, ratings: state.ratings, backups: backups(), plan: state.plan });
  const p = passInfo();
  const limit = state.settings.passLimit;
  const left = passesLeft(summary, limit);
  const maxOff = maxWeekOffset();

  const nav = h('div', { class: 'week-nav' },
    h('button', { class: 'round-btn', 'aria-label': 'Previous week', disabled: off <= 0, onClick: () => { ui.weekOffset = off - 1; sfx.tap(); render(); } }, '◀'),
    h('div', { class: 'label' }, h('h1', {}, weekLabel(monday, t)), h('div', { class: 'muted small' }, `${prettyDate(monday)} – ${prettyDate(addDaysKey(monday, 4))}`)),
    h('button', { class: 'round-btn', 'aria-label': 'Next week', disabled: off >= maxOff, onClick: () => { ui.weekOffset = off + 1; sfx.tap(); render(); } }, '▶'));

  const out = h('div', {}, planSwitch(), nav);

  if (!summary.hasMenu) {
    add(out, noSchoolDaysCard(summary));
    return out;
  }

  if (limit > 0 && summary.days.some((d) => d.suggestion.backups?.length)) {
    add(out, h('div', { class: 'card pass-meter' },
      h('span', { class: 'tickets', 'aria-hidden': 'true' }, Array.from({ length: limit }, (_, i) => h('span', { class: i < limit - left ? 'used' : '' }, p.emoji))),
      h('span', {}, h('strong', {}, `${left} ${p.name}${left === 1 ? '' : 'es'} left`),
        h('span', { class: 'muted small' }, ` · use one to get the every-day food when you don’t like the special`))));
  }

  add(out, h('div', { class: 'days five' }, summary.days.map((d) => dayCard(d, summary))));

  // Reveal / progress
  const bar = h('div', { class: 'reveal-bar' });
  if (summary.complete) {
    add(bar, h('button', { class: `btn big block ${state.revealed[monday] ? 'ghost' : 'yellow'}`, onClick: () => openModal({ type: 'reveal', monday }) },
      state.revealed[monday] ? '🔁 Watch my week reveal again' : '🎉 Reveal my week!'));
  } else {
    const n = summary.undecided.length;
    add(bar, h('div', { class: 'card soft center' }, h('p', { class: 'muted' }, `Choose ${n} more day${n === 1 ? '' : 's'} to unlock the big reveal 🎁`)));
  }
  add(out, bar);
  return out;
}

/* ============================================================
 * View: Calendar (month, 3 months)
 * ============================================================ */
const CAL_MONTHS = 3; // the menu is downloaded to the end of the month after next

function calendarContext() {
  const m = menu();
  const bk = backups();
  return { menu: m, backups: bk, breaks: breaks(), pass: passInfo(bk), t: todayKey() };
}

/** One calendar cell's look: describeDay's kind/emoji plus a short word for the big month view. */
function calendarDay(date, ctx) {
  const day = ctx.menu?.days?.[date];
  const res = resolveDay(suggestDay(day, state.ratings, ctx.backups), state.plan[date]);
  const info = describeDay(res, day, { pass: ctx.pass, packItems: state.packItems, brk: breakOn(ctx.breaks, date) });
  // A past day nobody picked: nothing left to choose, so don't flag it.
  if (info.k === 'decide' && date < ctx.t) return { k: 'over', e: info.e, word: '', spoken: 'not picked' };
  const word = { school: info.d, pack: 'Pack', decide: 'Choose!', noschool: info.d, unknown: '' }[info.k];
  const spoken = { school: `school lunch, ${info.d}`, pack: 'pack lunch', decide: 'still to choose', noschool: `no school, ${info.d}`, unknown: 'menu not out yet' }[info.k];
  return { k: info.k, e: info.k === 'unknown' ? '' : info.e, word, spoken };
}

function openWeekOf(date) {
  ui.planView = 'week';
  planWeekFor(date);
  sfx.tap();
  render();
  window.scrollTo(0, 0);
}

function monthCard(monthKey, ctx, { big }) {
  const counts = { school: 0, pack: 0, decide: 0, noschool: 0 };
  const thisMonday = weekKeyOf(ctx.t);
  const cells = monthWeeks(monthKey).flat().map((date) => {
    if (!date) return h('div', { class: 'cal-day blank', 'aria-hidden': 'true' });
    const c = calendarDay(date, ctx);
    if (counts[c.k] != null) counts[c.k] += 1;
    const n = Number(date.slice(8));
    const canOpen = c.k !== 'unknown' && c.k !== 'noschool' && date >= thisMonday;
    return h(canOpen ? 'button' : 'div', {
      class: `cal-day ${c.k} ${date < ctx.t ? 'past' : ''} ${date === ctx.t ? 'today' : ''}`,
      'aria-label': `${dayName(date)} ${prettyDate(date)}: ${c.spoken}`,
      onClick: canOpen ? () => openWeekOf(date) : null,
    },
    h('span', { class: 'num' }, String(n)),
    h('span', { class: 'em', 'aria-hidden': 'true' }, c.e),
    big && c.word ? h('span', { class: 'txt', 'aria-hidden': 'true' }, c.word) : null);
  });
  const [first, last] = [`${monthKey}-01`, `${monthKey}-31`];
  const monthBreaks = ctx.breaks.filter((b) => b.end >= first && b.start <= last);
  return h('div', { class: `card cal-month ${big ? 'big' : ''}` },
    big ? null : h('h2', {}, monthLabel(monthKey, { short: true })),
    h('div', { class: 'cal-grid' },
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].map((d) => h('div', { class: 'cal-head', 'aria-hidden': 'true' }, big ? d : d[0])),
      cells),
    h('div', { class: 'cal-counts muted small' }, [
      counts.school ? `🏫 ${counts.school} school` : null,
      counts.pack ? `🎒 ${counts.pack} pack` : null,
      counts.decide ? `🤔 ${counts.decide} to choose` : null,
      counts.noschool ? `🎉 ${counts.noschool} off` : null,
    ].filter(Boolean).join(' · ') || 'Menu not out yet'),
    big && monthBreaks.length ? h('div', { class: 'stack' }, monthBreaks.map(breakRow)) : null);
}

function breakRow(b) {
  return h('div', { class: 'break-row' },
    h('span', { class: 'big-emoji', 'aria-hidden': 'true' }, b.emoji),
    h('div', {}, h('strong', {}, b.name), h('div', { class: 'muted small' }, [breakSpan(b), backText(b)].filter(Boolean).join(' · '))));
}

function calendarLegend() {
  return h('div', { class: 'cal-legend', 'aria-hidden': 'true' },
    [['school', '🏫 School lunch'], ['pack', '🎒 Pack'], ['decide', '🤔 To choose'], ['noschool', '🎉 No school'], ['unknown', 'Menu not out yet']]
      .map(([k, label]) => h('span', { class: `cal-key ${k}` }, label)));
}

function viewCalendar() {
  const ctx = calendarContext();
  const first = monthKeyOf(ctx.t);
  const months = Array.from({ length: CAL_MONTHS }, (_, i) => addMonths(first, i));
  const out = h('div', { class: 'stack-lg' }, planSwitch());

  if (ui.planView === 'month') {
    const i = Math.max(0, Math.min(CAL_MONTHS - 1, ui.calMonth));
    const mk = months[i];
    add(out,
      h('div', { class: 'week-nav' },
        h('button', { class: 'round-btn', 'aria-label': 'Previous month', disabled: i <= 0, onClick: () => { ui.calMonth = i - 1; sfx.tap(); render(); } }, '◀'),
        h('div', { class: 'label' }, h('h1', {}, monthLabel(mk))),
        h('button', { class: 'round-btn', 'aria-label': 'Next month', disabled: i >= CAL_MONTHS - 1, onClick: () => { ui.calMonth = i + 1; sfx.tap(); render(); } }, '▶')),
      monthCard(mk, ctx, { big: true }),
      calendarLegend(),
      h('p', { class: 'muted small center' }, 'Tap a day to plan that week.'));
    return out;
  }

  const lastDay = toKey(new Date(Number(months[2].slice(0, 4)), Number(months[2].slice(5)), 0));
  const ahead = ctx.breaks.filter((b) => b.end >= ctx.t && b.start <= lastDay);
  add(out,
    h('div', { class: 'cal-three' }, months.map((mk) => monthCard(mk, ctx, { big: false }))),
    calendarLegend(),
    h('div', {}, h('div', { class: 'section-title' }, h('h2', {}, '🏖️ Breaks & days off')),
      h('div', { class: 'card stack' }, ahead.length ? ahead.map(breakRow) : h('p', { class: 'muted' }, 'No days off in the menu so far.'))));
  return out;
}

function dayCard(d, summary) {
  const t = todayKey();
  const s = d.suggestion;
  const past = d.date < t;
  const head = h('div', { class: 'day-head' },
    h('span', { class: 'dname' }, d.date === t ? `Today` : dayName(d.date)),
    h('span', { class: 'ddate' }, prettyDate(d.date)));

  if (s.status === 'noschool') {
    return h('div', { class: 'card day-card noschool' }, head, h('div', { class: 'say' }, '🎉 No school'), h('p', { class: 'muted small' }, s.label));
  }
  if (s.status === 'unknown') {
    return h('div', { class: 'card day-card unknown' }, head, h('div', { class: 'say' }, '🔮 Menu not out yet'));
  }

  const status = d.choice || 'decide';
  const p = passInfo();
  const card = h('div', { class: `card day-card ${status} ${past ? 'past' : ''}` }, head);

  const tiles = s.specials.length ? s.specials : s.backups;
  add(card, h('div', { class: 'entrees' }, tiles.map((f) => h('button', {
    class: 'entree', 'aria-label': `${f.name}${state.ratings[f.key] ? `, ${FACE_LABEL[state.ratings[f.key]]}` : ', not rated'}. Tap to rate.`,
    onClick: () => openModal({ type: 'food', food: f }),
  }, h('div', { style: { position: 'relative' } }, foodPic(f),
    h('span', { class: 'face-badge', 'aria-hidden': 'true' }, FACE[state.ratings[f.key]] || '❔')),
  h('span', { class: 'ename' }, f.name)))));

  if (s.specials.length && s.backups.length) {
    add(card, h('div', { class: 'everyday-line' }, 'Every day:',
      s.backups.map((f) => h('button', { class: 'mini', onClick: () => openModal({ type: 'food', food: f }) },
        foodEmoji(f.name), ' ', f.name, ' ', FACE[state.ratings[f.key]] || '❔'))));
  }

  const say = sayFor(d);
  add(card, h('div', { class: `say ${say.cls}` }, say.text));

  const left = passesLeft(summary, state.settings.passLimit, d.date);
  const pass = needsPass(s);
  let schoolLabel = [h('span', { class: 'e' }, '🏫'), 'School'];
  if (s.reason === 'new') schoolLabel = [h('span', { class: 'e' }, '🌟'), 'Try it!'];
  else if (pass) schoolLabel = [h('span', { class: 'e' }, p.emoji), left > 0 || d.choice === 'school' ? 'Use pass' : 'No passes'];
  const schoolDisabled = past || s.reason === 'none' || (pass && left <= 0 && d.choice !== 'school');

  add(card, h('div', { class: 'choice-row' },
    h('button', { class: `choice school ${d.choice === 'school' ? 'on' : ''}`, 'aria-pressed': String(d.choice === 'school'), disabled: schoolDisabled,
      onClick: () => choose(d.date, 'school') }, schoolLabel),
    h('button', { class: `choice pack ${d.choice === 'pack' ? 'on' : ''}`, 'aria-pressed': String(d.choice === 'pack'), disabled: past,
      onClick: () => choose(d.date, 'pack') }, h('span', { class: 'e' }, '🎒'), 'Pack')));

  if (d.by === 'auto' && !past) add(card, h('div', { class: 'by-line' }, '✨ LunchPack picked this. Tap to change!'));

  if (d.choice === 'pack') {
    const items = lunchboxSummary(d.entry);
    add(card, h('button', { class: 'lunchbox-line', disabled: past, onClick: () => openModal({ type: 'pack', date: d.date }) },
      items.length
        ? [h('span', {}, 'Lunchbox:'), h('span', { class: 'items', 'aria-label': items.map((i) => i.name).join(', ') }, items.map((i) => i.emoji).join('')), h('span', { class: 'spacer' }), h('span', {}, '✏️')]
        : [h('span', {}, '🎒 Pick your lunchbox!'), h('span', { class: 'spacer' }), h('span', {}, '→')]));
  }
  return card;
}

/* ============================================================
 * View: Rate foods
 * ============================================================ */
function viewRate() {
  const m = menu();
  if (!m) return loadingOrError();
  const t = todayKey();
  const bk = backups();
  const onMenu = foodCatalog(m, bk, t);
  const known = new Set(onMenu.map((f) => f.key));
  const old = Object.keys(state.ratings).filter((k) => !known.has(k) && state.foodInfo[k] && !state.settings.hiddenFoods?.[k])
    .map((k) => ({ key: k, name: state.foodInfo[k].name, img: state.foodInfo[k].img, count: 0, next: null, backup: bk.has(k) }));
  const all = [...onMenu, ...old];
  const rated = onMenu.filter((f) => state.ratings[f.key]).length;
  const counts = {
    new: all.filter((f) => !state.ratings[f.key]).length,
    love: all.filter((f) => state.ratings[f.key] === LOVE).length,
    okay: all.filter((f) => state.ratings[f.key] === OKAY).length,
    nope: all.filter((f) => state.ratings[f.key] === NOPE).length,
    all: all.length,
  };
  if (ui.rateFilter === 'new' && counts.new === 0) ui.rateFilter = 'all';
  const filter = ui.rateFilter;
  const shown = all
    .filter((f) => filter === 'all' || (filter === 'new' ? !state.ratings[f.key] : state.ratings[f.key] === filter))
    .sort((a, b) => (a.next || '9999').localeCompare(b.next || '9999') || a.name.localeCompare(b.name));

  const FILTERS = [['new', '🆕 Not rated'], ['love', '😍'], ['okay', '🙂'], ['nope', '🤢'], ['all', 'All']];

  return h('div', {},
    h('div', { class: 'card stack' },
      h('h1', {}, 'Rate your foods'),
      h('p', { class: 'muted' }, `You rated ${rated} of ${onMenu.length} foods on the menu.`),
      h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(onMenu.length), 'aria-valuenow': String(rated) },
        h('div', { style: { width: `${onMenu.length ? (rated / onMenu.length) * 100 : 0}%` } }))),
    h('div', { class: 'filters', role: 'group', 'aria-label': 'Show' }, FILTERS.map(([id, label]) => h('button', {
      class: 'filter', 'aria-pressed': String(filter === id),
      onClick: () => { ui.rateFilter = id; sfx.tap(); render(); },
    }, `${label} ${counts[id]}`))),
    shown.length
      ? h('div', { class: 'food-grid' }, shown.map((f) => h('div', { class: `card food-card ${state.ratings[f.key] === LOVE ? 'rated-love' : ''}` },
        foodPic(f),
        h('div', { class: 'fname' }, f.name),
        h('div', { class: 'meta' }, [
          f.backup ? '🔁 Every day' : null,
          f.next ? `Next: ${relativeDayName(f.next, t) === dayName(f.next) ? `${shortDayName(f.next)} ${prettyDate(f.next)}` : relativeDayName(f.next, t)}` : (f.count ? 'Not coming up again soon' : 'Not on the menu now'),
        ].filter(Boolean).join(' · ')),
        faceButtons(f, state.ratings[f.key]))))
      : h('div', { class: 'card empty' }, h('div', { class: 'big-emoji' }, filter === 'new' ? '🏆' : '🍽️'), h('p', { class: 'muted' }, filter === 'new' ? 'All done! You rated everything.' : 'Nothing here yet.')));
}

/* ============================================================
 * View: Lunchbox + shopping list
 * ============================================================ */
function viewBox() {
  const m = menu();
  if (!m) return loadingOrError();
  const t = todayKey();
  const off = currentWeekOffset();
  const monday = addDaysKey(weekKeyOf(t), off * 7);
  const summary = weekSummary({ mondayKey: monday, menu: m, ratings: state.ratings, backups: backups(), plan: state.plan });
  const list = shoppingList(summary, state.packItems);
  const checked = state.shoppingChecked[monday] || {};

  const nav = h('div', { class: 'week-nav' },
    h('button', { class: 'round-btn', 'aria-label': 'Previous week', disabled: off <= 0, onClick: () => { ui.weekOffset = off - 1; render(); } }, '◀'),
    h('div', { class: 'label' }, h('h1', {}, 'Lunchboxes'), h('div', { class: 'muted small' }, weekLabel(monday, t))),
    h('button', { class: 'round-btn', 'aria-label': 'Next week', disabled: off >= maxWeekOffset(), onClick: () => { ui.weekOffset = off + 1; render(); } }, '▶'));

  const out = h('div', {}, nav);

  if (!summary.hasMenu) {
    add(out, noSchoolDaysCard(summary));
    return out;
  }
  if (!summary.packDays.length) {
    add(out, h('div', { class: 'card empty stack' }, h('div', { class: 'big-emoji' }, '🏫'),
      h('h2', {}, summary.undecided.length ? 'No pack days yet' : 'No lunchboxes this week!'),
      h('p', { class: 'muted' }, summary.undecided.length ? 'Finish planning the week first.' : 'School lunch every day. 🎉'),
      summary.undecided.length ? h('button', { class: 'btn', onClick: () => go('plan') }, '📅 Plan the week') : null));
    return out;
  }

  add(out, h('div', { class: 'card stack' }, h('h2', {}, '🎒 Pack days'),
    ...summary.packDays.map((d) => {
      const items = lunchboxSummary(d.entry);
      return h('div', { class: 'setting-row' },
        h('div', { class: 'grow' }, h('strong', {}, `${dayName(d.date)} ${prettyDate(d.date)}`),
          h('div', { class: 'muted small' }, items.length ? items.map((i) => `${i.emoji} ${i.name}`).join(', ') : 'Lunchbox not picked yet')),
        d.date >= t ? h('button', { class: `btn small ${items.length ? 'ghost' : 'pack'}`, onClick: () => openModal({ type: 'pack', date: d.date }) }, items.length ? 'Change' : 'Pick') : null);
    })));

  const copyText = () => [`LunchPack shopping list (${weekLabel(monday, t).toLowerCase()}):`,
    ...list.map((r) => `- ${r.item.name}${r.count > 1 ? ` x${r.count}` : ''}`)].join('\n');

  add(out, h('div', { class: 'section-title' }, h('h2', {}, '🛒 Shopping list'), h('span', { class: 'spacer' }),
    list.length ? h('button', { class: 'btn small ghost no-print', onClick: async () => {
      try { await navigator.clipboard.writeText(copyText()); toast('Copied! Paste it in a text to yourself 📋'); } catch { toast('Couldn’t copy on this device'); }
    } }, '📋 Copy') : null));
  add(out, h('div', { class: 'card' },
    list.length ? list.map((r) => h('label', { class: `shop-row ${checked[r.item.id] ? 'done' : ''}` },
      h('input', { type: 'checkbox', checked: !!checked[r.item.id], onChange: (e) => commit((s) => {
        s.shoppingChecked[monday] = { ...(s.shoppingChecked[monday] || {}), [r.item.id]: e.target.checked };
      }, { reschedule: false }) }),
      h('span', { class: 'em', 'aria-hidden': 'true' }, r.item.emoji),
      h('span', { class: 'nm' }, r.item.name),
      h('span', { class: 'count-badge' }, `×${r.count}`)))
      : h('p', { class: 'muted' }, 'Pick lunchboxes to build the list.')));
  return out;
}

/* ============================================================
 * View: Stars & rewards (kid)
 * ============================================================ */
function ledgerLine(e) {
  if (e.kind === 'try') return `🌟 Tried ${e.name}`;
  if (e.kind === 'week') return `📅 Planned the week of ${prettyDate(e.week)}`;
  if (e.kind === 'spend') return `${e.reward.emoji} ${e.reward.name}`;
  return e.n > 0 ? '🎁 Bonus from a grown-up' : '➖ Taken away by a grown-up';
}

function starHistory(limit = 8) {
  const recent = state.stars.slice(-limit).reverse();
  if (!recent.length) return null;
  return h('div', { class: 'star-history' }, recent.map((e) => h('div', { class: 'row' },
    h('span', { class: 'grow' }, ledgerLine(e)),
    h('span', { class: `amt ${e.n < 0 ? 'minus' : ''}` }, `${e.n > 0 ? '+' : '−'}${Math.abs(e.n)} ⭐`))));
}

function viewRewards() {
  const s = state.settings;
  const bal = starBalance(state.stars);
  const owed = owedRewards(state.stars);
  const ways = [
    s.starsPerTry > 0 ? `🌟 Try a new food at school: +${s.starsPerTry}` : null,
    s.starsPerWeek > 0 ? `📅 Plan a whole week: +${s.starsPerWeek}` : null,
  ].filter(Boolean);
  const rewards = [...state.rewards].sort((a, b) => a.cost - b.cost);
  return h('div', { class: 'stack-lg' },
    h('div', { class: 'row' }, h('button', { class: 'round-btn', 'aria-label': 'Back', onClick: () => history.back() }, '◀'), h('h1', {}, '⭐ My stars')),
    h('div', { class: 'card star-bank center' },
      h('div', { class: 'big-count' }, `⭐ ${bal}`),
      h('p', { class: 'muted' }, bal === 1 ? 'star to spend' : 'stars to spend'),
      ways.length ? h('div', { class: 'chips', style: { justifyContent: 'center', marginTop: '10px' } }, ways.map((w) => h('span', { class: 'chip' }, w))) : null),
    owed.length ? h('div', { class: 'card stack owed' },
      h('h2', {}, '🎁 Waiting for a grown-up'),
      h('p', { class: 'muted small' }, 'Show this to a grown-up to get your reward!'),
      h('div', { class: 'chips' }, owed.map((e) => h('span', { class: 'chip' }, e.reward.emoji, ' ', e.reward.name)))) : null,
    h('div', {}, h('div', { class: 'section-title' }, h('h2', {}, '🎁 Rewards')),
      rewards.length ? h('div', { class: 'reward-grid' }, rewards.map((r) => {
        const can = bal >= r.cost;
        return h('div', { class: `card reward-card ${can ? 'can' : ''}` },
          h('div', { class: 'reward-big', 'aria-hidden': 'true' }, r.emoji),
          h('div', { class: 'rname' }, r.name),
          h('div', { class: 'progress', role: 'progressbar', 'aria-label': `${Math.min(bal, r.cost)} of ${r.cost} stars`,
            'aria-valuemin': '0', 'aria-valuemax': String(r.cost), 'aria-valuenow': String(Math.min(bal, r.cost)) },
          h('div', { style: { width: `${Math.min(100, (bal / r.cost) * 100)}%` } })),
          h('button', { class: `btn ${can ? 'yellow' : 'ghost'} block`, disabled: !can, onClick: () => { sfx.tap(); openModal({ type: 'reward', reward: r }); } },
            can ? `Get it! ⭐ ${r.cost}` : `⭐ ${r.cost - bal} more`));
      })) : h('div', { class: 'card empty' }, h('p', { class: 'muted' }, 'No rewards yet. Ask a grown-up to add some!'))),
    state.stars.length ? h('div', {}, h('div', { class: 'section-title' }, h('h2', {}, 'Recent stars')), h('div', { class: 'card' }, starHistory())) : null);
}

/** Grown-ups: what earns stars, the rewards list, rewards to hand over. */
function starsSettings() {
  const s = state.settings;
  const t = todayKey();
  const bal = starBalance(state.stars);
  const owed = owedRewards(state.stars);
  const setNum = (k) => (v) => commit((st) => { st.settings[k] = v; }, { reschedule: false });
  const gift = (n) => commit((st) => { st.stars = giftStars(st.stars, { n, date: t }).ledger; }, { reschedule: false });
  const newEmoji = h('input', { class: 'input emoji-input', value: '🎁', maxlength: '8', 'aria-label': 'New reward emoji' });
  const newName = h('input', { class: 'input', placeholder: 'e.g. Choose the weekend outing', maxlength: '30', 'aria-label': 'New reward' });
  const newCost = h('input', { class: 'input cost-input', type: 'number', min: '1', max: '99', value: '10', 'aria-label': 'New reward cost in stars' });
  const costInput = (v) => h('input', { class: 'input cost-input', type: 'number', min: '1', max: '99', value: String(v), 'aria-label': 'Cost in stars' });
  const cost = (v, fallback) => Math.max(1, Math.min(99, Math.round(Number(v)) || fallback));

  const onOff = h('div', { class: 'setting-row' },
    h('div', { class: 'grow' }, h('h2', {}, '⭐ Stars & rewards'),
      h('div', { class: 'muted small' }, s.starsOn
        ? 'Your kid earns stars for trying new foods and planning the week, then spends them on rewards you choose.'
        : 'Optional. Your kid would earn stars for trying new foods and planning the week, and spend them on rewards you choose. Off: no stars, no rewards screen.')),
    toggle(!!s.starsOn, (on) => commit((st) => {
      st.settings.starsOn = on;
      // Foods already tried count straight away (once each).
      if (on) st.stars = creditTriedFoods(st.stars, st.tasted, st.settings.starsPerTry, st.foodInfo);
    }, { reschedule: false }), 'Stars and rewards'));
  if (!s.starsOn) return h('div', { class: 'card' }, onOff);

  return h('div', { class: 'card stack' },
    onOff,
    h('p', { class: 'note' }, 'Reward the trying, not how much gets eaten or picking school lunch, and keep rewards non-food. That’s what helped kids come to like new foods in studies. Tasting is on the honor system: the star history below shows what was claimed.'),
    owed.length ? h('div', { class: 'owed-list' },
      h('div', { class: 'label' }, '🎁 Rewards to hand over'),
      owed.map((e) => h('div', { class: 'setting-row' },
        h('div', { class: 'grow' }, h('strong', {}, `${e.reward.emoji} ${e.reward.name}`), h('div', { class: 'muted small' }, `Picked ${prettyDate(e.date)} · ⭐ ${-e.n}`)),
        h('button', { class: 'btn small school', onClick: () => commit((st) => { st.stars = markGiven(st.stars, e.id); }, { reschedule: false }) }, '✅ Given'),
        h('button', { class: 'btn small ghost', onClick: () => {
          if (!confirm(`Undo ${e.reward.name}? The ${-e.n} stars go back.`)) return;
          commit((st) => { st.stars = refund(st.stars, e.id); }, { reschedule: false });
        } }, '↩️ Undo')))) : null,
    h('div', { class: 'setting-row' },
      h('div', { class: 'grow' }, h('strong', {}, `Balance: ⭐ ${bal}`), h('div', { class: 'muted small' }, 'Give a bonus star, or take one away')),
      stepper(bal, (v) => gift(v - bal), { min: 0, max: 999, label: 'stars' })),
    h('div', { class: 'setting-row' },
      h('div', { class: 'grow' }, h('strong', {}, '🌟 Trying a new food'), h('div', { class: 'muted small' }, 'Stars per food, after your kid says how it was. 0 = off')),
      stepper(s.starsPerTry, setNum('starsPerTry'), { min: 0, max: 10, label: 'stars for trying a food' })),
    h('div', { class: 'setting-row' },
      h('div', { class: 'grow' }, h('strong', {}, '📅 Planning a whole week'), h('div', { class: 'muted small' }, 'Stars when every day is picked and the week is revealed. 0 = off')),
      stepper(s.starsPerWeek, setNum('starsPerWeek'), { min: 0, max: 10, label: 'stars for planning a week' })),
    h('div', { class: 'label' }, 'Rewards'),
    h('div', {}, state.rewards.map((r) => editableRow({
      id: `reward:${r.id}`, emoji: r.emoji, name: r.name, info: `⭐ ${r.cost}`, label: 'Reward',
      editor: () => costInput(r.cost),
      onSave: ({ emoji, name, extra }) => commit((st) => {
        st.rewards = st.rewards.map((x) => (x.id === r.id ? { ...x, emoji, name, cost: cost(extra, x.cost) } : x));
      }, { reschedule: false }),
      onRemove: () => commit((st) => { st.rewards = st.rewards.filter((x) => x.id !== r.id); }, { reschedule: false }),
    }))),
    h('div', { class: 'label' }, 'Add a reward'),
    h('div', { class: 'row wrap' }, newEmoji, h('div', { style: { flex: 1, minWidth: '160px' } }, newName), newCost,
      h('button', { class: 'btn small', onClick: () => {
        const name = newName.value.trim();
        if (!name) return;
        commit((st) => {
          st.rewards.push({ id: `r${Date.now().toString(36)}`, emoji: newEmoji.value.trim() || '🎁', name, cost: cost(newCost.value, 10) });
        }, { reschedule: false });
        toast(`Added ${name}`);
      } }, '+ Add')),
    state.stars.length ? h('details', {}, h('summary', { class: 'muted small' }, 'Star history'), starHistory(30)) : null);
}

/* ============================================================
 * View: Grown-ups (settings)
 * ============================================================ */
function toggle(checked, onChange, label) {
  return h('label', { class: 'switch' },
    h('input', { type: 'checkbox', checked, 'aria-label': label, onChange: (e) => onChange(e.target.checked) }),
    h('span', { class: 'track' }));
}

function stepper(value, onChange, { min = 0, max = 10, label }) {
  return h('div', { class: 'stepper' },
    h('button', { 'aria-label': `Less: ${label}`, disabled: value <= min, onClick: () => onChange(Math.max(min, value - 1)) }, '−'),
    h('span', { class: 'val', 'aria-live': 'polite' }, String(value)),
    h('button', { 'aria-label': `More: ${label}`, disabled: value >= max, onClick: () => onChange(Math.min(max, value + 1)) }, '+'));
}

/**
 * One editable row of a grown-up list (lunchbox foods, rewards): emoji + name + one extra field.
 * Shows the item with ✏️ and 🗑️; ✏️ turns it into inputs in place.
 */
function editableRow({ id, emoji, name, info, editor, onSave, onRemove, label }) {
  if (ui.editing !== id) {
    return h('div', { class: 'item-edit' },
      h('span', { class: 'em', 'aria-hidden': 'true' }, emoji), h('span', { class: 'nm' }, name),
      info ? h('span', { class: 'muted small' }, info) : null,
      h('button', { class: 'icon-btn', 'aria-label': `Edit ${name}`, onClick: () => { ui.editing = id; render(); } }, '✏️'),
      h('button', { class: 'icon-btn', 'aria-label': `Remove ${name}`, onClick: onRemove }, '🗑️'));
  }
  const em = h('input', { class: 'input emoji-input', value: emoji, maxlength: '8', 'aria-label': `${label} emoji` });
  const nm = h('input', { class: 'input', value: name, maxlength: '30', 'aria-label': `${label} name` });
  const extra = editor?.();
  const save = () => {
    const newName = nm.value.trim();
    if (!newName) return;
    ui.editing = null;
    onSave({ emoji: em.value.trim() || emoji, name: newName, extra: extra?.value });
  };
  nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') save(); });
  setTimeout(() => nm.focus(), 0);
  return h('div', { class: 'item-edit editing' },
    em, h('div', { class: 'grow' }, nm), extra,
    h('button', { class: 'btn small', onClick: save }, 'Save'),
    h('button', { class: 'linkbtn', onClick: () => { ui.editing = null; render(); } }, 'Cancel'));
}

/**
 * Grown-up-only foods (setup step and Grown-ups). MealViewer's data doesn't say which entrées only
 * adults can get, so a grown-up hides them by hand.
 */
function hiddenFoodsSettings({ heading = true } = {}) {
  const hidden = state.settings.hiddenFoods || {};
  const onMenu = foodCatalog(state.menuCache);
  const known = new Set(onMenu.map((f) => f.key));
  // Hidden foods that have left the menu stay listed, so they can be shown again.
  const gone = Object.keys(hidden).filter((k) => !known.has(k))
    .map((k) => ({ key: k, name: state.foodInfo[k]?.name || k, img: state.foodInfo[k]?.img || null, count: 0 }));
  const all = [...onMenu, ...gone].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const shown = all.filter((f, i) => ui.showAllHidden || hidden[f.key] || i < 6);
  const setHidden = (key, on) => commit((st) => {
    const o = { ...st.settings.hiddenFoods };
    if (on) o[key] = true;
    else delete o[key];
    st.settings.hiddenFoods = o;
  });
  return h('div', { class: 'stack' },
    heading ? h('h2', {}, '🙈 Grown-up-only foods') : null,
    h('p', { class: 'muted small' }, 'Some school menus list entrées only adults can get (often a chef salad). The menu data doesn’t say which ones, so hide them here and LunchPack won’t show or suggest them.'),
    h('div', {}, shown.map((f) => h('div', { class: `setting-row compact ${hidden[f.key] ? 'is-hidden' : ''}` },
      foodPic(f, 'food-thumb'),
      h('div', { class: 'grow' }, h('strong', {}, f.name),
        h('div', { class: 'muted small' }, hidden[f.key] ? '🙈 Hidden from your kid' : `Served ${f.count}× in the loaded menu`)),
      h('button', {
        class: `btn small ${hidden[f.key] ? '' : 'ghost'}`, 'aria-pressed': String(!!hidden[f.key]),
        'aria-label': hidden[f.key] ? `Show ${f.name} again` : `Hide ${f.name}`,
        onClick: () => setHidden(f.key, !hidden[f.key]),
      }, hidden[f.key] ? '👀 Show again' : '🙈 Hide')))),
    all.length > 6 ? h('button', { class: 'linkbtn', onClick: () => { ui.showAllHidden = !ui.showAllHidden; render(); } },
      ui.showAllHidden ? 'Show fewer' : `Show all ${all.length} foods`) : null);
}

/** Every-day foods + weekly passes (setup step and Grown-ups). */
function passesSettings() {
  const s = state.settings;
  const m = menu();
  const auto = detectEverydayItems(m);
  const bk = backups();
  const p = passInfo(bk);
  const entrees = foodCatalog(m, bk).sort((a, b) => b.count - a.count);
  return h('div', { class: 'stack' },
    h('h2', {}, `${p.emoji} Every-day foods & passes`),
    h('p', { class: 'muted small' }, 'Some foods are served almost every day (like cheese pizza). They don’t count as a reason to eat school lunch, unless your kid spends a pass. Turn foods on/off below.'),
    h('div', { class: 'setting-row' },
      h('div', { class: 'grow' }, h('strong', {}, 'Passes per week'), h('div', { class: 'muted small' }, '0 = never eat school lunch just for the every-day food')),
      h('div', { class: 'stepper' },
        h('button', { 'aria-label': 'Fewer passes', onClick: () => commit((st) => { st.settings.passLimit = Math.max(0, st.settings.passLimit - 1); }) }, '−'),
        h('span', { class: 'val', 'aria-live': 'polite' }, String(s.passLimit)),
        h('button', { 'aria-label': 'More passes', onClick: () => commit((st) => { st.settings.passLimit = Math.min(5, st.settings.passLimit + 1); }) }, '+'))),
    ...entrees.filter((f, i) => ui.showAllFoods || bk.has(f.key) || auto.has(f.key) || i < 4).map((f) => h('div', { class: 'setting-row' },
      foodPic(f, 'food-thumb'),
      h('div', { class: 'grow' }, h('strong', {}, f.name), h('div', { class: 'muted small' }, `Served ${f.count}× in the loaded menu${auto.has(f.key) ? ' · auto-detected' : ''}`)),
      toggle(bk.has(f.key), (on) => commit((st) => {
        const o = { ...st.settings.backupOverrides };
        if (on === auto.has(f.key)) delete o[f.key];
        else o[f.key] = on;
        st.settings.backupOverrides = o;
      }), `${f.name} is an every-day food`))),
    entrees.length > 4 ? h('button', { class: 'linkbtn', onClick: () => { ui.showAllFoods = !ui.showAllFoods; render(); } },
      ui.showAllFoods ? 'Show fewer' : `Show all ${entrees.length} foods`) : null);
}

/** Reminder times + on/off switches (setup step and Grown-ups). */
function reminderSettings() {
  const r = state.settings.reminders;
  const setR = (patch) => commit((st) => { st.settings.reminders = { ...st.settings.reminders, ...patch }; });
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return h('div', { class: 'stack' },
    h('div', { class: 'setting-row' },
      h('div', { class: 'grow' }, h('strong', {}, 'Night before a pack day'), h('div', { class: 'muted small' }, '“Tomorrow is a pack-lunch day!” with the lunchbox list')),
      h('input', { type: 'time', class: 'input', value: r.packTime, 'aria-label': 'Pack reminder time', onChange: (e) => setR({ packTime: e.target.value || '19:00' }) }),
      toggle(r.packEvening, (on) => setR({ packEvening: on }), 'Pack-day reminders')),
    h('div', { class: 'setting-row' },
      h('div', { class: 'grow' }, h('strong', {}, 'Weekly planning time'), h('div', { class: 'muted small' }, '“Time to plan next week’s lunches!”')),
      h('select', { class: 'input', style: { width: 'auto' }, 'aria-label': 'Planning day', onChange: (e) => setR({ nudgeDay: Number(e.target.value) }) },
        DAYS.map((d, i) => h('option', { value: String(i), selected: Number(r.nudgeDay) === i }, d))),
      h('input', { type: 'time', class: 'input', value: r.nudgeTime, 'aria-label': 'Planning reminder time', onChange: (e) => setR({ nudgeTime: e.target.value || '17:00' }) }),
      toggle(r.weeklyNudge, (on) => setR({ weeklyNudge: on }), 'Weekly planning reminder')),
    h('div', { class: 'setting-row' },
      h('div', { class: 'grow' }, h('strong', {}, 'Days off'),
        h('div', { class: 'muted small' }, '“No school tomorrow!” before a holiday or break, “Back to school tomorrow!” after a break. Sent at the pack-day time. Skips planning reminders for weeks with no school.')),
      toggle(r.daysOff, (on) => setR({ daysOff: on }), 'Day-off reminders')));
}

/** Replace everything with a pasted backup (setup screen and Grown-ups). */
function restoreBackup(text) {
  try {
    const st = importState(text);
    if (!confirm('Replace everything on this device with this backup?')) return;
    state = st;
    saveState(state);
    setSoundEnabled(state.settings.sounds);
    ui.onboardStep = state.settings.schoolId ? 1 : 0;
    toast('Backup restored!');
    refreshMenu({ force: true });
    scheduleNativeSync();
    render();
  } catch (e) {
    toast(e.message || 'That backup didn’t work.');
  }
}

function viewGrownups() {
  const s = state.settings;
  const m = menu();
  const out = h('div', { class: 'stack-lg' });
  add(out, h('div', {}, h('h1', {}, '⚙️ Grown-ups'), h('p', { class: 'muted' }, 'Settings for parents. Everything stays on this device.')));

  // School
  const updated = state.menuCache?.fetchedAt ? new Date(state.menuCache.fetchedAt) : null;
  const schoolCard = h('div', { class: 'card stack' }, h('h2', {}, '🏫 School'));
  if (ui.changingSchool) {
    add(schoolCard, schoolFinder({ onConnected: () => { ui.changingSchool = false; toast('School updated!'); } }),
      h('button', { class: 'linkbtn', onClick: () => { ui.changingSchool = false; ui.onboardSchool = null; render(); } }, 'Cancel'));
  } else {
    add(schoolCard, 
      h('div', { class: 'school-found' },
        m?.logo ? h('img', { src: m.logo, alt: '', onError: (e) => e.target.remove() }) : h('div', { style: { fontSize: '40px' } }, '🏫'),
        h('div', {}, h('h3', {}, s.schoolName || s.schoolId), h('p', { class: 'small muted' },
          updated ? `Menu updated ${updated.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'Menu not loaded'))),
      ui.menuError && !ui.loading ? h('p', { class: 'err' }, ui.menuError === 'notfound' ? 'MealViewer can’t find this school anymore.' : 'Couldn’t reach MealViewer. Using the saved menu.') : null,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn small', disabled: ui.loading, onClick: () => refreshMenu({ force: true }) }, ui.loading ? '⏳ Updating…' : '🔄 Update menu'),
        h('button', { class: 'btn small ghost', onClick: () => { ui.changingSchool = true; render(); } }, 'Change school')),
      h('p', { class: 'note' }, 'Menus come from MealViewer’s public menu data. LunchPack isn’t made by MealViewer or your school. If the menu looks wrong, check the school’s official menu.'));
  }
  add(out, schoolCard);

  // Kid
  const nameInput = h('input', { class: 'input', value: s.kidName, maxlength: '20', 'aria-label': 'Child name',
    onChange: (e) => commit((st) => { st.settings.kidName = e.target.value.trim(); }) });
  add(out, h('div', { class: 'card stack' }, h('h2', {}, '🧒 Kid'),
    h('div', { class: 'field' }, h('label', {}, 'Name'), nameInput),
    h('div', { class: 'label' }, 'Buddy'),
    h('div', { class: 'avatar-grid' }, AVATARS.map((a) => h('button', {
      class: 'avatar-opt', 'aria-pressed': String(s.avatar === a), 'aria-label': `Buddy ${a}`,
      onClick: () => commit((st) => { st.settings.avatar = a; }, { reschedule: false }),
    }, a)))));

  add(out, h('div', { class: 'card' }, hiddenFoodsSettings()));
  add(out, h('div', { class: 'card' }, passesSettings()));
  add(out, starsSettings());

  // Lunchbox list
  const newName = h('input', { class: 'input', placeholder: 'e.g. Turkey roll-ups', maxlength: '30', 'aria-label': 'New lunchbox item' });
  const newEmoji = h('input', { class: 'input emoji-input', value: '🥗', maxlength: '8', 'aria-label': 'Emoji' });
  const newCat = h('select', { class: 'input', style: { width: 'auto' }, 'aria-label': 'Category' }, PACK_CATEGORIES.map((c) => h('option', { value: c.id }, c.label)));
  add(out, h('div', { class: 'card stack' },
    h('h2', {}, '🎒 Lunchbox list'),
    h('p', { class: 'muted small' }, 'Foods you keep at home. Your kid picks from these on pack days. Tap ✏️ to rename one or change its emoji or group.'),
    ...PACK_CATEGORIES.map((c) => h('div', {},
      h('div', { class: 'label' }, `${c.emoji} ${c.label}`),
      state.packItems.filter((i) => i.cat === c.id).map((i) => editableRow({
        id: `pack:${i.id}`, emoji: i.emoji, name: i.name, label: 'Lunchbox item',
        editor: () => h('select', { class: 'input', style: { width: 'auto' }, 'aria-label': 'Category' },
          PACK_CATEGORIES.map((pc) => h('option', { value: pc.id, selected: pc.id === i.cat }, pc.label))),
        onSave: ({ emoji, name, extra }) => commit((st) => {
          st.packItems = st.packItems.map((x) => (x.id === i.id ? { ...x, emoji, name, cat: extra || x.cat } : x));
        }),
        onRemove: () => commit((st) => { st.packItems = st.packItems.filter((x) => x.id !== i.id); }),
      })))),
    h('div', { class: 'label' }, 'Add an item'),
    h('div', { class: 'row wrap' }, newEmoji, h('div', { style: { flex: 1, minWidth: '160px' } }, newName), newCat,
      h('button', { class: 'btn small', onClick: () => {
        const name = newName.value.trim();
        if (!name) return;
        commit((st) => {
          st.packItems.push({ id: `c${Date.now().toString(36)}`, emoji: newEmoji.value.trim() || '🍽️', name, cat: newCat.value });
        });
        toast(`Added ${name}`);
      } }, '+ Add'))));

  // Reminders
  const native = remindersSupported();
  add(out, h('div', { class: 'card stack' },
    h('h2', {}, '🔔 Reminders'),
    native ? null : h('p', { class: 'note' }, 'Reminders work in the Android app. In a web browser they’re turned off.'),
    reminderSettings(),
    native ? h('div', { class: 'row wrap' },
      h('button', { class: 'btn small ghost', onClick: async () => {
        const res = await testNotification();
        toast(res.ok ? 'Test reminder coming in 5 seconds…' : 'Notifications are blocked. Allow them in Android settings.');
      } }, '🔔 Send a test'),
      ui.reminderStatus ? h('span', { class: 'muted small' }, ui.reminderStatus.ok ? `${ui.reminderStatus.count} reminder${ui.reminderStatus.count === 1 ? '' : 's'} scheduled` : `Not scheduled (${ui.reminderStatus.reason})`) : null) : null,
    h('p', { class: 'muted small' }, 'Reminders are set up from the current plan whenever LunchPack is opened or changed.')));

  // Home-screen widget (Android app only)
  if (widgetSupported()) {
    add(out, h('div', { class: 'card stack' },
      h('h2', {}, '🏠 Home-screen widget'),
      h('p', {}, 'Show today’s lunch right on the home screen: long-press an empty spot on the home screen, tap ', h('strong', {}, 'Widgets'), ', find ', h('strong', {}, 'LunchPack'), ' and drag ', h('strong', {}, 'Today’s lunch'), ' onto the screen.'),
      h('p', { class: 'muted small' }, 'After 3pm it shows tomorrow; on weekends, Monday. It updates whenever LunchPack is opened or changed. Tap it to open LunchPack.')));
  }

  // Sounds
  add(out, h('div', { class: 'card' }, h('div', { class: 'setting-row' },
    h('div', { class: 'grow' }, h('strong', {}, '🔊 Sounds')),
    toggle(s.sounds, (on) => { setSoundEnabled(on); commit((st) => { st.settings.sounds = on; }, { reschedule: false }); }, 'Sounds'))));

  // Backup
  const area = h('textarea', { class: 'input', 'aria-label': 'Backup text', placeholder: 'Paste a backup here to restore it' });
  add(out, h('div', { class: 'card stack' },
    h('h2', {}, '💾 Backup'),
    h('p', { class: 'muted small' }, 'Ratings and plans live only on this device. Copy a backup and keep it somewhere safe (like an email to yourself), especially before reinstalling the app.'),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn small', onClick: async () => {
        const text = exportState(state);
        area.value = text;
        try { await navigator.clipboard.writeText(text); toast('Backup copied 📋'); } catch { toast('Backup is in the box below. Select and copy it.'); }
      } }, '📋 Copy backup'),
      h('button', { class: 'btn small ghost', onClick: () => restoreBackup(area.value) }, '♻️ Restore')),
    area));

  add(out, h('div', { class: 'card stack' },
    h('h2', {}, '🧹 Start over'),
    h('button', { class: 'btn small danger', onClick: () => {
      if (!confirm('Delete all ratings, plans and settings on this device?')) return;
      state = defaultState();
      saveState(state);
      ui.onboardStep = 0;
      ui.tab = 'today';
      history.replaceState(null, '', '#today');
      render();
    } }, 'Reset LunchPack')));

  add(out, h('p', { class: 'center muted tiny' }, 'LunchPack · fonts: Fredoka & Nunito (SIL Open Font License)'));
  return out;
}

/* ============================================================
 * Modals
 * ============================================================ */
function renderModal() {
  const root = document.getElementById('modal-root');
  const m = ui.modal;
  document.body.style.overflow = m ? 'hidden' : '';
  if (!m) {
    fill(root);
    return;
  }
  if (m.type === 'reveal') {
    fill(root, revealOverlay(m.monday));
    return;
  }
  const content = m.type === 'food' ? foodModal(m.food) : m.type === 'reward' ? rewardModal(m.reward) : packModal(m.date);
  const backdrop = h('div', { class: 'modal-backdrop', onClick: (e) => { if (e.target === backdrop) closeModal(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, content));
  fill(root, backdrop);
  backdrop.querySelector('button')?.focus({ preventScroll: true });
}

function foodModal(food) {
  const current = state.ratings[food.key];
  return h('div', { class: 'stack' },
    h('div', { class: 'modal-head' }, h('h2', {}, food.name), h('button', { class: 'round-btn', 'aria-label': 'Close', onClick: closeModal }, '✕')),
    foodPic(food),
    food.line2 ? h('p', { class: 'muted' }, food.line2) : null,
    food.desc ? h('p', { class: 'muted small' }, food.desc) : null,
    h('h3', { class: 'center' }, 'Do you like it?'),
    faceButtons(food, current, {
      size: 90,
      onRate: (r) => {
        rate(food.key, r, food);
        renderModal();
        setTimeout(closeModal, 450);
      },
    }));
}

function packModal(date) {
  const entry = state.plan[date] || { choice: 'pack', pack: [] };
  const selected = new Set(entry.pack || []);
  const prev = Object.keys(state.plan).filter((k) => k < date && state.plan[k]?.choice === 'pack' && state.plan[k].pack?.length).sort().pop();
  const save = () => commit((s) => {
    s.plan[date] = { ...(s.plan[date] || { choice: 'pack', tryNew: [] }), choice: 'pack', pack: [...selected] };
  });
  const grid = h('div', { class: 'stack' });
  const draw = () => {
    fill(grid, ...PACK_CATEGORIES.map((c) => {
      const items = state.packItems.filter((i) => i.cat === c.id);
      if (!items.length) return null;
      return h('div', {},
        h('div', { class: 'label', style: { margin: '6px 0' } }, `${c.emoji} ${c.label}`),
        h('div', { class: 'pick-grid' }, items.map((i) => h('button', {
          class: 'pick', 'aria-pressed': String(selected.has(i.id)),
          onClick: () => {
            if (selected.has(i.id)) selected.delete(i.id);
            else selected.add(i.id);
            sfx.tap();
            save();
            draw();
          },
        }, h('span', { class: 'em', 'aria-hidden': 'true' }, i.emoji), i.name))));
    }).filter(Boolean));
  };
  draw();
  return h('div', { class: 'stack' },
    h('div', { class: 'modal-head' }, h('h2', {}, `🎒 ${dayName(date)}’s lunchbox`), h('button', { class: 'round-btn', 'aria-label': 'Close', onClick: closeModal }, '✕')),
    prev && !selected.size ? h('button', { class: 'btn small ghost', onClick: () => {
      for (const id of state.plan[prev].pack) selected.add(id);
      save();
      draw();
    } }, `↺ Same as ${dayName(prev)}`) : null,
    grid,
    h('button', { class: 'btn pack big block', onClick: () => {
      sfx.pack();
      closeModal();
      maybeCelebrateComplete(date, false);
    } }, 'Done ✓'));
}

function rewardModal(reward) {
  const bal = starBalance(state.stars);
  return h('div', { class: 'stack center' },
    h('div', { class: 'modal-head' }, h('h2', {}, 'Get this reward?'), h('button', { class: 'round-btn', 'aria-label': 'Close', onClick: closeModal }, '✕')),
    h('div', { class: 'reward-big', 'aria-hidden': 'true' }, reward.emoji),
    h('h2', {}, reward.name),
    h('p', { class: 'muted' }, `It costs ⭐ ${reward.cost}. You’ll have ⭐ ${bal - reward.cost} left.`),
    h('button', { class: 'btn yellow big block', onClick: () => {
      const res = spendStars(state.stars, reward, todayKey());
      if (!res.ok) { sfx.oops(); toast('Not enough stars yet!'); closeModal(); return; }
      commit((st) => { st.stars = res.ledger; });
      closeModal();
      sfx.fanfare();
      confetti({ count: 160 });
      setTimeout(() => toast(`Show a grown-up to get ${reward.emoji} ${reward.name}! 🎁`), 300);
    } }, 'Yes, get it! 🎉'),
    h('button', { class: 'linkbtn', onClick: closeModal }, 'Not now'));
}

function revealOverlay(monday) {
  const summary = weekSummary({ mondayKey: monday, menu: menu(), ratings: state.ratings, backups: backups(), plan: state.plan });
  const name = state.settings.kidName;
  const cards = summary.days.map((d) => {
    let back;
    if (d.suggestion.status === 'noschool') back = h('div', { class: 'side back noschool' }, h('div', { class: 'dn' }, shortDayName(d.date)), h('div', { class: 'big' }, '🎉'), h('div', { class: 'what' }, 'No school'));
    else if (d.choice === 'school') {
      const food = schoolMeal(d, menu()?.days?.[d.date]);
      back = h('div', { class: 'side back school' }, h('div', { class: 'dn' }, shortDayName(d.date)), h('div', { class: 'big' }, foodEmoji(food?.name)), h('div', { class: 'what' }, food?.name || 'School lunch'));
    } else {
      const items = lunchboxSummary(d.entry);
      back = h('div', { class: 'side back pack' }, h('div', { class: 'dn' }, shortDayName(d.date)), h('div', { class: 'big' }, '🎒'), h('div', { class: 'what' }, items.length ? items.map((i) => i.emoji).join(' ') : 'Lunchbox'));
    }
    return h('div', { class: 'rcard' }, h('div', { class: 'side front' }, '❓'), back);
  });
  const sumEl = h('div', { class: 'summary' },
    h('span', {}, `🏫 ${summary.counts.school} school lunch${summary.counts.school === 1 ? '' : 'es'}`), ' · ',
    h('span', {}, `🎒 ${summary.counts.pack} lunchbox${summary.counts.pack === 1 ? '' : 'es'}`));
  const closeBtn = h('button', { class: 'btn yellow big', style: { opacity: 0 }, onClick: closeModal }, 'Yay! 🎉');
  const el = h('div', { class: 'reveal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Week reveal' },
    h('h1', {}, name ? `${name}’s lunch week!` : 'Your lunch week!'),
    h('div', { class: 'reveal-cards' }, cards),
    sumEl, closeBtn);

  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const step = reduced ? 0 : 650;
  cards.forEach((c, i) => setTimeout(() => { c.classList.add('flipped'); sfx.flip(); }, 600 + i * step));
  setTimeout(() => {
    let earned = null;
    commit((s) => {
      s.revealed[monday] = true;
      if (!s.settings.starsOn) return;
      const res = earnWeek(s.stars, { week: monday, date: todayKey() }, s.settings.starsPerWeek);
      s.stars = res.ledger;
      earned = res.entry;
    }, { reschedule: false, rerender: false });
    if (earned) add(sumEl, h('div', { class: 'earned' }, `+${earned.n} ⭐ for planning your week!`));
    sumEl.classList.add('show');
    closeBtn.style.opacity = 1;
    confetti({ count: 180 });
    sfx.fanfare();
  }, 600 + cards.length * step + 300);
  return el;
}

/* ============================================================
 * Render
 * ============================================================ */
function render() {
  const main = document.getElementById('main');
  const y = window.scrollY;
  renderTopbar();
  renderTabs();
  let view;
  if (ui.tab === 'rewards' && !starsOn()) ui.tab = 'today';
  if (inSetup()) view = viewOnboarding();
  else {
    view = ({ today: viewToday, plan: viewPlan, rate: viewRate, box: viewBox, grownups: viewGrownups, rewards: viewRewards }[ui.tab] || viewToday)();
  }
  fill(main, view);
  window.scrollTo(0, y);
}

/* ============================================================
 * Boot
 * ============================================================ */
function boot() {
  const tab = (location.hash || '').slice(1);
  if (isRoute(tab)) ui.tab = tab;
  if (ui.tab !== 'today') {
    // Make the Android back button return to Today first.
    history.replaceState({ lp: 'tab' }, '', '#today');
    history.pushState({ lp: 'tab' }, '', `#${ui.tab}`);
  }
  render();
  refreshMenu();
  scheduleNativeSync();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      refreshMenu();
      scheduleNativeSync();
      render();
    }
  });
}

boot();
