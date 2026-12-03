import { useEffect, useState } from 'react';
import { Icon, Loading, Modal, PageHead, Seg, relTime, useAction, useApp, useConfirm, useLoad } from '../ui';
import type { Result } from '../api';

type BookRow = Result<'listBooks'>[number];
type ReadBook = (book: BookRow, mode: 'open' | 'save') => Promise<void>;

const mb = (bytes = 0) => (bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);

/** PDFs already downloaded in this visit, so opening a book a second time is instant. */
const opened = new Map<string, string>();

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
    r.onerror = () => reject(new Error('Could not read this file. Try choosing it again.'));
    r.readAsDataURL(file);
  });
}

function saveBlob(url: string, name: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Downloads a book PDF part by part, then opens it in a new tab (or saves it to the device). */
function useReader(): { read: ReadBook; progress: { id: string; done: number; of: number } | null } {
  const { api, toast } = useApp();
  const [progress, setProgress] = useState<{ id: string; done: number; of: number } | null>(null);
  const read: ReadBook = async (book, mode) => {
    if (book.kind === 'link') { window.open(book.url, '_blank', 'noopener'); return; }
    const name = book.fileName || `${book.title}.pdf`;
    // Open the tab now, while the tap still counts, so the browser does not block it as a pop-up.
    const tab = mode === 'open' ? window.open('', '_blank') : null;
    if (tab) { try { tab.document.title = book.title; tab.document.body.textContent = `Opening ${book.title}…`; } catch { /* the tab is still usable */ } }
    try {
      let url = opened.get(book.id);
      if (!url) {
        setProgress({ id: book.id, done: 0, of: book.parts || 1 });
        const first = await api.readBookPart(book.id, 0);
        const chunks: BlobPart[] = [Uint8Array.from(atob(first.data), (c) => c.charCodeAt(0))];
        for (let i = 1; i < first.parts; i++) {
          setProgress({ id: book.id, done: i, of: first.parts });
          const p = await api.readBookPart(book.id, i);
          chunks.push(Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0)));
        }
        url = URL.createObjectURL(new Blob(chunks, { type: first.type }));
        opened.set(book.id, url);
      }
      if (tab) tab.location.href = url;
      else saveBlob(url, name);
    } catch (e) {
      tab?.close();
      toast((e as Error).message, 'err');
    } finally { setProgress(null); }
  };
  return { read, progress };
}

function BookActions({ book, read, progress }: { book: BookRow; read: ReadBook; progress: { id: string; done: number; of: number } | null }) {
  const loading = progress?.id === book.id;
  if (book.kind === 'link') return <a className="btn sm" style={{ textDecoration: 'none' }} href={book.url} target="_blank" rel="noopener noreferrer"><Icon name="book" size={16} />Open</a>;
  return (
    <span className="row" style={{ flexWrap: 'nowrap', gap: 6 }}>
      <button className="btn sm" disabled={!!progress} onClick={() => void read(book, 'open')}><Icon name="book" size={16} />{loading ? `Loading ${Math.round((progress.done / progress.of) * 100)}%` : 'Read'}</button>
      <button className="btn sm ghost" disabled={!!progress} aria-label={`Save ${book.title} to this device`} title="Save to this device" onClick={() => void read(book, 'save')}><Icon name="download" size={16} /></button>
    </span>
  );
}

function BookMeta({ book }: { book: BookRow }) {
  return <span className="dim small">{[book.note, book.kind === 'file' ? `PDF, ${mb(book.size)}` : 'Web link', book.addedByName].filter(Boolean).join(' · ')}</span>;
}

// ---------------------------------------------------------------- student: my books

/** Students read their class's books on any phone, so they need not carry them. */
export function StudentBooks() {
  const { api } = useApp();
  const list = useLoad(() => api.listBooks(), []);
  const { read, progress } = useReader();
  if (!list.data) return <Loading />;
  const subjects = [...new Set(list.data.map((b) => b.subject))];
  return (
    <>
      <PageHead eyebrow="My books" title="Class books" lede="Your textbooks and notes from your teachers. Read them here instead of carrying the books, or save one to your phone to read without internet." />
      {subjects.length === 0 ? <div className="card"><div className="empty">No books for your class yet. When a teacher adds one, it appears here.</div></div> : (
        <div className="grid cols-2" style={{ alignItems: 'start' }}>
          {subjects.map((s) => (
            <div key={s} className="card">
              <div className="card-head"><h2>{s}</h2><span className="dim small">{list.data!.filter((b) => b.subject === s).length} book{list.data!.filter((b) => b.subject === s).length === 1 ? '' : 's'}</span></div>
              <div className="list">
                {list.data!.filter((b) => b.subject === s).map((b) => (
                  <div key={b.id} className="row between" style={{ flexWrap: 'nowrap', gap: 12 }}>
                    <div style={{ minWidth: 0 }}><b>{b.title}</b><br /><BookMeta book={b} /></div>
                    <BookActions book={b} read={read} progress={progress} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- teachers and principal: class books

interface Form { id?: string; classIds: string[]; subject: string; title: string; note: string; source: 'file' | 'link'; url: string; file: File | null }

export function ClassBooks() {
  const { api, session } = useApp();
  const me = session.user;
  const classes = useLoad(() => api.listClasses(), []);
  const [classId, setClassId] = useState('all');
  const list = useLoad(() => api.listBooks(), []);
  const { read, progress } = useReader();
  const { run, busy } = useAction();
  const [ask, confirmEl] = useConfirm();
  const [form, setForm] = useState<Form | null>(null);
  const [sending, setSending] = useState<{ done: number; of: number } | null>(null);

  // A teacher may add books for subjects they teach, or for any subject of the class they advise.
  const allowed = (c: NonNullable<typeof classes.data>[number], subject: string) => me.role === 'principal' || (me.subjects ?? []).includes(subject) || c.classTeacherId === me.id;
  const chosen = (f: Form) => (classes.data ?? []).filter((c) => f.classIds.includes(c.id));
  const subjectsFor = (f: Form) => {
    const cs = chosen(f);
    if (!cs.length) return [];
    return cs[0].subjects.filter((s) => cs.every((c) => c.subjects.includes(s) && allowed(c, s)));
  };
  useEffect(() => {
    if (!form) return;
    const subs = subjectsFor(form);
    if (subs.length && !subs.includes(form.subject)) setForm({ ...form, subject: subs[0] });
  }, [form?.classIds.join()]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!classes.data || !list.data) return <Loading />;
  const rows = list.data.filter((b) => classId === 'all' || b.classIds.includes(classId));
  const start = () => {
    const first = classId !== 'all' ? classId : classes.data![0]?.id;
    const f: Form = { classIds: first ? [first] : [], subject: '', title: '', note: '', source: 'file', url: '', file: null };
    setForm({ ...f, subject: subjectsFor(f)[0] ?? '' });
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const meta = { classIds: form.classIds, subject: form.subject, title: form.title, note: form.note };
    if (form.id) { if (await run(() => api.updateBook(form.id!, meta), 'Book updated.')) setForm(null); return; }
    if (form.source === 'link') { if (await run(() => api.addBookLink({ ...meta, url: form.url }), (r) => `Added for ${r.classLabel}. Students can open it now.`)) setForm(null); return; }
    const file = form.file!;
    const r = await run(async () => {
      const s = await api.startBookUpload({ ...meta, fileName: file.name, size: file.size, type: file.type });
      const base64 = await readAsBase64(file);
      for (let i = 0; i < s.parts; i++) {
        setSending({ done: i, of: s.parts });
        await api.sendBookPart(s.uploadId, i, base64.slice(i * s.partSize, (i + 1) * s.partSize));
      }
      setSending({ done: s.parts, of: s.parts });
      return api.finishBookUpload(s.uploadId);
    }, (b) => `Uploaded for ${b.classLabel}. Students can read it now.`);
    setSending(null);
    if (r) setForm(null);
  };

  const remove = async (b: BookRow) => {
    if (!(await ask({ title: `Remove “${b.title}”?`, body: <>Students of {b.classLabel} will no longer see it.{b.kind === 'file' && ' The uploaded PDF is deleted.'}</>, confirm: 'Remove book', danger: true }))) return;
    await run(() => api.removeBook(b.id), (x) => `“${x.removed}” removed.`);
  };

  const subs = form ? subjectsFor(form) : [];
  const ready = !!form && form.title.trim() && form.classIds.length && form.subject && (form.id || (form.source === 'file' ? !!form.file : /^https:\/\/\S+$/.test(form.url.trim())));
  return (
    <>
      {confirmEl}
      <Modal open={!!form} onClose={() => !sending && setForm(null)} title={form?.id ? 'Edit book' : 'Add a book'}>
        {form && (
          <form className="stack" style={{ gap: 14 }} onSubmit={save}>
            <div className="field">
              <span className="label">For classes</span>
              <div className="chip-list">
                {classes.data.map((c) => {
                  const on = form.classIds.includes(c.id);
                  return <button key={c.id} type="button" className={`pill ${on ? 'accent' : ''}`} style={{ cursor: 'pointer', border: 0, padding: '6px 14px' }} aria-pressed={on} onClick={() => setForm({ ...form, classIds: on ? form.classIds.filter((x) => x !== c.id) : [...form.classIds, c.id] })}>{on ? '✓ ' : ''}{c.label}</button>;
                })}
              </div>
            </div>
            <div className="field"><label htmlFor="bk-subject">Subject</label>
              <select id="bk-subject" className="input" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} disabled={!subs.length}>
                {subs.length ? subs.map((s) => <option key={s}>{s}</option>) : <option value="">No subject you can add for these classes</option>}
              </select></div>
            <div className="field"><label htmlFor="bk-title">Book name</label><input id="bk-title" className="input" maxLength={120} placeholder="Mathematics Volume 1" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
            <div className="field"><label htmlFor="bk-note">Chapter or term (optional)</label><input id="bk-note" className="input" maxLength={120} placeholder="Term 1, chapters 1 to 4" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
            {!form.id && (
              <>
                <Seg label="Add the book as" value={form.source} onChange={(v) => setForm({ ...form, source: v })} options={[{ value: 'file', label: 'Upload a PDF' }, { value: 'link', label: 'Link to a PDF online' }]} />
                {form.source === 'file' ? (
                  <label className="drop" style={{ cursor: 'pointer' }}>
                    <input type="file" accept="application/pdf,.pdf" className="sr" onChange={(e) => setForm({ ...form, file: e.target.files?.[0] ?? null })} />
                    {form.file ? <span><b>{form.file.name}</b> · {mb(form.file.size)}</span> : <span className="row" style={{ justifyContent: 'center' }}><Icon name="upload" />Choose the book PDF (up to 40 MB)</span>}
                  </label>
                ) : (
                  <div className="field"><label htmlFor="bk-url">Web address of the PDF</label><input id="bk-url" className="input" inputMode="url" placeholder="https://" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} />
                    <span className="dim small">Use this for free textbooks already online, such as the state or NCERT textbook PDFs. It uses none of your school’s space.</span></div>
                )}
              </>
            )}
            {sending && <div className="stack" style={{ gap: 6 }}><span className="small">Uploading… {Math.round((sending.done / sending.of) * 100)}%</span><progress max={sending.of} value={sending.done} style={{ width: '100%' }} /></div>}
            <div className="row"><button className="btn" disabled={busy || !ready}>{form.id ? 'Save changes' : form.source === 'file' ? 'Upload book' : 'Add book'}</button><button type="button" className="btn ghost" disabled={!!sending} onClick={() => setForm(null)}>Cancel</button></div>
          </form>
        )}
      </Modal>
      <PageHead eyebrow="Academics" title="Class books" lede="Upload each class’s textbooks and notes once. Students read them on their phones in the portal, so they need not carry the books everywhere.">
        <button className="btn" onClick={start}><Icon name="plus" size={18} />Add a book</button>
      </PageHead>
      <div className="card">
        <div className="card-head">
          <h2>{rows.length} book{rows.length === 1 ? '' : 's'}</h2>
          <Seg label="Class" value={classId} onChange={setClassId} options={[{ value: 'all', label: 'All classes' }, ...classes.data.map((c) => ({ value: c.id, label: c.label }))]} />
        </div>
        {rows.length === 0 ? <div className="empty">No books yet. Add a textbook PDF, or a link to one, and the class’s students can read it at once.</div> : (
          <div className="list">
            {rows.map((b) => (
              <div key={b.id} className="row between" style={{ gap: 12 }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div className="row" style={{ gap: 8 }}><span className="pill">{b.classLabel}</span><b>{b.subject}: {b.title}</b></div>
                  <BookMeta book={b} /> <span className="dim small">· {relTime(b.addedAt)}</span>
                  {b.canEdit && <> <button className="btn sm quiet" onClick={() => setForm({ id: b.id, classIds: b.classIds, subject: b.subject, title: b.title, note: b.note, source: b.kind, url: b.url ?? '', file: null })}>Edit</button><button className="btn sm quiet" onClick={() => void remove(b)}>Remove</button></>}
                </div>
                <BookActions book={b} read={read} progress={progress} />
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
