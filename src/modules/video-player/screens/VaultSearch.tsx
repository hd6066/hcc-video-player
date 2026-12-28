import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bookmark, Music, Search, StickyNote, X } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen } from '../ui/ui';
import { openMedia, Thumb } from '../ui/MediaViews';
import { Viewer } from './Images';
import { player } from '../engine/player';
import { playNative, shouldUseNative } from '../lib/nativePlay';
import { nav, useKept } from '../lib/router';
import { fmtSize, fmtTime } from '../lib/util';
import type { ImageItem, MediaItem } from '../types';

type Kind = 'all' | 'video' | 'audio' | 'photo';
type Sort = 'name' | 'new' | 'size' | 'length';
const LIMIT = 100;
const SORTS: [Sort, string][] = [['name', 'Name'], ['new', 'Newest'], ['size', 'Biggest'], ['length', 'Longest']];

const words = (q: string) => q.toLowerCase().split(/\s+/).filter(Boolean);
const hit = (ws: string[], text: string) => { const t = text.toLowerCase(); return ws.every((w) => t.includes(w)); };

/** One search box for the whole open section of the Vault: file and folder names of videos, audio and photos, plus the text of notes and bookmarks.
 *  It only ever reads the files of the section that is open, and the typed words are not stored anywhere on the phone. */
export function VaultSearch({ section, items, photos }: { section: 1 | 2; items: MediaItem[]; photos: ImageItem[] }) {
  const [query, setQuery] = useKept('vq', '');
  const [kind, setKind] = useKept<Kind>('vk', 'all');
  const [sort, setSort] = useKept<Sort>('vs', 'name');
  const [viewer, setViewer] = useState<number | null>(null);
  const ws = words(query);

  const order = <T extends { name: string; size?: number; addedAt?: number; lastModified?: number; duration?: number }>(l: T[]) => [...l].sort((a, b) =>
    sort === 'size' ? (b.size || 0) - (a.size || 0)
      : sort === 'new' ? (b.addedAt || b.lastModified || 0) - (a.addedAt || a.lastModified || 0)
        : sort === 'length' ? (b.duration || 0) - (a.duration || 0)
          : a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

  const match = (m: { name: string; folder: string }) => !ws.length || hit(ws, `${m.name} ${m.folder}`);
  const vids = kind === 'all' || kind === 'video' ? order(items.filter((m) => m.kind === 'video' && match(m))) : [];
  const auds = kind === 'all' || kind === 'audio' ? order(items.filter((m) => m.kind === 'audio' && match(m))) : [];
  const pics = kind === 'all' || kind === 'photo' ? order(photos.filter(match)) : [];

  // notes and bookmarks are looked through only once something is typed
  const keys = useMemo(() => items.map((m) => m.key), [items]);
  const marks = useLiveQuery(async () => {
    if (!ws.length || !keys.length) return [] as { id: string; key: string; t: number | null; text: string; note: boolean }[];
    const [bms, nts] = await Promise.all([db.bookmarks.where('key').anyOf(keys).toArray(), db.notes.where('key').anyOf(keys).toArray()]);
    return [
      ...bms.filter((b) => hit(ws, `${b.label} ${b.text ?? ''}`)).map((b) => ({ id: `b${b.id}`, key: b.key, t: b.t as number | null, text: b.text ? `${b.label}: ${b.text}` : b.label, note: false })),
      ...nts.filter((n) => hit(ws, n.text)).map((n) => ({ id: `n${n.id}`, key: n.key, t: n.t, text: n.text, note: true })),
    ];
  }, [query, keys], [] as { id: string; key: string; t: number | null; text: string; note: boolean }[]);
  const markRows = kind === 'photo' ? [] : marks.filter((x) => { const m = items.find((i) => i.key === x.key); return !!m && (kind === 'all' || m.kind === kind); });

  const jump = async (m: MediaItem, t: number | null) => {
    if (t == null) { void openMedia(m, [m.key]); return; }
    if (await shouldUseNative(m)) { // the Android player starts from the saved position
      await db.positions.put({ key: m.key, position: t, duration: m.duration || 0, updatedAt: Date.now(), completed: 0, private: section });
      if (await playNative(m, [m.key])) return;
    }
    void player.open(m.key, { queue: [m.key], startAt: t, mode: 'full' });
    nav('/play');
  };

  const total = vids.length + auds.length + pics.length + markRows.length;
  const head = (label: string, n: number) => <div className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted">{label} · {n}{n > LIMIT ? ` (first ${LIMIT} shown)` : ''}</div>;
  const mediaRows = (label: string, list: MediaItem[]) => list.length === 0 ? null : <>{head(label, list.length)}<div className="flex flex-col gap-2">
    {list.slice(0, LIMIT).map((m) => (
      <button key={m.key} className="flex items-center gap-3 rounded-2xl bg-surface p-3 text-left" onClick={() => void openMedia(m, list.map((x) => x.key))}>
        {m.kind === 'video' ? <Thumb m={m} bare className="h-11 w-16 shrink-0 rounded-xl" />
          : <span className="grid h-11 w-16 shrink-0 place-items-center rounded-xl bg-primary/20 text-secondary"><Music size={20} /></span>}
        <span className="min-w-0"><span className="block truncate text-sm font-medium">{m.name}</span><span className="block truncate text-xs text-muted">{[m.folder, fmtSize(m.size || 0), m.duration ? fmtTime(m.duration) : ''].filter(Boolean).join(' · ')}</span></span>
      </button>
    ))}
  </div></>;

  return (
    <Screen title="Search the Vault">
      <div className="mb-3 flex items-center gap-2 rounded-2xl bg-surface px-3 ring-1 ring-white/10">
        <Search size={17} className="shrink-0 text-muted" />
        <input aria-label="Search the Vault" autoFocus={!query} className="w-full bg-transparent py-3 text-sm outline-none" placeholder="Name, folder, note or bookmark" value={query} onChange={(e) => setQuery(e.target.value)} />
        {query && <button aria-label="Clear search" onClick={() => setQuery('')}><X size={17} className="text-muted" /></button>}
      </div>
      <div className="mb-2 flex flex-wrap gap-2">
        {([['all', 'All'], ['video', 'Videos'], ['audio', 'Audio'], ['photo', 'Photos']] as [Kind, string][]).map(([v, l]) => <button key={v} className={`chip ${kind === v ? 'chip-on' : ''}`} aria-pressed={kind === v} onClick={() => setKind(v)}>{l}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
        <span>Sort</span>
        {SORTS.map(([v, l]) => <button key={v} className={`chip ${sort === v ? 'chip-on' : ''}`} aria-pressed={sort === v} onClick={() => setSort(v)}>{l}</button>)}
      </div>
      {total === 0 && <Empty icon={<Search size={40} />} text={ws.length ? 'Nothing in this Vault section matches.' : items.length + photos.length ? 'Nothing of this kind in the Vault.' : 'The Vault is empty.'} />}
      {mediaRows('Videos', vids)}
      {mediaRows('Audio', auds)}
      {pics.length > 0 && <>{head('Photos', pics.length)}<div className="grid grid-cols-3 gap-2">
        {pics.slice(0, LIMIT).map((p, i) => (
          <button key={p.key} className="min-w-0 text-left" onClick={() => setViewer(i)}>
            <img src={p.thumb} alt="" loading="lazy" className="aspect-square w-full rounded-xl bg-surface2 object-cover" />
            <span className="mt-1 block truncate text-[11px] text-muted">{p.name}</span>
          </button>
        ))}
      </div></>}
      {markRows.length > 0 && <>{head('Notes and bookmarks', markRows.length)}<div className="flex flex-col gap-2">
        {markRows.slice(0, LIMIT).map((x) => {
          const m = items.find((i) => i.key === x.key)!;
          return (
            <button key={x.id} className="flex items-center gap-3 rounded-2xl bg-surface p-3 text-left" onClick={() => void jump(m, x.t)}>
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-amber-500/15 text-amber-300">{x.note ? <StickyNote size={20} /> : <Bookmark size={20} />}</span>
              <span className="min-w-0"><span className="block truncate text-sm font-medium">{x.text}</span><span className="block truncate text-xs text-muted">{m.name}{x.t == null ? '' : ` · at ${fmtTime(x.t)}`}</span></span>
            </button>
          );
        })}
      </div></>}
      {viewer !== null && pics[viewer] && <Viewer list={pics.slice(0, LIMIT)} start={viewer} onClose={() => setViewer(null)} vault />}
    </Screen>
  );
}
