import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Pause, Play, X } from 'lucide-react';
import { player, usePlayer, useClock } from '../engine/player';
import { activeCues } from '../lib/subs';
import { useSettings } from '../settings';
import { nav } from '../lib/router';
import { usePipActive } from '../lib/nativePip';

/** Owns the single <video> stage. Full mode fills the screen under the controls, mini mode is a draggable floating window,
 *  audio items show nothing here (MiniBar handles them). Playback continues while the user browses the app. */
export function PlayerHost() {
  const st = usePlayer();
  const pip = usePipActive();
  const host = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [pos, setPos] = useState({ x: 12, y: 96 });
  const drag = useRef<{ dx: number; dy: number } | null>(null);

  useLayoutEffect(() => {
    const h = host.current; if (!h) return;
    h.replaceChildren(player.video);
  }, [st.vid]);

  useEffect(() => {
    const b = box.current; if (!b) return;
    const ro = new ResizeObserver(() => setSize({ w: b.clientWidth, h: b.clientHeight }));
    ro.observe(b);
    return () => ro.disconnect();
  }, [st.mode]);

  const v = player.video;
  const odd = st.rotation % 180 !== 0;
  v.style.objectFit = st.aspect === 'fill' || st.aspect === 'zoom' ? 'cover' : st.aspect === 'stretch' || st.aspect === '16:9' || st.aspect === '4:3' ? 'fill' : 'contain';
  v.style.width = odd ? `${size.h}px` : '100%';
  v.style.height = odd ? `${size.w}px` : '100%';
  v.style.transform = `rotate(${st.rotation}deg) scale(${st.aspect === 'zoom' ? st.zoom : 1})`;
  v.style.position = odd ? 'absolute' : 'static';
  if (odd) { v.style.left = `${(size.w - size.h) / 2}px`; v.style.top = `${(size.h - size.w) / 2}px`; }
  else { v.style.left = ''; v.style.top = ''; }

  if (st.mode === 'closed' || !st.item) return <div key="closed" ref={host} className="hidden" />;
  const audioItem = st.item.kind === 'audio' || st.audioOnly;
  const full = st.mode === 'full';
  const ratio = st.aspect === '16:9' ? '16 / 9' : st.aspect === '4:3' ? '4 / 3' : undefined;

  const cls = pip && !audioItem ? 'fixed inset-0 z-[300] bg-black' : full ? 'fixed inset-0 z-40 bg-black' : audioItem ? 'fixed -left-[9999px] top-0 h-px w-px overflow-hidden' : 'fixed z-[60] h-[126px] w-56 overflow-hidden rounded-2xl bg-black shadow-2xl ring-1 ring-white/10';
  const style = pip || full || audioItem ? undefined : { left: pos.x, top: pos.y };

  return (
    <div key="open" ref={box} className={cls} style={style}
      onPointerDown={(e) => { if (full || pip) return; drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y }; (e.target as Element).setPointerCapture?.(e.pointerId); }}
      onPointerMove={(e) => { if (drag.current) setPos({ x: Math.max(0, e.clientX - drag.current.dx), y: Math.max(0, e.clientY - drag.current.dy) }); }}
      onPointerUp={() => { drag.current = null; }}>
      <div className="flex h-full w-full items-center justify-center" style={{ filter: `brightness(${st.brightness})`, visibility: full && audioItem ? 'hidden' : 'visible' }}>
        <div ref={host} className="relative flex h-full w-full items-center justify-center" style={ratio ? { aspectRatio: ratio, height: 'auto', maxHeight: '100%', maxWidth: '100%' } : undefined} />
      </div>
      {(full || pip) && !audioItem && <SubtitleOverlay />}
      {!full && !pip && !audioItem && <MiniControls />}
    </div>
  );
}

export function SubtitleOverlay() {
  const st = usePlayer();
  const { time } = useClock();
  const s = useSettings().subtitle;
  const cues = st.subId?.startsWith('emb:') ? [] : activeCues(st.cues, time, st.subDelay / 1000);
  const text = st.subId?.startsWith('emb:') ? st.embText : cues.map((c) => c.text).join('\n');
  if (!st.subId || !text) return null;
  const shadow = s.outline ? `-1px -1px 0 ${s.outlineColor},1px -1px 0 ${s.outlineColor},-1px 1px 0 ${s.outlineColor},1px 1px 0 ${s.outlineColor}` : 'none';
  const bg = `${s.bg}${Math.round(s.bgOpacity * 255).toString(16).padStart(2, '0')}`;
  return (
    <div className="pointer-events-none absolute inset-x-0 flex justify-center px-4" style={{ bottom: `${s.bottom}%` }}>
      <span className="whitespace-pre-line rounded-md px-2 py-1 text-center font-medium leading-snug"
        style={{ fontSize: s.size, color: s.color, background: bg, textShadow: shadow, fontFamily: s.font }}>{text}</span>
    </div>
  );
}

function MiniControls() {
  const st = usePlayer();
  return (
    <div className="absolute inset-0 flex items-end justify-between bg-gradient-to-t from-black/70 to-transparent p-2">
      <button aria-label={st.playing ? 'Pause' : 'Play'} onPointerDown={(e) => e.stopPropagation()} onClick={() => player.toggle()} className="rounded-full bg-black/60 p-1.5">{st.playing ? <Pause size={16} /> : <Play size={16} />}</button>
      <div className="flex gap-1.5">
        <button aria-label="Expand" onPointerDown={(e) => e.stopPropagation()} onClick={() => { player.setMode('full'); nav('/play'); }} className="rounded-full bg-black/60 p-1.5"><Maximize2 size={16} /></button>
        <button aria-label="Close player" onPointerDown={(e) => e.stopPropagation()} onClick={() => player.close()} className="rounded-full bg-black/60 p-1.5"><X size={16} /></button>
      </div>
    </div>
  );
}
