import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Eye, EyeOff, Folder, ListMusic, Pencil, Play, Plus, Trash2, Shuffle, X } from 'lucide-react';
import { db } from '../db';
import { Empty, Row, Screen, Section, Sheet, ToggleRow } from '../ui/ui';
import { MediaBrowser, openMedia } from '../ui/MediaViews';
import { patchSettings, useSettings } from '../settings';
import { nav, q, useRoute } from '../lib/router';
import { findDuplicates, removeMedia } from '../lib/files';
import { player, usePlayer } from '../engine/player';
import { fmtSize, fmtTime } from '../lib/util';
import type { MediaItem } from '../types';
import { toast } from '../lib/toast';

export function Folders() {
  const lib = useSettings().library;
  const all = useLiveQuery(() => db.media.where('private').equals(0).toArray(), [], [] as MediaItem[]);
  const groups = useMemo(() => {
    const g = new Map<string, MediaItem[]>();
    for (const m of all) g.set(m.folder, [...(g.get(m.folder) ?? []), m]);
    return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [all]);
  const visible = groups.filter(([f]) => lib.showHidden || !lib.hiddenFolders.includes(f));
  const hide = (f: string) => patchSettings({ library: { hiddenFolders: lib.hiddenFolders.includes(f) ? lib.hiddenFolders.filter((x) => x !== f) : [...lib.hiddenFolders, f] } });
  return (
    <Screen title="Folders" noBack>
      <Section>
        <ToggleRow title="Show hidden folders" checked={lib.showHidden} onChange={(v) => patchSettings({ library: { showHidden: v } })} />
      </Section>
      {visible.length === 0 ? <Empty icon={<Folder size={44} />} text="No folders yet. Add a folder from Home or Videos." /> : (
        <div className="flex flex-col gap-2">
          {visible.map(([f, items]) => (
            <div key={f} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
              <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => nav(`/videos?f=${q(f)}`)}>
                <div className="rounded-xl bg-primary/20 p-2.5 text-secondary"><Folder size={22} /></div>
                <div className="min-w-0"><div className="truncate text-sm font-medium">{f.split('/').pop()}</div><div className="truncate text-xs text-muted">{f} · {items.length} items · {fmtSize(items.reduce((a, m) => a + m.size, 0))}</div></div>
              </button>
              <button aria-label={lib.hiddenFolders.includes(f) ? 'Unhide folder' : 'Hide folder'} onClick={() => hide(f)}>{lib.hiddenFolders.includes(f) ? <Eye size={18} className="text-muted" /> : <EyeOff size={18} className="text-muted" />}</button>
            </div>))}
        </div>)}
      <Section title="Tools"><Row title="Find duplicate files" sub="Same content hash, or same name and size" onClick={() => nav('/duplicates')} /></Section>
    </Screen>
  );
}

export function Playlists() {
  const lists = useLiveQuery(() => db.playlists.toArray(), [], []);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  return (
    <Screen title="Playlists" noBack actions={<button aria-label="New playlist" className="rounded-full bg-primary p-2" onClick={() => setOpen(true)}><Plus size={18} /></button>}>
      {lists.length === 0 ? <Empty icon={<ListMusic size={44} />} text="No playlists. Create one here, or select items in the library and use Add to playlist." /> : (
        <div className="flex flex-col gap-2">{lists.map((p) => (
          <button key={p.id} onClick={() => nav(`/playlist/${p.id}`)} className="flex items-center gap-3 rounded-2xl bg-surface p-3 text-left">
            <div className="rounded-xl bg-primary/20 p-2.5 text-secondary"><ListMusic size={22} /></div>
            <div className="flex-1"><div className="text-sm font-medium">{p.name}</div><div className="text-xs text-muted">{p.keys.length} items</div></div></button>))}</div>)}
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
  const items = useLiveQuery(async () => (pl ? ((await db.media.bulkGet(pl.keys)).filter(Boolean) as MediaItem[]) : []), [pl], [] as MediaItem[]);
  const lib = useSettings().library;
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  if (!pl) return <Screen title="Playlist"><Empty text="Playlist not found." /></Screen>;
  const keys = items.map((m) => m.key);
  const move = async (k: string, d: number) => { const a = [...pl.keys]; const i = a.indexOf(k), j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; await db.playlists.update(id, { keys: a }); };
  return (
    <Screen title={pl.name} actions={<div className="flex gap-2">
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
  const items = useLiveQuery(async () => (await db.media.bulkGet(st.queue)).filter(Boolean) as MediaItem[], [st.queue], [] as MediaItem[]);
  return (
    <Screen title="Queue">
      {items.length === 0 ? <Empty text="Queue is empty." /> : (
        <MediaBrowser items={items} view="list" selecting={false} selected={new Set()} onToggle={() => 0} onLongPress={() => 0} queue={st.queue} />)}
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
