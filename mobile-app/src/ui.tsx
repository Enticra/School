import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Widest the content gets: on tablets and in landscape it stays a readable column in the middle. */
export const MAX_WIDTH = 760;

/** Enticra light theme (brand/tokens.css). */
export const C = {
  bg: '#F3F8F8', card: '#FFFFFF', ink: '#0B333B', tx: '#072A30', mu: '#45636A', dim: '#728C90',
  line: 'rgba(11,51,59,0.12)', or: '#E26527', onOr: '#FFFFFF',
  green: '#1F8A5B', greenBg: '#E2F4EA', red: '#B42318', redBg: '#FDECEA', amber: '#9A6200', amberBg: '#FFF3D6', tint: '#E3F4F6',
};

export function Btn({ label, onPress, disabled, busy, kind = 'primary', style }: { label: string; onPress: () => void; disabled?: boolean; busy?: boolean; kind?: 'primary' | 'ghost'; style?: StyleProp<ViewStyle> }) {
  const ghost = kind === 'ghost';
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled || busy}
      style={({ pressed }) => [s.btn, ghost ? s.btnGhost : null, (disabled || busy) && { opacity: 0.45 }, pressed && { opacity: 0.8 }, style]}>
      {busy ? <ActivityIndicator color={ghost ? C.ink : C.onOr} /> : <Text style={[s.btnText, ghost && { color: C.ink }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.4}>{label}</Text>}
    </Pressable>
  );
}

export const Card = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => <View style={[s.card, style]}>{children}</View>;

export function Loading() { return <ActivityIndicator style={{ marginTop: 48 }} color={C.ink} />; }

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={s.errBox}>
      <Text style={{ color: C.red }}>{message}</Text>
      {onRetry && <Pressable onPress={onRetry}><Text style={[s.link, { marginTop: 8 }]}>Try again</Text></Pressable>}
    </View>
  );
}

export function Empty({ text }: { text: string }) { return <Text style={[s.mu, { textAlign: 'center', marginTop: 32 }]}>{text}</Text>; }

/** Bottom tabs: a row of plain buttons, so the app needs no navigation library. */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  // Sit above the gesture bar / home indicator, and clear rounded corners in landscape.
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.tabs, { paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }]}>
      {tabs.map((t) => (
        <Pressable key={t.id} accessibilityRole="tab" accessibilityState={{ selected: value === t.id }} onPress={() => onChange(t.id)} style={s.tab}>
          <Text style={[s.tabText, value === t.id && s.tabOn]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>{t.label}</Text>
          {value === t.id && <View style={s.tabBar} />}
        </Pressable>
      ))}
    </View>
  );
}

export function Pill({ text, tone }: { text: string; tone: 'green' | 'red' | 'amber' | 'plain' }) {
  const map = { green: [C.greenBg, C.green], red: [C.redBg, C.red], amber: [C.amberBg, C.amber], plain: [C.tint, C.ink] } as const;
  const [bg, fg] = map[tone];
  return <View style={[s.pill, { backgroundColor: bg }]}><Text style={{ color: fg, fontSize: 12, fontWeight: '600' }} numberOfLines={1} maxFontSizeMultiplier={1.4}>{text}</Text></View>;
}

export const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  pad: { padding: 20, paddingBottom: 40, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  wrap: { width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  h1: { fontSize: 26, fontWeight: '700', color: C.tx, letterSpacing: -0.5 },
  h2: { fontSize: 18, fontWeight: '700', color: C.tx, marginBottom: 6 },
  mu: { color: C.mu, fontSize: 15, lineHeight: 21 },
  small: { color: C.dim, fontSize: 13 },
  label: { color: C.mu, fontSize: 14, fontWeight: '600', marginTop: 16, marginBottom: 6 },
  input: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, color: C.tx },
  btn: { backgroundColor: C.or, borderRadius: 999, minHeight: 52, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', marginTop: 20, paddingHorizontal: 20 },
  btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
  btnText: { color: C.onOr, fontSize: 17, fontWeight: '700' },
  card: { backgroundColor: C.card, borderRadius: 16, padding: 16, marginTop: 12, borderWidth: 1, borderColor: C.line },
  errBox: { backgroundColor: C.redBg, borderRadius: 12, padding: 12, marginTop: 12 },
  link: { color: C.or, fontWeight: '600', fontSize: 15 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  header: { paddingHorizontal: 20, paddingTop: 8, paddingBottom: 12, backgroundColor: C.ink },
  headerTitle: { color: '#EEF3F3', fontSize: 20, fontWeight: '700' },
  headerSub: { color: '#9FC3C9', fontSize: 13, marginTop: 2 },
  tabs: { flexDirection: 'row', justifyContent: 'center', backgroundColor: C.card, borderTopWidth: 1, borderTopColor: C.line },
  tab: { flex: 1, alignItems: 'center', paddingTop: 14, paddingBottom: 12, paddingHorizontal: 4, maxWidth: 220 },
  tabText: { color: C.mu, fontSize: 14, fontWeight: '600' },
  tabOn: { color: C.ink },
  tabBar: { position: 'absolute', top: 0, left: '25%', right: '25%', height: 3, borderRadius: 2, backgroundColor: C.or },
  pill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, alignSelf: 'flex-start', flexShrink: 1 },
  banner: { backgroundColor: C.amberBg, paddingHorizontal: 20, paddingVertical: 8 },
});
