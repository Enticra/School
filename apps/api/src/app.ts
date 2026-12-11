import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Portal, PortalError, rpcAllowed, textSplitter, type Db, type FileStore, type Grader, type OutboundMessage, type PaperReader, type ScriptPage, type ScriptSplitter, type User } from '@enticra/core';
import { PageError, prepareClassPdf, preparePages } from './pages';
import { preparePaperFiles } from './paperReader';
import { DeliveryError, OtpAuth } from './auth';
import { WhatsAppLive, type WhatsAppConfig } from './whatsapp';
import { createPushSender, type PushConfig } from './push';

/** The site's normal rules: only our own scripts, styles, pictures and server. */
export const SITE_CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'";
/**
 * Only for /map.html, the Google Map shown inside the bus pages. Google's map script needs these
 * Google addresses (developers.google.com/maps/documentation/javascript/content-security-policy).
 * Keeping the map in its own small page means the rest of the site keeps the strict rules above.
 * The same rules are in vercel.json; change both together.
 */
export const MAP_CSP = "default-src 'self'; script-src 'self' 'unsafe-eval' https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.ggpht.com https://*.googleusercontent.com blob:; img-src 'self' https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.googleusercontent.com data:; connect-src 'self' https://*.googleapis.com https://*.google.com https://*.gstatic.com data: blob:; frame-src https://*.google.com; font-src https://fonts.gstatic.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; worker-src blob:; frame-ancestors 'self'; base-uri 'self'; object-src 'none'";

export interface AppOptions {
  db: Db;
  save: () => void;
  devMode: boolean;
  /** Which database is in use, for /api/health: 'postgres' (DATABASE_URL, e.g. Neon) or 'built-in'. */
  database?: string;
  grader?: Grader;
  /** Finds each student's first page in a whole-class PDF. Defaults to reading printed text only. */
  splitter?: ScriptSplitter;
  /** Reads uploaded past question papers (Claude when ANTHROPIC_API_KEY is set). */
  paperReader?: PaperReader;
  /** Where uploaded book PDFs are kept (the database in production; memory when left out). */
  files?: FileStore;
  webDist?: string;
  sendWhatsApp?: (msg: OutboundMessage) => void | Promise<void>;
  /** Delivers a sign-in code (SMS in production). May throw; the user is then asked to try again. */
  sendOtp?: (phone: string, code: string) => void | Promise<void>;
  /** How sign-in codes are delivered, for /api/health: e.g. 'sms:2factor', or 'log' when nothing is set up. */
  otpDelivery?: string;
  /** Real WhatsApp for pitch demos: messages for registered sample parents go to real phones. */
  whatsApp?: { config: WhatsAppConfig; routesFile?: string; fetchFn?: typeof fetch };
  /** Google Maps browser key (GOOGLE_MAPS_KEY) and optional Map ID, for the bus map. Without a key the bus pages draw a plain map. */
  maps?: { key: string; mapId?: string };
  /** Phone alerts for the school bus (PUSH_PUBLIC_KEY, PUSH_PRIVATE_KEY). */
  push?: PushConfig;
  /** Replaces the real Web Push delivery (tests). */
  pushSend?: Parameters<typeof createPushSender>[2];
}

type AuthedRequest = Request & { user?: User; token?: string };

export function createApp(opts: AppOptions) {
  let live: WhatsAppLive | null = null;
  const onMessage = async (m: OutboundMessage) => { await opts.sendWhatsApp?.(m); await live?.handle(m); };
  let portalRef: Portal | null = null;
  const onPush = opts.push ? createPushSender(opts.push, () => portalRef!, opts.pushSend) : undefined;
  const portal = new Portal(opts.db, { grader: opts.grader, paperReader: opts.paperReader, splitter: opts.splitter ?? textSplitter, preparePdf: prepareClassPdf, onChange: opts.save, onMessage, files: opts.files, onPush });
  portalRef = portal;
  if (opts.whatsApp) live = new WhatsAppLive(opts.whatsApp.config, portal, opts.whatsApp.routesFile, opts.whatsApp.fetchFn);
  const auth = new OtpAuth(opts.devMode, opts.sendOtp ?? (() => {}));
  const app = express();
  app.disable('x-powered-by');
  // Keep the raw body so WhatsApp webhook signatures can be checked.
  app.use(express.json({ limit: '80mb', verify: (req, _res, buf) => { (req as Request & { rawBody?: Buffer }).rawBody = buf; } }));
  app.use((req, res, next) => {
    const map = req.path === '/map.html';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', map ? 'strict-origin-when-cross-origin' : 'same-origin');
    res.setHeader('X-Frame-Options', map ? 'SAMEORIGIN' : 'DENY');
    res.setHeader('Content-Security-Policy', map ? MAP_CSP : SITE_CSP);
    next();
  });

  const phoneOf = (raw: unknown) => String(raw ?? '').replace(/\D/g, '').slice(-10);

  app.get('/api/health', (_req, res) => { res.json({ ok: true, grader: portal.grader.name, devMode: opts.devMode, database: opts.database ?? 'unknown', signInCodes: opts.devMode ? 'demo' : opts.otpDelivery ?? 'log' }); });

  app.get('/api/config', (_req, res) => {
    res.json({
      devMode: opts.devMode,
      grader: portal.grader.name,
      mapsKey: opts.maps?.key ?? null,
      mapId: opts.maps?.mapId ?? null,
      pushKey: opts.push?.publicKey ?? null,
      demoAccounts: opts.devMode ? opts.db.users.filter((u) => u.listed !== false && !u.removedAt).map((u) => ({ phone: u.phone, name: u.name, role: u.role, school: opts.db.schools.find((s) => s.id === u.schoolId)?.shortName ?? 'Enticra' })) : [],
    });
  });

  app.post('/api/auth/request', async (req, res) => {
    const phone = phoneOf(req.body?.phone);
    if (phone.length !== 10) return void res.status(400).json({ error: 'Enter a 10-digit mobile number.' });
    // Same answer whether or not the number has an account, so numbers cannot be probed.
    if (portal.deactivatedPhone(phone)) return void res.status(403).json({ error: 'This sign-in was turned off because the student has left the school. Please contact the school office.' });
    if (!portal.userByPhone(phone)) return void res.json({ sent: true });
    try { res.json(await auth.request(phone)); }
    catch (e) {
      if (e instanceof DeliveryError) { console.error('[otp] could not send code:', e.message); return void res.status(502).json({ error: 'We could not send the code just now. Please try again in a minute.' }); }
      res.status(429).json({ error: (e as Error).message });
    }
  });

  app.post('/api/auth/verify', (req, res) => {
    const phone = phoneOf(req.body?.phone);
    const user = portal.userByPhone(phone);
    if (!user || !auth.verify(phone, String(req.body?.code ?? ''))) return void res.status(401).json({ error: 'That code is wrong or has expired. Request a new one.' });
    res.json({ token: auth.createSession(user.id), ...portal.me(user) });
  });

  const requireUser = (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = req.header('authorization')?.replace(/^Bearer\s+/i, '');
    const userId = auth.resolve(token);
    const user = userId ? portal.sessionUser(userId) : undefined;
    if (!user) return void res.status(401).json({ error: 'Please sign in again.' });
    req.user = user;
    req.token = token;
    next();
  };

  app.post('/api/auth/logout', requireUser, (req: AuthedRequest, res) => { auth.revoke(req.token!); res.json({ ok: true }); });

  app.post('/api/rpc/:method', requireUser, async (req: AuthedRequest, res) => {
    const method = String(req.params.method);
    if (!rpcAllowed(req.user!.role, method)) {
      // A known method refused for this role (a driver asking for anything but bus trips) is a 403.
      const known = rpcAllowed('principal', method);
      return void res.status(known ? 403 : 404).json({ error: known ? 'Your role cannot do this.' : 'Unknown action.' });
    }
    const args = Array.isArray(req.body?.args) ? req.body.args : [];
    try {
      if (method === 'gradeScripts') {
        // Grading can take minutes with the real AI; check access now, run in the background, let the client poll getExam.
        portal.getExam(req.user!, String(args[0]));
        portal.gradeScripts(req.user!, String(args[0]), args[1]).catch((e) => console.error('grading failed', e));
        return void res.json({ started: true });
      }
      if (method === 'uploadScript' && args[0] && typeof args[0] === 'object') {
        // Convert HEIC, split PDFs, turn photos upright and fix dark pages before the portal stores them.
        portal.getExam(req.user!, String((args[0] as { examId?: unknown }).examId));
        const prepared = await preparePages((args[0] as { pages: ScriptPage[] }).pages);
        args[0] = { ...(args[0] as object), pages: prepared.pages };
      }
      if (method === 'uploadPastPaper' && args[0] && typeof args[0] === 'object') {
        // Check access before the heavy work; keep PDFs as they are, clean photos.
        portal.listPastPapers(req.user!, { grade: -1 });
        args[0] = { ...(args[0] as object), pages: await preparePaperFiles((args[0] as { pages: ScriptPage[] }).pages) };
      }
      const fn = (portal as unknown as Record<string, (...a: unknown[]) => unknown>)[method];
      const result = await fn.call(portal, req.user, ...args);
      res.json({ result });
    } catch (e) {
      if (e instanceof PageError) return void res.status(400).json({ error: e.message });
      if (e instanceof PortalError) return void res.status(e.status).json({ error: e.message });
      console.error(e);
      res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
    }
  });

  // ---------------------------------------------------------------- live WhatsApp (pitch demos)

  app.get('/api/whatsapp/webhook', (req, res) => {
    const challenge = live?.verify(req.query as Record<string, unknown>);
    if (challenge == null) return void res.sendStatus(403);
    res.type('text/plain').send(challenge);
  });
  app.post('/api/whatsapp/webhook', (req, res) => {
    if (!live || !live.signed((req as Request & { rawBody?: Buffer }).rawBody, req.header('x-hub-signature-256'))) return void res.sendStatus(401);
    live.receive(req.body);
    res.sendStatus(200);
  });
  const principalOnly = (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (req.user?.role !== 'principal' || !req.user.schoolId) return void res.status(403).json({ error: 'Only the principal can set up live WhatsApp.' });
    next();
  };
  const routesView = (schoolId: string) => ({
    enabled: !!live,
    mode: live?.mode ?? null,
    routes: live?.listRoutes(schoolId) ?? [],
    // One row per parent (a parent with two children appears once); only parents who consented to WhatsApp can be linked.
    parents: [...new Map(opts.db.students.filter((s) => s.schoolId === schoolId && s.consent.whatsapp).map((s) => [s.guardian.phone, { samplePhone: s.guardian.phone, guardianName: s.guardian.name, studentName: s.name }])).values()],
  });
  app.post('/api/whatsapp/routes', requireUser, principalOnly, (req: AuthedRequest, res) => { res.json(routesView(req.user!.schoolId!)); });
  app.post('/api/whatsapp/routes/set', requireUser, principalOnly, (req: AuthedRequest, res) => {
    if (!live) return void res.status(409).json({ error: 'Live WhatsApp is not set up on this server.' });
    try { live.setRoute(req.user!.schoolId!, phoneOf(req.body?.samplePhone), String(req.body?.realPhone ?? '')); res.json(routesView(req.user!.schoolId!)); }
    catch (e) { res.status(400).json({ error: (e as Error).message }); }
  });
  app.post('/api/whatsapp/routes/remove', requireUser, principalOnly, (req: AuthedRequest, res) => {
    live?.removeRoute(req.user!.schoolId!, phoneOf(req.body?.samplePhone));
    res.json(routesView(req.user!.schoolId!));
  });
  app.post('/api/whatsapp/test', requireUser, principalOnly, async (req: AuthedRequest, res) => {
    if (!live) return void res.status(409).json({ error: 'Live WhatsApp is not set up on this server.' });
    const r = await live.sendTest(req.user!.schoolId!, phoneOf(req.body?.samplePhone));
    res.status(r.ok ? 200 : 502).json(r.ok ? r : { error: r.error });
  });

  if (opts.webDist && existsSync(opts.webDist)) {
    app.use(express.static(opts.webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(join(opts.webDist!, 'index.html')));
  }
  return { app, portal, auth, live };
}
