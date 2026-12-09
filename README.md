# 🎒 LunchPack

School lunch or packed lunch? LunchPack pulls your school's menu from **MealViewer**, lets your kid rate
each food 😍 🙂 🤢, and plans the week with them: loved specials → school lunch, disliked → lunchbox,
"okay" or brand-new foods → the kid decides. Pack days get a lunchbox picker and a shopping list,
and the Android app sends reminders.

- **Kid-first UI:** big pictures, emoji faces, a week "reveal" with confetti and sounds, and a 🌟 try-it challenge for new foods.
- **Every-day foods:** foods served almost daily (like cheese pizza) are auto-detected. They only make a day a school-lunch day if your kid spends one of a limited number of weekly 🍕 passes.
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
5. Open LunchPack, set it up, and allow notifications when asked (needed for reminders).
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
  js/engine.js       decision logic: suggestions, passes, week summary (pure)
  js/reminders.js    which notifications to schedule (pure)
  js/notify.js       Android notifications via Capacitor LocalNotifications
  js/store.js        on-device state, backup/restore
  js/app.js          UI
  vendor/capacitor.js  Capacitor runtime (npm run vendor)
android/             Capacitor Android project
test/                node:test unit tests + anonymized real menu fixture
```

Fonts: [Fredoka](https://github.com/hafontia/Fredoka-One) and [Nunito](https://github.com/googlefonts/nunito), SIL Open Font License.
