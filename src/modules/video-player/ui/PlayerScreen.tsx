import { canPlayNative, nativePlayerAvailable, playNative } from '../lib/nativePlay';
import { enterNativePip, hookPip, nativePipSupported, setAutoPip, usePipActive } from '../lib/nativePip';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Camera, Cast, ChevronLeft, ChevronRight, Gauge, GraduationCap, Headphones, Layers, ListVideo, Lock, MoreVertical,
  Maximize, Minimize, Pause, PictureInPicture2, Play, Repeat, Repeat1, RotateCw, ScreenShare, SkipBack, SkipForward, Sparkles,
  Subtitles, Timer, Unlock, Volume2, Rewind, FastForward, Sun, Languages, Settings2, Scan, Info, Activity,
} from 'lucide-react';
import type { AspectMode } from '../types';
import { player, useClock, usePlayer } from '../engine/player';
import { useSettings } from '../settings';
import { detectCaps } from '../lib/caps';
import { clamp, download, fmtTime } from '../lib/util';
import { toast } from '../lib/toast';
import { back, nav } from '../lib/router';
import { getSysBrightness, getSysVolume, levelsNative, resetSysBrightness, setSysBrightness, setSysVolume } from '../lib/nativeLevel';
import { SliderRow } from './ui';
import { Seekbar } from './Seekbar';
import { PlayerSheets, type SheetId } from './PlayerSheets';
import { QuizPopup } from './EduPanel';
import { AudioPlayerScreen } from '../screens/AudioPlayer';
import { aiAvailable } from '../lib/ai';
import { isNativePlatform } from '../lib/native';
import { currentOrientation, lockOrientation as shellLock, setImmersive } from '../lib/shell';

const caps = detectCaps();

export function PlayerScreen() {
  const st = usePlayer();
  if (!st.item) return null;
  if (st.item.kind === 'audio' || st.audioOnly) return <AudioPlayerScreen />;
  return <VideoControls />;
}

type Hud = { text: string; icon?: 'sun' | 'vol' | 'seek' } | null;

function VideoControls() {
  const st = usePlayer();
  const cfg = useSettings();
  const { time, duration } = useClock();
  const [show, setShow] = useState(true);
  const [nativePip, setNativePip] = useState(false);
  const pipOn = usePipActive();
  useEffect(() => { hookPip(); void nativePipSupported().then(setNativePip); }, []);
  useEffect(() => {
    const v = st.item?.kind === 'video' && !st.audioOnly && st.playing && cfg.playback.autoPip;
    setAutoPip(!!v, st.item?.width ?? 16, st.item?.height ?? 9);
    return () => setAutoPip(false, 16, 9);
  }, [st.item, st.audioOnly, st.playing, cfg.playback.autoPip]);
  const [sheet, setSheet] = useState<SheetId>(null);
  const [hud, setHud] = useState<Hud>(null);
  const [fs, setFs] = useState(!!document.fullscreenElement);
  const [ripple, setRipple] = useState<'l' | 'r' | null>(null);
  const hideT = useRef<number>();
  const hudT = useRef<number>();
  const scrub = useRef(false);

  const bump = useCallback(() => {
    setShow(true);
    clearTimeout(hideT.current);
    hideT.current = window.setTimeout(() => { if (player.getState().playing && !scrub.current) setShow(false); }, cfg.playback.controlsTimeout);
  }, [cfg.playback.controlsTimeout]);

  useEffect(() => { bump(); return () => clearTimeout(hideT.current); }, [bump, st.playing, sheet]);
  useEffect(() => {
    const f = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', f);
    return () => document.removeEventListener('fullscreenchange', f);
  }, []);
  useEffect(() => { void setImmersive(true); return () => { void setImmersive(false); void resetSysBrightness(); }; }, []);
  useEffect(() => {
    const o = cfg.playback.orientation;
    if (o !== 'auto') { void shellLock(o === 'landscape' ? 'landscape' : 'portrait'); return () => { void shellLock('unlock'); }; }
    // Auto: follow the video, like MX Player. Wide video -> landscape, tall video -> portrait.
    const v = player.video;
    const apply = () => { if (isNativePlatform() && v.videoWidth > 0 && st.item?.kind === 'video' && !st.audioOnly) void shellLock(v.videoWidth >= v.videoHeight ? 'landscape' : 'portrait'); };
    apply();
    v.addEventListener('loadedmetadata', apply);
    return () => { v.removeEventListener('loadedmetadata', apply); void shellLock('unlock'); };
  }, [cfg.playback.orientation, st.vid, st.item?.kind, st.audioOnly]);

  const flash = (h: Hud) => { setHud(h); clearTimeout(hudT.current); hudT.current = window.setTimeout(() => setHud(null), 700); };

  /* ---------------- gestures ---------------- */
  const g = cfg.gestures;
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gs = useRef<{ x: number; y: number; zone: 'l' | 'c' | 'r'; axis: 'v' | 'h' | null; b0: number; v0: number; moved: boolean; seekTo: number; pd: number; z0: number } | null>(null);
  const lastTap = useRef<{ t: number; zone: string } | null>(null);
  const tapT = useRef<number>();

  const doAction = (a: string, delta: number, rect: DOMRect) => {
    const s = g.sensitivity;
    const k = (delta / rect.height) * 1.4 * s;
    if (a === 'brightness') {
      if (levelsNative()) { const nb = clamp(gs.current!.b0 - k, 0.02, 1); void setSysBrightness(nb); flash({ text: `${Math.round(nb * 100)}%`, icon: 'sun' }); }
      else { player.setBrightness(gs.current!.b0 - k); flash({ text: `${Math.round(player.getState().brightness * 100)}%`, icon: 'sun' }); }
    } else if (a === 'volume') {
      if (levelsNative()) { const nv = clamp(gs.current!.v0 - k, 0, 1); void setSysVolume(nv); flash({ text: `${Math.round(nv * 100)}%`, icon: 'vol' }); }
      else { player.setVolume(gs.current!.v0 - k); flash({ text: `${Math.round(player.video.volume * 100)}%`, icon: 'vol' }); }
    }
  };

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (st.locked) return;
    const rect = e.currentTarget.getBoundingClientRect();
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    const rx = (e.clientX - rect.left) / rect.width;
    const pd = ptrs.current.size === 2 ? dist(ptrs.current) : 0;
    const fresh: NonNullable<typeof gs.current> = { x: e.clientX, y: e.clientY, zone: (rx < 0.33 ? 'l' : rx > 0.67 ? 'r' : 'c') as 'l' | 'c' | 'r', axis: null, b0: st.brightness, v0: player.video.volume, moved: false, seekTo: player.video.currentTime, pd, z0: st.zoom };
    gs.current = fresh;
    if (levelsNative()) {
      void getSysVolume().then((v) => { if (v != null && gs.current === fresh) fresh.v0 = v; });
      void getSysBrightness().then((b) => { if (b != null && gs.current === fresh) fresh.b0 = b; });
    }
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = gs.current; if (!s || st.locked) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 2 && g.pinchZoom) {
      const d = dist(ptrs.current);
      if (!s.pd) s.pd = d;
      if (player.getState().aspect !== 'zoom') player.setAspect('zoom');
      player.setZoom(s.z0 * (d / s.pd)); s.moved = true; flash({ text: `${player.getState().zoom.toFixed(2)}x zoom` });
      return;
    }
    if (!g.enabled) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!s.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 14) { s.axis = Math.abs(dy) > Math.abs(dx) ? 'v' : 'h'; s.moved = true; }
    if (s.axis === 'v') {
      const a = s.zone === 'l' ? g.leftVertical : s.zone === 'r' ? g.rightVertical : 'none';
      doAction(a, dy, rect);
    } else if (s.axis === 'h' && g.horizontal === 'seek' && !st.live) {
      const target = clamp(player.video.currentTime + (dx / rect.width) * 90 * g.sensitivity, 0, duration || 1e9);
      s.seekTo = target;
      flash({ text: `${fmtTime(target)} (${dx >= 0 ? '+' : '−'}${Math.abs(Math.round(target - player.video.currentTime))}s)`, icon: 'seek' });
    }
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    ptrs.current.delete(e.pointerId);
    const s = gs.current; if (!s) return;
    if (ptrs.current.size > 0) return;
    gs.current = null;
    if (s.moved) { if (s.axis === 'h' && g.horizontal === 'seek') player.seek(s.seekTo); return; }
    if (st.locked) return;
    const now = Date.now();
    const lt = lastTap.current;
    if (lt && now - lt.t < 300 && lt.zone === s.zone) {
      clearTimeout(tapT.current); lastTap.current = null;
      if (s.zone === 'c') { if (g.doubleTapCenter === 'playpause') player.toggle(); }
      else if (g.doubleTapSide === 'seek') {
        const step = cfg.playback.seekStep * (s.zone === 'l' ? -1 : 1);
        player.seekBy(step); setRipple(s.zone); setTimeout(() => setRipple(null), 500);
        flash({ text: `${step > 0 ? '+' : '−'}${Math.abs(step)}s`, icon: 'seek' });
      }
      return;
    }
    lastTap.current = { t: now, zone: s.zone };
    tapT.current = window.setTimeout(() => { lastTap.current = null; setShow((v) => !v); }, 300);
  };

  /* ---------------- actions ---------------- */
  const toggleFs = async () => {
    if (isNativePlatform()) { const next = !fs; await setImmersive(next); setFs(next); return; }
    try { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); } catch { toast('Fullscreen not allowed here'); } };
  const lockOrientation = async () => {
    const cur = (await currentOrientation()) === 'landscape' ? 'portrait' : 'landscape';
    if (await shellLock(cur)) toast(`Orientation: ${cur}`);
    else toast('Orientation lock is not supported by this browser/WebView.');
  };
  const pip = async () => {
    if (nativePip) { if (!(await enterNativePip(st.item?.width ?? 16, st.item?.height ?? 9))) toast('Picture-in-Picture is not available right now'); return; }
    try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await player.video.requestPictureInPicture(); }
    catch { toast('Picture-in-Picture is not available for this video here'); }
  };
  const cast = async () => {
    try { await (player.video as unknown as { remote: { prompt(): Promise<void> } }).remote.prompt(); }
    catch (e) { toast((e as Error).name === 'NotFoundError' ? 'No cast devices found' : 'Casting is not available in this browser/WebView'); }
  };
  const capture = async () => {
    const b = await player.capture();
    if (b) { download(b, `frame-${fmtTime(time).replace(':', '-')}.png`); toast('Frame saved'); } else toast('Cannot capture this frame (protected or cross-origin source)');
  };

  const C = cfg.controls;
  const dim = show && !pipOn ? 'opacity-100' : 'invisible opacity-0';
  const loopIcon = st.loop === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />;
  const ic = (on: boolean) => `rounded-full p-2.5 transition active:scale-90 ${on ? 'bg-primary' : 'bg-white/10'}`;

  if (st.error) return <ErrorView />;


  const tile = (label: string, icon: React.ReactNode, fn: () => void, on = false, keep = false) => ({ label, icon, on, fn: () => { if (!keep) setSheet(null); fn(); } });
  const open = (id: SheetId) => () => setSheet(id);
  const allTiles = [
    C.speed && tile(`Speed ${st.speed}x`, <Gauge size={20} />, open('speed')),
    C.ab && tile(st.abA == null ? 'A-B repeat' : st.abB == null ? 'Set B point' : 'Clear A-B', <Repeat size={20} />, () => player.setAB(), st.abA != null, true),
    tile(`Loop: ${st.loop}`, loopIcon, () => { player.cycleLoop(); toast(`Loop: ${nextLoop(st.loop)}`); }, st.loop !== 'off', true),
    tile('Audio tracks', <Headphones size={20} />, open('audio')),
    tile('Subtitles', <Subtitles size={20} />, open('subs'), !!st.subId),
    st.levels.length > 0 && tile('Quality', <Layers size={20} />, open('quality')),
    C.aspect && tile('Aspect & zoom', <Scan size={20} />, open('aspect')),
    C.rotate && tile('Rotate video', <RotateCw size={20} />, () => player.rotate(), st.rotation !== 0, true),
    C.frameStep && tile('Frame back', <ChevronLeft size={20} />, () => player.stepFrame(-1), false, true),
    C.frameStep && tile('Frame forward', <ChevronRight size={20} />, () => player.stepFrame(1), false, true),
    C.sleep && tile('Sleep timer', <Timer size={20} />, open('sleep'), !!st.sleepAt || st.sleepEnd),
    C.capture && tile('Capture frame', <Camera size={20} />, capture),
    tile('Queue', <ListVideo size={20} />, open('queue')),
    C.cast && caps.remotePlayback && tile('Cast', <Cast size={20} />, cast),
    C.pip && (caps.pip || nativePip) && tile('Picture in picture', <PictureInPicture2 size={20} />, pip),
    tile('Lock screen', <Lock size={20} />, () => { player.setLocked(true); setShow(false); }),
    tile('Orientation lock', <ScreenShare size={20} />, lockOrientation),
    tile(fs ? 'Exit fullscreen' : 'Fullscreen', fs ? <Minimize size={20} /> : <Maximize size={20} />, toggleFs, fs),
    tile('Audio only', <Headphones size={20} />, () => player.setAudioOnly(true)),
    cfg.edu.enabled && cfg.admin.features.edu && tile('Educational tools', <GraduationCap size={20} />, open('edu')),
    aiAvailable() && tile('AI tools', <Sparkles size={20} />, open('ai')),
    tile('Video info', <Info size={20} />, () => { if (st.key) nav(`/info/${encodeURIComponent(st.key)}`); }),
    tile('Stats, go to time, intro', <Activity size={20} />, open('more')),
  ].filter(Boolean) as { label: string; icon: React.ReactNode; on: boolean; fn: () => void }[];
  const aspects: [AspectMode, string][] = [['fit', 'Fit'], ['fill', 'Fill'], ['stretch', 'Stretch'], ['zoom', 'Zoom'], ['16:9', '16:9'], ['4:3', '4:3']];
  const allGrid = (
    <div>
      <LevelSliders />
      <div className="mb-1 px-1 text-xs font-semibold uppercase text-muted">Screen fit</div>
      <div className="mb-4 flex flex-wrap gap-2">{aspects.map(([m, l]) => <button key={m} onClick={() => player.setAspect(m)} className={`chip ${st.aspect === m ? 'chip-on' : ''}`}>{l}</button>)}</div>
      <div className="grid grid-cols-3 gap-2">
      {allTiles.map((t) => (
        <button key={t.label} onClick={t.fn} className={`flex flex-col items-center justify-center gap-1.5 rounded-xl px-1 py-3 text-center text-[11px] leading-tight ${t.on ? 'bg-primary/30 text-secondary' : 'bg-white/5'}`}>{t.icon}<span>{t.label}</span></button>
      ))}
      </div>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 select-none text-white">
      <div className="absolute inset-0 touch-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      {ripple && <div className={`pointer-events-none absolute top-1/2 h-40 w-40 -translate-y-1/2 animate-pulseRing rounded-full bg-white/20 ${ripple === 'l' ? 'left-6' : 'right-6'}`} />}
      {hud && (
        <div className="pointer-events-none absolute left-1/2 top-16 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm">
          {hud.icon === 'sun' ? <Sun size={16} /> : hud.icon === 'vol' ? <Volume2 size={16} /> : null}{hud.text}
        </div>
      )}
      {st.buffering && <div className="pointer-events-none absolute left-1/2 top-1/2 h-10 w-10 -translate-x-1/2 -translate-y-1/2 animate-spin rounded-full border-4 border-white/20 border-t-secondary" />}

      {st.locked ? (
        <button aria-label="Unlock screen" onClick={() => player.setLocked(false)} className={`safe-b absolute bottom-8 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-5 py-3 text-sm transition ${dim}`} onPointerDown={bump}>
          <Unlock className="mr-2 inline" size={16} />Tap to unlock
        </button>
      ) : (
        <div className={`pointer-events-none absolute inset-0 flex flex-col justify-between transition-[opacity,visibility] duration-200 ${dim}`} onPointerDown={bump}>
          {/* top */}
          <div className="pointer-events-auto flex items-center gap-2 bg-gradient-to-b from-black/80 to-transparent pb-8" style={{ paddingTop: 'max(env(safe-area-inset-top), 14px)', paddingLeft: 'max(env(safe-area-inset-left), 12px)', paddingRight: 'max(env(safe-area-inset-right), 12px)' }}>
            <button aria-label="Back" onClick={back} className="rounded-full bg-white/10 p-2"><ArrowLeft size={20} /></button>
            <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{st.item?.name}</div>
              <div className="text-[11px] text-white/60">{st.srcType === 'hls' ? 'HLS stream' : st.srcType === 'dash' ? 'DASH stream' : st.item?.height ? `${st.item.width}×${st.item.height}` : ''}</div></div>
            {st.levels.length > 0 && <button className="chip" onClick={() => setSheet('quality')}><Layers size={14} />{st.level < 0 ? 'Auto' : st.levels[st.level]?.label}</button>}
            {C.cast && caps.remotePlayback && <button aria-label="Cast" onClick={cast} className={ic(false)}><Cast size={18} /></button>}
            {C.pip && (caps.pip || nativePip) && <button aria-label="Picture in picture" onClick={pip} className={ic(false)}><PictureInPicture2 size={18} /></button>}
            <button aria-label="More" onClick={() => setSheet('all')} className={ic(false)}><MoreVertical size={18} /></button>
          </div>

          {/* center */}
          <div className="pointer-events-none flex items-center justify-center gap-6 [&>button]:pointer-events-auto">
            <button aria-label="Previous" onClick={() => player.prev()} className="rounded-full bg-white/10 p-3"><SkipBack size={22} /></button>
            <button aria-label={`Rewind ${cfg.playback.seekStep}s`} onClick={() => player.seekBy(-cfg.playback.seekStep)} className="rounded-full bg-white/10 p-3"><Rewind size={22} /></button>
            <button aria-label={st.playing ? 'Pause' : 'Play'} onClick={() => player.toggle()} className="rounded-full bg-primary p-5 shadow-lg active:scale-90">{st.playing ? <Pause size={32} /> : <Play size={32} />}</button>
            <button aria-label={`Forward ${cfg.playback.seekStep}s`} onClick={() => player.seekBy(cfg.playback.seekStep)} className="rounded-full bg-white/10 p-3"><FastForward size={22} /></button>
            <button aria-label="Next" onClick={() => player.next()} className="rounded-full bg-white/10 p-3"><SkipForward size={22} /></button>
          </div>

          {/* bottom */}
          <div className="pointer-events-auto bg-gradient-to-t from-black/85 to-transparent pt-10" style={{ paddingBottom: 'max(env(safe-area-inset-bottom), 12px)', paddingLeft: 'max(env(safe-area-inset-left), 12px)', paddingRight: 'max(env(safe-area-inset-right), 12px)' }}>
            {st.introS != null && st.introE != null && time >= st.introS && time < st.introE - 1 && (
              <button onClick={() => player.seek(st.introE!)} className="mb-2 ml-auto block rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black">Skip Intro</button>
            )}
            <div className="flex items-center gap-3 text-xs"><span className="w-12 tabular-nums">{fmtTime(time)}</span>
              <Seekbar onScrub={(s) => { scrub.current = s; }} /><span className="w-12 text-right tabular-nums">{st.live ? 'LIVE' : fmtTime(duration)}</span></div>
            <div className="mt-1 flex items-center gap-2 overflow-x-auto pb-1">
              <button aria-label="All options" onClick={() => setSheet('all')} className="chip shrink-0"><MoreVertical size={16} />More</button>
              <button aria-label="Lock screen" onClick={() => { player.setLocked(true); setShow(false); }} className={ic(false)}><Lock size={18} /></button>
              {C.aspect && <button aria-label="Aspect ratio" onClick={() => setSheet('aspect')} className="chip shrink-0"><Scan size={14} />{ASPECT_LABEL[st.aspect] ?? st.aspect}</button>}
              {C.speed && <button onClick={() => setSheet('speed')} className="chip shrink-0"><Gauge size={14} />{st.speed}x</button>}
              {C.ab && <button onClick={() => player.setAB()} className={`chip shrink-0 ${st.abA != null ? 'chip-on' : ''}`}>{st.abA == null ? 'A-B' : st.abB == null ? 'A→?' : 'A↔B'}</button>}
              <button aria-label="Loop mode" onClick={() => { player.cycleLoop(); toast(`Loop: ${nextLoop(st.loop)}`); }} className={ic(st.loop !== 'off')}>{loopIcon}</button>
              <button aria-label="Audio" onClick={() => setSheet('audio')} className={ic(false)}><Headphones size={18} /></button>
              <button aria-label="Subtitles" onClick={() => setSheet('subs')} className={ic(!!st.subId)}><Subtitles size={18} /></button>
              {C.rotate && <button aria-label="Rotate video" onClick={() => player.rotate()} className={ic(st.rotation !== 0)}><RotateCw size={18} /></button>}
              {C.frameStep && <>
                <button aria-label="Previous frame" onClick={() => player.stepFrame(-1)} className={ic(false)}><ChevronLeft size={18} /></button>
                <button aria-label="Next frame" onClick={() => player.stepFrame(1)} className={ic(false)}><ChevronRight size={18} /></button></>}
              {C.sleep && <button aria-label="Sleep timer" onClick={() => setSheet('sleep')} className={ic(!!st.sleepAt || st.sleepEnd)}><Timer size={18} /></button>}
              {C.capture && <button aria-label="Capture frame" onClick={capture} className={ic(false)}><Camera size={18} /></button>}
              <button aria-label="Queue" onClick={() => setSheet('queue')} className={ic(false)}><ListVideo size={18} /></button>
              {cfg.edu.enabled && cfg.admin.features.edu && <button aria-label="Educational tools" onClick={() => setSheet('edu')} className={ic(false)}><GraduationCap size={18} /></button>}
              {aiAvailable() && <button aria-label="AI tools" onClick={() => setSheet('ai')} className={ic(false)}><Sparkles size={18} /></button>}
              <button aria-label="Orientation lock" onClick={lockOrientation} className={ic(false)}><ScreenShare size={18} /></button>
              <button aria-label="Fullscreen" onClick={toggleFs} className={ic(fs)}>{fs ? <Minimize size={18} /> : <Maximize size={18} />}</button>
            </div>
          </div>
        </div>
      )}
      <QuizPopup />
      <PlayerSheets sheet={sheet} setSheet={setSheet} all={allGrid} />
    </div>
  );
}

const ASPECT_LABEL: Record<string, string> = { fit: 'Fit', fill: 'Fill', stretch: 'Stretch', zoom: 'Zoom', '16:9': '16:9', '4:3': '4:3' };

/** Volume and brightness sliders: real system values on Android, in-player values on the web. */
function LevelSliders() {
  const st = usePlayer();
  const [vol, setVol] = useState(() => player.video.volume);
  const [br, setBr] = useState(() => st.brightness);
  const native = levelsNative();
  useEffect(() => { void getSysVolume().then((v) => { if (v != null) setVol(v); }); void getSysBrightness().then((b) => { if (b != null) setBr(b); }); }, []);
  return (
    <div className="mb-3">
      <SliderRow title="Volume" value={vol} min={0} max={1} step={0.02} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => { setVol(v); if (native) void setSysVolume(v); else player.setVolume(v); }} />
      <SliderRow title="Brightness" value={br} min={0.05} max={native ? 1 : 1.6} step={0.02} fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => { setBr(v); if (native) void setSysBrightness(v); else player.setBrightness(v); }} />
      <p className="px-4 text-xs text-muted">{native ? 'Changes the phone\'s real volume and screen brightness.' : 'Web: volume of the player; brightness dims the video only.'}</p>
    </div>
  );
}

const nextLoop = (l: string) => (l === 'off' ? 'repeat one' : l === 'one' ? 'repeat playlist' : 'off');
const dist = (m: Map<number, { x: number; y: number }>) => { const [a, b] = [...m.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };

function ErrorView() {
  const st = usePlayer();
  const e = st.error!;
  const [nativeOk, setNativeOk] = useState(false);
  useEffect(() => { void nativePlayerAvailable().then(setNativeOk); }, []);
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-black/90 p-8 text-center">
      <ErrorIcon />
      <h2 className="text-lg font-semibold">{e.title}</h2>
      <p className="max-w-sm text-sm text-muted">{e.detail}</p>
      <div className="flex gap-2">
        {e.relink && st.item && <button className="btn btn-primary" onClick={async () => { const { relinkFile } = await import('../lib/files'); if (await relinkFile(st.item!)) player.retry(); }}>Locate file</button>}
        {nativeOk && st.item && canPlayNative(st.item) && <button className="btn btn-primary" onClick={async () => { if (await playNative(st.item!)) back(); }}>Play with native player</button>}
        {e.retry && <button className="btn btn-primary" onClick={() => player.retry()}>Retry</button>}
        <button className="btn btn-ghost" onClick={back}>Back</button>
      </div>
    </div>
  );
}
const ErrorIcon = () => <div className="rounded-full bg-red-500/20 p-4 text-red-400"><Languages className="hidden" /><Settings2 size={28} /></div>;
