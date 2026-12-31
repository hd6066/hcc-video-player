export type YtRef = { video?: string; list?: string; start?: number };

/** Understands watch, youtu.be, shorts, live, embed, music.youtube and playlist links. Returns null for anything else. */
export function parseYouTube(input: string): YtRef | null {
  const t = input.trim();
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`); } catch { return null; }
  const h = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
  const ID = /^[\w-]{11}$/;
  let video: string | undefined;
  if (h === 'youtu.be') video = u.pathname.slice(1).split('/')[0];
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') video = u.searchParams.get('v') ?? undefined;
    else { const m = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})/); if (m) video = m[1]; }
  } else return null;
  const list = u.searchParams.get('list') ?? undefined;
  if (video && !ID.test(video)) video = undefined;
  if (!video && !list) return null;
  const ts = u.searchParams.get('t') ?? u.searchParams.get('start');
  let start: number | undefined;
  if (ts) { const m = ts.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/); if (m) start = (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + (+(m[3] ?? 0)); }
  return { video, list, start: start || undefined };
}

export const isYouTubeUrl = (s: string) => !!parseYouTube(s);

export function embedUrl(r: YtRef): string {
  // enablejsapi: lets the app pause the video when headphones are unplugged
  const p = new URLSearchParams({ playsinline: '1', rel: '0', modestbranding: '1', enablejsapi: '1', origin: location.origin });
  if (r.start) p.set('start', String(r.start));
  if (r.video) { if (r.list) p.set('list', r.list); return `https://www.youtube-nocookie.com/embed/${r.video}?${p}`; }
  p.set('listType', 'playlist'); p.set('list', r.list as string);
  return `https://www.youtube-nocookie.com/embed/videoseries?${p}`;
}

export const watchUrl = (r: YtRef) => (r.video ? `https://www.youtube.com/watch?v=${r.video}${r.list ? `&list=${r.list}` : ''}${r.start ? `&t=${r.start}s` : ''}` : `https://www.youtube.com/playlist?list=${r.list}`);

const KEY = 'hcc.yt.recent';
export type YtRecent = { url: string; at: number };
export function ytRecent(): YtRecent[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } }
export function ytRemember(url: string) { try { localStorage.setItem(KEY, JSON.stringify([{ url, at: Date.now() }, ...ytRecent().filter((x) => x.url !== url)].slice(0, 20))); } catch { /* storage unavailable */ } }
export function ytForget(url: string) { try { localStorage.setItem(KEY, JSON.stringify(ytRecent().filter((x) => x.url !== url))); } catch { /* storage unavailable */ } }
