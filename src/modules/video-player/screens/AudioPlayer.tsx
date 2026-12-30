import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Music, Pause, Play, Repeat, Repeat1, Share2, ShieldCheck, Shuffle, SkipBack, SkipForward, Timer, Video, X } from 'lucide-react';
import { player, useClock, usePlayer } from '../engine/player';
import { fmtTime } from '../lib/util';
import { back, nav } from '../lib/router';
import { useBatterySaver } from '../lib/battery';
import { Sheet, SliderRow, ToggleRow } from '../ui/ui';
import { patchSettings, useSettings } from '../settings';
import { EQ_FREQS, EQ_PRESETS } from '../engine/audioFx';
import { toast } from '../lib/toast';
import { canShare, requestShare } from '../lib/share';
import { moveToVaultFromPlayer } from '../lib/toVault';

export function Visualizer() {
  const ref = useRef<HTMLCanvasElement>(null);
  const st = usePlayer();
  const saver = useBatterySaver();
  useEffect(() => {
    const c = ref.current, an = player.analyser();
    if (!c || !an || saver) return;
    const ctx = c.getContext('2d')!;
    const data = new Uint8Array(an.frequencyBinCount);
    let raf = 0;
    const style = getComputedStyle(document.documentElement).getPropertyValue('--c-secondary').trim().replace(/ /g, ',');
    const draw = () => {
      an.getByteFrequencyData(data);
      ctx.clearRect(0, 0, c.width, c.height);
      const n = 48, w = c.width / n;
      for (let i = 0; i < n; i++) {
        const v = data[Math.floor((i / n) * data.length * 0.7)] / 255, h = Math.max(3, v * c.height);
        ctx.fillStyle = `rgba(${style},${0.35 + v * 0.65})`;
        ctx.fillRect(i * w + 2, c.height - h, w - 4, h);
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [st.vid, st.fxOk, saver]);
  if (saver) return <p className="text-center text-xs text-muted">Visualizer paused by battery saver</p>;
  if (!st.fxOk) return <p className="text-center text-xs text-muted">Visualizer unavailable for this source (needs CORS for streams)</p>;
  return <canvas ref={ref} width={600} height={140} className="h-36 w-full" />;
}

export function AudioPlayerScreen() {
  const st = usePlayer();
  const { time, duration } = useClock();
  const [fx, setFx] = useState(false);
  const [sleep, setSleep] = useState(false);
  const it = st.item!;
  const vaultOn = useSettings().admin.features.privateFolder;
  const seek = (e: React.ChangeEvent<HTMLInputElement>) => player.seek(Number(e.target.value));
  return (
    <div className="safe-t safe-b fixed inset-0 z-50 flex flex-col bg-bg px-6 py-4">
      <div className="flex items-center justify-between">
        <button aria-label="Minimise" onClick={back} className="rounded-full bg-surface p-2"><ChevronDown size={20} /></button>
        <span className="text-xs uppercase tracking-widest text-muted">Now playing</span>
        {it.kind === 'video' ? <button aria-label="Show video" onClick={() => player.setAudioOnly(false)} className="rounded-full bg-surface p-2"><Video size={18} /></button> : <span className="w-9" />}
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-6">
        <div className="flex h-56 w-56 items-center justify-center rounded-[2rem] bg-gradient-to-br from-primary to-surface shadow-2xl"><Music size={72} className="text-white/80" /></div>
        <div className="text-center"><h2 className="max-w-xs truncate text-lg font-semibold">{it.name}</h2><p className="text-xs text-muted">{it.folder}</p></div>
        <div className="w-full max-w-md"><Visualizer /></div>
      </div>
      {st.error && <p className="mb-2 rounded-xl bg-red-500/10 p-3 text-center text-xs text-red-300">{st.error.title}: {st.error.detail}</p>}
      <div className="mx-auto w-full max-w-md">
        <input type="range" className="w-full" min={0} max={duration || 1} step={0.1} value={Math.min(time, duration || 1)} onChange={seek} disabled={st.live} />
        <div className="flex justify-between text-xs text-muted"><span>{fmtTime(time)}</span><span>{fmtTime(duration)}</span></div>
        <div className="mt-3 flex items-center justify-between">
          <button aria-label="Loop" onClick={() => { player.cycleLoop(); }} className={st.loop !== 'off' ? 'text-secondary' : 'text-muted'}>{st.loop === 'one' ? <Repeat1 /> : <Repeat />}</button>
          <button aria-label="Previous" onClick={() => player.prev()}><SkipBack size={28} /></button>
          <button aria-label={st.playing ? 'Pause' : 'Play'} onClick={() => player.toggle()} className="rounded-full bg-primary p-5">{st.playing ? <Pause size={30} /> : <Play size={30} />}</button>
          <button aria-label="Next" onClick={() => player.next()}><SkipForward size={28} /></button>
          <button aria-label="Shuffle queue" onClick={() => { const q = [...st.queue].sort(() => Math.random() - 0.5); player.setQueue(q); toast('Queue shuffled'); }} className="text-muted"><Shuffle /></button>
        </div>
        <div className="mt-4 flex flex-wrap justify-center gap-3">
          <button className="chip" onClick={() => setFx(true)}>Equalizer</button>
          <button className="chip" onClick={() => setSleep(true)}><Timer size={14} />{st.sleepAt || st.sleepEnd ? 'Timer on' : 'Sleep'}</button>
          <button className="chip" onClick={() => nav('/queue')}>Queue</button>
          {!it.private && canShare() && <button className="chip" onClick={() => { if (st.key) void requestShare([st.key]); }}><Share2 size={14} />Share</button>}
          {!it.private && vaultOn && <button className="chip" onClick={() => { if (st.key) void moveToVaultFromPlayer(st.key, false); }}><ShieldCheck size={14} />Vault</button>}
        </div>
      </div>
      <Sheet open={fx} onClose={() => setFx(false)} title="Equalizer"><Eq /></Sheet>
      <Sheet open={sleep} onClose={() => setSleep(false)} title="Sleep timer">
        <div className="flex flex-wrap gap-2">{([['Off', null], ['15 min', 15], ['30 min', 30], ['60 min', 60], ['End of track', 'end']] as const).map(([l, v]) => <button key={l} className="chip" onClick={() => { player.setSleep(v as number | 'end' | null); setSleep(false); }}>{l}</button>)}</div>
      </Sheet>
    </div>
  );
}

function Eq() {
  const st = usePlayer();
  const a = useSettings().audio;
  if (!st.fxOk) return <p className="text-sm text-muted">Audio effects are unavailable for this source (remote files need CORS and the "Audio effects for streams" setting).</p>;
  return (
    <div>
      <ToggleRow title="Enable equalizer" checked={a.eqEnabled} onChange={(v) => { patchSettings({ audio: { eqEnabled: v } }); player.applyFx(); }} />
      <div className="my-2 flex flex-wrap gap-2">{Object.entries(EQ_PRESETS).map(([n, v]) => <button key={n} className="chip" onClick={() => { patchSettings({ audio: { eq: v, eqEnabled: true } }); player.applyFx(); }}>{n}</button>)}</div>
      {EQ_FREQS.map((f, i) => <SliderRow key={f} title={`${f} Hz`} value={a.eq[i]} min={-12} max={12} step={1} onChange={(v) => { const eq = [...a.eq]; eq[i] = v; patchSettings({ audio: { eq } }); player.applyFx(); }} fmt={(v) => `${v} dB`} />)}
      <SliderRow title="Bass boost" value={a.bass} min={0} max={15} step={1} onChange={(v) => { patchSettings({ audio: { bass: v } }); player.applyFx(); }} fmt={(v) => `+${v} dB`} />
    </div>
  );
}

/** Mini bar for audio (and paused-video) playback while browsing. */
export function MiniBar() {
  const st = usePlayer();
  const { time, duration } = useClock();
  if (!st.item || st.mode === 'full') return null;
  if (st.item.kind === 'video' && !st.audioOnly) return null;
  return (
    <div className="fixed inset-x-2 bottom-[76px] z-[55] overflow-hidden rounded-2xl bg-surface2 shadow-xl">
      <div className="h-0.5 bg-white/10"><div className="h-full bg-secondary" style={{ width: `${duration ? (time / duration) * 100 : 0}%` }} /></div>
      <div className="flex items-center gap-3 p-2.5">
        <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => { player.setMode('full'); nav('/play'); }}>
          <div className="rounded-xl bg-primary p-2"><Music size={18} /></div><span className="truncate text-sm">{st.item.name}</span>
        </button>
        <button aria-label="Previous" onClick={() => player.prev()}><SkipBack size={18} /></button>
        <button aria-label={st.playing ? 'Pause' : 'Play'} onClick={() => player.toggle()} className="rounded-full bg-primary p-2">{st.playing ? <Pause size={18} /> : <Play size={18} />}</button>
        <button aria-label="Next" onClick={() => player.next()}><SkipForward size={18} /></button>
        <button aria-label="Close" onClick={() => player.close()}><X size={18} className="text-muted" /></button>
      </div>
    </div>
  );
}
