import { useSyncExternalStore } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { db } from '../db';
import type { MediaItem } from '../types';
import { resolveBlob } from './files';
import { currentVaultSection } from './security';
import { nativeShell } from './mediastore';
import { toast } from './toast';

/**
 * "Share" for videos, audio, photos and folders. In the Android app this opens the system share sheet (Quick Share, WhatsApp,
 * Telegram ...) through HccSharePlugin.java; in a browser it uses the Web Share API. Vault files are shared only from inside
 * the open Vault, after the person confirms that the other app gets a readable copy.
 */
type Part = { kind: string; id: number } | { staged: string; vault?: boolean };
interface SharePlugin {
  shareStage(o: { id: string; name: string; data: string; vault?: boolean }): Promise<{ id: string }>;
  shareStageVault(o: { file: string; name: string }): Promise<{ id: string }>;
  shareCancel(): Promise<void>;
  shareDrop(o: { ids: string[] }): Promise<void>;
  addListener(name: 'shareProgress', cb: (e: { done: number; total: number }) => void): Promise<{ remove: () => Promise<void> }>;
  shareSend(o: { items: Part[]; mime: string; title: string }): Promise<void>;
  shareText(o: { text: string; title: string }): Promise<void>;
}
const S = registerPlugin<SharePlugin>('HccShare');

export const SHARE_MAX = 100; // files in one go
const COPY_MAX = 1024 ** 3; // files that exist only inside the app are copied first
export const VAULT_MAX = 20; // from the Vault: every file needs a readable copy first
const VAULT_COPY_MAX = 2 * 1024 ** 3;
const CHUNK = 768 * 1024;

const inNative = () => Capacitor.isNativePlatform();
export const canShare = () => inNative() || (typeof navigator !== 'undefined' && typeof navigator.share === 'function');

export interface ShareEntry { key: string; name: string; mime: string; size: number; ms?: { kind: string; id: number }; media?: MediaItem; vaultFile?: string; secret?: boolean }
export interface SharePlan { files: ShareEntry[]; links: string[]; vault: number; blocked: number; missing: number }

const withExt = (name: string, ext: string) => (!ext || name.toLowerCase().endsWith(`.${ext.toLowerCase()}`) ? name : `${name}.${ext}`);

/** May the native player offer Share for this item? Phone files and plain web links only: never Vault, private or sign-in streams. */
export const nativeShareable = (m: MediaItem) => !m.private && (m.source === 'mediastore' || (m.source === 'url' && !m.authEnc && /^https?:\/\//i.test(m.url ?? '')));

/** What can be sent for these library keys (videos, audio, photos). `section` is set only when asked from inside the open Vault:
 *  files of that section are then included, everything else that is hidden stays out. */
export async function planShare(keys: string[], section?: 1 | 2): Promise<SharePlan> {
  const uniq = [...new Set(keys)];
  const [media, images] = await Promise.all([db.media.bulkGet(uniq), db.images.bulkGet(uniq)]);
  const plan: SharePlan = { files: [], links: [], vault: 0, blocked: 0, missing: 0 };
  uniq.forEach((key, n) => {
    const m = media[n], i = images[n];
    if (!m && !i) { plan.missing++; return; }
    const secret = m ? !!m.private || m.source === 'vault' : !!i!.vault;
    if (secret && (!section || (m ? m.private : i!.vault) !== section)) { plan.vault++; return; }
    const row = (m ?? i)!;
    // a file stored in the Vault is read from there: the phone no longer has (or no longer needs) the original
    if (secret && row.vaultFile) { plan.files.push({ key, name: withExt(row.name, row.ext), mime: row.mime, size: row.size, vaultFile: row.vaultFile, secret }); return; }
    const ms = /^ms:(video|audio|image):(\d+)$/.exec(key);
    if (ms) { plan.files.push({ key, name: row.name, mime: row.mime, size: row.size, ms: { kind: ms[1], id: Number(ms[2]) }, secret }); return; }
    if (!m) { plan.missing++; return; }
    if (m.source === 'url') {
      // a link that needs a login or private headers is not passed on; neither is a temporary address from another app
      if (!m.authEnc && /^https?:\/\//i.test(m.url ?? '')) plan.links.push(m.url!); else plan.blocked++;
      return;
    }
    plan.files.push({ key, name: withExt(m.name, m.ext), mime: m.mime, size: m.size, media: m, secret });
  });
  return plan;
}

export function shareMime(files: { mime: string }[]): string {
  if (files.length === 1 && files[0].mime) return files[0].mime;
  const tops = new Set(files.map((f) => (f.mime || '').split('/')[0]));
  const top = [...tops][0];
  return tops.size === 1 && top ? `${top}/*` : '*/*';
}

/* ---------- state shown by ui/ShareHost ---------- */
export interface ShareState { busy?: { label: string; pct: number; vault?: boolean }; parts?: { files: ShareEntry[]; title: string } }
let state: ShareState = {};
const subs = new Set<() => void>();
const set = (s: ShareState) => { state = s; subs.forEach((f) => f()); };
export const useShareState = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state);

let working = false;
let cancelled = false;
export function cancelShare() {
  cancelled = true;
  if (inNative() && Capacitor.isPluginAvailable('HccShare')) void S.shareCancel().catch(() => undefined); // stops a long Vault copy
  set({ parts: state.parts });
}
export function closeShareParts() { set({ busy: state.busy }); }

const b64 = (blob: Blob) => new Promise<string>((res, rej) => {
  const r = new FileReader();
  r.onload = () => { const s = String(r.result); res(s.slice(s.indexOf(',') + 1)); };
  r.onerror = () => rej(new Error('Could not read the file'));
  r.readAsDataURL(blob);
});

const lost = (n: number) => `${n} file(s) could not be opened (add them again, or rescan the phone).`;

/** Android: phone files go by their address, app-only files are copied out piece by piece first. */
async function sendNative(files: ShareEntry[], title: string, section?: 1 | 2) {
  if (section && !Capacitor.isPluginAvailable('HccShare')) { toast('Sharing from the Vault needs the new app build.', 5000); return; }
  if (!Capacitor.isPluginAvailable('HccShare')) {
    // older app build: only one kind of phone-scanned file, at most 50
    const kinds = new Set(files.map((f) => f.ms?.kind));
    if (files.every((f) => f.ms) && kinds.size === 1) {
      if (files.length > 50) toast('This app build can share 50 at a time: sharing the first 50.', 5000);
      await nativeShell.shareMedia({ kind: files[0].ms!.kind, ids: files.map((f) => f.ms!.id) });
    } else toast('Sharing these together needs the new app build.', 5000);
    return;
  }
  const copy = files.filter((f) => !f.ms && !f.vaultFile);
  const total = copy.reduce((t, f) => t + f.size, 0);
  if (total > COPY_MAX) { toast('These files are kept inside the app and are over 1 GB together. Share fewer at a time.', 6000); return; }
  const parts: Part[] = [];
  const secretCopies: string[] = [];
  const allBytes = files.reduce((t, f) => t + (f.ms ? 0 : f.size), 0);
  let done = 0, missing = 0, sent = false;
  const show = (label: string, extra = 0) => set({ busy: { label, pct: allBytes ? Math.min(99, Math.round(((done + extra) / allBytes) * 100)) : 0, vault: !!section }, parts: state.parts }); // the parts list stays for the next batch
  let label = '';
  const progress = files.some((f) => f.vaultFile) ? await S.addListener('shareProgress', (e) => { if (!cancelled) show(label, e.done); }) : null;
  try {
    for (const f of files) {
      if (cancelled) return;
      if (f.ms) { parts.push(f.ms); continue; }
      if (f.vaultFile) {
        label = f.name; show(label);
        const { id } = await S.shareStageVault({ file: f.vaultFile, name: f.name });
        secretCopies.push(id);
        parts.push({ staged: id, vault: true });
        done += f.size;
        continue;
      }
      const blob = await resolveBlob(f.media!);
      if (!blob) { missing++; continue; }
      let id = '';
      for (let at = 0; at === 0 || at < blob.size; at += CHUNK) {
        if (cancelled) return;
        show(f.name);
        const piece = blob.slice(at, at + CHUNK);
        id = (await S.shareStage({ id, name: f.name, data: await b64(piece), vault: f.secret })).id;
        if (at === 0 && f.secret) secretCopies.push(id);
        done += piece.size;
      }
      parts.push({ staged: id, vault: f.secret });
    }
    if (cancelled) return;
    set({ parts: state.parts });
    if (missing) toast(lost(missing), 5000);
    // the Vault locked while the copies were made (app left, screen off): nothing goes out
    if (section && currentVaultSection() !== section) { toast('The Vault locked, so nothing was shared.', 5000); return; }
    if (parts.length) { await S.shareSend({ items: parts, mime: shareMime(files), title }); sent = true; }
  } finally {
    void progress?.remove();
    if (!sent && secretCopies.length) await S.shareDrop({ ids: secretCopies }).catch(() => undefined);
  }
}

async function sendWeb(files: ShareEntry[], title: string, section?: 1 | 2) {
  const out: File[] = [];
  let missing = 0;
  for (const f of files) {
    const blob = f.media ? await resolveBlob(f.media) : null;
    if (!blob) { missing++; continue; }
    out.push(new File([blob], f.name, { type: f.mime || blob.type }));
  }
  if (missing) toast(lost(missing), 5000);
  if (!out.length) return;
  if (section && currentVaultSection() !== section) { toast('The Vault locked, so nothing was shared.', 5000); return; }
  if (!navigator.canShare?.({ files: out })) { toast('This browser cannot share files. Use the Android app.', 5000); return; }
  await navigator.share({ files: out, title });
}

async function sendLinks(links: string[], title: string) {
  const text = links.join('\n');
  if (inNative()) {
    if (!Capacitor.isPluginAvailable('HccShare')) { toast('Sharing a link needs the new app build.', 5000); return; }
    await S.shareText({ text, title });
  } else await navigator.share(links.length === 1 ? { url: links[0], title } : { text, title });
}

async function guard(job: () => Promise<void>) {
  if (working) return;
  working = true; cancelled = false;
  try { await job(); }
  catch (e) {
    const err = e as Error;
    if (err.name !== 'AbortError' && !cancelled) toast(err.message || 'Could not share', 5000); // AbortError = the person closed the sheet
  } finally { working = false; set({ parts: state.parts }); }
}

/** Send one batch (at most SHARE_MAX files). */
export function shareBatch(files: ShareEntry[], title: string, section?: 1 | 2): Promise<void> {
  return guard(() => (inNative() ? sendNative(files, title, section) : sendWeb(files, title, section)));
}

/** Entry point for every Share button. More than SHARE_MAX files are offered in parts.
 *  `fromVault` is set by the buttons inside the open Vault. */
export async function requestShare(keys: string[], title = 'Share', fromVault = false): Promise<void> {
  if (working) return;
  if (!keys.length) { toast('Nothing to share here.'); return; }
  const section = fromVault ? currentVaultSection() || undefined : undefined;
  if (fromVault && !section) { toast('Open the Vault first.'); return; }
  const plan = await planShare(keys, section);
  const notes = [
    plan.vault ? 'Vault files are not shared: take them out of the Vault first.' : '',
    plan.blocked ? 'A protected stream link or temporary file cannot be shared.' : '',
    plan.missing ? lost(plan.missing) : '',
    plan.files.length && plan.links.length ? `${plan.links.length} stream link(s) left out: share links on their own.` : '',
  ].filter(Boolean);
  if (notes.length) toast(notes.join(' '), 6000);
  if (section) {
    const n = plan.files.length || plan.links.length;
    if (!n) return;
    if (plan.files.length > VAULT_MAX) { toast(`From the Vault, share up to ${VAULT_MAX} files at a time.`, 5000); return; }
    if (plan.files.reduce((t, f) => t + (f.ms ? 0 : f.size), 0) > VAULT_COPY_MAX) { toast('These files are over 2 GB together. Share fewer at a time.', 5000); return; }
    const what = plan.files.length ? `${n} file(s)` : `${n} link(s)`;
    if (!confirm(`Share ${what} from the Vault?\n\nThe app you choose gets a readable copy and can keep it. The Vault cannot take it back. The file(s) also stay in the Vault.`)) return;
  }
  if (plan.files.length > SHARE_MAX) { set({ parts: { files: plan.files, title } }); return; }
  if (plan.files.length) await shareBatch(plan.files, title, section);
  else if (plan.links.length) await guard(() => sendLinks(plan.links, title));
}
