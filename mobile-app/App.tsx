import { useCallback, useEffect, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, api, onServerWaking, type Config, type Me } from './src/api';
import { token } from './src/store';
import { Btn, C, ErrorBox, Loading, s } from './src/ui';
import { StaffHome } from './src/staff';
import { FamilyHome } from './src/family';
import { DriverHome } from './src/bus';
import { Header } from './src/staff';

/**
 * Enticra School: the phone app for teachers, principals, parents and students. It signs in with the
 * same mobile number and SMS code as the website and uses the same server (apps/api).
 */
export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [state, setState] = useState<'loading' | 'signin' | 'in' | 'offline'>('loading');
  const [error, setError] = useState('');
  const [waking, setWaking] = useState(false);
  useEffect(() => onServerWaking(setWaking), []);

  const boot = useCallback(async () => {
    setState('loading'); setError('');
    if (!(await token.get())) { setState('signin'); return; }
    try { setMe(await api.me()); setState('in'); }
    catch (e) {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { await token.clear(); setState('signin'); return; }
      setError((e as Error).message); setState('offline');
    }
  }, []);
  useEffect(() => { void boot(); }, [boot]);

  const signOut = () => Alert.alert('Sign out?', '', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: async () => { await api.logout(); await token.clear(); setMe(null); setState('signin'); } },
  ]);

  const role = me?.user.role;
  return (
    <SafeAreaProvider>
      <StatusBar style={state === 'in' ? 'light' : 'dark'} />
      {/* Screens with bottom tabs pad the bottom themselves; the others keep clear of the gesture bar here. */}
      <SafeAreaView style={[s.page, state === 'in' && { backgroundColor: C.ink }]} edges={state === 'in' && role !== 'driver' && role !== 'enticra_admin' ? ['top', 'left', 'right'] : ['top', 'left', 'right', 'bottom']}>
        <View style={[s.page]}>
          {waking && <View style={s.banner}><Text style={{ color: C.amber }}>The school server is waking up. This can take up to a minute…</Text></View>}
          {state === 'loading' && <Loading />}
          {state === 'offline' && <View style={s.pad}><ErrorBox message={error} onRetry={boot} /></View>}
          {state === 'signin' && <SignIn onDone={(m) => { setMe(m); setState('in'); }} />}
          {state === 'in' && me && (role === 'teacher' || role === 'principal') && <StaffHome me={me} onSignOut={signOut} />}
          {state === 'in' && me && (role === 'parent' || role === 'student') && <FamilyHome me={me} onSignOut={signOut} />}
          {state === 'in' && me && role === 'driver' && (
            <View style={{ flex: 1 }}>
              <Header title={me.user.name} sub={['Bus driver', me.school?.shortName].filter(Boolean).join(' · ')} onSignOut={signOut} />
              <View style={s.page}><DriverHome /></View>
            </View>
          )}
          {state === 'in' && me && role === 'enticra_admin' && (
            <View style={[s.pad, { backgroundColor: C.bg, flex: 1 }]}>
              <Text style={s.h1}>Hello, {me.user.name}</Text>
              <Text style={[s.mu, { marginTop: 8 }]}>Enticra staff use the website for school setup.</Text>
              <Btn kind="ghost" label="Sign out" onPress={signOut} />
            </View>
          )}
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

function SignIn({ onDone }: { onDone: (me: Me) => void }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [config, setConfig] = useState<Config | null>(null);
  useEffect(() => { api.config().then(setConfig, () => {}); }, []);
  const demo = !!config?.devMode;
  // Sample accounts to tap while the server runs in demo mode (no SMS is sent then; the code is 123456).
  // Up to two of each kind of account from the first sample school, so drivers are never cut off the end of the list.
  const accounts = config?.demoAccounts ?? [];
  const firstSchool = accounts.find((a) => a.role !== 'enticra_admin')?.school;
  const samples = (['principal', 'teacher', 'parent', 'student', 'driver'] as const).flatMap((role) => {
    const mine = accounts.filter((a) => a.role === role);
    return (mine.some((a) => a.school === firstSchool) ? mine.filter((a) => a.school === firstSchool) : mine).slice(0, 2);
  });

  const go = async () => {
    setBusy(true); setError('');
    try {
      if (!sent) { await api.requestCode(phone); setSent(true); if (demo) setCode('123456'); }
      else {
        const { token: t, ...me } = await api.verify(phone, code);
        await token.set(t);
        onDone(me);
      }
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={[s.pad, { paddingTop: 48 }]} keyboardShouldPersistTaps="handled">
        <Text style={[s.small, { color: C.or, fontWeight: '700', letterSpacing: 1 }]}>ENTICRA SCHOOL</Text>
        <Text style={[s.h1, { marginTop: 6 }]}>Sign in</Text>
        <Text style={[s.mu, { marginTop: 6 }]}>Use the mobile number your school has for you. We send a 6-digit code by SMS.</Text>
        <Text style={s.label}>Mobile number</Text>
        <TextInput style={s.input} keyboardType="phone-pad" value={phone} editable={!sent} placeholder="10 digits" placeholderTextColor={C.dim}
          onChangeText={(t) => setPhone(t.replace(/\D/g, '').slice(-10))} textContentType="telephoneNumber" autoComplete="tel" />
        {sent && (<>
          <Text style={s.label}>Code from SMS</Text>
          <TextInput style={s.input} keyboardType="number-pad" maxLength={6} value={code} placeholder="6 digits" placeholderTextColor={C.dim} autoFocus
            onChangeText={(t) => setCode(t.replace(/\D/g, ''))} textContentType="oneTimeCode" autoComplete="sms-otp" />
          <Text style={[s.small, { marginTop: 8 }]}>{demo ? 'Demo mode: no SMS is sent. The code is 123456 (filled in for you).' : 'If this number is registered with the school, the code arrives in a few seconds. Not registered? Ask the school office to add it.'}</Text>
        </>)}
        {!!error && <ErrorBox message={error} />}
        <Btn label={sent ? 'Sign in' : 'Send code'} onPress={go} busy={busy} disabled={phone.length !== 10 || (sent && code.length !== 6)} />
        {!sent && demo && samples.length > 0 && (
          <View style={{ marginTop: 28 }}>
            <Text style={s.label}>Demo mode: no SMS is sent and the code is always 123456. Tap a sample account, or type any number the school added (for example a driver added on the website), then Send code.</Text>
            {samples.map((a) => (
              <Pressable key={a.phone} onPress={() => setPhone(a.phone)} style={[s.card, { marginTop: 8, paddingVertical: 12 }]}>
                <Text style={{ color: C.tx, fontWeight: '600' }}>{a.name}</Text>
                <Text style={s.small}>{a.role[0].toUpperCase() + a.role.slice(1)} · {a.school} · {a.phone}</Text>
              </Pressable>
            ))}
          </View>
        )}
        {sent && <Pressable onPress={() => { setSent(false); setCode(''); setError(''); }}><Text style={[s.link, { marginTop: 16, textAlign: 'center' }]}>Change number</Text></Pressable>}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
