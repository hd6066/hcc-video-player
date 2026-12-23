import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { db } from '../db';

/** Native Vault storage (HccVaultPlugin.java). It is optional: a build without it makes every call fail with "not implemented". */
interface VaultPlugin {
  vaultFree(): Promise<{ free: number; sdk: number }>;
  vaultCopyIn(o: { items: { key: string; kind: string; id: number; name: string; size: number }[] }): Promise<{ items: { key: string; file: string; path: string; size: number }[]; failed: string[] }>;
  vaultDeleteOriginals(o: { items: { kind: string; id: number }[] }): Promise<{ ok: boolean; already?: boolean }>;
  vaultCopyOut(o: { items: { key: string; kind: string; file: string; name: string; mime: string; rel: string; origId: number }[] }): Promise<{ items: { key: string; newId: number; folder: string }[]; failed: string[] }>;
  vaultRemove(o: { files: string[] }): Promise<{ removed: number }>;
  addListener(name: 'vaultProgress', cb: (e: { done: number; total: number; name: string }) => void): Promise<{ remove: () => Promise<void> }>;
}
export const V = registerPlugin<VaultPlugin>('HccVault');

export const vaultUrl = (file: string) => `/_hcc_media_/vault/${encodeURIComponent(file)}`;
export const vaultThumbUrl = (file: string) => `/_hcc_thumb_/v/${encodeURIComponent(file)}`;

let avail: Promise<boolean> | null = null;
/** True when files can really be moved into the app's private folder (Android app, plugin present, Android 11+ for deleting originals). */
export function vaultNativeAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(false);
  avail ??= V.vaultFree().then((r) => r.sdk >= 30).catch(() => false);
  return avail;
}
export const vaultFreeBytes = () => V.vaultFree().then((r) => r.free).catch(() => Infinity);

/* ---- progress banner for long copies ---- */
export interface VaultJob { label: string; done: number; total: number; name: string }
let job: VaultJob | null = null;
const subs = new Set<() => void>();
export const setVaultJob = (j: VaultJob | null) => { job = j; subs.forEach((f) => f()); };
export const useVaultJob = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => job);

/** Runs fn while listening for the native progress events and showing the banner. */
export async function withProgress<T>(label: string, total: number, fn: () => Promise<T>): Promise<T> {
  setVaultJob({ label, done: 0, total, name: '' });
  let h: { remove: () => Promise<void> } | undefined;
  try { h = await V.addListener('vaultProgress', (e) => setVaultJob({ label, done: e.done, total: e.total, name: e.name })); } catch { /* no events: banner stays at 0 */ }
  try { return await fn(); } finally { setVaultJob(null); try { await h?.remove(); } catch { /* ignore */ } }
}

/** After a file got a new id (restored into the Gallery) every record that points at the old key follows it. */
export async function rekey(oldKey: string, newKey: string): Promise<void> {
  if (oldKey === newKey) return;
  await db.transaction('rw', [db.media, db.images, db.positions, db.perVideo, db.skips, db.learning, db.history, db.bookmarks, db.notes, db.formulas, db.quizzes, db.attempts, db.subs, db.attachments, db.playlists, db.collections], async () => {
    for (const t of [db.media, db.images, db.positions, db.perVideo, db.skips, db.learning] as unknown as { get(k: string): Promise<{ key: string } | undefined>; delete(k: string): Promise<void>; put(r: unknown): Promise<unknown> }[]) {
      const r = await t.get(oldKey);
      if (r) { await t.delete(newKey); await t.delete(oldKey); await t.put({ ...r, key: newKey }); }
    }
    for (const t of [db.history, db.bookmarks, db.notes, db.formulas, db.quizzes, db.attempts, db.subs, db.attachments] as unknown as { where(i: string): { equals(v: string): { modify(c: { key: string }): Promise<number> } } }[]) await t.where('key').equals(oldKey).modify({ key: newKey });
    for (const p of await db.playlists.toArray()) if (p.keys.includes(oldKey)) await db.playlists.update(p.id!, { keys: p.keys.map((k) => (k === oldKey ? newKey : k)) });
    for (const c of await db.collections.toArray()) if (c.keys.includes(oldKey)) await db.collections.update(c.id!, { keys: c.keys.map((k) => (k === oldKey ? newKey : k)) });
  });
}

/** Deletes vault files from the app's private folder for good (best effort). */
export async function removeVaultFiles(files: string[]): Promise<void> {
  const f = files.filter(Boolean);
  if (!f.length || !Capacitor.isNativePlatform()) return;
  try { await V.vaultRemove({ files: f }); } catch { /* plugin missing or file already gone */ }
}
