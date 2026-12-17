import { useState } from 'react';
import { ClipboardPaste, ExternalLink, Play, Trash2 } from 'lucide-react';
import { Row, Screen, Section } from '../ui/ui';
import { nav, q, useRoute } from '../lib/router';
import { toast } from '../lib/toast';
import { embedUrl, parseYouTube, watchUrl, ytForget, ytRecent, ytRemember } from '../lib/youtube';

/** Plays YouTube links with YouTube's own official embedded player (its terms: no stream extraction, no download, ads stay). */
export function YouTube() {
  const { query } = useRoute();
  const cur = query.get('u') ?? '';
  const ref = cur ? parseYouTube(cur) : null;
  const [text, setText] = useState('');
  const [, bump] = useState(0);
  const go = (raw: string) => {
    const r = parseYouTube(raw);
    if (!r) return toast('This is not a YouTube link');
    ytRemember(raw.trim());
    nav(`/youtube?u=${q(raw.trim())}`);
  };
  const paste = async () => {
    try { const t = await navigator.clipboard.readText(); if (!t) return toast('Clipboard is empty'); setText(t); go(t); }
    catch { toast('Clipboard blocked: long-press the box and paste'); }
  };
  return (
    <Screen title="YouTube">
      {ref && (
        <div className="mb-4">
          <div className="aspect-video w-full overflow-hidden rounded-2xl bg-black">
            <iframe key={cur} className="h-full w-full" src={embedUrl(ref)} title="YouTube player" allow="autoplay; fullscreen; picture-in-picture; encrypted-media; accelerometer; gyroscope" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          </div>
          <div className="mt-2 flex gap-2">
            <button className="btn btn-ghost flex-1" onClick={() => window.open(watchUrl(ref), '_blank')}><ExternalLink size={16} />Open in YouTube</button>
          </div>
          <p className="mt-2 text-xs text-muted">Plays in YouTube's own player. If it says "video unavailable" or "playback disabled", the owner has blocked embedding: use Open in YouTube.</p>
        </div>
      )}
      <div className="space-y-2">
        <input className="input" placeholder="Paste a YouTube link (watch, youtu.be, shorts, live, playlist)" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') go(text); }} />
        <div className="flex gap-2">
          <button className="btn btn-primary flex-1" onClick={() => go(text)}><Play size={16} />Play</button>
          <button className="btn btn-ghost flex-1" onClick={paste}><ClipboardPaste size={16} />Paste &amp; play</button>
        </div>
        <p className="text-xs text-muted">Needs internet. YouTube plays here with its own controls and ads. Not available: downloads, offline, background audio, HCC gestures, notes and subtitles (YouTube's rules do not allow extracting the stream). Tip: in the YouTube app tap Share &gt; Copy link, then Paste &amp; play.</p>
      </div>
      {ytRecent().length > 0 && <Section title="Recent YouTube links">
        {ytRecent().map((r) => <Row key={r.url} title={r.url.replace(/^https?:\/\/(www\.)?/, '')} onClick={() => go(r.url)} right={<button aria-label="Remove" className="p-2 text-muted" onClick={(e) => { e.stopPropagation(); ytForget(r.url); bump((n) => n + 1); }}><Trash2 size={16} /></button>} />)}
      </Section>}
    </Screen>
  );
}
