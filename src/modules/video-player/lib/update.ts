import { Capacitor } from '@capacitor/core';
import { nativeShell } from './mediastore';

/** In-app update: checks the latest GitHub Release of the project and hands the APK to the system browser/installer. */
export const REPO = 'hd6066/hcc-video-player';
export const APP_BUILD = Number(import.meta.env.VITE_APP_BUILD ?? 0) || 0;

export interface UpdateInfo { available: boolean; build: number; tag: string; notes: string; apkUrl: string | null; checkedAt: number }

const KEY = 'hcc.update';
const loadCached = (): UpdateInfo | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; } };
export const cachedUpdate = loadCached;

export async function checkUpdate(): Promise<UpdateInfo> {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json' } });
  if (r.status === 404) throw new Error('No release found. The repository must be public and at least one build must have finished.');
  if (!r.ok) throw new Error(`GitHub returned ${r.status}. Try again later.`);
  const j = await r.json() as { tag_name: string; body?: string; assets?: { name: string; browser_download_url: string }[] };
  const m = /(\d+)\s*$/.exec(j.tag_name ?? '');
  const build = m ? Number(m[1]) : 0;
  const apk = (j.assets ?? []).find((a) => a.name.toLowerCase().endsWith('.apk'));
  const info: UpdateInfo = { available: build > APP_BUILD && !!apk, build, tag: j.tag_name, notes: (j.body ?? '').slice(0, 600), apkUrl: apk?.browser_download_url ?? null, checkedAt: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(info)); } catch { /* ignore */ }
  return info;
}

/** Silent check at most once every 6 hours. Returns cached info on failure/skip. */
export async function autoCheck(): Promise<UpdateInfo | null> {
  const c = loadCached();
  if (c && Date.now() - c.checkedAt < 6 * 3600_000) return c.available && c.build > APP_BUILD ? c : null;
  try { const i = await checkUpdate(); return i.available ? i : null; } catch { return null; }
}

export async function openUpdate(url: string): Promise<void> {
  if (Capacitor.isNativePlatform()) { const { Browser } = await import('@capacitor/browser'); await Browser.open({ url }); }
  else window.open(url, '_blank');
}

export type InstallStep = 'need-permission' | 'installing' | 'browser' | 'mismatch';
/**
 * Native: asks Android for "install unknown apps" permission if needed, downloads the APK inside the app (with progress)
 * and opens the system installer. Falls back to the browser when the native updater is not in this build.
 */
export async function installUpdate(url: string, onProgress: (pct: number) => void): Promise<InstallStep> {
  if (!Capacitor.isNativePlatform()) { await openUpdate(url); return 'browser'; }
  try {
    if (!(await nativeShell.canInstallApk()).ok) { await nativeShell.openInstallSettings(); return 'need-permission'; }
  } catch { await openUpdate(url); return 'browser'; } // older build without the native updater
  const h = await nativeShell.addListener('updateProgress', (e) => onProgress(e.total > 0 ? Math.round((e.done / e.total) * 100) : -1));
  try { await nativeShell.downloadApk({ url }); } finally { void h.remove(); }
  onProgress(100);
  // Android refuses an update signed with a different key ("conflicts with an existing package"). Say so before it happens.
  try { const c = await nativeShell.apkSignatureCheck(); if (c.known && !c.same) return 'mismatch'; } catch { /* older native build: just try */ }
  await nativeShell.installApk();
  return 'installing';
}

/** Starts the system installer for the APK that installUpdate already downloaded (used by "Install anyway"). */
export async function installDownloaded(): Promise<void> { await nativeShell.installApk(); }
