import { describe, expect, it, beforeEach } from 'vitest';
import { Portal, PortalError, createSeed, questionSimilarity, rankImportant, cleanPastQuestions, SAME_QUESTION, type Db, type PaperReader, type PastQuestion, type User } from '../src';

const NOW = new Date(2026, 9, 26, 9, 15);
let db: Db;
const u = (id: string) => db.users.find((x) => x.id === id) as User;
const photo = { dataUrl: 'data:image/jpeg;base64,AAAA' };

function reader(questions: PastQuestion[] | Error): PaperReader & { calls: number } {
  const r = { name: 'claude' as const, calls: 0, async read() { r.calls++; if (questions instanceof Error) throw questions; return questions; } };
  return r;
}
const q = (text: string, marks = 5, extra: Partial<PastQuestion> = {}): PastQuestion => ({ no: '1', text, marks, type: marks === 1 ? 'mcq' : marks === 2 ? 'short' : 'long', chapter: 'Algebra', ...extra });

beforeEach(() => { db = createSeed(NOW); });

describe('matching questions across years', () => {
  it('treats the same question with other numbers as the same', () => {
    expect(questionSimilarity(q('Find the 15th term of the A.P. 7, 11, 15, …'), q('Find the 20th term of the A.P. 3, 8, 13, …'))).toBeGreaterThanOrEqual(SAME_QUESTION);
    expect(questionSimilarity(q('State and prove the Basic Proportionality Theorem.'), q('State and prove Thales theorem (Basic Proportionality Theorem).'))).toBeGreaterThanOrEqual(SAME_QUESTION);
  });
  it('keeps different questions apart', () => {
    expect(questionSimilarity(q('State and prove the Basic Proportionality Theorem.'), q('Find the volume of a frustum with radii 8 cm and 4 cm.'))).toBeLessThan(SAME_QUESTION);
  });
  it('matches by topic when the wording differs', () => {
    expect(questionSimilarity(q('A tower 50 m high… find the distance between the cars.', 5, { topic: 'Heights and distances, angles of depression' }), q('From a lighthouse the angles of depression of two ships are 30° and 45°…', 5, { topic: 'Heights and distances angles of depression' }))).toBeGreaterThanOrEqual(SAME_QUESTION);
  });
});

describe('ranking important questions', () => {
  it('ranks questions asked in more papers first and counts each paper once', () => {
    const paper = (id: string, year: number, qs: PastQuestion[]) => ({ id, schoolId: 's', grade: 10, subject: 'Maths', year, session: 'March', label: `SSLC March ${year}`, files: 1, status: 'ready' as const, questions: qs, uploadedBy: 'x', createdAt: `${year}-04-01` });
    const ranked = rankImportant([
      paper('a', 2023, [q('State and prove the Basic Proportionality Theorem.'), q('Solve x² − 5x + 6 = 0 by completing the square.')]),
      paper('b', 2024, [q('State and prove the Basic Proportionality Theorem.'), q('State and prove basic proportionality theorem')]),
      paper('c', 2025, [q('State and prove the Basic Proportionality Theorem.', 5, { key: 'Statement, figure, proof.' })]),
    ]);
    expect(ranked[0].count).toBe(3);
    expect(ranked[0].askedIn.map((a) => a.year)).toEqual([2025, 2024, 2023]);
    expect(ranked[0].key).toBe('Statement, figure, proof.');
    expect(ranked[1].count).toBe(1);
  });
  it('tidies what the reader returns', () => {
    const out = cleanPastQuestions([{ no: '', text: '  Pick one  ', marks: 1, type: 'mcq', chapter: 'algebra', opts: ['a', '', 'b'] }, { no: '2', text: '', marks: 2, type: 'short', chapter: '' }, { no: '3', text: 'Long one', marks: 99, type: 'weird' as never, chapter: 'Nope' }], ['Algebra']);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ no: '1', text: 'Pick one', chapter: 'Algebra', opts: ['a', 'b'] });
    expect(out[1]).toMatchObject({ marks: 20, type: 'construct', chapter: 'Nope' });
  });
});

describe('uploading past papers', () => {
  it('reads a paper in the background and lists its important questions', async () => {
    const r = reader([q('State and prove the Basic Proportionality Theorem.'), q('Find the 20th term of the A.P. 3, 8, 13, …', 2)]);
    const portal = new Portal(db, { now: () => NOW, paperReader: r });
    const t = u('u_s1_maths');
    const before = portal.importantQuestions(t, 10, 'Maths');
    const p = portal.uploadPastPaper(t, { grade: 10, subject: 'Maths', year: 2026, session: 'March', chapters: ['Geometry'], pages: [photo] });
    expect(p).toMatchObject({ status: 'reading', label: 'SSLC March 2026', uploadedByName: t.name });
    await portal.pastReads.get(p.id);
    const after = portal.listPastPapers(t, { grade: 10, subject: 'Maths' }).find((x) => x.id === p.id)!;
    expect(after.status).toBe('ready');
    expect(after.questions).toHaveLength(2);
    expect(after.reader).toBe('claude');
    const imp = portal.importantQuestions(t, 10, 'Maths');
    expect(imp.papers).toBe(before.papers + 1);
    const bpt = imp.questions.find((x) => /Basic Proportionality/.test(x.text))!;
    expect(bpt.count).toBe(before.questions.find((x) => /Basic Proportionality/.test(x.text))!.count + 1);
    expect(bpt.askedIn[0].label).toBe('SSLC March 2026');
  });

  it('marks the paper failed when the reader fails or finds nothing', async () => {
    const t = u('u_s1_maths');
    const p1 = new Portal(db, { now: () => NOW, paperReader: reader(new Error('The AI could not read this paper.')) });
    const a = p1.uploadPastPaper(t, { grade: 10, subject: 'Maths', year: 2020, session: 'March', pages: [photo] });
    await p1.pastReads.get(a.id);
    expect(db.pastPapers.find((x) => x.id === a.id)).toMatchObject({ status: 'failed', error: 'The AI could not read this paper.' });
    const p2 = new Portal(db, { now: () => NOW, paperReader: reader([]) });
    const b = p2.uploadPastPaper(t, { grade: 10, subject: 'Maths', year: 2019, session: 'March', pages: [photo] });
    await p2.pastReads.get(b.id);
    expect(db.pastPapers.find((x) => x.id === b.id)?.status).toBe('failed');
  });

  it('checks the standard, subject, year, duplicates and who may delete', () => {
    const portal = new Portal(db, { now: () => NOW, paperReader: reader([q('x y z question')]) });
    const t = u('u_s1_maths');
    const status = (fn: () => unknown) => { try { fn(); } catch (e) { expect(e).toBeInstanceOf(PortalError); return (e as PortalError).status; } return 0; };
    expect(status(() => portal.uploadPastPaper(t, { grade: 9, subject: 'Maths', year: 2025, session: 'March', pages: [photo] }))).toBe(400);
    expect(status(() => portal.uploadPastPaper(t, { grade: 10, subject: 'Astrology', year: 2025, session: 'March', pages: [photo] }))).toBe(400);
    expect(status(() => portal.uploadPastPaper(t, { grade: 10, subject: 'Maths', year: 2031, session: 'March', pages: [photo] }))).toBe(400);
    expect(status(() => portal.uploadPastPaper(t, { grade: 10, subject: 'Maths', year: 2025, session: 'March', pages: [] }))).toBe(400);
    // The seed already has SSLC March 2025 Maths.
    expect(status(() => portal.uploadPastPaper(t, { grade: 10, subject: 'Maths', year: 2025, session: 'March', pages: [photo] }))).toBe(409);
    const seeded = db.pastPapers.find((x) => x.year === 2025)!;
    const other = db.users.find((x) => x.schoolId === t.schoolId && x.role === 'teacher' && x.id !== t.id)!;
    expect(status(() => portal.deletePastPaper(other, seeded.id))).toBe(403);
    expect(status(() => portal.listPastPapers(u('u_s1_parent')))).toBe(403);
    const otherSchool = db.users.find((x) => x.schoolId !== t.schoolId && x.role === 'principal')!;
    expect(status(() => portal.deletePastPaper(otherSchool, seeded.id))).toBe(404);
    expect(portal.listPastPapers(otherSchool)).toHaveLength(0);
    portal.deletePastPaper(u('u_s1_principal'), seeded.id);
    expect(db.pastPapers.some((x) => x.id === seeded.id)).toBe(false);
  });

  it('fails papers left reading by a restart', () => {
    db.pastPapers[0].status = 'reading';
    new Portal(db, { now: () => NOW });
    expect(db.pastPapers[0].status).toBe('failed');
  });
});
