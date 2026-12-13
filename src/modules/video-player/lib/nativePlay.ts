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
  if (!Capacitor.isNativePlatform() || !getSettings().playback.nativeFallback) return false;
  if (!NATIVE_EXT.has((m.ext || '').toLowerCase()) || !canPlayNative(m)) return false;
  return nativePlayerAvailable();
}

/** Opens the native player and stores the resume position afterwards. Returns false when it could not open at all. */
export async function playNative(m: MediaItem): Promise<boolean> {
  const uri = nativeUri(m); if (!uri) return false;
  let headers: Record<string, string> | undefined;
  if (m.authEnc) { try { headers = JSON.parse(await decryptText(m.authEnc)); } catch { toast('Saved credentials could not be decrypted'); } }
  const pos = await db.positions.get(m.key);
  const startMs = pos && !pos.completed ? pos.position * 1000 : 0;
  try {
    const r = await nativeShell.openNative({ uri, title: m.name, startMs, headers });
    const priv = getSettings().security.privateMode && !m.private;
    if (!priv) {
      const dur = (r.durationMs ?? 0) > 0 ? (r.durationMs as number) / 1000 : m.duration;
      const done = r.ended || (dur > 0 && (r.positionMs ?? 0) / 1000 >= dur - 5) ? 1 : 0;
      await db.positions.put({ key: m.key, position: done ? 0 : (r.positionMs ?? 0) / 1000, duration: dur, updatedAt: Date.now(), completed: done as 0 | 1, private: m.private });
      await recordHistory(m.key, m.private);
    }
    if (r.error) toast(`Native player error: ${r.error}`, 6000);
    return true;
  } catch (e) {
    toast((e as Error).message || 'Could not open the native player', 5000);
    return false;
  }
}
