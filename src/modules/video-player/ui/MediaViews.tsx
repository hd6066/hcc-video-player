import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Film, Heart, Music, Play } from 'lucide-react';
import { db } from '../db';
import { thumbUrl } from '../lib/files';
import { fmtSize, fmtTime } from '../lib/util';
import type { MediaItem } from '../types';
import { player } from '../engine/player';
import { playNative, shouldUseNative } from '../lib/nativePlay';
import { nav, useKept } from '../lib/router';
import { requestThumb } from '../lib/mediastore';
import { Capacitor } from '@capacitor/core';
import { isEncFile, vaultThumbUrl } from '../lib/vault';
import { MoreButton, openItemMenu } from './ItemMenu';

export async function openMedia(m: MediaItem, queue: string[]) {
  if (await shouldUseNative(m) && (await playNative(m, queue))) return; // MKV/TS/FLV on Android: native Media3 screen
  void player.open(m.key, { queue, mode: 'full' });
  nav('/play');
}

/* Picture on a video card: a real scene from the video itself, taken automatically.
 * 0) device videos: the app's WebView serves a small JPEG scene straight from Android (/_hcc_thumb_/id) - instant, nothing stored, no JS work;
 *    1) a stored picture is used if there is one; 2) if that fails the card loads the video's first scene (about 10 % in, no black intro)
 *    with a tiny muted <video>, shows it, and saves a small JPEG so the next time it is instant; 3) only if the web engine cannot
 *    decode the file (HEVC etc.) the native Android thumbnail is asked for. Only cards on screen do any work, nothing runs in bulk. */
let activePreviews = 0;
const saveQ: [string, Blob][] = [];
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveThumbLater(key: string, blob: Blob) {
  saveQ.push([key, blob]);
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const batch = saveQ.splice(0, saveQ.length);
    try { await db.transaction('rw', db.media, async () => { for (const [k, t] of batch) await db.media.update(k, { thumb: t }); }); } catch { /* removed meanwhile */ }
  }, 1200);
}
/* Encrypted Vault videos: at most two Android scenes are asked for at a time, so a long folder does not hold up playback.
 * Returns a function that drops the job while it is still waiting. */
let encBusy = 0;
const encQueue: (() => void)[] = [];
function takeTurn(job: () => Promise<void>): () => void {
  const run = () => { encBusy++; void job().finally(() => { encBusy--; encQueue.shift()?.(); }); };
  if (encBusy < 2) run(); else encQueue.push(run);
  return () => { const i = encQueue.indexOf(run); if (i >= 0) encQueue.splice(i, 1); };
}
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

export function Thumb({ m, className = '', bare = false }: { m: MediaItem; className?: string; bare?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string>();
  const [visible, setVisible] = useState(false);
  const [live, setLive] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');
  const [nativeImg, setNativeImg] = useState<'try' | 'bad'>('try');
  const nativeId = m.source === 'mediastore' && m.kind === 'video' ? m.key.split(':')[2] : '';
  /* Encrypted videos: the scene is kept in memory only and never written to the app database. Android makes it from the decrypted
   * bytes; if it cannot, an older stored picture is shown, else the web engine takes a scene (also memory only). */
  const encFile = m.source === 'vault' && m.kind === 'video' && isEncFile(m.vaultFile) ? m.vaultFile! : '';
  const [mem, setMem] = useState<{ key: string; url: string }>();
  const [encBad, setEncBad] = useState('');
  const memUrl = mem && mem.key === m.key ? mem.url : '';
  const askAndroid = !!encFile && Capacitor.isNativePlatform() && encBad !== m.key;
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => () => { if (mem) URL.revokeObjectURL(mem.url); }, [mem]);
  useEffect(() => {
    if (!visible || !askAndroid || memUrl) return;
    const key = m.key;
    return takeTurn(async () => {
      try {
        const res = await fetch(vaultThumbUrl(encFile));
        const b = res.ok ? await res.blob() : null;
        if (!b?.size || !b.type.startsWith('image/')) throw new Error('no picture');
        if (!alive.current) return;
        setMem({ key, url: URL.createObjectURL(b) });
        // remove a readable copy an older version may have saved (rows without one are left untouched)
        await db.media.where('key').equals(key).modify((x) => { if (!x.thumb) return false; delete x.thumb; return true; });
      } catch { if (alive.current) setEncBad(key); }
    });
  }, [visible, askAndroid, memUrl, encFile, m.key]);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const io = new IntersectionObserver((e) => setVisible(e[0].isIntersecting), { rootMargin: '120px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // device videos always use the sharp native picture; an old small stored picture is only the fallback if that fails
  useEffect(() => { if (visible && m.thumb && !askAndroid && (!nativeId || nativeImg === 'bad')) setSrc(thumbUrl(m.key, m.thumb)); }, [visible, m.key, m.thumb, nativeId, nativeImg, askAndroid]);
  const canPreview = visible && !m.thumb && !askAndroid && !memUrl && m.kind === 'video' && !!m.url && (m.source === 'mediastore' || m.source === 'vault') && live !== 'failed' && (!nativeId || nativeImg === 'bad');
  useEffect(() => {
    if (!canPreview) return;
    let cancelled = false, counted = false;
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'metadata'; v.poster = BLANK;
    const give = (why: 'failed' | 'ready') => { if (counted) { activePreviews--; counted = false; } if (why === 'failed' && !cancelled) { setLive('failed'); requestThumb(m); } v.removeAttribute('src'); v.load(); };
    const start = () => {
      if (cancelled) return;
      if (activePreviews >= 8) { timer = setTimeout(start, 400); return; }   // at most 8 small decoders at once (low-end phones)
      activePreviews++; counted = true; setLive('loading');
      const at = Math.max(1, Math.min(30, (m.duration || 10) * 0.1));
      const done = () => {
        if (cancelled || !v.videoWidth) { give('failed'); return; }
        try {
          const w = 420, h = Math.max(1, Math.round((v.videoHeight / v.videoWidth) * w));
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d')?.drawImage(v, 0, 0, w, h);
          c.toBlob((b) => {
            if (!b) return;
            if (!encFile) saveThumbLater(m.key, b);
            else if (alive.current) setMem({ key: m.key, url: URL.createObjectURL(b) });
          }, 'image/jpeg', 0.85);
        } catch { /* canvas not readable: the card still shows the scene below */ }
        if (!cancelled) setLive('ready');
        give('ready');
      };
      v.addEventListener('seeked', done, { once: true });
      v.addEventListener('loadeddata', () => { try { v.currentTime = at; } catch { done(); } }, { once: true });
      v.addEventListener('error', () => give('failed'), { once: true });
      v.src = m.url as string;
      failTimer = setTimeout(() => { if (!cancelled && live !== 'ready') give('failed'); }, 6000);
    };
    let timer: ReturnType<typeof setTimeout> | undefined, failTimer: ReturnType<typeof setTimeout> | undefined;
    timer = setTimeout(start, 150 + Math.random() * 250);   // stagger so a fresh screen does not start everything in the same frame
    return () => { cancelled = true; clearTimeout(timer); clearTimeout(failTimer); if (counted) { activePreviews--; counted = false; } v.removeAttribute('src'); v.load(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canPreview, m.key]);
  return (
    <div ref={ref} className={`relative overflow-hidden bg-surface2 ${className}`}>
      {memUrl || src ? <img src={memUrl || src} alt="" className="h-full w-full object-cover" draggable={false} />
        : nativeId && nativeImg === 'try' ? <img src={`/_hcc_thumb_/${nativeId}`} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" draggable={false} onError={() => setNativeImg('bad')} />
        : live === 'ready' && !src ? <div className="h-full w-full bg-surface2" />
        : <div className="flex h-full w-full items-center justify-center text-muted">{m.kind === 'audio' ? <Music size={26} /> : <Film size={26} className={live === 'loading' ? 'animate-pulse' : ''} />}</div>}
      {!bare && m.duration > 0 && <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px]">{fmtTime(m.duration)}</span>}
      {m.unsupported ? <span className="absolute left-1 top-1 rounded bg-amber-500/90 px-1.5 py-0.5 text-[9px] font-semibold text-black">Web can't decode</span> : null}
    </div>
  );
}

export function usePositions() {
  return useLiveQuery(async () => {
    const rows = await db.positions.toArray();
    return new Map(rows.map((r) => [r.key, r]));
  }, [], new Map());
}

export interface BrowserProps {
  items: MediaItem[]; view: 'grid' | 'list' | 'cards'; selecting: boolean; selected: Set<string>;
  onToggle: (k: string) => void; onLongPress: (k: string) => void; queue: string[];
  noSelect?: boolean; // screens without multi-select (the queue)
}

const PAGE = 60;
/** Renders a long list in pages: 60 rows first, more as the end sentinel scrolls into view. Keeps big libraries light on low-end phones. */
function usePaged<T extends { key: string }>(all: T[]) {
  const [limit, setLimit] = useKept('limit', PAGE);
  const first = all[0]?.key;
  const firstRun = useRef(true);
  useEffect(() => { if (firstRun.current) { firstRun.current = false; return; } setLimit(PAGE); }, [first]);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current; if (!el || limit >= all.length) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) setLimit((l) => l + PAGE); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, all.length]);
  const shown = all.length > limit ? all.slice(0, limit) : all;
  return { shown, sentinel: all.length > limit ? <div ref={end} className="col-span-full h-8 text-center text-xs text-muted">{limit} of {all.length}</div> : null };
}

export function MediaBrowser({ items: allItems, view, selecting, selected, onToggle, onLongPress, queue, noSelect }: BrowserProps) {
  const { shown: items, sentinel } = usePaged(allItems);
  const pos = usePositions();
  const timer = useRef<number>();
  const longFired = useRef(false);
  const start = useRef({ x: 0, y: 0 });
  const stop = () => clearTimeout(timer.current);
  const handlers = (m: MediaItem) => ({
    onClick: () => { if (longFired.current) { longFired.current = false; return; } if (selecting) onToggle(m.key); else openMedia(m, queue); },
    onPointerDown: (e: React.PointerEvent) => {
      longFired.current = false; start.current = { x: e.clientX, y: e.clientY };
      timer.current = window.setTimeout(() => { longFired.current = true; onLongPress(m.key); }, 450);
    },
    onPointerMove: (e: React.PointerEvent) => { if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) stop(); },
    onPointerUp: stop, onPointerLeave: stop, onPointerCancel: stop,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });
  const prog = (m: MediaItem) => { const p = pos.get(m.key); return p && !p.completed && m.duration ? p.position / m.duration : 0; };
  const sel = (m: MediaItem) => selected.has(m.key);
  // the three-dot menu (Move to Vault, Share...) is offered for files outside the Vault, one at a time
  const more = (m: MediaItem) => !selecting && !m.private;
  const menu = (m: MediaItem) => openItemMenu({
    kind: m.kind === 'audio' ? 'Audio' : 'Video', name: m.name, sub: `${fmtSize(m.size)} · ${m.folder || 'No folder'}`, media: [m.key],
    open: { label: 'Play', run: () => void openMedia(m, queue) }, select: noSelect ? undefined : () => onLongPress(m.key),
  });

  if (view === 'cards') {
    const q = (m: MediaItem) => (m.kind === 'video' && m.height ? (Math.min(m.width, m.height) >= 2000 ? '4K' : Math.min(m.width, m.height) >= 1000 ? 'FHD' : Math.min(m.width, m.height) >= 700 ? 'HD' : '') : '');
    return (
      <div className="flex flex-col gap-4">
        {items.map((m) => {
          const p = pos.get(m.key); const done = !!p?.completed; const fresh = Date.now() - m.addedAt < 3 * 86_400_000 && !p;
          return (
            <div key={m.key} className="relative">
            <button {...handlers(m)} className={`group relative block w-full overflow-hidden rounded-3xl bg-surface text-left shadow-lg shadow-black/40 transition active:scale-[.985] ${sel(m) ? 'ring-2 ring-secondary' : ''}`}>
              <div className="relative">
                <Thumb m={m} bare className="aspect-video w-full" />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-black/10 to-black/30" />
                <div className="absolute left-3 top-3 flex gap-1.5">
                  {fresh && <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-bold text-black">NEW</span>}
                  {q(m) && <span className="rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold backdrop-blur">{q(m)}</span>}
                  {done && <span className="rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-secondary backdrop-blur">Watched</span>}
                </div>
                {selecting ? <span className={`absolute right-3 top-3 flex h-7 w-7 items-center justify-center rounded-full ${sel(m) ? 'bg-secondary text-black' : 'bg-black/60'}`}>{sel(m) && <Check size={16} />}</span>
                  : m.favorite ? <Heart size={18} className={`absolute top-4 fill-secondary text-secondary ${more(m) ? 'right-14' : 'right-3'}`} /> : null}
                <span className="absolute right-3 bottom-3 flex h-10 w-10 items-center justify-center rounded-full bg-primary/90 opacity-95 shadow-lg"><Play size={18} className="ml-0.5 fill-white" /></span>
                <div className="absolute inset-x-3 bottom-3 pr-14">
                  <div className="line-clamp-2 text-sm font-semibold leading-snug drop-shadow">{m.name}</div>
                  <div className="mt-1 flex items-center gap-2 text-[11px] text-white/75">
                    {m.duration > 0 && <span>{fmtTime(m.duration)}</span>}<span>{fmtSize(m.size)}</span>{m.height ? <span>{m.width}×{m.height}</span> : null}
                  </div>
                </div>
                {prog(m) > 0 && <div className="absolute inset-x-0 bottom-0 h-1 bg-black/50"><div className="h-full bg-secondary" style={{ width: `${prog(m) * 100}%` }} /></div>}
              </div>
              <div className="truncate px-3.5 py-2 text-[11px] text-muted">{m.folder || 'No folder'}</div>
            </button>
            {more(m) && <MoreButton name={m.name} onClick={() => menu(m)} className="absolute right-2.5 top-2.5 rounded-full bg-black/65 p-2 backdrop-blur" />}
            </div>
          );
        })}
        {sentinel}
      </div>
    );
  }
  if (view === 'grid') {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {items.map((m) => (
          <div key={m.key} className="relative min-w-0">
          <button {...handlers(m)} className={`relative block h-full w-full overflow-hidden rounded-2xl bg-surface text-left transition active:scale-[.98] ${sel(m) ? 'ring-2 ring-secondary' : ''}`}>
            <Thumb m={m} className="aspect-video" />
            {prog(m) > 0 && <div className="absolute inset-x-0 bottom-[52px] h-1 bg-black/50"><div className="h-full bg-secondary" style={{ width: `${prog(m) * 100}%` }} /></div>}
            {selecting && <span className={`absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full ${sel(m) ? 'bg-secondary' : 'bg-black/60'}`}>{sel(m) && <Check size={14} />}</span>}
            {m.favorite ? <Heart size={14} className="absolute right-2 top-2 fill-secondary text-secondary" /> : null}
            <div className={`p-2.5 ${more(m) ? 'pr-8' : ''}`}><div className="truncate text-xs font-medium">{m.name}</div><div className="mt-0.5 text-[10px] text-muted">{fmtSize(m.size)}{m.height ? ` · ${m.height}p` : ''}</div></div>
          </button>
          {more(m) && <MoreButton name={m.name} onClick={() => menu(m)} size={17} className="absolute bottom-1.5 right-0 p-2 text-white/80" />}
          </div>
        ))}
        {sentinel}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {items.map((m) => (
        <div key={m.key} className={`flex items-center rounded-2xl bg-surface ${sel(m) ? 'ring-2 ring-secondary' : ''}`}>
        <button {...handlers(m)} className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl p-2 text-left active:bg-surface2">
          <Thumb m={m} className="h-16 w-28 shrink-0 rounded-xl" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{m.name}</div>
            <div className="mt-0.5 truncate text-xs text-muted">{m.folder} · {fmtSize(m.size)}{m.height ? ` · ${m.width}×${m.height}` : ''}</div>
            {prog(m) > 0 && <div className="mt-1.5 h-1 rounded bg-surface2"><div className="h-full rounded bg-secondary" style={{ width: `${prog(m) * 100}%` }} /></div>}
          </div>
          {selecting ? <span className={`mr-1 flex h-6 w-6 items-center justify-center rounded-full ${sel(m) ? 'bg-secondary' : 'bg-surface2'}`}>{sel(m) && <Check size={14} />}</span>
            : m.favorite ? <Heart size={14} className="fill-secondary text-secondary" /> : more(m) ? null : <Play size={16} className="text-muted" />}
        </button>
        {more(m) && <MoreButton name={m.name} onClick={() => menu(m)} className="mr-1 shrink-0 rounded-full p-2.5 text-muted" />}
        </div>
      ))}
      {sentinel}
    </div>
  );
}
