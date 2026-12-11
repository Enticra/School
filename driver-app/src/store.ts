import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

/** One GPS reading, in the shape the server's sendLocation expects. */
export interface Fix { lat: number; lng: number; at: string; accuracy?: number; speed?: number }

/** The trip this phone is running, kept on the phone so the background task can find it. */
export interface ActiveTrip { id: string; routeName: string; bus: string; direction: 'to_school' | 'from_school' }

/** What the background task last managed, shown on the trip screen. */
export interface TripStatus { sentAt: string | null; lastFixAt: string | null; queued: number; error: string | null; ended: boolean; signedOut: boolean; view: unknown }

const TOKEN = 'enticra.token';
const TRIP = 'enticra.trip';
const QUEUE = 'enticra.queue';
const STATUS = 'enticra.status';
/** Readings kept while there is no internet (about 50 minutes at one every 5 seconds). */
const MAX_QUEUE = 600;

export const token = {
  get: () => SecureStore.getItemAsync(TOKEN),
  set: (t: string) => SecureStore.setItemAsync(TOKEN, t),
  clear: () => SecureStore.deleteItemAsync(TOKEN),
};

async function getJson<T>(key: string, fallback: T): Promise<T> {
  try { const raw = await AsyncStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : fallback; } catch { return fallback; }
}

export const trip = {
  get: () => getJson<ActiveTrip | null>(TRIP, null),
  set: (t: ActiveTrip) => AsyncStorage.setItem(TRIP, JSON.stringify(t)),
  clear: async () => { await AsyncStorage.multiRemove([TRIP, QUEUE, STATUS]); },
};

export const queue = {
  get: () => getJson<Fix[]>(QUEUE, []),
  async add(fixes: Fix[]) { const q = [...(await queue.get()), ...fixes]; const kept = q.slice(-MAX_QUEUE); await AsyncStorage.setItem(QUEUE, JSON.stringify(kept)); return kept; },
  /** Removes the first `n` readings once the server has them. */
  async drop(n: number) { const q = (await queue.get()).slice(n); await AsyncStorage.setItem(QUEUE, JSON.stringify(q)); return q; },
};

const emptyStatus: TripStatus = { sentAt: null, lastFixAt: null, queued: 0, error: null, ended: false, signedOut: false, view: null };
export const status = {
  get: () => getJson<TripStatus>(STATUS, emptyStatus),
  async patch(p: Partial<TripStatus>) { const s = { ...(await status.get()), ...p }; await AsyncStorage.setItem(STATUS, JSON.stringify(s)); return s; },
};
