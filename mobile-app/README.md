# Enticra School (phone app for teachers, parents and students)

An Expo (React Native) app that signs in with the same mobile number and SMS code as the website and
uses the same server (`apps/api`), so everything stays in step with the website.

- **Teachers and principals:** take attendance for their class (P / Absent / Late, "All present",
  earlier days) and set homework. Only the class advisor (or the principal) can save a class's
  attendance, the same rule as the website. Saving today's attendance or new homework tells parents
  the same way the website does (WhatsApp consent and quiet hours apply).
- **Parents and students:** attendance %, today's mark, recent absences, test results, homework,
  and (parents) the school's messages. Parents with more than one child switch between them at the top.
- **School bus:** parents and students see their child's bus live on a map (Google Maps on Android,
  Apple Maps on iPhone), the stops crossed, minutes to their stop and change notices, plus all routes.
  The principal sees every route's trip today and can open each on the map; teachers see all routes.
- **Bus drivers** can run a trip from this app while it stays open on screen (good for testing in
  Expo Go). For trips with the screen locked, install the Enticra Driver app (`driver-app/`).

This folder is a separate project, not part of the website's npm workspaces, so it never slows down
the website or API builds.

## Open it on your phone (Expo Go)

1. Install **Expo Go** from the Play Store or App Store.
2. In GitHub, open **Actions > Mobile app**, then the latest green run. Its summary shows a QR code.
3. Android: open Expo Go and tap **Scan QR code**. iPhone: scan with the Camera app.
   On iPhone, sign in to Expo Go with the same Expo account that owns the project.
4. Sign in with a mobile number the school has (sample school: code `123456` while `DEMO_LOGIN` is on).

Every push to `main` that changes `mobile-app/` publishes a new version to the `preview` channel;
the same QR code opens the newest one (close and reopen Expo Go to pick it up). To publish without a
code change: **Actions > Mobile app > Run workflow**.

The workflow needs the `EXPO_TOKEN` repository secret (expo.dev > Account settings > Access tokens).
The first run creates the `enticra-school` project in that Expo account.

## Settings

- `src/config.ts`: `API_BASE`, the Render API address. Keep it the same as `vercel.json`'s rewrite.
- `app.json`: app name, `com.enticra.school` package id, icons.
  `runtimeVersion` is `exposdk:58.0.0` so updates open in Expo Go for SDK 58. When the app moves to a
  new Expo SDK, change it to match (for example `exposdk:59.0.0`), and keep it in step with installed builds.

## Develop

```bash
cd mobile-app
npm install
npx expo start        # scan the QR in the terminal with Expo Go (phone and computer on the same Wi-Fi)
npm run typecheck
```

## Install as a real app (later)

Before an Android build, add a Google Maps Android API key at `android.config.googleMaps.apiKey`
in `app.json` (Expo Go needs none).


Expo Go is for trying it out. For an installable app with its own icon:

```bash
npx eas-cli@latest build --platform android --profile preview      # .apk to share directly
npx eas-cli@latest build --platform android --profile production   # .aab for Google Play
```

Google Play needs a developer account (one-time US$25). The App Store needs an Apple developer
account (US$99 a year).
