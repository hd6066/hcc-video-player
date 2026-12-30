import { useDeferredValue, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bookmark as BookmarkIcon, Folder, Folders, ListMusic, NotebookPen, Search as SearchIcon, Film, Image as ImageIcon } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen } from '../ui/ui';
import { openMedia } from '../ui/MediaViews';
import { MoreButton, openItemMenu } from '../ui/ItemMenu';
import { player } from '../engine/player';
import { nav, q, useKept } from '../lib/router';
import { fmtSize, fmtTime } from '../lib/util';
import type { ImageItem, MediaItem } from '../types';

const has = (s: string | undefined, t: string[]) => { const l = (s ?? '').toLowerCase(); return t.every((w) => l.includes(w)); };

/** One search box for everything: files, folders, playlists, collections, bookmarks/doubts/chapters and notes. */
export function GlobalSearch() {
  const [text, setText] = useKept('gs.q', '');
  const dq = useDeferredValue(text);
  const terms = useMemo(() => dq.toLowerCase().split(/\s+/).filter(Boolean), [dq]);
  const media = useLiveQuery(() => db.media.where('private').equals(0).toArray(), [], [] as MediaItem[]);
  const lists = useLiveQuery(() => db.playlists.toArray(), [], []);
  const cols = useLiveQuery(() => db.collections.toArray(), [], []);
  const marks = useLiveQuery(() => db.bookmarks.toArray(), [], []);
  const imgs = useLiveQuery(async () => (await db.images.toArray()).filter((i) => !i.vault), [], [] as ImageItem[]);
  const notes = useLiveQuery(() => db.notes.toArray(), [], []);
  const byKey = useMemo(() => new Map(media.map((m) => [m.key, m])), [media]);
  const r = useMemo(() => {
    if (!terms.length) return null;
    const files = media.filter((m) => has(m.name, terms) || has(m.folder, terms));
    const folderMap = new Map<string, number>();
    for (const m of media) if (has(m.folder, terms)) folderMap.set(m.folder, (folderMap.get(m.folder) ?? 0) + 1);
    return {
      photos: imgs.filter((i) => has(i.name, terms) || has(i.folder, terms)),
      files, folders: [...folderMap],
      lists: lists.filter((l) => has(l.name, terms)), cols: cols.filter((c) => has(c.name, terms)),
      marks: marks.filter((b) => byKey.has(b.key) && (has(b.label, terms) || has(b.text, terms))),
      notes: notes.filter((n) => byKey.has(n.key) && has(n.text, terms)),
    };
  }, [terms, media, imgs, lists, cols, marks, notes, byKey]);
  const total = r ? r.files.length + r.photos.length + r.folders.length + r.lists.length + r.cols.length + r.marks.length + r.notes.length : 0;
  const jump = (key: string, t: number | null) => { void player.open(key, { queue: [key], startAt: t ?? undefined, mode: 'full' }); nav('/play'); };
  const H = ({ icon, t, n }: { icon: React.ReactNode; t: string; n: number }) => <div className="mb-1.5 mt-4 flex items-center gap-2 px-1 text-xs font-semibold uppercase tracking-wide text-muted">{icon}{t}<span className="ml-auto">{n}</span></div>;
  const Row = ({ children, on, pad }: { children: React.ReactNode; on: () => void; pad?: boolean }) => <button onClick={on} className={`mb-1.5 flex w-full items-center gap-2 rounded-2xl bg-surface p-3 text-left text-sm active:bg-surface2 ${pad ? 'pr-11' : ''}`}>{children}</button>;
  return (
    <Screen title="Search">
      <div className="relative mb-2"><SearchIcon size={16} className="absolute left-3 top-3.5 text-muted" />
        <input autoFocus className="input" style={{ paddingLeft: 38 }} placeholder="Files, folders, playlists, notes, bookmarks…" value={text} onChange={(e) => setText(e.target.value)} /></div>
      {!r ? <Empty icon={<SearchIcon size={44} />} text="Type to search your whole library: file and folder names, playlists, collections, bookmarks, doubts, chapters and notes. Several words must all match." /> : total === 0 ? <Empty text="Nothing found." /> : <>
        <p className="px-1 text-xs text-muted">{total} results</p>
        {r.files.length > 0 && <><H icon={<Film size={13} />} t="Files" n={r.files.length} />
          {r.files.slice(0, 40).map((m) => <div key={m.key} className="relative"><Row pad on={() => openMedia(m, r.files.map((f) => f.key))}><span className="min-w-0 flex-1"><span className="block truncate">{m.name}</span><span className="block truncate text-[11px] text-muted">{m.folder} · {fmtSize(m.size)}</span></span><span className="text-xs text-muted">{m.duration ? fmtTime(m.duration) : ''}</span></Row><MoreButton name={m.name} className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-muted" onClick={() => openItemMenu({ kind: m.kind === 'audio' ? 'Audio' : 'Video', name: m.name, sub: `${fmtSize(m.size)} · ${m.folder || 'No folder'}`, media: [m.key], open: { label: 'Play', run: () => void openMedia(m, r.files.map((f) => f.key)) } })} /></div>)}
          {r.files.length > 40 && <p className="px-1 text-xs text-muted">Showing 40 of {r.files.length}. Add more words to narrow down.</p>}</>}
        {r.photos.length > 0 && <><H icon={<ImageIcon size={13} />} t="Photos" n={r.photos.length} />
          <div className="mb-1.5 grid grid-cols-4 gap-1">{r.photos.slice(0, 8).map((i) => <button key={i.key} aria-label={`Options for ${i.name}`} className="active:scale-95" onClick={() => openItemMenu({ kind: 'Photo', name: i.name, sub: `${fmtSize(i.size)} · ${i.folder}`, images: [i.key], open: { label: 'Open in Photos', run: () => nav(`/images?q=${q(i.name)}`) } })}><img src={i.thumb} alt={i.name} loading="lazy" className="aspect-square w-full rounded-lg object-cover" /></button>)}</div>
          <Row on={() => nav(`/images?q=${q(text)}`)}><span className="flex-1">Open {r.photos.length} matching photos</span></Row></>}
        {r.folders.length > 0 && <><H icon={<Folder size={13} />} t="Folders" n={r.folders.length} />
          {r.folders.slice(0, 20).map(([f, n]) => <Row key={f} on={() => nav(`/videos?f=${q(f)}`)}><span className="min-w-0 flex-1 truncate">{f}</span><span className="text-xs text-muted">{n} files</span></Row>)}</>}
        {r.cols.length > 0 && <><H icon={<Folders size={13} />} t="Collections" n={r.cols.length} />
          {r.cols.map((c) => <Row key={c.id} on={() => nav(`/collections?id=${c.id}`)}><span className="flex-1 truncate">{c.name}</span><span className="text-xs text-muted">{c.keys.length} files</span></Row>)}</>}
        {r.lists.length > 0 && <><H icon={<ListMusic size={13} />} t="Playlists" n={r.lists.length} />
          {r.lists.map((l) => <Row key={l.id} on={() => nav(`/playlist/${l.id}`)}><span className="flex-1 truncate">{l.name}</span><span className="text-xs text-muted">{l.keys.length} items</span></Row>)}</>}
        {r.marks.length > 0 && <><H icon={<BookmarkIcon size={13} />} t="Bookmarks, doubts, chapters" n={r.marks.length} />
          {r.marks.slice(0, 30).map((b) => <Row key={b.id} on={() => jump(b.key, b.t)}><span className="min-w-0 flex-1"><span className="block truncate">{b.label}</span><span className="block truncate text-[11px] text-muted">{byKey.get(b.key)?.name} · {b.kind}</span></span><span className="rounded-full bg-primary/30 px-2 py-0.5 text-xs">{fmtTime(b.t)}</span></Row>)}</>}
        {r.notes.length > 0 && <><H icon={<NotebookPen size={13} />} t="Notes" n={r.notes.length} />
          {r.notes.slice(0, 30).map((n) => <Row key={n.id} on={() => jump(n.key, n.t)}><span className="min-w-0 flex-1"><span className="line-clamp-2">{n.text}</span><span className="block truncate text-[11px] text-muted">{byKey.get(n.key)?.name}</span></span>{n.t != null && <span className="rounded-full bg-primary/30 px-2 py-0.5 text-xs">{fmtTime(n.t)}</span>}</Row>)}</>}
      </>}
    </Screen>
  );
}
