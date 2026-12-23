import { db } from '../db';
import { nativeShell, mediaStoreAvailable } from './mediastore';
import { extOf } from './util';
import type { ImageItem } from '../types';

const keyOf = (id: number) => `ms:image:${id}`;
export const imgUrl = (id: number) => `/_hcc_media_/image/${id}`;
export const imgThumb = (id: number) => `/_hcc_thumb_/i/${id}`;
export const imgId = (key: string) => Number(key.split(':')[2]);

export interface ImgScan { total: number; added: number; removed: number }
let running: Promise<ImgScan | null> | null = null;

/** Reads the phone gallery (needs the photo permission) and syncs the local list. Photos themselves are never copied. */
export function scanImages(interactive: boolean): Promise<ImgScan | null> {
  running ??= (async () => {
    try {
      if (!(await mediaStoreAvailable())) return null;
      let ok = (await nativeShell.imageState()).granted;
      if (!ok && interactive) ok = (await nativeShell.requestImages()).granted;
      if (!ok) return null;
      const { items } = await nativeShell.scanImages();
      const keys = items.map((i) => keyOf(i.id));
      const old = await db.images.bulkGet(keys);
      let added = 0;
      const rows: ImageItem[] = items.flatMap((i, n) => {
        if (old[n]?.vaultFile) return []; // already in the Vault folder: keep that row as it is
        if (!old[n]) added++;
        return { key: keys[n], name: i.name, ext: extOf(i.name), size: i.size, width: i.width, height: i.height, lastModified: i.modified, addedAt: i.added, folder: i.folder || 'Pictures', mime: i.mime, url: imgUrl(i.id), thumb: imgThumb(i.id), favorite: old[n]?.favorite ?? 0, vault: old[n]?.vault ?? 0 } as ImageItem;
      });
      await db.images.bulkPut(rows);
      await applyPendingFavs();
      const live = new Set(keys);
      const stale = (await db.images.toCollection().filter((r) => !live.has(r.key) && !r.vaultFile).primaryKeys()) as string[];
      if (stale.length && items.length) await db.images.bulkDelete(stale);
      return { total: items.length, added, removed: items.length ? stale.length : 0 };
    } catch { return null; } finally { running = null; }
  })();
  return running;
}

const toItems = (keys: string[]) => keys.map((k) => ({ kind: 'image', id: imgId(k) }));
export async function moveImages(keys: string[], to: string): Promise<number> {
  const r = await nativeShell.moveMedia({ items: toItems(keys), to });
  if (r.moved > 0) await scanImages(false);
  return r.moved;
}
export async function trashImages(keys: string[]): Promise<boolean> {
  const r = await nativeShell.trashMedia({ items: toItems(keys) });
  if (r.ok) await scanImages(false);
  return !!r.ok;
}
export async function renameImage(key: string, name: string): Promise<string> {
  const r = await nativeShell.renameMedia({ kind: 'image', id: imgId(key), name });
  await scanImages(false);
  return r.name;
}
export const openImageExternal = (key: string) => nativeShell.openExternal({ kind: 'image', id: imgId(key) });

export const HIDDEN_KEY = 'hcc.img.hidden';
export const PENDING_FAVS_KEY = 'hcc.img.pendingFavs';
/** Favourites restored from a backup are matched to photos by album + name + size; kept until the photos are scanned. */
export async function applyPendingFavs(): Promise<void> {
  let list: { folder: string; name: string; size: number }[] = [];
  try { list = JSON.parse(localStorage.getItem(PENDING_FAVS_KEY) ?? '[]'); } catch { return; }
  if (!list.length) return;
  const rows = await db.images.toArray();
  if (!rows.length) return;
  const want = new Set(list.map((f) => `${f.folder}|${f.name}|${f.size}`));
  const hit = rows.filter((r) => want.has(`${r.folder}|${r.name}|${r.size}`)).map((r) => r.key);
  if (hit.length) await db.images.where('key').anyOf(hit).modify({ favorite: 1 });
  try { localStorage.removeItem(PENDING_FAVS_KEY); } catch { /* storage unavailable */ }
}
export const hiddenAlbums = (): string[] => { try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]'); } catch { return []; } };
export const setHiddenAlbums = (a: string[]) => { try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(a)); } catch { /* storage unavailable */ } };

export type ImgFilter = 'all' | 'fav' | 'camera' | 'shots' | 'downloads' | 'large' | 'hd' | 'mp12' | 'portrait' | 'landscape' | 'square' | 'today' | 'week' | 'month' | 'png' | 'gif' | 'webp' | 'dup';
export const IMG_FILTERS: [ImgFilter, string][] = [['all', 'All'], ['fav', 'Favorites'], ['camera', 'Camera'], ['shots', 'Screenshots'], ['downloads', 'Downloads'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['large', 'Large 5 MB+'], ['hd', 'Full HD+'], ['mp12', '12 MP+'], ['portrait', 'Portrait'], ['landscape', 'Landscape'], ['square', 'Square'], ['png', 'PNG'], ['gif', 'GIF'], ['webp', 'WebP'], ['dup', 'Duplicates']];

/** Photos that look like copies: same file size and same pixel size (needs at least 2). */
export function dupGroups(items: ImageItem[]): ImageItem[][] {
  const m = new Map<string, ImageItem[]>();
  for (const i of items) { if (i.size <= 0) continue; const k = `${i.size}|${i.width}x${i.height}`; const a = m.get(k); if (a) a.push(i); else m.set(k, [i]); }
  return [...m.values()].filter((g) => g.length > 1);
}

export function matchFilter(i: ImageItem, f: ImgFilter, now = Date.now(), dups?: Set<string>): boolean {
  const fl = i.folder.toLowerCase(), nm = i.name.toLowerCase(), day = 86400_000, ts = i.lastModified || i.addedAt;
  switch (f) {
    case 'all': return true;
    case 'fav': return !!i.favorite;
    case 'camera': return fl.includes('camera') || /^(img|pxl|dsc|mvimg)[_-]?\d/.test(nm);
    case 'shots': return fl.includes('screenshot') || nm.includes('screenshot');
    case 'downloads': return fl.startsWith('download');
    case 'large': return i.size >= 5 * 1024 * 1024;
    case 'hd': return Math.max(i.width, i.height) >= 1920;
    case 'mp12': return i.width * i.height >= 12_000_000;
    case 'portrait': return i.height > i.width * 1.05;
    case 'landscape': return i.width > i.height * 1.05;
    case 'square': return i.width > 0 && Math.abs(i.width - i.height) <= i.width * 0.05;
    case 'today': return now - ts < day;
    case 'week': return now - ts < 7 * day;
    case 'month': return now - ts < 30 * day;
    case 'png': return i.ext === 'png';
    case 'gif': return i.ext === 'gif';
    case 'webp': return i.ext === 'webp';
    case 'dup': return !!dups?.has(i.key);
  }
}
