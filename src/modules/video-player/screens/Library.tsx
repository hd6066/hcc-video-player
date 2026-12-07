import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownUp, EyeOff, FilePlus2, FolderPlus, Grid2X2, Heart, List, ListPlus, Lock, Pencil, Search, Trash2, X, FolderInput, ScanSearch } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen, Sheet } from '../ui/ui';
import { MediaBrowser } from '../ui/MediaViews';
import { patchSettings, useSettings } from '../settings';
import { importPicked, moveToPrivate, pickFiles, pickFolder, removeMedia, type ImportProgress } from '../lib/files';
import { toast } from '../lib/toast';
import { hasPin, useSecurity } from '../lib/security';
import { nav, useRoute } from '../lib/router';
import type { Kind, MediaItem } from '../types';
import { detectCaps, WEB_UNAVAILABLE } from '../lib/caps';
import { mediaStoreAvailable, scanDevice } from '../lib/mediastore';

export function useDeviceScan() {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState('');
  useEffect(() => { void mediaStoreAvailable().then(setAvailable); }, []);
  const scan = async () => {
    setBusy('Scanning…');
    const r = await scanDevice({ interactive: true, onStatus: setBusy });
    setBusy('');
    if (!r) toast('Device scan needs the media permission. Allow it in the Android dialog or in App settings → Permissions.', 6000);
    else toast(`Device library: ${r.total} files (${r.added} new${r.removed ? `, ${r.removed} removed` : ''})`, 4500);
  };
  return { available, busy, scan };
}

export type ListMode = 'all' | 'recent' | 'continue' | 'favorites';

export function useAddMedia() {
  const [prog, setProg] = useState<ImportProgress | null>(null);
  const run = async (picker: () => Promise<Awaited<ReturnType<typeof pickFiles>>>) => {
    const items = await picker();
    if (!items.length) return;
    const r = await importPicked(items, setProg);
    setProg(null);
    toast(`Added ${r.added}${r.skipped ? `, ${r.skipped} already in library` : ''}${r.subs ? `, ${r.subs} subtitle file(s) matched` : ''}${r.unsupported ? `, ${r.unsupported} not decodable by the web engine` : ''}`, 4500);
  };
  return { prog, addFiles: () => run(pickFiles), addFolder: () => run(pickFolder) };
}

export function Library({ kind, mode = 'all', title }: { kind?: Kind; mode?: ListMode; title: string }) {
  const cfg = useSettings();
  const lib = cfg.library;
  const route = useRoute();
  const folder = route.query.get('f');
  const [search, setSearch] = useState('');
  const [showSearch, setShowSearch] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [sort, setSortOpen] = useState(false);
  const [pl, setPl] = useState(false);
  const [rename, setRename] = useState<MediaItem | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const { prog, addFiles, addFolder } = useAddMedia();
  const dev = useDeviceScan();
  const sec = useSecurity();
  const selecting = sel.size > 0;

  const raw = useLiveQuery(async () => {
    if (mode === 'recent') {
      const h = await db.history.where('private').equals(0).reverse().sortBy('at');
      const seen = new Set<string>(); const keys: string[] = [];
      for (const r of h) { if (!seen.has(r.key)) { seen.add(r.key); keys.push(r.key); } if (keys.length >= 100) break; }
      return (await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[];
    }
    if (mode === 'continue') {
      const p = (await db.positions.where('completed').equals(0).and((r) => r.position > 5 && !r.private).toArray()).sort((a, b) => b.updatedAt - a.updatedAt);
      return (await db.media.bulkGet(p.map((x) => x.key))).filter(Boolean) as MediaItem[];
    }
    if (mode === 'favorites') return db.media.where('favorite').equals(1).and((m) => !m.private).toArray();
    return db.media.where('private').equals(0).toArray();
  }, [mode], undefined as MediaItem[] | undefined);

  const items = useMemo(() => {
    let l = (raw ?? []).filter((m) => !m.private && (!kind || m.kind === kind));
    if (!lib.showHidden) l = l.filter((m) => !lib.hiddenFolders.includes(m.folder));
    if (folder) l = l.filter((m) => m.folder === folder);
    if (search) l = l.filter((m) => m.name.toLowerCase().includes(search.toLowerCase()));
    if (mode === 'all' || mode === 'favorites') {
      const d = lib.dir === 'asc' ? 1 : -1;
      const f = { name: (a: MediaItem, b: MediaItem) => a.name.localeCompare(b.name, undefined, { numeric: true }), date: (a: MediaItem, b: MediaItem) => a.addedAt - b.addedAt, duration: (a: MediaItem, b: MediaItem) => a.duration - b.duration, size: (a: MediaItem, b: MediaItem) => a.size - b.size }[lib.sort];
      l = [...l].sort((a, b) => d * f(a, b));
    }
    return l;
  }, [raw, kind, lib, folder, search, mode]);

  const queue = items.map((m) => m.key);
  const keys = [...sel];
  const clear = () => setSel(new Set());
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const caps = detectCaps();

  const actions = selecting ? (
    <div className="flex items-center gap-1">
      <span className="mr-1 text-xs text-muted">{sel.size}</span>
      <button aria-label="Select all" className="chip" onClick={() => setSel(new Set(queue))}>All</button>
      <button aria-label="Clear" onClick={clear} className="rounded-full bg-surface p-2"><X size={18} /></button>
    </div>
  ) : (
    <div className="flex gap-1.5">
      <button aria-label="Search" onClick={() => setShowSearch((v) => !v)} className="rounded-full bg-surface p-2"><Search size={18} /></button>
      <button aria-label="Sort" onClick={() => setSortOpen(true)} className="rounded-full bg-surface p-2"><ArrowDownUp size={18} /></button>
      <button aria-label="Toggle view" onClick={() => patchSettings({ library: { view: lib.view === 'grid' ? 'list' : 'grid' } })} className="rounded-full bg-surface p-2">{lib.view === 'grid' ? <List size={18} /> : <Grid2X2 size={18} />}</button>
    </div>
  );

  return (
    <Screen title={folder ?? title} actions={actions} noBack={!folder && mode === 'all' && !!kind}>
      {showSearch && <input autoFocus className="input mb-3" placeholder="Search by name…" value={search} onChange={(e) => setSearch(e.target.value)} />}
      {prog && <div className="mb-3 rounded-xl bg-surface p-3 text-xs">Importing {prog.done}/{prog.total} · {prog.current}</div>}
      {mode === 'all' && !selecting && dev.available && (
        <button className="btn btn-primary mb-2 w-full" disabled={!!dev.busy} onClick={dev.scan}><ScanSearch size={16} />{dev.busy || 'Scan device (all videos & music)'}</button>)}
      {mode === 'all' && !selecting && (
        <div className="mb-3 flex gap-2">
          <button className="btn btn-primary flex-1" onClick={addFiles}><FilePlus2 size={16} />Add files</button>
          <button className="btn btn-ghost flex-1" onClick={addFolder}><FolderPlus size={16} />Add folder</button>
        </div>)}
      {raw === undefined ? null : items.length === 0 ? (
        <Empty text={mode === 'all' ? `Library is empty. ${WEB_UNAVAILABLE.autoScan}${caps.directoryPicker ? '' : ' (This browser has no folder picker with persistent access; files are copied into app storage.)'}` : 'Nothing here yet.'} />
      ) : <MediaBrowser items={items} view={lib.view} selecting={selecting} selected={sel} onToggle={toggle} onLongPress={toggle} queue={queue} />}

      {selecting && (
        <div className="safe-b fixed inset-x-0 bottom-0 z-[70] flex items-center justify-around bg-surface2 p-3">
          <button aria-label="Favorite" onClick={async () => { await db.media.where('key').anyOf(keys).modify((m) => { m.favorite = m.favorite ? 0 : 1; }); clear(); }}><Heart size={20} /></button>
          <button aria-label="Add to playlist" onClick={() => setPl(true)}><ListPlus size={20} /></button>
          <button aria-label="Move to folder" onClick={() => setMoveOpen(true)}><FolderInput size={20} /></button>
          <button aria-label="Hide folder(s)" onClick={() => { const fs = new Set((raw ?? []).filter((m) => sel.has(m.key)).map((m) => m.folder)); patchSettings({ library: { hiddenFolders: [...new Set([...lib.hiddenFolders, ...fs])] } }); toast('Folder hidden. Show via Folders → Show hidden'); clear(); }}><EyeOff size={20} /></button>
          <button aria-label="Move to private" onClick={async () => {
            if (!cfg.admin.features.privateFolder) return toast('Private folder is disabled by admin');
            if (!hasPin()) { toast('Create a PIN in the Private tab first'); return nav('/private'); }
            if (!sec.privateUnlocked) { toast('Unlock the Private tab first'); return nav('/private'); }
            const n = await moveToPrivate(keys, true); toast(`${n} moved to Private (copied into app storage; the original file stays where it was)`, 5000); clear();
          }}><Lock size={20} /></button>
          {keys.length === 1 && <button aria-label="Rename" onClick={() => setRename((raw ?? []).find((m) => m.key === keys[0]) ?? null)}><Pencil size={20} /></button>}
          <button aria-label="Remove from library" onClick={async () => { if (confirm(`Remove ${keys.length} item(s) from the library? Your original files on the device are not deleted.`)) { await removeMedia(keys); clear(); } }}><Trash2 size={20} className="text-red-400" /></button>
        </div>)}

      <Sheet open={sort} onClose={() => setSortOpen(false)} title="Sort by">
        <div className="flex flex-wrap gap-2">{(['name', 'date', 'duration', 'size'] as const).map((s) => <button key={s} className={`chip ${lib.sort === s ? 'chip-on' : ''}`} onClick={() => patchSettings({ library: { sort: s } })}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div>
        <div className="mt-3 flex gap-2">{(['asc', 'desc'] as const).map((d) => <button key={d} className={`chip ${lib.dir === d ? 'chip-on' : ''}`} onClick={() => patchSettings({ library: { dir: d } })}>{d === 'asc' ? 'Ascending' : 'Descending'}</button>)}</div>
      </Sheet>
      <PlaylistPicker open={pl} onClose={() => { setPl(false); clear(); }} keys={keys} />
      <RenameSheet item={rename} onClose={() => { setRename(null); clear(); }} />
      <MoveSheet open={moveOpen} onClose={() => { setMoveOpen(false); clear(); }} keys={keys} />
    </Screen>
  );
}

export function PlaylistPicker({ open, onClose, keys }: { open: boolean; onClose: () => void; keys: string[] }) {
  const lists = useLiveQuery(() => db.playlists.toArray(), [], []);
  const [name, setName] = useState('');
  const add = async (id: number) => { const p = await db.playlists.get(id); if (!p) return; await db.playlists.update(id, { keys: [...new Set([...p.keys, ...keys])] }); toast(`Added to "${p.name}"`); onClose(); };
  return (
    <Sheet open={open} onClose={onClose} title="Add to playlist">
      <div className="mb-3 flex gap-2"><input className="input" placeholder="New playlist name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary" onClick={async () => { if (!name.trim()) return; const id = await db.playlists.add({ name: name.trim(), keys: [], createdAt: Date.now() }); setName(''); await add(id as number); }}>Create</button></div>
      {lists.map((p) => <button key={p.id} className="mb-1 flex w-full justify-between rounded-xl bg-surface2 px-3 py-2.5 text-sm" onClick={() => add(p.id!)}>{p.name}<span className="text-muted">{p.keys.length}</span></button>)}
    </Sheet>
  );
}

function RenameSheet({ item, onClose }: { item: MediaItem | null; onClose: () => void }) {
  const [v, setV] = useState('');
  return (
    <Sheet open={!!item} onClose={onClose} title="Rename (library name)">
      <input className="input mb-2" defaultValue={item?.name} onChange={(e) => setV(e.target.value)} />
      <p className="mb-3 text-xs text-muted">Changes the name shown in this app. Renaming the actual file on the device needs native file access (not available on web).</p>
      <button className="btn btn-primary w-full" onClick={async () => { if (item && v.trim()) await db.media.update(item.key, { name: v.trim() }); onClose(); }}>Save</button>
    </Sheet>
  );
}

function MoveSheet({ open, onClose, keys }: { open: boolean; onClose: () => void; keys: string[] }) {
  const [name, setName] = useState('');
  return (
    <Sheet open={open} onClose={onClose} title="Move to library folder">
      <input className="input mb-2" placeholder="Folder name" value={name} onChange={(e) => setName(e.target.value)} />
      <p className="mb-3 text-xs text-muted">Library folders are virtual on web: files on the device are not moved.</p>
      <button className="btn btn-primary w-full" onClick={async () => { if (name.trim()) { await db.media.where('key').anyOf(keys).modify({ folder: name.trim() }); toast('Moved'); } onClose(); }}>Move</button>
    </Sheet>
  );
}
