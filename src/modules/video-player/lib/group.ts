import type { MediaItem } from '../types';

/** Words that describe the release, not the title. */
const CAMERA = /^(img|vid|pxl|dscn?|dcim|mov|mvi|wa|video|audio|rec|recording|voice|screen ?record(ing|er)?|untitled|new video|file|clip|download)( \d+)*$/;
const NOISE = /\b(2160p|1440p|1080p|720p|576p|480p|360p|240p|4k|8k|uhd|hdr10?|hdr|sdr|x264|x265|h\.?264|h\.?265|hevc|avc|av1|vp9|aac|ac3|eac3|dts|ddp?5\.1|5\.1|2\.0|web[- ]?dl|web[- ]?rip|webrip|hd[- ]?rip|dvd[- ]?rip|br[- ]?rip|blu[- ]?ray|bdrip|hdtv|hdcam|camrip|10bit|8bit|esub|esubs|hindi|english|dual audio|final|full|hd)\b/g;
/** "S01E02", "1x02", "ep 3", "episode 3", "part 2", "lecture 4" ... : the part that changes between items of one set. */
const EP = /\b(s\d{1,2}[ ._-]?e\d{1,3}|\d{1,2}x\d{1,3}|(?:ep|episode|part|pt|lec|lecture|class|day|chapter|ch|lesson|video|vid|session|unit|topic|module|vol|volume|no|number)[ ._#-]*\d{1,4})\b/gi;

export interface Parsed { key: string; title: string; num: number }

/** Reduce a file name to the shared title plus its sequence number. null when nothing meaningful is left. */
export function parseName(fileName: string): Parsed | null {
  let s = fileName.replace(/\.[a-z0-9]{2,4}$/i, '');
  s = s.replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ');
  s = s.replace(/[._]+/g, ' ');
  let num = -1;
  const se = s.match(/\bs(\d{1,2})[ ._-]?e(\d{1,3})\b/i) ?? s.match(/\b(\d{1,2})x(\d{1,3})\b/i);
  if (se) { num = Number(se[1]) * 1000 + Number(se[2]); s = s.replace(se[0], ' '); } // seasons stay in one group, ordered season then episode
  else {
    const epMatch = [...s.matchAll(EP)].pop();
    if (epMatch) { const all = epMatch[0].match(/\d+/g); num = all ? Number(all[all.length - 1]) : -1; s = s.replace(EP, ' '); }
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

export interface Group { key: string; title: string; items: MediaItem[] }

/** Items sharing a title (2 or more, same kind) form a group. Everything else is returned as singles. */
export function groupByName(list: MediaItem[]): { groups: Group[]; singles: MediaItem[] } {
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
    groups.push({ key: k, title: g.title, items: g.rows.map((r) => r.m) });
  }
  groups.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
  return { groups, singles: [...singles, ...unparsed] };
}
