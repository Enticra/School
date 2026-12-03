import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { createSeed } from '@enticra/core';
import { createApp } from '../src/app';
import { createClaudePaperReader, preparePaperFiles } from '../src/paperReader';

function fakeClaude(reply: unknown) {
  const calls: { body: any }[] = [];
  const fetchFn = (async (_url: unknown, init?: RequestInit) => {
    calls.push({ body: JSON.parse(String(init?.body)) });
    const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-sonnet-5-5', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify(reply) }] };
    return new Response(JSON.stringify(message), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { fetchFn, calls };
}

describe('past paper reader', () => {
  it('sends PDFs as documents and photos as images, and returns the questions', async () => {
    const { fetchFn, calls } = fakeClaude({ is_question_paper: true, questions: [{ no: '1', text: 'The HCF of 65 and 117 is', options: ['4', '13', '7', '11'], marks: 1, type: 'mcq', chapter: 'Numbers and Sequences', topic: 'HCF of two numbers', key: '(b) 13' }] });
    const reader = createClaudePaperReader({ apiKey: 'test', fetch: fetchFn });
    const out = await reader.read({ grade: 10, subject: 'Maths', label: 'SSLC March 2025', chapters: ['Numbers and Sequences'], pages: [{ dataUrl: 'data:application/pdf;base64,JVBERi0=' }, { dataUrl: 'data:image/jpeg;base64,AAAA' }] });
    const content = calls[0].body.messages[0].content as { type: string }[];
    expect(content.map((c) => c.type)).toEqual(['document', 'image', 'text']);
    expect(out[0]).toMatchObject({ text: 'The HCF of 65 and 117 is', opts: ['4', '13', '7', '11'], key: '(b) 13', topic: 'HCF of two numbers' });
  });

  it('says so when the file is not a question paper', async () => {
    const { fetchFn } = fakeClaude({ is_question_paper: false, questions: [] });
    const reader = createClaudePaperReader({ apiKey: 'test', fetch: fetchFn });
    await expect(reader.read({ grade: 10, subject: 'Maths', label: 'x', chapters: [], pages: [{ dataUrl: 'data:image/jpeg;base64,AAAA' }] })).rejects.toThrow(/does not look like a question paper/);
  });

  it('keeps PDFs as they are and turns photos into JPEGs', async () => {
    const pdf = readFileSync(join(__dirname, 'fixtures', 'two-pages.pdf'));
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const out = await preparePaperFiles([{ dataUrl: `data:application/octet-stream;base64,${pdf.toString('base64')}` }, { dataUrl: `data:image/png;base64,${png.toString('base64')}` }]);
    expect(out[0].dataUrl!.startsWith('data:application/pdf;base64,')).toBe(true);
    expect(out[1].dataUrl!.startsWith('data:image/jpeg;base64,')).toBe(true);
    await expect(preparePaperFiles([])).rejects.toThrow(/Add the question paper/);
  });
});

describe('past paper API', () => {
  it('uploads a paper for a teacher, reads it, and keeps parents out', async () => {
    const { app, portal } = createApp({ db: createSeed(new Date(2026, 9, 26, 9, 0)), save: () => {}, devMode: true });
    const login = async (phone: string) => {
      await request(app).post('/api/auth/request').send({ phone }).expect(200);
      return (await request(app).post('/api/auth/verify').send({ phone, code: '123456' }).expect(200)).body.token as string;
    };
    const teacher = await login('9840022222');
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#ffffff' } }).png().toBuffer();
    const res = await request(app).post('/api/rpc/uploadPastPaper').set('authorization', `Bearer ${teacher}`)
      .send({ args: [{ grade: 10, subject: 'Maths', year: 2026, session: 'March', chapters: [], pages: [{ dataUrl: `data:image/png;base64,${png.toString('base64')}` }] }] }).expect(200);
    expect(res.body.result.status).toBe('reading');
    await portal.pastReads.get(res.body.result.id);
    const imp = await request(app).post('/api/rpc/importantQuestions').set('authorization', `Bearer ${teacher}`).send({ args: [10, 'Maths'] }).expect(200);
    expect(imp.body.result.papers).toBe(5);
    expect(imp.body.result.questions[0].count).toBeGreaterThanOrEqual(3);
    const parent = await login('9840044444');
    await request(app).post('/api/rpc/uploadPastPaper').set('authorization', `Bearer ${parent}`).send({ args: [{ grade: 10, subject: 'Maths', year: 2026, session: 'June supplementary', pages: [{ dataUrl: 'data:image/png;base64,AAAA' }] }] }).expect(403);
  });
});
