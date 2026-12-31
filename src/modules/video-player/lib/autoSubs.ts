import { db } from '../db';
import { getSettings } from '../settings';
import { isNativePlatform } from './native';
import { nativeShell } from './mediastore';
import { decodeText, langFromName, parseSubs } from './subs';
import type { MediaItem } from '../types';

/** A subtitle file the phone found next to a video. `i` is the position in the list that was asked about. */
export interface Sidecar { i: number; name: string; uri: string; data?: string }

const videoId = (m: MediaItem) => (m.source === 'mediastore' && m.kind === 'video' ? Number(/^ms:video:(\d+)$/.exec(m.key)?.[1] ?? -1) : -1);

/** `allowed` is false without "All files access"; null means this build (or the web) cannot look at all. */
export async function findSidecars(list: MediaItem[], data = false): Promise<{ allowed: boolean | null; files: Sidecar[] }> {
  if (!isNativePlatform()) return { allowed: null, files: [] };
  const items = list.map((m, i) => ({ i, id: videoId(m) })).filter((x) => x.id >= 0);
  let timer = 0;
  try {
    // never hold up playback for this
    const r = await Promise.race([
      nativeShell.findSubtitles({ items, data }),
      new Promise<null>((res) => { timer = window.setTimeout(() => res(null), 2500); }),
    ]);
    return r ? { allowed: r.allowed, files: r.files ?? [] } : { allowed: null, files: [] };
  } catch { return { allowed: null, files: [] }; } finally { window.clearTimeout(timer); }
}

/** Preferred language first, the order found otherwise. */
export const byLanguage = (files: Sidecar[]) => {
  const want = getSettings().subtitle.lang;
  return [...files].sort((a, b) => Number(langFromName(b.name) === want) - Number(langFromName(a.name) === want));
};

/** For the web player: copy the found files into the video's subtitle list (once per file name). */
export async function importSidecars(key: string) {
  if (!isNativePlatform() || !getSettings().subtitle.autoDetect) return;
  const m = await db.media.get(key);
  if (!m || videoId(m) < 0) return;
  const { files } = await findSidecars([m], true);
  if (!files.length) return;
  const have = new Set((await db.subs.where('key').equals(key).toArray()).map((r) => r.name));
  for (const f of byLanguage(files)) {
    if (have.has(f.name) || !f.data) continue;
    try {
      const bytes = Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0));
      const cues = parseSubs(decodeText(bytes.buffer), f.name);
      if (cues.length) { await db.subs.add({ key, name: f.name, lang: langFromName(f.name), cues, origin: 'file' }); have.add(f.name); }
    } catch { /* unreadable file: skip it */ }
  }
}
