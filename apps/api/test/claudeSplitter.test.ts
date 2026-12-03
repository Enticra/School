import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { splitScripts } from '@enticra/core';
import { createClaudeSplitter, SPLIT_BATCH } from '../src/claudeSplitter';
import { prepareClassPdf, PageError } from '../src/pages';

const roster = [{ id: 's1', name: 'Kavin R', rollNo: 1, emis: '' }, { id: 's2', name: 'Meena Lakshmi', rollNo: 2, emis: '' }];

describe('Claude splitter', () => {
  it('sends pages in batches with the class list and reads each first page', async () => {
    const photo = 'data:image/jpeg;base64,' + (await sharp({ create: { width: 40, height: 60, channels: 3, background: '#fff' } }).jpeg().toBuffer()).toString('base64');
    const pages = Array.from({ length: SPLIT_BATCH + 2 }, () => ({ dataUrl: photo }));
    const bodies: any[] = [];
    const fetchFn = (async (_u: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      bodies.push(body);
      const text = body.messages[0].content.filter((c: any) => c.type === 'text').map((c: any) => c.text).join('\n');
      const from = Number(/pages (\d+) to (\d+)/.exec(text)![1]);
      const to = Number(/pages (\d+) to (\d+)/.exec(text)![2]);
      const out = [];
      for (let n = from; n <= to; n++) out.push({ page: n, first_page: n === 1 || n === SPLIT_BATCH + 1, name: n === 1 ? 'Kavin' : n === SPLIT_BATCH + 1 ? 'Meena L' : '', register_number: '', roll_no: n === 1 ? 1 : n === SPLIT_BATCH + 1 ? 2 : 0 });
      const message = { id: 'm', type: 'message', role: 'assistant', model: 'x', stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: 'text', text: JSON.stringify({ pages: out }) }] };
      return new Response(JSON.stringify(message), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    const headers = await createClaudeSplitter({ apiKey: 'test', fetch: fetchFn }).detect(pages, roster);
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[0])).toContain('Meena Lakshmi');
    const groups = splitScripts(headers, roster);
    expect(groups.map((g) => [g.student?.id, g.pages.length])).toEqual([['s1', SPLIT_BATCH], ['s2', 2]]);
  });
});

describe('prepareClassPdf', () => {
  it('turns every PDF page into a clean JPEG and refuses photos', async () => {
    const pdf = readFileSync(join(__dirname, 'fixtures', 'two-pages.pdf'));
    const pages = await prepareClassPdf(`data:application/pdf;base64,${pdf.toString('base64')}`);
    expect(pages).toHaveLength(2);
    expect(pages[0].dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#fff' } }).png().toBuffer();
    await expect(prepareClassPdf(`data:image/png;base64,${png.toString('base64')}`)).rejects.toBeInstanceOf(PageError);
  });
});
