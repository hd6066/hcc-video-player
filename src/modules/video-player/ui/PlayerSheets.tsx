import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, Plus, Trash2 } from 'lucide-react';
import { db } from '../db';
import { player, useClock, usePlayer } from '../engine/player';
import { EQ_FREQS, EQ_PRESETS } from '../engine/audioFx';
import { patchSettings, useSettings } from '../settings';
import { Sheet, SelectRow, SliderRow, ToggleRow, Row } from './ui';
import { fmtTime, parseTime } from '../lib/util';
import { decodeText, langFromName, parseSubs } from '../lib/subs';
import { pickFilesInput } from '../lib/files';
import { toast } from '../lib/toast';
import { nav } from '../lib/router';
import { EduPanel } from './EduPanel';
import { AIPanel } from './AIPanel';
import type { AspectMode } from '../types';

export type SheetId = null | 'speed' | 'audio' | 'subs' | 'quality' | 'sleep' | 'queue' | 'aspect' | 'more' | 'all' | 'jump' | 'marks' | 'tips' | 'edu' | 'ai';

export function PlayerSheets({ sheet, setSheet, all }: { sheet: SheetId; setSheet: (s: SheetId) => void; all?: React.ReactNode }) {
  const close = () => setSheet(null);
  return (
    <>
      <Sheet side open={sheet === 'speed'} onClose={close} title="Playback speed"><SpeedSheet /></Sheet>
      <Sheet side open={sheet === 'audio'} onClose={close} title="Audio" tall><AudioSheet /></Sheet>
      <Sheet side open={sheet === 'subs'} onClose={close} title="Subtitles" tall><SubsSheet /></Sheet>
      <Sheet side open={sheet === 'quality'} onClose={close} title="Quality"><QualitySheet onPick={close} /></Sheet>
      <Sheet side open={sheet === 'sleep'} onClose={close} title="Sleep timer"><SleepSheet onPick={close} /></Sheet>
      <Sheet side open={sheet === 'queue'} onClose={close} title="Playback queue"><QueueSheet /></Sheet>
      <Sheet side open={sheet === 'aspect'} onClose={close} title="Aspect ratio & zoom"><AspectSheet /></Sheet>
      <Sheet side open={sheet === 'jump'} onClose={close} title="Jump to time"><JumpSheet close={close} /></Sheet>
      <Sheet side open={sheet === 'marks'} onClose={close} title="Bookmarks" tall><BookmarksSheet close={close} /></Sheet>
      <Sheet side open={sheet === 'tips'} onClose={close} title="Video player tips"><TipsSheet /></Sheet>
      <Sheet side open={sheet === 'more'} onClose={close} title="More" tall><MoreSheet close={close} /></Sheet>
      <Sheet side open={sheet === 'edu'} onClose={close} title="Educational tools" tall><EduPanel /></Sheet>
      <Sheet side open={sheet === 'ai'} onClose={close} title="AI tools" tall><AIPanel /></Sheet>
    </>
  );
}

function SpeedSheet() {
  const st = usePlayer();
  const presets = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">{presets.map((p) => <button key={p} onClick={() => player.setSpeed(p)} className={`chip ${st.speed === p ? 'chip-on' : ''}`}>{p}x</button>)}</div>
      <SliderRow title="Custom speed" value={st.speed} min={0.25} max={4} step={0.05} onChange={(v) => player.setSpeed(v)} fmt={(v) => `${v.toFixed(2)}x`} />
      <p className="px-4 text-xs text-muted">Very high speeds can drop frames on slow devices. Pitch is preserved.</p>
    </div>
  );
}

function AudioSheet() {
  const st = usePlayer();
  const a = useSettings().audio;
  const setEq = (i: number, v: number) => { const eq = [...a.eq]; eq[i] = v; patchSettings({ audio: { eq } }); player.applyFx(); };
  return (
    <div>
      <h4 className="mb-2 text-xs font-semibold uppercase text-muted">Audio track</h4>
      {st.audioTracks.length > 1
        ? <div className="mb-3 flex flex-wrap gap-2">{st.audioTracks.map((t) => <button key={t.id} onClick={() => player.setAudioTrack(t.id)} className={`chip ${st.audioTrack === t.id ? 'chip-on' : ''}`}>{t.label}{t.lang ? ` (${t.lang})` : ''}</button>)}</div>
        : <p className="mb-3 text-xs text-muted">Only one audio track detected, or this browser cannot list tracks inside the file (works for HLS/DASH and Safari-style files; the native engine lists all).</p>}
      {!st.fxOk ? <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-300">Equalizer, bass, boost and delay are off for this source: a remote file needs CORS to be processed. Enable "Audio effects for streams" in Settings → Audio (the server must allow CORS).</p> : (
        <>
          <ToggleRow title="Equalizer" checked={a.eqEnabled} onChange={(v) => { patchSettings({ audio: { eqEnabled: v } }); player.applyFx(); }} />
          <div className="my-2 flex flex-wrap gap-2">{Object.entries(EQ_PRESETS).map(([n, v]) => <button key={n} className="chip" onClick={() => { patchSettings({ audio: { eq: v, eqEnabled: true } }); player.applyFx(); }}>{n}</button>)}</div>
          <div className="flex justify-between gap-2 px-2">
            {EQ_FREQS.map((f, i) => (
              <div key={f} className="flex flex-1 flex-col items-center gap-2">
                <span className="text-[10px] text-muted">{a.eq[i] > 0 ? '+' : ''}{a.eq[i]}</span>
                <input type="range" min={-12} max={12} step={1} value={a.eq[i]} onChange={(e) => setEq(i, Number(e.target.value))} style={{ writingMode: 'vertical-lr', direction: 'rtl', height: 110 }} />
                <span className="text-[10px] text-muted">{f >= 1000 ? `${f / 1000}k` : f}</span>
              </div>))}
          </div>
          <SliderRow title="Bass boost" value={a.bass} min={0} max={15} step={1} onChange={(v) => { patchSettings({ audio: { bass: v } }); player.applyFx(); }} fmt={(v) => `+${v} dB`} />
          <SliderRow title="Volume boost" value={a.boost} min={1} max={2} step={0.05} onChange={(v) => { patchSettings({ audio: { boost: v } }); player.applyFx(); }} fmt={(v) => `${Math.round(v * 100)}%`} />
          <SliderRow title="Audio delay (audio later than video)" value={st.audioDelay} min={0} max={2000} step={50} onChange={(v) => player.setAudioDelay(v)} fmt={(v) => `${v} ms`} />
          <p className="px-4 text-xs text-muted">Virtualizer: unavailable on web (native engine only). Negative audio delay is also native-only.</p>
        </>
      )}
    </div>
  );
}

function SubsSheet() {
  const st = usePlayer();
  const s = useSettings().subtitle;
  const addFile = async () => {
    const [f] = await pickFilesInput({ accept: '.srt,.vtt,.ass,.ssa,text/*', multiple: false });
    if (!f) return;
    const cues = parseSubs(decodeText(await f.arrayBuffer()), f.name);
    if (!cues.length) return toast('No subtitle lines found in that file');
    await player.addSub(f.name, cues, langFromName(f.name));
    toast(`Loaded ${cues.length} lines${/\.(ass|ssa)$/i.test(f.name) ? ' (ASS: text only, styling not rendered)' : ''}`);
  };
  return (
    <div>
      <div className="mb-3 flex flex-col gap-1">
        <button onClick={() => player.selectSub(null)} className="flex items-center justify-between rounded-xl bg-surface2 px-3 py-2.5 text-sm">Off {!st.subId && <Check size={16} />}</button>
        {st.subs.map((x) => <button key={x.id} onClick={() => player.selectSub(x.id)} className="flex items-center justify-between rounded-xl bg-surface2 px-3 py-2.5 text-left text-sm"><span className="truncate">{x.name} <span className="text-muted">· {x.lang}{x.embedded ? ' · embedded' : ''}</span></span>{st.subId === x.id && <Check size={16} />}</button>)}
        <button onClick={addFile} className="btn btn-ghost mt-1"><Plus size={16} />Add subtitle file (SRT / VTT / ASS)</button>
      </div>
      <SliderRow title="Subtitle delay" value={st.subDelay} min={-10000} max={10000} step={100} onChange={(v) => player.setSubDelay(v)} fmt={(v) => `${v > 0 ? '+' : ''}${(v / 1000).toFixed(1)} s`} />
      <SliderRow title="Font size" value={s.size} min={12} max={48} step={1} onChange={(v) => patchSettings({ subtitle: { size: v } })} />
      <SliderRow title="Position from bottom" value={s.bottom} min={2} max={60} step={1} onChange={(v) => patchSettings({ subtitle: { bottom: v } })} fmt={(v) => `${v}%`} />
      <div className="flex items-center gap-3 px-4 py-2 text-sm"><span className="flex-1">Text / background colour</span>
        <input type="color" value={s.color} onChange={(e) => patchSettings({ subtitle: { color: e.target.value } })} />
        <input type="color" value={s.bg} onChange={(e) => patchSettings({ subtitle: { bg: e.target.value } })} /></div>
      <SliderRow title="Background opacity" value={s.bgOpacity} min={0} max={1} step={0.05} onChange={(v) => patchSettings({ subtitle: { bgOpacity: v } })} fmt={(v) => `${Math.round(v * 100)}%`} />
      <ToggleRow title="Outline" checked={s.outline} onChange={(v) => patchSettings({ subtitle: { outline: v } })} />
      {st.subId?.startsWith('emb:') && <p className="px-4 text-xs text-muted">Embedded tracks ignore the delay setting.</p>}
    </div>
  );
}

function QualitySheet({ onPick }: { onPick: () => void }) {
  const st = usePlayer();
  const opts = [{ id: -1, label: 'Auto (adaptive bitrate)' }, ...st.levels];
  return <div className="flex flex-col gap-1">{opts.map((l) => <button key={l.id} onClick={() => { player.setLevel(l.id); onPick(); }} className="flex items-center justify-between rounded-xl bg-surface2 px-3 py-2.5 text-sm">{l.label}{st.level === l.id && <Check size={16} />}</button>)}</div>;
}

function SleepSheet({ onPick }: { onPick: () => void }) {
  const st = usePlayer();
  const [left, setLeft] = useState('');
  useEffect(() => { const t = setInterval(() => setLeft(st.sleepAt ? fmtTime((st.sleepAt - Date.now()) / 1000) : ''), 1000); return () => clearInterval(t); }, [st.sleepAt]);
  const o: [string, number | 'end' | null][] = [['Off', null], ['15 min', 15], ['30 min', 30], ['45 min', 45], ['60 min', 60], ['End of video', 'end']];
  return <div><div className="flex flex-wrap gap-2">{o.map(([l, v]) => <button key={l} className="chip" onClick={() => { player.setSleep(v); onPick(); }}>{l}</button>)}</div>{left && <p className="mt-3 text-sm text-muted">Pauses in {left}</p>}</div>;
}

function QueueSheet() {
  const st = usePlayer();
  const inVault = !!st.item?.private;
  const items = useLiveQuery(async () => (await db.media.bulkGet(st.queue)).filter((m) => !!m && (inVault || !m.private)), [st.queue, inVault], []);
  return (
    <div className="flex flex-col gap-1">
      {items.map((m) => m && (
        <div key={m.key} className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm ${m.key === st.key ? 'bg-primary/30' : 'bg-surface2'}`}>
          <button className="min-w-0 flex-1 truncate text-left" onClick={() => void player.open(m.key)}>{m.name}</button>
          <button aria-label="Remove from queue" onClick={() => player.removeFromQueue(m.key)}><Trash2 size={15} className="text-muted" /></button>
        </div>))}
      <ToggleRow title="Auto-play next" checked={useSettings().playback.autoPlayNext} onChange={(v) => patchSettings({ playback: { autoPlayNext: v } })} />
    </div>
  );
}

function AspectSheet() {
  const st = usePlayer();
  const modes: [AspectMode, string][] = [['fit', 'Fit'], ['fill', 'Fill / crop'], ['stretch', 'Stretch'], ['zoom', 'Zoom'], ['16:9', '16:9'], ['4:3', '4:3']];
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">{modes.map(([m, l]) => <button key={m} onClick={() => player.setAspect(m)} className={`chip ${st.aspect === m ? 'chip-on' : ''}`}>{l}</button>)}</div>
      {st.aspect === 'zoom' && <SliderRow title="Zoom" value={st.zoom} min={1} max={4} step={0.05} onChange={(v) => player.setZoom(v)} fmt={(v) => `${v.toFixed(2)}x`} />}
      <SliderRow title="Brightness (in-player)" value={st.brightness} min={0.2} max={1.6} step={0.05} onChange={(v) => player.setBrightness(v)} fmt={(v) => `${Math.round(v * 100)}%`} />
      <p className="px-4 text-xs text-muted">Brightness here dims/brightens the video only, not the system screen brightness.</p>
    </div>
  );
}

function MoreSheet({ close }: { close: () => void }) {
  const st = usePlayer();
  const { time } = useClock();
  const [go, setGo] = useState('');
  const stats = useRef(player.getStats());
  const [, force] = useState(0);
  useEffect(() => { const t = setInterval(() => { stats.current = player.getStats(); force((n) => n + 1); }, 1000); return () => clearInterval(t); }, []);
  const s = stats.current;
  return (
    <div>
      <div className="mb-3 flex gap-2">
        <input className="input" placeholder="Go to time  (e.g. 1:23:45.500)" value={go} onChange={(e) => setGo(e.target.value)} />
        <button className="btn btn-primary" onClick={() => { const t = parseTime(go); if (t == null) return toast('Invalid time'); player.seek(t); close(); }}>Go</button>
      </div>
      <Row title="Audio-only mode" sub="Hide video, keep audio playing" right={<button className="chip" onClick={() => { player.setAudioOnly(true); close(); }}>Enable</button>} />
      <Row title="Skip-intro range" sub={st.introS != null ? `${fmtTime(st.introS)} → ${st.introE != null ? fmtTime(st.introE) : '?'}` : 'Mark manually at the current time'}
        right={<div className="flex gap-1.5">
          <button className="chip" onClick={() => void player.setSkip({ introS: time })}>Start</button>
          <button className="chip" onClick={() => void player.setSkip({ introE: time })}>End</button>
          <button className="chip" onClick={() => void player.setSkip({ introS: null, introE: null })}>Clear</button></div>} />
      <Row title="Video information" sub="Metadata inspector, codecs" onClick={() => { close(); if (st.key) nav(`/info/${encodeURIComponent(st.key)}`); }} />
      <h4 className="mb-2 mt-4 text-xs font-semibold uppercase text-muted">Playback statistics</h4>
      <div className="card divide-y divide-white/5 text-sm">
        {Object.entries({ Engine: s.engine, Resolution: s.resolution, FPS: s.fps, 'Dropped frames': s.dropped, Bitrate: s.bitrate, 'Buffer ahead': s.bufferAhead }).map(([k, v]) => (
          <div key={k} className="flex justify-between px-4 py-2"><span className="text-muted">{k}</span><span>{v}</span></div>))}
      </div>
      <SelectRow title="Loop" value={st.loop} options={[{ v: 'off', l: 'Off' }, { v: 'one', l: 'This video' }, { v: 'all', l: 'Playlist' }]} onChange={(v) => player.setLoop(v)} />
    </div>
  );
}

function JumpSheet({ close }: { close: () => void }) {
  const st = usePlayer();
  const time = useClock().time;
  const [go, setGo] = useState('');
  const dur = st.live ? 0 : (player.video.duration || 0);
  return (
    <div>
      <p className="mb-2 text-sm text-muted">Now {fmtTime(time)}{dur ? ` / ${fmtTime(dur)}` : ''}</p>
      <div className="mb-3 flex gap-2">
        <input className="input" autoFocus placeholder="e.g. 1:23:45 or 12:30 or 90" value={go} onChange={(e) => setGo(e.target.value)} />
        <button className="btn btn-primary" onClick={() => { const t = parseTime(go); if (t == null) return toast('Invalid time'); player.seek(t); close(); }}>Go</button>
      </div>
      <div className="flex flex-wrap gap-2">
        {[-60, -30, -10, 10, 30, 60].map((d) => <button key={d} className="chip" onClick={() => player.seekBy(d)}>{d > 0 ? '+' : '−'}{Math.abs(d)}s</button>)}
      </div>
    </div>
  );
}

function BookmarksSheet({ close }: { close: () => void }) {
  const st = usePlayer();
  const time = useClock().time;
  const key = st.key ?? '';
  const marks = useLiveQuery(() => db.bookmarks.where('key').equals(key).and((b) => b.kind === 'bookmark').sortBy('t'), [key], []);
  return (
    <div>
      <button className="btn btn-primary mb-3 w-full" onClick={async () => { await db.bookmarks.add({ key, t: time, label: `Bookmark ${fmtTime(time)}`, kind: 'bookmark', createdAt: Date.now() }); toast(`Bookmarked at ${fmtTime(time)}`); }}><Plus size={16} />Add bookmark at {fmtTime(time)}</button>
      {marks.length === 0 ? <p className="text-sm text-muted">No bookmarks for this video yet.</p> : (
        <div className="card divide-y divide-white/5">
          {marks.map((b) => (
            <div key={b.id} className="flex items-center gap-2 px-4 py-2.5 text-sm">
              <button className="flex-1 text-left" onClick={() => { player.seek(b.t); close(); }}><span className="font-mono text-secondary">{fmtTime(b.t)}</span> <span className="ml-2">{b.label}</span></button>
              <button aria-label="Delete bookmark" onClick={() => void db.bookmarks.delete(b.id!)}><Trash2 size={16} className="text-red-400" /></button>
            </div>))}
        </div>)}
    </div>
  );
}

function TipsSheet() {
  const g = useSettings().gestures;
  const act = (a: string) => (a === 'brightness' ? 'brightness' : a === 'volume' ? 'volume' : 'nothing');
  const rows: [string, string][] = [
    ['Swipe up/down on the left', `Changes ${act(g.leftVertical)}`],
    ['Swipe up/down on the right', `Changes ${act(g.rightVertical)}`],
    ['Swipe left/right', g.horizontal === 'seek' ? 'Seeks through the video' : 'Does nothing (off in settings)'],
    ['Double-tap left / right', g.doubleTapSide === 'seek' ? 'Rewind / forward' : 'Does nothing (off in settings)'],
    ['Double-tap centre', g.doubleTapCenter === 'playpause' ? 'Play / pause' : 'Does nothing (off in settings)'],
    ['Pinch with two fingers', g.pinchZoom ? 'Zoom the picture' : 'Off in settings'],
    ['Single tap', 'Show or hide the controls'],
    ['Lock', 'Locks all touches. Tap "Unlock" at the bottom to release'],
  ];
  return (
    <div className="card divide-y divide-white/5 text-sm">
      {rows.map(([a, b]) => <div key={a} className="px-4 py-2.5"><div className="font-medium">{a}</div><div className="text-xs text-muted">{b}</div></div>)}
    </div>
  );
}
