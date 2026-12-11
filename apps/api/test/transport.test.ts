import { describe, expect, it } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import request from 'supertest';
import { createSeed } from '@enticra/core';
import { createApp, MAP_CSP, SITE_CSP } from '../src/app';
import { pushConfigFromEnv } from '../src/push';

const NOW = new Date(2026, 9, 26, 9, 0);
async function login(app: Parameters<typeof request>[0], phone: string) {
  await request(app).post('/api/auth/request').send({ phone }).expect(200);
  return (await request(app).post('/api/auth/verify').send({ phone, code: '123456' }).expect(200)).body.token as string;
}

describe('school bus over the API', () => {
  it('keeps a driver to bus trips only', async () => {
    const { app } = createApp({ db: createSeed(NOW), save: () => {}, devMode: true });
    const driver = await login(app, '9840012121');
    const rpc = (method: string, ...args: unknown[]) => request(app).post(`/api/rpc/${method}`).set('authorization', `Bearer ${driver}`).send({ args });
    expect((await rpc('me').expect(200)).body.result.user.role).toBe('driver');
    expect((await rpc('myRoutes').expect(200)).body.result.routes.map((r: { name: string }) => r.name)).toEqual(['Route 4']);
    for (const m of ['listStudents', 'listClasses', 'dashboard', 'getStudent', 'transportSetup', 'myBus', 'listMessages']) await rpc(m).expect(403);
    await rpc('noSuchThing').expect(404);
  });

  it('sends phone alerts to saved browsers and forgets expired ones', async () => {
    const sent: { endpoint: string; payload: string }[] = [];
    const { app } = createApp({
      db: createSeed(NOW), save: () => {}, devMode: true,
      push: { publicKey: 'pub', privateKey: 'priv', contact: 'mailto:test@example.com' },
      pushSend: async (sub, payload) => { if (sub.endpoint.endsWith('/gone')) throw Object.assign(new Error('gone'), { statusCode: 410 }); sent.push({ endpoint: sub.endpoint, payload }); },
    });
    expect((await request(app).get('/api/config').expect(200)).body.pushKey).toBe('pub');
    const parent = await login(app, '9840044444');
    const principal = await login(app, '9840011111');
    const keys = { p256dh: 'BAbc', auth: 'xyz' };
    for (const endpoint of ['https://push.example.com/ok', 'https://push.example.com/gone'])
      await request(app).post('/api/rpc/savePushSubscription').set('authorization', `Bearer ${parent}`).send({ args: [{ endpoint, keys }] }).expect(200);
    await request(app).post('/api/rpc/changeRun').set('authorization', `Bearer ${principal}`).send({ args: [{ routeId: 'route_s1_4', date: new Date().toLocaleDateString('en-CA'), note: 'Bus 5 is 10 minutes late today.' }] }).expect(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent.map((s) => s.endpoint)).toEqual(['https://push.example.com/ok']);
    expect(JSON.parse(sent[0].payload).body).toContain('10 minutes late');
    // The expired browser was dropped.
    await request(app).post('/api/rpc/changeRun').set('authorization', `Bearer ${principal}`).send({ args: [{ routeId: 'route_s1_4', date: new Date().toLocaleDateString('en-CA'), note: 'Now on time.' }] }).expect(200);
    await new Promise((r) => setTimeout(r, 20));
    expect(sent).toHaveLength(2);
  });

  it('gives the map page its own security rules and keeps the strict ones elsewhere', async () => {
    const web = mkdtempSync(join(tmpdir(), 'web-'));
    mkdirSync(web, { recursive: true });
    writeFileSync(join(web, 'index.html'), '<!doctype html>');
    writeFileSync(join(web, 'map.html'), '<!doctype html>');
    const { app } = createApp({ db: createSeed(NOW), save: () => {}, devMode: true, webDist: web, maps: { key: 'browser-key' } });
    const map = await request(app).get('/map.html').expect(200);
    expect(map.headers['content-security-policy']).toBe(MAP_CSP);
    expect(map.headers['x-frame-options']).toBe('SAMEORIGIN');
    const home = await request(app).get('/').expect(200);
    expect(home.headers['content-security-policy']).toBe(SITE_CSP);
    expect(home.headers['x-frame-options']).toBe('DENY');
    expect((await request(app).get('/api/config').expect(200)).body.mapsKey).toBe('browser-key');
  });

  it('reads alert keys from the environment only when both are set', () => {
    expect(pushConfigFromEnv({ PUSH_PUBLIC_KEY: 'a' })).toBeNull();
    expect(pushConfigFromEnv({ PUSH_PUBLIC_KEY: 'a', PUSH_PRIVATE_KEY: 'b' })?.contact).toMatch(/^mailto:/);
  });
});
