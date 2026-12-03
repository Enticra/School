import type { AnswerScript, Exam, PageIssue, Question, ResponseGrade, SchoolSettings, ScriptPage, StepResult } from './types';
import { round1 } from './util';

export interface GradeInput {
  exam: Exam;
  script: AnswerScript;
  policy: SchoolSettings['markingPolicy'];
  threshold: number;
}

/** Marks per question, plus any pages the grader could not read well. */
export type GradeResult = ResponseGrade[] & { pageIssues?: PageIssue[] };

/**
 * A grader reads an answer script and proposes marks. Flagged answers always go to the teacher;
 * a script with no flagged answers may be accepted by itself (see autoAcceptable).
 */
export interface Grader {
  name: 'mock' | 'claude';
  grade(input: GradeInput): Promise<GradeResult>;
}

/** Lower-case, strip spaces and unify symbols so "x = 2" matches "x=2" and "cm²" matches "cm2". */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/π/g, 'pi')
    .replace(/[×✕]/g, 'x')
    .replace(/[−–—]/g, '-')
    .replace(/θ/g, 'theta')
    .replace(/\s+/g, '');
}

export function scoreSteps(q: Question, answer: string, policy: SchoolSettings['markingPolicy']): StepResult[] {
  const a = normalize(answer);
  return q.steps.map((step) => {
    const found = step.keywords.some((k) => a.includes(normalize(k)));
    // School mode is lenient on the presentation steps (units, formula statement) when the final answer is right.
    return { text: step.text, max: step.marks, awarded: found ? step.marks : 0, found };
  }).map((r, i, all) => {
    if (policy === 'school' && !r.found && /unit|formula|statement/i.test(r.text)) {
      const finalFound = all.filter((x) => !/unit|formula|statement/i.test(x.text)).at(-1)?.found;
      if (finalFound) return { ...r, awarded: r.max, found: true };
    }
    return r;
  });
}

function feedbackFor(q: Question, steps: StepResult[]): string {
  const missed = steps.filter((s) => !s.found);
  if (missed.length === 0) return 'Complete answer. Every step in the marking scheme is shown.';
  if (missed.length === steps.length) return `Revise "${q.chapter}". Start from: ${q.steps[0].text.toLowerCase()}.`;
  return `Show this step to get full marks: ${missed.map((m) => m.text.toLowerCase()).join('; ')}.`;
}

/**
 * Keyword grader used in demo mode and as the offline fallback. It reads the
 * page transcript (typed sample scripts) and checks each marking-scheme step.
 */
export const mockGrader: Grader = {
  name: 'mock',
  async grade({ exam, script, policy, threshold }) {
    const transcript: Record<string, string> = {};
    for (const p of script.pages) Object.assign(transcript, p.transcript ?? {});
    return exam.questions.map((q) => {
      const answer = transcript[q.no];
      if (answer === undefined) {
        return {
          no: q.no, transcription: '', aiMarks: 0, maxMarks: q.maxMarks, confidence: 0,
          reason: 'Could not read this answer from the scan. Please mark it yourself.',
          feedback: '', steps: q.steps.map((s) => ({ text: s.text, max: s.marks, awarded: 0, found: false })),
          needsReview: true,
        };
      }
      const steps = scoreSteps(q, answer, policy);
      const aiMarks = round1(Math.min(q.maxMarks, steps.reduce((t, s) => t + s.awarded, 0)));
      const hit = steps.filter((s) => s.found).length;
      const ratio = hit / steps.length;
      let confidence = ratio === 1 || ratio === 0 ? 0.94 : 0.62 + 0.2 * ratio;
      if (answer.trim().length < 3) confidence = 0.55;
      if (q.maxMarks >= 5 && ratio > 0 && ratio < 1) confidence -= 0.06;
      confidence = Math.round(confidence * 100) / 100;
      const parts = steps.map((s) => `${s.found ? '✓' : '✗'} ${s.text} (${s.awarded}/${s.max})`);
      return {
        no: q.no,
        transcription: answer,
        aiMarks,
        maxMarks: q.maxMarks,
        confidence,
        reason: parts.join(' · '),
        feedback: feedbackFor(q, steps),
        steps,
        needsReview: confidence < threshold,
      };
    });
  },
};

export function scriptTotal(responses: ResponseGrade[]): number {
  return round1(responses.reduce((t, r) => t + (r.teacherMarks ?? r.aiMarks), 0));
}

export function examMax(exam: Exam): number {
  return exam.questions.reduce((t, q) => t + q.maxMarks, 0);
}

// ---------------------------------------------------------------- confidence-based review

/** Questions that still need an answer key before the AI may accept marks without a teacher. */
export function missingAnswerKeys(exam: Exam): string[] {
  return exam.questions.filter((q) => !q.answerKey?.trim()).map((q) => q.no);
}

/**
 * True when a graded script can be accepted without teacher review: the school allows it, every
 * question has an answer key, every page was readable, and the AI is confident about every answer.
 */
export function autoAcceptable(exam: Exam, script: AnswerScript, settings: SchoolSettings): boolean {
  return settings.aiAutoAccept !== false
    && script.status === 'graded'
    && !script.pageIssues?.length
    && missingAnswerKeys(exam).length === 0
    && script.responses.length === exam.questions.length
    && script.responses.every((r) => !r.needsReview);
}

const SAME_ANSWER_MIN = 3; // characters after normalising; shorter answers ("2", "a") match by chance

/**
 * Compare answers across a test's scripts. Students who wrote the same answer to a question should
 * get the same marks:
 *  - same answer, different marks: flag every unapproved copy so the teacher settles it once;
 *  - same answer, same marks, and at least one copy the AI was sure of (or a teacher approved):
 *    a copy flagged only for low confidence is cleared, because the answer was read the same way.
 * Approved scripts are never changed. Returns how many answers changed.
 */
export function reconcileSimilar(exam: Exam, scripts: AnswerScript[], threshold: number): number {
  let changed = 0;
  const graded = scripts.filter((s) => (s.status === 'graded' || s.status === 'approved') && s.responses.length);
  for (const q of exam.questions) {
    const groups = new Map<string, { s: AnswerScript; r: ResponseGrade }[]>();
    for (const s of graded) {
      const r = s.responses.find((x) => x.no === q.no);
      if (!r) continue;
      const key = normalize(r.transcription ?? '');
      if (key.length < SAME_ANSWER_MIN) continue;
      groups.set(key, [...(groups.get(key) ?? []), { s, r }]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const final = (x: { r: ResponseGrade }) => x.r.teacherMarks ?? x.r.aiMarks;
      const marks = new Set(group.map(final));
      for (const x of group) {
        if (x.s.status !== 'graded') continue;
        if (marks.size > 1) {
          if (!x.r.needsReview || !x.r.flag) changed++;
          x.r.needsReview = true;
          x.r.flag = 'Another student wrote the same answer and got different marks. Decide the mark once for both.';
          x.r.sameAs = undefined;
          continue;
        }
        const trusted = group.some((o) => o !== x && (o.s.status === 'approved' || (!o.r.needsReview && o.r.confidence >= threshold)));
        const lowConfidenceOnly = x.r.needsReview && !x.r.flag && x.r.confidence > 0 && !x.s.pageIssues?.length;
        if (trusted && lowConfidenceOnly) { x.r.needsReview = false; changed++; }
        x.r.sameAs = group.length - 1;
      }
    }
  }
  return changed;
}

// ---------------------------------------------------------------- whole-class PDF: find each student's script

/** What the splitter read at the top of one page of a class PDF. */
export interface PageHeader {
  /** 1-based page number in the PDF. */
  page: number;
  /** True when this page starts a new student's script (name or register number written on it). */
  first: boolean;
  name?: string;
  /** Register number, roll number or EMIS number as written. */
  regNo?: string;
  /** Roll number of the roster student the splitter thinks this is, if it gave one. */
  rollGuess?: number;
}

/** Reads a class PDF's pages and says where each student's script starts. */
export interface ScriptSplitter {
  name: 'text' | 'claude';
  detect(pages: ScriptPage[], roster: RosterEntry[], onProgress?: (done: number, total: number) => void): Promise<PageHeader[]>;
}

export interface RosterEntry { id: string; name: string; rollNo: number; emis: string }

/** Spelling variants common in Indian names written in English: Lakshmi/Laxmi, Senthil/Sendhil, Sree/Sri. */
const sounds = (t: string) => t.replace(/ksh/g, 'x').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/aa/g, 'a').replace(/([tdkgbp])h/g, '$1').replace(/w/g, 'v').replace(/(.)\1/g, '$1');
const tokens = (name: string) => name.toLowerCase().replace(/[^a-z\u0B80-\u0BFF ]+/g, ' ').split(/\s+/).filter((t) => t.length > 1).map(sounds);

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

/** 0..1: how alike two names are, ignoring initials, order and small spelling slips. */
export function nameSimilarity(a: string, b: string): number {
  const ta = tokens(a), tb = tokens(b);
  if (!ta.length || !tb.length) return 0;
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  let total = 0;
  for (const t of short) total += Math.max(...long.map((u) => 1 - editDistance(t, u) / Math.max(t.length, u.length)));
  return total / short.length;
}

/** Find the roster student a script header belongs to. Register/EMIS numbers win; then roll number; then name. */
export function matchStudent(h: Pick<PageHeader, 'name' | 'regNo' | 'rollGuess'>, roster: RosterEntry[]): RosterEntry | null {
  const digits = (h.regNo ?? '').replace(/\D/g, '');
  const nameOk = (r: RosterEntry) => !h.name?.trim() || nameSimilarity(h.name, r.name) >= 0.6;
  if (digits.length >= 4) {
    const byEmis = roster.find((r) => r.emis && r.emis.replace(/\D/g, '') === digits);
    if (byEmis) return byEmis;
  }
  if (digits && digits.length <= 3) {
    const byRoll = roster.find((r) => r.rollNo === Number(digits));
    if (byRoll) return nameOk(byRoll) ? byRoll : null; // the number and the name point at different students
  }
  if (h.rollGuess !== undefined) {
    const guess = roster.find((r) => r.rollNo === h.rollGuess);
    if (guess && nameOk(guess)) return guess;
  }
  if (h.name?.trim()) {
    const scored = roster.map((r) => ({ r, s: nameSimilarity(h.name!, r.name) })).sort((a, b) => b.s - a.s);
    // A clear best match only: two students with near-identical names go to the teacher.
    if (scored[0] && scored[0].s >= 0.8 && (!scored[1] || scored[0].s - scored[1].s >= 0.1)) return scored[0].r;
  }
  return null;
}

export interface SplitGroup {
  /** 1-based page numbers in the PDF. */
  pages: number[];
  student: RosterEntry | null;
  /** What was written on the first page, for the teacher when no student matched. */
  name?: string;
  regNo?: string;
  /** Why the group was not matched to a student. */
  problem?: string;
}

/**
 * Cut the PDF into scripts at each first page and match each to the roster. Consecutive groups that
 * match the same student are joined (students often write their name on every page). A student who
 * matches two separate groups keeps the first; the later one goes to the teacher.
 */
export function splitScripts(headers: PageHeader[], roster: RosterEntry[]): SplitGroup[] {
  const sorted = [...headers].sort((a, b) => a.page - b.page);
  const groups: SplitGroup[] = [];
  for (const h of sorted) {
    const last = groups.at(-1);
    if (!h.first && last) { last.pages.push(h.page); continue; }
    const student = h.first ? matchStudent(h, roster) : null;
    if (last && student && last.student?.id === student.id) { last.pages.push(h.page); continue; }
    groups.push({ pages: [h.page], student, name: h.name?.trim() || undefined, regNo: h.regNo?.trim() || undefined,
      problem: !h.first ? 'These pages come before the first named page.' : student ? undefined : (h.name || h.regNo) ? 'No student in this class matches the name or number written.' : 'No name or register number could be read on this page.' });
  }
  const seen = new Set<string>();
  for (const g of groups) {
    if (!g.student) continue;
    if (seen.has(g.student.id)) { g.problem = `${g.student.name} already has pages earlier in the PDF.`; g.student = null; continue; }
    seen.add(g.student.id);
  }
  return groups;
}

/** Offline splitter: reads the printed text on PDF pages (typed cover sheets, generated PDFs). */
export function headerFromText(page: number, text: string): PageHeader {
  const t = text.replace(/\s+/g, ' ');
  const name = /\bname\s*[:\-]\s*([A-Za-z\u0B80-\u0BFF .]+?)(?=\s+(?:reg|register|roll|class|std|section|emis|subject|date|exam)\b|$)/i.exec(t)?.[1]?.trim();
  const regNo = /\b(?:reg(?:ister)?\.?\s*(?:no|number)?|roll\s*(?:no|number)?|emis(?:\s*no)?)\.?\s*[:\-]?\s*([A-Za-z]*\d[\w-]*)/i.exec(t)?.[1]?.trim();
  return { page, first: !!(name || regNo), name: name || undefined, regNo: regNo || undefined };
}

export const textSplitter: ScriptSplitter = {
  name: 'text',
  async detect(pages) {
    return pages.map((p, i) => headerFromText(i + 1, p.text ?? ''));
  },
};
