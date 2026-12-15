import { API_BASE } from './config';
import { token } from './store';

export class ApiError extends Error { constructor(public status: number, message: string) { super(message); } }

async function post<T>(path: string, body: unknown, auth = true): Promise<T> {
  const t = auth ? await token.get() : null;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(t ? { authorization: `Bearer ${t}` } : {}) }, body: JSON.stringify(body ?? {}) });
  } catch { throw new ApiError(0, 'No internet. Check mobile data.'); }
  const data = await res.json().catch(() => undefined);
  // Render's free plan sleeps; while it starts it answers 502/503/504.
  if ([502, 503, 504].includes(res.status) || data === undefined) throw new ApiError(res.status || 0, 'The school server is starting. Try again in a minute.');
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong.');
  return data as T;
}

const rpc = async <T>(method: string, ...args: unknown[]) => (await post<{ result: T }>(`/api/rpc/${method}`, { args })).result;

export interface Stop { id: string; name: string; time: string; crossedAt: string | null; etaMinutes: number | null }
export interface TripView { id: string; direction: 'to_school' | 'from_school'; bus: string; driver: string; endedAt: string | null; nextStopId: string | null; stops: Stop[]; ended?: boolean }
export interface MyRoutes {
  date: string;
  activeTrip: (TripView & { routeId: string; routeName: string }) | null;
  routes: { id: string; name: string; bus: string; role: 'main' | 'backup' | 'today'; todayDriver: string; note: string; runningBy: string | null; stops: number }[];
}
export interface Me { user: { id: string; name: string; role: string } }

export interface DemoAccount { phone: string; name: string; role: string; school: string }

/** Server settings: in demo mode (no SMS sent, code 123456) it lists the sample accounts. */
async function config(): Promise<{ devMode: boolean; demoAccounts: DemoAccount[] }> {
  const res = await fetch(`${API_BASE}/api/config`);
  if (!res.ok) throw new ApiError(res.status, 'The school server is starting. Try again in a minute.');
  return res.json();
}

export const api = {
  config,
  requestCode: (phone: string) => post<{ sent: boolean }>('/api/auth/request', { phone }, false),
  verify: (phone: string, code: string) => post<{ token: string } & Me>('/api/auth/verify', { phone, code }, false),
  logout: () => post('/api/auth/logout', {}).catch(() => {}),
  me: () => rpc<Me>('me'),
  myRoutes: () => rpc<MyRoutes>('myRoutes'),
  startTrip: (routeId: string, direction: 'to_school' | 'from_school') => rpc<TripView>('startTrip', routeId, direction),
  sendLocation: (tripId: string, fixes: unknown[]) => rpc<TripView & { ended: boolean }>('sendLocation', tripId, fixes),
  endTrip: (tripId: string) => rpc<{ ended: boolean }>('endTrip', tripId),
};
