import { db } from '../db';
import { getSettings } from '../settings';
import { addStoredBlob } from './files';
import { extOf, fileNameFromUrl, mimeOf } from './util';
import { toast } from './toast';

const active = new Map<number, AbortController>();
const MAX_PARALLEL = 2;

export async function usedBytes(): Promise<number> {
  let n = 0;
  await db.blobs.each((b) => { n += b.blob.size; });
  await db.dlChunks.each((c) => { n += c.blob.size; });
  return n;
}

export async function addDownload(url: string, name?: string): Promise<number> {
  if (/\.(m3u8|mpd)(\?|$)/i.test(url)) throw new Error('HLS/DASH streams cannot be saved here. Only direct file links you have permission to download are supported.');
  if (!/^https?:\/\//i.test(url)) throw new Error('Enter a valid http(s) link.');
  const limit = getSettings().admin.storageLimitMB;
  if (limit > 0 && (await usedBytes()) > limit * 1024 * 1024) throw new Error(`Storage limit of ${limit} MB reached.`);
  const id = await db.downloads.add({ url, name: name?.trim() || fileNameFromUrl(url), status: 'queued', received: 0, total: 0, createdAt: Date.now() });
  void pump();
  return id;
}

export async function pump() {
  if (!getSettings().admin.features.downloads) return;
  const running = [...active.keys()].length;
  if (running >= MAX_PARALLEL) return;
  const next = await db.downloads.where('status').equals('queued').first();
  if (next?.id != null && !active.has(next.id)) { void run(next.id); void pump(); }
}

export function pauseDownload(id: number) {
  active.get(id)?.abort();
  void db.downloads.update(id, { status: 'paused' });
}
export async function resumeDownload(id: number) { await db.downloads.update(id, { status: 'queued', error: undefined }); void pump(); }
export async function deleteDownload(id: number) {
  active.get(id)?.abort();
  const row = await db.downloads.get(id);
  await db.dlChunks.where('dl').equals(id).delete();
  if (row?.mediaKey) {
    await db.blobs.delete(row.mediaKey);
    await db.media.delete(row.mediaKey);
  }
  await db.downloads.delete(id);
}

async function run(id: number) {
  const row = await db.downloads.get(id);
  if (!row || row.status === 'done') return;
  const ac = new AbortController();
  active.set(id, ac);
  await db.downloads.update(id, { status: 'downloading', error: undefined });
  let pending: Blob[] = [];
  let pendingSize = 0;
  let idx = await db.dlChunks.where('dl').equals(id).count();
  let received = 0;
  await db.dlChunks.where('dl').equals(id).each((c) => { received += c.blob.size; });
  let total = row.total;
  let ctype = '';
  const flush = async () => {
    if (!pendingSize) return;
    await db.dlChunks.add({ dl: id, idx: idx++, blob: new Blob(pending) });
    received += pendingSize; pending = []; pendingSize = 0;
  };
  try {
    const res = await fetch(row.url, { headers: received > 0 ? { Range: `bytes=${received}-` } : {}, signal: ac.signal });
    if (received > 0 && res.status !== 206) { await db.dlChunks.where('dl').equals(id).delete(); received = 0; idx = 0; }
    if (!res.ok) throw new Error(`Server replied ${res.status}`);
    const len = Number(res.headers.get('content-length') ?? 0);
    total = len ? received + len : 0;
    ctype = res.headers.get('content-type') ?? '';
    const reader = res.body!.getReader();
    let lastUi = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending.push(new Blob([value as BlobPart])); pendingSize += value.length;
      const now = Date.now();
      if (now - lastUi > 400) { lastUi = now; await db.downloads.update(id, { received: received + pendingSize, total }); }
      if (pendingSize >= 4 * 1024 * 1024) await flush();
    }
    await flush();
    const chunks = await db.dlChunks.where('dl').equals(id).sortBy('idx');
    const name = row.name;
    const blob = new Blob(chunks.map((c) => c.blob), { type: ctype.split(';')[0] || mimeOf(extOf(name)) });
    const key = `dl:${id}:${name}`;
    await addStoredBlob(key, name, blob, 'download');
    await db.dlChunks.where('dl').equals(id).delete();
    await db.downloads.update(id, { status: 'done', received: blob.size, total: blob.size, mediaKey: key });
    toast(`Downloaded: ${name}`);
  } catch (e) {
    const err = e as Error;
    if (err.name === 'AbortError') { await flush().catch(() => 0); await db.downloads.update(id, { status: 'paused', received }); }
    else await db.downloads.update(id, { status: 'error', error: `${err.message}. If this is a CORS error the server does not allow in-app downloads.` });
  } finally {
    active.delete(id);
    void pump();
  }
}

/** Interrupted downloads (app closed) become paused, and resume automatically when enabled. */
export async function recoverDownloads() {
  await db.downloads.where('status').equals('downloading').modify({ status: 'paused' });
  if (getSettings().autoResumeDownloads) await db.downloads.where('status').equals('paused').modify({ status: 'queued' });
  window.addEventListener('online', () => { if (getSettings().autoResumeDownloads) void db.downloads.where('status').equals('paused').modify({ status: 'queued' }).then(pump); });
  void pump();
}
