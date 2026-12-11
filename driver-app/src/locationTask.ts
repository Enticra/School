import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { api, ApiError } from './api';
import { LOCATION_EVERY_MS, LOCATION_TASK } from './config';
import { queue, status, trip, type Fix } from './store';

let sending = false;

/** Sends every reading waiting on the phone. Called by the background task and by the trip screen. */
export async function flush(): Promise<void> {
  if (sending) return;
  sending = true;
  try {
    const t = await trip.get();
    if (!t) return;
    const pending = await queue.get();
    if (!pending.length) return;
    const batch = pending.slice(0, 200);
    try {
      const view = await api.sendLocation(t.id, batch);
      const left = await queue.drop(batch.length);
      await status.patch({ sentAt: new Date().toISOString(), queued: left.length, error: null, view, ended: view.ended, signedOut: false });
      if (view.ended) await stopTracking();
    } catch (e) {
      const err = e as ApiError;
      // 401: the server forgot the sign-in (it restarted). Readings stay on the phone until the driver signs in again.
      await status.patch({ queued: pending.length, error: err.message, signedOut: err.status === 401 });
      if (err.status === 404) await stopTracking(); // the trip no longer exists
    }
  } finally { sending = false; }
}

/** Starts sending the bus location, also with the screen locked, with a notification while it runs. */
export async function startTracking(): Promise<void> {
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: LOCATION_EVERY_MS,
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    activityType: Location.ActivityType.AutomotiveNavigation,
    foregroundService: {
      notificationTitle: 'Bus trip running',
      notificationBody: 'Parents can see the bus. Tap End trip in the app at the last stop.',
      notificationColor: '#1B3A6B',
      killServiceOnDestroy: false,
    },
  });
}

export async function stopTracking(): Promise<void> {
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const fixes: Fix[] = data.locations.map((l) => ({
    lat: l.coords.latitude,
    lng: l.coords.longitude,
    at: new Date(l.timestamp).toISOString(),
    accuracy: l.coords.accuracy ?? undefined,
    speed: l.coords.speed != null && l.coords.speed >= 0 ? l.coords.speed : undefined,
  }));
  const q = await queue.add(fixes);
  await status.patch({ lastFixAt: fixes[fixes.length - 1].at, queued: q.length });
  await flush();
});
