import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Linking, Pressable, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import * as Location from 'expo-location';
import { useKeepAwake } from 'expo-keep-awake';
import { busApi, clock, type BusStop, type DriverRoutes, type Fix, type Me, type MyBusChild, type RouteSummary, type TransportToday, type Trip, type TripStop } from './api';
import { Btn, C, Card, Empty, ErrorBox, Loading, Pill, s } from './ui';
import { Chips } from './staff';

type Riding = Extract<MyBusChild, { stops: unknown }>;
const hhmm = (t: string) => t.replace(/^0/, '');

/** Runs `fn` now and every `ms` while the app is on screen. */
function usePoll(fn: () => void, ms: number) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ref.current();
    let id = setInterval(() => ref.current(), ms);
    const sub = AppState.addEventListener('change', (st) => {
      clearInterval(id);
      if (st === 'active') { ref.current(); id = setInterval(() => ref.current(), ms); }
    });
    return () => { clearInterval(id); sub.remove(); };
  }, [ms]);
}

// ---------------------------------------------------------------- map and stops

type MapStop = { id: string; name: string; lat: number | null; lng: number | null; crossed?: boolean; mine?: boolean };

/** Google Maps on Android, Apple Maps on iPhone: the stops, the route line and the bus. */
export function BusMap({ stops, bus, height: wanted = 320 }: { stops: MapStop[]; bus: { lat: number; lng: number; label: string; stale?: boolean } | null; height?: number }) {
  const map = useRef<MapView>(null);
  // Smaller in landscape on a phone, so the status above it and the stops below it stay in view.
  const win = useWindowDimensions();
  const height = Math.max(200, Math.min(wanted, win.height * 0.55));
  const pts = stops.filter((p): p is MapStop & { lat: number; lng: number } => p.lat !== null && p.lng !== null);
  const coords = pts.map((p) => ({ latitude: p.lat, longitude: p.lng }));
  const fitted = useRef(false);
  const fit = () => {
    const all = [...coords, ...(bus ? [{ latitude: bus.lat, longitude: bus.lng }] : [])];
    if (all.length) map.current?.fitToCoordinates(all, { edgePadding: { top: 50, right: 40, bottom: 40, left: 40 }, animated: fitted.current });
    fitted.current = true;
  };
  if (!coords.length && !bus) return <View style={{ height, borderRadius: 16, backgroundColor: C.tint, alignItems: 'center', justifyContent: 'center' }}><Text style={s.mu}>No stops on the map yet.</Text></View>;
  return (
    <View style={{ height, borderRadius: 16, overflow: 'hidden', marginTop: 12 }}>
      <MapView ref={map} style={{ flex: 1 }} onMapReady={fit} toolbarEnabled={false}
        initialRegion={{ latitude: (bus?.lat ?? coords[0].latitude), longitude: (bus?.lng ?? coords[0].longitude), latitudeDelta: 0.05, longitudeDelta: 0.05 }}>
        {coords.length > 1 && <Polyline coordinates={coords} strokeColor="rgba(11,51,59,0.45)" strokeWidth={5} />}
        {pts.map((p) => <Marker key={p.id} coordinate={{ latitude: p.lat, longitude: p.lng }} title={p.name} description={p.mine ? 'Your stop' : p.crossed ? 'Crossed' : undefined} pinColor={p.mine ? C.or : p.crossed ? C.green : C.ink} />)}
        {bus && (
          <Marker coordinate={{ latitude: bus.lat, longitude: bus.lng }} title={bus.label} anchor={{ x: 0.5, y: 0.5 }} zIndex={10} tracksViewChanges={false}>
            <View style={{ backgroundColor: C.or, opacity: bus.stale ? 0.6 : 1, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 2, borderColor: '#fff' }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>🚌 {bus.label}</Text>
            </View>
          </Marker>
        )}
      </MapView>
      <Pressable onPress={fit} style={{ position: 'absolute', right: 10, top: 10, backgroundColor: C.card, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}>
        <Text style={{ color: C.ink, fontWeight: '600', fontSize: 13 }}>Show all</Text>
      </Pressable>
    </View>
  );
}

/** Stops in the order the bus visits them: crossed ones ticked, the next one marked, arrival times for the rest. */
function StopTimeline({ trip, stops, mineIds }: { trip: Trip | null; stops: BusStop[]; mineIds?: Set<string> }) {
  const list: TripStop[] = trip ? trip.stops : stops.map((x) => ({ ...x, crossedAt: null, etaMinutes: null }));
  const live = !!trip && !trip.endedAt;
  return (
    <View>
      {list.map((st, i) => {
        const next = live && trip!.nextStopId === st.id;
        const mine = mineIds?.has(st.id);
        const dot = st.crossedAt ? C.green : next ? C.or : C.card;
        return (
          <View key={st.id} style={[s.row, { alignItems: 'stretch' }]}>
            <Text style={[s.small, { width: 66, paddingTop: 10 }]} maxFontSizeMultiplier={1.3}>{st.crossedAt ? clock(st.crossedAt) : hhmm(st.time)}</Text>
            <View style={{ width: 22, alignItems: 'center' }}>
              <View style={{ width: 2, flex: 1, backgroundColor: i ? C.line : 'transparent' }} />
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: dot, borderWidth: 2, borderColor: st.crossedAt ? C.green : next ? C.or : C.ink }} />
              <View style={{ width: 2, flex: 1, backgroundColor: i < list.length - 1 ? C.line : 'transparent' }} />
            </View>
            <View style={[s.rowBetween, { flex: 1, paddingVertical: 8, paddingLeft: 8 }]}>
              <Text style={{ color: C.tx, fontSize: 15, fontWeight: mine ? '700' : '400', flex: 1 }} numberOfLines={2}>{st.name}{mine ? '  · your stop' : ''}</Text>
              {st.crossedAt ? <Text style={s.small}>{trip?.direction === 'from_school' && mine ? 'Dropped' : 'Crossed'}</Text>
                : next ? <Pill text={st.etaMinutes !== null && st.etaMinutes <= 1 ? 'Arriving' : st.etaMinutes !== null ? `Next · ${st.etaMinutes} min` : 'Next'} tone="amber" />
                : live && st.etaMinutes !== null ? <Text style={[s.small, { color: C.tx }]}>{st.etaMinutes} min</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function TripBadge({ trip }: { trip: Trip | null }) {
  if (!trip) return <Pill text="Not started" tone="plain" />;
  if (trip.endedAt) return <Pill text="Finished" tone="plain" />;
  return trip.stale ? <Pill text={`Last updated ${clock(trip.position?.at)}`} tone="amber" /> : <Pill text="● Live" tone="green" />;
}

const busOf = (trip: Trip | null) => (trip && !trip.endedAt && trip.position ? { lat: trip.position.lat, lng: trip.position.lng, label: trip.bus.split(' (')[0] || 'Bus', stale: trip.stale } : null);

// ---------------------------------------------------------------- parents and students

export function ParentBus() {
  const [data, setData] = useState<MyBusChild[] | null>(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState(0);
  const [tab, setTab] = useState<'track' | 'routes'>('track');
  const running = !!data?.some((c) => c.route && c.trip && !c.trip.endedAt);
  usePoll(() => { busApi.myBus().then((d) => { setData(d); setError(''); }, (e: Error) => setError(e.message)); }, running ? 5000 : 30000);
  const riding = (data ?? []).filter((c): c is Riding => !!c.route);
  // Children on the same route share one view.
  const groups = [...new Map(riding.map((c) => [c.route.id, riding.filter((x) => x.route.id === c.route.id)])).values()];
  const group = groups[Math.min(pick, groups.length - 1)];
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <Chips items={[{ id: 'track', label: 'Track bus' }, { id: 'routes', label: 'All routes' }]} value={tab} onChange={setTab} />
      {tab === 'routes' ? <AllRoutes /> : !data ? (error ? <ErrorBox message={error} /> : <Loading />) : !group ? (
        <Empty text={data.length ? `${data.map((c) => c.name.split(' ')[0]).join(' and ')} ${data.length > 1 ? 'are' : 'is'} not on a school bus route. If they use the bus, please tell the school office.` : 'No children linked to this account.'} />
      ) : (
        <>
          {groups.length > 1 && <View style={{ marginTop: 8 }}><Chips items={groups.map((g, i) => ({ id: String(i), label: `${g.map((c) => c.name.split(' ')[0]).join(', ')} · ${g[0].route.name}` }))} value={String(pick)} onChange={(v) => setPick(Number(v))} /></View>}
          <ChildRoute kids={group} />
          {!!error && <Text style={[s.small, { color: C.red, marginTop: 8 }]}>Could not refresh: {error}</Text>}
        </>
      )}
    </ScrollView>
  );
}

function ChildRoute({ kids }: { kids: Riding[] }) {
  const c = kids[0];
  const trip = c.trip;
  const live = !!trip && !trip.endedAt;
  const mineIds = new Set(kids.map((k) => k.stop.id));
  const myStop = trip?.stops.find((x) => mineIds.has(x.id));
  const status = !trip
    ? `Not started yet. Usual pickup at ${c.stop.name}: ${hhmm(c.stop.time)}.`
    : trip.endedAt
      ? `${trip.direction === 'to_school' ? 'Reached school' : 'Trip finished'} at ${clock(trip.endedAt)}.`
      : myStop?.crossedAt
        ? `${trip.direction === 'to_school' ? 'Picked up from' : 'Dropped at'} ${myStop.name} at ${clock(myStop.crossedAt)}.`
        : myStop?.etaMinutes != null
          ? (myStop.etaMinutes <= 1 ? `Arriving at ${myStop.name} now.` : `About ${myStop.etaMinutes} minutes to ${myStop.name}.`)
          : trip.position ? 'On the way.' : 'Started. Waiting for the bus location.';
  const mapStops = (trip?.stops ?? c.stops).map((x) => ({ id: x.id, name: x.name, lat: x.lat, lng: x.lng, crossed: 'crossedAt' in x && !!x.crossedAt, mine: mineIds.has(x.id) }));
  return (
    <>
      {c.notices.map((n) => (
        <Card key={n.id} style={{ backgroundColor: C.amberBg, borderColor: C.amberBg }}>
          <Text style={{ color: C.amber, fontWeight: '700' }}>{n.routeName}: change for {n.date === new Date().toLocaleDateString('en-CA') ? 'today' : 'tomorrow'}</Text>
          {n.lines.map((l) => <Text key={l} style={{ color: C.tx }}>{l}</Text>)}
          {!!n.note && <Text style={s.small}>{n.note}</Text>}
        </Card>
      ))}
      <Card>
        <TripBadge trip={trip} />
        <Text style={[s.h2, { marginTop: 8 }]}>{c.route.name} · {live ? trip!.bus : c.bus}</Text>
        <Text style={{ fontSize: 18, fontWeight: '700', color: C.tx, marginTop: 4 }}>{status}</Text>
        {live && trip!.stale && <Text style={[s.small, { marginTop: 4 }]}>The bus phone has not sent its location since {clock(trip!.position?.at ?? trip!.startedAt)}. It may be in a weak network area.</Text>}
        <BusMap stops={mapStops} bus={busOf(trip)} />
      </Card>
      <Card>
        <Text style={s.h2}>{trip ? (trip.direction === 'to_school' ? 'Morning trip' : 'Afternoon trip') : 'Stops'}</Text>
        <StopTimeline trip={trip} stops={c.stops} mineIds={kids.length === 1 ? mineIds : undefined} />
        <Text style={[s.small, { marginTop: 10 }]}>{kids.map((k) => `${k.name.split(' ')[0]}: ${k.stop.name}`).join(' · ')}{'\n'}Driver today: {live ? trip!.driver : c.driver || 'not set'}</Text>
      </Card>
    </>
  );
}

/** Which bus runs which route today. */
function AllRoutes() {
  const [data, setData] = useState<RouteSummary[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); busApi.allRoutes().then(setData, (e: Error) => setError(e.message)); }, []);
  useEffect(load, [load]);
  if (error) return <ErrorBox message={error} onRetry={load} />;
  if (!data) return <Loading />;
  if (!data.length) return <Empty text="No bus routes yet." />;
  return (
    <>
      {data.map((r) => (
        <Card key={r.id}>
          <View style={s.rowBetween}><Text style={[s.h2, { flex: 1 }]}>{r.name}</Text>{r.running ? <Pill text="● On the road" tone="green" /> : r.changedToday ? <Pill text="Changed today" tone="amber" /> : null}</View>
          <Text style={s.mu}>{r.bus}{r.driver ? ` · ${r.driver}` : ''}</Text>
          <Text style={[s.small, { marginTop: 6 }]}>{r.stops.map((x) => `${x.name} ${hhmm(x.time)}`).join(' → ')}</Text>
        </Card>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- principal and teachers

export function StaffBus({ me }: { me: Me }) {
  if (me.user.role !== 'principal') return <ScrollView contentContainerStyle={s.pad}><AllRoutes /></ScrollView>;
  return <PrincipalBus />;
}

/** Today's trips on every route, live. */
function PrincipalBus() {
  const [data, setData] = useState<TransportToday | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const running = !!data?.routes.some((r) => r.trip && !r.trip.endedAt);
  usePoll(() => { busApi.transportToday().then((d) => { setData(d); setError(''); }, (e: Error) => setError(e.message)); }, running || open ? 5000 : 30000);
  if (!data) return <View style={s.pad}>{error ? <ErrorBox message={error} /> : <Loading />}</View>;
  const route = data.routes.find((r) => r.id === open);
  if (route) {
    return (
      <ScrollView contentContainerStyle={s.pad}>
        <Pressable onPress={() => setOpen(null)}><Text style={s.link}>‹ All routes</Text></Pressable>
        <Card>
          <TripBadge trip={route.trip} />
          <Text style={[s.h2, { marginTop: 8 }]}>{route.name} · {route.trip?.bus ?? route.bus}</Text>
          <Text style={s.mu}>Driver: {route.trip?.driver ?? route.driver ?? 'not set'} · {route.students} students</Text>
          {route.trip ? <BusMap stops={route.trip.stops.map((x) => ({ ...x, crossed: !!x.crossedAt }))} bus={busOf(route.trip)} /> : <Text style={[s.mu, { marginTop: 8 }]}>No trip yet today.</Text>}
        </Card>
        {route.trip && <Card><Text style={s.h2}>{route.trip.direction === 'to_school' ? 'Morning trip' : 'Afternoon trip'}</Text><StopTimeline trip={route.trip} stops={[]} /></Card>}
      </ScrollView>
    );
  }
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <Text style={s.mu}>Today’s trips. Changes to buses, drivers and routes are on the website under Transport and gate.</Text>
      {data.routes.length === 0 && <Empty text="No bus routes yet. Add them on the website under Transport and gate." />}
      {data.routes.map((r) => {
        const t = r.trip;
        const next = t && !t.endedAt ? t.stops.find((x) => x.id === t.nextStopId) : undefined;
        return (
          <Pressable key={r.id} onPress={() => setOpen(r.id)}>
            <Card>
              <View style={s.rowBetween}><Text style={[s.h2, { flex: 1 }]}>{r.name}</Text><TripBadge trip={t} /></View>
              <Text style={s.mu}>{t?.bus ?? r.bus} · {t?.driver ?? r.driver ?? 'no driver'} · {r.students} students</Text>
              {t && <Text style={[s.small, { marginTop: 6 }]}>{t.endedAt ? `Finished at ${clock(t.endedAt)}` : next ? `Next: ${next.name}${next.etaMinutes !== null ? ` in ${next.etaMinutes} min` : ''}` : 'On the way'} · {t.stops.filter((x) => x.crossedAt).length} of {t.stops.length} stops crossed</Text>}
              <Text style={[s.link, { marginTop: 8 }]}>Open map ›</Text>
            </Card>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// ---------------------------------------------------------------- drivers (while the app is open)

/**
 * The driver runs a trip from this app while it is open on screen: the phone sends its location every
 * few seconds. For trips with the screen locked, the school installs the Enticra Driver app (driver-app/).
 */
export function DriverHome() {
  const [data, setData] = useState<DriverRoutes | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setError(''); busApi.myRoutes().then(setData, (e: Error) => setError(e.message)); }, []);
  useEffect(load, [load]);
  const active = data?.activeTrip ?? null;
  const start = async (routeId: string, direction: Trip['direction']) => {
    setBusy(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') { Alert.alert('Location needed', 'Allow location so parents can see the bus.', [{ text: 'Open settings', onPress: () => Linking.openSettings() }, { text: 'Cancel' }]); return; }
      await busApi.startTrip(routeId, direction);
      load();
    } catch (e) { Alert.alert('Could not start', (e as Error).message); } finally { setBusy(false); }
  };
  if (error) return <View style={s.pad}><ErrorBox message={error} onRetry={load} /></View>;
  if (!data) return <Loading />;
  if (active) return <DriverTrip trip={active} onEnded={load} />;
  const morning = new Date().getHours() < 12;
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <Text style={s.h1}>Start a trip</Text>
      <Text style={[s.mu, { marginTop: 4 }]}>Mount the phone, plug in the charger and keep this app open during the trip.</Text>
      {data.routes.length === 0 && <Empty text="No route is given to you today. Ask the school office." />}
      {data.routes.map((r) => (
        <Card key={r.id}>
          <View style={s.rowBetween}><Text style={[s.h2, { flex: 1 }]}>{r.name}</Text>{r.role !== 'main' && <Pill text={r.role === 'backup' ? 'Backup driver' : 'Today only'} tone="amber" />}</View>
          <Text style={s.mu}>{r.bus} · {r.stops} stops</Text>
          {r.runningBy ? <Text style={[s.small, { marginTop: 6, color: C.amber }]}>Running now by {r.runningBy}.</Text> : (<>
            <Btn label="Start morning trip" kind={morning ? 'primary' : 'ghost'} busy={busy} onPress={() => start(r.id, 'to_school')} style={{ marginTop: 12 }} />
            <Btn label="Start afternoon trip" kind={morning ? 'ghost' : 'primary'} busy={busy} onPress={() => start(r.id, 'from_school')} style={{ marginTop: 8 }} />
          </>)}
        </Card>
      ))}
    </ScrollView>
  );
}

function DriverTrip({ trip: initial, onEnded }: { trip: Trip & { routeName: string }; onEnded: () => void }) {
  useKeepAwake();
  const [trip, setTrip] = useState<Trip>(initial);
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const queue = useRef<Fix[]>([]);
  const sending = useRef(false);

  const flush = useCallback(async () => {
    if (sending.current || !queue.current.length) return;
    sending.current = true;
    const batch = queue.current.slice(0, 200);
    try {
      const v = await busApi.sendLocation(initial.id, batch);
      queue.current = queue.current.slice(batch.length);
      setTrip(v); setSentAt(new Date().toISOString()); setProblem('');
      if (v.ended) { Alert.alert('Trip finished', 'The bus reached the last stop.'); onEnded(); }
    } catch (e) { setProblem(`${(e as Error).message} Locations are kept and sent when the internet is back.`); }
    finally { sending.current = false; }
  }, [initial.id, onEnded]);

  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 5000, distanceInterval: 0 }, (p) => {
      queue.current = [...queue.current, { lat: p.coords.latitude, lng: p.coords.longitude, at: new Date(p.timestamp).toISOString(), accuracy: p.coords.accuracy ?? undefined, speed: p.coords.speed ?? undefined }].slice(-600);
      void flush();
    }).then((x) => { sub = x; }, (e: Error) => setProblem(`Location is off: ${e.message}`));
    const id = setInterval(() => void flush(), 10000);
    return () => { sub?.remove(); clearInterval(id); };
  }, [flush]);

  const end = () => Alert.alert('End the trip?', 'Parents will see the trip as finished.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'End trip', style: 'destructive', onPress: async () => { await flush(); try { await busApi.endTrip(initial.id); } catch (e) { Alert.alert('Could not end', (e as Error).message); return; } onEnded(); } },
  ]);
  const next = useMemo(() => trip.stops.find((x) => x.id === trip.nextStopId), [trip]);
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={s.rowBetween}><Text style={[s.h1, { flex: 1 }]}>{initial.routeName}</Text><Pill text="● Sharing location" tone="green" /></View>
      <Text style={s.mu}>{trip.direction === 'to_school' ? 'Morning trip' : 'Afternoon trip'} · {trip.bus}</Text>
      <Card style={{ backgroundColor: C.amberBg, borderColor: C.amberBg }}>
        <Text style={{ color: C.amber }}>Keep this app open on screen. If the phone locks or you switch apps, the location stops until you come back.</Text>
      </Card>
      <Card>
        <Text style={s.small}>Next stop</Text>
        <Text style={{ fontSize: 24, fontWeight: '700', color: C.tx }}>{next ? next.name : 'All stops crossed'}</Text>
        <Text style={[s.small, { marginTop: 6 }]}>{sentAt ? `Last sent ${clock(sentAt)}` : 'Waiting for GPS…'}{queue.current.length > 1 ? ` · ${queue.current.length} waiting to send` : ''}</Text>
        {!!problem && <Text style={[s.small, { color: C.red, marginTop: 6 }]}>{problem}</Text>}
      </Card>
      <Card><StopTimeline trip={trip} stops={[]} /></Card>
      <Btn label="End trip" onPress={end} style={{ backgroundColor: C.red }} />
    </ScrollView>
  );
}
