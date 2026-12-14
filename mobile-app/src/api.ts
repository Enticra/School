import { API_BASE } from './config';
import { token } from './store';

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

// ---------------------------------------------------------------- shapes the server returns (from packages/core)

export type Role = 'enticra_admin' | 'principal' | 'teacher' | 'parent' | 'student' | 'driver';
export type Mark = 'P' | 'A' | 'L';
export interface User { id: string; name: string; role: Role; title?: string; schoolId: string | null; subjects?: string[] }
export interface School { id: string; name: string; shortName: string }
export interface Child { id: string; name: string; classId: string; rollNo: number }
export interface Me { user: User; school: School | null; children: Child[] }
export interface DemoAccount { phone: string; name: string; role: Role; school: string }
export interface Config { devMode: boolean; demoAccounts: DemoAccount[] }
export interface ClassItem { id: string; label: string; students: number; teacher: string; classTeacherId: string; subjects: string[] }
export interface AttendanceView {
  class: { id: string; label: string; classTeacherId: string };
  date: string;
  session: 'day' | 'am' | 'pm';
  record: { marks: Record<string, Mark>; markedAt: string } | null;
  students: { id: string; name: string; rollNo: number }[];
}
export interface HomeworkItem { id: string; classId: string; classLabel: string; subject: string; title: string; details: string; dueDate: string; teacher: string; handedIn: number; classSize: number; createdAt: string }
export interface MessageItem { id: string; studentName: string; body: string; status: string; createdAt: string; template: string }
export interface StudentView {
  student: Child;
  classLabel: string;
  classTeacher: string;
  attendance: { pct: number; absent: string[]; late: number; total: number; recent: { date: string; mark: Mark }[] };
  results: { examId: string; name: string; subject: string; date: string; total: number | null; max: number; pct: number | null }[];
  risk: string[];
}

// ---------------------------------------------------------------- HTTP, with waiting for the server to wake up

// The API runs on Render's free plan, which sleeps after 15 idle minutes. The first request after
// that gets 502/503/504 (or no answer) for up to about a minute. We wait for /api/health and try again,
// the same way the website does.
const UNAVAILABLE = new Set([502, 503, 504]);
const OFFLINE = 'Could not reach the school server. Check your internet and try again.';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Waking = (waking: boolean) => void;
const listeners = new Set<Waking>();
let waking = false;
function setWaking(v: boolean) { if (v !== waking) { waking = v; listeners.forEach((fn) => fn(v)); } }
/** Calls `fn(true)` while the server is starting up after sleeping, and `fn(false)` once it answers. */
export function onServerWaking(fn: Waking): () => void { listeners.add(fn); fn(waking); return () => { listeners.delete(fn); }; }

let wakeUp: Promise<boolean> | null = null;
function waitForServer(): Promise<boolean> {
  wakeUp ??= (async () => {
    const until = Date.now() + 120_000;
    for (let attempt = 0; Date.now() < until; attempt++) {
      try {
        const r = await fetch(`${API_BASE}/api/health`);
        if (r.ok && (await r.json().catch(() => null))?.ok) return true;
      } catch { /* not answering yet */ }
      setWaking(true);
      await sleep(Math.min(1500 * 2 ** attempt, 6000));
    }
    return false;
  })().finally(() => { setWaking(false); wakeUp = null; });
  return wakeUp;
}

/**
 * `safe` calls only read, so they may be sent again after a gateway timeout. Others are sent again only
 * when the first try certainly did not reach the API (no connection, 502 or 503), so nothing is saved twice.
 */
async function send<T>(method: 'GET' | 'POST', path: string, body?: unknown, auth = true, safe = false): Promise<T> {
  const t = auth ? await token.get() : null;
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method,
        headers: { ...(method === 'POST' ? { 'content-type': 'application/json' } : {}), ...(t ? { authorization: `Bearer ${t}` } : {}) },
        body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      });
    } catch { /* no connection */ }
    const data = res ? await res.json().catch(() => undefined) : undefined;
    // A 502 with an error message comes from the API itself (for example, the SMS could not be sent), not from a sleeping server.
    const fromApi = data !== undefined && (!UNAVAILABLE.has(res!.status) || typeof data?.error === 'string');
    if (res && fromApi) {
      if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong. Please try again.');
      return data as T;
    }
    const resend = !res || res.status === 502 || res.status === 503 || safe;
    if (attempt >= 2 || !(await waitForServer())) throw new ApiError(res?.status ?? 0, OFFLINE);
    if (!resend) throw new ApiError(res?.status ?? 0, 'The server was starting up. Please try that again.');
  }
}

const rpc = async <T>(method: string, args: unknown[] = [], safe = true) =>
  (await send<{ result: T }>('POST', `/api/rpc/${method}`, { args }, true, safe)).result;

export const api = {
  config: () => send<Config>('GET', '/api/config', undefined, false, true),
  requestCode: (phone: string) => send<{ sent: boolean }>('POST', '/api/auth/request', { phone }, false),
  verify: (phone: string, code: string) => send<{ token: string } & Me>('POST', '/api/auth/verify', { phone, code }, false),
  logout: () => send('POST', '/api/auth/logout', {}).catch(() => {}),
  me: () => rpc<Me>('me'),
  // teachers and principals
  listClasses: () => rpc<ClassItem[]>('listClasses'),
  getAttendance: (classId: string, date: string) => rpc<AttendanceView>('getAttendance', [classId, date]),
  markAttendance: (classId: string, date: string, marks: Record<string, Mark>) =>
    rpc<{ counts: Record<Mark, number> }>('markAttendance', [{ classId, date, marks }], false),
  listHomework: (classId?: string) => rpc<HomeworkItem[]>('listHomework', [classId ? { classId } : {}]),
  createHomework: (input: { classId: string; subject: string; title: string; details: string; dueDate: string }) =>
    rpc<HomeworkItem>('createHomework', [input], false),
  // parents and students
  getStudent: (studentId: string) => rpc<StudentView>('getStudent', [studentId]),
  listMessages: (studentId?: string) => rpc<MessageItem[]>('listMessages', [{ studentId, limit: 30 }]),
};

/** Today's date as YYYY-MM-DD in the phone's own time zone (the school's local day). */
export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const niceDate = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// ---------------------------------------------------------------- school bus (same calls as the website's School bus pages)

export interface BusStop { id: string; name: string; time: string; lat: number | null; lng: number | null }
export interface TripStop extends BusStop { crossedAt: string | null; etaMinutes: number | null }
export interface Trip {
  id: string; direction: 'to_school' | 'from_school'; date: string; startedAt: string; endedAt: string | null;
  bus: string; driver: string;
  position: { lat: number; lng: number; at: string; accuracy: number | null } | null;
  /** The newest location is over a minute old: show "Last updated at". */
  stale: boolean;
  nextStopId: string | null;
  stops: TripStop[];
}
export interface BusNotice { id: string; routeName: string; date: string; note: string; lines: string[] }
export type MyBusChild =
  | { studentId: string; name: string; route: null }
  | { studentId: string; name: string; route: { id: string; name: string }; stop: BusStop; bus: string; driver: string; trip: Trip | null; stops: BusStop[]; notices: BusNotice[] };
export interface RouteSummary { id: string; name: string; bus: string; driver: string; changedToday: boolean; running: boolean; stops: { name: string; time: string }[] }
export interface TransportToday { date: string; routes: { id: string; name: string; students: number; bus: string; driver: string; trip: Trip | null }[] }
export interface DriverRoutes {
  date: string;
  activeTrip: (Trip & { routeId: string; routeName: string }) | null;
  routes: { id: string; name: string; bus: string; role: 'main' | 'backup' | 'today'; runningBy: string | null; stops: number }[];
}
export interface Fix { lat: number; lng: number; at: string; accuracy?: number; speed?: number }

export const busApi = {
  myBus: () => rpc<MyBusChild[]>('myBus'),
  allRoutes: () => rpc<RouteSummary[]>('allRoutes'),
  transportToday: () => rpc<TransportToday>('transportToday'),
  myRoutes: () => rpc<DriverRoutes>('myRoutes'),
  startTrip: (routeId: string, direction: Trip['direction']) => rpc<Trip>('startTrip', [routeId, direction], false),
  sendLocation: (tripId: string, fixes: Fix[]) => rpc<Trip & { ended: boolean }>('sendLocation', [tripId, fixes], false),
  endTrip: (tripId: string) => rpc<{ ended: boolean }>('endTrip', [tripId], false),
};

export const clock = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');
