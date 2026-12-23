import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { db } from '../db';
import { getSettings } from '../settings';
import type { MediaItem } from '../types';
import { extOf } from './util';
import { removeMedia } from './files';

/**
 * Android MediaStore access through the project's own Capacitor plugin (native/android/.../HccMediaStorePlugin.java).
 * Only exists in the Android build; on the web every function reports "unavailable".
 */
interface MsItem { id: number; kind: 'video' | 'audio'; name: string; size: number; duration: number; width: number; height: number; modified: number; added: number; folder: string; mime: string }
interface Plugin {
  ping(): Promise<{ ok: boolean }>;
  permissionState(): Promise<{ granted: boolean }>;
  requestAccess(): Promise<{ granted: boolean }>;
  scan(o: { kinds: string[] }): Promise<{ items: MsItem[] }>;
  imageState(): Promise<{ granted: boolean }>;
  requestImages(): Promise<{ granted: boolean }>;
  scanImages(): Promise<{ items: { id: number; name: string; size: number; width: number; height: number; modified: number; added: number; folder: string; mime: string }[] }>;
  thumb(o: { id: number; size: number }): Promise<{ data: string }>;
  immersive(o: { on: boolean }): Promise<void>;
  moveMedia(o: { items: { kind: string; id: number }[]; to: string }): Promise<{ moved: number }>;
  renameMedia(o: { kind: string; id: number; name: string }): Promise<{ ok: boolean; name: string }>;
  trashMedia(o: { items: { kind: string; id: number }[] }): Promise<{ ok: boolean }>;
  nativePlayerAvailable(): Promise<{ ok: boolean }>;
  decoderSupport(o: { mimes: string[] }): Promise<Record<string, { ok: boolean; hw: boolean }>>;
  openExternal(o: { kind: string; id: number }): Promise<void>;
  shareMedia(o: { kind: string; ids: number[] }): Promise<void>;
  takeOpenIntent(): Promise<{ uri?: string; name?: string; mime?: string }>;
  openNative(o: { uri: string; title: string; startMs: number; headers?: Record<string, string>; queue?: { uri: string; title: string; startMs: number }[]; index?: number; decoder?: string; marksIn?: string; subsIn?: string; subStyle?: string; seekStep?: number; speedDef?: number; loop?: string; aspect?: string; autoSkip?: boolean; skipsIn?: string; studyIn?: string; bgAudio?: boolean }): Promise<{ study?: string[]; marks?: { i: number; ms: number }[]; subs?: { i: number; uri: string; name: string }[]; positionMs?: number; durationMs?: number; ended?: boolean; error?: string; items?: { positionMs: number; durationMs: number; done: boolean }[]; index?: number }>;
  getVolume(): Promise<{ value: number }>;
  setVolume(o: { value: number }): Promise<void>;
  getBrightness(): Promise<{ value: number }>;
  setBrightness(o: { value: number }): Promise<void>;
  canInstallApk(): Promise<{ ok: boolean }>;
  openInstallSettings(): Promise<void>;
  downloadApk(o: { url: string }): Promise<{ size: number }>;
  installApk(): Promise<void>;
  apkSignatureCheck(): Promise<{ installed: string; apk: string; same: boolean; known: boolean }>;
  biometricAvailable(): Promise<{ ok: boolean }>;
  biometricAuth(o: { title: string }): Promise<void>;
  pipSupported(): Promise<{ ok: boolean }>;
  setAutoPip(o: { enabled: boolean; w: number; h: number; playing?: boolean }): Promise<void>;
  enterPip(o: { w: number; h: number }): Promise<void>;
  startBackground(o: { title: string; playing?: boolean }): Promise<void>;
  stopBackground(): Promise<void>;
  addListener(ev: 'bgAction', cb: (e: { action: string }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(ev: 'pip', cb: (e: { active: boolean }) => void): Promise<{ remove(): Promise<void> }>;
  addListener(ev: 'updateProgress', cb: (e: { done: number; total: number }) => void): Promise<{ remove(): Promise<void> }>;
}
const P = registerPlugin<Plugin>('HccMediaStore');
export const nativeShell = P;

let avail: Promise<boolean> | null = null;
export function mediaStoreAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(false);
  avail ??= P.ping().then((r) => !!r.ok).catch(() => false);
  return avail;
}

export const mediaStoreUrl = (kind: string, id: number) => `/_hcc_media_/${kind}/${id}`;
const keyOf = (kind: string, id: number) => `ms:${kind}:${id}`;

export interface ScanResult { added: number; updated: number; removed: number; total: number }
let running: Promise<ScanResult | null> | null = null;

/** Asks for the media permission if needed (shows the Android dialog), then syncs the library with the device. */
export function scanDevice(opts: { interactive: boolean; onStatus?: (s: string) => void }): Promise<ScanResult | null> {
  running ??= (async () => {
    try {
      if (!(await mediaStoreAvailable())) return null;
      let granted = (await P.permissionState()).granted;
      if (!granted && opts.interactive) granted = (await P.requestAccess()).granted;
      if (!granted) return null;
      opts.onStatus?.('Reading device media…');
      const { items } = await P.scan({ kinds: ['video', 'audio'] });
      opts.onStatus?.(`Indexing ${items.length} files…`);
      const now = Date.now();
      const keys = items.map((i) => keyOf(i.kind, i.id));
      const existing = await db.media.bulkGet(keys);
      const rows: MediaItem[] = []; let added = 0; let updated = 0;
      items.forEach((i, n) => {
        const old = existing[n];
        const base = {
          size: i.size, duration: i.duration / 1000, width: i.width, height: i.height, lastModified: i.modified, folder: i.folder || 'Device', mime: i.mime,
          url: mediaStoreUrl(i.kind, i.id),
        };
        if (old) { if (old.source === 'vault') return; /* file now lives in the Vault; the Gallery copy (if still there) must not overwrite it */ if (old.size !== base.size || old.folder !== base.folder || old.duration !== base.duration || old.url !== base.url) { rows.push({ ...old, ...base }); updated++; } return; }
        added++;
        rows.push({
          key: keys[n], name: i.name, kind: i.kind, ...base, ext: extOf(i.name), addedAt: i.added || now, favorite: 0, hidden: 0, private: 0,
          source: 'mediastore', stored: 0, unsupported: 0, playCount: 0, lastPlayed: 0,
        });
      });
      if (rows.length) await db.media.bulkPut(rows);
      let removed = 0;
      if (items.length) {
        const live = new Set(keys);
        const gone = (await db.media.where('source').equals('mediastore').primaryKeys()) as string[];
        const stale = gone.filter((k) => !live.has(k));
        if (stale.length) { await removeMedia(stale); removed = stale.length; }
      }
      // thumbnails are made on demand by the cards themselves (scene from the video); no bulk job
      return { added, updated, removed, total: items.length };
    } catch (e) {
      opts.onStatus?.((e as Error).message);
      return null;
    } finally { running = null; }
  })();
  return running;
}

const thumbTried = new Set<string>();
let thumbTotal = 0, thumbDone = 0;
const thumbSubs = new Set<() => void>();
const thumbEmit = () => thumbSubs.forEach((f) => f());
/** Live progress of background thumbnail creation: {done,total}; total 0 = idle. */
export function useThumbProgress() {
  return useSyncExternalStore((f) => { thumbSubs.add(f); return () => { thumbSubs.delete(f); }; }, () => `${thumbDone}/${thumbTotal}`)
    .split('/').map(Number) as [number, number];
}
let thumbQ: MediaItem[] = [];
let thumbWorkers = 0;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/* ---- background-work safety ----
 * Creating ~1400 thumbnails used to flood the UI thread (every saved thumbnail re-ran every list query) and froze the app on
 * the splash screen. Now: ONE worker, thumbnails are saved in batches, work pauses while a video plays or the app is hidden,
 * and if the previous launch froze, background work stays paused ("safe mode") until the user resumes it. */
let safe = false;
const safeSubs = new Set<() => void>();
export const isSafeMode = () => safe;
export function useSafeMode() { return useSyncExternalStore((f) => { safeSubs.add(f); return () => { safeSubs.delete(f); }; }, () => safe); }
/** Called once at startup. The flag is removed after 6 healthy seconds; if it is still set on the next start, the last run froze. */
export function bootGuard() {
  try {
    safe = localStorage.getItem('hcc.boot') === '1';
    localStorage.setItem('hcc.boot', '1');
    setTimeout(() => { try { localStorage.removeItem('hcc.boot'); } catch { /* storage unavailable */ } }, 6000);
  } catch { safe = false; }
  safeSubs.forEach((f) => f());
}
export function leaveSafeMode() { safe = false; safeSubs.forEach((f) => f()); }
/** The app sets this: background work waits while it returns false (video playing, app hidden). */
export let backgroundGate: () => boolean = () => !document.hidden;
export const setBackgroundGate = (f: () => boolean) => { backgroundGate = f; };

async function thumbWorker() {
  thumbWorkers++;
  const pending: [string, Blob][] = [];
  const flush = async () => {
    if (!pending.length) return;
    const batch = pending.splice(0, pending.length);
    try { await db.transaction('rw', db.media, async () => { for (const [k, thumb] of batch) await db.media.update(k, { thumb }); }); } catch { /* row removed meanwhile */ }
  };
  try {
    while (thumbQ.length) {
      if (safe || !backgroundGate()) { await flush(); await sleep(1500); if (safe) break; continue; }
      const m = thumbQ.shift() as MediaItem;
      const id = Number(m.key.split(':')[2]);
      if (!id) { thumbDone++; continue; }
      try {
        const { data } = await P.thumb({ id, size: 240 });
        if (data) {
          const bin = atob(data); const u8 = new Uint8Array(bin.length);
          for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
          pending.push([m.key, new Blob([u8], { type: 'image/jpeg' })]);
        }
      } catch { /* no thumbnail for this file */ }
      thumbDone++;
      if (pending.length >= 24) await flush();
      if (thumbDone % 8 === 0) thumbEmit();
      await sleep(60); // let the UI thread breathe between files
    }
  } finally { await flush(); thumbWorkers--; if (!thumbWorkers) { thumbTotal = 0; thumbDone = 0; thumbQ = []; } thumbEmit(); }
}
/** Ask for one thumbnail soon (a card scrolled into view). Goes to the front of the queue so visible cards fill first. */
export function requestThumb(m: MediaItem) {
  if (safe || m.thumb || m.kind !== 'video' || m.source !== 'mediastore' || !Capacitor.isNativePlatform() || thumbTried.has(m.key)) return;
  thumbTried.add(m.key);
  thumbQ.unshift(m); thumbTotal++;
  if (!thumbWorkers) void thumbWorker();
}
/** Forget earlier failures and create every missing thumbnail again (Storage → Rebuild thumbnails). */
export async function rebuildThumbs() { thumbTried.clear(); }
/** Launch-time silent scan: only if enabled, available and the permission was already granted. */
export async function autoScan(): Promise<void> {
  if (!getSettings().library.autoScan || safe) return;
  const last = Number(localStorage.getItem('hcc.lastScan') ?? 0);
  if (Date.now() - last < 5 * 60_000) return;
  const r = await scanDevice({ interactive: false });
  if (r) localStorage.setItem('hcc.lastScan', String(Date.now()));
}

/** Asks Android to move the real files to the system Trash (Android 11+). The system shows its own permission dialog. */
export async function trashDeviceMedia(keys: string[]): Promise<boolean> {
  const items = keys.map((k) => k.split(':')).filter((p) => p[0] === 'ms' && p[2]).map((p) => ({ kind: p[1], id: Number(p[2]) }));
  if (!items.length) return false;
  return !!(await P.trashMedia({ items })).ok;
}

/** Renames the real file on the device (system permission dialog on Android 11+). Returns the final file name, or throws with a readable reason. */
export async function renameDeviceMedia(key: string, name: string): Promise<string> {
  const p = key.split(':');
  if (p[0] !== 'ms' || !p[2]) throw new Error('Only files found by the device scan can be renamed on the phone.');
  const r = await P.renameMedia({ kind: p[1], id: Number(p[2]), name });
  return r.name;
}

/** Diagnostic for the Self-test: how many device videos have a thumbnail, and what the native thumbnail call returns for one of them. */
export async function thumbProbe(): Promise<string> {
  const vids = await db.media.where('source').equals('mediastore').filter((m) => m.kind === 'video').toArray();
  const have = vids.filter((m) => !!m.thumb).length;
  if (!vids.length) return 'no device videos in the library yet (run a device scan first)';
  const pick = vids.find((m) => !m.thumb) ?? vids[0];
  const id = Number(pick.key.split(':')[2]);
  let native = '';
  try {
    const { data } = await P.thumb({ id, size: 320 });
    native = data ? `native thumbnail OK (${Math.round(data.length * 0.75 / 1024)} KB) for "${pick.name}"` : `native returned EMPTY for "${pick.name}" (${pick.ext})`;
  } catch (e) { native = `native thumbnail ERROR: ${(e as Error).message}`; }
  return `${have}/${vids.length} videos have a picture · ${native}`;
}

/** Moves the real files into another device folder (Android 10+; system permission dialog on 11+). Returns how many were moved. */
export async function moveDeviceMedia(keys: string[], to: string): Promise<number> {
  const items = keys.map((k) => k.split(':')).filter((p) => p[0] === 'ms' && p[2]).map((p) => ({ kind: p[1], id: Number(p[2]) }));
  if (!items.length) throw new Error('Only files found by the device scan can be moved on the phone.');
  const r = await P.moveMedia({ items, to });
  const folder = to.replace(/\/+$/, '');
  if (r.moved > 0) await db.media.where('key').anyOf(keys).modify({ folder });
  return r.moved;
}

/** Hand a phone-scanned file to another player app (VLC, MX Player ...). */
export async function openInOtherApp(key: string): Promise<void> {
  const [, kind, id] = key.split(':');
  if (key.startsWith('ms:') && id) await P.openExternal({ kind, id: Number(id) });
  else throw new Error('Only files found by the device scan can be opened in another app.');
}

/** Share phone-scanned files (up to 50) with other apps. */
export async function shareFiles(keys: string[]): Promise<void> {
  const by: Record<string, number[]> = {};
  for (const k of keys) { const [pre, kind, id] = k.split(':'); if (pre === 'ms' && id) (by[kind] ||= []).push(Number(id)); }
  const kinds = Object.keys(by);
  if (!kinds.length) throw new Error('Only files found by the device scan can be shared.');
  if (kinds.length > 1) throw new Error('Select one kind of file (all photos, or all videos) to share.');
  await P.shareMedia({ kind: kinds[0], ids: by[kinds[0]] });
}
