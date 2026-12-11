# School bus live tracking

Parents see where their child's bus is, which stops it has crossed, and when it reaches their
stop. The driver's phone is the GPS: no device to buy.

## Who does what

| Person | Where | What they do |
|---|---|---|
| Principal (office) | Transport and gate | Adds buses, drivers and backup drivers, routes and stops, and which students get on at each stop. Sees today's trips live. Changes a day's bus or driver (backup driver, breakdown, combined buses). Ends a trip a driver forgot. |
| Driver | Signs in with their mobile and SMS code | Picks the route, taps **Start morning trip** or **Start afternoon trip**, keeps the page open, taps **End trip**. Sees nothing else in the school system. |
| Parent | School bus | Live map, stops crossed, "about 6 minutes to R.S. Puram", "Last updated at 7:25" when the signal drops, change notices for their route only, and an All routes list. Can turn on phone alerts. |
| Teacher | Bus routes | All routes list. |

## How it works

1. The driver taps Start. The phone sends its location every 5 seconds to the API
   (`sendLocation`). With no internet, readings wait on the phone and go together later.
2. The server marks a stop crossed when the bus comes within 120 m of it (or reaches a later stop),
   and works out arrival times from the distance along the stops and the bus's speed.
3. Parents' pages refresh every 5 seconds while the bus is running.
4. Parents of a stop get one alert when the bus is about 5 minutes away (if they turned alerts on).
5. The trip ends when the driver taps End, or by itself at the last stop, or after 3 hours with no
   location.

Stops are kept in morning order with the school last; the afternoon trip runs them in reverse.
A student belongs to one stop in the school.

## The website limit, and the Android app

A web page stops sending location when the phone's screen locks or the driver switches app. The
driver page keeps the screen awake where the phone allows it, warns when location stopped, and
parents see "Last updated at" so nobody is misled. For the pilot: phone mounted, charging, screen
on, page open. The Android driver app in `driver-app/` sends location in the background (screen
locked, other apps open) using the same `startTrip`, `sendLocation` and `endTrip` calls, so nothing
else changes. How to build and install it: `driver-app/README.md`.

## Settings (Render dashboard, Environment)

| Setting | What it is |
|---|---|
| `GOOGLE_MAPS_KEY` | Maps JavaScript API key. Without it the pages draw a plain map of the stops and bus. |
| `GOOGLE_MAP_ID` | Optional Map ID (Google Cloud, Map Management). Without it Google's demo map style is used. |
| `PUSH_PUBLIC_KEY`, `PUSH_PRIVATE_KEY` | Phone alerts. Make the pair once: `npx web-push generate-vapid-keys`. |
| `PUSH_CONTACT` | `mailto:` address push services can contact, e.g. `mailto:office@school.in`. |

### Google Maps, one time

1. Google Cloud Console: create a project for the school and add a billing account (needed even for
   the free 70,000 map loads a month).
2. Enable **Maps JavaScript API**.
3. Create an API key. Restrict it: **Websites** = your Vercel address (e.g. `https://your-app.vercel.app/*`),
   **API** = Maps JavaScript API only.
4. Optional: create a Map ID (JavaScript, vector).
5. Set a **budget alert** and a **daily quota** on the Maps JavaScript API (an alert alone does not stop charges).
6. Put the key in `GOOGLE_MAPS_KEY` on Render.

The map runs in its own small page, `/map.html`, which has the security rules Google needs
(`MAP_CSP` in `apps/api/src/app.ts` and the `/map.html` rule in `vercel.json`; keep them the same).
The rest of the site keeps its strict rules.

### Phone alerts

Work in Chrome on Android and on computers. On iPhone (iOS 16.4+) only after the parent adds the
site to the home screen and opens it from there; the bus page explains this. Parents still see
changes on the bus page without alerts.

## Before real use

- The API must not sleep: Render's free plan sleeps after 15 minutes and would miss locations.
  Move `enticra-school-api` to an always-on paid plan before the pilot.
- Test with the screen locked, in weak network areas, and the backup driver signing in.
- School approval and parents' consent for location tracking. Each parent sees only their own
  child's bus; drivers see no student data.
