import { db } from '../db';
import { getSettings } from '../settings';
import { mediaStoreUrl } from './mediastore';
import { moveOutOfPrivate, moveToPrivate } from './files';
import { V, rekey, removeVaultFiles, vaultFreeBytes, vaultNativeAvailable, vaultThumbUrl, vaultUrl, vaultWhyNot, vlog, withProgress } from './vault';
import type { ImageItem, MediaItem } from '../types';

const idOfKey = (k: string) => Number(k.split(':')[2]);
const MB = 1024 * 1024;
const imgUrl = (id: number) => `/_hcc_media_/image/${id}`;
const imgThumb = (id: number) => `/_hcc_thumb_/i/${id}`;

const WARN = (n: number, removing: boolean) => removing
  ? `Move ${n} file(s) into the Vault?\n\nThey are copied into this app's private storage. Then Android asks you to delete the originals, so they disappear from the Gallery and from every other app.\n\nAfter that they exist ONLY inside this app. Uninstalling the app or clearing its data deletes them for good, and they are not part of any backup.`
  : `Move ${n} file(s) into the Vault?\n\nThey are copied into this app's private storage and hidden inside the app. The originals are NOT removed, so other apps can still see them (turn on "Remove from Gallery" to hide them everywhere).`;

/** Sets the flag in the database only (web files, downloads, links): nothing is copied or deleted on the phone. */
async function flagImages(keys: string[], section: 0 | 1 | 2) { await db.images.where('key').anyOf(keys).modify({ vault: section }); }

/** Puts videos / audio into Vault section `section`. Returns a message for the toast, or '' if the person cancelled. */
export async function addMediaToVault(keys: string[], section: 1 | 2): Promise<string> {
  const rows = ((await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[]);
  const dev = rows.filter((m) => m.source === 'mediastore');
  const rest = rows.filter((m) => m.source !== 'mediastore').map((m) => m.key);
  const real = dev.length > 0 && await vaultNativeAvailable();
  const removing = real && getSettings().security.vaultHide;
  vlog(`add ${rows.length} file(s): ${dev.length} from the phone, ${rest.length} other; real storage ${real ? 'ON' : 'OFF'}; remove originals ${removing ? 'ON' : 'OFF'}${real ? '' : ' (' + vaultWhyNot() + ')'}`);
  if (real && !confirm(WARN(dev.length, removing))) { vlog('cancelled at the confirm box'); return ''; }
  let n = 0;
  if (rest.length) n += await moveToPrivate(rest, true, section);
  if (!dev.length) return `${n} file(s) moved to the Vault. They are gone from every list outside.`;
  if (!real) { n += await moveToPrivate(dev.map((m) => m.key), true, section); return `${n} file(s) hidden inside the app only. The originals are still in the Gallery: ${vaultWhyNot() || 'real Vault storage is not available'}`; }
  const need = dev.reduce((t, m) => t + (m.size || 0), 0);
  if (need + 200 * MB > await vaultFreeBytes()) return `Not enough free space for ${Math.round(need / MB)} MB. Nothing was moved.`;
  const r = await withProgress('Moving into the Vault', dev.length, () => V.vaultCopyIn({ items: dev.map((m) => ({ key: m.key, kind: m.kind, id: idOfKey(m.key), name: m.name, size: m.size })) }));
  vlog(`copied ${r.items.length} into app storage, ${r.failed.length} failed`);
  for (const c of r.items) {
    await db.media.update(c.key, { source: 'vault', private: section, vaultFile: c.file, vaultPath: c.path, vaultOrig: 1, url: vaultUrl(c.file), stored: 0 });
    await db.positions.where('key').equals(c.key).modify({ private: section });
    await db.history.where('key').equals(c.key).modify({ private: section });
  }
  n += r.items.length;
  let msg = `${n} file(s) moved to the Vault. They are gone from every list outside.`;
  if (r.failed.length) msg += ` ${r.failed.length} could not be copied and stayed where they were.`;
  if (removing && r.items.length) msg += await removeOriginals(r.items.map((c) => c.key), (k) => dev.find((m) => m.key === k)!.kind);
  else if (r.items.length) msg += ' The originals were kept (the "Also remove from Gallery" switch is off).';
  return msg;
}

/** Asks Android to delete the originals of files that are already safe inside the Vault. */
async function removeOriginals(keys: string[], kindOf: (k: string) => string, photos = false): Promise<string> {
  try {
    vlog(`asking Android to delete ${keys.length} original(s)`);
    const d = await V.vaultDeleteOriginals({ items: keys.map((k) => ({ kind: kindOf(k), id: idOfKey(k) })) });
    vlog(`Android answered: ok=${d.ok}${d.already ? ' (nothing left to delete)' : ''}`);
    if (d.ok) {
      for (const k of keys) await (photos ? db.images.update(k, { vaultOrig: 0 }) : db.media.update(k, { vaultOrig: 0 }));
      return d.already ? ' Android found no originals to delete (they were already gone, or this app cannot see them).' : ' Removed from the Gallery.';
    }
    return ' You tapped "Don\'t allow", so the originals are still in the Gallery. The files are hidden inside the app; use "Remove originals from Gallery" in the Vault to try again.';
  } catch (e) { vlog(`delete request failed: ${(e as Error).message}`); return ` The originals could not be removed: ${(e as Error).message}`; }
}

/** Retry for files whose originals are still in the Gallery (the person declined the Android dialog). */
export async function removePendingOriginals(section: number): Promise<string> {
  const media = await db.media.where('private').equals(section).filter((m) => m.source === 'vault' && m.vaultOrig === 1).toArray();
  const imgs = (await db.images.toArray()).filter((i) => i.vault === section && !!i.vaultFile && i.vaultOrig === 1);
  if (!media.length && !imgs.length) return 'Nothing to remove.';
  let msg = '';
  try {
    const items = [...media.map((m) => ({ kind: m.kind, id: idOfKey(m.key) })), ...imgs.map((i) => ({ kind: 'image', id: idOfKey(i.key) }))];
    const d = await V.vaultDeleteOriginals({ items });
    if (!d.ok) return 'Cancelled. The originals are still in the Gallery.';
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
  const r = await withProgress('Moving out of the Vault', real.length, () => V.vaultCopyOut({ items: real.map((m) => ({ key: m.key, kind: m.kind, file: m.vaultFile!, name: m.name, mime: m.mime, rel: m.folder, origId: m.vaultOrig === 1 ? idOfKey(m.key) : 0 })) }));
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
  vlog(`add ${rows.length} photo(s); real storage ${real ? 'ON' : 'OFF'}; remove originals ${removing ? 'ON' : 'OFF'}${real ? '' : ' (' + vaultWhyNot() + ')'}`);
  if (!real) { await flagImages(keys, section); return `${keys.length} photo(s) hidden inside the app only. The originals are still in the Gallery: ${vaultWhyNot() || 'real Vault storage is not available'}`; }
  if (!confirm(WARN(rows.length, removing).replace('file(s)', 'photo(s)'))) return '';
  const need = rows.reduce((t, i) => t + (i.size || 0), 0);
  if (need + 200 * MB > await vaultFreeBytes()) return `Not enough free space for ${Math.round(need / MB)} MB. Nothing was moved.`;
  const r = await withProgress('Moving photos into the Vault', rows.length, () => V.vaultCopyIn({ items: rows.map((i) => ({ key: i.key, kind: 'image', id: idOfKey(i.key), name: i.name, size: i.size })) }));
  for (const c of r.items) await db.images.update(c.key, { vault: section, vaultFile: c.file, vaultPath: c.path, vaultOrig: 1, url: vaultUrl(c.file), thumb: vaultThumbUrl(c.file) });
  let msg = `${r.items.length} photo(s) moved to the Vault. They are gone from Photos.`;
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
  const r = await withProgress('Moving photos out of the Vault', real.length, () => V.vaultCopyOut({ items: real.map((i) => ({ key: i.key, kind: 'image', file: i.vaultFile!, name: i.name, mime: i.mime, rel: i.folder, origId: i.vaultOrig === 1 ? idOfKey(i.key) : 0 })) }));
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
