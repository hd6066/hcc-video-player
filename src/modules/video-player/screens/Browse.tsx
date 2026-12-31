import { useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Eye, EyeOff, Folder, ListMusic, Pencil, Play, Plus, Trash2, Shuffle, X, Search, Check, ArrowUpDown, ListChecks, Info as InfoIcon, FolderInput, FolderPlus, Lock, Share2, Pin, PinOff } from 'lucide-react';
import { db } from '../db';
import { Empty, Row, Screen, Section, Sheet, ToggleRow } from '../ui/ui';
import { MediaBrowser, Thumb, openMedia } from '../ui/MediaViews';
import { patchSettings, useSettings } from '../settings';
import { nav, q, useBackGuard, useRoute } from '../lib/router';
import { findDuplicates, removeMedia } from '../lib/files';
import { moveToVault } from '../lib/toVault';
import { MoreButton, openItemMenu } from '../ui/ItemMenu';
import { player, usePlayer } from '../engine/player';
import { fmtSize, fmtTime } from '../lib/util';
import type { MediaItem } from '../types';
import { SelectionInfo, CollectionPicker } from '../ui/SelectionTools';
import { MoveSheet, PlaylistPicker } from './Library';
import { toast } from '../lib/toast';
import { isPinned, togglePin } from '../lib/pins';
import { canShare, requestShare } from '../lib/share';

export function Folders() {
  const lib = useSettings().library;
  const [fsort, setFsort] = useState<'name' | 'size' | 'count' | 'newest'>('name');
  const all = useLiveQuery(() => db.media.where('private').equals(0).toArray(), [], [] as MediaItem[]);
  const groups = useMemo(() => {
    const g = new Map<string, MediaItem[]>();
    for (const m of all) g.set(m.folder, [...(g.get(m.folder) ?? []), m]);
    const sz = (l: MediaItem[]) => l.reduce((t, m) => t + (m.size || 0), 0), nw = (l: MediaItem[]) => Math.max(...l.map((m) => m.addedAt || 0));
    const cmp = { name: (a: [string, MediaItem[]], b: [string, MediaItem[]]) => a[0].localeCompare(b[0], undefined, { numeric: true }), size: (a: [string, MediaItem[]], b: [string, MediaItem[]]) => sz(b[1]) - sz(a[1]), count: (a: [string, MediaItem[]], b: [string, MediaItem[]]) => b[1].length - a[1].length, newest: (a: [string, MediaItem[]], b: [string, MediaItem[]]) => nw(b[1]) - nw(a[1]) }[fsort];
    return [...g.entries()].sort(cmp);
  }, [all, fsort]);
  // pinned folders first; the sort is stable, so the chosen order stays inside both parts
  const visible = useMemo(() => groups.filter(([f]) => lib.showHidden || !lib.hiddenFolders.includes(f))
    .sort((a, b) => Number(isPinned(lib.pinnedFolders, b[0])) - Number(isPinned(lib.pinnedFolders, a[0]))), [groups, lib.showHidden, lib.hiddenFolders, lib.pinnedFolders]);
  const hide = (f: string) => patchSettings({ library: { hiddenFolders: lib.hiddenFolders.includes(f) ? lib.hiddenFolders.filter((x) => x !== f) : [...lib.hiddenFolders, f] } });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState(false);
  const [info, setInfo] = useState(false);
  const [mv, setMv] = useState(false);
  const [col, setCol] = useState(false);
  const [pl, setPl] = useState(false);
  const timer = useRef<number>();
  const off = () => { setSel(new Set()); setMode(false); };
  useBackGuard(mode, off);
  const toggle = (f: string) => setSel((s0) => { const n = new Set(s0); if (n.has(f)) n.delete(f); else n.add(f); return n; });
  const files = useMemo(() => visible.filter(([f]) => sel.has(f)).flatMap(([, it]) => it), [visible, sel]);
  const keys = files.map((m) => m.key);
  const selecting = mode || sel.size > 0;
  return (
    <Screen title="Folders" noBack actions={selecting
      ? <div className="flex items-center gap-1"><span className="mr-1 text-xs text-muted">{sel.size}</span><button className="chip" onClick={() => setSel(new Set(visible.map(([f]) => f)))}>All</button><button aria-label="Cancel" className="rounded-full bg-surface p-2" onClick={off}><X size={18} /></button></div>
      : <button aria-label="Select folders" className="rounded-full bg-surface p-2" onClick={() => setMode(true)}><ListChecks size={18} /></button>}>
      <div className="mb-3 flex flex-wrap gap-2">{([['name', 'A-Z'], ['size', 'Biggest'], ['count', 'Most files'], ['newest', 'Newest']] as const).map(([v, l]) => <button key={v} className={`chip ${fsort === v ? 'chip-on' : ''}`} onClick={() => setFsort(v)}>{l}</button>)}</div>
      {lib.hiddenFolders.length > 0 && <HiddenFolders names={lib.hiddenFolders} groups={groups} unhide={hide} />}
      <Section>
        <ToggleRow title="Show hidden folders" checked={lib.showHidden} onChange={(v) => patchSettings({ library: { showHidden: v } })} />
      </Section>
      <div className="mb-3 flex gap-2">{([['cards', 'Cards'], ['grid', 'Grid'], ['list', 'List']] as const).map(([v, l]) => <button key={v} className={`chip ${lib.folderView === v ? 'chip-on' : ''}`} onClick={() => patchSettings({ library: { folderView: v } })}>{l}</button>)}</div>
      {visible.length === 0 ? <Empty icon={<Folder size={44} />} text="No folders yet. Add a folder from Home or Videos." /> : (
        <div className={`${lib.folderView === 'grid' ? 'grid grid-cols-2 gap-3' : 'flex flex-col'} ${lib.folderView === 'list' ? 'gap-2' : lib.folderView === 'cards' ? 'gap-4' : ''} ${selecting ? 'pb-20' : ''}`}>
          {visible.map(([f, items]) => {
            const gesture = {
              onPointerDown: () => { timer.current = window.setTimeout(() => { timer.current = -1; setMode(true); toggle(f); }, 500); },
              onPointerUp: () => clearTimeout(timer.current), onPointerLeave: () => clearTimeout(timer.current), onPointerCancel: () => clearTimeout(timer.current), onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
              onClick: () => { if (timer.current === -1) { timer.current = undefined; return; } if (selecting) toggle(f); else nav(`/videos?f=${q(f)}`); },
            };
            const size = items.reduce((a, m) => a + m.size, 0), dur = items.reduce((a, m) => a + (m.duration || 0), 0);
            const hidden = lib.hiddenFolders.includes(f);
            const name = f.split('/').pop() || f;
            const pinned = isPinned(lib.pinnedFolders, f);
            const menu = () => openItemMenu({
              kind: 'Folder', name, sub: `${items.length} file${items.length > 1 ? 's' : ''} · ${fmtSize(size)} · ${f}`, media: items.map((m) => m.key),
              open: { label: 'Open folder', run: () => nav(`/videos?f=${q(f)}`) }, select: () => { setMode(true); toggle(f); },
              moved: () => { if (hidden) hide(f); },
              extra: [{ icon: pinned ? <PinOff /> : <Pin />, label: pinned ? 'Unpin folder' : 'Pin folder to top', sub: pinned ? undefined : `Stays first here and in the Vault file browser`, run: () => togglePin(f) },
                { icon: hidden ? <Eye /> : <EyeOff />, label: hidden ? 'Unhide folder' : 'Hide folder', run: () => hide(f) }],
            });
            if (lib.folderView === 'list') return (
              <div key={f} className={`flex items-center gap-3 rounded-2xl p-3 ${sel.has(f) ? 'bg-primary/30 ring-1 ring-secondary' : 'bg-surface'}`}>
                {selecting && <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/30">{sel.has(f) && <Check size={14} />}</span>}
                <button className="flex min-w-0 flex-1 items-center gap-3 text-left" {...gesture}>
                  <div className="rounded-xl bg-primary/20 p-2.5 text-secondary"><Folder size={22} /></div>
                  <div className="min-w-0"><div className="truncate text-sm font-medium">{pinned && <Pin size={12} aria-label="Pinned" className="mr-1 inline text-secondary" />}{f.split('/').pop()}</div><div className="truncate text-xs text-muted">{f} · {items.length} item{items.length > 1 ? 's' : ''} · {fmtSize(size)} · {fmtTime(dur)}</div></div>
                </button>
                {!selecting && canShare() && <button aria-label={`Share folder ${f.split('/').pop()}`} className="p-1" onClick={() => void requestShare(items.map((m) => m.key))}><Share2 size={18} className="text-secondary" /></button>}
                {!selecting && <button aria-label={hidden ? 'Unhide folder' : 'Hide folder'} onClick={() => hide(f)}>{hidden ? <Eye size={18} className="text-muted" /> : <EyeOff size={18} className="text-muted" />}</button>}
                {!selecting && <MoreButton name={name} onClick={menu} className="shrink-0 p-1 text-muted" />}
              </div>);
            const big = lib.folderView === 'cards';
            return (
              <div key={f} className={`relative overflow-hidden rounded-3xl bg-surface shadow-lg shadow-black/40 ${sel.has(f) ? 'ring-2 ring-secondary' : ''}`}>
                <button className="block w-full text-left active:opacity-90" {...gesture}>
                  <div className={`relative grid grid-cols-2 gap-0.5 bg-black ${big ? 'h-44' : 'h-28'}`}>
                    {items.slice(0, 4).map((m, i) => <div key={m.key} className={`min-h-0 overflow-hidden ${items.length === 1 ? 'col-span-2 row-span-2' : items.length === 2 ? 'row-span-2' : items.length === 3 && i === 0 ? 'row-span-2' : ''}`}><Thumb m={m} bare className="h-full w-full" /></div>)}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/20 to-black/20" />
                    {selecting && <span className={`absolute left-3 top-3 flex h-7 w-7 items-center justify-center rounded-full ${sel.has(f) ? 'bg-secondary text-black' : 'bg-black/60'}`}>{sel.has(f) && <Check size={16} />}</span>}
                    {hidden && <span className={`absolute top-3 rounded-full bg-black/60 px-2 py-0.5 text-[10px] ${selecting ? 'right-3' : 'left-3'}`}>Hidden</span>}
                    <div className="absolute inset-x-3 bottom-2.5">
                      <div className={`truncate font-semibold drop-shadow ${big ? 'text-base' : 'text-sm'}`}>{pinned && <Pin size={13} aria-label="Pinned" className="mr-1 inline text-secondary" />}{f.split('/').pop()}</div>
                      <div className="mt-0.5 truncate text-[11px] text-white/75">{items.length} file{items.length > 1 ? 's' : ''} · {fmtSize(size)}{dur ? ` · ${fmtTime(dur)}` : ''}</div>
                    </div>
                  </div>
                  {big && <div className="truncate px-3.5 py-2 text-[11px] text-muted">{f}</div>}
                </button>
                {!selecting && canShare() && <button aria-label={`Share folder ${f.split('/').pop()}`} className="absolute right-12 top-2 rounded-full bg-black/65 p-2 backdrop-blur active:scale-90" onClick={() => void requestShare(items.map((m) => m.key))}><Share2 size={16} /></button>}
                {!selecting && <MoreButton name={name} onClick={menu} size={16} className="absolute right-2 top-2 rounded-full bg-black/65 p-2 backdrop-blur" />}
              </div>);
          })}
        </div>)}
      <Section title="Tools"><Row title="Find duplicate files" sub="Same content hash, or same name and size" onClick={() => nav('/duplicates')} /></Section>
      {selecting && (
        <div className="safe-b fixed inset-x-0 bottom-0 z-[70] flex min-h-[66px] items-center gap-5 overflow-x-auto bg-surface2 px-4 py-3 [&>*]:shrink-0">
          <button aria-label="Play folders" disabled={!files.length} onClick={() => { void openMedia(files[0], keys); off(); }}><Play size={20} /></button>
          <button aria-label="Move folders to Vault" className="flex items-center gap-1.5 text-sm disabled:opacity-40" disabled={!files.length} onClick={async () => { if (await moveToVault({ media: keys })) off(); }}><Lock size={20} />Vault</button>
          {canShare() && <button aria-label="Share folders" className="flex items-center gap-1.5 text-sm" disabled={!files.length} onClick={() => void requestShare(keys)}><Share2 size={20} />Share</button>}
          <button aria-label="Folder information" disabled={!files.length} onClick={() => setInfo(true)}><InfoIcon size={20} /></button>
          <button aria-label="Move folders" disabled={!files.length} onClick={() => setMv(true)}><FolderInput size={20} /></button>
          <button aria-label="Add to Collection" disabled={!files.length} onClick={() => setCol(true)}><FolderPlus size={20} /></button>
          <button aria-label="Add to playlist" disabled={!files.length} onClick={() => setPl(true)}><ListMusic size={20} /></button>
          <button aria-label="Hide folders" disabled={!sel.size} onClick={() => { patchSettings({ library: { hiddenFolders: [...new Set([...lib.hiddenFolders, ...sel])] } }); toast(`${sel.size} folder(s) hidden. See them under "Hidden folders" at the top of this screen`, 5000); off(); }}><EyeOff size={20} /></button>
        </div>)}
      <SelectionInfo open={info} onClose={() => setInfo(false)} items={files} />
      <MoveSheet open={mv} onClose={() => { setMv(false); off(); }} keys={keys} />
      <CollectionPicker open={col} onClose={() => { setCol(false); off(); }} keys={keys} />
      <PlaylistPicker open={pl} onClose={() => { setPl(false); off(); }} keys={keys} />
    </Screen>
  );
}

export function Playlists() {
  const lists = useLiveQuery(() => db.playlists.toArray(), [], []);
  const media = useLiveQuery(() => db.media.where('private').equals(0).toArray(), [], [] as MediaItem[]);
  const dur = useMemo(() => new Map(media.map((m) => [m.key, m.duration || 0])), [media]);
  const byKey = useMemo(() => new Map(media.map((m) => [m.key, m])), [media]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <Screen title="Playlists" noBack actions={<button aria-label="New playlist" className="rounded-full bg-primary p-2" onClick={() => setOpen(true)}><Plus size={18} /></button>}>
      {lists.length === 0 ? <Empty icon={<ListMusic size={44} />} text="No playlists. Create one here, or select items in the library and use Add to playlist." /> : (
        <div className="flex flex-col gap-3">{lists.map((p) => {
          const its = p.keys.map((k) => byKey.get(k)).filter(Boolean) as MediaItem[];
          return (
            <div key={p.id} className="card flex items-center gap-3 p-2.5">
              <button onClick={() => nav(`/playlist/${p.id}`)} className="flex min-w-0 flex-1 items-center gap-3 text-left active:opacity-80">
                <div className="grid h-[72px] w-[72px] shrink-0 grid-cols-2 gap-px overflow-hidden rounded-2xl bg-surface2">
                  {its.slice(0, 4).map((m, i) => <div key={m.key} className={`min-h-0 overflow-hidden ${its.length === 1 ? 'col-span-2 row-span-2' : its.length === 2 || (its.length === 3 && i === 0) ? 'row-span-2' : ''}`}><Thumb m={m} bare className="h-full w-full" /></div>)}
                  {its.length === 0 && <div className="col-span-2 row-span-2 flex items-center justify-center text-secondary"><ListMusic size={24} /></div>}
                </div>
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-semibold">{p.name}</div><div className="text-xs text-muted">{its.length} items · {fmtTime(p.keys.reduce((t, k) => t + (dur.get(k) ?? 0), 0))}</div></div>
              </button>
              <button aria-label={`Play ${p.name}`} disabled={!its.length} onClick={() => openMedia(its[0], its.map((m) => m.key))} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary disabled:opacity-30 active:scale-90"><Play size={16} className="ml-0.5 fill-white" /></button>
            </div>);
        })}</div>)}
      <Sheet open={open} onClose={() => setOpen(false)} title="New playlist">
        <input className="input mb-3" autoFocus placeholder="Playlist name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary w-full" onClick={async () => { if (name.trim()) { await db.playlists.add({ name: name.trim(), keys: [], createdAt: Date.now() }); setName(''); setOpen(false); } }}>Create</button>
      </Sheet>
    </Screen>
  );
}

export function PlaylistDetail() {
  const id = Number(useRoute().parts[1]);
  const pl = useLiveQuery(() => db.playlists.get(id), [id]);
  const items = useLiveQuery(async () => (pl ? ((await db.media.bulkGet(pl.keys)).filter((m) => !!m && !m.private) as MediaItem[]) : []), [pl], [] as MediaItem[]);
  const lib = useSettings().library;
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [find, setFind] = useState('');
  const [pick, setPick] = useState<Set<string>>(new Set());
  useBackGuard(pick.size > 0, () => setPick(new Set()));
  const [sortOpen, setSortOpen] = useState(false);
  const lib2 = useLiveQuery(() => db.media.where('private').equals(0).toArray(), [], [] as MediaItem[]);
  if (!pl) return <Screen title="Playlist"><Empty text="Playlist not found." /></Screen>;
  const keys = items.map((m) => m.key);
  const move = async (k: string, d: number) => { const a = [...pl.keys]; const i = a.indexOf(k), j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; await db.playlists.update(id, { keys: a }); };
  return (
    <Screen title={pl.name} actions={<div className="flex gap-2">
      <button aria-label="Add videos" className="rounded-full bg-primary p-2" onClick={() => { setPick(new Set()); setFind(''); setAdding(true); }}><Plus size={18} /></button>
      <button aria-label="Sort playlist" className="rounded-full bg-surface p-2" onClick={() => setSortOpen(true)}><ArrowUpDown size={18} /></button>
      <button aria-label="Rename playlist" className="rounded-full bg-surface p-2" onClick={() => { setNewName(pl.name); setRenaming(true); }}><Pencil size={18} /></button>
      <button aria-label="Duplicate playlist" className="rounded-full bg-surface p-2" onClick={async () => { await db.playlists.add({ name: `${pl.name} (copy)`, keys: [...pl.keys], createdAt: Date.now() }); toast('Playlist copied'); }}><Copy size={18} /></button>
      <button aria-label="Delete playlist" className="rounded-full bg-surface p-2" onClick={async () => { if (confirm('Delete this playlist? Media files are not deleted.')) { await db.playlists.delete(id); history.back(); } }}><Trash2 size={18} className="text-red-400" /></button></div>}>
      {items.length > 0 && <p className="mb-2 text-xs text-muted">{items.length} items · {fmtTime(items.reduce((t, m) => t + (m.duration || 0), 0))} total</p>}
      {items.length > 0 && <div className="mb-3 flex gap-2">
        <button className="btn btn-primary flex-1" onClick={() => openMedia(items[0], keys)}><Play size={16} />Play all</button>
        <button className="btn btn-ghost flex-1" onClick={() => { const s = [...items].sort(() => Math.random() - 0.5); openMedia(s[0], s.map((m) => m.key)); }}><Shuffle size={16} />Shuffle</button></div>}
      {items.length === 0 ? <Empty text="Empty playlist. Select media in the library and choose Add to playlist." /> : (
        <div className="flex flex-col gap-2">
          {items.map((m) => (
            <div key={m.key} className="flex items-center gap-2 rounded-2xl bg-surface p-3 text-sm">
              <button className="min-w-0 flex-1 truncate text-left" onClick={() => openMedia(m, keys)}>{m.name}</button>
              <button aria-label="Move up" className="chip" onClick={() => move(m.key, -1)}>↑</button>
              <button aria-label="Move down" className="chip" onClick={() => move(m.key, 1)}>↓</button>
              <button aria-label="Remove" onClick={() => db.playlists.update(id, { keys: pl.keys.filter((k) => k !== m.key) })}><X size={16} className="text-muted" /></button>
            </div>))}
        </div>)}
      <Sheet open={adding} onClose={() => setAdding(false)} title="Add to playlist" tall>
        <div className="relative mb-3"><Search size={16} className="absolute left-3 top-3 text-muted" /><input className="input pl-9" placeholder="Search library…" value={find} onChange={(e) => setFind(e.target.value)} /></div>
        <div className="mb-3 flex flex-col gap-1.5">
          {lib2.filter((m) => !pl.keys.includes(m.key) && m.name.toLowerCase().includes(find.toLowerCase())).slice(0, 150).map((m) => (
            <button key={m.key} onClick={() => setPick((s0) => { const n = new Set(s0); if (n.has(m.key)) n.delete(m.key); else n.add(m.key); return n; })} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm ${pick.has(m.key) ? 'bg-primary/30' : 'bg-surface2'}`}>
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/30">{pick.has(m.key) && <Check size={14} />}</span>
              <span className="min-w-0 flex-1 truncate">{m.name}</span><span className="text-xs text-muted">{m.duration ? fmtTime(m.duration) : ''}</span>
            </button>))}
          {lib2.length === 0 && <p className="text-sm text-muted">The library is empty. Add or scan videos first.</p>}
        </div>
        <button className="btn btn-primary w-full" disabled={pick.size === 0} onClick={async () => { await db.playlists.update(id, { keys: [...pl.keys, ...pick] }); toast(`${pick.size} added`); setAdding(false); }}>Add {pick.size || ''} selected</button>
      </Sheet>
      <Sheet open={sortOpen} onClose={() => setSortOpen(false)} title="Sort playlist">
        <div className="flex flex-col gap-2">
          {([['Name A → Z', (a: MediaItem, b: MediaItem) => a.name.localeCompare(b.name, undefined, { numeric: true })], ['Shortest first', (a: MediaItem, b: MediaItem) => a.duration - b.duration], ['Newest added first', (a: MediaItem, b: MediaItem) => b.addedAt - a.addedAt]] as [string, (a: MediaItem, b: MediaItem) => number][]).map(([l, f]) => (
            <button key={l} className="btn btn-ghost" onClick={async () => { const sorted = [...items].sort(f).map((m) => m.key); await db.playlists.update(id, { keys: sorted }); setSortOpen(false); toast('Playlist sorted'); }}>{l}</button>))}
          <button className="btn btn-ghost" onClick={async () => { const u = [...new Set(pl.keys)]; await db.playlists.update(id, { keys: u }); setSortOpen(false); toast(`${pl.keys.length - u.length} duplicate(s) removed`); }}>Remove duplicates</button>
          <button className="btn btn-ghost text-red-400" onClick={async () => { if (confirm('Remove every video from this playlist? The files stay in your library.')) { await db.playlists.update(id, { keys: [] }); setSortOpen(false); } }}>Empty this playlist</button>
        </div>
      </Sheet>
      <Sheet open={renaming} onClose={() => setRenaming(false)} title="Rename playlist">
        <input className="input mb-3" autoFocus value={newName} onChange={(e) => setNewName(e.target.value)} />
        <button className="btn btn-primary w-full" onClick={async () => { if (newName.trim()) { await db.playlists.update(id, { name: newName.trim() }); setRenaming(false); } }}>Save</button>
      </Sheet>
      <p className="mt-3 text-xs text-muted">Playlist loop and auto-play-next are in the player (Loop button / Queue). View: {lib.view}.</p>
    </Screen>
  );
}

export function QueueScreen() {
  const st = usePlayer();
  const inVault = !!st.item?.private;
  const items = useLiveQuery(async () => ((await db.media.bulkGet(st.queue)).filter(Boolean) as MediaItem[]).filter((m) => inVault || !m.private), [st.queue, inVault], [] as MediaItem[]);
  return (
    <Screen title="Queue">
      {items.length === 0 ? <Empty text="Queue is empty." /> : (
        <MediaBrowser items={items} view="list" selecting={false} selected={new Set()} onToggle={() => 0} onLongPress={() => 0} queue={st.queue} noSelect />)}
      {items.length > 0 && <button className="btn btn-ghost mt-3 w-full" onClick={() => { player.setQueue(st.key ? [st.key] : []); toast('Queue cleared'); }}>Clear queue</button>}
    </Screen>
  );
}

export function Duplicates() {
  const groups = useLiveQuery(() => findDuplicates(), [], [] as MediaItem[][]);
  return (
    <Screen title="Duplicate files">
      {groups.length === 0 ? <Empty text="No duplicates found. Matching uses a hash of the first/last 256 KB plus size." /> : groups.map((g, i) => (
        <Section key={i} title={`${g[0].name} · ${fmtSize(g[0].size)}`}>
          {g.map((m, k) => (
            <Row key={m.key} title={m.folder} sub={m.name} right={k > 0 ? <button className="chip" onClick={async () => { if (confirm('Remove this copy from the library? The file on your device stays.')) await removeMedia([m.key]); }}>Remove</button> : <span className="text-xs text-muted">keep</span>} />))}
        </Section>))}
    </Screen>
  );
}

/** Where hidden folders go: listed here with the number of files, and one tap to bring them back or lock them in the Vault. */
function HiddenFolders({ names, groups, unhide }: { names: string[]; groups: [string, MediaItem[]][]; unhide: (f: string) => void }) {
  const [open, setOpen] = useState(false);
  const count = (f: string) => groups.find(([g]) => g === f)?.[1].length ?? 0;
  return (
    <div className="mb-3 rounded-2xl bg-surface">
      <button className="flex w-full items-center justify-between px-4 py-3 text-left" onClick={() => setOpen((v) => !v)}>
        <span className="flex items-center gap-2 text-sm font-medium"><EyeOff size={16} />Hidden folders ({names.length})</span><span className="text-xs text-muted">{open ? 'Close' : 'Open'}</span>
      </button>
      {open && <div className="space-y-2 px-3 pb-3">
        {names.map((f) => (
          <div key={f} className="flex items-center gap-2 rounded-xl bg-surface2 p-2.5">
            <div className="min-w-0 flex-1"><div className="truncate text-sm">{f}</div><div className="text-xs text-muted">{count(f)} files</div></div>
            <button className="btn btn-ghost !px-3 !py-1.5 text-xs" onClick={() => nav(`/videos?f=${q(f)}`)}>Open</button>
            <button className="btn btn-ghost !px-3 !py-1.5 text-xs" onClick={() => unhide(f)}>Unhide</button>
            <button className="btn btn-primary !px-3 !py-1.5 text-xs" onClick={async () => { if (await moveToVault({ media: (groups.find(([g]) => g === f)?.[1] ?? []).map((m) => m.key) })) unhide(f); }}><Lock size={12} /> Vault</button>
          </div>))}
        <p className="px-1 text-[11px] text-muted">Hidden folders are only hidden in the Videos and Folders screens. For real privacy use the Vault: it needs a PIN and removes the files from every list in the app.</p>
      </div>}
    </div>);
}
