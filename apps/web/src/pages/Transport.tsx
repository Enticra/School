import { useEffect, useMemo, useState } from 'react';
import { appConfig, DEMO, type Result } from '../api';
import { Icon, Loading, Modal, PageHead, useAction, useApp, useConfirm, useLoad } from '../ui';
import { Table, Tabs } from '../showcase/kit';
import { PickupAndGate } from '../showcase/Office';
import { AllRoutes, BusMap, StopTimeline, busClock as clock, usePoll } from './Bus';

type Setup = Result<'transportSetup'>;
type Today = Result<'transportToday'>;
type TabKey = 'today' | 'routes' | 'buses' | 'drivers' | 'all' | 'pickup' | 'gate';

/** The office's Transport and gate page: today's trips, routes and stops, buses, drivers, and the gate. */
export function Transport() {
  const [tab, setTab] = useState<TabKey>('today');
  return (
    <>
      <PageHead eyebrow="Transport and safety" title="Buses, pickups and the gate" lede="Live bus tracking from the driver’s phone, routes and stops, backup drivers, authorised pickup lists, visitor passes and gate check-in." />
      <Tabs value={tab} onChange={setTab} tabs={[{ value: 'today', label: 'Today’s trips' }, { value: 'routes', label: 'Routes and stops' }, { value: 'buses', label: 'Buses' }, { value: 'drivers', label: 'Drivers' }, { value: 'all', label: 'All routes' }, { value: 'pickup', label: 'Pickup and visitors' }, { value: 'gate', label: 'Gate check-in' }]} />
      {tab === 'today' && <TodayTab />}
      {tab === 'routes' && <RoutesTab />}
      {tab === 'buses' && <BusesTab />}
      {tab === 'drivers' && <DriversTab />}
      {tab === 'all' && <AllRoutes />}
      {(tab === 'pickup' || tab === 'gate') && <PickupAndGate tab={tab} />}
    </>
  );
}

// ---------------------------------------------------------------- today

function TodayTab() {
  const { api, tick } = useApp();
  const [data, setData] = useState<Today | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState('');
  const [change, setChange] = useState<Today['routes'][number] | null>(null);
  const setup = useLoad(() => api.transportSetup(), []);
  const { run } = useAction();
  const [ask, confirmEl] = useConfirm();
  const [mapNote, setMapNote] = useState(false);
  useEffect(() => { if (!DEMO) appConfig().then((c) => setMapNote(!c.mapsKey), () => {}); }, []);
  const running = !!data?.routes.some((r) => r.trip && !r.trip.endedAt);
  usePoll(() => { api.transportToday().then((d) => { setData(d); setError(''); }, (e: Error) => setError(e.message)); }, running ? 5000 : 20000, [api, running, tick]);
  if (!data) return error ? <div className="empty">{error}</div> : <Loading />;
  if (!data.routes.length) return <div className="card empty">No bus routes yet. Add buses and drivers, then make a route in Routes and stops.</div>;
  const sel = data.routes.find((r) => r.id === open) ?? data.routes.find((r) => r.trip && !r.trip.endedAt) ?? data.routes[0];
  const t = sel.trip;
  const live = t && !t.endedAt;
  const status = (r: Today['routes'][number]) => {
    if (!r.trip) return <span className="pill">Not started</span>;
    if (r.trip.endedAt) return <span className="pill ok">Finished {clock(r.trip.endedAt)}{r.trip.endedBy === 'auto' ? ' (auto)' : ''}</span>;
    if (r.trip.stale) return <span className="pill warn"><span className="dot" />No signal since {clock(r.trip.position?.at ?? r.trip.startedAt)}</span>;
    const next = r.trip.stops.find((s) => s.id === r.trip!.nextStopId);
    return <span className="pill accent"><span className="dot" />{next ? `Next: ${next.name}${next.etaMinutes != null ? `, ${next.etaMinutes} min` : ''}` : 'On the road'}</span>;
  };
  return (
    <div className="stack" style={{ gap: 16 }}>
      {confirmEl}
      {change && setup.data && <ChangeModal route={change} setup={setup.data} today={data.date} onClose={() => setChange(null)} />}
      <div className="split" style={{ alignItems: 'start' }}>
        <div className="card stack">
          <div className="card-head" style={{ margin: 0 }}>
            <h2>{sel.name} · {live ? (t.direction === 'to_school' ? 'morning' : 'afternoon') : 'today'}</h2>
            {status(sel)}
          </div>
          <div className="muted small">{live ? t.bus : sel.bus} · driver {live ? t.driver : sel.driver || 'not set'} · {sel.students} students</div>
          <BusMap stops={(t?.stops ?? []).length ? t!.stops.map((s) => ({ ...s, crossed: !!s.crossedAt })) : (setup.data?.routes.find((r) => r.id === sel.id)?.stops ?? []).map((s) => ({ id: s.id, name: s.name, lat: s.lat, lng: s.lng }))}
            bus={live && t.position ? { lat: t.position.lat, lng: t.position.lng, label: t.bus.split(' (')[0], stale: t.stale } : null} />
          {mapNote && <div className="dim small">Plain map. Add a Google Maps key on the server to show streets (see docs/bus-tracking.md).</div>}
          {t && <StopTimeline trip={t} stops={[]} />}
          <div className="row">
            <button className="btn sm ghost" onClick={() => setChange(sel)}>Change bus or driver</button>
            {live && <button className="btn sm ghost" onClick={async () => { if (await ask({ title: `End ${sel.name}’s trip?`, body: 'Do this only if the driver forgot to end it. Parents stop seeing the bus.', confirm: 'End trip', danger: true })) await run(() => api.endTripByOffice(t.id), 'Trip ended.'); }}>End trip</button>}
          </div>
        </div>
        <div className="card">
          <div className="list">
            {data.routes.map((r) => (
              <button key={r.id} className="row between" style={{ background: r.id === sel.id ? 'var(--sf-2)' : 'none', border: 0, textAlign: 'left', color: 'inherit', cursor: 'pointer', paddingInline: 8, borderRadius: 10 }} onClick={() => setOpen(r.id)} aria-pressed={r.id === sel.id}>
                <span><b>{r.name}</b><div className="muted small">{r.bus} · {r.driver || 'no driver'}{r.driverId && r.driverId !== r.mainDriverId ? ' (today)' : ''}</div></span>
                {status(r)}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="card">
        <div className="card-head"><h2>Changes for today and tomorrow</h2><span className="dim small">Parents of that route see these on their bus page, and get a phone alert if they turned alerts on.</span></div>
        <Table head={['Route', 'Day', 'What changed', 'Note', '']} empty="No changes. Every route runs with its usual bus and driver."
          rows={data.changes.map((c) => [<b key="r">{c.routeName}</b>, c.date === data.date ? 'Today' : 'Tomorrow', <span key="l">{c.lines.map((l) => <div key={l}>{l}</div>)}</span>, c.note || <span key="n" className="dim">–</span>,
            <button key="x" className="btn sm ghost" onClick={async () => { if (await ask({ title: 'Take back this change?', body: `${c.routeName} goes back to its usual bus and driver for that day. Parents are told.`, confirm: 'Take back' })) await run(() => api.cancelChange(c.id), 'Change taken back.'); }}>Take back</button>])} />
      </div>
    </div>
  );
}

function ChangeModal({ route, setup, today, onClose }: { route: Today['routes'][number]; setup: Setup; today: string; onClose: () => void }) {
  const { api } = useApp();
  const { run, busy } = useAction();
  const tomorrow = useMemo(() => { const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() + 1); return d.toLocaleDateString('en-CA'); }, [today]);
  const [f, setF] = useState({ date: today, busId: route.busId ?? '', driverId: route.driverId ?? '', note: '' });
  const backup = setup.drivers.find((d) => d.id === route.backupDriverId);
  const label = (id: string) => (id === route.mainDriverId ? ' (main)' : id === route.backupDriverId ? ' (backup)' : '');
  const save = async () => {
    const r = await run(() => api.changeRun({ routeId: route.id, date: f.date, busId: f.busId || null, driverId: f.driverId || null, note: f.note }), 'Saved. Parents of this route are told.');
    if (r) onClose();
  };
  return (
    <Modal open onClose={onClose} title={`Change ${route.name}`}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="field"><span className="label">Day</span><div className="row"><button type="button" className={`btn sm ${f.date === today ? '' : 'ghost'}`} onClick={() => setF({ ...f, date: today })}>Today</button><button type="button" className={`btn sm ${f.date === tomorrow ? '' : 'ghost'}`} onClick={() => setF({ ...f, date: tomorrow })}>Tomorrow</button></div></div>
        <div className="field"><label htmlFor="ch-driver">Driver</label>
          <select id="ch-driver" className="input" value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })}>
            <option value="">No driver</option>
            {setup.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}{label(d.id)}</option>)}
          </select>
          {backup && f.driverId !== backup.id && <button type="button" className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => setF({ ...f, driverId: backup.id })}>Use backup driver: {backup.name}</button>}
        </div>
        <div className="field"><label htmlFor="ch-bus">Bus</label>
          <select id="ch-bus" className="input" value={f.busId} onChange={(e) => setF({ ...f, busId: e.target.value })}>
            <option value="">No bus</option>
            {setup.buses.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.plate}){b.id === route.mainBusId ? ' (usual)' : ''}</option>)}
          </select>
        </div>
        <div className="field"><label htmlFor="ch-note">Note for parents (optional)</label><textarea id="ch-note" className="input" maxLength={300} placeholder="Bus 5 is being repaired. Bus 7 covers Route 4 today, same times." value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        <div className="dim small">Only parents of {route.name} see this. Do it the evening before when you can.</div>
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>Save and tell parents</button></div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- buses

function BusesTab() {
  const { api } = useApp();
  const setup = useLoad(() => api.transportSetup(), []);
  const { run, busy } = useAction();
  const [ask, confirmEl] = useConfirm();
  const [edit, setEdit] = useState<null | { id?: string; plate: string; name: string; seats: number; attendant: string }>(null);
  if (!setup.data) return <Loading />;
  const { buses, routes } = setup.data;
  const routeOf = (busId: string) => routes.find((r) => r.busId === busId);
  const riders = (busId: string) => routeOf(busId)?.stops.reduce((n, s) => n + s.studentIds.length, 0) ?? 0;
  return (
    <div className="card">
      {confirmEl}
      <div className="card-head"><h2>Buses</h2><button className="btn sm" onClick={() => setEdit({ plate: '', name: `Bus ${buses.length + 1}`, seats: 40, attendant: '' })}><Icon name="plus" size={16} />Add bus</button></div>
      <Table head={['Bus', 'Number plate', 'Route', 'Seats', 'Students', 'Attendant', '']} empty="No buses yet. Add the first one."
        rows={buses.map((b) => { const n = riders(b.id); return [
          <b key="n">{b.name}</b>, <span key="p" className="num">{b.plate}</span>, routeOf(b.id)?.name ?? <span key="r" className="pill warn">No route</span>, b.seats,
          n > b.seats ? <span key="s" className="pill bad">{n} · over by {n - b.seats}</span> : n, b.attendant || <span key="a" className="dim">–</span>,
          <span key="x" className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><button className="btn sm ghost" onClick={() => setEdit({ id: b.id, plate: b.plate, name: b.name, seats: b.seats, attendant: b.attendant ?? '' })}>Edit</button>
            <button className="btn sm ghost" onClick={async () => { if (await ask({ title: `Remove ${b.name}?`, body: 'You can add it again later.', confirm: 'Remove bus', danger: true })) await run(() => api.removeBus(b.id), `${b.name} removed.`); }}>Remove</button></span>,
        ]; })} />
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? `Edit ${edit.name}` : 'Add a bus'}>
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.saveBus(edit), edit.id ? 'Bus saved.' : 'Bus added.')) setEdit(null); }}>
            <div className="grid cols-2" style={{ gap: 12 }}>
              <div className="field"><label htmlFor="b-name">Name parents know</label><input id="b-name" className="input" placeholder="Bus 5" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
              <div className="field"><label htmlFor="b-plate">Number plate</label><input id="b-plate" className="input" placeholder="TN 38 AB 1234" value={edit.plate} onChange={(e) => setEdit({ ...edit, plate: e.target.value })} /></div>
              <div className="field"><label htmlFor="b-seats">Seats</label><input id="b-seats" type="number" min={5} max={90} className="input" value={edit.seats} onChange={(e) => setEdit({ ...edit, seats: Number(e.target.value) })} /></div>
              <div className="field"><label htmlFor="b-att">Attendant (optional)</label><input id="b-att" className="input" value={edit.attendant} onChange={(e) => setEdit({ ...edit, attendant: e.target.value })} /></div>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn" disabled={busy}>{edit.id ? 'Save' : 'Add bus'}</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- drivers

function DriversTab() {
  const { api } = useApp();
  const setup = useLoad(() => api.transportSetup(), []);
  const { run, busy } = useAction();
  const [ask, confirmEl] = useConfirm();
  const [edit, setEdit] = useState<null | { id?: string; name: string; phone: string }>(null);
  if (!setup.data) return <Loading />;
  const { drivers, routes } = setup.data;
  const duties = (id: string) => [...routes.filter((r) => r.driverId === id).map((r) => `${r.name} (main)`), ...routes.filter((r) => r.backupDriverId === id).map((r) => `${r.name} (backup)`)];
  return (
    <div className="card">
      {confirmEl}
      <div className="card-head"><h2>Drivers</h2><button className="btn sm" onClick={() => setEdit({ name: '', phone: '' })}><Icon name="plus" size={16} />Add driver</button></div>
      <p className="muted small" style={{ marginTop: 0 }}>Drivers sign in on their phone with this mobile number and an SMS code. They can only start and end bus trips; they see no student or school records.</p>
      <Table head={['Driver', 'Mobile', 'Routes', '']} empty="No drivers yet. Add each driver and backup driver."
        rows={drivers.map((d) => [<b key="n">{d.name}</b>, <span key="p" className="num">{d.phone}</span>, duties(d.id).join(', ') || <span key="r" className="dim">Not on a route</span>,
          <span key="x" className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><button className="btn sm ghost" onClick={() => setEdit({ id: d.id, name: d.name, phone: d.phone })}>Edit</button>
            <button className="btn sm ghost" onClick={async () => { if (await ask({ title: `Remove ${d.name}?`, body: 'They will no longer be able to sign in.', confirm: 'Remove driver', danger: true })) await run(() => api.removeDriver(d.id), `${d.name} removed.`); }}>Remove</button></span>])} />
      {edit && (
        <Modal open onClose={() => setEdit(null)} title={edit.id ? `Edit ${edit.name}` : 'Add a driver'}>
          <form className="stack" onSubmit={async (e) => { e.preventDefault(); if (await run(() => (edit.id ? api.updateDriver(edit.id, { name: edit.name, phone: edit.phone }) : api.addDriver(edit)), edit.id ? 'Driver saved.' : 'Driver added. They can sign in now.')) setEdit(null); }}>
            <div className="field"><label htmlFor="d-name">Name</label><input id="d-name" className="input" placeholder="Mr. R. Selvam" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="d-phone">Mobile number</label><input id="d-phone" className="input" inputMode="numeric" maxLength={10} placeholder="10 digits" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value.replace(/\D/g, '') })} /></div>
            <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancel</button><button className="btn" disabled={busy}>{edit.id ? 'Save' : 'Add driver'}</button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- routes and stops

type StopDraft = { id?: string; name: string; time: string; where: string; studentIds: string[] };
type RouteDraft = { id?: string; name: string; busId: string; driverId: string; backupDriverId: string; stops: StopDraft[] };

const whereOf = (lat: number | null, lng: number | null) => (lat === null || lng === null ? '' : `${lat}, ${lng}`);
/** "11.0247, 76.9437", or a Google Maps link with @lat,lng or ?q=lat,lng in it. */
function parseWhere(s: string): { lat: number | null; lng: number | null } | null {
  const t = s.trim();
  if (!t) return { lat: null, lng: null };
  const m = t.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
}

function RoutesTab() {
  const { api } = useApp();
  const setup = useLoad(() => api.transportSetup(), []);
  const students = useLoad(() => api.listStudents(), []);
  const { run } = useAction();
  const [ask, confirmEl] = useConfirm();
  const [open, setOpen] = useState('');
  const [edit, setEdit] = useState<RouteDraft | null>(null);
  if (!setup.data) return <Loading />;
  const { routes, buses, drivers } = setup.data;
  const sel = routes.find((r) => r.id === open) ?? routes[0];
  const busName = (id: string | null) => buses.find((b) => b.id === id)?.name ?? 'No bus';
  const driverName = (id: string | null) => drivers.find((d) => d.id === id)?.name ?? '–';
  const draftOf = (r: Setup['routes'][number]): RouteDraft => ({ id: r.id, name: r.name, busId: r.busId ?? '', driverId: r.driverId ?? '', backupDriverId: r.backupDriverId ?? '', stops: r.stops.map((s) => ({ id: s.id, name: s.name, time: s.time, where: whereOf(s.lat, s.lng), studentIds: s.studentIds })) });
  return (
    <div className="split" style={{ alignItems: 'start' }}>
      {confirmEl}
      <div className="card">
        <div className="card-head"><h2>Routes</h2><button className="btn sm" onClick={() => setEdit({ name: `Route ${routes.length + 1}`, busId: '', driverId: '', backupDriverId: '', stops: [{ name: '', time: '07:00', where: '', studentIds: [] }, { name: 'School', time: '07:40', where: '', studentIds: [] }] })}><Icon name="plus" size={16} />Add route</button></div>
        <Table head={['Route', 'Bus', 'Driver', 'Backup', 'Stops', 'Students']} empty="No routes yet."
          rows={routes.map((r) => [
            <button key="r" className="btn sm ghost" aria-pressed={sel?.id === r.id} onClick={() => setOpen(r.id)}><b>{r.name}</b></button>,
            r.busId ? busName(r.busId) : <span key="b" className="pill warn">No bus</span>, driverName(r.driverId), driverName(r.backupDriverId), r.stops.length, r.stops.reduce((n, s) => n + s.studentIds.length, 0)])} />
      </div>
      {sel && (
        <div className="card stack">
          <div className="card-head" style={{ margin: 0 }}><h2>{sel.name}</h2><span className="row" style={{ gap: 6 }}><button className="btn sm ghost" onClick={() => setEdit(draftOf(sel))}>Edit</button><button className="btn sm ghost" onClick={async () => { if (await ask({ title: `Remove ${sel.name}?`, body: `Its ${sel.stops.length} stops and student pickups are removed.`, confirm: 'Remove route', danger: true })) await run(() => api.removeRoute(sel.id), `${sel.name} removed.`); }}>Remove</button></span></div>
          <div className="muted small">{busName(sel.busId)} · driver {driverName(sel.driverId)} · backup {driverName(sel.backupDriverId)}</div>
          <BusMap stops={sel.stops} bus={null} height={260} />
          <ol className="list" style={{ margin: 0, paddingLeft: 0, listStyle: 'none' }}>
            {sel.stops.map((s, i) => (
              <li key={s.id}>
                <div className="row between"><span><span className="pill" style={{ marginRight: 8 }}>{i + 1}</span><b>{s.name}</b>{s.lat === null && <span className="pill warn" style={{ marginLeft: 8 }}>Not on map</span>}</span><span className="dim small num">{s.time.replace(/^0/, '')} · {s.studentIds.length} students</span></div>
                {s.students.length > 0 && <div className="dim small" style={{ marginTop: 4 }}>{s.students.map((x) => `${x.name} (${x.classLabel})`).join(', ')}</div>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {edit && <RouteModal draft={edit} setup={setup.data} students={students.data ?? []} onClose={() => setEdit(null)} />}
    </div>
  );
}

function RouteModal({ draft, setup, students, onClose }: { draft: RouteDraft; setup: Setup; students: Result<'listStudents'>; onClose: () => void }) {
  const { api, toast } = useApp();
  const { run, busy } = useAction();
  const [f, setF] = useState<RouteDraft>(draft);
  const [pickFor, setPickFor] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const setStop = (i: number, p: Partial<StopDraft>) => setF({ ...f, stops: f.stops.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const move = (i: number, d: -1 | 1) => { const s = [...f.stops]; const j = i + d; if (j < 0 || j >= s.length) return; [s[i], s[j]] = [s[j], s[i]]; setF({ ...f, stops: s }); };
  const here = (i: number) => {
    if (!navigator.geolocation) { toast('This phone cannot share its location.', 'err'); return; }
    navigator.geolocation.getCurrentPosition((p) => setStop(i, { where: `${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}` }), (e) => toast(`Could not get your location: ${e.message}`, 'err'), { enableHighAccuracy: true, timeout: 20000 });
  };
  const otherRoute = useMemo(() => { const m = new Map<string, string>(); for (const r of setup.routes) if (r.id !== f.id) for (const s of r.stops) for (const id of s.studentIds) m.set(id, r.name); return m; }, [setup.routes, f.id]);
  const bad = f.stops.map((s) => parseWhere(s.where)).findIndex((w) => w === null);
  const save = async () => {
    if (bad >= 0) { toast(`Stop ${bad + 1}: the map position must look like 11.0247, 76.9437`, 'err'); return; }
    const r = await run(() => api.saveRoute({ id: f.id, name: f.name, busId: f.busId || null, driverId: f.driverId || null, backupDriverId: f.backupDriverId || null,
      stops: f.stops.map((s) => ({ id: s.id, name: s.name, time: s.time, ...parseWhere(s.where)!, studentIds: s.studentIds })) }), 'Route saved.');
    if (r) onClose();
  };
  const picking = pickFor !== null ? f.stops[pickFor] : null;
  const shown = students.filter((s) => !q || s.name.toLowerCase().includes(q.toLowerCase()) || s.classLabel.toLowerCase().includes(q.toLowerCase())).slice(0, 200);
  return (
    <Modal open onClose={onClose} title={f.id ? `Edit ${draft.name}` : 'Add a route'} wide>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid cols-2" style={{ gap: 12 }}>
          <div className="field"><label htmlFor="rt-name">Route name</label><input id="rt-name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="rt-bus">Bus</label><select id="rt-bus" className="input" value={f.busId} onChange={(e) => setF({ ...f, busId: e.target.value })}><option value="">No bus yet</option>{setup.buses.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.plate})</option>)}</select></div>
          <div className="field"><label htmlFor="rt-drv">Main driver</label><select id="rt-drv" className="input" value={f.driverId} onChange={(e) => setF({ ...f, driverId: e.target.value })}><option value="">Not set</option>{setup.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
          <div className="field"><label htmlFor="rt-bk">Backup driver</label><select id="rt-bk" className="input" value={f.backupDriverId} onChange={(e) => setF({ ...f, backupDriverId: e.target.value })}><option value="">Not set</option>{setup.drivers.filter((d) => d.id !== f.driverId).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
        </div>
        <div className="dim small">Stops in morning order, first pickup first and the school last. The afternoon trip runs the other way. For the map position, stand at the stop and tap “Here”, or paste latitude, longitude from Google Maps.</div>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>#</th><th>Stop</th><th>Pickup</th><th>Map position</th><th>Students</th><th /></tr></thead>
          <tbody>{f.stops.map((s, i) => (
            <tr key={s.id ?? `n${i}`}>
              <td className="num">{i + 1}</td>
              <td><input aria-label={`Stop ${i + 1} name`} className="input" value={s.name} onChange={(e) => setStop(i, { name: e.target.value })} /></td>
              <td><input aria-label={`Stop ${i + 1} time`} type="time" className="input" style={{ width: 120 }} value={s.time} onChange={(e) => setStop(i, { time: e.target.value })} /></td>
              <td><div className="row" style={{ flexWrap: 'nowrap', gap: 6 }}><input aria-label={`Stop ${i + 1} map position`} className="input" style={{ minWidth: 170, borderColor: parseWhere(s.where) ? undefined : 'var(--bad)' }} placeholder="11.0247, 76.9437" value={s.where} onChange={(e) => setStop(i, { where: e.target.value })} /><button type="button" className="btn sm ghost" onClick={() => here(i)} title="Use this phone’s location">Here</button></div></td>
              <td><button type="button" className="btn sm ghost" onClick={() => { setPickFor(i); setQ(''); }}>{s.studentIds.length} students</button></td>
              <td><span className="row" style={{ flexWrap: 'nowrap', gap: 4 }}><button type="button" className="btn sm ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}>↑</button><button type="button" className="btn sm ghost" aria-label="Move down" disabled={i === f.stops.length - 1} onClick={() => move(i, 1)}>↓</button><button type="button" className="btn sm ghost" disabled={f.stops.length <= 2} onClick={() => setF({ ...f, stops: f.stops.filter((_, j) => j !== i) })}>Remove</button></span></td>
            </tr>
          ))}</tbody>
        </table></div>
        <button type="button" className="btn sm ghost" style={{ alignSelf: 'flex-start' }} onClick={() => { const s = [...f.stops]; s.splice(Math.max(0, s.length - 1), 0, { name: '', time: s[Math.max(0, s.length - 2)]?.time ?? '07:00', where: '', studentIds: [] }); setF({ ...f, stops: s }); }}><Icon name="plus" size={16} />Add stop before the school</button>
        {picking && pickFor !== null && (
          <div className="card stack" style={{ background: 'var(--sf-2)' }}>
            <div className="row between"><b>Students at {picking.name || `stop ${pickFor + 1}`}</b><button type="button" className="btn sm" onClick={() => setPickFor(null)}>Done</button></div>
            <input className="input" placeholder="Search by name or class, e.g. 10-A" value={q} onChange={(e) => setQ(e.target.value)} />
            <div style={{ maxHeight: 260, overflow: 'auto' }} className="stack">
              {shown.map((st) => {
                const on = picking.studentIds.includes(st.id);
                const elsewhereHere = f.stops.findIndex((x, j) => j !== pickFor && x.studentIds.includes(st.id));
                const note = elsewhereHere >= 0 ? `now at ${f.stops[elsewhereHere].name || `stop ${elsewhereHere + 1}`}` : otherRoute.get(st.id) ? `now on ${otherRoute.get(st.id)}` : '';
                return (
                  <label key={st.id} className="row" style={{ gap: 8 }}>
                    <input type="checkbox" checked={on} onChange={() => {
                      const stops = f.stops.map((x, j) => ({ ...x, studentIds: j === pickFor ? (on ? x.studentIds.filter((id) => id !== st.id) : [...x.studentIds, st.id]) : x.studentIds.filter((id) => id !== st.id) }));
                      setF({ ...f, stops });
                    }} />
                    <span>{st.name} <span className="dim small">{st.classLabel}{note && ` · ${note} (ticking moves them here)`}</span></span>
                  </label>
                );
              })}
            </div>
          </div>
        )}
        <div className="row" style={{ justifyContent: 'flex-end' }}><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>Save route</button></div>
      </form>
    </Modal>
  );
}
