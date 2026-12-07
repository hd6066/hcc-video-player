import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pencil, Search } from 'lucide-react';
import { db } from '../db';
import { player, usePlayer } from '../engine/player';
import { aiAsk, aiChapters, aiSummary, aiTranslate, type AskResult } from '../lib/ai';
import { cuesToSrt } from '../lib/subs';
import { fmtTime } from '../lib/util';
import { toast } from '../lib/toast';
import { useSettings } from '../settings';
import { WEB_UNAVAILABLE } from '../lib/caps';

type Tab = 'summary' | 'transcript' | 'ask' | 'chapters' | 'translate';

export function AIPanel() {
  const st = usePlayer();
  const lang = useSettings().ai.lang;
  const [tab, setTab] = useState<Tab>('summary');
  const [busy, setBusy] = useState('');
  const [out, setOut] = useState('');
  const [q, setQ] = useState('');
  const [ask, setAsk] = useState<AskResult | null>(null);
  const [find, setFind] = useState('');
  const [chap, setChap] = useState<{ t: number; title: string }[]>([]);
  const [edit, setEdit] = useState<number | null>(null);
  const cues = st.cues;
  const key = st.key!;
  const noT = !cues.length;
  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try { await fn(); } catch (e) { toast((e as Error).message, 4500); } finally { setBusy(''); }
  };
  const TabBtn = ({ t, l }: { t: Tab; l: string }) => <button className={`chip shrink-0 ${tab === t ? 'chip-on' : ''}`} onClick={() => setTab(t)}>{l}</button>;
  const matches = find ? cues.filter((c) => c.text.toLowerCase().includes(find.toLowerCase())) : cues;
  const saved = useLiveQuery(() => db.bookmarks.where('key').equals(key).and((b) => b.kind === 'chapter').count(), [key], 0);

  return (
    <div>
      <p className="mb-3 rounded-xl bg-surface2 p-3 text-xs text-muted">AI uses only the transcript from the selected subtitle track and is sent to your backend (never directly from the app). Speech-to-text: {WEB_UNAVAILABLE.stt}</p>
      <div className="mb-3 flex gap-2 overflow-x-auto"><TabBtn t="summary" l="Summary" /><TabBtn t="transcript" l="Transcript" /><TabBtn t="ask" l="Ask AI" /><TabBtn t="chapters" l="Chapters" /><TabBtn t="translate" l="Translate subs" /></div>
      {noT && <p className="mb-3 rounded-xl bg-amber-500/10 p-3 text-xs text-amber-300">No transcript available: select a subtitle track (Subtitles menu) first. AI answers and summaries need it, and will not guess.</p>}

      {tab === 'summary' && <>
        <div className="mb-3 flex flex-wrap gap-2">
          {([['short', 'Short summary'], ['detailed', 'Detailed'], ['points', 'Key points']] as const).map(([m, l]) => (
            <button key={m} disabled={noT || !!busy} className="chip" onClick={() => run(l, async () => setOut(await aiSummary(key, cues, m, lang)))}>{l}</button>))}
        </div>
        {busy && <p className="text-sm text-muted">Working: {busy}…</p>}
        <div className="whitespace-pre-wrap rounded-xl bg-surface2 p-3 text-sm">{out || 'Choose a summary type.'}</div>
      </>}

      {tab === 'transcript' && <>
        <div className="relative mb-3"><Search size={14} className="absolute left-3 top-3.5 text-muted" /><input className="input pl-9" placeholder="Search in transcript" value={find} onChange={(e) => setFind(e.target.value)} /></div>
        <div className="flex max-h-[50vh] flex-col gap-1 overflow-y-auto">
          {matches.slice(0, 400).map((c, i) => (
            <div key={i} className="flex items-start gap-2 rounded-lg bg-surface2 p-2 text-sm">
              <button className="shrink-0 rounded bg-primary/30 px-1.5 py-0.5 text-xs text-secondary" onClick={() => player.seek(c.s)}>{fmtTime(c.s)}</button>
              {edit === i ? <input autoFocus className="input" defaultValue={c.text} onBlur={async (e) => {
                const idx = cues.indexOf(c); const next = cues.map((x, k) => (k === idx ? { ...x, text: e.target.value } : x));
                setEdit(null); if (st.subId?.startsWith('db:')) { await db.subs.update(Number(st.subId.slice(3)), { cues: next, origin: 'edit' }); await player.selectSub(st.subId, false); }
                else toast('Embedded tracks cannot be edited');
              }} /> : <span className="flex-1">{c.text}</span>}
              <button aria-label="Edit line" onClick={() => setEdit(i)}><Pencil size={13} className="text-muted" /></button>
            </div>))}
          {!matches.length && <p className="text-xs text-muted">No matches.</p>}
        </div>
      </>}

      {tab === 'ask' && <>
        <div className="mb-3 flex gap-2"><input className="input" placeholder="Ask about this video…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn btn-primary" disabled={noT || !q.trim() || !!busy} onClick={() => run('ask', async () => setAsk(await aiAsk(cues, q.trim(), lang)))}>Ask</button></div>
        {busy && <p className="text-sm text-muted">Thinking…</p>}
        {ask && <div className="rounded-xl bg-surface2 p-3 text-sm"><p className="whitespace-pre-wrap">{ask.answer}</p>
          {ask.refs.map((r, i) => <button key={i} className="mt-2 block w-full rounded-lg bg-surface p-2 text-left text-xs" onClick={() => player.seek(r.t)}><b className="text-secondary">{fmtTime(r.t)}</b> {r.quote}</button>)}</div>}
      </>}

      {tab === 'chapters' && <>
        <button className="btn btn-primary mb-3 w-full" disabled={noT || !!busy} onClick={() => run('chapters', async () => setChap(await aiChapters(key, cues)))}>{busy ? 'Detecting…' : 'Suggest chapters from transcript'}</button>
        {chap.map((c, i) => <div key={i} className="mb-2 flex items-center gap-2 rounded-xl bg-surface2 p-2 text-sm">
          <button className="rounded bg-primary/30 px-1.5 py-0.5 text-xs text-secondary" onClick={() => player.seek(c.t)}>{fmtTime(c.t)}</button>
          <input className="input" value={c.title} onChange={(e) => setChap(chap.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} /></div>)}
        {chap.length > 0 && <button className="btn btn-ghost w-full" onClick={async () => { await db.bookmarks.bulkAdd(chap.map((c) => ({ key, t: c.t, label: c.title, kind: 'chapter' as const, author: 'ai', createdAt: Date.now() }))); toast('Chapters saved (edit in Educational tools → Chapters)'); }}>Save as chapters</button>}
        {saved > 0 && <p className="mt-2 text-xs text-muted">{saved} chapters already saved for this video.</p>}
      </>}

      {tab === 'translate' && <>
        <p className="mb-3 text-xs text-muted">Translate the selected subtitle track to Hindi or English. The result is saved as a new track you can correct line-by-line in the Transcript tab.</p>
        <div className="flex gap-2">{(['hi', 'en'] as const).map((to) => (
          <button key={to} disabled={noT || !!busy} className="btn btn-primary flex-1" onClick={() => run('translate', async () => {
            const t = await aiTranslate(cues, to, (p) => setBusy(`translating ${Math.round(p * 100)}%`));
            await player.addSub(`AI ${to.toUpperCase()} (${t.length} lines)`, t, to, 'ai');
            void cuesToSrt;
          })}>{to === 'hi' ? 'To Hindi' : 'To English'}</button>))}</div>
        {busy && <p className="mt-2 text-sm text-muted">{busy}</p>}
      </>}
    </div>
  );
}
