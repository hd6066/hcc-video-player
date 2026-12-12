export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));

export function fmtTime(s: number, ms = false): string {
  if (!isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  const base = h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  return ms ? `${base}.${String(Math.floor((s % 1) * 1000)).padStart(3, '0')}` : base;
}

/** "1:02:03.5", "02:03", "90" -> seconds */
export function parseTime(str: string): number | null {
  const parts = str.trim().split(':');
  if (!parts.length || parts.length > 3) return null;
  let total = 0;
  for (const p of parts) {
    const n = Number(p);
    if (!isFinite(n) || n < 0) return null;
    total = total * 60 + n;
  }
  return total;
}

export function fmtSize(b: number): string {
  if (!b) return '—';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
  return `${b >= 100 || i === 0 ? b.toFixed(0) : b.toFixed(1)} ${u[i]}`;
}

export const VIDEO_EXT = ['mp4', 'm4v', 'mkv', 'avi', 'mov', 'webm', 'ts', '3gp', 'mpg', 'mpeg', 'ogv', 'flv', 'wmv'];
export const AUDIO_EXT = ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'wma'];
export const SUB_EXT = ['srt', 'vtt', 'ass', 'ssa'];

export const extOf = (name: string) => (name.split('?')[0].match(/\.([A-Za-z0-9]+)$/)?.[1] ?? '').toLowerCase();
export const baseName = (name: string) => name.replace(/\.[A-Za-z0-9]+$/, '');
export function kindOf(name: string): 'video' | 'audio' | 'sub' | null {
  const e = extOf(name);
  if (VIDEO_EXT.includes(e)) return 'video';
  if (AUDIO_EXT.includes(e)) return 'audio';
  if (SUB_EXT.includes(e)) return 'sub';
  return null;
}

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', avi: 'video/x-msvideo', mov: 'video/quicktime',
  webm: 'video/webm', ts: 'video/mp2t', '3gp': 'video/3gpp', mpg: 'video/mpeg', mpeg: 'video/mpeg', ogv: 'video/ogg',
  flv: 'video/x-flv', wmv: 'video/x-ms-wmv',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg',
  oga: 'audio/ogg', opus: 'audio/ogg', wma: 'audio/x-ms-wma',
};
export const mimeOf = (ext: string) => MIME[ext] ?? 'application/octet-stream';

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const todayStr = () => new Date().toISOString().slice(0, 10);

export function debounce<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  let t: number | undefined;
  return (...a: A) => { clearTimeout(t); t = window.setTimeout(() => fn(...a), ms); };
}

export function fileNameFromUrl(url: string) {
  try {
    const p = new URL(url).pathname.split('/').filter(Boolean).pop();
    return decodeURIComponent(p || 'stream');
  } catch { return 'stream'; }
}

/** Watch time for analytics: seconds under a minute, otherwise whole minutes. */
export const fmtWatched = (sec: number) => (sec < 60 ? `${Math.round(sec)} s` : `${Math.round(sec / 60)} min`);
