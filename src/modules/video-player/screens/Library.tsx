import { groupByName, groupByMode, GROUP_MODES, type Group, type GroupMode } from '../lib/group';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownUp, EyeOff, FilePlus2, FolderPlus, Grid2X2, Heart, List, ListPlus, Lock, Pencil, Search, Trash2, X, FolderInput, ScanSearch, Layers, Folder as FolderIcon, Play, Trash, History, CheckCheck, Shuffle, GalleryVertical, ExternalLink, Share2, Unlock, Info as InfoIcon, FolderPlus as FolderPlusIcon, ListChecks } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen, Sheet, SelectRow, ToggleRow } from '../ui/ui';
import { clearHistory, removeFromHistory, forgetPositions, markWatched } from '../lib/history';
import { MediaBrowser, Thumb, openMedia, usePositions } from '../ui/MediaViews';
import { patchSettings, useSettings } from '../settings';
import { importPicked, pickFiles, pickFolder, removeMedia, type ImportProgress } from '../lib/files';
import { takeMediaOut } from '../lib/vaultMove';
import { moveToVault } from '../lib/toVault';
import { MoreButton, openItemMenu } from '../ui/ItemMenu';
import { toast } from '../lib/toast';
import { fmtTime } from '../lib/util';
import { useSecurity } from '../lib/security';
import { nav, q, replace, useBackGuard, useKept, useRoute } from '../lib/router';
import type { Kind, MediaItem } from '../types';
import { detectCaps, WEB_UNAVAILABLE } from '../lib/caps';
import { mediaStoreAvailable, moveDeviceMedia, openInOtherApp, renameDeviceMedia, scanDevice, trashDeviceMedia } from '../lib/mediastore';
import { Capacitor } from '@capacitor/core';
import { extOf } from '../lib/util';
import { SelectionInfo, CollectionPicker } from '../ui/SelectionTools';
import { duplicateKeys } from '../lib/selection';
import { canShare, requestShare } from '../lib/share';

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
  const vaultMode = route.query.get('vault') === '1'; // the Vault's own library: same tools, but only Vault files
  const [search, setSearch] = useKept('search', '');
  const [showSearch, setShowSearch] = useKept('showSearch', false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  useBackGuard(sel.size > 0, () => setSel(new Set()));
  const [sort, setSortOpen] = useState(false);
  const [pl, setPl] = useState(false);
  const [rename, setRename] = useState<MediaItem | null>(null);
  const [moveOpen, setMoveOpen] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [colOpen, setColOpen] = useState(false);
  const [smartOpen, setSmartOpen] = useState(false);
  const [histOpen, setHistOpen] = useState(false);
  const [contOpen, setContOpen] = useState(false);
  const { prog, addFiles, addFolder } = useAddMedia();
  const dev = useDeviceScan();
  const sec = useSecurity();
  const selecting = sel.size > 0;
  useEffect(() => { if (vaultMode && !sec.privateUnlocked) replace('/private'); }, [vaultMode, sec.privateUnlocked]);

  const raw = useLiveQuery(async () => {
    if (vaultMode) return sec.section ? db.media.where('private').equals(sec.section).toArray() : [];
    if (mode === 'recent') {
      const since = lib.recentDays ? Date.now() - lib.recentDays * 86_400_000 : 0;
      const h = await db.history.where('private').equals(0).and((r) => r.at >= since).reverse().sortBy('at');
      const seen = new Set<string>(); const keys: string[] = [];
      for (const r of h) { if (!seen.has(r.key)) { seen.add(r.key); keys.push(r.key); } if (keys.length >= lib.recentLimit) break; }
      return (await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[];
    }
    if (mode === 'continue') {
      const p = (await db.positions.where('completed').equals(0).and((r) => r.position > 5 && !r.private).toArray()).sort((a, b) => b.updatedAt - a.updatedAt);
      return (await db.media.bulkGet(p.map((x) => x.key))).filter(Boolean) as MediaItem[];
    }
    if (mode === 'favorites') return db.media.where('favorite').equals(1).and((m) => !m.private).toArray();
    return db.media.where('private').equals(0).toArray();
  }, [mode, vaultMode, sec.section, lib.recentLimit, lib.recentDays], undefined as MediaItem[] | undefined);

  const items = useMemo(() => {
    let l = (raw ?? []).filter((m) => (vaultMode ? m.private === sec.section : !m.private) && (!kind || m.kind === kind));
    if (!vaultMode && !lib.showHidden && !folder) l = l.filter((m) => !lib.hiddenFolders.includes(m.folder));
    if (folder) l = l.filter((m) => m.folder === folder);
    if (search) l = l.filter((m) => m.name.toLowerCase().includes(search.toLowerCase()));
    if (mode === 'all' || mode === 'favorites') {
      const d = lib.dir === 'asc' ? 1 : -1;
      const f = { name: (a: MediaItem, b: MediaItem) => a.name.localeCompare(b.name, undefined, { numeric: true }), date: (a: MediaItem, b: MediaItem) => a.addedAt - b.addedAt, duration: (a: MediaItem, b: MediaItem) => a.duration - b.duration, size: (a: MediaItem, b: MediaItem) => a.size - b.size }[lib.sort];
      l = [...l].sort((a, b) => d * f(a, b));
    }
    return l;
  }, [raw, kind, lib, folder, search, mode, vaultMode, sec.section]);

  const gKey = route.query.get('g');
  const posMap = usePositions();
  const [groupSheet, setGroupSheet] = useState(false);
  const split = useMemo(() => {
    if (lib.groupBy === 'none' || mode !== 'all' || search) return null;
    if (lib.groupBy === 'name') return groupByName(items, lib.sort === 'name' ? 'title' : 'list');
    return { groups: groupByMode(items, lib.groupBy, posMap), singles: [] as MediaItem[] };
  }, [items, lib.groupBy, mode, search, posMap]);
  const openGroup: Group | undefined = gKey && split ? split.groups.find((g) => g.key === gKey) : undefined;
  const shown = openGroup ? openGroup.items : split ? split.singles : items;
  const queue = shown.map((m) => m.key);
  const keys = [...sel];
  const clear = () => setSel(new Set());
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const caps = detectCaps();

  const actions = selecting ? (
    <div className="flex items-center gap-1">
      <span className="mr-1 text-xs text-muted">{sel.size}</span>
      <button aria-label="Select all" className="chip" onClick={() => setSel(new Set(queue))}>All</button>
      <button aria-label="Smart select" className="rounded-full bg-surface p-2" onClick={() => setSmartOpen(true)}><ListChecks size={18} /></button>
      <button aria-label="Clear" onClick={clear} className="rounded-full bg-surface p-2"><X size={18} /></button>
    </div>
  ) : (
    <div className="flex gap-1.5">
      {mode === 'continue' && <button aria-label="Continue options" onClick={() => setContOpen(true)} className="rounded-full bg-surface p-2"><History size={18} /></button>}
      {mode === 'recent' && <button aria-label="History options" onClick={() => setHistOpen(true)} className="rounded-full bg-surface p-2"><History size={18} /></button>}
      <button aria-label="Search" onClick={() => setShowSearch((v) => !v)} className="rounded-full bg-surface p-2"><Search size={18} /></button>
      {mode === 'all' && <button aria-label="Group by" onClick={() => setGroupSheet(true)} className={`rounded-full p-2 ${lib.groupBy !== 'none' ? 'bg-primary' : 'bg-surface'}`}><Layers size={18} /></button>}
      <button aria-label="Sort" onClick={() => setSortOpen(true)} className="rounded-full bg-surface p-2"><ArrowDownUp size={18} /></button>
      <div role="group" aria-label="View mode" className="flex items-center rounded-full bg-surface p-0.5">
        {([['grid', Grid2X2, 'Grid'], ['list', List, 'List'], ['cards', GalleryVertical, 'Cards']] as const).map(([v, Ic, l]) => (
          <button key={v} aria-label={`${l} view`} aria-pressed={lib.view === v} onClick={() => patchSettings({ library: { view: v } })} className={`rounded-full p-1.5 ${lib.view === v ? 'bg-primary text-white' : 'text-muted'}`}><Ic size={16} /></button>))}
      </div>
    </div>
  );

  return (
    <Screen title={openGroup?.title ?? (folder ? folder.split('/').filter(Boolean).pop() || folder : vaultMode ? `Vault ${kind === 'audio' ? 'audio' : 'videos'}` : title)} actions={actions} noBack={!vaultMode && !folder && mode === 'all' && !!kind}>
      {showSearch && <input autoFocus className="input mb-3" placeholder="Search by name…" value={search} onChange={(e) => setSearch(e.target.value)} />}
      {prog && <div className="mb-3 rounded-xl bg-surface p-3 text-xs">Importing {prog.done}/{prog.total} · {prog.current}</div>}
      {mode === 'all' && !vaultMode && !selecting && dev.available && (
        <button className="btn btn-primary mb-2 w-full" disabled={!!dev.busy} onClick={dev.scan}><ScanSearch size={16} />{dev.busy || 'Scan device (all videos & music)'}</button>)}
      {mode === 'all' && !vaultMode && !selecting && (
        <div className="mb-3 flex gap-2">
          <button className="btn btn-primary flex-1" onClick={addFiles}><FilePlus2 size={16} />Add files</button>
          <button className="btn btn-ghost flex-1" onClick={addFolder}><FolderPlus size={16} />Add folder</button>
        </div>)}
      {(mode !== 'all' || vaultMode) && !selecting && shown.length > 0 && (
        <div className="mb-3 flex gap-2">
          <button className="btn btn-primary flex-1" onClick={() => openMedia(shown[0], queue)}><Play size={16} />Play all ({shown.length})</button>
          <button className="btn btn-ghost flex-1" onClick={() => { const sh = [...shown].sort(() => Math.random() - 0.5); openMedia(sh[0], sh.map((m) => m.key)); }}><Shuffle size={16} />Shuffle</button>
        </div>)}
      {folder && !vaultMode && !selecting && items.length > 0 && (
        <div className="mb-3 flex gap-2">
          {canShare() && <button className="btn btn-ghost flex-1" onClick={() => void requestShare(items.map((m) => m.key))}><Share2 size={16} />{search ? 'Share these' : 'Share folder'} ({items.length})</button>}
          <button className="btn btn-ghost flex-1" onClick={() => void moveToVault({ media: items.map((m) => m.key) })}><Lock size={16} />{search ? 'Vault these' : 'Folder to Vault'}</button>
        </div>)}
      {raw === undefined ? <div className="flex flex-col gap-4">{[0, 1, 2].map((i) => <div key={i} className="skeleton aspect-video w-full rounded-3xl" />)}</div> : items.length === 0 ? (
        <Empty text={vaultMode ? 'Nothing here. Add folders from the Vault screen.' : mode === 'all' ? `Library is empty. ${WEB_UNAVAILABLE.autoScan}${caps.directoryPicker ? '' : ' (This browser has no folder picker with persistent access; files are copied into app storage.)'}` : 'Nothing here yet.'} />
      ) : <>
        {split && !openGroup && split.groups.length > 0 && <GroupList groups={split.groups} view={lib.view} selecting={selecting} selected={sel} onToggleGroup={(ks) => setSel((s0) => { const n = new Set(s0); const all = ks.every((k) => n.has(k)); ks.forEach((k) => (all ? n.delete(k) : n.add(k))); return n; })} onOpen={(k) => nav(`${route.path}?${vaultMode ? 'vault=1&' : ''}${folder ? `f=${q(folder)}&` : ''}g=${q(k)}`)} />}
        {openGroup && <GroupBar g={openGroup} noPlaylist={vaultMode} />}
        {split && !openGroup && split.groups.length > 0 && split.singles.length > 0 && <div className="mb-2 mt-4 px-1 text-xs font-semibold uppercase tracking-wide text-muted">Other files</div>}
        <MediaBrowser items={shown} view={openGroup ? 'list' : lib.view} selecting={selecting} selected={sel} onToggle={toggle} onLongPress={toggle} queue={queue} />
      </>}

      {selecting && mode === 'favorites' && (
        <div className="safe-b fixed inset-x-0 bottom-0 z-[70] flex min-h-[66px] items-center gap-5 overflow-x-auto bg-surface2 px-4 py-3 [&>*]:shrink-0">
          <SelExtras onMoved={clear} keys={keys} onInfo={() => setInfoOpen(true)} onCol={() => setColOpen(true)} onPlay={() => { const m = (raw ?? []).find((x) => x.key === keys[0]); if (m) { void openMedia(m, keys); clear(); } }} />
          <button aria-label="Add to playlist" onClick={() => setPl(true)}><ListPlus size={20} /></button>
          <button aria-label="Remove from favorites" className="flex items-center gap-1.5 text-sm text-red-400" onClick={async () => { await db.media.where('key').anyOf(keys).modify((m) => { m.favorite = 0; }); toast(`${keys.length} removed from Favorites`); clear(); }}><Heart size={20} />Remove from favorites</button>
        </div>)}
      {selecting && mode === 'continue' && (
        <div className="safe-b fixed inset-x-0 bottom-0 z-[70] flex min-h-[66px] items-center gap-5 overflow-x-auto bg-surface2 px-4 py-3 [&>*]:shrink-0">
          <SelExtras onMoved={clear} keys={keys} onInfo={() => setInfoOpen(true)} onCol={() => setColOpen(true)} onPlay={() => { const m = (raw ?? []).find((x) => x.key === keys[0]); if (m) { void openMedia(m, keys); clear(); } }} />
          <button aria-label="Favorite" onClick={async () => { await db.media.where('key').anyOf(keys).modify((m) => { m.favorite = m.favorite ? 0 : 1; }); clear(); }}><Heart size={20} /></button>
          <button aria-label="Add to playlist" onClick={() => setPl(true)}><ListPlus size={20} /></button>
          <button aria-label="Mark as watched" className="flex items-center gap-1.5 text-sm" onClick={async () => { await markWatched(keys); toast(`${keys.length} marked as watched`); clear(); }}><CheckCheck size={20} />Watched</button>
          <button aria-label="Remove from continue watching" className="flex items-center gap-1.5 text-sm text-red-400" onClick={async () => { await forgetPositions(keys); toast(`${keys.length} removed (they will start from the beginning)`); clear(); }}><Trash2 size={20} />Remove</button>
        </div>)}
      {selecting && mode === 'recent' && (
        <div className="safe-b fixed inset-x-0 bottom-0 z-[70] flex min-h-[66px] items-center gap-5 overflow-x-auto bg-surface2 px-4 py-3 [&>*]:shrink-0">
          <SelExtras onMoved={clear} keys={keys} onInfo={() => setInfoOpen(true)} onCol={() => setColOpen(true)} onPlay={() => { const m = (raw ?? []).find((x) => x.key === keys[0]); if (m) { void openMedia(m, keys); clear(); } }} />
          <button aria-label="Favorite" onClick={async () => { await db.media.where('key').anyOf(keys).modify((m) => { m.favorite = m.favorite ? 0 : 1; }); clear(); }}><Heart size={20} /></button>
          <button aria-label="Add to playlist" onClick={() => setPl(true)}><ListPlus size={20} /></button>
          <button aria-label="Remove from history" className="flex items-center gap-1.5 text-sm text-red-400" onClick={async () => { await removeFromHistory(keys); toast(`${keys.length} removed from Recently played`); clear(); }}><Trash2 size={20} />Remove from history</button>
        </div>)}
      {selecting && mode !== 'recent' && mode !== 'continue' && mode !== 'favorites' && (
        <div className="safe-b fixed inset-x-0 bottom-0 z-[70] flex min-h-[66px] items-center gap-5 overflow-x-auto bg-surface2 px-4 py-3 [&>*]:shrink-0">
          <SelExtras onMoved={clear} noCol={vaultMode} fromVault={vaultMode} keys={keys} onInfo={() => setInfoOpen(true)} onCol={() => setColOpen(true)} onPlay={() => { const m = (raw ?? []).find((x) => x.key === keys[0]); if (m) { void openMedia(m, keys); clear(); } }} />
          <button aria-label="Favorite" onClick={async () => { await db.media.where('key').anyOf(keys).modify((m) => { m.favorite = m.favorite ? 0 : 1; }); clear(); }}><Heart size={20} /></button>
          {!vaultMode && <button aria-label="Add to playlist" onClick={() => setPl(true)}><ListPlus size={20} /></button>}
          {!vaultMode && <button aria-label="Move to folder" onClick={() => setMoveOpen(true)}><FolderInput size={20} /></button>}
          {vaultMode && <button aria-label="Move out of the Vault" className="flex items-center gap-1.5 text-sm" onClick={async () => { const msg = await takeMediaOut(keys); toast(msg, 6000); clear(); }}><Unlock size={20} />Out</button>}
          {!vaultMode && <button aria-label="Hide folder(s)" onClick={() => { const fs = new Set((raw ?? []).filter((m) => sel.has(m.key)).map((m) => m.folder)); patchSettings({ library: { hiddenFolders: [...new Set([...lib.hiddenFolders, ...fs])] } }); toast('Folder hidden. Show via Folders → Show hidden'); clear(); }}><EyeOff size={20} /></button>}
          {!vaultMode && keys.length === 1 && keys[0].startsWith('ms:') && Capacitor.isNativePlatform() && <button aria-label="Open in another app" onClick={async () => { try { await openInOtherApp(keys[0]); } catch (e) { toast((e as Error).message, 4000); } }}><ExternalLink size={20} /></button>}
          {keys.length === 1 && <button aria-label="Rename" onClick={() => setRename((raw ?? []).find((m) => m.key === keys[0]) ?? null)}><Pencil size={20} /></button>}
          {!vaultMode && dev.available && keys.some((k) => k.startsWith('ms:')) && <button aria-label="Delete from phone" onClick={async () => {
            const dk = keys.filter((k) => k.startsWith('ms:'));
            if (!confirm(`Move ${dk.length} file(s) from your phone to the Trash? Android will ask you to confirm. You can restore them from the Gallery/Files Trash for about 30 days.`)) return;
            try { if (await trashDeviceMedia(dk)) { await removeMedia(dk); toast(`${dk.length} file(s) moved to Trash`); clear(); } else toast('Cancelled. Nothing was deleted.'); }
            catch (e) { toast((e as Error).message || 'Could not delete', 5000); }
          }}><Trash size={20} className="text-red-400" /></button>}
          <button aria-label={vaultMode ? 'Delete from the Vault' : 'Remove from library'} onClick={async () => { if (confirm(vaultMode ? `Delete ${keys.length} item(s) from the Vault for good? Files stored in the Vault are erased and cannot be recovered.` : `Remove ${keys.length} item(s) from the library? Your original files on the device are not deleted.`)) { await removeMedia(keys); clear(); } }}><Trash2 size={20} className="text-red-400" /></button>
        </div>)}

      <Sheet open={contOpen} onClose={() => setContOpen(false)} title="Continue watching">
        <div className="flex flex-col gap-2">
          <button className="btn btn-ghost" onClick={async () => { const n = await markWatched(items.map((m) => m.key)); toast(`${n} marked as watched`); setContOpen(false); }}>Mark everything here as watched</button>
          <button className="btn btn-ghost text-red-400" onClick={async () => { if (confirm('Remove all videos from Continue watching? They will start from the beginning next time. Videos are not deleted.')) { const n = await forgetPositions(items.map((m) => m.key)); toast(`${n} removed`); setContOpen(false); } }}>Clear Continue watching</button>
        </div>
        <p className="mt-2 text-xs text-muted">Long-press a video to pick individual ones. Nothing here deletes a video file.</p>
      </Sheet>
      <Sheet open={histOpen} onClose={() => setHistOpen(false)} title="Recently played">
        <ToggleRow title="Save watch history" sub="Off = new plays are not added here" checked={lib.keepHistory} onChange={(v) => patchSettings({ library: { keepHistory: v } })} />
        <SelectRow title="Show last" value={lib.recentLimit} options={[{ v: 25, l: '25 videos' }, { v: 50, l: '50 videos' }, { v: 100, l: '100 videos' }, { v: 200, l: '200 videos' }]} onChange={(v) => patchSettings({ library: { recentLimit: v } })} />
        <SelectRow title="Only from" value={lib.recentDays} options={[{ v: 0, l: 'Any time' }, { v: 1, l: 'Last 24 hours' }, { v: 7, l: 'Last 7 days' }, { v: 30, l: 'Last 30 days' }]} onChange={(v) => patchSettings({ library: { recentDays: v } })} />
        <div className="mt-3 flex flex-col gap-2">
          <button className="btn btn-ghost" onClick={async () => { const n = await clearHistory(7); toast(`${n} older entries cleared`); }}>Clear entries older than 7 days</button>
          <button className="btn btn-ghost" onClick={async () => { const n = await clearHistory(30); toast(`${n} older entries cleared`); }}>Clear entries older than 30 days</button>
          <button className="btn btn-ghost text-red-400" onClick={async () => { if (confirm('Clear all of Recently played? Your videos, favorites and resume positions are not touched.')) { const n = await clearHistory(); toast(`${n} entries cleared`); setHistOpen(false); } }}>Clear all history</button>
        </div>
        <p className="mt-2 text-xs text-muted">Clearing history never deletes videos or Continue watching positions. Private-folder history is managed in the Private tab.</p>
      </Sheet>
      <Sheet open={groupSheet} onClose={() => setGroupSheet(false)} title="Group by">
        <div className="flex flex-col gap-1.5">{GROUP_MODES.map((g) => (
          <button key={g.v} onClick={() => { patchSettings({ library: { groupBy: g.v as GroupMode } }); setGroupSheet(false); if (gKey) nav(vaultMode ? `${route.path}?vault=1${folder ? `&f=${q(folder)}` : ''}` : route.path); }}
            className={`rounded-xl px-3 py-2.5 text-left ${lib.groupBy === g.v ? 'bg-primary/30 ring-1 ring-secondary' : 'bg-surface2'}`}>
            <div className="text-sm font-medium">{g.l}</div><div className="text-xs text-muted">{g.hint}</div>
          </button>))}
        </div>
      </Sheet>
      <Sheet open={sort} onClose={() => setSortOpen(false)} title="Sort by">
        <div className="flex flex-wrap gap-2">{(['name', 'date', 'duration', 'size'] as const).map((s) => <button key={s} className={`chip ${lib.sort === s ? 'chip-on' : ''}`} onClick={() => patchSettings({ library: { sort: s } })}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div>
        <div className="mt-3 flex gap-2">{(['asc', 'desc'] as const).map((d) => <button key={d} className={`chip ${lib.dir === d ? 'chip-on' : ''}`} onClick={() => patchSettings({ library: { dir: d } })}>{d === 'asc' ? 'Ascending' : 'Descending'}</button>)}</div>
      </Sheet>
      <PlaylistPicker open={pl} onClose={() => { setPl(false); clear(); }} keys={keys} />
      <RenameSheet item={rename} onClose={() => { setRename(null); clear(); }} />
      <SelectionInfo open={infoOpen} onClose={() => setInfoOpen(false)} items={(raw ?? []).filter((m) => sel.has(m.key))} />
      <CollectionPicker open={colOpen} onClose={() => { setColOpen(false); clear(); }} keys={keys} />
      <Sheet open={smartOpen} onClose={() => setSmartOpen(false)} title="Smart select">
        <div className="flex flex-col gap-2">
          <button className="btn btn-ghost" onClick={() => { setSel(new Set(shown.map((m) => m.key))); setSmartOpen(false); }}>All shown ({shown.length})</button>
          <button className="btn btn-ghost" onClick={() => { setSel(new Set(shown.filter((m) => !sel.has(m.key)).map((m) => m.key))); setSmartOpen(false); }}>Invert selection</button>
          <button className="btn btn-ghost" onClick={() => { const k = shown.filter((m) => { const p = posMap.get(m.key); return !p || (!p.completed && p.position <= 5); }).map((m) => m.key); setSel(new Set(k)); setSmartOpen(false); toast(`${k.length} not started`); }}>Not watched yet</button>
          <button className="btn btn-ghost" onClick={() => { const k = shown.filter((m) => posMap.get(m.key)?.completed).map((m) => m.key); setSel(new Set(k)); setSmartOpen(false); toast(`${k.length} watched`); }}>Already watched</button>
          <button className="btn btn-ghost" onClick={() => { const k = duplicateKeys(shown); setSel(new Set(k)); setSmartOpen(false); toast(k.length ? `${k.length} extra copies selected (first copy of each is kept out)` : 'No duplicates here'); }}>Duplicate copies</button>
          <button className="btn btn-ghost" onClick={() => { const fs = new Set(shown.filter((m) => sel.has(m.key)).map((m) => m.folder)); setSel(new Set(shown.filter((m) => fs.has(m.folder)).map((m) => m.key))); setSmartOpen(false); }}>Everything in the same folder(s)</button>
        </div>
      </Sheet>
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
  const [busy, setBusy] = useState(false);
  const real = !!item && item.source === 'mediastore' && Capacitor.isNativePlatform();
  return (
    <Sheet open={!!item} onClose={onClose} title={real ? 'Rename file' : 'Rename (library name)'}>
      <input className="input mb-2" defaultValue={item?.name} onChange={(e) => setV(e.target.value)} />
      <p className="mb-3 text-xs text-muted">{real
        ? 'Renames the actual file on your phone. Android will ask for permission once. Keep the extension (for example .mp4).'
        : 'Changes the name shown in this app only. Files picked in the browser cannot be renamed on the device.'}</p>
      <button className="btn btn-primary w-full" disabled={busy} onClick={async () => {
        const name = v.trim() || item?.name || '';
        if (!item || !name) { onClose(); return; }
        if (!real) { await db.media.update(item.key, { name }); onClose(); return; }
        setBusy(true);
        try {
          const ext = item.ext ? `.${item.ext}` : '';
          const full = ext && !name.toLowerCase().endsWith(ext.toLowerCase()) && !/\.[a-z0-9]{2,4}$/i.test(name) ? name + ext : name;
          const final = await renameDeviceMedia(item.key, full);
          await db.media.update(item.key, { name: final, ext: extOf(final) });
          toast('File renamed on the phone');
        } catch (e) { toast((e as Error).message || 'Rename failed', 5000); }
        setBusy(false); onClose();
      }}>{busy ? 'Renaming…' : 'Save'}</button>
    </Sheet>
  );
}

export function MoveSheet({ open, onClose, keys }: { open: boolean; onClose: () => void; keys: string[] }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const native = Capacitor.isNativePlatform() && keys.length > 0 && keys.every((k) => k.startsWith('ms:'));
  const isAudio = keys[0]?.startsWith('ms:audio');
  const roots = isAudio ? ['Music', 'Download', 'Podcasts'] : ['Movies', 'DCIM', 'Download'];
  const [root, setRoot] = useState(roots[0]);
  useEffect(() => { setRoot(roots[0]); }, [isAudio]); // eslint-disable-line react-hooks/exhaustive-deps
  const virtual = async () => { if (name.trim()) { await db.media.where('key').anyOf(keys).modify({ folder: name.trim() }); toast('Moved'); } onClose(); };
  const real = async () => {
    const sub = name.trim().replace(/[\\/:*?"<>|]+/g, ' ').trim();
    setBusy(true);
    try {
      const n = await moveDeviceMedia(keys, sub ? `${root}/${sub}` : root);
      toast(n ? `Moved ${n} file${n > 1 ? 's' : ''} to ${root}${sub ? '/' + sub : ''}` : 'Nothing was moved');
      onClose();
    } catch (e) { toast(String((e as Error).message || e)); } finally { setBusy(false); }
  };
  if (native) return (
    <Sheet open={open} onClose={onClose} title="Move files on phone">
      <div className="mb-2 flex gap-2">{roots.map((r) => <button key={r} className={`chip ${root === r ? 'chip-on' : ''}`} onClick={() => setRoot(r)}>{r}</button>)}</div>
      <input className="input mb-2" placeholder="Subfolder (optional), e.g. Lectures/Physics" value={name} onChange={(e) => setName(e.target.value)} />
      <p className="mb-3 text-xs text-muted">Moves the real files to {root}{name.trim() ? '/' + name.trim() : ''}. Android asks for permission. Only {roots.join(', ')} are allowed.</p>
      <button className="btn btn-primary w-full" disabled={busy} onClick={real}>{busy ? 'Moving…' : `Move ${keys.length} file${keys.length > 1 ? 's' : ''}`}</button>
    </Sheet>
  );
  return (
    <Sheet open={open} onClose={onClose} title="Move to library folder">
      <input className="input mb-2" placeholder="Folder name" value={name} onChange={(e) => setName(e.target.value)} />
      <p className="mb-3 text-xs text-muted">Library folders are virtual here: files are not moved on the device. (Real moves work for phone-scanned files in the Android app.)</p>
      <button className="btn btn-primary w-full" onClick={virtual}>Move</button>
    </Sheet>
  );
}

function GroupList({ groups, onOpen, view, selecting, selected, onToggleGroup }: { groups: Group[]; onOpen: (key: string) => void; view: 'grid' | 'list' | 'cards'; selecting: boolean; selected: Set<string>; onToggleGroup: (keys: string[]) => void }) {
  const info = (g: Group) => {
    const dur = g.items.reduce((t, m) => t + (m.duration || 0), 0);
    return `${g.items.length} ${g.items.every((m) => m.kind === 'audio') ? 'tracks' : g.items.length === 1 ? 'item' : 'items'}${dur ? ` · ${fmtTime(dur)}` : ''}`;
  };
  const timer = useRef<number>();
  const fired = useRef(false);
  const state = (g: Group) => { const n = g.items.filter((m) => selected.has(m.key)).length; return n === 0 ? 0 : n === g.items.length ? 2 : 1; };
  const gesture = (g: Group) => {
    const keys = g.items.map((m) => m.key);
    return {
      onPointerDown: () => { fired.current = false; timer.current = window.setTimeout(() => { fired.current = true; onToggleGroup(keys); }, 450); },
      onPointerUp: () => clearTimeout(timer.current), onPointerLeave: () => clearTimeout(timer.current), onPointerCancel: () => clearTimeout(timer.current),
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
      onClick: () => { if (fired.current) { fired.current = false; return; } if (selecting) onToggleGroup(keys); else onOpen(g.key); },
    };
  };
  const tick = (g: Group, cls: string) => {
    const st = state(g);
    return <button type="button" aria-label={st === 2 ? `Deselect ${g.title}` : `Select ${g.title}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onToggleGroup(g.items.map((m) => m.key)); }}
      className={`${cls} flex h-7 w-7 items-center justify-center rounded-full border text-xs font-bold backdrop-blur ${st ? 'border-primary bg-primary text-white' : 'border-white/70 bg-black/50 text-transparent'}`}>{st === 2 ? '✓' : st === 1 ? '–' : '✓'}</button>;
  };
  const more = (g: Group) => !selecting && !g.items[0]?.private;
  const menu = (g: Group) => openItemMenu({
    kind: 'Group', name: g.title, sub: `${info(g)}${g.sub ? ` · ${g.sub}` : ''}`, media: g.items.map((m) => m.key),
    open: { label: 'Open', run: () => onOpen(g.key) }, select: () => onToggleGroup(g.items.map((m) => m.key)),
  });
  if (view === 'list') return (
    <div className="flex flex-col gap-2">
      {groups.map((g) => (
        <div role="button" tabIndex={0} key={g.key} {...gesture(g)} className={`relative flex items-center gap-3 rounded-2xl bg-surface p-2 text-left active:bg-surface2 ${state(g) ? 'ring-2 ring-primary' : ''}`}>
          <Thumb m={g.items[0]} bare className="h-16 w-28 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">{g.title}</div>
            {g.sub && <div className="truncate text-[11px] text-muted">{g.sub}</div>}
            <div className="mt-0.5 text-xs text-muted">{info(g)}</div>
          </div>
          {tick(g, 'shrink-0')}
          {more(g) && <MoreButton name={g.title} onClick={() => menu(g)} className="shrink-0 p-1.5 text-muted" />}
        </div>))}
    </div>);
  const big = view === 'cards';
  return (
    <div className={big ? 'flex flex-col gap-4' : 'grid grid-cols-2 gap-3'}>
      {groups.map((g) => (
        <div role="button" tabIndex={0} key={g.key} {...gesture(g)} className={`relative overflow-hidden rounded-3xl bg-surface text-left shadow-lg shadow-black/40 transition active:scale-[.985] ${state(g) ? 'ring-2 ring-primary' : ''}`}>
          <div className="relative">
            <Thumb m={g.items[0]} bare className={`w-full ${big ? 'aspect-video' : 'aspect-[4/3]'}`} />
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-black/25" />
            {tick(g, 'absolute left-2.5 top-2.5')}
            <span className={`absolute top-3 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold backdrop-blur ${more(g) ? 'right-12' : 'right-2.5'}`}><FolderIcon size={11} />{g.items.length}</span>
            {more(g) && <MoreButton name={g.title} onClick={() => menu(g)} size={16} className="absolute right-2 top-2 rounded-full bg-black/65 p-2 backdrop-blur" />}
            <div className="absolute inset-x-3 bottom-2.5">
              <div className={`line-clamp-2 font-semibold leading-snug drop-shadow ${big ? 'text-base' : 'text-sm'}`}>{g.title}</div>
              <div className="mt-0.5 truncate text-[11px] text-white/75">{info(g)}</div>
            </div>
          </div>
          {big && g.sub && <div className="truncate px-3.5 py-2 text-[11px] text-muted">{g.sub}</div>}
        </div>))}
    </div>);
}

function GroupBar({ g, noPlaylist }: { g: Group; noPlaylist?: boolean }) {
  const pos = usePositions();
  const keys = g.items.map((m) => m.key);
  const next = g.items.find((m) => !pos.get(m.key)?.completed) ?? g.items[0];
  const done = g.items.filter((m) => pos.get(m.key)?.completed).length;
  return (
    <div className="mb-3">
      <p className="mb-2 text-xs text-muted">{g.items.length} items · {done} watched. Auto-play next follows the order shown here.</p>
      <div className="flex flex-wrap gap-2">
        <button className="btn btn-primary flex-1" onClick={() => openMedia(next, keys)}><Play size={16} />{done ? 'Continue' : 'Play all'}</button>
        {!noPlaylist && <button className="btn btn-ghost flex-1" onClick={async () => { await db.playlists.add({ name: g.title, keys, createdAt: Date.now() }); toast(`Playlist "${g.title}" saved`); }}><ListPlus size={16} />Save as playlist</button>}
        {!noPlaylist && canShare() && <button aria-label={`Share ${g.title}`} className="btn btn-ghost" onClick={() => void requestShare(keys)}><Share2 size={16} />Share</button>}
        {!noPlaylist && <button aria-label={`Move ${g.title} to Vault`} className="btn btn-ghost" onClick={() => void moveToVault({ media: keys })}><Lock size={16} />Vault</button>}
      </div>
    </div>
  );
}

function SelExtras({ keys, onInfo, onCol, onPlay, noCol, fromVault, onMoved }: { keys: string[]; onInfo: () => void; onCol: () => void; onPlay: () => void; noCol?: boolean; fromVault?: boolean; onMoved?: () => void }) {
  return <>
    <button aria-label="Play selected" onClick={onPlay}><Play size={20} /></button>
    {!fromVault && <button aria-label="Move to Vault" className="flex items-center gap-1.5 text-sm disabled:opacity-40" disabled={!keys.length} onClick={async () => { if (await moveToVault({ media: keys })) onMoved?.(); }}><Lock size={20} />Vault</button>}
    {canShare() && <button aria-label="Share" className="flex items-center gap-1.5 text-sm" onClick={() => void requestShare(keys, 'Share', fromVault)}><Share2 size={20} />Share</button>}
    <button aria-label="Information" onClick={onInfo}><InfoIcon size={20} /></button>
    {!noCol && <button aria-label="Add to Collection" disabled={!keys.length} onClick={onCol}><FolderPlusIcon size={20} /></button>}
  </>;
}
