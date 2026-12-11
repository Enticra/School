# Enticra Driver (Android app for school bus drivers)

The driver signs in with the mobile number the school office added (same SMS code as the website),
picks the route and taps **Start morning trip** or **Start afternoon trip**. The phone sends the bus
location to the school server every 5 seconds, **also when the screen is locked or another app is
open**, until the driver taps **End trip** or the bus reaches the last stop. A notification shows
while a trip is running. With no internet, locations wait on the phone and are sent later.

It uses the same server as the website (`startTrip`, `sendLocation`, `endTrip`; see
`docs/bus-tracking.md`), so parents and the office see nothing different. Drivers can still use the
website's Bus trip page; this app just keeps going in the background.

This folder is a separate Expo (React Native) project, not part of the website's npm workspaces,
so it never slows down the website or API builds.

## Settings

- `src/config.ts`: `API_BASE`, the Render API address. Keep it the same as `vercel.json`'s rewrite.
- `app.json`: app name, Android package `com.enticra.driver`, location permission texts.

## Build an APK to install on drivers' phones

Needs a free Expo account (expo.dev). From this folder:

```bash
npm install
npx eas-cli@latest login
npx eas-cli@latest build --platform android --profile preview
```

EAS builds in the cloud and gives a link to the `.apk`. Open the link on each driver's phone and
install it (Android asks to allow installing from the browser once). No Play Store needed for
school-owned or drivers' own phones.

To publish on Google Play instead: `--profile production` makes an `.aab`; upload it in the Play
Console (one-time developer fee). Google asks for a background-location declaration and a short
video showing why: the app shares the school bus location with parents during a trip.

## On the phone, once

1. Allow location **all the time** when asked (the app explains first).
2. Settings > Apps > Enticra Driver > Battery: **Unrestricted** (or "Don't optimise"). Some phones
   (Xiaomi, Oppo, Vivo, Realme) also need **Autostart** on, or they stop background apps.
3. Keep mobile data on and the phone charging.

## Try it while developing

```bash
npx expo run:android   # needs Android Studio, or use an EAS development build
```

Expo Go cannot run background location; use a build.
