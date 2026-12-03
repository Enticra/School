import type { PastPaper, PastQuestion, PastQuestionType, ScriptPage } from './types';

/**
 * Previous years' board question papers (SSLC for Class 10, HSC for Class 12).
 * A teacher uploads a paper; a reader (Claude on the server, a sample reader in
 * the demo) lists its questions; questions that come back paper after paper are
 * the "important questions" the paper builder can put first.
 */

export interface PaperReadInput { grade: number; subject: string; label: string; chapters: string[]; pages: ScriptPage[] }

/** Reads a question paper and lists its questions. */
export interface PaperReader {
  name: 'mock' | 'claude';
  read(input: PaperReadInput): Promise<PastQuestion[]>;
}

export const PAST_PAPER_GRADES = [10, 12] as const;
export const PAST_SESSIONS = ['March', 'June supplementary', 'September supplementary', 'Model exam'] as const;
export const boardOf = (grade: number) => (grade === 10 ? 'SSLC' : grade === 12 ? 'HSC' : `Class ${grade}`);

/** The usual question type for a mark value in the board pattern. */
export function typeForMarks(marks: number): PastQuestionType {
  if (marks <= 1) return 'mcq';
  if (marks <= 3) return 'short';
  if (marks <= 6) return 'long';
  return 'construct';
}

const STOP = new Set(('a an the of and or to in on for is are be by with from that this its it as at into find show prove ' +
  'what which given if then than using use their your you write state each two three any following value values').split(' '));

/** Words that carry a question's meaning: lower case, numbers dropped, common words removed. */
export function questionWords(text: string): Set<string> {
  const words = text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\d+(st|nd|rd|th)?/g, ' ').split(/[^\p{L}]+/u);
  return new Set(words.filter((w) => w.length > 1 && !STOP.has(w)));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const w of a) if (b.has(w)) common++;
  return common / (a.size + b.size - common);
}

/**
 * How alike two questions are, 0 to 1. The same question asked with other numbers
 * ("Find the 15th term of 7, 11, 15, …" and "Find the 20th term of 3, 8, 13, …")
 * scores high. The reader's short topic name counts too, when both have one.
 */
export function questionSimilarity(a: Pick<PastQuestion, 'text' | 'topic'>, b: Pick<PastQuestion, 'text' | 'topic'>): number {
  const text = jaccard(questionWords(a.text), questionWords(b.text));
  const topic = a.topic && b.topic ? jaccard(questionWords(a.topic), questionWords(b.topic)) : 0;
  return Math.max(text, topic >= 0.75 ? Math.min(1, topic) * 0.9 : 0);
}

export const SAME_QUESTION = 0.6;

export interface ImportantQuestion {
  id: string;
  text: string;
  opts?: string[];
  key: string;
  type: PastQuestionType;
  marks: number;
  chapter: string;
  topic: string;
  /** In how many different papers it was asked. */
  count: number;
  /** Where it was asked, newest first. */
  askedIn: { paperId: string; label: string; year: number; no: string }[];
}

function hashId(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `iq${(h >>> 0).toString(36)}`;
}

/**
 * Group the questions of every ready paper into "the same question", and rank the
 * groups: asked in the most papers first, then more marks, then the newest.
 * The wording shown is the newest paper's.
 */
export function rankImportant(papers: PastPaper[]): ImportantQuestion[] {
  const ready = papers.filter((p) => p.status === 'ready').sort((a, b) => b.year - a.year || b.createdAt.localeCompare(a.createdAt));
  const groups: { rep: PastQuestion; items: { paper: PastPaper; q: PastQuestion }[] }[] = [];
  for (const paper of ready) {
    for (const q of paper.questions) {
      let best: (typeof groups)[number] | null = null;
      let bestScore = SAME_QUESTION;
      for (const g of groups) {
        const s = questionSimilarity(g.rep, q);
        if (s >= bestScore) { best = g; bestScore = s; }
      }
      if (best) best.items.push({ paper, q });
      else groups.push({ rep: q, items: [{ paper, q }] });
    }
  }
  return groups.map((g) => {
    const seen = new Map<string, ImportantQuestion['askedIn'][number]>();
    for (const { paper, q } of g.items) if (!seen.has(paper.id)) seen.set(paper.id, { paperId: paper.id, label: paper.label, year: paper.year, no: q.no });
    const rep = g.rep;
    const key = g.items.map((x) => x.q.key).find((k) => k?.trim()) ?? '';
    return { id: hashId(`${rep.text}|${rep.marks}`), text: rep.text, opts: rep.opts, key, type: rep.type, marks: rep.marks, chapter: rep.chapter, topic: rep.topic ?? '', count: seen.size, askedIn: [...seen.values()] };
  }).sort((a, b) => b.count - a.count || b.marks - a.marks || (b.askedIn[0]?.year ?? 0) - (a.askedIn[0]?.year ?? 0));
}

const TYPES: PastQuestionType[] = ['mcq', 'short', 'long', 'construct'];
const cut = (s: unknown, n: number) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Tidy what a reader returned: trimmed text, sane marks, a known type, options only for multiple choice. */
export function cleanPastQuestions(list: PastQuestion[], chapters: string[]): PastQuestion[] {
  const out: PastQuestion[] = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const text = cut(raw?.text, 2000);
    if (!text) continue;
    const marks = Math.max(1, Math.min(20, Math.round(Number(raw.marks) || 1)));
    const type = TYPES.includes(raw.type) ? raw.type : typeForMarks(marks);
    const opts = type === 'mcq' && Array.isArray(raw.opts) ? raw.opts.map((o) => cut(o, 300)).filter(Boolean).slice(0, 6) : [];
    const chapterRaw = cut(raw.chapter, 120);
    const chapter = chapters.find((c) => c.toLowerCase() === chapterRaw.toLowerCase()) ?? (chapterRaw || 'Other');
    out.push({ no: cut(raw.no, 12) || String(out.length + 1), text, marks, type, chapter, topic: cut(raw.topic, 120) || undefined, key: cut(raw.key, 1000) || undefined, ...(opts.length >= 2 ? { opts } : {}) });
    if (out.length >= 150) break;
  }
  return out;
}

// ---------------------------------------------------------------- sample reader (demo and servers without an AI key)

type S = [string, number, string, string, string?, string[]?];
/** A small pool of SSLC-style Maths questions; each sample paper takes a different mix so some questions recur. */
const SAMPLE_10_MATHS: S[] = [
  ['If A = {1, 2} and B = {3, 4}, find A × B.', 2, 'Relations and Functions', 'Cartesian product of sets', '{(1, 3), (1, 4), (2, 3), (2, 4)}'],
  ['Show that the function f(x) = 2x + 3 from ℝ to ℝ is one-one and onto.', 5, 'Relations and Functions', 'Show function is one-one and onto', 'One-one (2), onto (2), conclusion (1).'],
  ['Find the 15th term of the A.P. 7, 11, 15, …', 2, 'Numbers and Sequences', 'nth term of an A.P.', 'a = 7, d = 4; t₁₅ = 63.'],
  ['Use Euclid’s division lemma to find the HCF of 84 and 120.', 2, 'Numbers and Sequences', 'HCF by Euclid’s division lemma', 'HCF = 12.'],
  ['Find the sum of the first 20 terms of 3 + 7 + 11 + …', 5, 'Numbers and Sequences', 'Sum of n terms of an A.P.', 'S₂₀ = 820.'],
  ['Find the sum of 6 + 66 + 666 + … to n terms.', 5, 'Numbers and Sequences', 'Sum of series 6 + 66 + 666', '2/27(10ⁿ⁺¹ − 10 − 9n).'],
  ['Solve x² − 5x + 6 = 0 by completing the square.', 5, 'Algebra', 'Solve quadratic by completing the square', 'x = 2 or 3.'],
  ['Find the square root of 64x⁴ − 16x³ + 17x² − 2x + 1 by long division.', 5, 'Algebra', 'Square root of polynomial by division', '|8x² − x + 1|.'],
  ['Draw the graph of y = x² − 4x + 3 and use it to solve x² − 4x + 3 = 0.', 8, 'Algebra', 'Graph of quadratic to solve equation', 'Table (2), plot (4), roots 1 and 3 (2).'],
  ['State and prove the Basic Proportionality Theorem.', 5, 'Geometry', 'Prove Basic Proportionality Theorem', 'Statement, figure, construction, proof.'],
  ['Prove that the angle bisector of a triangle divides the opposite side in the ratio of the other two sides.', 5, 'Geometry', 'Prove angle bisector theorem', 'Figure (2), proof using BPT (3).'],
  ['Construct a triangle similar to a given triangle PQR with its sides equal to 3/5 of the corresponding sides of PQR.', 8, 'Geometry', 'Construct similar triangle with scale factor', 'Rough figure (1), steps (5), verification (2).'],
  ['Find the area of the triangle with vertices (1, 2), (4, 6) and (7, 2).', 5, 'Coordinate Geometry', 'Area of triangle from vertices', '12 sq. units.'],
  ['Find the slope of the line joining (2, 3) and (6, 11).', 2, 'Coordinate Geometry', 'Slope of line through two points', 'm = 2.'],
  ['Prove that (1 − cos θ)/(1 + cos θ) = (cosec θ − cot θ)².', 5, 'Trigonometry', 'Prove trigonometric identity', 'Expand RHS and simplify.'],
  ['From the top of a 50 m tower, the angles of depression of two cars are 30° and 60°. Find the distance between them.', 5, 'Trigonometry', 'Heights and distances angles of depression', '100/√3 ≈ 57.73 m.'],
  ['sin²θ + cos²θ equals', 1, 'Trigonometry', 'Basic trigonometric identity', '(b) 1', ['0', '1', 'tan θ', '2']],
  ['The volume of a cone is', 1, 'Mensuration', 'Volume of cone formula', '(b) ⅓πr²h', ['πr²h', '⅓πr²h', '4/3 πr³', '2πrh']],
  ['A cone of height 24 cm and radius 6 cm is reshaped into a sphere. Find its radius.', 5, 'Mensuration', 'Cone recast into sphere', 'r = 6 cm.'],
  ['Find the volume of a frustum with radii 8 cm and 4 cm and height 6 cm.', 5, 'Mensuration', 'Volume of frustum', '224π cm³.'],
  ['Find the coefficient of variation of 20, 18, 32, 24, 26.', 5, 'Statistics and Probability', 'Coefficient of variation', 'CV ≈ 20.4%.'],
  ['Two dice are rolled. Find the probability that the sum is 8.', 2, 'Statistics and Probability', 'Probability with two dice', '5/36.'],
  ['The probability of a sure event is', 1, 'Statistics and Probability', 'Probability of sure event', '(c) 1', ['0', '½', '1', '2']],
  ['Find the 20th term of the A.P. 3, 8, 13, …', 2, 'Numbers and Sequences', 'nth term of an A.P.', 'a = 3, d = 5; t₂₀ = 98.'],
];

function labelSeed(label: string): number {
  let h = 7;
  for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

/** Sample questions for a paper, so the demo shows recurring questions without an AI key. */
export function samplePastQuestions(grade: number, subject: string, label: string, chapters: string[]): PastQuestion[] {
  const seed = labelSeed(label);
  if (grade === 10 && subject === 'Maths') {
    // Questions 0..9 are "favourites" that appear in most papers; the rest rotate.
    return SAMPLE_10_MATHS.filter((_, i) => (i < 12 ? (seed + i) % 4 !== 0 : (seed + i) % 3 === 0))
      .map(([text, marks, chapter, topic, key, opts], i) => ({ no: String(i + 1), text, marks, type: typeForMarks(marks), chapter, topic, key, ...(opts ? { opts } : {}) }));
  }
  const list = chapters.length ? chapters : [`${subject} unit 1`, `${subject} unit 2`, `${subject} unit 3`];
  return list.flatMap((ch, ci) => [
    { no: '', text: `Explain the main ideas of “${ch}” with an example.`, marks: 5, type: 'long' as const, chapter: ch, topic: `Main ideas of ${ch}`, key: 'Sample question: replace it with the real paper by setting up the AI reader.' },
    ...((seed + ci) % 2 ? [{ no: '', text: `Define two key terms from “${ch}”.`, marks: 2, type: 'short' as const, chapter: ch, topic: `Key terms of ${ch}`, key: 'One mark for each definition.' }] : []),
  ]).map((q, i) => ({ ...q, no: String(i + 1) }));
}

export const mockPaperReader: PaperReader = {
  name: 'mock',
  async read({ grade, subject, label, chapters }) { return samplePastQuestions(grade, subject, label, chapters); },
};
