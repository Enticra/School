import { useEffect, useRef, useState } from 'react';
import { PAST_SESSIONS, boardOf, type ImportantQuestion } from '@enticra/core';
import { Icon, Loading, Modal, Seg, readPage, relTime, useAction, useApp, useConfirm, useLoad, type PagePick } from '../ui';
import type { Result } from '../api';
import { Table } from './kit';
import { PART_TYPES } from './Paper';

type Paper = Result<'listPastPapers'>[number];

const yearsBack = (n: number) => { const y = new Date().getFullYear(); return Array.from({ length: n }, (_, i) => y - i); };

/**
 * Previous years' board papers for Class 10 and 12: teachers upload them, the AI lists every
 * question, and questions asked in more than one paper are ranked as important questions.
 */
export function PastPapers({ grade, subject, chapters, viewOnly, important, onChanged, inBank, onAdd }: {
  grade: number; subject: string; chapters: string[]; viewOnly: boolean;
  important: { papers: number; reading: number; questions: ImportantQuestion[] } | null;
  onChanged: () => void;
  inBank: (q: ImportantQuestion) => boolean;
  onAdd: (qs: ImportantQuestion[]) => void;
}) {
  const { api, session, toast } = useApp();
  const board = boardOf(grade);
  const list = useLoad(() => api.listPastPapers({ grade, subject }), [grade, subject]);
  const papers = list.data ?? [];
  const reading = papers.filter((p) => p.status === 'reading').length;
  const { run, busy } = useAction();
  const [confirm, confirmEl] = useConfirm();
  const [year, setYear] = useState(new Date().getFullYear() - 1);
  const [sessionPick, setSession] = useState<string>(PAST_SESSIONS[0]);
  const [files, setFiles] = useState<PagePick[]>([]);
  const [viewing, setViewing] = useState<Paper | null>(null);
  const [min, setMin] = useState<'2' | '3' | '1'>('2');
  const [chapter, setChapter] = useState('All');
  const fileInput = useRef<HTMLInputElement>(null);

  // While a paper is being read, check every few seconds.
  const reload = useRef({ list: list.reload, onChanged });
  reload.current = { list: list.reload, onChanged };
  useEffect(() => {
    if (!reading) return;
    const t = window.setInterval(() => { reload.current.list(); reload.current.onChanged(); }, 4000);
    return () => window.clearInterval(t);
  }, [reading]);

  const pick = async (fl: FileList | null) => {
    if (!fl?.length) return;
    const out: PagePick[] = [];
    for (const f of Array.from(fl)) {
      try { out.push(await readPage(f)); } catch (e) { toast((e as Error).message, 'err'); }
    }
    setFiles((prev) => [...prev, ...out]);
    if (fileInput.current) fileInput.current.value = '';
  };
  const upload = async () => {
    if (!files.length) return toast('Add the question paper as a PDF or photos of its pages.', 'err');
    const r = await run(() => api.uploadPastPaper({ grade, subject, year, session: sessionPick, chapters, pages: files.map((f) => ({ dataUrl: f.dataUrl })) }), (p) => `${p.label} ${subject} uploaded. The AI is reading its questions; this takes a minute or two.`);
    if (r) { setFiles([]); list.reload(); onChanged(); }
  };
  const remove = async (p: Paper) => {
    if (!(await confirm({ title: `Delete ${p.label} ${subject}?`, body: 'Its questions are no longer counted in important questions. Questions you already added to the question bank stay there.', confirm: 'Delete paper', danger: true }))) return;
    if (await run(() => api.deletePastPaper(p.id), `${p.label} deleted.`)) { list.reload(); onChanged(); }
  };

  const qs = (important?.questions ?? []).filter((q) => q.count >= Number(min) && (chapter === 'All' || q.chapter === chapter));
  const recurring = (important?.questions ?? []).filter((q) => q.count >= 2);
  const notInBank = qs.filter((q) => !inBank(q));
  const chapterList = [...new Set([...chapters, ...(important?.questions ?? []).map((q) => q.chapter)])];

  return (
    <div className="stack" style={{ gap: 16 }}>
      {!viewOnly && (
        <div className="card stack" style={{ gap: 12 }}>
          <div className="card-head" style={{ margin: 0 }}><h2>Upload a previous {board} paper · Class {grade} {subject}</h2></div>
          <p className="dim small" style={{ margin: 0 }}>Upload the whole question paper as a PDF, or a clear photo of each page. The AI reads every question, tags its chapter and marks, and drafts a short answer for you to check. Questions that come back year after year rise to the top of Important questions.</p>
          <div className="row" style={{ alignItems: 'end' }}>
            <div className="field" style={{ width: 'auto' }}><label htmlFor="pp-year">Year</label><select id="pp-year" className="input" style={{ width: 'auto' }} value={year} onChange={(e) => setYear(Number(e.target.value))}>{yearsBack(12).map((y) => <option key={y}>{y}</option>)}</select></div>
            <div className="field" style={{ width: 'auto' }}><label htmlFor="pp-sess">Exam</label><select id="pp-sess" className="input" style={{ width: 'auto' }} value={sessionPick} onChange={(e) => setSession(e.target.value)}>{PAST_SESSIONS.map((s) => <option key={s}>{s}</option>)}</select></div>
            <label className="btn ghost" style={{ cursor: 'pointer' }}>
              <Icon name="upload" size={18} />{files.length ? 'Add more pages' : 'Choose PDF or photos'}
              <input ref={fileInput} type="file" accept="application/pdf,image/*,.heic,.heif" multiple className="sr" onChange={(e) => void pick(e.target.files)} />
            </label>
            <button className="btn" disabled={busy || !files.length} onClick={() => void upload()}><Icon name="spark" size={18} />{busy ? 'Uploading…' : 'Upload and read'}</button>
          </div>
          {files.length > 0 && (
            <div className="row" style={{ gap: 8 }}>
              {files.map((f, i) => (
                <span key={i} className="pill">{f.kind === 'pdf' ? 'PDF' : `Page ${i + 1}`}: {f.label}
                  <button className="btn sm quiet" aria-label={`Remove ${f.label}`} style={{ padding: '0 4px', marginLeft: 4 }} onClick={() => setFiles(files.filter((_, j) => j !== i))}>×</button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="card stack" style={{ gap: 12 }}>
        <div className="card-head" style={{ margin: 0 }}><h2>Uploaded papers</h2>{reading > 0 && <span className="pill accent"><span className="dot" />Reading {reading}</span>}</div>
        {list.loading && !list.data ? <Loading /> : (
          <Table head={['Paper', 'Questions', 'Uploaded by', 'Status', '']} empty={viewOnly ? `No ${board} ${subject} papers uploaded yet. Teachers upload them here.` : `No ${board} ${subject} papers yet. Upload the last few years’ papers to find the important questions.`} rows={papers.map((p) => [
            <b key="p">{p.label}</b>,
            <span key="q" className="num">{p.status === 'ready' ? p.questions.length : '–'}</span>,
            <span key="b" className="small">{p.uploadedByName}<span className="dim" style={{ display: 'block' }}>{relTime(p.createdAt)}</span></span>,
            p.status === 'ready' ? <span key="s" className="pill ok">Read{p.reader === 'mock' ? ' (sample questions)' : ''}</span>
              : p.status === 'reading' ? <span key="s" className="pill accent"><span className="dot" />Reading…</span>
                : <span key="s" className="small" style={{ color: 'var(--bad)' }}>Could not read: {p.error}</span>,
            <div key="a" className="row" style={{ flexWrap: 'nowrap' }}>
              {p.status === 'ready' && <button className="btn sm ghost" onClick={() => setViewing(p)}>See questions</button>}
              {(session.user.role === 'principal' || p.uploadedBy === session.user.id) && <button className="btn sm ghost" aria-label={`Delete ${p.label}`} onClick={() => void remove(p)}>Delete</button>}
            </div>,
          ])} />
        )}
        {papers.some((p) => p.reader === 'mock') && <p className="dim small" style={{ margin: 0 }}>“Sample questions” means the AI reader is not set up on this server, so sample questions stand in for the real paper.</p>}
      </div>

      <div className="card stack" style={{ gap: 12 }}>
        <div className="card-head" style={{ margin: 0 }}>
          <h2>Important questions</h2>
          <span className="dim small">{important ? `${recurring.length} asked more than once, from ${important.papers} paper${important.papers === 1 ? '' : 's'}` : ''}</span>
        </div>
        <div className="row between">
          <div className="row">
            <Seg label="Asked at least" value={min} onChange={setMin} options={[{ value: '2', label: 'Asked 2+ times' }, { value: '3', label: '3+ times' }, { value: '1', label: 'Every question' }]} />
            <select aria-label="Chapter" className="input" style={{ width: 'auto', minWidth: 200 }} value={chapter} onChange={(e) => setChapter(e.target.value)}><option>All</option>{chapterList.map((c) => <option key={c}>{c}</option>)}</select>
          </div>
          {!viewOnly && notInBank.length > 0 && <button className="btn sm" onClick={() => { onAdd(notInBank); }}><Icon name="plus" size={16} />Add {notInBank.length} to the question bank</button>}
        </div>
        {!important ? <Loading /> : (
          <Table head={['Question', 'Chapter', 'Marks', 'Asked', '']} empty={important.papers < 2 ? 'Upload at least two papers to see which questions come back.' : 'No questions match.'} rows={qs.map((q) => [
            <span key="t" style={{ display: 'block', minWidth: 240 }}>{q.text}{q.opts && <span className="dim small" style={{ display: 'block' }}>{q.opts.map((o, j) => `(${String.fromCharCode(97 + j)}) ${o}`).join('  ')}</span>}{q.key && <span className="dim small" style={{ display: 'block' }}>Draft answer: {q.key}</span>}</span>,
            q.chapter,
            <span key="m" className="small">{q.marks} · {PART_TYPES[q.type].name}</span>,
            <span key="c"><span className={`pill ${q.count >= 3 ? 'bad' : q.count === 2 ? 'warn' : ''}`}>{q.count} of {important.papers}</span><span className="dim small" style={{ display: 'block' }}>{q.askedIn.map((a) => a.year).join(', ')}</span></span>,
            viewOnly ? <span key="a" /> : inBank(q) ? <span key="a" className="pill ok">In the bank</span> : <button key="a" className="btn sm ghost" onClick={() => onAdd([q])}>Add to bank</button>,
          ])} />
        )}
        <p className="dim small" style={{ margin: 0 }}>The same question asked with different numbers counts as one. Draft answers are written by the AI: check them before you print a key. In the Paper builder, turn on “Put important questions first” to build a paper from these.</p>
      </div>

      <Modal open={!!viewing} onClose={() => setViewing(null)} title={viewing ? `${viewing.label} · Class ${grade} ${subject}` : ''} wide>
        {viewing && (
          <Table head={['Q', 'Question', 'Chapter', 'Marks']} rows={viewing.questions.map((q) => [
            <span key="n" className="num">{q.no}</span>,
            <span key="t">{q.text}{q.opts && <span className="dim small" style={{ display: 'block' }}>{q.opts.map((o, j) => `(${String.fromCharCode(97 + j)}) ${o}`).join('  ')}</span>}</span>,
            q.chapter, <span key="m" className="num">{q.marks}</span>,
          ])} />
        )}
      </Modal>
      {confirmEl}
    </div>
  );
}
