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
  thumb(o: { id: number; size: number }): Promise<{ data: string }>;
  immersive(o: { on: boolean }): Promise<void>;
  trashMedia(o: { items: { kind: string; id: number }[] }): Promise<{ ok: boolean }>;
  nativePlayerAvailable(): Promise<{ ok: boolean }>;
  openNative(o: { uri: string; title: string; startMs: number; headers?: Record<string, string> }): Promise<{ positionMs?: number; durationMs?: number; ended?: boolean; error?: string }>;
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
  startBackground(o: { title: string }): Promise<void>;
  stopBackground(): Promise<void>;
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
        if (old) { if (old.size !== base.size || old.folder !== base.folder || old.duration !== base.duration || old.url !== base.url) { rows.push({ ...old, ...base }); updated++; } return; }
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
      void makeThumbs(rows.filter((r) => r.kind === 'video' && !r.thumb));
      return { added, updated, removed, total: items.length };
    } catch (e) {
      opts.onStatus?.((e as Error).message);
      return null;
    } finally { running = null; }
  })();
  return running;
}

async function makeThumbs(list: MediaItem[]) {
  let i = 0;
  const worker = async () => {
    while (i < list.length) {
      const m = list[i++];
      const id = Number(m.key.split(':')[2]);
      try {
        const { data } = await P.thumb({ id, size: 320 });
        if (!data) continue;
        const bin = atob(data); const u8 = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
        await db.media.update(m.key, { thumb: new Blob([u8], { type: 'image/jpeg' }) });
      } catch { /* no thumbnail for this file */ }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
}

/** Launch-time silent scan: only if enabled, available and the permission was already granted. */
export async function autoScan(): Promise<void> {
  if (!getSettings().library.autoScan) return;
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
