import { describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createSeed } from '@enticra/core';
import { createApp } from '../src/app';
import { createSmsSender, smsConfigFromEnv, SmsError } from '../src/sms';

const ok = () => new Response(JSON.stringify({ Status: 'Success', Details: 'session-1' }), { status: 200 });

describe('SMS sign-in codes', () => {
  it('reads the settings, and is off when SMS_PROVIDER is empty', () => {
    expect(smsConfigFromEnv({})).toBeNull();
    expect(smsConfigFromEnv({ SMS_PROVIDER: '2Factor', TWOFACTOR_API_KEY: ' k ' })).toEqual({ provider: '2factor', apiKey: 'k', template: undefined });
    expect(() => smsConfigFromEnv({ SMS_PROVIDER: '2factor' })).toThrow(/TWOFACTOR_API_KEY/);
    expect(() => smsConfigFromEnv({ SMS_PROVIDER: 'other', TWOFACTOR_API_KEY: 'k' })).toThrow(/not supported/);
  });

  it('asks 2Factor to deliver our own code, with the template when one is set', async () => {
    const fetchFn = vi.fn(async () => ok());
    await createSmsSender({ provider: '2factor', apiKey: 'KEY', template: 'Enticra OTP' }, fetchFn as unknown as typeof fetch)('98400 11111', '482913');
    expect(fetchFn).toHaveBeenCalledWith('https://2factor.in/API/V1/KEY/SMS/9840011111/482913/Enticra%20OTP', expect.objectContaining({ method: 'POST' }));
    await createSmsSender({ provider: '2factor', apiKey: 'KEY' }, fetchFn as unknown as typeof fetch)('9840011111', '000001');
    expect(fetchFn).toHaveBeenLastCalledWith('https://2factor.in/API/V1/KEY/SMS/9840011111/000001', expect.anything());
  });

  it('reports a refused or failed send without leaking the key or code', async () => {
    const refused = vi.fn(async () => new Response(JSON.stringify({ Status: 'Error', Details: 'Invalid API Key' }), { status: 200 }));
    await expect(createSmsSender({ provider: '2factor', apiKey: 'SECRETKEY' }, refused as unknown as typeof fetch)('9840011111', '123456')).rejects.toThrow(/Invalid API Key/);
    const down = vi.fn(async () => { throw new TypeError('fetch failed https://2factor.in/API/V1/SECRETKEY'); });
    const err = await createSmsSender({ provider: '2factor', apiKey: 'SECRETKEY' }, down as unknown as typeof fetch)('9840011111', '123456').catch((e) => e);
    expect(err).toBeInstanceOf(SmsError);
    expect(String(err.message)).not.toContain('SECRETKEY');
  });

  it('signs in with the texted code when demo login is off, and says so when the SMS fails', async () => {
    const sent: Record<string, string> = {};
    let fail = false;
    const { app } = createApp({ db: createSeed(new Date(2026, 9, 26, 9, 0)), save: () => {}, devMode: false, otpDelivery: 'sms:2factor', sendOtp: async (phone, code) => { if (fail) throw new SmsError('down'); sent[phone] = code; } });
    const req = await request(app).post('/api/auth/request').send({ phone: '9840022222' }).expect(200);
    expect(req.body.devCode).toBeUndefined();
    expect(sent['9840022222']).toMatch(/^\d{6}$/);
    await request(app).post('/api/auth/verify').send({ phone: '9840022222', code: '123456' === sent['9840022222'] ? '654321' : '123456' }).expect(401);
    await request(app).post('/api/auth/request').send({ phone: '9840022222' }).expect(200);
    const res = await request(app).post('/api/auth/verify').send({ phone: '9840022222', code: sent['9840022222'] }).expect(200);
    expect(res.body.user.role).toBe('teacher');
    fail = true;
    const bad = await request(app).post('/api/auth/request').send({ phone: '9840011111' }).expect(502);
    expect(bad.body.error).toMatch(/could not send/);
    expect((await request(app).get('/api/health')).body.signInCodes).toBe('sms:2factor');
  });
});
