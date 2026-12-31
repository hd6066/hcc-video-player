import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownUp, Check, ChevronLeft, ChevronRight, Eye, FileImage, Folder, Grid2X2, List, Lock, Minus, Music, Pin, PinOff, Search, X } from 'lucide-react';
import { db } from '../db';
import { Empty, Row, Sheet, ToggleRow } from './ui';
import { Thumb } from './MediaViews';
import { afterPop, useBackGuard } from '../lib/router';
import { addImagesToVault, addMediaToVault } from '../lib/vaultMove';
import { patchSettings, useSettings } from '../settings';
import { player } from '../engine/player';
import { toast } from '../lib/toast';
import { cleanFolder, isPinned, togglePin } from '../lib/pins';
import { fmtSize, fmtTime } from '../lib/util';
import type { ImageItem, MediaItem } from '../types';

/** One file in the picker: a video, an audio file or a photo that is not in the Vault yet. */
interface PFile { key: string; name: string; folder: string; kind: 'video' | 'audio' | 'photo'; size: number; duration: number; date: number; url?: string; media?: MediaItem; image?: ImageItem }
interface PFolder { path: string; name: string; files: PFile[]; size: number; duration: number; date: number }

type Type = 'all' | 'video' | 'audio' | 'photo';
type SortBy = 'name' | 'date' | 'size' | 'duration';
type Age = 0 | 1 | 7 | 30;
const TYPES: [Type, string][] = [['all', 'All'], ['video', 'Videos'], ['audio', 'Audio'], ['photo', 'Photos']];
const AGES: [Age, string][] = [[0, 'Any time'], [1, 'Last 24 h'], [7, '7 days'], [30, '30 days']];
const SORTS: [SortBy, boolean, string][] = [
  ['name', false, 'Name A to Z'], ['name', true, 'Name Z to A'], ['date', true, 'Newest first'], ['date', false, 'Oldest first'],
  ['size', true, 'Biggest first'], ['size', false, 'Smallest first'], ['duration', true, 'Longest first'], ['duration', false, 'Shortest first'],
];
const PAGE = 60;
const PREF = 'hcc.vpick';
interface Pref { by: SortBy; desc: boolean; grid: boolean }
const readPref = (): Pref => {
  try { const p = JSON.parse(localStorage.getItem(PREF) || '{}'); return { by: SORTS.some((s) => s[0] === p.by) ? p.by : 'name', desc: !!p.desc, grid: !!p.grid }; }
  catch { return { by: 'name', desc: false, grid: false }; }
};
const leaf = (f: string) => f.split('/').filter(Boolean).pop() || f;
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
function sorter<T extends { name: string; size: number; duration: number; date: number }>(by: SortBy, desc: boolean) {
  const d = desc ? -1 : 1;
  return (a: T, b: T) => (by === 'name' ? d * byName(a.name, b.name) : d * (a[by] - b[by]) || byName(a.name, b.name));
}
const fromMedia = (m: MediaItem): PFile => ({ key: m.key, name: m.name, folder: cleanFolder(m.folder), kind: m.kind, size: m.size || 0, duration: m.duration || 0, date: m.lastModified || m.addedAt || 0, url: m.url, media: m });
const fromImage = (i: ImageItem): PFile => ({ key: i.key, name: i.name, folder: cleanFolder(i.folder), kind: 'photo', size: i.size || 0, duration: 0, date: i.lastModified || i.addedAt || 0, url: i.url, image: i });

/** Full-screen file browser inside the Vault: folders, then the files in them, with search, sort, filters and multi-select. */
export function VaultPicker({ section, realOk, busy, setBusy, onClose }: { section: 1 | 2; realOk: boolean; busy: boolean; setBusy: (v: boolean) => void; onClose: () => void }) {
  const cfg = useSettings();
  const data = useLiveQuery(async () => [
    ...(await db.media.where('private').equals(0).toArray()).map(fromMedia),
    ...(await db.images.toArray()).filter((i) => !i.vault).map(fromImage),
  ], [], null);
  const [pref, setPrefState] = useState<Pref>(readPref);
  const setPref = (p: Partial<Pref>) => setPrefState((old) => { const n = { ...old, ...p }; try { localStorage.setItem(PREF, JSON.stringify(n)); } catch { /* storage unavailable */ } return n; });
  const [type, setType] = useState<Type>('all');
  const [age, setAge] = useState<Age>(0);
  const [text, setText] = useState('');
  const [dir, setDir] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [sorting, setSorting] = useState(false);
  const [preview, setPreview] = useState<PFile | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const box = useRef<HTMLDivElement>(null);
  const rootTop = useRef(0);

  useBackGuard(true, onClose);
  useBackGuard(dir !== null, () => { setDir(null); setText(''); });

  const needle = text.trim().toLowerCase();
  const inRange = useMemo(() => {
    const since = age ? Date.now() - age * 86_400_000 : 0;
    return (data ?? []).filter((f) => !since || f.date >= since);
  }, [data, age]);
  const counts = useMemo(() => ({ all: inRange.length, video: inRange.filter((f) => f.kind === 'video').length, audio: inRange.filter((f) => f.kind === 'audio').length, photo: inRange.filter((f) => f.kind === 'photo').length }), [inRange]);
  const pool = useMemo(() => (type === 'all' ? inRange : inRange.filter((f) => f.kind === type)), [inRange, type]);
  const folders = useMemo(() => {
    const g = new Map<string, PFile[]>();
    for (const f of pool) { const l = g.get(f.folder); if (l) l.push(f); else g.set(f.folder, [f]); }
    const list: PFolder[] = [...g.entries()].map(([path, files]) => ({ path, name: leaf(path), files, size: files.reduce((t, f) => t + f.size, 0), duration: files.reduce((t, f) => t + f.duration, 0), date: files.reduce((t, f) => Math.max(t, f.date), 0) }));
    // pinned folders first (stable sort keeps the chosen order inside both parts)
    return list.sort(sorter<PFolder>(pref.by, pref.desc)).sort((a, b) => Number(isPinned(cfg.library.pinnedFolders, b.path)) - Number(isPinned(cfg.library.pinnedFolders, a.path)));
  }, [pool, pref.by, pref.desc, cfg.library.pinnedFolders]);
  const shownFolders = dir !== null ? [] : needle ? folders.filter((f) => f.path.toLowerCase().includes(needle)) : folders;
  const files = useMemo(() => {
    let l = dir !== null ? pool.filter((f) => f.folder === dir) : needle ? pool : [];
    if (needle) l = l.filter((f) => f.name.toLowerCase().includes(needle));
    return [...l].sort(sorter<PFile>(pref.by, pref.desc));
  }, [pool, dir, needle, pref.by, pref.desc]);

  useEffect(() => { setLimit(PAGE); }, [dir, needle, type, age, pref.by, pref.desc]);
  // the list starts at the top in a folder, and the folder list comes back where it was
  useEffect(() => { if (box.current) box.current.scrollTop = dir === null ? rootTop.current : 0; }, [dir]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current; if (!el) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) setLimit((l) => l + PAGE); }, { root: box.current, rootMargin: '500px' });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, files.length, dir]);

  // selected files that are still outside the Vault (a filter only hides them, it does not unselect them)
  const picked = useMemo(() => (data ?? []).filter((f) => sel.has(f.key)), [data, sel]);
  const pickedSize = picked.reduce((t, f) => t + f.size, 0);
  const kinds = (['video', 'audio', 'photo'] as const).map((k) => { const n = picked.filter((f) => f.kind === k).length; return n ? `${n} ${k === 'audio' ? 'audio' : `${k}${n > 1 ? 's' : ''}`}` : ''; }).filter(Boolean).join(', ');
  const toggle = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const state = (l: PFile[]) => { const n = l.filter((f) => sel.has(f.key)).length; return n === 0 ? 0 : n === l.length ? 2 : 1; };
  const toggleAll = (l: PFile[]) => setSel((s) => { const n = new Set(s); const all = l.every((f) => n.has(f.key)); l.forEach((f) => (all ? n.delete(f.key) : n.add(f.key))); return n; });

  const open = (path: string) => { rootTop.current = box.current?.scrollTop ?? 0; setText(''); setDir(path); };
  // inside a folder there are two Back steps: take the folder one away first, then close
  const leave = async () => { if (dir !== null) { const up = afterPop(); setDir(null); await up; } onClose(); };

  const move = async () => {
    const media = picked.filter((f) => f.media).map((f) => f.key), images = picked.filter((f) => f.image).map((f) => f.key);
    if (!media.length && !images.length) return;
    setBusy(true);
    const msgs: string[] = [];
    try {
      if (player.state.key && media.includes(player.state.key)) player.close();
      let cancelled = false;
      if (media.length) { const m = await addMediaToVault(media, section); if (m) msgs.push(m); else cancelled = true; }
      if (images.length && !cancelled) { const m = await addImagesToVault(images, section); if (m) msgs.push(m); }
    } catch (e) { msgs.push((e as Error).message || 'Moving into the Vault failed'); }
    setBusy(false);
    if (!msgs.length) return; // cancelled at the warning box: the selection stays
    toast(msgs.join(' '), 9000);
    // back to the Vault when something really went in; if nothing did (no space, an error) the selection stays to try again
    const still = (await db.media.where('key').anyOf(media).filter((m) => !m.private).count()) + (await db.images.where('key').anyOf(images).filter((i) => !i.vault).count());
    if (still < media.length + images.length) await leave();
  };

  const tick = (st: number, round = false) => (
    <span className={`grid h-6 w-6 shrink-0 place-items-center border-2 ${round ? 'rounded-full' : 'rounded-md'} ${st ? 'border-primary bg-primary text-white' : 'border-white/60 bg-black/40 text-transparent'}`}>{st === 1 ? <Minus size={14} /> : <Check size={14} />}</span>
  );
  const picture = (f: PFile, cls: string, bare = false) => (f.media
    ? <Thumb m={f.media} bare={bare} className={cls} />
    : <span className={`block overflow-hidden bg-surface2 ${cls}`}>{f.image?.thumb ? <img src={f.image.thumb} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : <span className="grid h-full w-full place-items-center text-muted"><FileImage size={24} /></span>}</span>);
  const sub = (f: PFile) => [fmtSize(f.size), f.duration ? fmtTime(f.duration) : '', f.date ? new Date(f.date).toLocaleDateString() : ''].filter(Boolean).join(' · ');
  const folderSub = (f: PFolder) => `${f.files.length} file${f.files.length > 1 ? 's' : ''} · ${fmtSize(f.size)}`;

  const pinMark = (f: PFolder) => isPinned(cfg.library.pinnedFolders, f.path) && <Pin size={12} aria-label="Pinned" className="mr-1 inline text-secondary" />;

  const folderView = () => (pref.grid ? (
    <div className="grid grid-cols-2 gap-3">
      {shownFolders.map((f) => (
        <div key={f.path} className={`relative overflow-hidden rounded-2xl bg-surface ${state(f.files) ? 'ring-2 ring-primary' : ''}`}>
          <button className="block w-full text-left active:opacity-80" aria-label={`Open folder ${f.name}`} onClick={() => open(f.path)}>
            {picture(f.files[0], 'aspect-[4/3] w-full', true)}
            <span className="block p-2.5"><span className="block truncate text-sm font-semibold">{pinMark(f)}{f.name}</span><span className="block truncate text-[11px] text-muted">{folderSub(f)}</span></span>
          </button>
          <button aria-label={`Select folder ${f.name}`} aria-pressed={state(f.files) === 2} className="absolute left-1 top-1 p-1.5" onClick={() => toggleAll(f.files)}>{tick(state(f.files), true)}</button>
        </div>))}
    </div>
  ) : (
    <div className="flex flex-col gap-2">
      {shownFolders.map((f) => (
        <div key={f.path} className={`flex items-center gap-1 rounded-2xl bg-surface pr-1 ${state(f.files) ? 'ring-2 ring-primary' : ''}`}>
          <button className="flex min-w-0 flex-1 items-center gap-3 p-2.5 text-left active:opacity-80" aria-label={`Open folder ${f.name}`} onClick={() => open(f.path)}>
            <span className="relative h-12 w-14 shrink-0 overflow-hidden rounded-xl">{picture(f.files[0], 'h-full w-full', true)}<span className="absolute bottom-0 left-0 rounded-tr-lg bg-black/70 p-1 text-secondary"><Folder size={12} /></span></span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{pinMark(f)}{f.name}</span><span className="block truncate text-[11px] text-muted">{folderSub(f)}</span><span className="block truncate text-[10px] text-muted/70">{f.path}</span></span>
            <ChevronRight size={16} className="shrink-0 text-muted" />
          </button>
          <button aria-label={`Select folder ${f.name}`} aria-pressed={state(f.files) === 2} className="p-2.5" onClick={() => toggleAll(f.files)}>{tick(state(f.files))}</button>
        </div>))}
    </div>
  ));

  const shown = files.slice(0, limit);
  const fileView = () => (pref.grid ? (
    <div className="grid grid-cols-3 gap-2">
      {shown.map((f) => (
        <div key={f.key} className={`relative min-w-0 overflow-hidden rounded-xl bg-surface ${sel.has(f.key) ? 'ring-2 ring-primary' : ''}`}>
          <button className="block w-full text-left" aria-label={`Select ${f.name}`} aria-pressed={sel.has(f.key)} onClick={() => toggle(f.key)}>
            {picture(f, 'aspect-square w-full')}
            <span className="block truncate px-1.5 pt-1 text-[11px]">{f.name}</span><span className="block truncate px-1.5 pb-1 text-[10px] text-muted">{fmtSize(f.size)}</span>
          </button>
          <span className="pointer-events-none absolute left-1.5 top-1.5">{tick(sel.has(f.key) ? 2 : 0, true)}</span>
          {f.url && <button aria-label={`Preview ${f.name}`} className="absolute right-1 top-1 rounded-full bg-black/65 p-1.5" onClick={() => setPreview(f)}><Eye size={14} /></button>}
        </div>))}
    </div>
  ) : (
    <div className="flex flex-col gap-1.5">
      {shown.map((f) => (
        <div key={f.key} className={`flex items-center gap-1 rounded-2xl bg-surface pr-1 ${sel.has(f.key) ? 'ring-2 ring-primary' : ''}`}>
          <button className="flex min-w-0 flex-1 items-center gap-3 p-2 text-left active:opacity-80" aria-label={`Select ${f.name}`} aria-pressed={sel.has(f.key)} onClick={() => toggle(f.key)}>
            {tick(sel.has(f.key) ? 2 : 0)}
            {picture(f, 'h-12 w-16 shrink-0 rounded-lg', true)}
            <span className="min-w-0 flex-1"><span className="block truncate text-sm">{f.name}</span><span className="block truncate text-[11px] text-muted">{sub(f)}</span>{dir === null && <span className="block truncate text-[10px] text-muted/70">{f.folder}</span>}</span>
          </button>
          {f.url && <button aria-label={`Preview ${f.name}`} className="p-2.5 text-muted" onClick={() => setPreview(f)}><Eye size={18} /></button>}
        </div>))}
    </div>
  ));

  const sortName = SORTS.find((s) => s[0] === pref.by && s[1] === pref.desc)?.[2] ?? '';
  const nothing = data !== null && !shownFolders.length && !files.length;
  return (
    <div className="safe-t fixed inset-0 z-[85] flex flex-col bg-bg" role="dialog" aria-label="Add files to Vault">
      <header className="flex items-center gap-2 px-3 pb-2 pt-3">
        <button aria-label={dir === null ? 'Close file browser' : 'Back to folders'} className="rounded-full bg-surface p-2 active:scale-90" onClick={() => { if (dir === null) onClose(); else { setDir(null); setText(''); } }}><ChevronLeft size={20} /></button>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] font-bold">{dir === null ? 'Add to Vault' : leaf(dir)}</h2>
          <p className="truncate text-[11px] text-muted">{dir === null ? `${shownFolders.length} folder(s) · ${pool.length} file(s)` : dir}</p>
        </div>
        {dir !== null && (isPinned(cfg.library.pinnedFolders, dir)
          ? <button aria-label="Unpin folder" aria-pressed className="rounded-full bg-primary/30 p-2 text-secondary" onClick={() => togglePin(dir)}><PinOff size={18} /></button>
          : <button aria-label="Pin folder to top" aria-pressed={false} className="rounded-full bg-surface p-2" onClick={() => { togglePin(dir); toast('Folder pinned: it stays first in this list'); }}><Pin size={18} /></button>)}
        <button aria-label="Sort" className="rounded-full bg-surface p-2" onClick={() => setSorting(true)}><ArrowDownUp size={18} /></button>
        <button aria-label={pref.grid ? 'List view' : 'Grid view'} className="rounded-full bg-surface p-2" onClick={() => setPref({ grid: !pref.grid })}>{pref.grid ? <List size={18} /> : <Grid2X2 size={18} />}</button>
      </header>
      <div className="px-3">
        <div className="flex items-center gap-2 rounded-xl bg-surface2 px-3">
          <Search size={16} className="shrink-0 text-muted" />
          <input className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none" placeholder={dir === null ? 'Search all files and folders' : 'Search in this folder'} value={text} onChange={(e) => setText(e.target.value)} />
          {text && <button aria-label="Clear search" onClick={() => setText('')}><X size={16} className="text-muted" /></button>}
        </div>
        <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto">{TYPES.map(([v, l]) => <button key={v} aria-pressed={type === v} className={`chip shrink-0 ${type === v ? 'chip-on' : ''}`} onClick={() => setType(v)}>{l} <span className="opacity-60">{counts[v]}</span></button>)}</div>
        <div className="no-scrollbar mb-2 mt-1.5 flex items-center gap-1.5 overflow-x-auto">
          {AGES.map(([v, l]) => <button key={v} aria-pressed={age === v} className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] ${age === v ? 'bg-primary/30 text-white ring-1 ring-primary' : 'bg-surface text-muted'}`} onClick={() => setAge(v)}>{l}</button>)}
          <span className="ml-auto shrink-0 pl-2 text-[11px] text-muted">{sortName}</span>
        </div>
      </div>

      <div ref={box} className="flex-1 overflow-y-auto px-3 pb-4">
        {data === null ? <p className="py-8 text-center text-sm text-muted">Loading…</p> : <>
          {nothing && <Empty icon={<Music size={40} />} text={data.length === 0 ? 'Nothing to add. Scan the device or add folders first.' : needle ? 'No file or folder matches this search.' : 'Nothing here for these filters.'} />}
          {dir !== null && files.length > 0 && <button className="mb-2 flex w-full items-center justify-between rounded-xl bg-surface2 px-3 py-2 text-sm" aria-label="Select all in this list" onClick={() => toggleAll(files)}><span>{state(files) === 2 ? 'Unselect all' : 'Select all'} ({files.length})</span>{tick(state(files))}</button>}
          {shownFolders.length > 0 && <>{needle && <p className="mb-1.5 px-1 text-xs font-semibold uppercase tracking-wide text-muted">Folders</p>}{folderView()}</>}
          {files.length > 0 && <>{dir === null && <div className="mb-1.5 mt-3 flex items-center justify-between px-1"><p className="text-xs font-semibold uppercase tracking-wide text-muted">Files ({files.length})</p><button className="text-xs text-secondary" onClick={() => toggleAll(files)}>{state(files) === 2 ? 'Unselect these' : 'Select these'}</button></div>}{fileView()}</>}
          {files.length > shown.length && <div ref={end} className="py-3 text-center text-xs text-muted">{shown.length} of {files.length}</div>}
        </>}
      </div>

      <div className="safe-b border-t border-white/10 bg-surface px-3 pb-2 pt-2">
        {realOk ? <div className="-mx-3 -my-1"><ToggleRow title="Also remove from Gallery" sub={cfg.security.vaultHide ? 'Android asks once to delete the originals' : 'Off: originals stay visible to other apps'} checked={cfg.security.vaultHide} onChange={(v) => patchSettings({ security: { vaultHide: v } })} /></div>
          : <p className="text-[11px] text-amber-300">Real removal needs the Android app (Android 11 or newer): files are only hidden inside this app here.</p>}
        <div className="my-1.5 flex items-center justify-between text-xs">
          <span className="min-w-0 truncate text-muted">{picked.length ? `${picked.length} selected (${kinds}) · ${fmtSize(pickedSize)}` : 'Tick folders or files'}</span>
          {picked.length > 0 && <button className="shrink-0 pl-3 text-secondary" onClick={() => setSel(new Set())}>Clear</button>}
        </div>
        <button className="btn btn-primary w-full" disabled={!picked.length || busy} onClick={() => void move()}><Lock size={16} />{busy ? 'Moving…' : picked.length ? `Move ${picked.length} file${picked.length > 1 ? 's' : ''} to Vault` : 'Select files'}</button>
      </div>

      <Sheet open={sorting} onClose={() => setSorting(false)} title="Sort by">
        <div className="card divide-y divide-white/5 overflow-hidden">
          {SORTS.map(([by, desc, l]) => <Row key={l} title={l} right={pref.by === by && pref.desc === desc ? <Check size={16} className="text-secondary" /> : undefined} onClick={() => { setPref({ by, desc }); setSorting(false); }} />)}
        </div>
      </Sheet>
      {preview && <Preview f={preview} picked={sel.has(preview.key)} onToggle={() => toggle(preview.key)} onClose={() => setPreview(null)} />}
    </div>
  );
}

/** A quick look at one file so it can be recognised, without leaving the Vault. */
function Preview({ f, picked, onToggle, onClose }: { f: PFile; picked: boolean; onToggle: () => void; onClose: () => void }) {
  const [bad, setBad] = useState(false);
  useBackGuard(true, onClose);
  return (
    <div className="safe-t safe-b fixed inset-0 z-[88] flex flex-col bg-black" role="dialog" aria-label="Preview">
      <div className="flex items-center gap-2 p-3">
        <button aria-label="Close preview" className="rounded-full bg-white/10 p-2" onClick={onClose}><X size={18} /></button>
        <div className="min-w-0 flex-1"><div className="truncate text-sm">{f.name}</div><div className="truncate text-[11px] text-white/60">{fmtSize(f.size)} · {f.folder}</div></div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        {bad ? <p className="max-w-xs text-center text-sm text-white/70">This file cannot be previewed here. It can still be moved to the Vault.</p>
          : f.kind === 'photo' ? <img src={f.url} alt={f.name} className="max-h-full max-w-full object-contain" onError={() => setBad(true)} />
          : f.kind === 'video' ? <video src={f.url} controls autoPlay playsInline className="max-h-full max-w-full" onError={() => setBad(true)} />
          : <audio src={f.url} controls autoPlay onError={() => setBad(true)} />}
      </div>
      <div className="p-3"><button className={`btn w-full ${picked ? 'btn-ghost' : 'btn-primary'}`} onClick={() => { onToggle(); onClose(); }}>{picked ? 'Unselect this file' : 'Select this file'}</button></div>
    </div>
  );
}
