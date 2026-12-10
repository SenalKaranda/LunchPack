# 🎒 LunchPack

School lunch or packed lunch? LunchPack pulls your school's menu from **MealViewer**, lets your kid rate
each food 😍 🙂 🤢, and plans the week with them: loved specials → school lunch, disliked → lunchbox,
"okay" or brand-new foods → the kid decides. Pack days get a lunchbox picker and a shopping list,
and the Android app sends reminders and has a home-screen widget.

- **Kid-first UI:** big pictures, emoji faces, a week "reveal" with confetti and sounds, and a 🌟 try-it challenge for new foods.
- **Stars & rewards (optional, off by default):** trying a new food (and planning a whole week) earns ⭐ stars; your kid spends them on rewards *you* set, with your prices.
- **Calendar:** week, month and 3-month views, coloured by school lunch / lunchbox / still to choose / no school.
- **Break-aware:** holidays and breaks come from the menu ("Winter Break · back to school Tue Jan 5") and show on Today, the calendar and the widget. Reminders say "no school tomorrow" and "back to school tomorrow", and skip planning nudges for weeks off.
- **Grown-up-only foods:** some menus list entrées only adults can get (often a chef salad). Hide them and LunchPack never shows or suggests them.
- **Every-day foods:** foods served almost daily (like cheese pizza) are auto-detected. They only make a day a school-lunch day if your kid spends one of a limited number of weekly 🍕 passes.
- **Home-screen widget (Android):** "Today · School lunch: Beef Soft Taco 🌮" right on the home screen, in the app's colours.
- **Private by design:** no accounts, no server. The school is entered in the app and stored on the device, never in this repo. The only network traffic is fetching the menu (and food photos) from MealViewer.

> MealViewer's menu data is public but **unofficial**: LunchPack isn't made by MealViewer or your school,
> and if MealViewer changes its API, menu loading can break. Allergen data is deliberately not used.

---

## Try it in a browser (Cloudflare Pages)

The web app is plain HTML/JS in `www/` and has no build step.

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → pick this repo.
2. Settings:
   - **Production branch:** the branch you want live (e.g. `main`)
   - **Framework preset:** None
   - **Build command:** `exit 0`
   - **Build output directory:** `www`
3. Optional env var: `SKIP_DEPENDENCY_INSTALL` = `1` (skips installing the Android tooling the site doesn't need).

Open the site, paste your school's MealViewer link (find it at <https://schools.mealviewer.com>), and go.
In a browser, data lives in that browser only, and reminders are off (browsers can't schedule them reliably).

## Install on the Android tablet (Family Link)

The Android app is the same web app wrapped with [Capacitor](https://capacitorjs.com), plus reminders.
Because a Family Link tablet can't open the browser, install the APK directly:

1. **Get the APK.** Download `LunchPack.apk` from the repo's **Releases** page, or from the latest
   **Actions → "Test & build Android APK"** run (the *LunchPack-apk* artifact is a zip; unzip it).
2. **Allow the install (parent's phone).** Family Link app → your kid → their tablet →
   **Settings / App permissions** → turn on **Apps from unknown sources**. (Menu names differ a little between Family Link versions.)
3. **Move the APK to the tablet:** USB cable, Quick Share, or Google Drive.
4. **On the tablet:** open the APK with *Files*. If asked, allow *Files* to "install unknown apps", then tap **Install**.
5. Open LunchPack. **Grown-ups go first** (about 2 minutes): paste the school's MealViewer link, hide any
   grown-up-only foods, check the every-day foods and weekly passes, and turn on reminders (Android asks *you* to allow notifications).
   Then hand the tablet over: your kid picks a name and a buddy and starts rating foods.
   Reinstalling? The first screen can restore a backup instead.
6. Optional: turn **Apps from unknown sources** back off in Family Link.

**Updating:** install the newer APK the same way. It installs over the old one and keeps all data,
*as long as both are signed with the same key* (see Signing). Before big changes, use
**Grown-ups → Backup → Copy backup** and keep the text somewhere safe.

## Signing (do this once)

Android only lets an update install over the old app if both APKs are signed with the **same key**.
Uninstalling to switch keys deletes your kid's ratings and plans.

Add these **repository secrets** (GitHub → Settings → Secrets and variables → Actions → New repository secret):

| Secret | Value |
| --- | --- |
| `LUNCHPACK_KEYSTORE_BASE64` | contents of `lunchpack-release.jks.base64.txt` |
| `LUNCHPACK_KEYSTORE_PASSWORD` | `storePassword` from `keystore.properties` |
| `LUNCHPACK_KEY_ALIAS` | `lunchpack` |
| `LUNCHPACK_KEY_PASSWORD` | `keyPassword` from `keystore.properties` |

To make your own key instead:

```bash
keytool -genkeypair -keystore lunchpack-release.jks -storetype PKCS12 -alias lunchpack -keyalg RSA -keysize 4096 -validity 10950
```

```bash
base64 -w0 lunchpack-release.jks > lunchpack-release.jks.base64.txt
```

**Back up the `.jks` file and its password somewhere safe** (password manager). Never commit it: this repo is public.
Without the secrets, CI still builds a *debug* APK, which cannot update a release-signed install.

**Release a version:** push a tag like `v1.0.1`. CI builds the signed APK and attaches it to a GitHub Release.

## How LunchPack decides

| The day's special entrée(s) | Suggestion |
| --- | --- |
| Any rated 😍 | 🏫 School lunch (auto) |
| Any not rated yet | 🤔 Kid decides: 🌟 *Try it!* or 🎒 Pack |
| Best is 🙂 | 🤔 Kid decides |
| All 🤢 | 🎒 Pack (auto). If an every-day food is liked, the kid can spend a 🍕 pass instead |

Auto choices can always be changed. After a *Try it!* day, the app asks "How was it?" and counts it as a brave-taster ⭐.
Grown-ups can adjust which foods count as "every day" and how many passes there are per week (0–5).
Hidden grown-up-only foods are left out before any of this runs. A day with nothing left for kids is a pack day.

## Stars & rewards

**Off by default.** Turn it on in **Grown-ups → ⭐ Stars & rewards**. While it's off there's no star counter and no rewards screen,
and nothing is earned. The 🌟 try-it challenge still works as before. When you turn it on, foods already tried count straight away
(once each, at the current value).

| Earns stars | Default | Set in Grown-ups |
| --- | --- | --- |
| 🌟 Trying a new food (after answering "How was it?") | 3 per food, once per food | 0–10 (0 = off) |
| 📅 Planning a whole week (paid at the week reveal) | 1 per week | 0–10 (0 = off) |

The kid spends stars on the rewards list (default: pick the family game, choose movie night, a later bedtime, a park trip).
Grown-ups add, rename, re-price or delete rewards. They also see **Rewards to hand over**, mark each one *Given*, or *Undo* to refund it.
They can add or take away stars. Stars are kept as a history, so changing a price or a star value never rewrites stars already earned.

Why it rewards *trying*, and why the defaults aren't food: in a school-based study, small non-food rewards for tasting a disliked
vegetable raised how much kids liked and ate it, without making them like it less
([Cooke et al. 2011, *Psychological Science*](https://doi.org/10.1177/0956797610394662);
[plain-English summary](https://www.bps.org.uk/research-digest/bribing-kids-eat-their-greens-really-does-work)).
LunchPack never pays for eating amounts or for picking school lunch.

## Breaks and holidays

MealViewer marks each day off ("Winter Break: No School", "Staff Work Day - No School"). LunchPack groups days off in a row
(weekends included) into one break, names it by its most common label, and finds the first school day after it.

- **Today and the widget:** "❄️ No school! Winter Break · Back to school Tue Jan 5 (in 15 days)". A card warns two weeks ahead.
- **Reminders** (Grown-ups → Reminders → *Days off*, sent at the pack-day time): "No school tomorrow" the evening before any day off;
  "Back to school tomorrow" (with what lunch is) after a break of 3+ days. The weekly planning nudge is skipped when the coming week has no school.
- **Calendar:** days off in blue, plus a list of the breaks ahead.

The app downloads menus from last week to the end of the month after next (about 160 KB compressed), so the 3-month calendar is only
as complete as the school's published menu.

## Home-screen widget

Add it: long-press an empty spot on the home screen → **Widgets** → **LunchPack** → drag **Today's lunch** onto the screen.
It resizes from 2×2 up; text and layout adapt to the size.

What it shows: today's answer (school lunch with the food, pack lunch with the lunchbox, "Time to choose!", or no school).
After 3pm it shows tomorrow; on Fridays after 3pm and at weekends, Monday. Tapping it opens LunchPack on Today.

How it stays current:

- The widget never fetches anything. Each time LunchPack is opened or changed, the app hands it the next ~6 weeks of answers
  (`www/js/widget.js` → `LunchWidgetPlugin` → `TodayLunchWidget`).
- It redraws itself at 3pm and midnight with an alarm that never wakes the tablet: if the tablet is asleep then, the widget updates
  shortly after it wakes. An hourly refresh is the backup.
- Changes made in the app show up on the widget straight away. If the app isn't opened for about 6 weeks, the widget runs out of
  menu and says "No menu yet · Open LunchPack to check".

Tested: the day-picking rules and size steps have unit tests (`android/app/src/test`); every state was rendered at phone and tablet
sizes during development (Robolectric) to check nothing is cut off. It has not yet been checked on every launcher; if a size looks
wrong on yours, resize the widget.

## Development

Requirements: Node 24+. For Android: JDK 21 and the Android SDK.

```bash
npm install
```

```bash
npm test
```

```bash
npm run serve
```

Then open <http://localhost:5173>. Add `?today=2026-12-09` to pretend it's another day.

Android:

```bash
npm run android:sync
```

```bash
cd android && ./gradlew assembleRelease
```

Widget unit tests (Java):

```bash
cd android && ./gradlew testDebugUnitTest
```

For a locally signed build, create `android/keystore.properties` (git-ignored):

```properties
storeFile=/absolute/path/to/lunchpack-release.jks
storePassword=...
keyAlias=lunchpack
keyPassword=...
```

### Layout

```
www/                 the app (no bundler)
  js/menu.js         MealViewer fetch + normalize (pure)
  js/engine.js       decision logic: suggestions, passes, week summary, hidden foods (pure)
  js/breaks.js       breaks and holidays from the menu's no-school days (pure)
  js/stars.js        star ledger: earning, spending, rewards to hand over (pure)
  js/reminders.js    which notifications to schedule (pure)
  js/notify.js       Android notifications via Capacitor LocalNotifications
  js/widget.js       home-screen widget snapshot (pure) + hand-off to Android
  js/labels.js       words/emoji shared by the screens, reminders and widget
  js/native.js       finds Capacitor plugins (null in a browser)
  js/store.js        on-device state, backup/restore
  js/app.js          UI
  vendor/capacitor.js  Capacitor runtime (npm run vendor)
android/             Capacitor Android project
  app/src/main/java/.../TodayLunchWidget.java   the widget (RemoteViews)
  app/src/main/java/.../LunchWidgetData.java    which day to show (plain Java, unit-tested)
  app/src/main/java/.../LunchWidgetPlugin.java  JS -> widget hand-off
test/                node:test unit tests + anonymized real menu fixture
```

Fonts: [Fredoka](https://github.com/hafontia/Fredoka-One) and [Nunito](https://github.com/googlefonts/nunito), SIL Open Font License.
