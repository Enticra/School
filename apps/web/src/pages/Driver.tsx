import { useCallback, useEffect, useRef, useState } from 'react';
import type { Result } from '../api';
import { Icon, Loading, PageHead, useApp, useConfirm } from '../ui';
import { BusMap, StopTimeline, busClock as clock } from './Bus';

type Mine = Result<'myRoutes'>;
type Trip = Result<'startTrip'>;
type Fix = { lat: number; lng: number; at: string; accuracy?: number; speed?: number };

/** How often the phone sends its location. */
const SEND_MS = 5000;

/**
 * The driver's screen: pick the route, tap Start Trip, keep the page open, tap End Trip.
 * A web page cannot send location while the screen is locked or another app is open, so this
 * page keeps the screen awake where the phone allows it and warns loudly when sending stops.
 */
export function DriverTrip() {
  const { api, toast } = useApp();
  const [mine, setMine] = useState<Mine | null>(null);
  const [trip, setTrip] = useState<(Trip & { routeName: string }) | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => api.myRoutes().then((m) => { setMine(m); if (m.activeTrip) setTrip((t) => t ?? m.activeTrip!); setError(''); }, (e: Error) => setError(e.message)), [api]);
  useEffect(() => { void load(); }, [load]);
  const morning = new Date().getHours() < 12;
  const start = async (routeId: string, routeName: string, direction: 'to_school' | 'from_school') => {
    setBusy(true);
    try { const t = await api.startTrip(routeId, direction); setTrip({ ...t, routeName }); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setBusy(false); }
  };
  if (trip) return <Tracking trip={trip} onEnded={() => { setTrip(null); void load(); }} />;
  if (!mine) return error ? <div className="empty">{error}</div> : <Loading />;
  return (
    <>
      <PageHead eyebrow="Bus trip" title="Start a trip" lede="Mount the phone, plug in the charger, then tap Start. Keep this page open with the screen on until you reach the last stop." />
      {!mine.routes.length && <div className="card empty">You are not on any route today. Please ask the school office.</div>}
      <div className="stack" style={{ gap: 16 }}>
        {mine.routes.map((r) => (
          <div key={r.id} className="card stack">
            <div className="row between"><h2 style={{ margin: 0 }}>{r.name}</h2><span className="pill">{r.role === 'main' ? 'Your route' : r.role === 'backup' ? 'Backup driver' : 'Given to you today'}</span></div>
            <div className="muted">{r.bus} · {r.stops} stops</div>
            {r.todayDriver && r.role === 'main' && r.todayDriver !== '' && <div className="small">Driver today: {r.todayDriver}</div>}
            {r.note && <div className="small" style={{ background: 'var(--warn-bg)', color: 'var(--warn)', padding: 10, borderRadius: 10 }}>{r.note}</div>}
            {r.runningBy ? <div className="pill warn" style={{ alignSelf: 'flex-start' }}>{r.runningBy} is running this route now</div> : (
              <div className="grid cols-2" style={{ gap: 10 }}>
                <button className={`btn lg ${morning ? '' : 'ghost'}`} disabled={busy} onClick={() => start(r.id, r.name, 'to_school')}><Icon name="bus" />Start morning trip</button>
                <button className={`btn lg ${morning ? 'ghost' : ''}`} disabled={busy} onClick={() => start(r.id, r.name, 'from_school')}><Icon name="bus" />Start afternoon trip</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}

type WakeLock = { release(): Promise<void>; addEventListener(t: 'release', fn: () => void): void };

function Tracking({ trip: first, onEnded }: { trip: Trip & { routeName: string }; onEnded: () => void }) {
  const { api, toast } = useApp();
  const [ask, confirmEl] = useConfirm();
  const [trip, setTrip] = useState<Trip>(first);
  const [gps, setGps] = useState<{ state: 'waiting' | 'ok' | 'denied' | 'error'; msg?: string; fix?: Fix }>({ state: 'waiting' });
  const [sentAt, setSentAt] = useState<string | null>(null);
  const [queued, setQueued] = useState(0);
  const [awake, setAwake] = useState<'on' | 'off' | 'unsupported'>('off');
  const [paused, setPaused] = useState<{ from: string; to: string } | null>(null);
  const [ended, setEnded] = useState<string | null>(null);
  const queue = useRef<Fix[]>([]);
  const sending = useRef(false);
  const hiddenAt = useRef<string | null>(null);

  // GPS: the phone reports each new position; keep them until they are sent.
  useEffect(() => {
    if (!navigator.geolocation) { setGps({ state: 'error', msg: 'This phone’s browser cannot share location.' }); return; }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        const fix: Fix = { lat: p.coords.latitude, lng: p.coords.longitude, at: new Date(p.timestamp || Date.now()).toISOString(), accuracy: p.coords.accuracy, speed: p.coords.speed ?? undefined };
        queue.current.push(fix);
        if (queue.current.length > 600) queue.current.splice(0, queue.current.length - 600);
        setQueued(queue.current.length);
        setGps({ state: 'ok', fix });
      },
      (e) => setGps({ state: e.code === e.PERMISSION_DENIED ? 'denied' : 'error', msg: e.message }),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  // Send what we have every few seconds. If the internet drops, the readings wait and go together later.
  useEffect(() => {
    const send = async () => {
      if (sending.current || !queue.current.length) return;
      sending.current = true;
      const batch = queue.current.slice();
      try {
        const r = await api.sendLocation(trip.id, batch);
        queue.current.splice(0, batch.length);
        setQueued(queue.current.length);
        setSentAt(new Date().toISOString());
        setTrip(r);
        if (r.ended) setEnded(r.endedAt);
      } catch { /* no internet: keep the readings and try again */ }
      finally { sending.current = false; }
    };
    const id = window.setInterval(send, SEND_MS);
    return () => window.clearInterval(id);
  }, [api, trip.id]);

  // Keep the screen on, and ask again whenever the page comes back (phones drop the lock when hidden).
  useEffect(() => {
    let lock: WakeLock | null = null;
    const wl = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<WakeLock> } }).wakeLock;
    const take = async () => {
      if (!wl) { setAwake('unsupported'); return; }
      try { lock = await wl.request('screen'); setAwake('on'); lock.addEventListener('release', () => setAwake('off')); } catch { setAwake('off'); }
    };
    void take();
    const onVis = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = new Date().toISOString();
      else {
        if (hiddenAt.current && Date.now() - new Date(hiddenAt.current).getTime() > 10_000) setPaused({ from: hiddenAt.current, to: new Date().toISOString() });
        hiddenAt.current = null;
        void take();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); void lock?.release().catch(() => {}); };
  }, []);

  // Warn before the driver closes or leaves the page mid-trip.
  useEffect(() => {
    if (ended) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [ended]);

  const end = async () => {
    if (!(await ask({ title: 'End this trip?', body: 'Parents stop seeing the bus. Do this at the last stop.', confirm: 'End trip', danger: true }))) return;
    try { await api.endTrip(trip.id); toast('Trip ended. Thank you.'); onEnded(); } catch (e) { toast((e as Error).message, 'err'); }
  };

  const age = sentAt ? (Date.now() - new Date(sentAt).getTime()) / 1000 : Infinity;
  const problem = gps.state === 'denied' ? 'Location is blocked. Allow location for this site in the phone’s settings, then reload this page.'
    : gps.state === 'error' ? `The phone cannot find its location (${gps.msg}). Check that location (GPS) is on.`
    : queued > 3 && age > 20 ? `No internet. ${queued} locations are waiting and will be sent when the signal comes back.`
    : null;
  const next = trip.stops.find((s) => s.id === trip.nextStopId);
  if (ended) {
    return (
      <div className="card stack" style={{ alignItems: 'center', textAlign: 'center', padding: 32 }}>
        <span className="pill ok" style={{ fontSize: '1rem' }}><Icon name="check" />Trip finished at {clock(ended)}</span>
        <p className="muted">The bus reached the last stop, so the trip ended by itself. You can close this page.</p>
        <button className="btn" onClick={onEnded}>Back</button>
      </div>
    );
  }
  return (
    <>
      {confirmEl}
      <PageHead eyebrow={`${first.routeName} · ${trip.direction === 'to_school' ? 'morning' : 'afternoon'}`} title={next ? `Next: ${next.name}` : 'On the road'} lede={`${trip.bus}. Keep this page open with the screen on.`} />
      <div className="stack" style={{ gap: 14 }}>
        {problem && <div className="card" role="alert" style={{ background: 'var(--bad)', color: '#fff', fontWeight: 650 }}><Icon name="alert" /> {problem}</div>}
        {paused && <div className="card" role="alert" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>Location stopped from {clock(paused.from)} to {clock(paused.to)} because this page was closed or the screen locked. Please keep it open. <button className="btn sm ghost" onClick={() => setPaused(null)}>OK</button></div>}
        {awake !== 'on' && <div className="card small" style={{ background: 'var(--warn-bg)', color: 'var(--warn)' }}>This phone may lock its screen by itself. Set screen timeout to the longest setting while driving.</div>}
        <div className="grid cols-3">
          <div className="card"><div className="dim small">Location</div><b>{gps.state === 'ok' ? `Found (±${Math.round(gps.fix?.accuracy ?? 0)} m)` : gps.state === 'waiting' ? 'Searching…' : 'Not working'}</b></div>
          <div className="card"><div className="dim small">Last sent</div><b>{sentAt ? clock(sentAt) : 'Not yet'}</b>{queued > 1 && <div className="dim small">{queued} waiting</div>}</div>
          <div className="card"><div className="dim small">Screen</div><b>{awake === 'on' ? 'Kept on' : 'May lock'}</b></div>
        </div>
        <BusMap stops={trip.stops.map((s) => ({ ...s, crossed: !!s.crossedAt }))} bus={trip.position ? { lat: trip.position.lat, lng: trip.position.lng, label: trip.bus.split(' (')[0] } : null} height={280} />
        <div className="card"><StopTimeline trip={trip} stops={[]} /></div>
        <button className="btn lg" style={{ background: 'var(--bad)', color: '#fff' }} onClick={end}>End trip</button>
      </div>
    </>
  );
}
