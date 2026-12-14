import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { addDays, api, niceDate, today, type AttendanceView, type ClassItem, type HomeworkItem, type Mark, type Me } from './api';
import { Btn, C, Card, Empty, ErrorBox, Loading, Pill, Tabs, s } from './ui';
import { StaffBus } from './bus';

/** Teachers and principals: take attendance and set homework. */
export function StaffHome({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [tab, setTab] = useState<'attendance' | 'homework' | 'bus'>('attendance');
  const [classes, setClasses] = useState<ClassItem[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); api.listClasses().then(setClasses, (e: Error) => setError(e.message)); }, []);
  useEffect(load, [load]);
  return (
    <View style={{ flex: 1 }}>
      <Header title={me.user.name} sub={[me.user.role === 'principal' ? 'Principal' : me.user.title ?? 'Teacher', me.school?.shortName].filter(Boolean).join(' · ')} onSignOut={onSignOut} />
      <View style={[s.page]}>
        {tab === 'bus' ? <StaffBus me={me} />
          : error ? <View style={s.pad}><ErrorBox message={error} onRetry={load} /></View>
          : !classes ? <Loading />
          : classes.length === 0 ? <Empty text="No classes are linked to your account yet. Ask the principal." />
          : tab === 'attendance' ? <Attendance me={me} classes={classes} /> : <HomeworkTab classes={classes} mySubjects={me.user.subjects ?? []} />}
      </View>
      <Tabs tabs={[{ id: 'attendance', label: 'Attendance' }, { id: 'homework', label: 'Homework' }, { id: 'bus', label: 'Bus' }]} value={tab} onChange={setTab} />
    </View>
  );
}

export function Header({ title, sub, onSignOut }: { title: string; sub: string; onSignOut: () => void }) {
  return (
    <View style={[s.header, s.rowBetween]}>
      <View style={{ flex: 1 }}>
        <Text style={s.headerTitle} numberOfLines={1} maxFontSizeMultiplier={1.4}>{title}</Text>
        {!!sub && <Text style={s.headerSub} numberOfLines={1}>{sub}</Text>}
      </View>
      <Pressable onPress={onSignOut} hitSlop={12} style={{ marginLeft: 12 }}><Text style={{ color: '#9FC3C9', fontSize: 14 }} maxFontSizeMultiplier={1.4}>Sign out</Text></Pressable>
    </View>
  );
}

export function Chips<T extends string>({ items, value, onChange }: { items: { id: T; label: string }[]; value: T | null; onChange: (id: T) => void }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
      {items.map((i) => (
        <Pressable key={i.id} onPress={() => onChange(i.id)}
          style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: value === i.id ? C.ink : C.line, backgroundColor: value === i.id ? C.ink : C.card }}>
          <Text style={{ color: value === i.id ? '#EEF3F3' : C.tx, fontWeight: '600' }}>{i.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const MARKS: { m: Mark; label: string; on: string; bg: string }[] = [
  { m: 'P', label: 'P', on: C.green, bg: C.greenBg },
  { m: 'A', label: 'A', on: C.red, bg: C.redBg },
  { m: 'L', label: 'Late', on: C.amber, bg: C.amberBg },
];

function Attendance({ me, classes }: { me: Me; classes: ClassItem[] }) {
  // Start on the class this teacher is class advisor of, since only they can mark it.
  const [classId, setClassId] = useState(() => (classes.find((c) => c.classTeacherId === me.user.id) ?? classes[0]).id);
  const [date, setDate] = useState(today());
  const [view, setView] = useState<AttendanceView | null>(null);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(() => {
    setView(null); setError(''); setDirty(false);
    api.getAttendance(classId, date).then((v) => { setView(v); setMarks(v.record?.marks ?? {}); }, (e: Error) => setError(e.message));
  }, [classId, date]);
  useEffect(load, [load]);

  const canMark = me.user.role === 'principal' || view?.class.classTeacherId === me.user.id;
  const counts = useMemo(() => { const c = { P: 0, A: 0, L: 0 }; for (const m of Object.values(marks)) c[m]++; return c; }, [marks]);
  const missing = view ? view.students.filter((st) => !marks[st.id]).length : 0;
  const set = (id: string, m: Mark) => { setMarks((x) => ({ ...x, [id]: m })); setDirty(true); };
  const allPresent = () => { if (!view) return; setMarks((x) => Object.fromEntries(view.students.map((st) => [st.id, x[st.id] ?? 'P']))); setDirty(true); };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.markAttendance(classId, date, marks);
      setDirty(false);
      Alert.alert('Attendance saved', `${r.counts.P} present, ${r.counts.A} absent, ${r.counts.L} late.${date === today() ? ' Parents are told about absent and late children.' : ''}`);
      load();
    } catch (e) { Alert.alert('Could not save', (e as Error).message); } finally { setSaving(false); }
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={[s.wrap, { paddingHorizontal: 20, paddingTop: 12 }]}>
        <Chips items={classes.map((c) => ({ id: c.id, label: c.label }))} value={classId} onChange={setClassId} />
        <View style={[s.rowBetween, { marginTop: 10 }]}>
          <Pressable hitSlop={10} onPress={() => setDate(addDays(date, -1))}><Text style={s.link}>‹ Earlier</Text></Pressable>
          <Text style={[s.h2, { marginBottom: 0 }]}>{date === today() ? 'Today' : niceDate(date)}</Text>
          <Pressable hitSlop={10} disabled={date >= today()} onPress={() => setDate(addDays(date, 1))}><Text style={[s.link, date >= today() && { opacity: 0.3 }]}>Later ›</Text></Pressable>
        </View>
        {view && (
          <View style={[s.rowBetween, { marginTop: 8 }]}>
            <Text style={[s.small, { flex: 1, marginRight: 8 }]}>{view.record ? `Marked ${new Date(view.record.markedAt).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}` : 'Not marked yet'} · {counts.P} P · {counts.A} A · {counts.L} late</Text>
            {canMark && <Pressable onPress={allPresent}><Text style={s.link}>All present</Text></Pressable>}
          </View>
        )}
        {view && !canMark && <Text style={[s.small, { marginTop: 6, color: C.amber }]}>Only the class advisor ({classes.find((c) => c.id === classId)?.teacher}) marks this class. You can see who is absent.</Text>}
      </View>
      {error ? <View style={s.pad}><ErrorBox message={error} onRetry={load} /></View> : !view ? <Loading /> : (
        <FlatList
          data={view.students}
          keyExtractor={(st) => st.id}
          contentContainerStyle={[s.wrap, { paddingHorizontal: 20, paddingBottom: 16 }]}
          refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}
          renderItem={({ item: st }) => (
            <View style={[s.rowBetween, { paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line }]}>
              <Text style={{ flex: 1, color: C.tx, fontSize: 16, marginRight: 8 }} numberOfLines={2}><Text style={s.small}>{st.rollNo}. </Text>{st.name}</Text>
              <View style={[s.row, { gap: 6, flexShrink: 0 }]}>
                {MARKS.map((b) => {
                  const on = marks[st.id] === b.m;
                  return (
                    <Pressable key={b.m} disabled={!canMark} onPress={() => set(st.id, b.m)} accessibilityLabel={`${st.name} ${b.label}`}
                      style={{ minWidth: 44, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, backgroundColor: on ? b.on : b.bg, opacity: canMark || on ? 1 : 0.5 }}>
                      <Text style={{ color: on ? '#FFFFFF' : b.on, fontWeight: '700' }} maxFontSizeMultiplier={1.3}>{b.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}
        />
      )}
      {view && canMark && (
        <View style={{ paddingHorizontal: 20, paddingBottom: 12, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.bg }}>
          <Btn style={[s.wrap, { marginTop: 12 }]} label={missing ? `Mark ${missing} more student${missing === 1 ? '' : 's'}` : dirty || !view.record ? 'Save attendance' : 'Saved'} onPress={save} busy={saving} disabled={missing > 0 || (!dirty && !!view.record)} />
        </View>
      )}
    </View>
  );
}

function HomeworkTab({ classes, mySubjects }: { classes: ClassItem[]; mySubjects: string[] }) {
  const [list, setList] = useState<HomeworkItem[] | null>(null);
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => { setError(''); api.listHomework().then(setList, (e: Error) => setError(e.message)); }, []);
  useEffect(load, [load]);
  if (adding) return <NewHomework classes={classes} mySubjects={mySubjects} onClose={(saved) => { setAdding(false); if (saved) load(); }} />;
  return (
    <ScrollView contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      <Btn style={{ marginTop: 0 }} label="+ New homework" onPress={() => setAdding(true)} />
      {error ? <ErrorBox message={error} onRetry={load} /> : !list ? <Loading /> : list.length === 0 ? <Empty text="No homework set yet." /> : list.slice(0, 40).map((h) => (
        <Card key={h.id}>
          <View style={s.rowBetween}><Text style={[s.small, { flex: 1 }]} numberOfLines={1}>{h.classLabel} · {h.subject}</Text><Pill text={`Due ${niceDate(h.dueDate)}`} tone={h.dueDate < today() ? 'plain' : 'amber'} /></View>
          <Text style={[s.h2, { marginTop: 6, marginBottom: 2 }]}>{h.title}</Text>
          {!!h.details && <Text style={s.mu} numberOfLines={3}>{h.details}</Text>}
          <Text style={[s.small, { marginTop: 8 }]}>{h.handedIn} of {h.classSize} handed in · {h.teacher}</Text>
        </Card>
      ))}
    </ScrollView>
  );
}

function NewHomework({ classes, mySubjects, onClose }: { classes: ClassItem[]; mySubjects: string[]; onClose: (saved: boolean) => void }) {
  // Start on the teacher's own subject in the class, when they have one.
  const firstSubject = (c: ClassItem | undefined) => c?.subjects.find((x) => mySubjects.includes(x)) ?? c?.subjects[0] ?? null;
  const [classId, setClassId] = useState(classes[0].id);
  const cls = classes.find((c) => c.id === classId)!;
  const [subject, setSubject] = useState<string | null>(firstSubject(cls));
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [due, setDue] = useState(addDays(today(), 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const pickClass = (id: string) => { setClassId(id); setSubject(firstSubject(classes.find((c) => c.id === id))); };
  const save = async () => {
    if (!subject) return;
    setBusy(true); setError('');
    try { await api.createHomework({ classId, subject, title: title.trim(), details: details.trim(), dueDate: due }); onClose(true); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
      <View style={s.rowBetween}><Text style={[s.h1, { flex: 1 }]}>New homework</Text><Pressable onPress={() => onClose(false)}><Text style={s.link}>Cancel</Text></Pressable></View>
      <Text style={s.label}>Class</Text>
      <Chips items={classes.map((c) => ({ id: c.id, label: c.label }))} value={classId} onChange={pickClass} />
      <Text style={s.label}>Subject</Text>
      <Chips items={cls.subjects.map((x) => ({ id: x, label: x }))} value={subject} onChange={setSubject} />
      <Text style={s.label}>What to do</Text>
      <TextInput style={s.input} value={title} onChangeText={setTitle} placeholder="e.g. Exercise 4.2, questions 1 to 10" placeholderTextColor={C.dim} />
      <Text style={s.label}>Details (optional)</Text>
      <TextInput style={[s.input, { minHeight: 90, textAlignVertical: 'top' }]} multiline value={details} onChangeText={setDetails} placeholderTextColor={C.dim} />
      <Text style={s.label}>Due</Text>
      <View style={[s.row, { gap: 16 }]}>
        <Pressable hitSlop={10} disabled={due <= today()} onPress={() => setDue(addDays(due, -1))}><Text style={[s.link, { fontSize: 22 }, due <= today() && { opacity: 0.3 }]}>−</Text></Pressable>
        <Text style={[s.h2, { marginBottom: 0 }]}>{due === today() ? 'Today' : due === addDays(today(), 1) ? 'Tomorrow' : niceDate(due)}</Text>
        <Pressable hitSlop={10} onPress={() => setDue(addDays(due, 1))}><Text style={[s.link, { fontSize: 22 }]}>+</Text></Pressable>
      </View>
      {!!error && <ErrorBox message={error} />}
      <Btn label="Set homework" onPress={save} busy={busy} disabled={!subject || !title.trim()} />
      <Text style={[s.small, { marginTop: 10, textAlign: 'center' }]}>Parents who agreed to WhatsApp updates are told about new homework.</Text>
    </ScrollView>
  );
}
