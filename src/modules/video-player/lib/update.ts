import { Capacitor } from '@capacitor/core';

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
