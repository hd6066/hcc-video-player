import { removeVaultFiles } from './vault';
import { db } from '../db';
import { getSettings } from '../settings';
import type { Kind, MediaItem } from '../types';
import { baseName, extOf, kindOf, mimeOf } from './util';
import { decodeText, langFromName, parseSubs } from './subs';
import { sha1Hex } from './crypto';
import { toast } from './toast';

/** Files available in this session (picked via <input> or resolved from a handle). */
export const memFiles = new Map<string, Blob>();

export interface PickedFile { file: File; folder: string; handle?: unknown }
export interface ImportProgress { done: number; total: number; current: string }
export type Progress = ImportProgress;

type FsDir = { entries(): AsyncIterable<[string, FsEntry]> };
type FsEntry = { kind: 'file' | 'directory'; getFile?: () => Promise<File> } & Partial<FsDir>;
const w = window as unknown as {
  showDirectoryPicker?: (o?: object) => Promise<FsDir & { name: string }>;
  showOpenFilePicker?: (o?: object) => Promise<{ getFile(): Promise<File> }[]>;
};

export const mediaKey = (f: { name: string; size: number; lastModified: number }) => `${f.name}|${f.size}|${f.lastModified}`;

/** <input type=file> picker. Works in every browser and in the Android WebView (system file chooser / SAF). */
export function pickFilesInput(opts: { multiple?: boolean; accept?: string; directory?: boolean }): Promise<File[]> {
  return new Promise((resolve) => {
    const i = document.createElement('input');
    i.type = 'file';
    i.multiple = !!opts.multiple || !!opts.directory;
    if (opts.accept) i.accept = opts.accept;
    if (opts.directory) (i as HTMLInputElement & { webkitdirectory: boolean }).webkitdirectory = true;
    i.onchange = () => resolve(Array.from(i.files ?? []));
    i.addEventListener('cancel', () => resolve([]));
    i.click();
  });
}

export async function pickFiles(): Promise<PickedFile[]> {
  if (w.showOpenFilePicker) {
    try {
      const hs = await w.showOpenFilePicker({
        multiple: true,
        types: [{ description: 'Media & subtitles', accept: { '*/*': ['.mp4', '.m4v', '.mkv', '.avi', '.mov', '.webm', '.ts', '.3gp', '.mpg', '.mpeg', '.ogv', '.flv', '.wmv', '.mp3', '.m4a', '.aac', '.wav', '.flac', '.ogg', '.oga', '.opus', '.wma', '.srt', '.vtt', '.ass', '.ssa'] } }],
      });
      return Promise.all(hs.map(async (h) => ({ file: await h.getFile(), folder: 'Picked files', handle: h })));
    } catch { return []; }
  }
  const files = await pickFilesInput({ multiple: true, accept: 'video/*,audio/*,.mkv,.srt,.vtt,.ass,.ssa,.ts,.3gp' });
  return files.map((file) => ({ file, folder: 'Picked files' }));
}

async function walk(dir: FsDir, path: string, out: PickedFile[], depth: number) {
  for await (const [name, h] of dir.entries()) {
    if (name.startsWith('.')) continue;
    if (h.kind === 'directory') { if (depth < 8) await walk(h as FsDir, path ? `${path}/${name}` : name, out, depth + 1); }
    else if (kindOf(name) && h.getFile) out.push({ file: await h.getFile(), folder: path, handle: h });
  }
}

/** Folder import. The user explicitly chooses the folder; nothing outside it is read. */
export async function pickFolder(): Promise<PickedFile[]> {
  if (w.showDirectoryPicker) {
    try {
      const dir = await w.showDirectoryPicker({ mode: 'read' });
      const out: PickedFile[] = [];
      await walk(dir, dir.name, out, 0);
      return out;
    } catch { return []; }
  }
  // Android WebView / most mobile browsers cannot pick a folder: be explicit instead of pretending.
  toast('This device/WebView cannot pick a whole folder. Select the video files instead (long-press to multi-select). Full folder scan needs the native Android plugin.', 6000);
  const files = await pickFilesInput({ multiple: true, accept: 'video/*,audio/*,.mkv,.srt,.vtt,.ass,.ssa,.ts,.3gp' });
  return files.map((file) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath ?? '';
    const parts = rel.split('/'); parts.pop();
    return { file, folder: parts.join('/') || 'Imported' };
  });
}

interface Meta { duration: number; width: number; height: number; thumb?: Blob; ok: boolean }

function loadMeta(file: Blob, kind: Kind): Promise<Meta> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement(kind === 'video' ? 'video' : 'audio') as HTMLVideoElement;
    el.preload = 'metadata'; el.muted = true; (el as HTMLVideoElement).playsInline = true;
    let settled = false;
    const done = (m: Meta) => { if (settled) return; settled = true; clearTimeout(timer); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); resolve(m); };
    const timer = setTimeout(() => done({ duration: 0, width: 0, height: 0, ok: false }), 9000);
    el.onerror = () => done({ duration: 0, width: 0, height: 0, ok: false });
    el.onloadedmetadata = () => {
      const base = { duration: isFinite(el.duration) ? el.duration : 0, width: el.videoWidth || 0, height: el.videoHeight || 0, ok: true };
      if (kind === 'audio') return done(base);
      el.currentTime = Math.min(Math.max(base.duration * 0.1, 0.5), 10);
    };
    el.onseeked = () => {
      const base = { duration: isFinite(el.duration) ? el.duration : 0, width: el.videoWidth, height: el.videoHeight, ok: true };
      try {
        const cw = 320, ch = Math.round((cw * (el.videoHeight || 9)) / (el.videoWidth || 16));
        const c = document.createElement('canvas'); c.width = cw; c.height = ch;
        c.getContext('2d')!.drawImage(el, 0, 0, cw, ch);
        c.toBlob((b) => done({ ...base, thumb: b ?? undefined }), 'image/jpeg', 0.7);
      } catch { done(base); }
    };
    el.src = url;
  });
}

async function partialHash(f: Blob): Promise<string> {
  const head = await f.slice(0, 262144).arrayBuffer();
  const tail = f.size > 524288 ? await f.slice(f.size - 262144).arrayBuffer() : new ArrayBuffer(0);
  const buf = new Uint8Array(head.byteLength + tail.byteLength + 8);
  buf.set(new Uint8Array(head)); buf.set(new Uint8Array(tail), head.byteLength);
  new DataView(buf.buffer).setFloat64(head.byteLength + tail.byteLength, f.size);
  return sha1Hex(buf.buffer);
}

const COPY_LIMIT = 2 * 1024 ** 3;

export interface ImportResult { added: number; skipped: number; subs: number; unsupported: number }
export async function importPicked(items: PickedFile[], onProgress?: (p: ImportProgress | null) => void, opts: { private?: boolean | 1 | 2 } = {}): Promise<ImportResult> {
  const sect: 0 | 1 | 2 = opts.private === 2 ? 2 : opts.private ? 1 : 0;
  const res: ImportResult = { added: 0, skipped: 0, subs: 0, unsupported: 0 };
  const media = items.filter((i) => ['video', 'audio'].includes(kindOf(i.file.name) ?? ''));
  const subs = items.filter((i) => kindOf(i.file.name) === 'sub');
  const mode = getSettings().library.importMode;
  const added = new Map<string, { key: string; folder: string; base: string }>();
  let done = 0;

  const one = async (it: PickedFile) => {
    const f = it.file;
    const key = mediaKey(f);
    const kind = kindOf(f.name) as Kind;
    onProgress?.({ done, total: media.length, current: f.name });
    memFiles.set(key, f);
    const existing = await db.media.get(key);
    added.set(key, { key, folder: it.folder, base: baseName(f.name) });
    if (existing) { res.skipped++; if (!existing.private && sect) await db.media.update(key, { private: sect }); return; }
    const meta = await loadMeta(f, kind);
    const shouldCopy = opts.private || mode === 'copy' || (mode === 'auto' && !it.handle);
    let stored: 0 | 1 = 0;
    if (shouldCopy && f.size <= COPY_LIMIT) { await db.blobs.put({ key, blob: f }); stored = 1; }
    else if (it.handle) await db.handles.put({ key, handle: it.handle });
    const row: MediaItem = {
      key, name: f.name, kind, size: f.size, duration: meta.duration, width: meta.width, height: meta.height,
      lastModified: f.lastModified, folder: it.folder || 'Imported', ext: extOf(f.name), mime: f.type || mimeOf(extOf(f.name)),
      addedAt: Date.now(), favorite: 0, hidden: 0, private: sect, source: 'local', stored,
      thumb: meta.thumb, hash: await partialHash(f).catch(() => undefined), unsupported: meta.ok ? 0 : 1, playCount: 0, lastPlayed: 0,
    };
    await db.media.put(row);
    res.added++; if (row.unsupported) res.unsupported++;
  };

  const queue = [...media];
  const worker = async () => { for (let it = queue.shift(); it; it = queue.shift()) { try { await one(it); } catch (e) { console.warn('import failed', it.file.name, e); } done++; } };
  await Promise.all([worker(), worker()]);
  onProgress?.({ done: media.length, total: media.length, current: '' });

  // automatic subtitle association: same folder, same base name (e.g. Movie.mkv + Movie.en.srt)
  let linked = 0;
  for (const s of subs) {
    const sBase = baseName(s.file.name).replace(/[._-](?:[a-z]{2,3}|english|hindi)$/i, '');
    const target = [...added.values()].find((a) => a.folder === s.folder && (a.base === baseName(s.file.name) || a.base === sBase));
    if (!target) continue;
    const cues = parseSubs(decodeText(await s.file.arrayBuffer()), s.file.name);
    if (!cues.length) continue;
    const dup = (await db.subs.where('key').equals(target.key).toArray()).some((r) => r.name === s.file.name);
    if (!dup) { await db.subs.add({ key: target.key, name: s.file.name, lang: langFromName(s.file.name), cues, origin: 'file' }); linked++; }
  }
  res.subs = linked;
  return res;
}

export async function addUrlItem(url: string, name: string, authEnc?: string): Promise<string> {
  const key = `url:${url}`;
  const ext = extOf(url.split('?')[0]);
  const existing = await db.media.get(key);
  const row: MediaItem = {
    key, name: name || url, kind: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'].includes(ext) ? 'audio' : 'video',
    size: 0, duration: 0, width: 0, height: 0, lastModified: Date.now(), folder: 'Network', ext, mime: mimeOf(ext),
    addedAt: existing?.addedAt ?? Date.now(), favorite: existing?.favorite ?? 0, hidden: 0, private: 0, source: 'url', url,
    authEnc: authEnc ?? existing?.authEnc, stored: 0, unsupported: 0, playCount: existing?.playCount ?? 0, lastPlayed: existing?.lastPlayed ?? 0,
  };
  await db.media.put(row);
  return key;
}

/** Register bytes that already live in app storage (downloads). */
export async function addStoredBlob(key: string, name: string, blob: Blob, source: 'download' | 'local' = 'download'): Promise<void> {
  const ext = extOf(name);
  const kind = (kindOf(name) === 'audio' ? 'audio' : 'video') as Kind;
  const meta = await loadMeta(blob, kind);
  await db.blobs.put({ key, blob });
  await db.media.put({
    key, name, kind, size: blob.size, duration: meta.duration, width: meta.width, height: meta.height, lastModified: Date.now(),
    folder: 'Downloads', ext, mime: blob.type || mimeOf(ext), addedAt: Date.now(), favorite: 0, hidden: 0, private: 0, source,
    stored: 1, thumb: meta.thumb, hash: await partialHash(blob).catch(() => undefined), unsupported: meta.ok ? 0 : 1, playCount: 0, lastPlayed: 0,
  });
}

export async function resolveBlob(m: MediaItem, interactive = true): Promise<Blob | null> {
  const mem = memFiles.get(m.key);
  if (mem) return mem;
  const stored = await db.blobs.get(m.key);
  if (stored) return stored.blob;
  const h = (await db.handles.get(m.key))?.handle as
    | { queryPermission(o: object): Promise<string>; requestPermission(o: object): Promise<string>; getFile(): Promise<File> } | undefined;
  if (h) {
    try {
      let p = await h.queryPermission({ mode: 'read' });
      if (p !== 'granted' && interactive) p = await h.requestPermission({ mode: 'read' });
      if (p === 'granted') { const f = await h.getFile(); memFiles.set(m.key, f); return f; }
    } catch { /* fall through */ }
  }
  return null;
}

export async function relinkFile(m: MediaItem): Promise<boolean> {
  const [f] = await pickFilesInput({ accept: m.kind === 'video' ? 'video/*,.mkv,.ts,.3gp' : 'audio/*' });
  if (!f) return false;
  if (f.name !== m.name || f.size !== m.size) { toast('Selected file does not match the original (name/size).'); return false; }
  memFiles.set(m.key, f);
  return true;
}

export async function removeMedia(keys: string[]) {
  const vf = ((await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[]).map((m) => m.vaultFile ?? '').filter(Boolean);
  if (vf.length) await removeVaultFiles(vf); // files that live in the Vault folder are deleted for good
  await db.transaction('rw', [db.media, db.blobs, db.handles, db.positions, db.subs, db.perVideo, db.skips], async () => {
    await db.media.bulkDelete(keys); await db.blobs.bulkDelete(keys); await db.handles.bulkDelete(keys);
    await db.positions.bulkDelete(keys); await db.perVideo.bulkDelete(keys); await db.skips.bulkDelete(keys);
    for (const k of keys) await db.subs.where('key').equals(k).delete();
  });
  keys.forEach((k) => memFiles.delete(k));
}

/** Copy bytes into app storage and flag private. Original file on the device is NOT touched (web apps cannot delete it). */
export async function moveToPrivate(keys: string[], toPrivate = true, section: 1 | 2 = 1): Promise<number> {
  if (!toPrivate) { await moveOutOfPrivate(keys); return keys.length; }
  let n = 0;
  for (const k of keys) {
    const m = await db.media.get(k);
    if (!m) continue;
    if (m.source === 'local' && !m.stored) {
      const blob = await resolveBlob(m);
      if (!blob) { toast(`Could not read ${m.name}`); continue; }
      await db.blobs.put({ key: k, blob }); await db.handles.delete(k);
    }
    await db.media.update(k, m.source === 'mediastore' ? { private: section } : { private: section, stored: m.source === 'url' ? 0 : 1 });
    n++;
  }
  // resume points and play history of these files must vanish from Continue watching / Recent outside the Vault too
  await db.positions.where('key').anyOf(keys).modify({ private: section });
  await db.history.where('key').anyOf(keys).modify({ private: section });
  return n;
}

export async function moveOutOfPrivate(keys: string[]) {
  await db.media.where('key').anyOf(keys).modify({ private: 0 });
  await db.positions.where('key').anyOf(keys).modify({ private: 0 }); // resume points come back; the private play history stays private
}

// --- thumbnail object-URL cache (LRU) ---
const urlCache = new Map<string, string>();
export function thumbUrl(key: string, blob?: Blob): string | undefined {
  if (!blob) return undefined;
  const hit = urlCache.get(key);
  if (hit) { urlCache.delete(key); urlCache.set(key, hit); return hit; }
  const u = URL.createObjectURL(blob);
  urlCache.set(key, u);
  if (urlCache.size > 160) { const [k0, v0] = urlCache.entries().next().value as [string, string]; URL.revokeObjectURL(v0); urlCache.delete(k0); }
  return u;
}

export async function findDuplicateGroups(): Promise<MediaItem[][]> {
  const all = await db.media.where('source').notEqual('url').toArray();
  const g = new Map<string, MediaItem[]>();
  for (const m of all) {
    const k = m.hash ? `h:${m.hash}` : `n:${m.name}|${m.size}`;
    g.set(k, [...(g.get(k) ?? []), m]);
  }
  return [...g.values()].filter((x) => x.length > 1);
}

export const findDuplicates = findDuplicateGroups;
export function clearThumbCache() { urlCache.forEach((u) => URL.revokeObjectURL(u)); urlCache.clear(); }
