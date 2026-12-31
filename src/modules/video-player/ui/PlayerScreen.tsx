import { canPlayNative, nativePlayerAvailable, playNative } from '../lib/nativePlay';
import { enterNativePip, hookPip, nativePipSupported, setAutoPip, usePipActive } from '../lib/nativePip';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, Camera, Cast, ChevronLeft, ChevronRight, Gauge, GraduationCap, Headphones, Layers, ListVideo, Lock, MoreVertical,
  Maximize, Minimize, Pause, PictureInPicture2, Play, Repeat, Repeat1, RotateCw, ScreenShare, Share2, SkipBack, SkipForward, Sparkles,
  Subtitles, ShieldCheck, Timer, Unlock, Volume2, Rewind, FastForward, Sun, Languages, Settings2, Scan, Info, Activity, ListPlus, ChevronsRight, SlidersHorizontal, Music2, Bookmark, Lightbulb, X,
} from 'lucide-react';
import { canShare, requestShare } from '../lib/share';
import { moveToVaultFromPlayer } from '../lib/toVault';
import type { AspectMode } from '../types';
import { player, useClock, usePlayer } from '../engine/player';
import { patchSettings, useSettings } from '../settings';
import { detectCaps } from '../lib/caps';
import { clamp, download, fmtTime } from '../lib/util';
import { db } from '../db';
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

type Hud = { text: string; icon?: 'sun' | 'vol' | 'seek'; pct?: number } | null;

function VideoControls() {
  const st = usePlayer();
  const cfg = useSettings();
  const { time, duration } = useClock();
  const [show, setShow] = useState(true);
  const [nativePip, setNativePip] = useState(false);
  const pipOn = usePipActive();
  useEffect(() => { hookPip(); void nativePipSupported().then(setNativePip); }, []);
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
    if (o === 'sensor') { void shellLock('unlock'); return; }
    if (o !== 'auto') { void shellLock(o === 'landscape' ? 'landscape' : 'portrait'); return () => { void shellLock('unlock'); }; }
    // Auto: follow the video, like MX Player. Wide video -> landscape, tall video -> portrait.
    const v = player.video;
    const apply = () => { if (isNativePlatform() && v.videoWidth > 0 && st.item?.kind === 'video' && !st.audioOnly) void shellLock(v.videoWidth >= v.videoHeight ? 'landscape' : 'portrait'); };
    apply();
    v.addEventListener('loadedmetadata', apply);
    return () => { v.removeEventListener('loadedmetadata', apply); void shellLock('unlock'); };
  }, [cfg.playback.orientation, st.vid, st.item?.kind, st.audioOnly]);

  const flash = (h: Hud) => { setHud(h); clearTimeout(hudT.current); hudT.current = window.setTimeout(() => setHud(null), 700); };
  // keyboard / earbud buttons (lib/playerKeys): show what they did on this screen
  const keyFs = useRef<() => void>(() => 0);
  useEffect(() => {
    const show = (e: Event) => { e.preventDefault(); flash((e as CustomEvent<Hud>).detail); };
    const full = () => keyFs.current();
    window.addEventListener('hcc:keyhud', show);
    window.addEventListener('hcc:keyfs', full);
    return () => { window.removeEventListener('hcc:keyhud', show); window.removeEventListener('hcc:keyfs', full); };
  }, []);

  /* ---------------- gestures ---------------- */
  const g = cfg.gestures;
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const gs = useRef<{ x: number; y: number; zone: 'l' | 'c' | 'r'; axis: 'v' | 'h' | null; b0: number; v0: number; moved: boolean; seekTo: number; pd: number; z0: number } | null>(null);
  const lastTap = useRef<{ t: number; zone: string } | null>(null);
  const tapT = useRef<number>();
  const [lockHint, setLockHint] = useState(false);
  const lockT = useRef<number>();
  const showLockHint = useCallback(() => { setLockHint(true); clearTimeout(lockT.current); lockT.current = window.setTimeout(() => setLockHint(false), 3500); }, []);
  useEffect(() => { if (st.locked) showLockHint(); else setLockHint(false); }, [st.locked, showLockHint]);

  const doAction = (a: string, delta: number, rect: DOMRect) => {
    const s = g.sensitivity;
    const k = (delta / rect.height) * 1.4 * s;
    if (a === 'brightness') {
      if (levelsNative()) {
        const nb = clamp(gs.current!.b0 - k, 0.02, 1);
        void setSysBrightness(nb).then((r) => { if (r === null) player.setBrightness(nb); });
        flash({ text: `${Math.round(nb * 100)}%`, icon: 'sun', pct: nb });
      } else { const nb = clamp(gs.current!.b0 - k, 0.2, 1.6); player.setBrightness(nb); flash({ text: `${Math.round(nb * 100)}%`, icon: 'sun', pct: Math.min(1, nb) }); }
    } else if (a === 'volume') {
      const nv = clamp(gs.current!.v0 - k, 0, 1);
      if (levelsNative()) void setSysVolume(nv).then((r) => { if (r === null) player.setVolume(nv); });
      else player.setVolume(nv);
      flash({ text: `${Math.round(nv * 100)}%`, icon: 'vol', pct: nv });
    }
  };

  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    if (st.locked) { showLockHint(); return; }
    const rect = e.currentTarget.getBoundingClientRect();
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* some WebViews reject capture; tracking still works */ }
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
    if (!s.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 10) { s.axis = Math.abs(dy) > Math.abs(dx) ? 'v' : 'h'; s.moved = true; }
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
  const ORI_LABEL = { auto: 'Auto (follow video)', portrait: 'Portrait', landscape: 'Landscape', sensor: 'Phone sensor' } as const;
  const lockOrientation = () => {
    const order = ['auto', 'portrait', 'landscape', 'sensor'] as const;
    const next = order[(order.indexOf(cfg.playback.orientation) + 1) % order.length];
    patchSettings({ playback: { orientation: next } });
    toast(`Screen rotation: ${ORI_LABEL[next]}`);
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
  keyFs.current = () => { void toggleFs(); };
  const dim = show && !pipOn ? 'opacity-100' : 'invisible opacity-0';
  const loopIcon = st.loop === 'one' ? <Repeat1 size={18} /> : <Repeat size={18} />;
  const ic = (on: boolean) => `rounded-full p-2.5 transition active:scale-90 ${on ? 'bg-primary' : 'bg-white/10'}`;

  if (st.error) return <ErrorView />;


  const tile = (label: string, icon: React.ReactNode, fn: () => void, on = false, keep = false) => ({ label, icon, on, fn: () => { if (!keep) setSheet(null); fn(); } });
  const open = (id: SheetId) => () => setSheet(id);
  const shareable = !!st.key && !st.item?.private && canShare();
  // paused first: the person is about to leave for another app
  const share = () => { if (!st.key) return; player.pause(); void requestShare([st.key]); };
  const loopName = st.loop === 'off' ? 'off' : st.loop === 'one' ? 'this video' : 'playlist';
  const allTiles = [
    tile('Lock', <Lock size={22} />, () => { player.setLocked(true); setShow(false); }),
    C.sleep && tile(st.sleepAt || st.sleepEnd ? 'Sleep timer (on)' : 'Sleep timer', <Timer size={22} />, open('sleep'), !!st.sleepAt || st.sleepEnd),
    C.speed && tile(`Playback speed (${st.speed}x)`, <Gauge size={22} />, open('speed')),
    tile('Jump to time', <ChevronsRight size={22} />, open('jump')),
    tile('Equalizer', <SlidersHorizontal size={22} />, open('audio')),
    tile('Play as audio', <Music2 size={22} />, () => player.setAudioOnly(true)),
    C.pip && (caps.pip || nativePip) && tile('Pop-up player (PiP)', <PictureInPicture2 size={22} />, pip),
    tile(`Repeat mode: ${loopName}`, <Repeat size={22} />, () => player.cycleLoop(), st.loop !== 'off', true),
    shareable && tile('Share', <Share2 size={22} />, share),
    !!st.key && !st.item?.private && cfg.admin.features.privateFolder && tile('Move to Vault', <ShieldCheck size={22} />, () => { if (st.key) void moveToVaultFromPlayer(st.key, true); }),
    tile('Video information', <Info size={22} />, () => { if (st.key) nav(`/info/${encodeURIComponent(st.key)}`); }),
    tile('Bookmarks', <Bookmark size={22} />, open('marks')),
    C.ab && tile(st.abA == null ? 'A-B repeat' : st.abB == null ? 'A-B repeat: set B' : 'A-B repeat: clear', <Repeat1 size={22} />, () => player.setAB(), st.abA != null, true),
    tile('Save playlist', <ListPlus size={22} />, async () => { if (!st.queue.length) return; await db.playlists.add({ name: `${st.item?.folder || 'Queue'} · ${new Date().toLocaleDateString()}`, keys: [...st.queue], createdAt: Date.now() }); toast(`Saved ${st.queue.length} video(s) as a playlist`); }),
    tile('Subtitles', <Subtitles size={22} />, open('subs'), !!st.subId),
    tile('Audio track & delay', <Headphones size={22} />, open('audio')),
    st.levels.length > 0 && tile('Quality', <Layers size={22} />, open('quality')),
    C.aspect && tile(`Screen fit & zoom (${ASPECT_LABEL[st.aspect] ?? st.aspect})`, <Scan size={22} />, open('aspect')),
    C.rotate && tile('Rotate video', <RotateCw size={22} />, () => player.rotate(), st.rotation !== 0, true),
    tile(`Screen rotation: ${ORI_LABEL[cfg.playback.orientation]}`, <ScreenShare size={22} />, lockOrientation, false, true),
    C.frameStep && tile('Previous frame', <ChevronLeft size={22} />, () => player.stepFrame(-1), false, true),
    C.frameStep && tile('Next frame', <ChevronRight size={22} />, () => player.stepFrame(1), false, true),
    C.capture && tile('Capture frame', <Camera size={22} />, capture),
    tile('Playback queue', <ListVideo size={22} />, open('queue')),
    C.cast && caps.remotePlayback && tile('Cast', <Cast size={22} />, cast),
    cfg.edu.enabled && cfg.admin.features.edu && tile('Educational tools', <GraduationCap size={22} />, open('edu')),
    aiAvailable() && tile('AI tools', <Sparkles size={22} />, open('ai')),
    tile('Stats, skip intro', <Activity size={22} />, open('more')),
    tile('Control settings', <Settings2 size={22} />, () => nav('/settings/gestures')),
    tile('Video player tips', <Lightbulb size={22} />, open('tips')),
  ].filter(Boolean) as { label: string; icon: React.ReactNode; on: boolean; fn: () => void }[];
  const panel = (
    <div className="absolute inset-0 z-[80]" onClick={() => setSheet(null)}>
      <div onClick={(e) => e.stopPropagation()} className="absolute bottom-0 right-0 top-0 w-[min(300px,62vw)] overflow-y-auto bg-[#2b3242]/95 pb-4 shadow-2xl backdrop-blur" style={{ paddingTop: 'max(env(safe-area-inset-top), 10px)', paddingRight: 'env(safe-area-inset-right)' }}>
        <div className="flex items-center justify-between px-5 pb-1"><span className="text-sm font-semibold text-muted">Options</span><button aria-label="Close menu" onClick={() => setSheet(null)} className="rounded-full bg-white/10 p-1.5"><X size={16} /></button></div>
        {allTiles.map((t) => (
          <button key={t.label} onClick={t.fn} className={`flex w-full items-center gap-4 px-5 py-3 text-left text-[15px] active:bg-white/10 ${t.on ? 'text-amber-400' : ''}`}>{t.icon}<span className="min-w-0 flex-1">{t.label}</span></button>
        ))}
        <div className="mx-5 mb-1 mt-3 text-xs font-semibold uppercase text-muted">Volume &amp; brightness</div>
        <LevelSliders />
      </div>
    </div>
  );
  return (
    <div className="fixed inset-0 z-50 select-none text-white">
      <div className="absolute inset-0 touch-none" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
      {ripple && <div className={`pointer-events-none absolute top-1/2 h-40 w-40 -translate-y-1/2 animate-pulseRing rounded-full bg-white/20 ${ripple === 'l' ? 'left-6' : 'right-6'}`} />}
      {hud && (
        <div className="pointer-events-none absolute left-1/2 top-16 flex -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm">
          {hud.icon === 'sun' ? <Sun size={16} /> : hud.icon === 'vol' ? <Volume2 size={16} /> : null}{hud.pct != null && <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white/25"><span className="block h-full rounded-full bg-secondary" style={{ width: `${Math.round(hud.pct * 100)}%` }} /></span>}{hud.text}
        </div>
      )}
      {st.buffering && <div className="pointer-events-none absolute left-1/2 top-1/2 h-10 w-10 -translate-x-1/2 -translate-y-1/2 animate-spin rounded-full border-4 border-white/20 border-t-secondary" />}

      {st.locked ? (
        <SlideUnlock visible={lockHint} onTouch={showLockHint} onDone={() => { player.setLocked(false); setLockHint(false); }} />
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
            {shareable && <button aria-label="Share" onClick={share} className={ic(false)}><Share2 size={18} /></button>}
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
      {sheet === 'all' && panel}
      <PlayerSheets sheet={sheet} setSheet={setSheet} />
    </div>
  );
}

/** Slide the round handle to the right to unlock. Appears for a few seconds after any touch while locked. */
function SlideUnlock({ visible, onTouch, onDone }: { visible: boolean; onTouch: () => void; onDone: () => void }) {
  const W = 260, T = 52, MAX = W - T;
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const sx = useRef(0);
  return (
    <div className={`absolute left-1/2 z-[75] -translate-x-1/2 transition-opacity duration-200 ${visible ? 'opacity-100' : 'pointer-events-none opacity-0'}`} style={{ bottom: 'max(env(safe-area-inset-bottom), 28px)', width: W, height: T }}>
      <div className="relative h-full w-full overflow-hidden rounded-full bg-black/75 ring-1 ring-white/25">
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center pl-8 text-sm text-white/70" style={{ opacity: 1 - x / MAX }}>Slide to unlock &rsaquo;&rsaquo;</div>
        <div aria-label="Slide to unlock" role="slider" aria-valuenow={Math.round((x / MAX) * 100)}
          className="absolute left-0 top-0 flex touch-none items-center justify-center rounded-full bg-primary"
          style={{ width: T, height: T, transform: `translateX(${x}px)`, transition: dragging ? 'none' : 'transform 180ms' }}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); sx.current = e.clientX - x; setDragging(true); onTouch(); }}
          onPointerMove={(e) => { if (dragging) { setX(Math.max(0, Math.min(MAX, e.clientX - sx.current))); onTouch(); } }}
          onPointerUp={() => { setDragging(false); if (x >= MAX * 0.85) { setX(0); onDone(); } else setX(0); }}
          onPointerCancel={() => { setDragging(false); setX(0); }}>
          <Unlock size={22} />
        </div>
      </div>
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
        {nativeOk && st.item && canPlayNative(st.item) && <button className="btn btn-primary" onClick={async () => { if ((await playNative(st.item!)) === true) back(); }}>Play with native player</button>}
        {e.retry && <button className="btn btn-primary" onClick={() => player.retry()}>Retry</button>}
        <button className="btn btn-ghost" onClick={back}>Back</button>
      </div>
    </div>
  );
}
const ErrorIcon = () => <div className="rounded-full bg-red-500/20 p-4 text-red-400"><Languages className="hidden" /><Settings2 size={28} /></div>;
