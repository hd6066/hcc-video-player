import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bookmark as BookmarkIcon, FileText, Plus, Trash2 } from 'lucide-react';
import { db } from '../db';
import { player, useClock, usePlayer } from '../engine/player';
import { currentRole, getHccBridge } from '../integration/hccBridge';
import { fmtTime, fmtWatched, download } from '../lib/util';
import { toast } from '../lib/toast';
import { pickFilesInput } from '../lib/files';
import { useSettings } from '../settings';
import { Sheet } from './ui';
import type { Bookmark, Quiz } from '../types';

type Tab = 'notes' | 'marks' | 'chapters' | 'quiz' | 'doubts' | 'formulas' | 'files' | 'teacher';
const TABS: [Tab, string][] = [['notes', 'Notes'], ['marks', 'Bookmarks'], ['chapters', 'Chapters'], ['quiz', 'Quiz'], ['doubts', 'Doubts'], ['formulas', 'Formulas'], ['files', 'PDF/Files'], ['teacher', 'Teacher']];

const TimeBtn = ({ t }: { t: number }) => <button className="shrink-0 rounded bg-primary/30 px-1.5 py-0.5 text-xs tabular-nums text-secondary" onClick={() => player.seek(t)}>{fmtTime(t)}</button>;

export function EduPanel() {
  const st = usePlayer();
  const { time } = useClock();
  const role = currentRole();
  const isTeacher = role !== 'student';
  const [tab, setTab] = useState<Tab>('notes');
  const [txt, setTxt] = useState('');
  const key = st.key!;
  const bms = useLiveQuery(() => db.bookmarks.where('key').equals(key).sortBy('t'), [key], [] as Bookmark[]);
  const notes = useLiveQuery(() => db.notes.where('key').equals(key).sortBy('createdAt'), [key], []);
  const quizzes = useLiveQuery(() => db.quizzes.where('key').equals(key).sortBy('t'), [key], [] as Quiz[]);
  const formulas = useLiveQuery(() => db.formulas.filter((f) => f.key === key || f.key === null).toArray(), [key], []);
  const files = useLiveQuery(() => db.attachments.where('key').equals(key).toArray(), [key], []);
  const learn = useLiveQuery(() => db.learning.get(key), [key]);

  const addMark = async (kind: Bookmark['kind']) => {
    if (!txt.trim() && kind !== 'bookmark') return;
    await db.bookmarks.add({ key, t: time, label: txt.trim() || `Bookmark ${fmtTime(time)}`, kind, author: role, createdAt: Date.now() });
    setTxt('');
  };
  const list = (kind: Bookmark['kind']) => bms.filter((b) => b.kind === kind);
  const exportNotes = () => {
    const rows = notes.map((n) => `<li><b>${n.t != null ? fmtTime(n.t) : ''}</b> ${esc(n.text)}</li>`).join('');
    const marks = bms.map((b) => `<li><b>${fmtTime(b.t)}</b> [${b.kind}] ${esc(b.label)}</li>`).join('');
    const html = `<!doctype html><meta charset=utf-8><title>${esc(st.item?.name ?? 'Notes')}</title><body style="font-family:sans-serif;max-width:720px;margin:2em auto"><h1>${esc(st.item?.name ?? '')}</h1><h2>Notes</h2><ul>${rows}</ul><h2>Bookmarks / chapters / doubts</h2><ul>${marks}</ul><p><small>Open this file and use Print → Save as PDF.</small></p>`;
    download(new Blob([html], { type: 'text/html' }), `notes-${(st.item?.name ?? 'lecture').replace(/\W+/g, '_')}.html`);
  };

  return (
    <div>
      <div className="mb-3 flex items-center gap-2 text-xs text-muted">
        <span>Role: <b className="text-white">{role}</b></span>
        <span>· {learn?.completed ? 'Completed ✓' : `Watched ${fmtWatched(learn?.watched ?? 0)}`}</span>
        <button className="chip ml-auto" onClick={async () => { await db.learning.put({ key, watched: learn?.watched ?? 0, completed: learn?.completed ? 0 : 1, lastAt: Date.now() }); if (!learn?.completed) getHccBridge().onLectureCompleted?.(key); }}>{learn?.completed ? 'Mark incomplete' : 'Mark complete'}</button>
      </div>
      <div className="mb-3 flex gap-2 overflow-x-auto">{TABS.filter(([t]) => t !== 'teacher' || true).map(([t, l]) => <button key={t} className={`chip shrink-0 ${tab === t ? 'chip-on' : ''}`} onClick={() => setTab(t)}>{l}</button>)}</div>

      {tab === 'notes' && <>
        <div className="mb-3 flex gap-2"><input className="input" placeholder={`Note at ${fmtTime(time)}`} value={txt} onChange={(e) => setTxt(e.target.value)} />
          <button className="btn btn-primary" onClick={async () => { if (!txt.trim()) return; await db.notes.add({ key, t: time, text: txt.trim(), createdAt: Date.now() }); setTxt(''); }}><Plus size={16} /></button></div>
        {notes.map((n) => <div key={n.id} className="mb-2 flex items-start gap-2 rounded-xl bg-surface2 p-3 text-sm">{n.t != null && <TimeBtn t={n.t} />}<span className="flex-1 whitespace-pre-wrap">{n.text}</span><button aria-label="Delete note" onClick={() => db.notes.delete(n.id!)}><Trash2 size={14} className="text-muted" /></button></div>)}
        <button className="btn btn-ghost mt-2 w-full" onClick={exportNotes}><FileText size={16} />Export notes (HTML → print to PDF)</button>
      </>}

      {tab === 'marks' && <>
        <button className="btn btn-primary mb-3 w-full" onClick={() => addMark('bookmark')}><BookmarkIcon size={16} />Bookmark {fmtTime(time)}</button>
        <MarkList items={[...list('bookmark'), ...list('revise')]} />
        <button className="btn btn-ghost mt-2 w-full" onClick={() => { void addMark('revise'); toast('Added to revision list'); }}>Mark this moment for revision</button>
      </>}

      {tab === 'chapters' && <>
        {isTeacher ? <div className="mb-3 flex gap-2"><input className="input" placeholder={`Chapter title at ${fmtTime(time)}`} value={txt} onChange={(e) => setTxt(e.target.value)} /><button className="btn btn-primary" onClick={() => addMark('chapter')}><Plus size={16} /></button></div>
          : <p className="mb-3 text-xs text-muted">Only teachers/admins can edit chapters.</p>}
        <MarkList items={list('chapter')} editable={isTeacher} />
      </>}

      {tab === 'doubts' && <>
        <div className="mb-3 flex gap-2"><input className="input" placeholder={`Doubt at ${fmtTime(time)}`} value={txt} onChange={(e) => setTxt(e.target.value)} /><button className="btn btn-primary" onClick={() => addMark('doubt')}><Plus size={16} /></button></div>
        <MarkList items={list('doubt')} editable />
      </>}

      {tab === 'quiz' && <QuizTab quizzes={quizzes} canEdit={isTeacher} time={time} />}

      {tab === 'formulas' && <FormulaTab list={formulas} keyId={key} />}

      {tab === 'files' && <>
        <button className="btn btn-primary mb-3 w-full" onClick={async () => {
          const [f] = await pickFilesInput({ accept: '.pdf,application/pdf', multiple: false }); if (!f) return;
          await db.attachments.add({ key, name: f.name, mime: f.type || 'application/pdf', blob: f });
        }}><Plus size={16} />Attach PDF notes to this lecture</button>
        {files.map((f) => <div key={f.id} className="mb-2 flex items-center gap-2 rounded-xl bg-surface2 p-3 text-sm"><FileText size={16} /><button className="flex-1 truncate text-left" onClick={() => window.open(URL.createObjectURL(f.blob), '_blank')}>{f.name}</button><button onClick={() => db.attachments.delete(f.id!)}><Trash2 size={14} className="text-muted" /></button></div>)}
        {!files.length && <p className="text-xs text-muted">No attachments. PDFs open in a new tab/viewer.</p>}
      </>}

      {tab === 'teacher' && <>
        {isTeacher ? <div className="mb-3 flex gap-2"><input className="input" placeholder={`Comment at ${fmtTime(time)}`} value={txt} onChange={(e) => setTxt(e.target.value)} /><button className="btn btn-primary" onClick={() => addMark('comment')}><Plus size={16} /></button></div>
          : <p className="mb-3 text-xs text-muted">Teacher comments are read-only for students.</p>}
        <MarkList items={list('comment')} editable={isTeacher} />
        <p className="mt-3 text-xs text-muted">Comments are stored on this device. Sharing them with students needs the HCC cloud sync (not part of this build).</p>
      </>}
    </div>
  );
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string));

function MarkList({ items, editable = true }: { items: Bookmark[]; editable?: boolean }) {
  if (!items.length) return <p className="text-xs text-muted">Nothing here yet.</p>;
  return <>{items.map((b) => <div key={b.id} className="mb-2 flex items-center gap-2 rounded-xl bg-surface2 p-3 text-sm"><TimeBtn t={b.t} /><span className="flex-1">{b.label}</span>{editable && <button aria-label="Delete" onClick={() => db.bookmarks.delete(b.id!)}><Trash2 size={14} className="text-muted" /></button>}</div>)}</>;
}

function QuizTab({ quizzes, canEdit, time }: { quizzes: Quiz[]; canEdit: boolean; time: number }) {
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState(['', '', '', '']);
  const [ans, setAns] = useState(0);
  const key = player.getState().key!;
  const add = async () => {
    const o = opts.map((x) => x.trim()).filter(Boolean);
    if (!q.trim() || o.length < 2) return toast('Add a question and at least 2 options');
    await db.quizzes.add({ key, t: time, question: q.trim(), options: o, answer: Math.min(ans, o.length - 1) });
    setQ(''); setOpts(['', '', '', '']); setAns(0);
  };
  return (
    <div>
      {canEdit && (
        <div className="mb-4 rounded-xl bg-surface2 p-3">
          <div className="mb-2 text-xs text-muted">New question at {fmtTime(time)}</div>
          <input className="input mb-2" placeholder="Question" value={q} onChange={(e) => setQ(e.target.value)} />
          {opts.map((o, i) => <div key={i} className="mb-1.5 flex items-center gap-2"><input type="radio" checked={ans === i} onChange={() => setAns(i)} aria-label={`Correct option ${i + 1}`} /><input className="input" placeholder={`Option ${i + 1}`} value={o} onChange={(e) => setOpts(opts.map((x, k) => (k === i ? e.target.value : x)))} /></div>)}
          <button className="btn btn-primary mt-1 w-full" onClick={add}>Add quiz</button>
        </div>)}
      {quizzes.map((z) => <QuizCard key={z.id} z={z} canEdit={canEdit} />)}
      {!quizzes.length && <p className="text-xs text-muted">No quiz questions for this lecture.</p>}
      {canEdit && quizzes.length > 0 && <button className="btn btn-ghost mt-2 w-full" onClick={() => {
        const payload = { format: 'hcc-quiz-v1', lecture: key, questions: quizzes.map(({ t, question, options, answer, explain }) => ({ t, question, options, answer, explain })) };
        if (getHccBridge().exportQuizzes) getHccBridge().exportQuizzes!(payload); else download(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }), 'hcc-quiz-v1.json');
      }}>Export quiz (hcc-quiz-v1 JSON)</button>}
    </div>
  );
}

function QuizCard({ z, canEdit }: { z: Quiz; canEdit: boolean }) {
  const [pick, setPick] = useState<number | null>(null);
  return (
    <div className="mb-3 rounded-xl bg-surface2 p-3">
      <div className="mb-2 flex items-center gap-2 text-sm"><TimeBtn t={z.t} /><span className="flex-1 font-medium">{z.question}</span>{canEdit && <button onClick={() => db.quizzes.delete(z.id!)}><Trash2 size={14} className="text-muted" /></button>}</div>
      {z.options.map((o, i) => (
        <button key={i} disabled={pick != null} onClick={async () => { setPick(i); await db.attempts.add({ quizId: z.id!, key: z.key, choice: i, correct: i === z.answer ? 1 : 0, at: Date.now() }); }}
          className={`mb-1 block w-full rounded-lg px-3 py-2 text-left text-sm ${pick == null ? 'bg-surface' : i === z.answer ? 'bg-green-600/40' : i === pick ? 'bg-red-600/40' : 'bg-surface'}`}>{o}</button>))}
    </div>
  );
}

function FormulaTab({ list, keyId }: { list: { id?: number; title: string; body: string; key: string | null }[]; keyId: string }) {
  const [t, setT] = useState(''); const [b, setB] = useState(''); const [global, setGlobal] = useState(false);
  return (
    <div>
      <input className="input mb-2" placeholder="Title (e.g. Quadratic formula)" value={t} onChange={(e) => setT(e.target.value)} />
      <textarea className="input mb-2 min-h-16" placeholder="Formula / text" value={b} onChange={(e) => setB(e.target.value)} />
      <label className="mb-2 flex items-center gap-2 text-xs text-muted"><input type="checkbox" checked={global} onChange={(e) => setGlobal(e.target.checked)} />Save to library-wide formula list</label>
      <button className="btn btn-primary mb-3 w-full" onClick={async () => { if (!t.trim() || !b.trim()) return; await db.formulas.add({ title: t.trim(), body: b.trim(), key: global ? null : keyId, createdAt: Date.now() }); setT(''); setB(''); }}>Save formula</button>
      {list.map((f) => <div key={f.id} className="mb-2 rounded-xl bg-surface2 p-3 text-sm"><div className="flex"><b className="flex-1">{f.title}</b><span className="mr-2 text-[10px] text-muted">{f.key ? 'this lecture' : 'all'}</span><button onClick={() => db.formulas.delete(f.id!)}><Trash2 size={14} className="text-muted" /></button></div><pre className="mt-1 whitespace-pre-wrap font-mono text-xs">{f.body}</pre></div>)}
    </div>
  );
}

/** Pauses at a quiz timestamp and asks the question (student view). */
export function QuizPopup() {
  const st = usePlayer();
  const { time } = useClock();
  const edu = useSettings().edu;
  const quizzes = useLiveQuery(() => (st.key ? db.quizzes.where('key').equals(st.key).toArray() : []), [st.key], [] as Quiz[]);
  const shown = useRef(new Set<number>());
  const [cur, setCur] = useState<Quiz | null>(null);
  const [pick, setPick] = useState<number | null>(null);
  useEffect(() => { shown.current.clear(); setCur(null); }, [st.key]);
  useEffect(() => {
    if (!edu.enabled || !edu.popQuizzes || cur || !st.playing) return;
    const z = quizzes.find((q) => !shown.current.has(q.id!) && time >= q.t && time < q.t + 1.5);
    if (z) { shown.current.add(z.id!); player.pause(); setPick(null); setCur(z); }
  }, [time, quizzes, edu.enabled, edu.popQuizzes, cur, st.playing]);
  return (
    <Sheet open={!!cur} onClose={() => { setCur(null); player.play(); }} title="Quick quiz">
      {cur && <>
        <p className="mb-3 text-sm font-medium">{cur.question}</p>
        {cur.options.map((o, i) => <button key={i} disabled={pick != null} onClick={async () => { setPick(i); await db.attempts.add({ quizId: cur.id!, key: cur.key, choice: i, correct: i === cur.answer ? 1 : 0, at: Date.now() }); }}
          className={`mb-1.5 block w-full rounded-xl px-3 py-2.5 text-left text-sm ${pick == null ? 'bg-surface2' : i === cur.answer ? 'bg-green-600/40' : i === pick ? 'bg-red-600/40' : 'bg-surface2'}`}>{o}</button>)}
        {pick != null && <button className="btn btn-primary mt-2 w-full" onClick={() => { setCur(null); player.play(); }}>Continue lecture</button>}
      </>}
    </Sheet>
  );
}
