import { db } from '../db';
import { getSettings } from '../settings';
import { mediaStoreUrl } from './mediastore';
import { moveOutOfPrivate, moveToPrivate } from './files';
import { B, S, V, isEncFile, onBeforeSafeLock, safeRefresh, rekey, removeVaultFiles, safeKeysKnown, safeReadyFor, safeState, vaultFreeBytes, vaultNativeAvailable, vaultThumbUrl, vaultUrl, vaultWhyNot, vlog, withProgress } from './vault';
import { mimeOf } from './util';
import { noteBackup } from './vaultReminder';
import type { ImageItem, MediaItem } from '../types';
import type { Table } from 'dexie';
import { Capacitor } from '@capacitor/core';

const idOfKey = (k: string) => Number(k.split(':')[2]);
const MB = 1024 * 1024;
const imgUrl = (id: number) => `/_hcc_media_/image/${id}`;
const imgThumb = (id: number) => `/_hcc_thumb_/i/${id}`;

const WARN = (n: number, removing: boolean) => removing
  ? `Move ${n} file(s) into the Vault?\n\nThey are copied into this app's private storage. Then Android asks you to delete the originals, so they disappear from the Gallery and from every other app.\n\nAfter that they exist ONLY inside this app. Uninstalling the app or clearing its data deletes them for good, and they are not part of any backup.`
  : `Move ${n} file(s) into the Vault?\n\nThey are copied into this app's private storage and hidden inside the app. The originals are NOT removed, so other apps can still see them (turn on "Remove from Gallery" to hide them everywhere).`;

const WARN_SAFE = (n: number, removing: boolean) => `Move ${n} file(s) into the Vault?\n\nThey are ENCRYPTED (AES-256) into the hidden folder .HCC_Vault on your phone. ${removing ? 'Then Android asks you to delete the originals, so they disappear from the Gallery and from every other app.' : 'The originals are NOT removed (turn on "Remove from Gallery" to hide them everywhere).'}\n\nThey stay safe if the app is uninstalled and come back after reinstalling with your PIN. If you forget the PIN they cannot be opened by anyone.`;

/** The part of a row that is worth restoring after a reinstall (no URLs: they are rebuilt). Stored encrypted next to the file. */
function metaOf(r: MediaItem | ImageItem): string {
  const o = { ...r } as unknown as Record<string, unknown>;
  for (const k of ['url', 'thumb', 'vaultPath', 'vaultFile', 'vaultOrig', 'authEnc', 'stored']) delete o[k];
  return JSON.stringify(o);
}

/* ---------------- playback details (position, history, bookmarks, notes, settings) kept in the same encrypted details ---------------- */

const STATE_MAX = 40_000; // bytes of JSON per file; the oldest bookmarks, notes and history entries are dropped first
const cut = (v: unknown, n: number) => (typeof v === 'string' ? v.slice(0, n) : '');

/** What the app knows about one video / audio file besides its list row. Keys are left out: they are new after a reinstall. */
async function stateOf(key: string): Promise<Record<string, unknown> | null> {
  const [pos, hist, bms, notes, pv, sk, ln] = await Promise.all([
    db.positions.get(key), db.history.where('key').equals(key).toArray(), db.bookmarks.where('key').equals(key).toArray(),
    db.notes.where('key').equals(key).toArray(), db.perVideo.get(key), db.skips.get(key), db.learning.get(key),
  ]);
  const build = (cap: number) => {
    const st: Record<string, unknown> = {};
    if (pos) st.pos = { p: pos.position, d: pos.duration, u: pos.updatedAt, c: pos.completed };
    if (hist.length) st.hist = hist.map((h) => h.at).sort((a, b) => b - a).slice(0, Math.min(cap, 30));
    if (bms.length) st.bm = bms.slice(-cap).map((b) => ({ t: b.t, l: cut(b.label, 200), k: b.kind, x: cut(b.text, 1000), a: cut(b.author, 80), c: b.createdAt }));
    if (notes.length) st.nt = notes.slice(-cap).map((n) => ({ t: n.t, x: cut(n.text, 4000), c: n.createdAt }));
    if (pv) { const { key: _k, subId: _s, ...rest } = pv; if (Object.keys(rest).length) st.pv = rest; }
    if (sk) { const { key: _k, ...rest } = sk; if (Object.keys(rest).length) st.sk = rest; }
    if (ln) st.ln = { w: ln.watched, c: ln.completed, a: ln.lastAt };
    return st;
  };
  for (const cap of [200, 80, 30, 10, 0]) {
    const st = build(cap);
    if (!Object.keys(st).length) return null;
    if (JSON.stringify(st).length <= STATE_MAX) return st;
  }
  return null;
}

/** The encrypted details of a video / audio row: the row itself plus its playback details. */
async function metaFull(m: MediaItem): Promise<string> {
  const o = JSON.parse(metaOf(m)) as Record<string, unknown>;
  const st = await stateOf(m.key);
  if (st) o.state = st;
  return JSON.stringify(o);
}

/** Gives back the playback details found in a restored file's details. Returns true when anything was restored. */
async function applyState(key: string, section: 1 | 2, raw: unknown): Promise<boolean> {
  if (!raw || typeof raw !== 'object') return false;
  const st = raw as Record<string, unknown>;
  const rec = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
  let any = false;
  quiet++; // these rows come FROM the encrypted details: writing them back would be pointless
  try {
  await db.transaction('rw', [db.positions, db.history, db.bookmarks, db.notes, db.perVideo, db.skips, db.learning], async () => {
    const p = rec(st.pos);
    if (typeof p.p === 'number') { await db.positions.put({ key, position: num(p.p), duration: num(p.d), updatedAt: num(p.u) || Date.now(), completed: p.c === 1 ? 1 : 0, private: section }); any = true; }
    if (Array.isArray(st.hist)) { const rows = (st.hist as unknown[]).filter((a) => typeof a === 'number').map((a) => ({ key, at: a as number, private: section })); if (rows.length) { await db.history.bulkAdd(rows); any = true; } }
    if (Array.isArray(st.bm)) {
      const kinds = ['bookmark', 'doubt', 'chapter', 'revise', 'comment'];
      const rows = (st.bm as unknown[]).map(rec).filter((b) => typeof b.t === 'number').map((b) => ({ key, t: num(b.t), label: str(b.l), kind: (kinds.includes(str(b.k)) ? str(b.k) : 'bookmark') as 'bookmark', text: str(b.x) || undefined, author: str(b.a) || undefined, createdAt: num(b.c) || Date.now() }));
      if (rows.length) { await db.bookmarks.bulkAdd(rows); any = true; }
    }
    if (Array.isArray(st.nt)) {
      const rows = (st.nt as unknown[]).map(rec).filter((n) => typeof n.x === 'string').map((n) => ({ key, t: typeof n.t === 'number' ? n.t : null, text: str(n.x), createdAt: num(n.c) || Date.now() }));
      if (rows.length) { await db.notes.bulkAdd(rows); any = true; }
    }
    const pv = rec(st.pv); if (Object.keys(pv).length) { await db.perVideo.put({ ...pv, key } as never); any = true; }
    const sk = rec(st.sk); if (Object.keys(sk).length) { await db.skips.put({ ...sk, key } as never); any = true; }
    const ln = rec(st.ln); if (Object.keys(ln).length) { await db.learning.put({ key, watched: num(ln.w), completed: ln.c === 1 ? 1 : 0, lastAt: num(ln.a) }); any = true; }
  });
  } finally { quiet--; }
  return any;
}

/* Which files have playback details that are not yet written into their encrypted details. Kept in localStorage, so a lock, a closed app or a
   restart does not lose the list: the details are written the next time the Vault key is open. */
const DIRTY_K = 'hcc.vstate.dirty';
const dirty = new Set<string>((() => { try { const a = JSON.parse(localStorage.getItem(DIRTY_K) || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; } })());
const saveDirty = () => { try { localStorage.setItem(DIRTY_K, JSON.stringify([...dirty].slice(-500))); } catch { /* ignore */ } };
let stateTimer: ReturnType<typeof setTimeout> | undefined;
const encKeyCache = new Map<string, { v: boolean; t: number }>();

async function isEncKey(key: string): Promise<boolean> {
  const c = encKeyCache.get(key);
  if (c && Date.now() - c.t < 60_000) return c.v;
  const r = (await db.media.get(key)) ?? (await db.images.get(key));
  const v = !!r && isEncFile(r.vaultFile);
  if (encKeyCache.size > 500) encKeyCache.clear();
  encKeyCache.set(key, { v, t: Date.now() });
  return v;
}

/** Remember that this file's playback details changed (only files that are encrypted in the Vault are tracked). */
let quiet = 0;
const addDirty = (key: string) => {
  dirty.add(key); saveDirty();
  if (!stateTimer) stateTimer = setTimeout(() => { stateTimer = undefined; void flushVaultState(); }, 30_000);
};
export function markVaultState(key: string, force = false): void {
  if (!key || quiet) return;
  if (force) { encKeyCache.delete(key); addDirty(key); return; } // the caller knows the file: listed at once, so it can be written right away
  setTimeout(() => { void isEncKey(key).then((y) => { if (y) addDirty(key); }).catch(() => undefined); }, 0);
}

let flushing: Promise<void> | null = null;
/** Writes the pending playback details into the encrypted details of their files (needs the file's Vault section to be open; others stay pending). */
export function flushVaultState(): Promise<void> | undefined {
  if (!dirty.size) return undefined;
  if (flushing) return flushing;
  const a = safeState();
  if (!a.plugin || !a.granted || !(a.unlocked1 || a.unlocked2)) return undefined;
  flushing = (async () => {
    try {
      for (const key of [...dirty]) {
        const med = await db.media.get(key);
        const row = med ?? (await db.images.get(key));
        if (!row || !isEncFile(row.vaultFile)) { dirty.delete(key); continue; }
        try { await S.safeMeta({ file: row.vaultFile!, meta: med ? await metaFull(med) : metaOf(row) }); dirty.delete(key); } catch { /* that section is closed: stays pending */ }
      }
    } finally { saveDirty(); flushing = null; }
  })();
  return flushing;
}

/** Why the files went to the older, unencrypted storage (empty when Safe storage was used or is not relevant). */
function safeHint(): string {
  const a = safeState();
  if (!a.plugin) return '';
  if (!a.granted) return ' They are NOT encrypted and will be lost if the app is uninstalled. Open "Safe storage" in the Vault to turn that on.';
  return ' They are NOT encrypted yet because the Vault key was not open. Open the Vault again with your PIN.';
}

/** Sets the flag in the database only (web files, downloads, links): nothing is copied or deleted on the phone. */
async function flagImages(keys: string[], section: 0 | 1 | 2) { await db.images.where('key').anyOf(keys).modify({ vault: section }); }

/** Puts videos / audio into Vault section `section`. Returns a message for the toast, or '' if the person cancelled. */
export async function addMediaToVault(keys: string[], section: 1 | 2): Promise<string> {
  const rows = ((await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[]);
  const dev = rows.filter((m) => m.source === 'mediastore');
  const rest = rows.filter((m) => m.source !== 'mediastore').map((m) => m.key);
  const real = dev.length > 0 && await vaultNativeAvailable();
  const removing = real && getSettings().security.vaultHide;
  const enc = real && await safeReadyFor(section);
  vlog(`add ${rows.length} file(s): ${dev.length} from the phone, ${rest.length} other; real storage ${real ? 'ON' : 'OFF'}; encrypted ${enc ? 'ON' : 'OFF'}; remove originals ${removing ? 'ON' : 'OFF'}${real ? '' : ' (' + vaultWhyNot() + ')'}`);
  if (real && !confirm((enc ? WARN_SAFE : WARN)(dev.length, removing))) { vlog('cancelled at the confirm box'); return ''; }
  let n = 0;
  if (rest.length) n += await moveToPrivate(rest, true, section);
  if (!dev.length) return `${n} file(s) moved to the Vault. They are gone from every list outside.`;
  if (!real) { n += await moveToPrivate(dev.map((m) => m.key), true, section); return `${n} file(s) hidden inside the app only. The originals are still in the Gallery: ${vaultWhyNot() || 'real Vault storage is not available'}`; }
  const need = dev.reduce((t, m) => t + (m.size || 0), 0);
  if (need + 200 * MB > await vaultFreeBytes()) return `Not enough free space for ${Math.round(need / MB)} MB. Nothing was moved.`;
  const r = await withProgress('Moving into the Vault', dev.length, async () => {
    if (enc) {
      const items = await Promise.all(dev.map(async (m) => ({ key: m.key, kind: m.kind, id: idOfKey(m.key), name: m.name, size: m.size, meta: await metaFull(m) })));
      const x = await S.safeCopyIn({ section, items });
      return { items: x.items.map((c) => ({ key: c.key, file: c.file, path: '' })), failed: x.failed };
    }
    return V.vaultCopyIn({ items: dev.map((m) => ({ key: m.key, kind: m.kind, id: idOfKey(m.key), name: m.name, size: m.size })) });
  });
  vlog(`copied ${r.items.length} into ${enc ? 'encrypted' : 'app'} storage, ${r.failed.length} failed`);
  for (const c of r.items) {
    encKeyCache.delete(c.key);
    await db.media.update(c.key, { source: 'vault', private: section, vaultFile: c.file, vaultPath: c.path, vaultOrig: 1, url: vaultUrl(c.file), stored: 0 });
    await db.positions.where('key').equals(c.key).modify({ private: section });
    await db.history.where('key').equals(c.key).modify({ private: section });
  }
  n += r.items.length;
  let msg = `${n} file(s) moved to the Vault${enc ? ' (encrypted)' : ''}. They are gone from every list outside.`;
  if (!enc && r.items.length) msg += safeHint();
  if (r.failed.length) msg += ` ${r.failed.length} could not be copied and stayed where they were.`;
  if (removing && r.items.length) msg += await removeOriginals(r.items.map((c) => c.key), (k) => dev.find((m) => m.key === k)!.kind);
  else if (r.items.length) msg += ' The originals were kept (the "Also remove from Gallery" switch is off).';
  return msg;
}

/** Asks Android to delete the originals of files that are already safe inside the Vault. */
type DelItem = { kind: string; id: number };
type DelState = 'ok' | 'already' | 'refused' | 'gone' | 'noanswer';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Asks Android to delete the originals and does not rely on its answer alone: while the system box is open (or when it never
 * shows, because Android may skip it for files this app owns) the app also checks every 1.5 s whether the originals are gone.
 */
async function askAndroidToDelete(items: DelItem[]): Promise<DelState> {
  let stop = false;
  const answer = V.vaultDeleteOriginals({ items }).then(
    (d): DelState => (d.ok ? (d.already ? 'already' : 'ok') : 'refused'),
    (e: unknown): DelState => { if (stop) return 'noanswer'; throw e; },
  );
  const watch = (async (): Promise<DelState> => {
    for (let i = 0; i < 60 && !stop; i++) {
      await sleep(1500);
      try { const c = await V.vaultCheck({ items }); if (!stop && c.exist.length === 0) return 'gone'; } catch { /* plugin without vaultCheck: rely on the answer */ }
    }
    return 'noanswer';
  })();
  try { return await Promise.race([answer, watch]); } finally { stop = true; }
}

async function stageNote(items: DelItem[]): Promise<string> {
  try { return (await V.vaultCheck({ items: [] })).stage; } catch { return ''; }
}

async function clearOrig(keys: string[], photos: boolean): Promise<void> {
  for (const k of keys) await (photos ? db.images.update(k, { vaultOrig: 0 }) : db.media.update(k, { vaultOrig: 0 }));
}

async function removeOriginals(keys: string[], kindOf: (k: string) => string, photos = false): Promise<string> {
  try {
    const items = keys.map((k) => ({ kind: kindOf(k), id: idOfKey(k) }));
    vlog(`asking Android to delete ${keys.length} original(s)`);
    const st = await askAndroidToDelete(items);
    vlog(`result: ${st}; Android side: ${await stageNote(items)}`);
    if (st === 'ok' || st === 'gone') { await clearOrig(keys, photos); return ' Removed from the Gallery.'; }
    if (st === 'already') { await clearOrig(keys, photos); return ' Android found no originals to delete (they were already gone, or this app cannot see them).'; }
    if (st === 'refused') return ' You tapped "Don\'t allow", so the originals are still in the Gallery. The files are hidden inside the app; tap the amber banner in the Vault to try again.';
    return ' Android did not answer, and the originals are still there. The files are hidden inside the app; tap the amber banner in the Vault to try again.';
  } catch (e) { vlog(`delete request failed: ${(e as Error).message}`); return ` The originals could not be removed: ${(e as Error).message}`; }
}
export async function removePendingOriginals(section: number): Promise<string> {
  const media = await db.media.where('private').equals(section).filter((m) => m.source === 'vault' && m.vaultOrig === 1).toArray();
  const imgs = (await db.images.toArray()).filter((i) => i.vault === section && !!i.vaultFile && i.vaultOrig === 1);
  if (!media.length && !imgs.length) return 'Nothing to remove.';
  let msg = '';
  try {
    const items = [...media.map((m) => ({ kind: m.kind, id: idOfKey(m.key) })), ...imgs.map((i) => ({ kind: 'image', id: idOfKey(i.key) }))];
    vlog(`retry: asking Android to delete ${items.length} original(s)`);
    const st = await askAndroidToDelete(items);
    vlog(`result: ${st}; Android side: ${await stageNote(items)}`);
    if (st === 'refused') return 'Cancelled. The originals are still in the Gallery.';
    if (st === 'noanswer') return 'Android did not answer. The originals are still in the Gallery.';
    for (const m of media) await db.media.update(m.key, { vaultOrig: 0 });
    for (const i of imgs) await db.images.update(i.key, { vaultOrig: 0 });
    msg = `Removed ${media.length + imgs.length} original(s) from the Gallery.`;
  } catch (e) { msg = (e as Error).message; }
  return msg;
}
export async function pendingOriginals(section: number): Promise<number> {
  if (!section) return 0;
  const a = await db.media.where('private').equals(section).filter((m) => m.source === 'vault' && m.vaultOrig === 1).count();
  const b = (await db.images.toArray()).filter((i) => i.vault === section && !!i.vaultFile && i.vaultOrig === 1).length;
  return a + b;
}

/** Takes videos / audio out of the Vault. Files that were really moved go back into the Gallery. */
export async function takeMediaOut(keys: string[]): Promise<string> {
  const rows = ((await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[]);
  const real = rows.filter((m) => m.source === 'vault' && !!m.vaultFile);
  const soft = rows.filter((m) => !(m.source === 'vault' && m.vaultFile)).map((m) => m.key);
  if (soft.length) await moveOutOfPrivate(soft);
  if (!real.length) return `${soft.length} file(s) moved out of the Vault.`;
  const r = await withProgress('Moving out of the Vault', real.length, () => copyOutAny(real.map((m) => ({ key: m.key, kind: m.kind, file: m.vaultFile!, name: m.name, mime: m.mime, rel: m.folder, origId: m.vaultOrig === 1 ? idOfKey(m.key) : 0 }))));
  for (const c of r.items) {
    const old = real.find((m) => m.key === c.key)!;
    const nk = `ms:${old.kind}:${c.newId}`;
    await rekey(c.key, nk);
    await db.media.where('key').equals(nk).modify((m: MediaItem) => { m.source = 'mediastore'; m.private = 0; m.url = mediaStoreUrl(old.kind, c.newId); m.folder = (c.folder || m.folder).replace(/\/+$/, ''); delete m.vaultFile; delete m.vaultPath; delete m.vaultOrig; });
    await db.positions.where('key').equals(nk).modify({ private: 0 });
  }
  let msg = `${soft.length + r.items.length} file(s) moved out of the Vault.`;
  if (r.items.length) msg += ' They are back in the Gallery.';
  if (r.failed.length) msg += ` ${r.failed.length} could not be restored and stay in the Vault.`;
  return msg;
}

/* ---------------- photos ---------------- */
export async function addImagesToVault(keys: string[], section: 1 | 2): Promise<string> {
  const rows = ((await db.images.bulkGet(keys)).filter(Boolean) as ImageItem[]);
  const real = rows.length > 0 && await vaultNativeAvailable();
  const removing = real && getSettings().security.vaultHide;
  const enc = real && await safeReadyFor(section);
  vlog(`add ${rows.length} photo(s); real storage ${real ? 'ON' : 'OFF'}; encrypted ${enc ? 'ON' : 'OFF'}; remove originals ${removing ? 'ON' : 'OFF'}${real ? '' : ' (' + vaultWhyNot() + ')'}`);
  if (!real) { await flagImages(keys, section); return `${keys.length} photo(s) hidden inside the app only. The originals are still in the Gallery: ${vaultWhyNot() || 'real Vault storage is not available'}`; }
  if (!confirm((enc ? WARN_SAFE : WARN)(rows.length, removing).replace('file(s)', 'photo(s)'))) return '';
  const need = rows.reduce((t, i) => t + (i.size || 0), 0);
  if (need + 200 * MB > await vaultFreeBytes()) return `Not enough free space for ${Math.round(need / MB)} MB. Nothing was moved.`;
  const r = await withProgress('Moving photos into the Vault', rows.length, async () => {
    if (enc) {
      const x = await S.safeCopyIn({ section, items: rows.map((i) => ({ key: i.key, kind: 'image', id: idOfKey(i.key), name: i.name, size: i.size, meta: metaOf(i) })) });
      return { items: x.items.map((c) => ({ key: c.key, file: c.file, path: '' })), failed: x.failed };
    }
    return V.vaultCopyIn({ items: rows.map((i) => ({ key: i.key, kind: 'image', id: idOfKey(i.key), name: i.name, size: i.size })) });
  });
  for (const c of r.items) await db.images.update(c.key, { vault: section, vaultFile: c.file, vaultPath: c.path, vaultOrig: 1, url: vaultUrl(c.file), thumb: vaultThumbUrl(c.file) });
  let msg = `${r.items.length} photo(s) moved to the Vault${enc ? ' (encrypted)' : ''}. They are gone from Photos.`;
  if (!enc && r.items.length) msg += safeHint();
  if (r.failed.length) msg += ` ${r.failed.length} could not be copied and stayed where they were.`;
  vlog(`copied ${r.items.length} photo(s) into app storage, ${r.failed.length} failed`);
  if (removing && r.items.length) msg += await removeOriginals(r.items.map((c) => c.key), () => 'image', true);
  else if (r.items.length) msg += ' The originals were kept (the "Also remove from Gallery" switch is off).';
  return msg;
}

export async function takeImagesOut(keys: string[]): Promise<string> {
  const rows = ((await db.images.bulkGet(keys)).filter(Boolean) as ImageItem[]);
  const real = rows.filter((i) => !!i.vaultFile);
  const soft = rows.filter((i) => !i.vaultFile).map((i) => i.key);
  if (soft.length) await flagImages(soft, 0);
  if (!real.length) return `${soft.length} photo(s) moved out of the Vault.`;
  const r = await withProgress('Moving photos out of the Vault', real.length, () => copyOutAny(real.map((i) => ({ key: i.key, kind: 'image', file: i.vaultFile!, name: i.name, mime: i.mime, rel: i.folder, origId: i.vaultOrig === 1 ? idOfKey(i.key) : 0 }))));
  for (const c of r.items) {
    const nk = `ms:image:${c.newId}`;
    await rekey(c.key, nk);
    await db.images.where('key').equals(nk).modify((i: ImageItem) => { i.vault = 0; i.url = imgUrl(c.newId); i.thumb = imgThumb(c.newId); i.folder = (c.folder || i.folder).replace(/\/+$/, ''); delete i.vaultFile; delete i.vaultPath; delete i.vaultOrig; });
  }
  let msg = `${soft.length + r.items.length} photo(s) moved out of the Vault.`;
  if (r.items.length) msg += ' They are back in the Gallery.';
  if (r.failed.length) msg += ` ${r.failed.length} could not be restored and stay in the Vault.`;
  return msg;
}

/** Deletes photos from the Vault for good (their files in the app's private folder too). */
export async function deleteVaultImages(keys: string[]): Promise<void> {
  const rows = ((await db.images.bulkGet(keys)).filter(Boolean) as ImageItem[]);
  await removeVaultFiles(rows.map((i) => i.vaultFile ?? ''));
  await db.images.bulkDelete(keys);
}

/** Files that were hidden by an older version (or while real storage was off): hidden in the app only, original still in the Gallery. */
export async function softHidden(section: number): Promise<{ media: string[]; photos: string[] }> {
  if (!section) return { media: [], photos: [] };
  const media = (await db.media.where('private').equals(section).filter((m) => m.source === 'mediastore').primaryKeys()) as string[];
  const photos = (await db.images.toArray()).filter((i) => i.vault === section && !i.vaultFile && i.key.startsWith('ms:image:')).map((i) => i.key);
  return { media, photos };
}

/** Moves those into real Vault storage (copy, then Android's delete dialog). */
export async function upgradeSoftHidden(section: 1 | 2): Promise<string> {
  const s = await softHidden(section);
  const parts: string[] = [];
  if (s.media.length) { const m = await addMediaToVault(s.media, section); if (m) parts.push(m); }
  if (s.photos.length) { const m = await addImagesToVault(s.photos, section); if (m) parts.push(m); }
  return parts.join(' ') || 'Nothing to move.';
}

/** Opens the Vault: any file whose original is no longer in the Gallery (deleted without an answer reaching the app) stops counting as "still visible". */
export async function reconcileOriginals(section: number): Promise<void> {
  if (!section) return;
  try {
    const media = await db.media.where('private').equals(section).filter((m) => m.source === 'vault' && m.vaultOrig === 1).toArray();
    const imgs = (await db.images.toArray()).filter((i) => i.vault === section && !!i.vaultFile && i.vaultOrig === 1);
    if (!media.length && !imgs.length) return;
    const items = [...media.map((m) => ({ kind: m.kind, id: idOfKey(m.key) })), ...imgs.map((i) => ({ kind: 'image', id: idOfKey(i.key) }))];
    const c = await V.vaultCheck({ items });
    const left = new Set(c.exist);
    for (const m of media) if (!left.has(idOfKey(m.key))) await db.media.update(m.key, { vaultOrig: 0 });
    for (const i of imgs) if (!left.has(idOfKey(i.key))) await db.images.update(i.key, { vaultOrig: 0 });
    vlog(`checked ${items.length} original(s): ${c.exist.length} still in the Gallery`);
  } catch { /* plugin without vaultCheck */ }
}

type OutItem = { key: string; kind: string; file: string; name: string; mime: string; rel: string; origId: number };
/** Takes files out of the Vault: plain ones through the older plugin, encrypted ones (".hcv") through Safe storage. */
async function copyOutAny(items: OutItem[]): Promise<{ items: { key: string; newId: number; folder: string }[]; failed: string[] }> {
  const enc = items.filter((i) => isEncFile(i.file)), plain = items.filter((i) => !isEncFile(i.file));
  const a = plain.length ? await V.vaultCopyOut({ items: plain }) : { items: [], failed: [] as string[] };
  let b = { items: [] as { key: string; newId: number; folder: string }[], failed: [] as string[] };
  if (enc.length) {
    try { b = await S.safeCopyOut({ items: enc }); } catch (e) { vlog(`take out (encrypted) failed: ${(e as Error).message}`); b = { items: [], failed: enc.map((i) => i.key) }; }
  }
  return { items: [...a.items, ...b.items], failed: [...a.failed, ...b.failed] };
}

/** Files that still sit in the older plain app folder (not encrypted, lost on uninstall). */
export async function plainVaultFiles(section: number): Promise<{ media: MediaItem[]; photos: ImageItem[] }> {
  if (!section) return { media: [], photos: [] };
  const media = await db.media.where('private').equals(section).filter((m) => m.source === 'vault' && !!m.vaultFile && !isEncFile(m.vaultFile)).toArray();
  const photos = (await db.images.toArray()).filter((i) => i.vault === section && !!i.vaultFile && !isEncFile(i.vaultFile));
  return { media, photos };
}

/** Encrypts the older plain Vault files into the .HCC_Vault folder (Safe storage on and this section open). */
export async function encryptPlainVault(section: 1 | 2): Promise<string> {
  if (!(await safeReadyFor(section))) return safeKeysKnown() ? 'Open the Vault with your PIN first, and make sure All files access is allowed.' : 'Safe storage is not ready: allow All files access, then open the Vault again with your PIN.';
  const { media, photos } = await plainVaultFiles(section);
  const all = [...(await Promise.all(media.map(async (m) => ({ key: m.key, file: m.vaultFile!, kind: m.kind, name: m.name, meta: await metaFull(m) })))), ...photos.map((i) => ({ key: i.key, file: i.vaultFile!, kind: 'image', name: i.name, meta: metaOf(i) }))];
  if (!all.length) return 'Nothing to encrypt: every Vault file is already encrypted.';
  vlog(`encrypting ${all.length} older Vault file(s)`);
  const r = await withProgress('Encrypting older Vault files', all.length, () => S.safeMigrate({ section, items: all }));
  const isPhoto = new Set(photos.map((i) => i.key));
  for (const c of r.items) {
    if (isPhoto.has(c.key)) await db.images.update(c.key, { vaultFile: c.file, vaultPath: '', url: vaultUrl(c.file), thumb: vaultThumbUrl(c.file) });
    else await db.media.update(c.key, { vaultFile: c.file, vaultPath: '', url: vaultUrl(c.file) });
  }
  vlog(`encrypted ${r.items.length}, ${r.failed.length} failed`);
  return `${r.items.length} file(s) are now encrypted and kept after uninstall.${r.failed.length ? ` ${r.failed.length} could not be converted and stay as they were.` : ''}`;
}

/* ---------------- restore after a reinstall + keeping the encrypted details up to date ---------------- */

/** Rows that say "this is in the Vault" (any kind of storage). Used to tell a reinstall from a normal Vault. */
export async function vaultRowCount(): Promise<number> {
  const m = await db.media.where('private').above(0).count();
  const i = (await db.images.toArray()).filter((x) => (x.vault ?? 0) > 0).length;
  return m + i;
}

async function encRowNames(): Promise<string[]> {
  const m = await db.media.where('source').equals('vault').toArray();
  const i = await db.images.toArray();
  return [...m.map((x) => x.vaultFile), ...i.map((x) => x.vaultFile)].filter((f): f is string => isEncFile(f));
}

/** Encrypted files in .HCC_Vault that the app's list does not know. Needs the keys of their sections to be open. */
export async function unlistedEncrypted(): Promise<number> {
  const a = await safeRefresh();
  return a.plugin && a.granted ? Math.max(0, a.files - (await encRowNames()).length) : 0;
}

const num = (v: unknown) => (typeof v === 'number' && isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * Rebuilds the list rows of encrypted Vault files that are in .HCC_Vault but not in the app (new install, cleared data) from their
 * encrypted details. Only sections whose key is open are restored. Playback position, history, bookmarks and notes are restored from the same details (the `state` part).
 */
export async function restoreFromSafe(): Promise<{ restored: number; closed: number; noDetails: number; withState: number }> {
  const a = await safeRefresh();
  if (!a.plugin || !a.granted || !(a.unlocked1 || a.unlocked2)) return { restored: 0, closed: 0, noDetails: 0, withState: 0 };
  const known = await encRowNames();
  const r = await S.safeScan({ known });
  const now = Date.now();
  const media: MediaItem[] = [];
  const imgs: ImageItem[] = [];
  const states: { key: string; section: 1 | 2; raw: unknown }[] = [];
  let noDetails = 0;
  for (const it of r.items) {
    let m: Record<string, unknown> = {};
    if (it.meta) { try { const o = JSON.parse(it.meta); if (o && typeof o === 'object') m = o as Record<string, unknown>; } catch { m = {}; } }
    if (!it.meta || !str(m.name)) noDetails++;
    const stem = it.file.replace(/\.hcv$/, '');
    const section = (it.section === 2 ? 2 : 1) as 1 | 2;
    const ext = str(m.ext) || it.ext || '';
    const name = str(m.name) || `Restored ${stem}${ext ? '.' + ext : ''}`;
    const folder = str(m.folder) || 'Restored';
    if (it.kind === 2) {
      imgs.push({ key: `vault:image:${stem}`, name, ext, size: it.size, width: num(m.width), height: num(m.height), lastModified: num(m.lastModified) || now, addedAt: num(m.addedAt) || now, folder, mime: str(m.mime) || mimeOf(ext), url: vaultUrl(it.file), thumb: vaultThumbUrl(it.file), favorite: m.favorite === 1 ? 1 : 0, vault: section, vaultFile: it.file, vaultPath: '', vaultOrig: 0 });
    } else {
      const kind = it.kind === 1 ? 'audio' : 'video';
      if (m.state) states.push({ key: `vault:${kind}:${stem}`, section, raw: m.state });
      media.push({ key: `vault:${kind}:${stem}`, name, kind, size: it.size, duration: num(m.duration), width: num(m.width), height: num(m.height), lastModified: num(m.lastModified) || now, folder, ext, mime: str(m.mime) || mimeOf(ext), addedAt: num(m.addedAt) || now, favorite: m.favorite === 1 ? 1 : 0, hidden: m.hidden === 1 ? 1 : 0, private: section, source: 'vault', vaultFile: it.file, vaultPath: '', vaultOrig: 0, url: vaultUrl(it.file), stored: 0, unsupported: 0, playCount: num(m.playCount), lastPlayed: num(m.lastPlayed) });
    }
  }
  if (media.length) await db.media.bulkPut(media);
  if (imgs.length) await db.images.bulkPut(imgs);
  let withState = 0;
  for (const x of states) { try { if (await applyState(x.key, x.section, x.raw)) withState++; } catch { /* a damaged entry: the file itself is restored anyway */ } }
  const restored = media.length + imgs.length;
  if (restored) vlog(`restored ${restored} encrypted file(s) from .HCC_Vault (${noDetails} without details, ${withState} with playback details); ${r.closed} still locked`);
  return { restored, closed: r.closed, noDetails, withState };
}

/** A rename / favourite / folder change of an encrypted Vault file is written to its encrypted details too, so a reinstall brings it back as it was. */
let syncOn = false;
const syncTimers = new Map<string, ReturnType<typeof setTimeout>>();
export function initSidecarSync(): void {
  if (syncOn) return;
  syncOn = true;
  const WATCH = ['name', 'favorite', 'folder', 'hidden', 'duration', 'width', 'height', 'mime', 'ext', 'size'];
  const queue = (table: 'media' | 'images', key: string) => {
    markVaultState(key); // kept as "not yet written" too, so a lock within the next 1.5 s cannot lose a rename
    clearTimeout(syncTimers.get(key));
    syncTimers.set(key, setTimeout(async () => {
      syncTimers.delete(key);
      try {
        const row = table === 'media' ? await db.media.get(key) : await db.images.get(key);
        if (!row || !isEncFile(row.vaultFile)) return;
        const a = safeState();
        if (!a.plugin || !a.granted) return;
        await S.safeMeta({ file: row.vaultFile!, meta: table === 'media' ? await metaFull(row as MediaItem) : metaOf(row) });
      } catch { /* locked or gone: the details stay as they were */ }
    }, 1500));
  };
  db.media.hook('updating', (mods, pk) => { if (WATCH.some((k) => k in (mods as Record<string, unknown>))) queue('media', String(pk)); });
  db.images.hook('updating', (mods, pk) => { if (WATCH.some((k) => k in (mods as Record<string, unknown>))) queue('images', String(pk)); });
  // playback details: written 30 s after the first change (not after every position save), before the key is locked, and when the Vault opens
  for (const t of [db.positions, db.history, db.bookmarks, db.notes, db.perVideo, db.skips, db.learning] as unknown as Table<{ key: string }, unknown>[]) {
    t.hook('creating', (_pk, obj) => { markVaultState((obj as { key: string }).key); });
    t.hook('updating', (_m, pk, obj) => { markVaultState((obj as { key?: string })?.key ?? String(pk)); });
    t.hook('deleting', (pk, obj) => { markVaultState((obj as { key?: string })?.key ?? String(pk)); });
  }
  db.media.hook('updating', (mods, pk) => { const m = mods as Record<string, unknown>; if ('playCount' in m || 'lastPlayed' in m) markVaultState(String(pk)); });
  onBeforeSafeLock(flushVaultState);
}

/* ---------------- Rename a folder inside the Vault ---------------- */

/** Why a folder name is not acceptable ('' when it is). Characters Android refuses in folder names are not allowed, because "Out" creates the folder again. */
export function folderNameProblem(name: string): string {
  const n = name.trim();
  if (!n) return 'Type a name.';
  if (n === '.' || n === '..' || /[\\/:*?"<>|\u0000-\u001f]/.test(n)) return 'These characters cannot be used: \\ / : * ? " < > |';
  if (n.length > 60) return 'Use at most 60 characters.';
  return '';
}

/** Renames the last part of the folder path for the given Vault files (videos / audio, or photos). Nothing moves on the phone: the files stay
 *  encrypted where they are, only their folder name in the Vault changes (and is written into their encrypted details).
 *  Files that are only hidden inside the app keep their phone folder, because the next gallery scan would bring the old name back. */
export async function renameVaultFolder(table: 'media' | 'images', keys: string[], name: string): Promise<{ renamed: number; skipped: number; folder: string }> {
  const bad = folderNameProblem(name);
  if (bad) throw new Error(bad);
  const native = Capacitor.isNativePlatform();
  const rows = (table === 'media' ? await db.media.bulkGet(keys) : await db.images.bulkGet(keys)).filter(Boolean) as (MediaItem | ImageItem)[];
  const ok = rows.filter((r) => !!r.vaultFile || !native);
  if (!ok.length) throw new Error('These files are only hidden inside the app and keep their phone folder name.');
  let folder = '';
  const next = (old: string) => { const parts = old.split('/').filter(Boolean); parts.pop(); parts.push(name.trim()); return parts.join('/'); };
  const t = (table === 'media' ? db.media : db.images) as unknown as Table<{ key: string; folder: string }, string>;
  await t.where('key').anyOf(ok.map((r) => r.key)).modify((r) => { r.folder = next(r.folder); folder = r.folder; });
  for (const r of ok) markVaultState(r.key, true); // written now, or at the next opening of the Vault
  void flushVaultState();
  return { renamed: ok.length, skipped: rows.length - ok.length, folder };
}

/* ---------------- Backup: Export to / Import from a folder the person picks ---------------- */

const mbText = (b: number) => (b >= 1024 * MB ? `${(b / (1024 * MB)).toFixed(1)} GB` : `${Math.max(1, Math.round(b / MB))} MB`);

/** Copies the encrypted folder (files, details, key file; nothing is decrypted) into a folder chosen with Android's folder picker. Returns the message to show ('' when cancelled). */
/** Names of every encrypted file the app has a row for, in both sections. */
async function encryptedNames(): Promise<string[]> {
  const media = await db.media.filter((m) => m.source === 'vault' && isEncFile(m.vaultFile)).toArray();
  const images = await db.images.filter((i) => !!i.vault && isEncFile(i.vaultFile)).toArray();
  return [...media, ...images].map((x) => x.vaultFile as string);
}

export async function exportVaultBackup(): Promise<string> {
  const a = await safeRefresh();
  if (!a.plugin || !a.granted) throw new Error('Turn on Safe storage first (All files access).');
  if (!a.backup) throw new Error('Backup is not part of this app build.');
  if (a.files === 0) throw new Error('There are no encrypted Vault files to back up yet.');
  try { await flushVaultState(); } catch { /* the details written so far are exported */ }
  const names = await encryptedNames(); // taken before the copy starts
  const r = await withProgress('Writing the backup', a.files, () => B.safeExport());
  if (r.cancelled) return '';
  if (r.ok) noteBackup(names);
  if (r.ok) return `Backup saved in "${r.where}/${r.folder}": ${r.copied} encrypted file(s), ${mbText(r.bytes || 0)}. It opens only with your PIN (the one you have now). Keep a second copy somewhere else too, for example on a computer. Playback positions, history, bookmarks and notes are in it as they were at the last save. Older plain Vault files are not in it.`;
  return `The backup is NOT complete: ${r.failed} file(s) could not be copied to "${r.where}/${r.folder}". Check the free space there, delete that folder and try another place.`;
}

export interface ImportOutcome { message: string; cancelled: boolean; keysInstalled: boolean; copied: number; ok: boolean }

/** Copies a backup folder back into .HCC_Vault. The files are encrypted already; they open with the PIN the backup was made with. */
export async function importVaultBackup(): Promise<ImportOutcome> {
  const a = await safeRefresh();
  if (!a.plugin || !a.granted) throw new Error('Allow All files access first (Safe storage).');
  if (!a.backup) throw new Error('Backup is not part of this app build.');
  const r = await withProgress('Reading the backup', 1, () => B.safeImport());
  const no = (message: string): ImportOutcome => ({ message, cancelled: false, keysInstalled: false, copied: 0, ok: false });
  if (r.cancelled) return { message: '', cancelled: true, keysInstalled: false, copied: 0, ok: false };
  if (!r.ok) {
    if (r.reason === 'nobackup') return no('No Vault backup was found in that folder. Pick the folder called HCC_Vault_Backup_... or the folder that contains it.');
    if (r.reason === 'nokeys') return no('That backup has no readable key file (keys.json), so its files could never be opened. Nothing was copied.');
    if (r.reason === 'othervault') return no('This phone already has a different encrypted Vault with files in it, and a backup of another Vault cannot be mixed in. Take your current encrypted files out first ("Out"), then import again. Nothing was changed.');
    if (r.reason === 'space') return no(`Not enough free space: about ${r.needMb} MB are needed plus 100 MB spare. Nothing was copied.`);
    return no(`The backup could not be imported (${r.reason || 'unknown'}).`);
  }
  await safeRefresh();
  const bits = [`${r.copied} file(s) copied from ${r.picked || 'that folder'}`];
  if (r.already) bits.push(`${r.already} were already here`);
  if (r.needKeys) bits.push(`${r.needKeys} need a key this phone does not have (the backup is newer than this Vault; export again from the newer one)`);
  if (r.conflicts) bits.push(`${r.conflicts} have the same name but a different size and were left alone`);
  if (r.failed) bits.push(`${r.failed} could not be copied`);
  if (r.complete === false) bits.push('the backup folder was not marked complete, so some files may be missing');
  return { message: bits.join('; ') + '.', cancelled: false, keysInstalled: !!r.keysInstalled, copied: r.copied || 0, ok: true };
}
