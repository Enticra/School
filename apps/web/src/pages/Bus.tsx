import { useEffect, useRef, useState } from 'react';
import { appConfig, DEMO, type Result } from '../api';
import { Icon, Loading, PageHead, useApp } from '../ui';
import { Table, Tabs } from '../showcase/kit';

// ---------------------------------------------------------------- shared bus pieces

export type MapStop = { id: string; name: string; lat: number | null; lng: number | null; crossed?: boolean; mine?: boolean };
export type MapBus = { lat: number; lng: number; label: string; stale?: boolean } | null;

const clock = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');
export { clock as busClock };

/** Runs `fn` now and every `ms` while the page is open; pauses while the tab is hidden. */
export function usePoll(fn: () => void, ms: number, deps: unknown[]) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    ref.current();
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') ref.current(); }, ms);
    const onShow = () => { if (document.visibilityState === 'visible') ref.current(); };
    document.addEventListener('visibilitychange', onShow);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', onShow); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps]);
}

/**
 * The bus on a map. With a Google Maps key (set on the server) it is a real Google map, drawn in
 * /map.html inside a frame so the rest of the site keeps its strict security rules. Without a key,
 * or if Google refuses the key, it draws the stops and the bus on a plain background.
 */
export function BusMap({ stops, bus, height = 360 }: { stops: MapStop[]; bus: MapBus; height?: number }) {
  const [key, setKey] = useState<{ key: string; mapId: string | null } | null | undefined>(DEMO ? null : undefined);
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => { if (!DEMO) appConfig().then((c) => setKey(c.mapsKey ? { key: c.mapsKey, mapId: c.mapId ?? null } : null), () => setKey(null)); }, []);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => { if (e.origin === window.location.origin && e.source === frame.current?.contentWindow && e.data?.type === 'map-error') setFailed(true); };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);
  useEffect(() => {
    if (!loaded || !key || !frame.current?.contentWindow) return;
    frame.current.contentWindow.postMessage({ type: 'init', key: key.key, mapId: key.mapId }, window.location.origin);
  }, [loaded, key]);
  useEffect(() => {
    if (!loaded || !key || !frame.current?.contentWindow) return;
    frame.current.contentWindow.postMessage({ type: 'update', stops, bus }, window.location.origin);
  }, [loaded, key, stops, bus]);
  if (key === undefined) return <div style={{ height, borderRadius: 16, background: 'var(--bg-2)' }} aria-busy="true" />;
  if (key && !failed) return <iframe ref={frame} src="/map.html" title="Bus map" onLoad={() => setLoaded(true)} style={{ width: '100%', height, border: 0, borderRadius: 16, background: 'var(--bg-2)' }} />;
  return <PlainMap stops={stops} bus={bus} height={height} />;
}

/** Stops and the bus drawn to scale on a plain background (no map tiles). */
function PlainMap({ stops, bus, height }: { stops: MapStop[]; bus: MapBus; height: number }) {
  const pts = stops.filter((s): s is MapStop & { lat: number; lng: number } => s.lat !== null && s.lng !== null);
  const all = [...pts, ...(bus ? [bus] : [])];
  if (!all.length) return <div className="empty" style={{ height, display: 'grid', placeItems: 'center' }}>No stops on the map yet.</div>;
  const W = 600, H = 340, pad = 46;
  const lats = all.map((p) => p.lat), lngs = all.map((p) => p.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const kx = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const span = Math.max((maxLng - minLng) * kx, maxLat - minLat, 0.002);
  const scale = Math.min(W - 2 * pad, H - 2 * pad) / span;
  const cx = (minLng + maxLng) / 2, cy = (minLat + maxLat) / 2;
  const x = (lng: number) => W / 2 + (lng - cx) * kx * scale;
  const y = (lat: number) => H / 2 - (lat - cy) * scale;
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.lng).toFixed(1)},${y(p.lat).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height, background: 'var(--bg-2)', borderRadius: 16 }} role="img" aria-label={bus ? `${bus.label} on the route` : 'Route stops'}>
      {[1, 2, 3, 4].map((i) => <line key={`h${i}`} x1="0" x2={W} y1={(H / 5) * i} y2={(H / 5) * i} stroke="var(--line)" />)}
      {[1, 2, 3, 4, 5].map((i) => <line key={`v${i}`} y1="0" y2={H} x1={(W / 6) * i} x2={(W / 6) * i} stroke="var(--line)" />)}
      <path d={line} fill="none" stroke="var(--line-2)" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      {pts.map((p) => (
        <g key={p.id} transform={`translate(${x(p.lng)},${y(p.lat)})`}>
          <circle r={p.mine ? 9 : 6} fill={p.crossed ? 'var(--school)' : 'var(--sf)'} stroke={p.mine ? 'var(--school-accent)' : 'var(--school)'} strokeWidth={p.mine ? 4 : 2} />
          <text y={-13} textAnchor="middle" fontSize="12" fontWeight={p.mine ? 700 : 500} fill="var(--tx)">{p.name}</text>
        </g>
      ))}
      {bus && (
        <g transform={`translate(${x(bus.lng)},${y(bus.lat)})`} opacity={bus.stale ? 0.55 : 1}>
          <rect x={-28} y={-13} width={56} height={26} rx={13} fill="var(--school-accent)" />
          <text y={5} textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--on-accent)">{bus.label}</text>
        </g>
      )}
    </svg>
  );
}

type TripView = NonNullable<Extract<Result<'myBus'>[number], { stops: unknown }>['trip']>;

/** Stops in the order the bus visits them: crossed ones ticked, the next one marked, arrival times for the rest. */
export function StopTimeline({ trip, stops, mineId }: { trip: TripView | null; stops: { id: string; name: string; time: string }[]; mineId?: string }) {
  const list = trip ? trip.stops : stops.map((s) => ({ ...s, crossedAt: null as string | null, etaMinutes: null as number | null }));
  return (
    <div className="tl">
      {list.map((s) => {
        const next = trip && !trip.endedAt && trip.nextStopId === s.id;
        const mine = s.id === mineId;
        return (
          <div key={s.id} style={{ alignItems: 'center' }}>
            <span className="num dim">{s.crossedAt ? clock(s.crossedAt) : s.time.replace(/^0/, '')}</span>
            <span className="row between" style={{ flexWrap: 'nowrap' }}>
              <span style={{ fontWeight: mine ? 700 : undefined, minWidth: 0 }}>
                {s.crossedAt ? <span className="pill ok" style={{ marginRight: 8 }}>✓</span> : next ? <span className="pill accent" style={{ marginRight: 8 }}><span className="dot" />Next</span> : null}
                {s.name}{mine && <span className="dim small"> · your stop</span>}
              </span>
              {!s.crossedAt && trip && !trip.endedAt && <span className="small num">{s.etaMinutes === null ? '' : s.etaMinutes <= 1 ? 'Arriving' : `${s.etaMinutes} min`}</span>}
              {s.crossedAt && <span className="dim small">{trip?.direction === 'from_school' && mine ? 'Dropped' : 'Crossed'}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** Which bus runs which route today. */
export function AllRoutes() {
  const { api } = useApp();
  const [data, setData] = useState<Result<'allRoutes'> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.allRoutes().then(setData, (e: Error) => setError(e.message)); }, [api]);
  if (error) return <div className="empty">{error}</div>;
  if (!data) return <Loading />;
  return (
    <div className="card">
      <div className="card-head"><h2>All routes</h2><span className="dim small">Today’s bus and driver for each route</span></div>
      <Table head={['Route', 'Bus', 'Driver', 'Stops and pickup times']} empty="No bus routes yet."
        rows={data.map((r) => [
          <span key="r"><b>{r.name}</b>{r.running && <div><span className="pill accent"><span className="dot" />On the road</span></div>}</span>,
          <span key="b">{r.bus}{r.changedToday && <div><span className="pill warn">Changed today</span></div>}</span>,
          r.driver || <span key="d" className="dim">–</span>,
          <span key="s" className="small">{r.stops.map((s) => `${s.name} ${s.time.replace(/^0/, '')}`).join(' → ')}</span>,
        ])} />
    </div>
  );
}

// ---------------------------------------------------------------- phone alerts

const b64ToBytes = (b64: string) => { const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, (c) => c.charCodeAt(0)); };
const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

/** "Turn on bus alerts" for this phone: the bus is 5 minutes away, a change of bus or driver. */
export function AlertsButton() {
  const { api, toast } = useApp();
  const [key, setKey] = useState<string | null>(null);
  const [state, setState] = useState<'checking' | 'off' | 'on' | 'blocked' | 'unsupported' | 'ios-home'>('checking');
  const supported = typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  useEffect(() => {
    if (DEMO) return;
    appConfig().then((c) => setKey(c.pushKey ?? null), () => setKey(null));
  }, []);
  useEffect(() => {
    if (!key) return;
    if (!supported) { setState(isIos() && !standalone() ? 'ios-home' : 'unsupported'); return; }
    if (Notification.permission === 'denied') { setState('blocked'); return; }
    navigator.serviceWorker.getRegistration('/').then(async (reg) => setState((await reg?.pushManager.getSubscription()) ? 'on' : 'off'), () => setState('off'));
  }, [key, supported]);
  if (!key) return null;
  const turnOn = async () => {
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { setState(perm === 'denied' ? 'blocked' : 'off'); return; }
      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
      await api.savePushSubscription(sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } });
      setState('on');
      toast('Bus alerts are on for this phone.');
    } catch (e) { toast(`Could not turn on alerts: ${(e as Error).message}`, 'err'); }
  };
  const turnOff = async () => {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await api.removePushSubscription(sub.endpoint).catch(() => {}); await sub.unsubscribe(); }
    setState('off');
    toast('Bus alerts are off for this phone.');
  };
  if (state === 'checking') return null;
  if (state === 'ios-home') return <div className="small muted"><Icon name="alert" size={16} /> For bus alerts on iPhone: tap Share, then <b>Add to Home Screen</b>, and open the school app from there.</div>;
  if (state === 'unsupported') return <div className="small dim">This browser cannot show bus alerts. Use Chrome on Android, or check this page.</div>;
  if (state === 'blocked') return <div className="small muted">Alerts are blocked for this site. Allow notifications in your browser settings to get bus alerts.</div>;
  return state === 'on'
    ? <div className="row"><span className="pill ok"><Icon name="check" size={14} />Bus alerts on</span><button className="btn sm ghost" onClick={turnOff}>Turn off</button></div>
    : <button className="btn sm" onClick={turnOn}><Icon name="alert" size={16} />Turn on bus alerts</button>;
}

// ---------------------------------------------------------------- parents: Track Bus

type Child = Result<'myBus'>[number];
type Riding = Extract<Child, { stops: unknown }>;

export function ParentBus() {
  const { api } = useApp();
  const [tab, setTab] = useState<'track' | 'routes'>('track');
  const [data, setData] = useState<Result<'myBus'> | null>(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState(0);
  const running = !!data?.some((c) => 'trip' in c && c.trip && !c.trip.endedAt);
  usePoll(() => { api.myBus().then((d) => { setData(d); setError(''); }, (e: Error) => setError(e.message)); }, running ? 5000 : 30000, [api, running]);
  const riding = (data ?? []).filter((c): c is Riding => !!c.route);
  // Children on the same route share one view.
  const groups = [...new Map(riding.map((c) => [c.route.id, riding.filter((x) => x.route.id === c.route.id)])).values()];
  const group = groups[Math.min(pick, groups.length - 1)];
  return (
    <>
      <PageHead eyebrow="School bus" title="Track the bus" lede="Where your child’s bus is, the stops it has crossed, and when it reaches your stop." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'track', label: 'Track bus' }, { value: 'routes', label: 'All routes' }]} />
      {tab === 'routes' ? <AllRoutes /> : !data ? (error ? <div className="empty">{error}</div> : <Loading />) : !group ? (
        <div className="card empty">{data.length ? `${data.map((c) => c.name.split(' ')[0]).join(' and ')} ${data.length > 1 ? 'are' : 'is'} not on a school bus route. If they use the bus, please tell the school office.` : 'No children linked to this account.'}</div>
      ) : (
        <div className="stack" style={{ gap: 16 }}>
          {groups.length > 1 && <div className="row">{groups.map((g, i) => <button key={g[0].route.id} className={`btn sm ${i === pick ? '' : 'ghost'}`} onClick={() => setPick(i)}>{g.map((c) => c.name.split(' ')[0]).join(', ')} · {g[0].route.name}</button>)}</div>}
          <RouteCard kids={group} />
          {error && <div className="small" style={{ color: 'var(--bad)' }}>Could not refresh: {error}</div>}
        </div>
      )}
    </>
  );
}

function RouteCard({ kids }: { kids: Riding[] }) {
  const c = kids[0];
  const trip = c.trip;
  const live = trip && !trip.endedAt;
  const mineIds = new Set(kids.map((k) => k.stop.id));
  const myStop = trip?.stops.find((s) => mineIds.has(s.id));
  const status = !trip
    ? `Not started yet. Usual pickup at ${c.stop.name}: ${c.stop.time.replace(/^0/, '')}.`
    : trip.endedAt
      ? `${trip.direction === 'to_school' ? 'Reached school' : 'Trip finished'} at ${clock(trip.endedAt)}.`
      : myStop?.crossedAt
        ? `${trip.direction === 'to_school' ? 'Picked up from' : 'Dropped at'} ${myStop.name} at ${clock(myStop.crossedAt)}.`
        : myStop?.etaMinutes != null
          ? (myStop.etaMinutes <= 1 ? `Arriving at ${myStop.name} now.` : `About ${myStop.etaMinutes} minutes to ${myStop.name}.`)
          : trip.position ? 'On the way.' : 'Started. Waiting for the bus location.';
  const mapStops = (trip?.stops ?? c.stops).map((s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng, crossed: 'crossedAt' in s && !!s.crossedAt, mine: mineIds.has(s.id) }));
  const bus = live && trip.position ? { lat: trip.position.lat, lng: trip.position.lng, label: (trip.bus.split(' (')[0] || 'Bus'), stale: trip.stale } : null;
  return (
    <>
      {c.notices.map((n) => (
        <div key={n.id} className="card" style={{ borderColor: 'var(--warn)', background: 'var(--warn-bg)' }} role="status">
          <b>{n.routeName}: change for {n.date === new Date().toLocaleDateString('en-CA') ? 'today' : 'tomorrow'}</b>
          {n.lines.map((l) => <div key={l}>{l}</div>)}
          {n.note && <div className="small" style={{ marginTop: 4 }}>{n.note}</div>}
        </div>
      ))}
      <div className="split" style={{ alignItems: 'start' }}>
        <div className="card stack">
          <div className="row between">
            <b>{c.route.name} · {live ? trip.bus : c.bus}</b>
            {live ? <span className={`pill ${trip.stale ? 'warn' : 'accent'}`}><span className="dot" />{trip.stale ? `Last updated at ${clock(trip.position?.at)}` : 'Live'}</span> : <span className="pill">{trip?.endedAt ? 'Finished' : 'Not started'}</span>}
          </div>
          <div style={{ fontSize: '1.15rem', fontWeight: 650 }}>{status}</div>
          {live && trip.stale && <div className="small muted">The bus phone has not sent its location since {clock(trip.position?.at ?? trip.startedAt)}. It may be in a weak network area.</div>}
          <BusMap stops={mapStops} bus={bus} />
          <AlertsButton />
        </div>
        <div className="card stack">
          <h3 style={{ margin: 0 }}>{trip ? (trip.direction === 'to_school' ? 'Morning trip' : 'Afternoon trip') : 'Stops'}</h3>
          <StopTimeline trip={trip} stops={c.stops} mineId={kids.length === 1 ? c.stop.id : undefined} />
          <div className="dim small">
            {kids.map((k) => `${k.name.split(' ')[0]}: ${k.stop.name}`).join(' · ')}
            <br />Driver today: {live ? trip.driver : c.driver || 'not set'}
          </div>
        </div>
      </div>
    </>
  );
}
