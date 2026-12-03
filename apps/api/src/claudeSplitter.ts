import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { headerFromText, type PageHeader, type RosterEntry, type ScriptPage, type ScriptSplitter } from '@enticra/core';

const SYSTEM = `You are helping a teacher split one scanned PDF that holds a whole class's answer scripts, one student after another.
You see some consecutive pages of that PDF. For each page decide whether it is the FIRST page of a student's script: the page
where the student wrote their name and/or register number as a header (usually at the top of the page or on a cover sheet).
Pages that continue an answer, extra sheets, graph sheets and blank pages are not first pages. If a student writes their name
on every page, still mark it, and give the name: the teacher's system joins pages of the same student.
For a first page, copy the name and register number exactly as written (empty string if not written or unreadable), and give
the roll number of the student in the class list who wrote it, or 0 when you are not sure. Do not guess: a wrong student is
worse than none, because the teacher can assign unmatched pages by hand.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['pages'],
  properties: {
    pages: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['page', 'first_page', 'name', 'register_number', 'roll_no'],
        properties: { page: { type: 'integer' }, first_page: { type: 'boolean' }, name: { type: 'string' }, register_number: { type: 'string' }, roll_no: { type: 'integer' } },
      },
    },
  },
} as const;

interface ModelPage { page: number; first_page: boolean; name: string; register_number: string; roll_no: number }

/** Pages per request. Small enough that one bad answer only costs a few pages. */
export const SPLIT_BATCH = 10;
/** Requests at once. */
const PARALLEL = 3;
/** Headers are large handwriting; a smaller image keeps the requests cheap and quick. */
const DETECT_SIDE = 1100;

async function smallJpeg(dataUrl: string): Promise<string> {
  const buf = Buffer.from(dataUrl.split(',')[1] ?? '', 'base64');
  const out = await sharp(buf).resize({ width: DETECT_SIDE, height: DETECT_SIDE, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
  return out.toString('base64');
}

/**
 * Finds where each student's script starts in a whole-class PDF with Claude vision. Each page is sent
 * small, with the class list, so the model can read a handwritten name against the real names.
 */
export function createClaudeSplitter(opts: { apiKey?: string; model?: string; fetch?: typeof fetch } = {}): ScriptSplitter {
  const client = new Anthropic({ apiKey: opts.apiKey, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  const model = opts.model ?? 'claude-sonnet-5-5';

  async function batch(pages: ScriptPage[], from: number, roster: RosterEntry[]): Promise<PageHeader[]> {
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    for (let i = 0; i < pages.length; i++) {
      const n = from + i;
      content.push({ type: 'text', text: `PDF page ${n}:` });
      if (pages[i].dataUrl) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await smallJpeg(pages[i].dataUrl!) } });
      if (pages[i].text) content.push({ type: 'text', text: `Text printed on page ${n}: ${pages[i].text!.slice(0, 600)}` });
    }
    const list = roster.map((r) => `${r.rollNo}. ${r.name}${r.emis ? ` (EMIS ${r.emis})` : ''}`).join('\n');
    content.push({ type: 'text', text: `Class list (roll number, name):\n${list}\n\nAnswer for pages ${from} to ${from + pages.length - 1}.` });
    const response = await client.beta.messages.create({
      model,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      system: SYSTEM,
      messages: [{ role: 'user', content }],
    });
    if (response.stop_reason === 'refusal') throw new Error('The AI could not read the PDF. Please scan each student separately.');
    const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    const parsed = JSON.parse(text) as { pages: ModelPage[] };
    return pages.map((p, i) => {
      const n = from + i;
      const m = parsed.pages.find((x) => x.page === n);
      // A page the model skipped falls back to its printed text, if any.
      if (!m) return headerFromText(n, p.text ?? '');
      return { page: n, first: m.first_page, name: m.name.trim() || undefined, regNo: m.register_number.trim() || undefined, rollGuess: m.roll_no > 0 ? m.roll_no : undefined };
    });
  }

  return {
    name: 'claude',
    async detect(pages, roster, onProgress) {
      const starts: number[] = [];
      for (let i = 0; i < pages.length; i += SPLIT_BATCH) starts.push(i);
      const out: PageHeader[][] = new Array(starts.length);
      let done = 0;
      let next = 0;
      const worker = async () => {
        while (next < starts.length) {
          const k = next++;
          const s = starts[k];
          const slice = pages.slice(s, s + SPLIT_BATCH);
          try { out[k] = await batch(slice, s + 1, roster); }
          catch { out[k] = await batch(slice, s + 1, roster); } // one retry, then the whole upload fails
          done += slice.length;
          onProgress?.(done, pages.length);
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, starts.length) }, worker));
      return out.flat();
    },
  };
}
