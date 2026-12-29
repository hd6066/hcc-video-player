import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { db } from '../db';

/** Native Vault storage (HccVaultPlugin.java). It is optional: a build without it makes every call fail with "not implemented". */
interface VaultPlugin {
  vaultFree(): Promise<{ free: number; sdk: number }>;
  vaultCopyIn(o: { items: { key: string; kind: string; id: number; name: string; size: number }[] }): Promise<{ items: { key: string; file: string; path: string; size: number }[]; failed: string[] }>;
  vaultDeleteOriginals(o: { items: { kind: string; id: number }[] }): Promise<{ ok: boolean; already?: boolean }>;
  vaultCheck(o: { items: { kind: string; id: number }[] }): Promise<{ exist: number[]; stage: string }>;
  vaultCopyOut(o: { items: { key: string; kind: string; file: string; name: string; mime: string; rel: string; origId: number }[] }): Promise<{ items: { key: string; newId: number; folder: string }[]; failed: string[] }>;
  vaultRemove(o: { files: string[] }): Promise<{ removed: number }>;
  addListener(name: 'vaultProgress', cb: (e: { done: number; total: number; name: string }) => void): Promise<{ remove: () => Promise<void> }>;
}
export const V = registerPlugin<VaultPlugin>('HccVault');

/** Safe storage (HccVaultSafePlugin.java): encrypted files in /storage/emulated/0/.HCC_Vault that survive an uninstall. Also optional. */
export interface SafeAccess { granted: boolean; sdk: number; root: string; hasKeys: boolean; files: number; free: number; player: boolean; serve: boolean; unlocked1: boolean; unlocked2: boolean }
interface SafePlugin {
  vaultAccess(): Promise<SafeAccess>;
  vaultRequestAccess(): Promise<{ opened: boolean }>;
  vaultUnlock(o: { pin: string; section?: 1 | 2; create?: boolean }): Promise<{ ok: boolean; created?: boolean; section: number; reason: string }>;
  vaultLock(): Promise<{ ok: boolean; pending: boolean }>;
  vaultRewrap(o: { section: 1 | 2; oldPin: string; newPin: string }): Promise<{ ok: boolean; reason: string }>;
  vaultMerge2(o: { pin2: string }): Promise<{ ok: boolean; reason: string }>;
  vaultReset(): Promise<{ ok: boolean; reason: string }>;
  safeCopyIn(o: { section: 1 | 2; items: { key: string; kind: string; id: number; name: string; size: number; meta: string }[] }): Promise<{ items: { key: string; file: string; size: number; meta: boolean }[]; failed: string[] }>;
  safeMigrate(o: { section: 1 | 2; items: { key: string; file: string; kind: string; name: string; meta: string }[] }): Promise<{ items: { key: string; file: string; size: number }[]; failed: string[] }>;
  safeCopyOut(o: { items: { key: string; kind: string; file: string; name: string; mime: string; rel: string; origId: number }[] }): Promise<{ items: { key: string; newId: number; folder: string }[]; failed: string[] }>;
  safeRemove(o: { files: string[] }): Promise<{ removed: number }>;
  safeMeta(o: { file: string; meta: string }): Promise<{ ok: boolean }>;
  safeScan(o: { known: string[] }): Promise<{ items: { file: string; kind: number; ext: string; size: number; section: number; meta: string }[]; closed: number; total: number }>;
  addListener(name: 'vaultProgress', cb: (e: { done: number; total: number; name: string }) => void): Promise<{ remove: () => Promise<void> }>;
}
export const S = registerPlugin<SafePlugin>('HccVaultSafe');

/** Backup of the encrypted Vault (own optional plugin, so a problem there cannot take encrypted storage with it). */
interface BackupPlugin {
  safeExport(): Promise<{ cancelled?: boolean; ok?: boolean; folder?: string; where?: string; files?: number; copied?: number; failed?: number; bytes?: number }>;
  safeImport(): Promise<{ cancelled?: boolean; ok?: boolean; reason?: string; needMb?: number; picked?: string; copied?: number; already?: number; conflicts?: number; needKeys?: number; failed?: number; bytes?: number; keysInstalled?: boolean; sameVault?: boolean; complete?: boolean }>;
  addListener(name: 'vaultProgress', cb: (e: { done: number; total: number; name: string }) => void): Promise<{ remove: () => Promise<void> }>;
}
export const B = registerPlugin<BackupPlugin>('HccVaultBackup');

/** Encrypted Vault files end in ".hcv" (random name); older plain ones keep the "kind-id-name" form. */
export const isEncFile = (f?: string) => !!f && f.endsWith('.hcv');

export const vaultUrl = (file: string) => `/_hcc_media_/vault/${encodeURIComponent(file)}`;
export const vaultThumbUrl = (file: string) => `/_hcc_thumb_/v/${encodeURIComponent(file)}`;

let avail: Promise<boolean> | null = null;
let whyNot = '';
/** Why real Vault storage is not used (empty when it is). Shown in the Vault's Storage check. */
export const vaultWhyNot = () => whyNot;
/** True when files can really be moved into the app's private folder (Android app, plugin present, Android 11+ for deleting originals). */
export function vaultNativeAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) { whyNot = 'This is the web version; there is no phone storage to move files from.'; return Promise.resolve(false); }
  avail ??= V.vaultFree().then((r) => {
    if (r.sdk < 30) { whyNot = `Android ${r.sdk} is older than Android 11; removing originals from the Gallery needs Android 11 or newer.`; return false; }
    whyNot = ''; return true;
  }).catch((e: unknown) => { whyNot = `The Vault storage part is not in this app build (${(e as Error)?.message ?? 'plugin missing'}).`; return false; });
  return avail;
}

/** One line per step of the last Vault moves, kept so the Storage check can show what really happened. */
const LOGK = 'hcc.vault.log';
export function vlog(line: string): void {
  try {
    const a: string[] = JSON.parse(localStorage.getItem(LOGK) ?? '[]');
    a.push(`${new Date().toLocaleTimeString()} ${line}`.slice(0, 300));
    localStorage.setItem(LOGK, JSON.stringify(a.slice(-25)));
  } catch { /* storage unavailable */ }
}
export function vlogRead(): string[] { try { return JSON.parse(localStorage.getItem(LOGK) ?? '[]'); } catch { return []; } }
export const vlogClear = () => { try { localStorage.removeItem(LOGK); } catch { /* ignore */ } };

/** Fresh status for the Storage check (not cached). */
export async function vaultStatus(): Promise<{ native: boolean; sdk: number; freeMB: number; error: string }> {
  const native = Capacitor.isNativePlatform();
  if (!native) return { native, sdk: 0, freeMB: 0, error: 'web version' };
  try { const r = await V.vaultFree(); return { native, sdk: r.sdk, freeMB: Math.round(r.free / 1048576), error: '' }; }
  catch (e) { return { native, sdk: 0, freeMB: 0, error: (e as Error)?.message ?? 'plugin missing' }; }
}
export const vaultFreeBytes = () => V.vaultFree().then((r) => r.free).catch(() => Infinity);

/* ---- Safe storage state ---- */
const KEYSK = 'hcc.vault.keys';
const NOSAFE: SafeAccess & { plugin: boolean; backup: boolean } = { plugin: false, backup: false, granted: false, sdk: 0, root: '', hasKeys: false, files: 0, free: 0, player: false, serve: false, unlocked1: false, unlocked2: false };
let safe = NOSAFE;
const safeSubs = new Set<() => void>();
const setSafe = (v: typeof NOSAFE) => { safe = v; safeSubs.forEach((f) => f()); };
/** True once an encrypted Vault key file has been seen on this phone (kept even if the permission is later taken away). */
export const safeKeysKnown = () => { try { return localStorage.getItem(KEYSK) === '1'; } catch { return false; } };
export const safeState = () => safe;
export const useSafe = () => useSyncExternalStore((cb) => { safeSubs.add(cb); return () => safeSubs.delete(cb); }, () => safe);
/** Can a native video that lives in the encrypted Vault be played by the native player? (sync: uses the last refresh) */
export const safePlayerOk = () => safe.plugin && safe.granted && safe.player;

export async function safeRefresh(): Promise<typeof NOSAFE> {
  if (!Capacitor.isNativePlatform()) { setSafe(NOSAFE); return NOSAFE; }
  try {
    const a = await S.vaultAccess();
    if (a.hasKeys) { try { localStorage.setItem(KEYSK, '1'); } catch { /* ignore */ } }
    setSafe({ ...a, plugin: true, backup: Capacitor.isPluginAvailable('HccVaultBackup') });
  } catch { setSafe(NOSAFE); }
  return safe;
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) void safeRefresh(); });

export type SafeResult = 'skip' | 'ok' | 'created' | 'badpin' | 'nokeys' | 'noaccess' | 'locked' | `error:${string}`;
/** Opens the encrypted key of a section with the PIN just typed. 'skip' = Safe storage is not in use (web, old build, or no All files access yet). */
export async function safeUnlock(pin: string, section: 1 | 2): Promise<SafeResult> {
  await lockSettled();
  const a = await safeRefresh();
  if (!a.plugin || !a.granted) return 'skip';
  try {
    const r = await S.vaultUnlock({ pin, section, create: true });
    await safeRefresh();
    if (r.ok) { try { localStorage.setItem(KEYSK, '1'); } catch { /* ignore */ } return r.created ? 'created' : 'ok'; }
    return r.reason === 'badpin' ? 'badpin' : `error:${r.reason}`;
  } catch (e) { return `error:${(e as Error)?.message ?? 'failed'}`; }
}
/** Forgets the keys in memory (the native player keeps them until it closes). */
let beforeLock: (() => Promise<void> | undefined) | null = null;
/** vaultMove registers a function that writes pending playback details into the encrypted files; it must run while the key is still open. */
export const onBeforeSafeLock = (f: () => Promise<void> | undefined) => { beforeLock = f; };
let locking: Promise<unknown> = Promise.resolve();
/** A lock still being carried out. An unlock waits for it, or the late wipe would take the key just opened. */
export const lockSettled = () => locking;
export function safeLock(): void {
  if (!Capacitor.isNativePlatform() || !safe.plugin) return;
  const pre = beforeLock ? beforeLock() : undefined;
  const lock = () => S.vaultLock().then(() => safeRefresh(), () => undefined);
  if (!pre) { locking = lock(); return; }
  // the key is wiped after the pending details are written, but never later than 3 s
  locking = Promise.race([pre.catch(() => undefined), new Promise<void>((r) => setTimeout(r, 3000))]).then(lock);
}
/** Is this section open for encrypting right now? */
export async function safeReadyFor(section: 1 | 2): Promise<boolean> {
  const a = await safeRefresh();
  return a.plugin && a.granted && (section === 1 ? a.unlocked1 : a.unlocked2);
}
/** The PIN of a section changes: the key is re-locked with the new PIN first. */
export async function safeRewrap(section: 1 | 2, oldPin: string, newPin: string): Promise<SafeResult> {
  const a = await safeRefresh();
  if (!a.plugin) return 'skip';
  if (!a.granted) return safeKeysKnown() ? 'noaccess' : 'skip';
  try { const r = await S.vaultRewrap({ section, oldPin, newPin }); return r.ok ? 'ok' : r.reason === 'nokeys' ? 'nokeys' : 'badpin'; }
  catch (e) { return `error:${(e as Error)?.message ?? 'failed'}`; }
}
/** The second password is removed: its key joins section 1 (section 1 must be open). */
export async function safeMerge2(pin2: string): Promise<SafeResult> {
  const a = await safeRefresh();
  if (!a.plugin) return 'skip';
  if (!a.granted) return safeKeysKnown() ? 'noaccess' : 'skip';
  try { const r = await S.vaultMerge2({ pin2 }); return r.ok ? 'ok' : r.reason === 'nokeys' ? 'nokeys' : r.reason === 'locked' ? 'locked' : 'badpin'; }
  catch (e) { return `error:${(e as Error)?.message ?? 'failed'}`; }
}

/* ---- progress banner for long copies ---- */
export interface VaultJob { label: string; done: number; total: number; name: string }
let job: VaultJob | null = null;
const subs = new Set<() => void>();
export const setVaultJob = (j: VaultJob | null) => { job = j; subs.forEach((f) => f()); };
export const useVaultJob = () => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => job);

/** Runs fn while listening for the native progress events and showing the banner. */
export async function withProgress<T>(label: string, total: number, fn: () => Promise<T>): Promise<T> {
  setVaultJob({ label, done: 0, total, name: '' });
  const hs: { remove: () => Promise<void> }[] = [];
  for (const P of [V, S, B] as { addListener: VaultPlugin['addListener'] }[]) {
    try { hs.push(await P.addListener('vaultProgress', (e) => setVaultJob({ label, done: e.done, total: e.total, name: e.name }))); } catch { /* no events: banner stays at 0 */ }
  }
  try { return await fn(); } finally { setVaultJob(null); for (const h of hs) { try { await h.remove(); } catch { /* ignore */ } } }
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
  const enc = f.filter(isEncFile), plain = f.filter((x) => !isEncFile(x));
  if (plain.length) { try { await V.vaultRemove({ files: plain }); } catch { /* plugin missing or file already gone */ } }
  if (enc.length) { try { await S.safeRemove({ files: enc }); } catch { /* plugin missing or file already gone */ } }
}
