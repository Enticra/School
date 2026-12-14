import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addSampleTransport, mockGrader, type OutboundMessage } from '@enticra/core';
import { createApp } from './app';
import { createClaudeGrader } from './claudeGrader';
import { createClaudeSplitter } from './claudeSplitter';
import { createClaudePaperReader } from './paperReader';
import { openStoreFromEnv } from './store';
import { whatsAppConfigFromEnv } from './whatsapp';
import { createSmsSender, smsConfigFromEnv } from './sms';
import { pushConfigFromEnv } from './push';

const here = dirname(fileURLToPath(import.meta.url));
// Settings can live in a .env file at the project root (never commit it: it holds keys).
const envFile = join(here, '..', '..', '..', '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
const dataDir = process.env.DATA_DIR ?? join(here, '..', 'data');
const port = Number(process.env.PORT ?? 8787);
const devMode = process.env.NODE_ENV !== 'production' || process.env.DEMO_LOGIN === '1';
mkdirSync(dataDir, { recursive: true });

// Data lives in PostgreSQL: DATABASE_URL if set, otherwise a built-in PostgreSQL in DATA_DIR/pgdata.
// Sample data is loaded only into an empty database; every change is saved automatically.
const store = await openStoreFromEnv(process.env, dataDir);
// Demo servers started before bus tracking existed get the sample buses, drivers and routes once (nothing else changes).
if (devMode) {
  const first = !store.db.meta?.sampleTransportAdded;
  const added = addSampleTransport(store.db);
  if (first) store.save();
  if (added.routes || added.drivers || added.buses) { console.log(`[db] added sample bus data: ${added.buses} buses, ${added.drivers} drivers, ${added.routes} routes`); }
}
const grader = process.env.ANTHROPIC_API_KEY ? createClaudeGrader({ model: process.env.GRADER_MODEL }) : mockGrader;
// Without a key, a class PDF can still be split when each script has a typed cover sheet.
const splitter = process.env.ANTHROPIC_API_KEY ? createClaudeSplitter({ model: process.env.GRADER_MODEL }) : undefined;
// Without a key, past papers get sample questions so the screens still work.
const paperReader = process.env.ANTHROPIC_API_KEY ? createClaudePaperReader({ model: process.env.GRADER_MODEL }) : undefined;

// Every message is logged to data/outbox.log. With the WHATSAPP_* settings, messages for parents linked
// to a real phone (Settings, Live WhatsApp) also go out through the WhatsApp Cloud API; see docs/whatsapp-live-demo.md.
const whatsAppConfig = whatsAppConfigFromEnv(process.env);
const outbox = join(dataDir, 'outbox.log');
const sendWhatsApp = (m: OutboundMessage) => appendFileSync(outbox, `${m.createdAt}\t${m.to}\t${m.template}\t${m.body}\n`);
// Sign-in codes: SMS through 2Factor when SMS_PROVIDER is set (see apps/api/src/sms.ts). With demo login on, every
// code is 123456 and nothing is sent. Without an SMS provider, codes are only noted in the log (masked), so nobody can sign in.
let smsConfig: ReturnType<typeof smsConfigFromEnv> = null;
try { smsConfig = smsConfigFromEnv(process.env); } catch (e) { console.error('[otp]', (e as Error).message); }
const sendSms = smsConfig && !devMode ? createSmsSender(smsConfig) : null;
const sendOtp = sendSms ?? ((phone: string, code: string) => console.log(`[otp] ${phone}: ${devMode ? code : '******'}`));
const otpDelivery = sendSms ? `sms:${smsConfig!.provider}` : 'log';
if (!devMode && !sendSms) console.warn('[otp] No SMS provider set (SMS_PROVIDER, TWOFACTOR_API_KEY): sign-in codes cannot reach anyone.');

// School bus: Google map (browser key, restricted to the website in Google Cloud) and phone alerts.
const mapsKey = process.env.GOOGLE_MAPS_KEY?.trim();
const push = pushConfigFromEnv(process.env) ?? undefined;

const created = createApp({ maps: mapsKey ? { key: mapsKey, mapId: process.env.GOOGLE_MAP_ID?.trim() || undefined } : undefined, push, db: store.db, save: store.save, files: store.files, devMode, database: store.kind.startsWith('postgres') ? 'postgres' : 'built-in', grader, paperReader, splitter, webDist: join(here, '..', '..', 'web', 'dist'), sendWhatsApp, sendOtp, otpDelivery,
  whatsApp: whatsAppConfig ? { config: whatsAppConfig, routesFile: join(dataDir, 'whatsapp-routes.json') } : undefined });
const { portal } = created;

// Messages held for quiet hours go out when the quiet hours end.
setInterval(() => portal.releaseScheduled(), 60_000).unref();

created.app.listen(port, () => {
  console.log(`Enticra School API on http://localhost:${port}  (database: ${store.kind}, grader: ${grader.name}, demo login: ${devMode ? 'on, code 123456' : 'off'}, sign-in codes: ${devMode ? 'demo' : otpDelivery}, live WhatsApp: ${created.live ? created.live.mode : 'off'}, bus map: ${mapsKey ? 'Google' : 'plain'}, bus alerts: ${push ? 'on' : 'off'})`);
});

// Write anything still pending before the process stops.
const shutdown = () => { store.close().catch((e) => console.error('[db]', e.message)).finally(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
