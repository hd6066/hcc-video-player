import { recordHistory } from './history';
import { Capacitor } from '@capacitor/core';
import { db } from '../db';
import { getSettings } from '../settings';
import { decryptText } from './crypto';
import { nativeShell } from './mediastore';
import { toast } from './toast';
import type { MediaItem } from '../types';

/** Containers the Android WebView often cannot play but Media3/ExoPlayer can. (AVI and WMV are not supported by ExoPlayer either.) */
export const NATIVE_EXT = new Set(['mkv', 'mka', 'ts', 'm2ts', 'mts', 'flv', 'mpg', 'mpeg', 'vob']);

let avail: Promise<boolean> | null = null;
export function nativePlayerAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(false);
  avail ??= nativeShell.nativePlayerAvailable().then((r) => !!r.ok).catch(() => false);
  return avail;
}

/** Native URI for items the native player can open directly. Picked files live inside the web storage, so they are not reachable. */
export function nativeUri(m: MediaItem): string | null {
  if (m.source === 'mediastore') {
    const [, kind, id] = m.key.split(':');
    return id ? `content://media/external/${kind === 'audio' ? 'audio' : 'video'}/media/${id}` : null;
  }
  if (m.source === 'url' && m.url && !/\.(m3u8|mpd)(\?|$)/i.test(m.url)) return m.url;
  return null;
}
export const canPlayNative = (m: MediaItem) => !!nativeUri(m);

/** Auto route: only for the containers listed above, when the user left the option on. */
export async function shouldUseNative(m: MediaItem): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || m.kind !== 'video' || !canPlayNative(m)) return false;
  const pb = getSettings().playback;
  if (pb.engine === 'web') return false;
  if (pb.engine === 'auto' && (!pb.nativeFallback || !NATIVE_EXT.has((m.ext || '').toLowerCase()))) return false;
  return nativePlayerAvailable(); // engine 'native': every file the native player can reach
}

type SavedSub = { uri: string; name: string };
const subKey = (k: string) => `hcc.nsub.${k}`;
function loadSubs(key: string): SavedSub[] { try { return JSON.parse(localStorage.getItem(subKey(key)) ?? '[]'); } catch { return []; } }
function saveSub(key: string, uri: string, name: string) { try { const l = loadSubs(key).filter((s) => s.uri !== uri); l.push({ uri, name }); localStorage.setItem(subKey(key), JSON.stringify(l.slice(-5))); } catch { /* storage unavailable */ } }

/** Opens the native player (with the whole queue, so next / previous / auto-next work) and stores every item's resume position afterwards. */
export async function playNative(m: MediaItem, queueKeys?: string[]): Promise<boolean> {
  const uri = nativeUri(m); if (!uri) return false;
  let headers: Record<string, string> | undefined;
  if (m.authEnc) { try { headers = JSON.parse(await decryptText(m.authEnc)); } catch { toast('Saved credentials could not be decrypted'); } }
  // queue = items of the list that the native player can reach (videos only), current item included
  const rows = (queueKeys?.length ? (await db.media.bulkGet(queueKeys)).filter(Boolean) as MediaItem[] : [m]).filter((x) => x.kind === 'video' && !!nativeUri(x));
  if (!rows.some((x) => x.key === m.key)) rows.unshift(m);
  const cap = 200, at = Math.max(0, rows.findIndex((x) => x.key === m.key));
  const from = Math.max(0, Math.min(at - 20, rows.length - cap)), part = rows.slice(from, from + cap);
  const poss = await db.positions.bulkGet(part.map((x) => x.key));
  const queue = part.map((x, i) => ({ uri: nativeUri(x) as string, title: x.name, startMs: poss[i] && !poss[i]!.completed ? poss[i]!.position * 1000 : 0 }));
  const index = part.findIndex((x) => x.key === m.key);
  const startMs = queue[index]?.startMs ?? 0;
  try {
    // bookmarks / chapters / doubts of every queued video, and external subtitles chosen earlier
    const marks = await db.bookmarks.where('key').anyOf(part.map((x) => x.key)).toArray();
    const marksIn = JSON.stringify(marks.map((b) => ({ i: part.findIndex((x) => x.key === b.key), t: Math.floor(b.t), l: b.label || b.kind })).filter((b) => b.i >= 0));
    const subsIn = JSON.stringify(part.flatMap((x, i) => loadSubs(x.key).map((s) => ({ i, uri: s.uri, name: s.name }))));
    const r = await nativeShell.openNative({ uri, title: m.name, startMs, headers, queue: part.length > 1 ? queue : undefined, index, decoder: getSettings().playback.decoder, marksIn, subsIn, subStyle: JSON.stringify(getSettings().subtitle) });
    for (const mk of r.marks ?? []) {
      const it = part[mk.i]; if (!it || (getSettings().security.privateMode && !it.private)) continue;
      await db.bookmarks.add({ key: it.key, t: mk.ms / 1000, label: 'Bookmark (native player)', kind: 'bookmark', createdAt: Date.now() });
    }
    for (const s of r.subs ?? []) { const it = part[s.i]; if (it) saveSub(it.key, s.uri, s.name); }
    const priv = getSettings().security.privateMode;
    const save = async (it: MediaItem, posMs: number, durMs: number, done: boolean) => {
      if (priv && !it.private) return;
      if (!done && posMs < 3000) return;
      const dur = durMs > 0 ? durMs / 1000 : it.duration;
      const fin = done || (dur > 0 && posMs / 1000 >= dur - 5) ? 1 : 0;
      await db.positions.put({ key: it.key, position: fin ? 0 : posMs / 1000, duration: dur, updatedAt: Date.now(), completed: fin as 0 | 1, private: it.private });
      await recordHistory(it.key, it.private);
    };
    if (r.items?.length) {
      for (let i = 0; i < part.length && i < r.items.length; i++) await save(part[i], r.items[i].positionMs, r.items[i].durationMs, r.items[i].done);
    } else {
      await save(m, r.positionMs ?? 0, r.durationMs ?? 0, !!r.ended);
    }
    if (r.error) toast(`Native player error: ${r.error}`, 6000);
    return true;
  } catch (e) {
    toast((e as Error).message || 'Could not open the native player', 5000);
    return false;
  }
}
