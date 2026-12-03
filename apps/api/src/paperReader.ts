import Anthropic from '@anthropic-ai/sdk';
import heicConvert from 'heic-convert';
import type { PaperReader, PastQuestion, ScriptPage } from '@enticra/core';
import { PageError, cleanImage, sniff } from './pages';

/**
 * Reads past board question papers with Claude. A PDF goes to the model as it is
 * (Claude reads both the text layer and the page images); photos are turned
 * upright and cleaned first. The model lists every question with its marks,
 * type, chapter, a short topic name (used to match the same question in other
 * years) and a short draft answer the teacher checks.
 */

/** Claude reads PDFs up to 100 pages; requests must stay under 32 MB. */
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_TOTAL_BYTES = 30 * 1024 * 1024;
const MAX_FILES = 40;

function decode(dataUrl: string): Buffer {
  const m = /^data:[^;,]*(?:;[^;,]*)*;base64,(.*)$/s.exec(dataUrl);
  const buf = m ? Buffer.from(m[1], 'base64') : Buffer.alloc(0);
  if (!buf.length) throw new PageError('One of the files could not be read. Please add it again.');
  if (buf.length > MAX_FILE_BYTES) throw new PageError('One of the files is larger than 25 MB. Please upload a smaller PDF or photo.');
  return buf;
}

/** PDFs stay PDFs; HEIC and other photos become clean upright JPEGs. */
export async function preparePaperFiles(input: ScriptPage[]): Promise<ScriptPage[]> {
  if (!Array.isArray(input) || !input.length) throw new PageError('Add the question paper as a PDF or photos of its pages.');
  if (input.length > MAX_FILES) throw new PageError(`Add at most ${MAX_FILES} photos. For a longer paper, upload it as one PDF.`);
  const out: ScriptPage[] = [];
  let total = 0;
  for (const p of input) {
    if (!p?.dataUrl) continue;
    let buf = decode(p.dataUrl);
    const kind = sniff(buf);
    if (kind === 'pdf') {
      total += buf.length;
      out.push({ dataUrl: `data:application/pdf;base64,${buf.toString('base64')}` });
    } else {
      if (kind === 'heic') {
        try { buf = Buffer.from(await heicConvert({ buffer: new Uint8Array(buf), format: 'JPEG', quality: 0.92 })); }
        catch { throw new PageError('An iPhone photo (HEIC) could not be opened. Please take it again, or set the camera to "Most Compatible".'); }
      }
      const clean = await cleanImage(buf);
      total += clean.dataUrl.length * 0.75;
      out.push({ dataUrl: clean.dataUrl });
    }
    if (total > MAX_TOTAL_BYTES) throw new PageError('The files add up to more than 30 MB. Upload a smaller PDF, or fewer photos at a time.');
  }
  if (!out.length) throw new PageError('Add the question paper as a PDF or photos of its pages.');
  return out;
}

const SYSTEM = `You read previous years' Tamil Nadu board question papers (Class 10 SSLC and Class 12 HSC) so a school can find the questions that are asked again and again.
List every question in the paper, in order, exactly as printed. If the paper is printed in Tamil and English, give the English wording; if it is only in Tamil, keep the Tamil.
For an internal choice ("either ... or ..."), list each alternative as its own question, numbered like "41a" and "41b".
For multiple-choice questions give the options without their letters.
type: "mcq" for one-mark choose-the-answer questions, "short" for 2 or 3 marks, "long" for 5 marks, "construct" for graphs, constructions, maps, letters or essays.
chapter: choose from the chapter list you are given, written exactly as in the list. If the list does not have a fitting chapter, write the textbook chapter name.
topic: 3 to 8 words naming what the question asks, in a standard form, so the same question in another year gets the same topic, for example "Prove Basic Proportionality Theorem" or "nth term of an A.P.".
key: a short model answer or marking hint a teacher can check, one or two lines; for multiple choice, the correct option such as "(b) 13".
Skip instructions, headers, page numbers and blank pages. If the files are not a question paper, set is_question_paper to false and return no questions.`;

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['is_question_paper', 'questions'],
  properties: {
    is_question_paper: { type: 'boolean' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['no', 'text', 'options', 'marks', 'type', 'chapter', 'topic', 'key'],
        properties: {
          no: { type: 'string' },
          text: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          marks: { type: 'number' },
          type: { type: 'string', enum: ['mcq', 'short', 'long', 'construct'] },
          chapter: { type: 'string' },
          topic: { type: 'string' },
          key: { type: 'string' },
        },
      },
    },
  },
} as const;

interface ModelQuestion { no: string; text: string; options: string[]; marks: number; type: PastQuestion['type']; chapter: string; topic: string; key: string }

function fileBlock(dataUrl: string): Anthropic.Beta.BetaContentBlockParam | null {
  const pdf = /^data:application\/pdf;base64,(.+)$/s.exec(dataUrl);
  if (pdf) return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: pdf[1] } };
  const img = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/s.exec(dataUrl);
  if (img) return { type: 'image', source: { type: 'base64', media_type: img[1] as 'image/png' | 'image/jpeg' | 'image/webp', data: img[2] } };
  return null;
}

export function createClaudePaperReader(opts: { apiKey?: string; model?: string; fetch?: typeof fetch } = {}): PaperReader {
  const client = new Anthropic({ apiKey: opts.apiKey, ...(opts.fetch ? { fetch: opts.fetch } : {}) });
  const model = opts.model ?? 'claude-sonnet-5-5';
  return {
    name: 'claude',
    async read({ grade, subject, label, chapters, pages }) {
      const content: Anthropic.Beta.BetaContentBlockParam[] = [];
      for (const p of pages) {
        const block = p.dataUrl ? fileBlock(p.dataUrl) : null;
        if (block) content.push(block);
      }
      if (!content.length) throw new Error('No PDF or photo was received. Please upload the paper again.');
      content.push({ type: 'text', text: `This is the Class ${grade} ${subject} paper, ${label}. ${content.length > 1 ? `It has ${content.length} files, in page order.` : ''}\nChapters: ${chapters.length ? chapters.join('; ') : 'not given'}.\nList every question.` });
      const response = await client.beta.messages.create({
        model,
        max_tokens: 20000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: 'user', content }],
      });
      if (response.stop_reason === 'refusal') throw new Error('The AI declined to read this paper.');
      if (response.stop_reason === 'max_tokens') throw new Error('The AI’s answer was cut off. Delete the paper and upload only the question pages.');
      const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
      const parsed = JSON.parse(text) as { is_question_paper: boolean; questions: ModelQuestion[] };
      if (!parsed.is_question_paper) throw new Error('This does not look like a question paper. Check the file and upload it again.');
      return parsed.questions.map((q) => ({ no: q.no, text: q.text, opts: q.options, marks: q.marks, type: q.type, chapter: q.chapter, topic: q.topic, key: q.key }));
    },
  };
}
