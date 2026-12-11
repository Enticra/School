/**
 * The Enticra School server. The app talks to the API directly (no browser, so no CORS).
 * Change this if the Render service address changes (keep it the same as vercel.json's rewrite).
 */
export const API_BASE = 'https://enticra-school-api.onrender.com';

/** The background task's name (Android remembers it between app starts). */
export const LOCATION_TASK = 'enticra-bus-location';

/** How often the phone reports its position, in milliseconds. */
export const LOCATION_EVERY_MS = 5000;
