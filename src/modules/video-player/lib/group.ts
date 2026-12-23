import type { MediaItem } from '../types';

/** Words that describe the release, not the title. */
const CAMERA = /^(img|vid|pxl|dscn?|dcim|mov|mvi|wa|video|audio|rec|recording|voice|screen ?record(ing|er)?|untitled|new video|file|clip|download)( \d+)*$/;
const NOISE = /\b(2160p|1440p|1080p|720p|576p|480p|360p|240p|4k|8k|uhd|hdr10?|hdr|sdr|x264|x265|h\.?264|h\.?265|hevc|avc|av1|vp9|aac|ac3|eac3|dts|ddp?5\.1|5\.1|2\.0|web[- ]?dl|web[- ]?rip|webrip|hd[- ]?rip|dvd[- ]?rip|br[- ]?rip|blu[- ]?ray|bdrip|hdtv|hdcam|camrip|10bit|8bit|esub|esubs|dual audio|final|full|hd)\b/g;
/** "S01E02", "1x02", "ep 3", "episode 3", "part 2", "lecture 4" ... : the part that changes between items of one set. */
const EP = /\b(s\d{1,2}[ ._-]?e\d{1,3}|\d{1,2}x\d{1,3}|(?:ep|episode|part|pt|l|lec|lecture|class|day|chapter|ch|lesson|video|vid|session|unit|topic|module|vol|volume|no|number)[ ._#-]*\d{1,4})\b/gi;

export interface Parsed { key: string; title: string; num: number }

/** Reduce a file name to the shared title plus its sequence number. null when nothing meaningful is left. */
export function parseName(fileName: string): Parsed | null {
  let s = fileName.replace(/\.[a-z0-9]{2,4}$/i, '');
  s = s.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ');
  s = s.replace(/[._]+/g, ' ');
  // dates, clock times and long id numbers identify a recording, not a series: drop them first so "WhatsApp Video 2023-11-25 at 10.31" files group together
  s = s.replace(/\b(19|20)\d{2}[ ._-]\d{1,2}[ ._-]\d{1,2}\b/g, ' ').replace(/\b\d{1,2}[ .:]\d{2}[ .:]\d{2}( ?[ap]m)?\b/gi, ' ').replace(/\b\d{6,}\b/g, ' ').replace(/\bat\b/gi, ' ');
  let num = -1;
  const se = s.match(/\bs(\d{1,2})[ ._-]?e(\d{1,3})\b/i) ?? s.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (se) { num = Number(se[1]) * 1000 + Number(se[2]); s = s.replace(se[0], ' '); } // seasons stay in one group, ordered season then episode
  else {
    // only the LAST marker is the sequence number; earlier ones ("Class 12" in "Physics Class 12 Chapter 3") stay part of the title
    const epMatch = [...s.matchAll(EP)].pop();
    if (epMatch && epMatch.index !== undefined) {
      const all = epMatch[0].match(/\d+/g); num = all ? Number(all[all.length - 1]) : -1;
      s = s.slice(0, epMatch.index) + ' ' + s.slice(epMatch.index + epMatch[0].length);
    }
  }
  s = s.toLowerCase().replace(NOISE, ' ');
  if (num < 0) { // trailing number: "Maths 12", "Maths - 12", "Maths_12"
    const t = s.match(/[\s-]*(\d{1,4})\s*$/);
    if (t && s.replace(t[0], '').trim().length >= 3) { num = Number(t[1]); s = s.replace(t[0], ' '); }
  }
  s = s.replace(/[-–—:|,#+]+/g, ' ').replace(/\b(19|20)\d{2}\b/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/\b\d{6,}\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length < 3 || CAMERA.test(s)) return null;
  return { key: s, title: s.replace(/\b\w/g, (c) => c.toUpperCase()), num };
}

export interface Group { key: string; title: string; items: MediaItem[]; sub?: string }

/** Last folder name + full path of an item's folder. */
export function folderInfo(m: MediaItem): { name: string; path: string } {
  const path = (m.folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const name = path.split('/').filter(Boolean).pop() || '';
  return { name: name || 'No folder', path };
}
function commonFolder(items: MediaItem[]): string | undefined {
  const f = new Set(items.map((m) => folderInfo(m).path));
  return f.size === 1 ? [...f][0] || undefined : `${f.size} folders`;
}

/** Items sharing a title (2 or more, same kind) form a group. Everything else is returned as singles. */
export function groupByName(list: MediaItem[], order: 'title' | 'list' = 'title'): { groups: Group[]; singles: MediaItem[] } {
  const pos = new Map(list.map((m, i) => [m.key, i]));
  const map = new Map<string, { title: string; rows: { m: MediaItem; num: number }[] }>();
  const singles: MediaItem[] = [];
  const unparsed: MediaItem[] = [];
  for (const m of list) {
    const p = parseName(m.name);
    if (!p) { unparsed.push(m); continue; }
    const k = `${m.kind}|${p.key}`;
    const g = map.get(k) ?? { title: p.title, rows: [] };
    g.rows.push({ m, num: p.num });
    map.set(k, g);
  }
  const groups: Group[] = [];
  for (const [k, g] of map) {
    if (g.rows.length < 2) { singles.push(g.rows[0].m); continue; }
    g.rows.sort((a, b) => (a.num >= 0 && b.num >= 0 ? a.num - b.num : 0) || a.m.name.localeCompare(b.m.name, undefined, { numeric: true }));
    groups.push({ key: k, title: g.title, items: g.rows.map((r) => r.m), sub: commonFolder(g.rows.map((r) => r.m)) });
  }
  // follow the chosen sort: A-Z by title, or by where the group's first file sits in the sorted list (newest / longest / biggest first ...)
  if (order === 'title') groups.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  else groups.sort((a, b) => Math.min(...a.items.map((m) => pos.get(m.key) ?? 1e9)) - Math.min(...b.items.map((m) => pos.get(m.key) ?? 1e9)));
  return { groups, singles: [...singles, ...unparsed] };
}

/* ---------------- other ways to group ---------------- */
export type GroupMode = 'none' | 'name' | 'folder' | 'date' | 'resolution' | 'duration' | 'status' | 'size' | 'format' | 'orientation' | 'source';
export const GROUP_MODES: { v: GroupMode; l: string; hint: string }[] = [
  { v: 'none', l: 'No grouping', hint: 'Plain list' },
  { v: 'name', l: 'Name', hint: 'Episodes and numbered lectures together' },
  { v: 'folder', l: 'Folder', hint: 'Same folders as on your phone' },
  { v: 'status', l: 'Watch status', hint: 'Not watched, in progress, completed' },
  { v: 'date', l: 'Date', hint: 'Today, last 7 days, last 30 days, this year, older' },
  { v: 'resolution', l: 'Resolution', hint: '4K, 1080p, 720p, SD' },
  { v: 'duration', l: 'Duration', hint: 'Short, medium, long' },
  { v: 'size', l: 'File size', hint: 'Small to very large' },
  { v: 'format', l: 'Format', hint: 'MP4, MKV, MP3 and so on' },
  { v: 'orientation', l: 'Orientation', hint: 'Landscape and portrait' },
  { v: 'source', l: 'Source', hint: 'Picked, device scan, network, downloads' },
];

export interface PosLite { position: number; completed: 0 | 1 }
type Bucket = { order: number; title: string };

const MB = 1024 * 1024;
function bucket(m: MediaItem, mode: GroupMode, pos: Map<string, PosLite>, now: number): Bucket {
  switch (mode) {
    case 'status': {
      const p = pos.get(m.key);
      if (p?.completed) return { order: 2, title: 'Completed' };
      if (p && p.position > 5) return { order: 1, title: 'In progress' };
      return { order: 0, title: 'Not watched yet' };
    }
    case 'date': {
      const age = (now - (m.lastModified || m.addedAt)) / 86_400_000;
      if (age < 1) return { order: 0, title: 'Today' };
      if (age < 7) return { order: 1, title: 'Last 7 days' };
      if (age < 30) return { order: 2, title: 'Last 30 days' };
      if (age < 365) return { order: 3, title: 'This year' };
      return { order: 4, title: 'Older' };
    }
    case 'resolution': {
      if (m.kind === 'audio') return { order: 9, title: 'Audio' };
      const h = m.width && m.height ? Math.min(m.width, m.height) : 0; // short side: 1920x1080 and 1080x1920 are both 1080p
      if (!h) return { order: 8, title: 'Unknown resolution' };
      if (h >= 2160) return { order: 0, title: '4K (2160p+)' };
      if (h >= 1440) return { order: 1, title: '1440p' };
      if (h >= 1080) return { order: 2, title: '1080p' };
      if (h >= 720) return { order: 3, title: '720p' };
      if (h >= 480) return { order: 4, title: '480p' };
      return { order: 5, title: 'Below 480p' };
    }
    case 'duration': {
      const d = m.duration || 0;
      if (!d) return { order: 9, title: 'Unknown length' };
      if (d < 300) return { order: 0, title: 'Short (under 5 min)' };
      if (d < 1800) return { order: 1, title: 'Medium (5-30 min)' };
      if (d < 3600) return { order: 2, title: 'Long (30-60 min)' };
      return { order: 3, title: 'Very long (over 1 hour)' };
    }
    case 'size': {
      if (m.size < 100 * MB) return { order: 0, title: 'Under 100 MB' };
      if (m.size < 1024 * MB) return { order: 1, title: '100 MB - 1 GB' };
      if (m.size < 4096 * MB) return { order: 2, title: '1 - 4 GB' };
      return { order: 3, title: 'Over 4 GB' };
    }
    case 'folder': { const f = folderInfo(m); return { order: 0, title: f.path || 'No folder' }; }
    case 'format': return { order: 0, title: (m.ext || 'unknown').toUpperCase() };
    case 'orientation': {
      if (m.kind === 'audio') return { order: 9, title: 'Audio' };
      if (!m.width || !m.height) return { order: 8, title: 'Unknown' };
      if (m.height > m.width * 1.05) return { order: 1, title: 'Portrait' };
      return { order: 0, title: 'Landscape' };
    }
    case 'source':
      return m.source === 'mediastore' || m.source === 'vault' ? { order: 0, title: 'Device scan' } : m.source === 'local' ? { order: 1, title: 'Picked files' }
        : m.source === 'download' ? { order: 2, title: 'Downloads' } : { order: 3, title: 'Network links' };
    default: return { order: 0, title: 'All' };
  }
}

/** Every item lands in exactly one bucket; empty buckets are not shown. Item order inside a bucket is the order of `list`. */
export function groupByMode(list: MediaItem[], mode: GroupMode, pos: Map<string, PosLite>): Group[] {
  const now = Date.now();
  const map = new Map<string, { order: number; title: string; items: MediaItem[] }>();
  for (const m of list) {
    const b = bucket(m, mode, pos, now);
    const k = `${mode}|${b.title}`;
    const g = map.get(k) ?? { ...b, items: [] };
    g.items.push(m); map.set(k, g);
  }
  const arr = [...map.entries()].map(([key, g]) => ({ key, title: g.title, items: g.items, order: g.order }));
  arr.sort(mode === 'format' ? (a, b) => b.items.length - a.items.length
    : mode === 'folder' ? (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
    : (a, b) => a.order - b.order);
  return arr.map(({ key, title, items }) => mode === 'folder'
    ? { key, title: folderInfo(items[0]).name, items, sub: title === 'No folder' ? undefined : title }
    : { key, title, items });
}
