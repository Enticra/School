import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { api, type DemoAccount, type MyRoutes, type TripView } from './src/api';
import { flush, startTracking, stopTracking } from './src/locationTask';
import { status, token, trip, type ActiveTrip, type TripStatus } from './src/store';

const C = { navy: '#1B3A6B', orange: '#D9822B', red: '#B42318', green: '#1F8A5B', bg: '#F4F7F7', card: '#FFFFFF', mu: '#5B6B6E', warnBg: '#FFF3D6', warn: '#9A6200' };
const clock = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '–');

/**
 * Enticra Driver: the school bus driver's app. Sign in with the mobile number the school added,
 * pick the route, tap Start. The bus location goes to the school server every 5 seconds, also with
 * the screen locked, until the driver taps End trip or the bus reaches the last stop.
 */
export default function App() {
  const [screen, setScreen] = useState<'loading' | 'signin' | 'routes' | 'trip'>('loading');
  const [name, setName] = useState('');
  const boot = useCallback(async () => {
    if (!(await token.get())) { setScreen('signin'); return; }
    try {
      const me = await api.me();
      if (me.user.role !== 'driver') { await token.clear(); setScreen('signin'); Alert.alert('Drivers only', 'This app is for school bus drivers. Parents and staff use the school website.'); return; }
      setName(me.user.name);
      setScreen((await trip.get()) ? 'trip' : 'routes');
    } catch (e) {
      // Keep a trip running even if the server cannot be reached right now.
      if ((e as { status?: number }).status === 401) { setScreen((await trip.get()) ? 'trip' : 'signin'); return; }
      setScreen((await trip.get()) ? 'trip' : 'routes');
    }
  }, []);
  useEffect(() => { void boot(); }, [boot]);
  return (
    <SafeAreaProvider>
    {/* Keeps clear of the notch, the status bar, the gesture bar and rounded corners in landscape. */}
    <SafeAreaView style={s.page} edges={['top', 'bottom', 'left', 'right']}>
      <StatusBar style="dark" />
      {screen === 'loading' && <ActivityIndicator style={{ marginTop: 80 }} color={C.navy} />}
      {screen === 'signin' && <SignIn onDone={boot} />}
      {screen === 'routes' && <Routes name={name} onStarted={() => setScreen('trip')} onSignOut={async () => { await api.logout(); await token.clear(); setScreen('signin'); }} />}
      {screen === 'trip' && <Trip onEnded={() => setScreen('routes')} onSignIn={() => setScreen('signin')} />}
    </SafeAreaView>
    </SafeAreaProvider>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // Demo mode (no real SMS yet): the server lists sample drivers and every code is 123456.
  const [demo, setDemo] = useState<{ on: boolean; drivers: DemoAccount[] }>({ on: false, drivers: [] });
  const loadDemo = useCallback(() => { api.config().then((c) => setDemo({ on: c.devMode, drivers: c.demoAccounts.filter((a) => a.role === 'driver') }), () => {}); }, []);
  useEffect(loadDemo, [loadDemo]);
  const signInAs = async (p: string) => {
    setBusy(true); setError(''); setPhone(p);
    try {
      await api.requestCode(p);
      const r = await api.verify(p, '123456');
      if (r.user.role !== 'driver') { setError('This number is not a bus driver. Ask the school office.'); return; }
      await token.set(r.token);
      onDone();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const go = async () => {
    setBusy(true); setError('');
    try {
      if (!sent) { await api.requestCode(phone); setSent(true); if (demo.on) setCode('123456'); }
      else {
        const r = await api.verify(phone, code);
        if (r.user.role !== 'driver') { setError('This number is not a bus driver. Ask the school office.'); return; }
        await token.set(r.token);
        onDone();
      }
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <Text style={s.h1}>Enticra Driver</Text>
      <Text style={s.mu}>Sign in with the mobile number the school office added for you.</Text>
      <Text style={s.label}>Mobile number</Text>
      <TextInput style={s.input} keyboardType="phone-pad" value={phone} onChangeText={(t) => setPhone(t.replace(/\D/g, '').slice(-10))} editable={!sent} placeholder="10 digits" />
      {sent && (<>
        <Text style={s.label}>Code from SMS</Text>
        <TextInput style={s.input} keyboardType="number-pad" maxLength={6} value={code} onChangeText={(t) => setCode(t.replace(/\D/g, ''))} placeholder="6 digits" autoFocus />
      </>)}
      {!!error && <Text style={s.err}>{error}</Text>}
      <Btn label={sent ? 'Sign in' : 'Send code'} onPress={go} disabled={busy || phone.length !== 10 || (sent && code.length !== 6)} />
      {sent && <Pressable onPress={() => { setSent(false); setCode(''); }}><Text style={[s.mu, { marginTop: 14, textAlign: 'center' }]}>Change number</Text></Pressable>}
      {sent && demo.on && <Text style={[s.mu, { marginTop: 8 }]}>Demo mode: no SMS is sent. The code is 123456 (filled in for you).</Text>}
      {!sent && demo.on && (
        <View style={{ marginTop: 20, gap: 8 }}>
          <Text style={s.label}>Demo mode: no SMS is sent. Tap a sample driver to sign in, or type a driver's number above (the code is 123456).</Text>
          {demo.drivers.map((d) => (
            <Pressable key={d.phone} onPress={() => signInAs(d.phone)} disabled={busy} style={[s.card, { marginTop: 0 }]}>
              <Text style={s.h2}>{d.name}</Text>
              <Text style={s.mu}>Bus driver · {d.school} · {d.phone}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

/** Asks for location "all the time", explaining first because Android opens its settings page for it. */
async function askLocation(): Promise<boolean> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') { Alert.alert('Location needed', 'Allow location so parents can see the bus.', [{ text: 'Open settings', onPress: () => Linking.openSettings() }, { text: 'Cancel' }]); return false; }
  const bg = await Location.getBackgroundPermissionsAsync();
  if (bg.status === 'granted') return true;
  const ok = await new Promise<boolean>((resolve) => Alert.alert('One more step', 'So the bus keeps showing when the screen locks, choose “Allow all the time” on the next screen.', [{ text: 'Continue', onPress: () => resolve(true) }, { text: 'Cancel', onPress: () => resolve(false) }]));
  if (!ok) return false;
  const r = await Location.requestBackgroundPermissionsAsync();
  if (r.status !== 'granted') { Alert.alert('Location “all the time” is off', 'The trip will stop sending when the screen locks. Open settings and choose Allow all the time.', [{ text: 'Open settings', onPress: () => Linking.openSettings() }, { text: 'Start anyway', onPress: () => {} }]); }
  return true;
}

function Routes({ name, onStarted, onSignOut }: { name: string; onStarted: () => void; onSignOut: () => void }) {
  const [data, setData] = useState<MyRoutes | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => { setError(''); api.myRoutes().then(setData, (e: Error) => setError(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  const begin = async (t: TripView, routeName: string) => {
    const active: ActiveTrip = { id: t.id, routeName, bus: t.bus, direction: t.direction };
    await trip.set(active);
    await status.patch({ view: t, ended: false, error: null, signedOut: false });
    await startTracking();
    onStarted();
  };
  // A trip started earlier (app reinstalled, or started on the website) carries on here.
  useEffect(() => { if (data?.activeTrip) void begin(data.activeTrip, data.activeTrip.routeName).catch(() => {}); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const start = async (routeId: string, routeName: string, direction: 'to_school' | 'from_school') => {
    setBusy(true);
    try {
      if (!(await askLocation())) return;
      const t = await api.startTrip(routeId, direction);
      await begin(t, routeName);
    } catch (e) { Alert.alert('Could not start', (e as Error).message); } finally { setBusy(false); }
  };
  const morning = new Date().getHours() < 12;
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <View style={s.rowBetween}><Text style={s.h1}>Start a trip</Text><Pressable onPress={onSignOut}><Text style={s.mu}>Sign out</Text></Pressable></View>
      <Text style={s.mu}>{name ? `${name}. ` : ''}Mount the phone and plug in the charger before you start.</Text>
      {!data && !error && <ActivityIndicator style={{ marginTop: 30 }} color={C.navy} />}
      {!!error && <><Text style={s.err}>{error}</Text><Btn label="Try again" onPress={load} ghost /></>}
      {data && !data.routes.length && <Text style={[s.card, s.mu]}>You are not on any route today. Please ask the school office.</Text>}
      {data?.routes.map((r) => (
        <View key={r.id} style={s.card}>
          <View style={s.rowBetween}><Text style={[s.h2, { flex: 1 }]}>{r.name}</Text><Text style={s.pill} numberOfLines={1} maxFontSizeMultiplier={1.4}>{r.role === 'main' ? 'Your route' : r.role === 'backup' ? 'Backup' : 'Given to you today'}</Text></View>
          <Text style={s.mu}>{r.bus} · {r.stops} stops</Text>
          {!!r.note && <Text style={s.note}>{r.note}</Text>}
          {r.runningBy ? <Text style={s.note}>{r.runningBy} is running this route now.</Text> : (<>
            <Btn label="Start morning trip" onPress={() => start(r.id, r.name, 'to_school')} disabled={busy} ghost={!morning} />
            <Btn label="Start afternoon trip" onPress={() => start(r.id, r.name, 'from_school')} disabled={busy} ghost={morning} />
          </>)}
        </View>
      ))}
    </ScrollView>
  );
}

function Trip({ onEnded, onSignIn }: { onEnded: () => void; onSignIn: () => void }) {
  const [t, setT] = useState<ActiveTrip | null>(null);
  const [st, setSt] = useState<TripStatus | null>(null);
  const [running, setRunning] = useState(true);
  const refresh = useCallback(async () => {
    setT(await trip.get());
    setSt(await status.get());
    setRunning(await Location.hasStartedLocationUpdatesAsync('enticra-bus-location').catch(() => false));
  }, []);
  useEffect(() => {
    void refresh();
    const id = setInterval(refresh, 2000);
    const sub = AppState.addEventListener('change', (a) => { if (a === 'active') { void flush(); void refresh(); } });
    return () => { clearInterval(id); sub.remove(); };
  }, [refresh]);
  const finish = async () => { await stopTracking(); await trip.clear(); onEnded(); };
  const end = () => Alert.alert('End this trip?', 'Parents stop seeing the bus. Do this at the last stop.', [{ text: 'Cancel', style: 'cancel' }, { text: 'End trip', style: 'destructive', onPress: async () => {
    if (!t) return finish();
    await flush();
    try { await api.endTrip(t.id); await finish(); }
    catch (e) {
      if ((e as { status?: number }).status === 404) return finish();
      Alert.alert('Could not reach the server', 'The trip will end by itself at the last stop. End it here anyway?', [{ text: 'Keep running' }, { text: 'End here', style: 'destructive', onPress: finish }]);
    }
  } }]);
  if (!t) return <ActivityIndicator style={{ marginTop: 80 }} color={C.navy} />;
  const view = st?.view as TripView | null;
  const next = view?.stops.find((x) => x.id === view.nextStopId);
  if (st?.ended) {
    return (
      <View style={s.pad}>
        <Text style={s.h1}>Trip finished</Text>
        <Text style={s.mu}>The bus reached the last stop, so the trip ended by itself.</Text>
        <Btn label="Done" onPress={finish} />
      </View>
    );
  }
  const age = st?.sentAt ? (Date.now() - new Date(st.sentAt).getTime()) / 1000 : Infinity;
  return (
    <ScrollView contentContainerStyle={s.pad}>
      <Text style={s.eyebrow}>{t.routeName} · {t.direction === 'to_school' ? 'morning' : 'afternoon'}</Text>
      <Text style={s.h1}>{next ? `Next: ${next.name}` : 'On the road'}</Text>
      <Text style={s.mu}>{t.bus}. You can lock the screen; the location keeps going.</Text>
      {st?.signedOut && <View style={[s.card, { backgroundColor: C.red }]}><Text style={s.white}>Signed out by the server. Sign in again to keep sending the bus location. Nothing is lost.</Text><Btn label="Sign in" onPress={onSignIn} ghost /></View>}
      {!running && <View style={[s.card, { backgroundColor: C.red }]}><Text style={s.white}>Location is not running.</Text><Btn label="Restart location" onPress={() => startTracking().then(refresh, (e) => Alert.alert('Could not start location', String(e)))} ghost /></View>}
      {!!st?.error && !st.signedOut && age > 20 && <Text style={s.note}>{st.error} {st.queued} locations are waiting and will be sent when the signal comes back.</Text>}
      <View style={s.row}>
        <Stat label="Last location" value={clock(st?.lastFixAt)} />
        <Stat label="Last sent" value={clock(st?.sentAt)} />
        <Stat label="Waiting" value={String(st?.queued ?? 0)} />
      </View>
      <View style={s.card}>
        {(view?.stops ?? []).map((x) => (
          <View key={x.id} style={[s.rowBetween, { paddingVertical: 8, borderBottomWidth: 1, borderColor: '#E4EAEA' }]}>
            <Text style={{ flex: 1, fontWeight: x.id === view?.nextStopId ? '700' : '400', color: x.crossedAt ? C.green : '#0B1F22' }}>{x.crossedAt ? '✓ ' : ''}{x.name}</Text>
            <Text style={s.mu}>{x.crossedAt ? clock(x.crossedAt) : x.etaMinutes != null ? `${x.etaMinutes} min` : x.time}</Text>
          </View>
        ))}
        {!view && <Text style={s.mu}>Waiting for the first location…</Text>}
      </View>
      <Btn label="End trip" onPress={end} danger />
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  // Three side by side; they wrap to the next line on narrow phones or with large text.
  return <View style={[s.card, { flexGrow: 1, flexBasis: 96, marginTop: 0 }]}><Text style={s.mu} numberOfLines={1} maxFontSizeMultiplier={1.4}>{label}</Text><Text style={s.h2} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.4}>{value}</Text></View>;
}

function Btn({ label, onPress, disabled, ghost, danger }: { label: string; onPress: () => void; disabled?: boolean; ghost?: boolean; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[s.btn, ghost && s.btnGhost, danger && { backgroundColor: C.red }, disabled && { opacity: 0.5 }]}>
      <Text style={[s.btnText, ghost && { color: C.navy }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.4}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  // On tablets and in landscape the content stays a readable column in the middle.
  pad: { padding: 20, paddingTop: 24, gap: 8, width: '100%', maxWidth: 640, alignSelf: 'center' },
  h1: { fontSize: 26, fontWeight: '700', color: '#0B1F22' },
  h2: { fontSize: 18, fontWeight: '700', color: '#0B1F22' },
  eyebrow: { fontSize: 12, fontWeight: '700', letterSpacing: 1, color: C.mu, textTransform: 'uppercase' },
  mu: { color: C.mu, fontSize: 15 },
  label: { marginTop: 16, fontWeight: '600', color: C.mu },
  input: { backgroundColor: C.card, borderRadius: 12, borderWidth: 1, borderColor: '#CBD5D6', padding: 14, fontSize: 20, letterSpacing: 2 },
  err: { color: C.red, marginTop: 10 },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, marginTop: 12, gap: 6 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  pill: { backgroundColor: '#E8EEEE', color: C.mu, paddingHorizontal: 10, paddingVertical: 3, borderRadius: 99, fontSize: 12, overflow: 'hidden' },
  note: { backgroundColor: C.warnBg, color: C.warn, padding: 12, borderRadius: 12, marginTop: 8 },
  white: { color: '#fff', fontWeight: '600' },
  btn: { backgroundColor: C.orange, borderRadius: 99, paddingVertical: 16, paddingHorizontal: 16, alignItems: 'center', marginTop: 14 },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1.5, borderColor: C.navy },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 17 },
});
