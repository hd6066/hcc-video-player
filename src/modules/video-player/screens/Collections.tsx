import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, FolderPlus, Folders, ListMusic, Pencil, Play, Plus, Shuffle, Trash2, X, Search, Share2 } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen, Sheet } from '../ui/ui';
import { openMedia } from '../ui/MediaViews';
import { MoreButton, openItemMenu } from '../ui/ItemMenu';
import { canShare, requestShare } from '../lib/share';
import { nav, useBackGuard, useRoute } from '../lib/router';
import { toast } from '../lib/toast';
import { fmtSize, fmtTime } from '../lib/util';
import type { ImageItem, MediaItem } from '../types';
import { usePositions } from '../ui/MediaViews';
import { duplicateKeys } from '../lib/selection';

const DAY = 86_400_000;
/** Smart collections: lists that fill themselves from the library; nothing is stored. */
export const SMART: { id: string; label: string; hint: string; test: (m: MediaItem, ctx: { fresh: boolean; dup: Set<string> }) => boolean }[] = [
  { id: 'new', label: 'Added this week', hint: 'Files added in the last 7 days', test: (m) => Date.now() - m.addedAt < 7 * DAY },
  { id: 'unwatched', label: 'Not watched yet', hint: 'Never started', test: (m, c) => c.fresh },
  { id: 'long', label: 'Long (over 1 hour)', hint: 'Lectures and movies', test: (m) => m.kind === 'video' && m.duration > 3600 },
  { id: 'short', label: 'Short (under 5 min)', hint: 'Clips', test: (m) => m.kind === 'video' && m.duration > 0 && m.duration < 300 },
  { id: 'hd', label: 'Full HD and above', hint: '1080p, 4K', test: (m) => m.kind === 'video' && Math.min(m.width, m.height) >= 1000 },
  { id: 'big', label: 'Big files (over 1 GB)', hint: 'Free space candidates', test: (m) => m.size > 1e9 },
  { id: 'dups', label: 'Duplicate copies', hint: 'Same file more than once', test: (m, c) => c.dup.has(m.key) },
  { id: 'fav', label: 'Favorites', hint: 'Hearted files', test: (m) => m.favorite === 1 },
];

export function SmartList({ id }: { id: string }) {
  const def = SMART.find((x) => x.id === id);
  const media = useLiveQuery(() => db.media.where('private').equals(0).toArray(), [], [] as MediaItem[]);
  const pos = usePositions();
  const items = useMemo(() => {
    const dup = new Set(duplicateKeys(media));
    return media.filter((m) => def?.test(m, { fresh: !pos.get(m.key) || (!pos.get(m.key)!.completed && pos.get(m.key)!.position <= 5), dup }));
  }, [media, pos, def]);
  if (!def) return <Screen title="Smart collection"><Empty text="Not found." /></Screen>;
  const keys = items.map((m) => m.key);
  return (
    <Screen title={def.label}>
      <p className="mb-2 text-xs text-muted">{items.length} files · {fmtTime(items.reduce((t, m) => t + (m.duration || 0), 0))} · {fmtSize(items.reduce((t, m) => t + (m.size || 0), 0))} · fills itself automatically</p>
      {items.length > 0 && <div className="mb-3 grid grid-cols-2 gap-2">
        <button className="btn btn-primary" onClick={() => openMedia(items[0], keys)}><Play size={16} />Play all</button>
        <button className="btn btn-ghost" onClick={() => { const r = [...items].sort(() => Math.random() - 0.5); openMedia(r[0], r.map((m) => m.key)); }}><Shuffle size={16} />Shuffle</button>
        <button className="btn btn-ghost col-span-2" onClick={async () => { const n = `${def.label} ${new Date().toLocaleDateString()}`; await db.playlists.add({ name: n, keys, createdAt: Date.now() }); toast(`Saved as playlist "${n}"`); }}><ListMusic size={16} />Save as playlist</button></div>}
      {items.length === 0 ? <Empty text="Nothing matches right now." /> : <div className="flex flex-col gap-2">{items.slice(0, 300).map((m) => (
        <div key={m.key} className="flex items-center rounded-2xl bg-surface"><button onClick={() => openMedia(m, keys)} className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl bg-surface p-3 text-left text-sm"><span className="min-w-0 flex-1 truncate">{m.name}</span><span className="text-xs text-muted">{m.duration ? fmtTime(m.duration) : fmtSize(m.size)}</span></button>
          <MoreButton name={m.name} size={16} className="mr-1 shrink-0 p-2 text-muted" onClick={() => openItemMenu({ kind: m.kind === 'audio' ? 'Audio' : 'Video', name: m.name, sub: `${fmtSize(m.size)} · ${m.folder || 'No folder'}`, media: [m.key], open: { label: 'Play', run: () => void openMedia(m, keys) } })} /></div>))}</div>}
    </Screen>
  );
}

export function Collections() {
  const cols = useLiveQuery(() => db.collections.toArray(), [], []);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <Screen title="Collections" actions={<button aria-label="New collection" className="rounded-full bg-primary p-2" onClick={() => setOpen(true)}><Plus size={18} /></button>}>
      <div className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-muted">Smart (automatic)</div>
      <div className="mb-4 grid grid-cols-2 gap-2">{SMART.map((x) => <button key={x.id} onClick={() => nav(`/collections?smart=${x.id}`)} className="rounded-2xl bg-surface p-3 text-left"><div className="text-sm font-medium">{x.label}</div><div className="text-[11px] text-muted">{x.hint}</div></button>)}</div>
      <div className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-muted">My collections</div>
      {cols.length === 0 ? <Empty icon={<Folders size={44} />} text="No collections yet. A collection is your own folder that can hold videos and playlists. Create one here, or select files in the library and tap the folder-plus button." /> : (
        <div className="flex flex-col gap-2">{cols.map((c) => (
          <button key={c.id} onClick={() => nav(`/collections?id=${c.id}`)} className="flex items-center gap-3 rounded-2xl bg-surface p-3 text-left">
            <div className="rounded-xl bg-primary/20 p-2.5 text-secondary"><Folders size={22} /></div>
            <div className="flex-1"><div className="text-sm font-medium">{c.name}</div><div className="text-xs text-muted">{c.keys.length} files · {c.playlistIds.length} playlists</div></div></button>))}</div>)}
      <Sheet open={open} onClose={() => setOpen(false)} title="New collection">
        <input className="input mb-3" autoFocus placeholder="Collection name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary w-full" onClick={async () => { const n = name.trim(); if (!n) return; const id = await db.collections.add({ name: n, keys: [], playlistIds: [], createdAt: Date.now() }); setName(''); setOpen(false); nav(`/collections?id=${id}`); }}>Create</button>
      </Sheet>
    </Screen>
  );
}

export function CollectionDetail({ id }: { id: number }) {
  const col = useLiveQuery(() => db.collections.get(id), [id]);
  const media = useLiveQuery(() => db.media.where('private').equals(0).toArray(), [], [] as MediaItem[]);
  const lists = useLiveQuery(() => db.playlists.toArray(), [], []);
  const imgs = useLiveQuery(async () => (await db.images.toArray()).filter((i) => !i.vault), [], [] as ImageItem[]);
  const byKey = useMemo(() => new Map(media.map((m) => [m.key, m])), [media]);
  const [adding, setAdding] = useState<null | 'files' | 'lists'>(null);
  const [find, setFind] = useState('');
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [ren, setRen] = useState(false);
  const [nm, setNm] = useState('');
  useBackGuard(!!adding, () => setAdding(null));
  if (!col) return <Screen title="Collection"><Empty text="Collection not found." /></Screen>;
  const files = col.keys.map((k) => byKey.get(k)).filter(Boolean) as MediaItem[];
  const photos = col.keys.map((k) => imgs.find((x) => x.key === k)).filter(Boolean) as ImageItem[];
  const pls = col.playlistIds.map((p) => lists.find((l) => l.id === p)).filter(Boolean) as typeof lists;
  const plKeys = pls.flatMap((p) => p.keys);
  const allKeys = [...new Set([...files.map((m) => m.key), ...plKeys])].filter((k) => byKey.has(k));
  const dur = allKeys.reduce((t, k) => t + (byKey.get(k)?.duration || 0), 0), size = allKeys.reduce((t, k) => t + (byKey.get(k)?.size || 0), 0);
  const play = (shuffle: boolean) => { const q = shuffle ? [...allKeys].sort(() => Math.random() - 0.5) : allKeys; const m = byKey.get(q[0]); if (m) void openMedia(m, q); };
  const confirmAdd = async () => {
    if (adding === 'files') await db.collections.update(id, { keys: [...new Set([...col.keys, ...pick])] });
    else await db.collections.update(id, { playlistIds: [...new Set([...col.playlistIds, ...[...pick].map(Number)])] });
    toast(`${pick.size} added`); setAdding(null);
  };
  const cand = adding === 'files'
    ? media.filter((m) => !col.keys.includes(m.key) && m.name.toLowerCase().includes(find.toLowerCase())).slice(0, 150).map((m) => ({ id: m.key, label: m.name, sub: m.duration ? fmtTime(m.duration) : '' }))
    : lists.filter((l) => !col.playlistIds.includes(l.id!) && l.name.toLowerCase().includes(find.toLowerCase())).map((l) => ({ id: String(l.id), label: l.name, sub: `${l.keys.length} items` }));
  return (
    <Screen title={col.name} actions={<div className="flex gap-2">
      <button aria-label="Rename" className="rounded-full bg-surface p-2" onClick={() => { setNm(col.name); setRen(true); }}><Pencil size={18} /></button>
      <button aria-label="Delete collection" className="rounded-full bg-surface p-2" onClick={async () => { if (confirm('Delete this collection? Videos and playlists inside are not deleted.')) { await db.collections.delete(id); history.back(); } }}><Trash2 size={18} className="text-red-400" /></button></div>}>
      <p className="mb-2 text-xs text-muted">{files.length} files · {photos.length} photos · {pls.length} playlists · {fmtTime(dur)} · {fmtSize(size)}</p>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <button className="btn btn-primary" disabled={!allKeys.length} onClick={() => play(false)}><Play size={16} />Play all</button>
        <button className="btn btn-ghost" disabled={!allKeys.length} onClick={() => play(true)}><Shuffle size={16} />Shuffle</button>
        <button className="btn btn-ghost" onClick={() => { setPick(new Set()); setFind(''); setAdding('files'); }}><FolderPlus size={16} />Add videos</button>
        <button className="btn btn-ghost" onClick={() => { setPick(new Set()); setFind(''); setAdding('lists'); }}><ListMusic size={16} />Add playlists</button>
        {canShare() && col.keys.length > 0 && <button className="btn btn-ghost col-span-2" onClick={() => void requestShare(col.keys)}><Share2 size={16} />Share files and photos ({col.keys.length})</button>}
      </div>
      {pls.length > 0 && <><div className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-muted">Playlists</div>
        <div className="mb-3 flex flex-col gap-2">{pls.map((p) => (
          <div key={p.id} className="flex items-center gap-3 rounded-2xl bg-surface p-3 text-sm">
            <ListMusic size={18} className="text-secondary" /><button className="min-w-0 flex-1 truncate text-left" onClick={() => nav(`/playlist/${p.id}`)}>{p.name}<span className="ml-2 text-xs text-muted">{p.keys.length}</span></button>
            <button aria-label="Remove playlist from collection" onClick={() => db.collections.update(id, { playlistIds: col.playlistIds.filter((x) => x !== p.id) })}><X size={16} className="text-muted" /></button></div>))}</div></>}
      {photos.length > 0 && <><div className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-muted">Photos</div>
        <div className="mb-3 grid grid-cols-4 gap-1.5">{photos.map((p) => (
          <div key={p.key} className="relative aspect-square overflow-hidden rounded-xl bg-surface2">
            <button aria-label={`Open ${p.name}`} className="h-full w-full" onClick={() => nav(`/images?q=${encodeURIComponent(p.name)}`)}><img src={p.thumb} alt={p.name} loading="lazy" className="h-full w-full object-cover" /></button>
            <button aria-label="Remove photo from collection" className="absolute right-1 top-1 rounded-full bg-black/60 p-1" onClick={() => db.collections.update(id, { keys: col.keys.filter((k) => k !== p.key) })}><X size={12} /></button>
            <MoreButton name={p.name} size={13} className="absolute bottom-1 right-1 rounded-full bg-black/60 p-1" onClick={() => openItemMenu({ kind: 'Photo', name: p.name, sub: `${fmtSize(p.size)} · ${p.folder}`, images: [p.key] })} /></div>))}</div></>}
      {files.length > 0 && <><div className="mb-1 px-1 text-xs font-semibold uppercase tracking-wide text-muted">Files</div>
        <div className="flex flex-col gap-2">{files.map((m) => (
          <div key={m.key} className="flex items-center gap-2 rounded-2xl bg-surface p-3 text-sm">
            <button className="min-w-0 flex-1 truncate text-left" onClick={() => openMedia(m, files.map((f) => f.key))}>{m.name}</button>
            <span className="text-xs text-muted">{m.duration ? fmtTime(m.duration) : ''}</span>
            <button aria-label="Remove from collection" onClick={() => db.collections.update(id, { keys: col.keys.filter((k) => k !== m.key) })}><X size={16} className="text-muted" /></button>
            <MoreButton name={m.name} size={16} className="shrink-0 text-muted" onClick={() => openItemMenu({ kind: m.kind === 'audio' ? 'Audio' : 'Video', name: m.name, sub: `${fmtSize(m.size)} · ${m.folder || 'No folder'}`, media: [m.key], open: { label: 'Play', run: () => void openMedia(m, files.map((f) => f.key)) } })} /></div>))}</div></>}
      {files.length === 0 && photos.length === 0 && pls.length === 0 && <Empty icon={<Folders size={44} />} text="Empty collection. Add videos or playlists with the buttons above." />}
      <Sheet open={adding !== null} onClose={() => setAdding(null)} title={adding === 'files' ? 'Add videos' : 'Add playlists'} tall>
        {adding === 'files' && <div className="relative mb-3"><Search size={16} className="absolute left-3 top-3 text-muted" /><input className="input pl-9" placeholder="Search library…" value={find} onChange={(e) => setFind(e.target.value)} /></div>}
        <div className="mb-3 flex flex-col gap-1.5">
          {cand.map((c) => (
            <button key={c.id} onClick={() => setPick((s0) => { const n = new Set(s0); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm ${pick.has(c.id) ? 'bg-primary/30' : 'bg-surface2'}`}>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/30">{pick.has(c.id) && <Check size={14} />}</span>
              <span className="min-w-0 flex-1 truncate">{c.label}</span><span className="text-xs text-muted">{c.sub}</span></button>))}
          {cand.length === 0 && <p className="text-sm text-muted">{adding === 'lists' ? 'No more playlists to add. Create playlists in the Playlists tab.' : 'Nothing found.'}</p>}
        </div>
        <button className="btn btn-primary w-full" disabled={pick.size === 0} onClick={confirmAdd}>Add {pick.size || ''} selected</button>
      </Sheet>
      <Sheet open={ren} onClose={() => setRen(false)} title="Rename collection">
        <input className="input mb-3" value={nm} onChange={(e) => setNm(e.target.value)} />
        <button className="btn btn-primary w-full" onClick={async () => { if (nm.trim()) await db.collections.update(id, { name: nm.trim() }); setRen(false); }}>Save</button>
      </Sheet>
    </Screen>
  );
}

export function CollectionsRoute() {
  const r = useRoute();
  const smart = r.query.get('smart');
  if (smart) return <SmartList id={smart} />;
  const id = Number(r.query.get('id'));
  return id ? <CollectionDetail id={id} /> : <Collections />;
}
