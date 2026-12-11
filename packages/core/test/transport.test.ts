import { describe, expect, it, beforeEach } from 'vitest';
import { Portal, PortalError, createSeed, crossStops, etas, metres, rpcAllowed, validFix, type Db, type User } from '../src';

// Thursday 10 Dec 2026, 7:00 in the morning (local time).
let now = new Date(2026, 11, 10, 7, 0);
let db: Db;
let portal: Portal;
let pushes: { userIds: string[]; title: string; body: string }[];
const u = (id: string) => db.users.find((x) => x.id === id) as User;
const principal = () => u('u_s1_principal');
const driver = () => u('u_s1_driver');
const parent = () => u('u_s1_parent');

beforeEach(() => {
  now = new Date(2026, 11, 10, 7, 0);
  db = createSeed(now);
  pushes = [];
  portal = new Portal(db, { now: () => now, onPush: (userIds, m) => { pushes.push({ userIds, title: m.title, body: m.body }); } });
});

function expectError(fn: () => unknown, status: number) {
  try { fn(); } catch (e) { expect(e).toBeInstanceOf(PortalError); expect((e as PortalError).status).toBe(status); return; }
  throw new Error('expected an error');
}
const at = (mins: number) => { now = new Date(2026, 11, 10, 7, mins); return now.toISOString(); };
const stop = (id: string) => db.busRoutes[0].stops.find((s) => s.id === id)!;

describe('bus maths', () => {
  it('measures distance and validates readings', () => {
    expect(Math.round(metres({ lat: 11.0026, lng: 76.9536 }, { lat: 11.0089, lng: 76.9498 }))).toBeGreaterThan(700);
    expect(validFix({ lat: 0, lng: 0 }, now)).toBeNull();
    expect(validFix({ lat: 95, lng: 10 }, now)).toBeNull();
    expect(validFix({ lat: 11, lng: 76, at: new Date(now.getTime() + 3600_000).toISOString() }, now)?.at).toBe(now.toISOString());
  });
  it('marks a stop and every earlier one crossed, and ignores inaccurate readings', () => {
    const stops = createSeed(now).busRoutes[0].stops;
    const crossed: Record<string, string> = {};
    expect(crossStops(stops, crossed, { lat: stops[1].lat!, lng: stops[1].lng!, at: 'x', accuracy: 400 })).toEqual([]);
    expect(crossStops(stops, crossed, { lat: stops[1].lat!, lng: stops[1].lng!, at: 'x', accuracy: 10 })).toEqual([stops[0].id, stops[1].id]);
    const e = etas(stops, crossed, { lat: stops[1].lat!, lng: stops[1].lng!, at: 'x' });
    expect(e.map((x) => x.stopId)).toEqual([stops[2].id, stops[3].id]);
    expect(e[0].minutes!).toBeGreaterThan(0);
    expect(e[1].minutes!).toBeGreaterThan(e[0].minutes!);
  });
});

describe('drivers', () => {
  it('may only call bus trip methods over the API', () => {
    expect(rpcAllowed('driver', 'startTrip')).toBe(true);
    expect(rpcAllowed('driver', 'listStudents')).toBe(false);
    expect(rpcAllowed('driver', 'transportSetup')).toBe(false);
    expect(rpcAllowed('principal', 'listStudents')).toBe(true);
    expect(rpcAllowed('principal', 'nope')).toBe(false);
  });
  it('are added by the principal with a unique mobile, and blocked from other trips', () => {
    const d = portal.addDriver(principal(), { name: 'Mr. T. Ravi', phone: '9876500001' });
    expect(portal.userByPhone('9876500001')?.role).toBe('driver');
    expectError(() => portal.addDriver(principal(), { name: 'Someone', phone: '9840044444' }), 409);
    expectError(() => portal.addDriver(u('u_s1_maths'), { name: 'Mr. X', phone: '9876500002' }), 403);
    expectError(() => portal.startTrip(u(d.id), 'route_s1_4', 'to_school'), 403);
    expectError(() => portal.removeDriver(principal(), 'u_s1_driver'), 409); // main driver of Route 4
  });
});

describe('a morning trip', () => {
  it('tracks the bus, ticks stops, gives arrival times, alerts parents and ends itself', () => {
    const view0 = portal.myBus(parent());
    const arun = view0.find((c) => c.studentId === 'stu_cls_s1_10a_1')!;
    expect(arun.route?.name).toBe('Route 4');
    expect('trip' in arun && arun.trip).toBeNull();

    const t = portal.startTrip(driver(), 'route_s1_4', 'to_school');
    expectError(() => portal.startTrip(u('u_s1_driver2'), 'route_s1_4', 'to_school'), 409); // already running
    // Near Gandhi Park (first stop).
    let r = portal.sendLocation(driver(), t.id, [{ lat: 11.0027, lng: 76.9535, at: at(10), accuracy: 12, speed: 6 }]);
    expect(r.stops[0].crossedAt).toBeTruthy();
    expect(r.nextStopId).toBe('stop_s1_4_2');
    // Halfway to R.S. Puram: the parent's stop is a couple of minutes away, so they get one alert.
    r = portal.sendLocation(driver(), t.id, { lat: 11.0060, lng: 76.9515, at: at(14), accuracy: 10 });
    const mine = r.stops.find((s) => s.id === 'stop_s1_4_2')!;
    expect(mine.etaMinutes).toBeLessThanOrEqual(5);
    const near = pushes.filter((p) => p.title.includes('is near') && p.userIds.includes('u_s1_parent'));
    expect(near.length).toBe(1);
    portal.sendLocation(driver(), t.id, { lat: 11.0061, lng: 76.9514, at: at(15) });
    expect(pushes.filter((p) => p.title.includes('is near') && p.userIds.includes('u_s1_parent')).length).toBe(1);

    const seen = portal.myBus(parent()).find((c) => c.studentId === 'stu_cls_s1_10a_1')!;
    expect('trip' in seen && seen.trip?.position?.lat).toBe(11.0061);
    // Parents never see other children's names.
    expect(JSON.stringify(seen)).not.toContain('studentIds');

    // A minute later with no reading the parent sees "last updated".
    now = new Date(2026, 11, 10, 7, 17);
    const stale = portal.myBus(parent()).find((c) => c.studentId === 'stu_cls_s1_10a_1')!;
    expect('trip' in stale && stale.trip?.stale).toBe(true);

    // Reaching the school ends the trip.
    r = portal.sendLocation(driver(), t.id, { lat: stop('stop_s1_4_4').lat, lng: stop('stop_s1_4_4').lng, at: at(30) });
    expect(r.ended).toBe(true);
    expect(db.busTrips[0].endedBy).toBe('auto');
  });
  it('only lets the trip’s driver send its location', () => {
    const t = portal.startTrip(driver(), 'route_s1_4', 'to_school');
    expectError(() => portal.sendLocation(u('u_s1_driver2'), t.id, { lat: 11, lng: 76.9 }), 404);
    expectError(() => portal.sendLocation(parent(), t.id, { lat: 11, lng: 76.9 }), 403);
  });
});

describe('day changes', () => {
  it('give the backup driver and another bus, and tell only that route’s parents', () => {
    const today = '2026-12-10';
    const ch = portal.changeRun(principal(), { routeId: 'route_s1_4', date: today, driverId: 'u_s1_driver2', busId: 'bus_s1_9', note: 'Bus 5 is being repaired.' });
    expect(ch.lines).toEqual(['Bus: Bus 5 (TN 38 AB 1234) → Bus 9 (TN 37 EF 9012)', 'Driver: Mr. R. Selvam → Mr. K. Murugan']);
    const told = pushes.at(-1)!;
    expect(told.userIds).toContain('u_s1_parent');
    const route7Parents = db.users.filter((x) => x.role === 'parent' && x.studentIds?.some((id) => db.busRoutes[1].stops.some((s) => s.studentIds.includes(id)))).map((x) => x.id);
    expect(told.userIds.some((id) => route7Parents.includes(id) && id !== 'u_s1_parent')).toBe(false);
    const view = portal.myBus(parent()).find((c) => c.studentId === 'stu_cls_s1_10a_1')!;
    expect('notices' in view && view.notices![0].note).toBe('Bus 5 is being repaired.');
    expect('bus' in view && view.bus).toBe('Bus 9 (TN 37 EF 9012)');
    // The backup driver can start; the trip uses the replacement bus.
    const t = portal.startTrip(u('u_s1_driver2'), 'route_s1_4', 'to_school');
    expect(t.bus).toBe('Bus 9 (TN 37 EF 9012)');
    expect(pushes.at(-1)!.body).toContain('Mr. K. Murugan');
  });
  it('can be taken back', () => {
    const ch = portal.changeRun(principal(), { routeId: 'route_s1_4', date: '2026-12-11', busId: 'bus_s1_9' });
    portal.cancelChange(principal(), ch.id);
    expect(portal.transportToday(principal()).changes).toEqual([]);
  });
});

describe('routes', () => {
  it('keep each student at one stop in the school', () => {
    const r7 = portal.transportSetup(principal()).routes[1];
    const stops = r7.stops.map((s) => ({ id: s.id, name: s.name, time: s.time, lat: s.lat, lng: s.lng, studentIds: s.id === 'stop_s1_7_1' ? [...s.studentIds, 'stu_cls_s1_10a_1'] : s.studentIds }));
    portal.saveRoute(principal(), { id: r7.id, name: r7.name, busId: r7.busId, driverId: r7.driverId, backupDriverId: r7.backupDriverId, stops });
    expect(db.busRoutes[0].stops.some((s) => s.studentIds.includes('stu_cls_s1_10a_1'))).toBe(false);
    expect(portal.myBus(parent()).find((c) => c.studentId === 'stu_cls_s1_10a_1')!.route?.name).toBe('Route 7');
  });
  it('are hidden from other schools', () => {
    expect(portal.transportSetup(u('u_s2_principal')).routes).toEqual([]);
    expectError(() => portal.changeRun(u('u_s2_principal'), { routeId: 'route_s1_4', date: '2026-12-10', note: 'x' }), 404);
  });
});
