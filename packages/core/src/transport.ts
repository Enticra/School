// School bus tracking: the maths that turns the driver's GPS readings into
// "stops crossed", "next stop" and "arrives in 6 minutes". Pure functions, no data access.

import type { BusFix, BusRoute, BusStop, BusTrip } from './types';

/** Within this distance of a stop, the bus has reached it. */
export const ARRIVE_METRES = 120;
/** Readings less accurate than this are shown on the map but never mark a stop as crossed. */
export const MAX_ACCURACY_METRES = 150;
/** Shown as "last updated at" once the newest reading is older than this. */
export const STALE_SECONDS = 60;
/** A trip with no reading for this long is treated as ended (the driver forgot to end it and the phone is off). */
export const ABANDON_HOURS = 3;
/** Parents are told the bus is near when it is this many minutes from their stop. */
export const NEAR_MINUTES = 5;

/** Roads are not straight: distance on the road is about this much more than in a straight line. */
const ROAD_FACTOR = 1.35;
/** Average city school-bus speed when the phone gives none, in metres a second (about 20 km/h). */
const DEFAULT_SPEED = 5.5;
/** Time spent at each stop on the way. */
const DWELL_SECONDS = 40;

/** Straight-line distance in metres between two points on Earth. */
export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const hasPoint = (s: BusStop): s is BusStop & { lat: number; lng: number } => typeof s.lat === 'number' && typeof s.lng === 'number';

/** Stops in the order this trip visits them. */
export function tripStops(route: Pick<BusRoute, 'stops'>, direction: BusTrip['direction']): BusStop[] {
  return direction === 'to_school' ? route.stops : [...route.stops].reverse();
}

/** A reading the server can trust: a real place on Earth with a sane time. */
export function validFix(f: unknown, now: Date): BusFix | null {
  if (!f || typeof f !== 'object') return null;
  const x = f as Record<string, unknown>;
  const lat = Number(x.lat), lng = Number(x.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
  const at = x.at ? new Date(String(x.at)) : now;
  if (Number.isNaN(at.getTime())) return null;
  // Phones with a wrong clock: never in the future, never more than 12 hours old.
  const when = at.getTime() > now.getTime() ? now : at;
  if (now.getTime() - when.getTime() > 12 * 3600_000) return null;
  const accuracy = Number(x.accuracy);
  const speed = Number(x.speed);
  return {
    lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, at: when.toISOString(),
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : undefined,
    speed: Number.isFinite(speed) && speed >= 0 && speed < 45 ? Math.round(speed * 10) / 10 : undefined,
  };
}

/**
 * Marks the stops this reading shows the bus has reached. Reaching a stop also marks every earlier
 * stop as passed (the bus does not go back), so a missed reading near one stop does not leave it open.
 * Returns the ids newly crossed.
 */
export function crossStops(stops: BusStop[], crossed: Record<string, string>, fix: BusFix): string[] {
  if (fix.accuracy !== undefined && fix.accuracy > MAX_ACCURACY_METRES) return [];
  const start = stops.findIndex((s) => !crossed[s.id]);
  if (start < 0) return [];
  let reached = -1;
  for (let i = start; i < stops.length; i++) {
    const s = stops[i];
    if (hasPoint(s) && metres(fix, s) <= ARRIVE_METRES) { reached = i; break; }
  }
  if (reached < 0) return [];
  const out: string[] = [];
  for (let i = start; i <= reached; i++) if (!crossed[stops[i].id]) { crossed[stops[i].id] = fix.at; out.push(stops[i].id); }
  return out;
}

export interface StopEta { stopId: string; minutes: number | null }

/**
 * Minutes until the bus reaches each stop it has not crossed yet. Distance runs from the bus to the
 * next stop, then stop to stop, times a road factor; speed is the phone's recent speed (kept within
 * city limits) or 20 km/h. Stops without a map position get null, and so do the stops after them
 * until the next one that has a position.
 */
export function etas(stops: BusStop[], crossed: Record<string, string>, fix: BusFix | undefined): StopEta[] {
  const ahead = stops.filter((s) => !crossed[s.id]);
  if (!fix) return ahead.map((s) => ({ stopId: s.id, minutes: null }));
  const speed = fix.speed !== undefined && fix.speed > 2 ? Math.min(Math.max(fix.speed, 3.5), 11) : DEFAULT_SPEED;
  let from: { lat: number; lng: number } | null = fix;
  let seconds = 0;
  let stopsOnWay = 0;
  return ahead.map((s) => {
    if (!hasPoint(s) || !from) { from = hasPoint(s) ? s : null; return { stopId: s.id, minutes: null }; }
    seconds += (metres(from, s) * ROAD_FACTOR) / speed + stopsOnWay * DWELL_SECONDS;
    stopsOnWay = 1;
    from = s;
    return { stopId: s.id, minutes: Math.max(0, Math.round(seconds / 60)) };
  });
}

/** Seconds since the newest reading (Infinity when there is none). */
export function ageSeconds(fix: BusFix | undefined, now: Date): number {
  return fix ? Math.max(0, (now.getTime() - new Date(fix.at).getTime()) / 1000) : Infinity;
}
