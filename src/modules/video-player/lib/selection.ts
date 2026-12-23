import type { MediaItem, PositionRow } from '../types';

export interface SelStats {
  count: number; videos: number; audios: number; size: number; duration: number; unknownDuration: number;
  byRes: [string, number][]; byExt: [string, number][]; folders: number; watched: number; inProgress: number; unwatched: number;
  duplicates: number; oldest: number; newest: number; devices: number; web: number; longest?: MediaItem; biggest?: MediaItem;
}

export function resLabel(m: MediaItem): string {
  if (m.kind !== 'video' || !m.height) return m.kind === 'audio' ? 'Audio' : 'Unknown';
  const h = Math.max(m.width, m.height) >= 3800 || m.height >= 2000 ? '4K' : m.height >= 1400 ? '1440p' : m.height >= 1000 ? '1080p' : m.height >= 700 ? '720p' : m.height >= 450 ? '480p' : 'SD';
  return h;
}

function dupKey(m: MediaItem) { return m.hash ? `h:${m.hash}` : `n:${m.name}|${m.size}`; }

export function selectionStats(items: MediaItem[], pos: Map<string, PositionRow>): SelStats {
  const res = new Map<string, number>(), ext = new Map<string, number>(), seen = new Map<string, number>();
  let size = 0, duration = 0, unknownDuration = 0, watched = 0, inProgress = 0, oldest = 0, newest = 0, devices = 0;
  let longest: MediaItem | undefined, biggest: MediaItem | undefined;
  for (const m of items) {
    size += m.size || 0; duration += m.duration || 0; if (!m.duration) unknownDuration++;
    res.set(resLabel(m), (res.get(resLabel(m)) ?? 0) + 1);
    const e = (m.ext || '?').toUpperCase(); ext.set(e, (ext.get(e) ?? 0) + 1);
    seen.set(dupKey(m), (seen.get(dupKey(m)) ?? 0) + 1);
    const p = pos.get(m.key);
    if (p?.completed) watched++; else if (p && p.position > 5) inProgress++;
    const t = m.lastModified || m.addedAt; if (t) { if (!oldest || t < oldest) oldest = t; if (t > newest) newest = t; }
    if (m.source === 'mediastore' || m.source === 'vault') devices++;
    if (!longest || (m.duration || 0) > (longest.duration || 0)) longest = m;
    if (!biggest || (m.size || 0) > (biggest.size || 0)) biggest = m;
  }
  const duplicates = [...seen.values()].reduce((a, n) => a + (n > 1 ? n - 1 : 0), 0);
  const desc = (a: [string, number], b: [string, number]) => b[1] - a[1];
  return {
    count: items.length, videos: items.filter((m) => m.kind === 'video').length, audios: items.filter((m) => m.kind === 'audio').length,
    size, duration, unknownDuration, byRes: [...res].sort(desc), byExt: [...ext].sort(desc), folders: new Set(items.map((m) => m.folder)).size,
    watched, inProgress, unwatched: items.length - watched - inProgress, duplicates, oldest, newest, devices, web: items.length - devices, longest, biggest,
  };
}

/** Keys that are extra copies of another file in the list (the first copy is kept out of the result). */
export function duplicateKeys(items: MediaItem[]): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const m of items) { const k = dupKey(m); if (seen.has(k)) out.push(m.key); else seen.add(k); }
  return out;
}

export function statsText(s: SelStats, fmtSize: (n: number) => string, fmtTime: (n: number) => string): string {
  return [`${s.count} files (${s.videos} video, ${s.audios} audio)`, `Total size: ${fmtSize(s.size)}`, `Total duration: ${fmtTime(s.duration)}${s.unknownDuration ? ` (+${s.unknownDuration} with unknown length)` : ''}`,
    `Quality: ${s.byRes.map(([k, n]) => `${k} ${n}`).join(', ')}`, `Formats: ${s.byExt.map(([k, n]) => `${k} ${n}`).join(', ')}`,
    `Watched ${s.watched}, in progress ${s.inProgress}, not started ${s.unwatched}`, `Duplicates: ${s.duplicates}`].join('\n');
}
