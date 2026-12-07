import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { player, useClock, usePlayer } from '../engine/player';
import { fmtTime } from '../lib/util';
import { useBatterySaver } from '../lib/battery';

/** Seek bar with buffered range, A-B markers, chapter/bookmark ticks and (local files only) a decoded thumbnail preview. */
export function Seekbar({ onScrub }: { onScrub?: (s: boolean) => void }) {
  const st = usePlayer();
  const { time, duration, buffered } = useClock();
  const bar = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  const marks = useLiveQuery(() => (st.key ? db.bookmarks.where('key').equals(st.key).toArray() : []), [st.key], []);
  const saver = useBatterySaver();
  const canPreview = st.srcType === 'file' && !saver && st.item?.kind === 'video';

  const frac = (e: React.PointerEvent) => { const r = bar.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); };
  const shown = hover != null ? hover : duration ? time / duration : 0;
  if (st.live) return <div className="flex-1 text-center text-xs font-semibold text-red-400">● LIVE</div>;

  return (
    <div className="relative flex-1 touch-none py-3" ref={bar}
      onPointerDown={(e) => { e.stopPropagation(); (e.currentTarget as Element).setPointerCapture(e.pointerId); setDrag(true); onScrub?.(true); setHover(frac(e)); }}
      onPointerMove={(e) => { if (drag) setHover(frac(e)); }}
      onPointerUp={(e) => { e.stopPropagation(); if (drag && duration) player.seek(frac(e) * duration); setDrag(false); setHover(null); onScrub?.(false); }}>
      {drag && hover != null && duration > 0 && (
        <div className="pointer-events-none absolute bottom-8 -translate-x-1/2 text-center" style={{ left: `${hover * 100}%` }}>
          {canPreview && <Preview t={hover * duration} />}
          <div className="mt-1 rounded bg-black/80 px-1.5 py-0.5 text-xs">{fmtTime(hover * duration)}</div>
        </div>
      )}
      <div className="relative h-1.5 rounded-full bg-white/20">
        <div className="absolute inset-y-0 left-0 rounded-full bg-white/30" style={{ width: `${duration ? (buffered / duration) * 100 : 0}%` }} />
        {st.abA != null && duration > 0 && <div className="absolute inset-y-0 bg-amber-400/60" style={{ left: `${(st.abA / duration) * 100}%`, width: `${(((st.abB ?? time) - st.abA) / duration) * 100}%` }} />}
        <div className="absolute inset-y-0 left-0 rounded-full bg-secondary" style={{ width: `${shown * 100}%` }} />
        {duration > 0 && marks.filter((m) => m.kind === 'chapter' || m.kind === 'bookmark').map((m) => <span key={m.id} className="absolute top-0 h-1.5 w-0.5 bg-white" style={{ left: `${(m.t / duration) * 100}%` }} />)}
        <div className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow" style={{ left: `${shown * 100}%` }} />
      </div>
    </div>
  );
}

/** Second hidden decode of the same blob URL; drawn to a canvas while scrubbing. */
function Preview({ t }: { t: number }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const vid = useRef<HTMLVideoElement | null>(null);
  const busy = useRef(false);
  const want = useRef(t);
  want.current = t;

  useEffect(() => {
    const v = document.createElement('video');
    v.muted = true; v.preload = 'auto'; v.src = player.video.currentSrc;
    vid.current = v;
    const draw = () => {
      const c = cv.current; if (!c || !v.videoWidth) return;
      c.width = 160; c.height = Math.round((160 * v.videoHeight) / v.videoWidth);
      c.getContext('2d')?.drawImage(v, 0, 0, c.width, c.height);
    };
    v.onseeked = () => { draw(); busy.current = false; if (Math.abs(want.current - v.currentTime) > 1) { busy.current = true; v.currentTime = want.current; } };
    return () => { v.onseeked = null; v.removeAttribute('src'); v.load(); };
  }, []);

  useEffect(() => {
    const v = vid.current;
    if (v && !busy.current && v.readyState >= 1) { busy.current = true; v.currentTime = t; }
  }, [t]);

  return <canvas ref={cv} className="mx-auto w-40 rounded-lg bg-black ring-1 ring-white/20" width={160} height={90} />;
}
