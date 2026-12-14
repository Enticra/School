import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { api, niceDate, today, type HomeworkItem, type MessageItem, type Me, type StudentView } from './api';
import { C, Card, Empty, ErrorBox, Loading, Pill, Tabs, s } from './ui';
import { Chips, Header } from './staff';
import { ParentBus } from './bus';

type Tab = 'child' | 'bus' | 'homework' | 'messages';

/** Parents and students: attendance, marks, homework and the school's messages. */
export function FamilyHome({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const kids = me.children;
  const [childId, setChildId] = useState<string | null>(kids[0]?.id ?? null);
  const [tab, setTab] = useState<Tab>('child');
  const parent = me.user.role === 'parent';
  return (
    <View style={{ flex: 1 }}>
      <Header title={me.user.name} sub={[parent ? 'Parent' : 'Student', me.school?.shortName].filter(Boolean).join(' · ')} onSignOut={onSignOut} />
      <View style={s.page}>
        {tab === 'bus' ? <ParentBus /> : (<>
        {kids.length > 1 && <View style={[s.wrap, { paddingHorizontal: 20, paddingTop: 12 }]}><Chips items={kids.map((k) => ({ id: k.id, label: k.name.split(' ')[0] }))} value={childId} onChange={setChildId} /></View>}
        {!childId ? <Empty text="No student is linked to this number yet. Please contact the school office." />
          : tab === 'child' ? <ChildView key={childId} id={childId} />
          : tab === 'homework' ? <HomeworkList key={childId} classId={kids.find((k) => k.id === childId)!.classId} />
          : <Messages key={childId} studentId={childId} />}
        </>)}
      </View>
      <Tabs<Tab> tabs={[{ id: 'child', label: parent ? 'My child' : 'Me' }, { id: 'bus', label: 'Bus' }, { id: 'homework', label: 'Homework' }, ...(parent ? [{ id: 'messages' as const, label: 'Messages' }] : [])]} value={tab} onChange={setTab} />
    </View>
  );
}

function useLoad<T>(fn: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); fn().then(setData, (e: Error) => setError(e.message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  return { data, error, load };
}

const markTone = { P: 'green', A: 'red', L: 'amber' } as const;
const markText = { P: 'Present', A: 'Absent', L: 'Late' } as const;

function ChildView({ id }: { id: string }) {
  const { data: v, error, load } = useLoad<StudentView>(() => api.getStudent(id));
  if (error) return <View style={s.pad}><ErrorBox message={error} onRetry={load} /></View>;
  if (!v) return <Loading />;
  const a = v.attendance;
  const todayMark = a.recent.find((r) => r.date === today())?.mark;
  const results = [...v.results].reverse().slice(0, 8);
  return (
    <ScrollView contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      <Text style={s.h1}>{v.student.name}</Text>
      <Text style={[s.mu, { marginTop: 4 }]}>Class {v.classLabel} · Roll {v.student.rollNo}{v.classTeacher ? ` · Class advisor ${v.classTeacher}` : ''}</Text>
      <Card>
        <View style={s.rowBetween}>
          <Text style={[s.h2, { flexShrink: 0 }]}>Attendance</Text>
          {todayMark ? <Pill text={`Today: ${markText[todayMark]}`} tone={markTone[todayMark]} /> : <Pill text="Not marked today" tone="plain" />}
        </View>
        <Text style={{ fontSize: 34, fontWeight: '700', color: a.pct < 75 ? C.red : C.tx }}>{a.pct}%</Text>
        <Text style={s.small}>{a.total} school days · {a.absent.length} absent · {a.late} late</Text>
        {a.absent.length > 0 && <Text style={[s.small, { marginTop: 6 }]}>Last absent: {a.absent.slice(-3).map(niceDate).join(', ')}</Text>}
      </Card>
      {v.risk.length > 0 && <Card style={{ backgroundColor: C.amberBg, borderColor: C.amberBg }}>{v.risk.map((r) => <Text key={r} style={{ color: C.amber }}>• {r}</Text>)}</Card>}
      <Card>
        <Text style={s.h2}>Test results</Text>
        {results.length === 0 ? <Text style={s.mu}>No results published yet.</Text> : results.map((r) => (
          <View key={r.examId} style={[s.rowBetween, { paddingVertical: 8, borderTopWidth: 1, borderTopColor: C.line }]}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ color: C.tx, fontSize: 15 }} numberOfLines={1}>{r.subject}: {r.name}</Text>
              <Text style={s.small}>{niceDate(r.date)}</Text>
            </View>
            <Text style={{ color: C.tx, fontWeight: '700', fontSize: 16 }} maxFontSizeMultiplier={1.4}>{r.total === null ? '–' : `${r.total}/${r.max}`}</Text>
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}

function HomeworkList({ classId }: { classId: string }) {
  const { data, error, load } = useLoad<HomeworkItem[]>(() => api.listHomework(classId));
  if (error) return <View style={s.pad}><ErrorBox message={error} onRetry={load} /></View>;
  if (!data) return <Loading />;
  const now = today();
  const open = data.filter((h) => h.dueDate >= now).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const past = data.filter((h) => h.dueDate < now).slice(0, 10);
  return (
    <ScrollView contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      {data.length === 0 && <Empty text="No homework yet." />}
      {open.length > 0 && <Text style={s.label}>Due soon</Text>}
      {open.map((h) => <HwCard key={h.id} h={h} due />)}
      {past.length > 0 && <Text style={s.label}>Earlier</Text>}
      {past.map((h) => <HwCard key={h.id} h={h} />)}
    </ScrollView>
  );
}

function HwCard({ h, due }: { h: HomeworkItem; due?: boolean }) {
  return (
    <Card style={{ marginTop: 8 }}>
      <View style={s.rowBetween}><Text style={[s.small, { flex: 1 }]} numberOfLines={1}>{h.subject} · {h.teacher}</Text><Pill text={`Due ${h.dueDate === today() ? 'today' : niceDate(h.dueDate)}`} tone={due ? 'amber' : 'plain'} /></View>
      <Text style={[s.h2, { marginTop: 6, marginBottom: 2 }]}>{h.title}</Text>
      {!!h.details && <Text style={s.mu}>{h.details}</Text>}
    </Card>
  );
}

function Messages({ studentId }: { studentId: string }) {
  const { data, error, load } = useLoad<MessageItem[]>(() => api.listMessages(studentId));
  if (error) return <View style={s.pad}><ErrorBox message={error} onRetry={load} /></View>;
  if (!data) return <Loading />;
  return (
    <ScrollView contentContainerStyle={s.pad} refreshControl={<RefreshControl refreshing={false} onRefresh={load} />}>
      {data.length === 0 ? <Empty text="No messages from the school yet." /> : data.map((m) => (
        <Card key={m.id} style={{ marginTop: 8 }}>
          <Text style={s.small}>{new Date(m.createdAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</Text>
          <Text style={[s.mu, { color: C.tx, marginTop: 4 }]}>{m.body}</Text>
        </Card>
      ))}
    </ScrollView>
  );
}
