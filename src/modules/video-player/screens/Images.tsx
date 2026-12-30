import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownUp, CheckSquare, ChevronLeft, ChevronRight, EyeOff, FolderInput, Grid3X3, Heart, Layers, Pause, Play, Image as ImageIcon, Info, LayoutGrid, List, Pencil, RefreshCw, Search as SearchIcon, Trash2, X, ExternalLink, Share2, RotateCw, Folders, Lock, Unlock } from 'lucide-react';
import { db } from '../db';
import { Empty, Row, Screen, Sheet } from '../ui/ui';
import { nav, replace, useBackGuard, useKept, useRoute } from '../lib/router';
import { useSecurity } from '../lib/security';
import { fmtSize } from '../lib/util';
import { toast } from '../lib/toast';
import { Capacitor } from '@capacitor/core';
import { canShare, requestShare } from '../lib/share';
import { CollectionPicker } from '../ui/SelectionTools';
import { deleteVaultImages, takeImagesOut } from '../lib/vaultMove';
import { moveToVault } from '../lib/toVault';
import { MoreButton, openItemMenu } from '../ui/ItemMenu';
import { dupGroups, HIDDEN_KEY, IMG_FILTERS, hiddenAlbums, matchFilter, moveImages, openImageExternal, renameImage, scanImages, setHiddenAlbums, trashImages, type ImgFilter } from '../lib/images';
import type { ImageItem } from '../types';

type Sort = 'date' | 'name' | 'size' | 'res';
const SORTS: [Sort, string][] = [['date', 'Newest first'], ['name', 'Name A-Z'], ['size', 'Biggest first'], ['res', 'Highest resolution']];
type GroupBy = 'none' | 'folder' | 'date' | 'res' | 'size' | 'format' | 'orient' | 'fav';
const GROUPS: [GroupBy, string, string][] = [['none', 'No grouping', 'Plain list'], ['folder', 'Folder / Album', 'Same folders as on your phone'], ['date', 'Date', 'Today, last 7 days, last 30 days, this year, older'], ['res', 'Resolution', '12 MP+, 8 MP+, Full HD, HD, small'], ['size', 'File size', 'Small to very large'], ['format', 'Format', 'JPG, PNG, GIF, WebP and so on'], ['orient', 'Orientation', 'Portrait, landscape, square'], ['fav', 'Favorites', 'Favorites and the rest']];
interface PGroup { key: string; title: string; items: ImageItem[] }
function makeGroups(list: ImageItem[], by: GroupBy): PGroup[] {
  const now = Date.now(), day = 86400_000, yr = new Date().getFullYear();
  const order: string[] = [];
  const m = new Map<string, PGroup>();
  const bucket = (i: ImageItem): [string, string] => {
    const ts = i.lastModified || i.addedAt, r = (i.width * i.height) / 1e6;
    switch (by) {
      case 'folder': return [i.folder, i.folder.split('/').filter(Boolean).pop() || i.folder];
      case 'date': return now - ts < day ? ['0', 'Today'] : now - ts < 7 * day ? ['1', 'Last 7 days'] : now - ts < 30 * day ? ['2', 'Last 30 days'] : new Date(ts).getFullYear() === yr ? ['3', 'This year'] : ['4', 'Older'];
      case 'res': return r >= 12 ? ['0', '12 MP and up'] : r >= 8 ? ['1', '8 to 12 MP'] : r >= 2 ? ['2', 'Full HD (2 to 8 MP)'] : r >= 0.9 ? ['3', 'HD'] : ['4', 'Small'];
      case 'size': return i.size >= 10e6 ? ['0', 'Very large (10 MB+)'] : i.size >= 5e6 ? ['1', 'Large (5 to 10 MB)'] : i.size >= 1e6 ? ['2', 'Medium (1 to 5 MB)'] : ['3', 'Small (under 1 MB)'];
      case 'format': return [i.ext || 'other', (i.ext || 'other').toUpperCase()];
      case 'orient': return i.height > i.width * 1.05 ? ['0', 'Portrait'] : i.width > i.height * 1.05 ? ['1', 'Landscape'] : ['2', 'Square'];
      case 'fav': return i.favorite ? ['0', 'Favorites'] : ['1', 'Other photos'];
      default: return ['', ''];
    }
  };
  for (const i of list) { const [k, t] = bucket(i); let g = m.get(k); if (!g) { g = { key: k, title: t, items: [] }; m.set(k, g); order.push(k); } g.items.push(i); }
  const fixed = by === 'date' || by === 'res' || by === 'size' || by === 'orient' || by === 'fav';
  return [...m.values()].sort((a, b) => (fixed ? a.key.localeCompare(b.key) : b.items.length - a.items.length));
}
const when = (t: number) => (t ? new Date(t).toLocaleString() : '-');
const mp = (i: ImageItem) => (i.width * i.height) / 1e6;

/** Photos section: own library with filters (like the video one), albums, multi-select, viewer. */
export function Images() {
  const vaultMode = useRoute().query.get('vault') === '1';
  const sec = useSecurity();
  const all = useLiveQuery(async () => (await db.images.toArray()).filter((i) => (vaultMode ? i.vault === sec.section : !i.vault)), [vaultMode, sec.section], [] as ImageItem[]);
  useEffect(() => { if (vaultMode && !sec.privateUnlocked) replace('/private'); }, [vaultMode, sec.privateUnlocked]);
  const [view, setView] = useKept<'grid' | 'list' | 'cards'>('img.view', 'grid');
  const [group, setGroup] = useKept<GroupBy>('img.group', 'none');
  const [filter, setFilter] = useKept<ImgFilter>('img.filter', 'all');
  const [sort, setSort] = useKept<Sort>('img.sort', 'date');
  const [text, setText] = useKept('img.q', '');
  const [openG, setOpenG] = useKept('img.og', '');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [selGroups, setSelAlbums] = useState<Set<string>>(new Set());
  const [sheet, setSheet] = useState<'sort' | 'group' | 'move' | 'info' | 'rename' | null>(null);
  const [viewer, setViewer] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [hidden, setHidden] = useState<string[]>(hiddenAlbums);
  const native = Capacitor.isNativePlatform();
  const fromSearch = useRoute().query.get('q');
  useEffect(() => { if (fromSearch) { setText(fromSearch); setFilter('all'); setOpenG(''); } }, [fromSearch]); // eslint-disable-line react-hooks/exhaustive-deps
  const selecting = pick || sel.size > 0 || selGroups.size > 0;
  const clear = () => { setSel(new Set()); setSelAlbums(new Set()); setPick(false); };
  useBackGuard(selecting && viewer === null && !sheet, clear);

  const refresh = async (interactive: boolean) => {
    setBusy(true);
    const r = await scanImages(interactive);
    setBusy(false);
    if (!r) { if (interactive) toast(native ? 'Photo permission not granted' : 'Photos are read from the phone gallery in the Android app'); return; }
    if (interactive) toast(`${r.total} photos${r.added ? `, ${r.added} new` : ''}`);
  };
  useEffect(() => { if (native) void refresh(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const visible = useMemo(() => all.filter((i) => vaultMode || showHidden || !hidden.includes(i.folder)), [all, hidden, showHidden, vaultMode]);
  const dupSet = useMemo(() => new Set(dupGroups(visible).flat().map((i) => i.key)), [visible]);
  const base = useMemo(() => {
    const t = text.toLowerCase().split(/\s+/).filter(Boolean);
    const now = Date.now();
    const r = visible.filter((i) => matchFilter(i, filter, now, dupSet) && t.every((w) => i.name.toLowerCase().includes(w) || i.folder.toLowerCase().includes(w)));
    const by: Record<Sort, (a: ImageItem, b: ImageItem) => number> = {
      date: (a, b) => (b.lastModified || b.addedAt) - (a.lastModified || a.addedAt), name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
      size: (a, b) => b.size - a.size, res: (a, b) => mp(b) - mp(a),
    };
    return r.sort(by[sort]);
  }, [visible, filter, sort, text, dupSet]);
  const counts = useMemo(() => { const now = Date.now(); const c = new Map<ImgFilter, number>(); IMG_FILTERS.forEach(([f]) => c.set(f, visible.filter((i) => matchFilter(i, f, now, dupSet)).length)); return c; }, [visible, dupSet]);
  const groups = useMemo(() => (group === 'none' ? [] : makeGroups(base, group)), [base, group]);
  const og = openG ? groups.find((g) => g.key === openG) : undefined;
  const list = og ? og.items : base;
  const showGroups = group !== 'none' && !og;

  const selKeys = useMemo(() => {
    const k = new Set(sel);
    if (selGroups.size) groups.forEach((g) => { if (selGroups.has(g.key)) g.items.forEach((i) => k.add(i.key)); });
    return [...k];
  }, [sel, selGroups, groups]);
  const selItems = useMemo(() => { const m = new Map(all.map((i) => [i.key, i])); return selKeys.map((k) => m.get(k)).filter(Boolean) as ImageItem[]; }, [selKeys, all]);

  const press = useRef<{ t: ReturnType<typeof setTimeout> | null; fired: boolean }>({ t: null, fired: false });
  const bind = (toggle: () => void, open: () => void) => ({
    onPointerDown: () => { press.current.fired = false; press.current.t = setTimeout(() => { press.current.fired = true; toggle(); }, 450); },
    onPointerUp: () => { if (press.current.t) clearTimeout(press.current.t); },
    onPointerLeave: () => { if (press.current.t) clearTimeout(press.current.t); },
    onPointerMove: () => { /* scrolling cancels below */ },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClick: () => { if (press.current.fired) return; if (selecting) toggle(); else open(); },
  });
  const togglePhoto = (k: string) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const toggleAlbum = (a: string) => setSelAlbums((s) => { const n = new Set(s); if (n.has(a)) n.delete(a); else n.add(a); return n; });

  const doTrash = async () => {
    if (!selKeys.length || !confirm(`Move ${selKeys.length} photo(s) from your phone to the Trash? Android will ask you to confirm. They stay restorable for about 30 days.`)) return;
    try { if (await trashImages(selKeys)) { toast('Moved to Trash'); clear(); } else toast('Cancelled'); } catch (e) { toast((e as Error).message); }
  };
  const doVaultDelete = async () => {
    if (!selKeys.length || !confirm(`Delete ${selKeys.length} photo(s) from the Vault for good? They are erased and cannot be recovered.`)) return;
    await deleteVaultImages(selKeys); toast('Deleted from the Vault'); clear();
  };
  const [colOpen, setColOpen] = useState(false);
  const doFav = async () => {
    const on = selItems.some((i) => !i.favorite);
    await db.images.where('key').anyOf(selKeys).modify({ favorite: on ? 1 : 0 });
    toast(on ? 'Added to favorites' : 'Removed from favorites'); clear();
  };
  const doHide = () => { const n = [...new Set([...hidden, ...selGroups])]; setHiddenAlbums(n); setHidden(n); setOpenG(''); clear(); toast('Album hidden (Show hidden albums brings it back)'); };

  const viewIcon = (v: typeof view, I: typeof Grid3X3, label: string) => <button aria-label={label} onClick={() => setView(v)} className={`rounded-lg p-1.5 ${view === v ? 'bg-primary text-white' : 'text-muted'}`}><I size={18} /></button>;
  const cell = (i: ImageItem, idx: number) => {
    const on = sel.has(i.key);
    const b = bind(() => togglePhoto(i.key), () => setViewer(idx));
    const more = !selecting && !vaultMode;
    const menu = () => openItemMenu({
      kind: 'Photo', name: i.name, sub: `${i.width}x${i.height} · ${fmtSize(i.size)} · ${i.folder}`, images: [i.key],
      open: { label: 'Open', run: () => setViewer(idx) }, select: () => togglePhoto(i.key),
    });
    const check = selecting && <span className={`absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full border text-[11px] ${on ? 'border-primary bg-primary text-white' : 'border-white/70 bg-black/40'}`}>{on ? '✓' : ''}</span>;
    if (view === 'list') return (
      <div key={i.key} {...b} className={`flex items-center gap-3 rounded-xl p-2 ${on ? 'bg-primary/20' : 'active:bg-white/5'}`}>
        <img src={i.thumb} loading="lazy" decoding="async" alt="" className="h-14 w-14 shrink-0 rounded-lg bg-surface2 object-cover" />
        <div className="min-w-0 flex-1"><div className="truncate text-sm">{i.name}</div><div className="truncate text-xs text-muted">{i.width}x{i.height} · {fmtSize(i.size)} · {i.folder}</div></div>
        {!!i.favorite && <Heart size={14} className="fill-red-400 text-red-400" />}{selecting && <span className={on ? 'text-primary' : 'text-muted'}>{on ? '✓' : '○'}</span>}
        {more && <MoreButton name={i.name} onClick={menu} className="shrink-0 p-2 text-muted" />}
      </div>);
    return (
      <div key={i.key} {...b} className={`relative overflow-hidden bg-surface2 ${view === 'cards' ? 'rounded-2xl' : 'rounded-md'} ${on ? 'ring-2 ring-primary' : ''}`}>
        <img src={i.thumb} loading="lazy" decoding="async" alt={i.name} className={`w-full object-cover ${view === 'cards' ? 'aspect-[4/5]' : 'aspect-square'}`} />
        {view === 'cards' && <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 pt-6 text-xs"><div className="truncate">{i.name}</div><div className="text-[10px] text-white/70">{i.width}x{i.height} · {fmtSize(i.size)}</div></div>}
        {!!i.favorite && <Heart size={13} className="absolute left-1.5 top-1.5 fill-red-400 text-red-400" />}{check}
        {more && <MoreButton name={i.name} onClick={menu} size={15} className={`absolute right-1 rounded-full bg-black/60 p-1.5 ${view === 'cards' ? 'top-1' : 'bottom-1'}`} />}
      </div>);
  };

  const body = () => {
    if (!all.length) return <Empty icon={<ImageIcon />} text={native ? (busy ? 'Reading your gallery…' : 'No photos yet. Allow photo access and scan.') : 'Photos are read from the phone gallery, so this section works in the Android app. A browser cannot scan the gallery.'} action={native ? <button className="btn btn-primary" onClick={() => refresh(true)}>Scan photos</button> : undefined} />;
    if (showGroups) return (
      <div className="grid grid-cols-2 gap-3">{groups.map((a) => {
        const on = selGroups.has(a.key); const b = bind(() => toggleAlbum(a.key), () => setOpenG(a.key));
        return (
          <div key={a.key} {...b} className={`relative overflow-hidden rounded-2xl bg-surface2 ${on ? 'ring-2 ring-primary' : ''}`}>
            <div className="grid aspect-square grid-cols-2 grid-rows-2 gap-0.5">{[0, 1, 2, 3].map((n) => a.items[n] ? <img key={n} src={a.items[n].thumb} loading="lazy" alt="" className="h-full w-full object-cover" /> : <div key={n} className="bg-black/20" />)}</div>
            {!vaultMode && !selecting && canShare() && <button type="button" aria-label={`Share album ${a.title}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); void requestShare(a.items.map((i) => i.key)); }} className="absolute right-12 top-2 rounded-full bg-black/65 p-2 backdrop-blur"><Share2 size={15} /></button>}
            {!vaultMode && !selecting && <MoreButton name={a.title} size={15} className="absolute right-2 top-2 rounded-full bg-black/65 p-2 backdrop-blur" onClick={() => openItemMenu({
              kind: 'Album', name: a.title, sub: `${a.items.length} photos · ${fmtSize(a.items.reduce((t, x) => t + x.size, 0))}`, images: a.items.map((i) => i.key),
              open: { label: 'Open album', run: () => setOpenG(a.key) }, select: () => toggleAlbum(a.key),
            })} />}
            <div className="p-2"><div className="truncate text-sm font-medium">{a.title}</div><div className="text-xs text-muted">{a.items.length} photos · {fmtSize(a.items.reduce((t, x) => t + x.size, 0))}</div></div>
            <button type="button" aria-label={on ? `Deselect ${a.title}` : `Select ${a.title}`} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); toggleAlbum(a.key); }} className={`absolute left-2 top-2 flex h-7 w-7 items-center justify-center rounded-full border text-xs font-bold ${on ? 'border-primary bg-primary text-white' : 'border-white/70 bg-black/50 text-transparent'}`}>✓</button>
          </div>);
      })}</div>);
    if (!list.length) return <Empty icon={<SearchIcon />} text="No photos match this filter." action={<button className="btn btn-ghost" onClick={() => { setFilter('all'); setText(''); setOpenG(''); }}>Clear filters</button>} />;
    return <div className={view === 'list' ? 'space-y-1' : view === 'cards' ? 'grid grid-cols-2 gap-3' : 'grid grid-cols-3 gap-1'}>{list.map(cell)}</div>;
  };

  return (
    <Screen title={og ? og.title : vaultMode ? 'Vault photos' : 'Photos'} actions={<div className="flex items-center gap-0.5">{viewIcon('grid', Grid3X3, 'Grid view')}{viewIcon('list', List, 'List view')}{viewIcon('cards', LayoutGrid, 'Cards view')}
      {native && <button aria-label="Scan photos" onClick={() => refresh(true)} className="rounded-lg p-1.5 text-muted"><RefreshCw size={18} className={busy ? 'animate-spin' : ''} /></button>}</div>}>
      <div className="mb-2 flex gap-2">
        <div className="flex flex-1 items-center gap-2 rounded-xl bg-surface2 px-3"><SearchIcon size={16} className="text-muted" /><input className="h-10 flex-1 bg-transparent text-sm outline-none" placeholder="Search photos or albums" value={text} onChange={(e) => setText(e.target.value)} /></div>
        <button aria-label="Group by" className={`rounded-xl px-3 ${group !== 'none' ? 'bg-primary text-white' : 'bg-surface2'}`} onClick={() => setSheet('group')}><Layers size={18} /></button>
        <button aria-label="Sort" className="rounded-xl bg-surface2 px-3" onClick={() => setSheet('sort')}><ArrowDownUp size={18} /></button>
        <button aria-label="Select" className={`rounded-xl px-3 ${pick ? 'bg-primary text-white' : 'bg-surface2'}`} onClick={() => setPick((v) => !v)}><CheckSquare size={18} /></button>
      </div>
      {og && <div className="mb-2 flex items-center justify-between">
        <button className="flex items-center gap-1 text-xs text-primary" onClick={() => setOpenG('')}><ChevronLeft size={14} />All groups</button>
        {!vaultMode && !selecting && <span className="flex gap-2">
          {canShare() && <button className="chip" onClick={() => void requestShare(og.items.map((i) => i.key))}><Share2 size={14} />Share all ({og.items.length})</button>}
          <button className="chip" onClick={() => void moveToVault({ images: og.items.map((i) => i.key) })}><Lock size={14} />All to Vault</button>
        </span>}
      </div>}
      {filter === 'dup' && base.length > 0 && <div className="mb-3 flex items-center gap-2 rounded-xl bg-surface p-3 text-xs"><span className="flex-1">{dupGroups(visible).length} sets of look-alike photos (same size and pixels). Keep one of each, then trash the rest.</span><button className="btn btn-primary !px-3 !py-1.5 text-xs" onClick={() => { const extra = dupGroups(visible).flatMap((g) => [...g].sort((a, b) => (a.lastModified || a.addedAt) - (b.lastModified || b.addedAt)).slice(1)); setPick(true); setSel(new Set(extra.map((x) => x.key))); toast(`${extra.length} extra copies selected (the oldest of each set is kept)`); }}>Select extra copies</button></div>}
      {<div className="no-scrollbar mb-3 flex gap-2 overflow-x-auto">{IMG_FILTERS.filter(([f]) => f === 'all' || (counts.get(f) ?? 0) > 0 || f === filter).map(([f, l]) => <button key={f} onClick={() => setFilter(f)} className={`shrink-0 rounded-full px-3 py-1.5 text-xs ${filter === f ? 'bg-primary text-white' : 'bg-surface2 text-muted'}`}>{l}{f !== 'all' && <span className="ml-1 opacity-70">{counts.get(f)}</span>}</button>)}</div>}
      {all.length > 0 && <div className="mb-2 flex items-center justify-between text-xs text-muted"><span>{showGroups ? `${groups.length} groups · ${base.length} photos` : `${list.length} photos · ${fmtSize(list.reduce((s, x) => s + x.size, 0))}`}</span>
        {(() => { try { return (JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]') as string[]).length > 0; } catch { return false; } })() && <button className="underline" onClick={() => setShowHidden((v) => !v)}>{showHidden ? 'Hide hidden albums' : 'Show hidden albums'}</button>}</div>}
      <div className={selecting ? 'pb-24' : ''}>{body()}</div>

      {selecting && <div className="fixed inset-x-0 bottom-0 z-[60] border-t border-white/10 bg-surface/95 p-2 backdrop-blur safe-b">
        <div className="mb-1 flex items-center justify-between px-2 text-xs"><span>{selKeys.length} photo(s){selGroups.size ? ` · ${selGroups.size} group(s)` : ''}</span><span className="flex items-center gap-3"><button className="underline" onClick={() => { if (showGroups) setSelAlbums(new Set(groups.map((a) => a.key))); else setSel(new Set(list.map((i) => i.key))); }}>Select all</button><button onClick={clear} aria-label="Cancel selection"><X size={16} /></button></span></div>
        <div className="no-scrollbar flex gap-1 overflow-x-auto">
          {!selKeys.length && <span className="px-2 py-2 text-xs text-muted">Tap photos or albums to select them</span>}
          {selKeys.length > 0 && [
            vaultMode
              ? [<Unlock size={18} />, 'Move out', async () => { toast(await takeImagesOut(selKeys), 6000); clear(); }, true]
              : [<Lock size={18} />, 'Vault', async () => { if (await moveToVault({ images: selKeys })) clear(); }, true],
            [<Heart size={18} />, 'Favorite', doFav, true],
            [<Info size={18} />, 'Info', () => setSheet('info'), true],
            [<FolderInput size={18} />, 'Move', () => setSheet('move'), native && !vaultMode],
            [<Pencil size={18} />, 'Rename', () => setSheet('rename'), native && !vaultMode && selKeys.length === 1],
            [<ExternalLink size={18} />, 'Open with', () => { void openImageExternal(selKeys[0]).catch((e) => toast((e as Error).message)); }, native && !vaultMode && selKeys.length === 1],
            ...(vaultMode ? [] : [[<Folders size={18} />, 'Collection', () => setColOpen(true), true]]),
            [<Share2 size={18} />, 'Share', () => { void requestShare(selKeys, 'Share', vaultMode); }, canShare()],
            [<EyeOff size={18} />, 'Hide album', doHide, selGroups.size > 0 && group === 'folder'],
            [<Trash2 size={18} className="text-red-400" />, vaultMode ? 'Delete' : 'Trash', vaultMode ? doVaultDelete : doTrash, vaultMode || native],
          ].filter((x) => x[3]).map((x, n) => <button key={n} onClick={x[2] as () => void} className="flex min-w-16 shrink-0 flex-col items-center gap-0.5 rounded-xl px-3 py-1.5 text-[11px] active:bg-white/10">{x[0] as React.ReactNode}{x[1] as string}</button>)}
        </div>
      </div>}

      <Sheet open={sheet === 'sort'} onClose={() => setSheet(null)} title="Sort photos">
        {SORTS.map(([v, l]) => <Row key={v} title={l} right={sort === v ? <span className="text-primary">✓</span> : undefined} onClick={() => { setSort(v); setSheet(null); }} />)}
      </Sheet>
      <Sheet open={sheet === 'group'} onClose={() => setSheet(null)} title="Group by">
        {GROUPS.map(([v, l, d]) => <Row key={v} title={l} sub={d} right={group === v ? <span className="text-primary">✓</span> : undefined} onClick={() => { setGroup(v); setOpenG(''); clear(); setSheet(null); }} />)}
      </Sheet>
      <CollectionPicker open={colOpen} onClose={() => { setColOpen(false); clear(); }} keys={selKeys} />
      <Sheet open={sheet === 'info'} onClose={() => setSheet(null)} title="Photo information">
        {selItems.length === 1 ? (() => { const i = selItems[0]; return <>{[['Name', i.name], ['Album', i.folder], ['Size', fmtSize(i.size)], ['Resolution', `${i.width} x ${i.height} (${mp(i).toFixed(1)} MP)`], ['Type', i.mime], ['Modified', when(i.lastModified)], ['Added', when(i.addedAt)]].map(([a, b]) => <Row key={a} title={a} right={<span className="max-w-[60%] truncate text-xs text-muted">{b}</span>} />)}</>; })() : <>
          <Row title="Photos" right={<span>{selItems.length}</span>} /><Row title="Total size" right={<span>{fmtSize(selItems.reduce((s, x) => s + x.size, 0))}</span>} />
          <Row title="Albums" right={<span>{new Set(selItems.map((i) => i.folder)).size}</span>} />
          <Row title="Biggest" right={<span className="max-w-[60%] truncate text-xs text-muted">{selItems.slice().sort((a, b) => b.size - a.size)[0]?.name} · {fmtSize(Math.max(0, ...selItems.map((i) => i.size)))}</span>} />
          <Row title="Largest resolution" right={<span className="text-xs text-muted">{Math.max(0, ...selItems.map(mp)).toFixed(1)} MP</span>} />
          <Row title="Date range" right={<span className="text-xs text-muted">{when(Math.min(...selItems.map((i) => i.lastModified || i.addedAt)))} to {when(Math.max(...selItems.map((i) => i.lastModified || i.addedAt)))}</span>} /></>}
      </Sheet>
      <MoveImages open={sheet === 'move'} onClose={() => setSheet(null)} keys={selKeys} onDone={() => { setSheet(null); clear(); }} />
      <RenameImage open={sheet === 'rename'} onClose={() => setSheet(null)} item={selItems[0]} onDone={() => { setSheet(null); clear(); }} />
      {viewer !== null && list[viewer] && <Viewer list={list} start={viewer} onClose={() => setViewer(null)} vault={vaultMode} />}
    </Screen>
  );
}

function MoveImages({ open, onClose, keys, onDone }: { open: boolean; onClose: () => void; keys: string[]; onDone: () => void }) {
  const [root, setRoot] = useState('Pictures/');
  const [sub, setSub] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open={open} onClose={onClose} title={`Move ${keys.length} photo(s)`}>
      <p className="mb-2 text-xs text-muted">Android only allows Pictures, DCIM or Download for photos. The real files are moved; the system asks you to confirm.</p>
      <div className="mb-2 flex gap-2">{['Pictures/', 'DCIM/', 'Download/'].map((r) => <button key={r} onClick={() => setRoot(r)} className={`rounded-full px-3 py-1.5 text-xs ${root === r ? 'bg-primary text-white' : 'bg-surface2 text-muted'}`}>{r}</button>)}</div>
      <input className="input mb-3" placeholder="Sub-folder (optional, created if missing)" value={sub} onChange={(e) => setSub(e.target.value)} />
      <button disabled={busy} className="btn btn-primary w-full" onClick={async () => {
        setBusy(true);
        try { const n = await moveImages(keys, root + sub.trim().replace(/^\/+|\/+$/g, '')); toast(`${n} moved`); onDone(); } catch (e) { toast((e as Error).message); } finally { setBusy(false); }
      }}>Move here</button>
    </Sheet>);
}

function RenameImage({ open, onClose, item, onDone }: { open: boolean; onClose: () => void; item?: ImageItem; onDone: () => void }) {
  const [name, setName] = useState('');
  useEffect(() => { if (open && item) setName(item.name); }, [open, item]);
  return (
    <Sheet open={open && !!item} onClose={onClose} title="Rename photo">
      <input className="input mb-3" value={name} onChange={(e) => setName(e.target.value)} />
      <button className="btn btn-primary w-full" onClick={async () => { if (!item) return; try { toast(`Renamed to ${await renameImage(item.key, name.trim())}`); onDone(); } catch (e) { toast((e as Error).message); } }}>Rename on phone</button>
    </Sheet>);
}

/** Full-screen photo viewer: swipe or arrows for next/previous, double-tap to zoom, info, favorite, open with, trash. */
export function Viewer({ list, start, onClose, vault }: { list: ImageItem[]; start: number; onClose: () => void; vault?: boolean }) {
  const [i, setI] = useState(start);
  const [zoom, setZoom] = useState(1);
  const [rot, setRot] = useState(0);
  const [info, setInfo] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [show, setShow] = useState(false);
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gest = useRef({ d0: 0, z0: 1, moved: 0, sx: 0, sy: 0, px: 0, py: 0 });
  const last = useRef(0);
  const native = Capacitor.isNativePlatform() && !vault; // phone-gallery actions (open with, trash) do not apply to files inside the Vault
  useBackGuard(true, onClose);
  const cur = list[Math.min(i, list.length - 1)];
  const go = (d: number) => { setRot(0); setZoom(1); setPan({ x: 0, y: 0 }); setI((v) => Math.max(0, Math.min(list.length - 1, v + d))); };
  useEffect(() => { if (i >= list.length) setI(Math.max(0, list.length - 1)); if (!list.length) onClose(); }, [list.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!show) return;
    const t = setInterval(() => { setZoom(1); setPan({ x: 0, y: 0 }); setRot(0); setI((v) => (v >= list.length - 1 ? 0 : v + 1)); }, 3000);
    return () => clearInterval(t);
  }, [show, list.length]);
  const dist = () => { const [a, b] = [...ptrs.current.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const down = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gest.current;
    if (ptrs.current.size === 1) { g.moved = 0; g.sx = e.clientX; g.sy = e.clientY; g.px = pan.x; g.py = pan.y; }
    if (ptrs.current.size === 2) { g.d0 = dist(); g.z0 = zoom; g.moved = 99; }
  };
  const move = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gest.current;
    if (ptrs.current.size === 2) { if (g.d0 > 0) setZoom(Math.max(1, Math.min(6, g.z0 * dist() / g.d0))); return; }
    g.moved = Math.max(g.moved, Math.hypot(e.clientX - g.sx, e.clientY - g.sy));
    if (zoom > 1) setPan({ x: g.px + e.clientX - g.sx, y: g.py + e.clientY - g.sy });
  };
  const up = (e: React.PointerEvent) => {
    const had = ptrs.current.delete(e.pointerId);
    const g = gest.current;
    if (!had || ptrs.current.size > 0) return;
    if (zoom < 1.05) { setZoom(1); setPan({ x: 0, y: 0 }); }
    if (g.moved === 99) return;
    const dx = e.clientX - g.sx;
    if (zoom === 1 && Math.abs(dx) > 60) return go(dx < 0 ? 1 : -1);
    if (g.moved < 8) { const now = Date.now(); if (now - last.current < 300) { setZoom((z) => (z === 1 ? 2.5 : 1)); setPan({ x: 0, y: 0 }); } else setChrome((c) => !c); last.current = now; }
  };
  if (!cur) return null;
  return (
    <div className="fixed inset-0 z-[95] flex flex-col bg-black" role="dialog" aria-label="Photo viewer">
      <div className={`absolute inset-x-0 top-0 z-10 flex items-center gap-2 bg-gradient-to-b from-black/80 to-transparent p-3 transition-opacity ${chrome ? '' : 'pointer-events-none opacity-0'}`}>
        <button aria-label="Close viewer" onClick={onClose} className="rounded-full bg-black/40 p-2"><X size={18} /></button>
        <div className="min-w-0 flex-1 truncate text-sm">{cur.name}<span className="ml-2 text-xs text-white/60">{i + 1}/{list.length}</span></div>
        {list.length > 1 && <button aria-label={show ? 'Stop slideshow' : 'Start slideshow'} onClick={() => { setShow((v) => !v); setChrome(false); }} className="rounded-full bg-black/40 p-2">{show ? <Pause size={18} /> : <Play size={18} />}</button>}
        <button aria-label="Favorite" onClick={() => db.images.update(cur.key, { favorite: cur.favorite ? 0 : 1 })} className="rounded-full bg-black/40 p-2"><Heart size={18} className={cur.favorite ? 'fill-red-400 text-red-400' : ''} /></button>
        <button aria-label="Photo info" onClick={() => setInfo(true)} className="rounded-full bg-black/40 p-2"><Info size={18} /></button>
        <button aria-label="Rotate (view only)" onClick={() => setRot((r) => (r + 90) % 360)} className="rounded-full bg-black/40 p-2"><RotateCw size={18} /></button>
        {canShare() && <button aria-label="Share" onClick={() => void requestShare([cur.key], 'Share', !!vault)} className="rounded-full bg-black/40 p-2"><Share2 size={18} /></button>}
        {native && <button aria-label="Open with" onClick={() => void openImageExternal(cur.key).catch((e) => toast((e as Error).message))} className="rounded-full bg-black/40 p-2"><ExternalLink size={18} /></button>}
        {native && <button aria-label="Trash" onClick={async () => { if (!confirm('Move this photo to the Trash? Android will ask you to confirm.')) return; try { if (await trashImages([cur.key])) toast('Moved to Trash'); } catch (e) { toast((e as Error).message); } }} className="rounded-full bg-black/40 p-2"><Trash2 size={18} className="text-red-400" /></button>}
      </div>
      <div className="flex flex-1 touch-none items-center justify-center overflow-hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <img key={cur.key} src={cur.url} alt={cur.name} draggable={false} className="max-h-full max-w-full select-none object-contain" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom}) rotate(${rot}deg)`, transition: 'transform .2s' }} />
      </div>
      {!vault && chrome && <button onClick={() => { setShow(false); void moveToVault({ images: [cur.key] }); }} className="safe-b absolute bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-black/70 px-5 py-2.5 text-sm font-medium backdrop-blur active:scale-95"><Lock size={16} />Move to Vault</button>}
      {list.length > 1 && chrome && <>
        <button aria-label="Previous photo" onClick={() => go(-1)} disabled={i === 0} className="absolute left-2 top-1/2 rounded-full bg-black/40 p-2 disabled:opacity-30"><ChevronLeft /></button>
        <button aria-label="Next photo" onClick={() => go(1)} disabled={i >= list.length - 1} className="absolute right-2 top-1/2 rounded-full bg-black/40 p-2 disabled:opacity-30"><ChevronRight /></button></>}
      <Sheet open={info} onClose={() => setInfo(false)} title="Photo information">
        {[['Name', cur.name], ['Album', cur.folder], ['Size', fmtSize(cur.size)], ['Resolution', `${cur.width} x ${cur.height} (${mp(cur).toFixed(1)} MP)`], ['Type', cur.mime], ['Modified', when(cur.lastModified)]].map(([a, b]) => <Row key={a} title={a} right={<span className="max-w-[60%] truncate text-xs text-muted">{b}</span>} />)}
      </Sheet>
    </div>);
}
