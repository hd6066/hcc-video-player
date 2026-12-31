import { isNativePlatform } from '../lib/native';
import { useEffect, useState } from 'react';
import {
  Activity, Archive, RefreshCw, Search, X, Brain, Cpu, GraduationCap, HardDrive, Hand, Headphones, Layers, Lock, Palette, Play, ShieldCheck, Subtitles, UserCog,
} from 'lucide-react';
import { Row, Screen, Section, SelectRow, SliderRow, ToggleRow, Unavailable } from '../ui/ui';
import { patchSettings, useSettings, type GestureAction } from '../settings';
import { nav, useRoute } from '../lib/router';
import { PROFILE_INFO, applyProfile, saveCustomProfile } from '../profiles';
import { WEB_UNAVAILABLE, audioSupport, codecMatrix, containerSupport, detectCaps, type CodecRow } from '../lib/caps';
import { nativePlayerAvailable } from '../lib/nativePlay';
import { nativeShell } from '../lib/mediastore';
import { toast } from '../lib/toast';
import { findSidecars } from '../lib/autoSubs';
import { S } from '../lib/vault';
import { APP_BUILD } from '../lib/update';
import type { AspectMode } from '../types';
import { SelfTest } from './SelfTest';
import { SETTINGS_INDEX } from './settingsIndex';
import { SecuritySettings, StorageScreen, BackupScreen, AISettings, AdminScreen, UpdateScreen } from './SettingsSystem';

export function SettingsRouter() {
  const sub = useRoute().parts[1];
  switch (sub) {
    case 'playback': return <PlaybackSettings />;
    case 'gestures': return <GestureSettings />;
    case 'audio': return <AudioSettings />;
    case 'subtitles': return <SubtitleSettings />;
    case 'decoder': return <DecoderSettings />;
    case 'theme': return <ThemeSettings />;
    case 'profiles': return <ProfileSettings />;
    case 'storage': return <StorageScreen />;
    case 'backup': return <BackupScreen />;
    case 'security': return <SecuritySettings />;
    case 'ai': return <AISettings />;
    case 'admin': return <AdminScreen />;
    case 'edu': return <EduSettings />;
    case 'update': return <UpdateScreen />;
    case 'selftest': return <SelfTest />;
    default: return <Hub />;
  }
}

function SearchResults({ q }: { q: string }) {
  const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = SETTINGS_INDEX.filter(([t, sec, , w]) => { const hay = `${t} ${sec} ${w}`.toLowerCase(); return toks.every((k) => hay.includes(k)); }).slice(0, 30);
  if (!hits.length) return <p className="px-2 py-10 text-center text-sm text-muted">Koi setting nahi mili. Dusra shabd try karo (jaise "speed", "subtitle", "pin", "dark").</p>;
  return <Section>{hits.map(([t, sec, to]) => <Row key={`${to}-${t}`} title={t} sub={sec} onClick={() => nav(`/settings/${to}`)} />)}</Section>;
}

function Hub() {
  const [qs, setQs] = useState('');
  const items: [string, string, React.ReactNode, string][] = [
    ['Playback', 'Speed, resume, loop, seek step', <Play size={18} />, 'playback'],
    ['Gestures', 'Custom actions & sensitivity', <Hand size={18} />, 'gestures'],
    ['Audio', 'Equalizer, boost, streams', <Headphones size={18} />, 'audio'],
    ['Subtitles', 'Language & appearance', <Subtitles size={18} />, 'subtitles'],
    ['Decoder', 'Codec & hardware support report', <Cpu size={18} />, 'decoder'],
    ['Playback profiles', 'Movie, Lecture, Music, Sports, Custom', <Layers size={18} />, 'profiles'],
    ['Theme', 'AMOLED / dark, accent colours', <Palette size={18} />, 'theme'],
    ['Storage', 'Usage, cache and cleaner', <HardDrive size={18} />, 'storage'],
    ['Backup & restore', 'Settings, playlists, history', <Archive size={18} />, 'backup'],
    ['Security', 'PIN, app lock, private mode', <Lock size={18} />, 'security'],
    ['AI (optional)', 'Backend endpoint & limits', <Brain size={18} />, 'ai'],
    ['Educational mode', 'Notes, quizzes, analytics', <GraduationCap size={18} />, 'edu'],
    ['Admin controls', 'Feature flags, limits, role', <UserCog size={18} />, 'admin'],
    ['Self-test', 'Check native features & copy a report', <Activity size={18} />, 'selftest'],
    ['App update', `Installed build ${APP_BUILD || 'dev'} · check for a new version`, <RefreshCw size={18} />, 'update'],
  ];
  return (
    <Screen title="Settings" noBack>
      <div className="relative mb-3">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
        <input className="input w-full" style={{ paddingLeft: 38 }} placeholder="Search settings (speed, subtitle, PIN…)" value={qs} onChange={(e) => setQs(e.target.value)} aria-label="Search settings" />
        {qs && <button aria-label="Clear search" className="absolute right-3 top-1/2 -translate-y-1/2 text-muted" onClick={() => setQs('')}><X size={16} /></button>}
      </div>
      {qs.trim() ? <SearchResults q={qs} /> : <>
      <Section>{items.map(([t, s, i, to]) => <Row key={to} icon={i} title={t} sub={s} onClick={() => nav(`/settings/${to}`)} />)}</Section>
      <Section title="Tools"><Row icon={<Activity size={18} />} title="Compare two videos" sub="Side by side, synced" onClick={() => nav('/compare')} /><Row icon={<ShieldCheck size={18} />} title="Duplicate finder" onClick={() => nav('/duplicates')} /></Section>
      <p className="px-1 text-center text-xs text-muted">HCC Premium Video Player · web engine build</p>
      </>}
    </Screen>
  );
}

function PlaybackSettings() {
  const p = useSettings().playback;
  const set = (x: Partial<typeof p>) => patchSettings({ playback: x });
  const aspects: AspectMode[] = ['fit', 'fill', 'stretch', 'zoom', '16:9', '4:3'];
  return (
    <Screen title="Playback">
      <Section>
        <SelectRow title="Default speed" value={p.defaultSpeed} options={[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => ({ v, l: `${v}x` }))} onChange={(v) => set({ defaultSpeed: v })} />
        <SelectRow title="Default aspect ratio" value={p.aspect} options={aspects.map((v) => ({ v, l: v }))} onChange={(v) => set({ aspect: v })} />
        <SelectRow title="Seek step (buttons / double-tap)" value={p.seekStep} options={[5, 10, 15, 30].map((v) => ({ v, l: `${v}s` }))} onChange={(v) => set({ seekStep: v })} />
        <SelectRow title="Video orientation" value={p.orientation} options={[{ v: 'auto', l: 'Auto' }, { v: 'landscape', l: 'Landscape' }, { v: 'portrait', l: 'Portrait' }, { v: 'sensor', l: 'Follow phone rotation' }]} onChange={(v) => set({ orientation: v })} />
        <SelectRow title="Default loop" value={p.loop} options={[{ v: 'off', l: 'Off' }, { v: 'one', l: 'One' }, { v: 'all', l: 'Playlist' }]} onChange={(v) => set({ loop: v })} />
        <SelectRow title="Assumed frame rate (if not measurable)" value={p.fps} options={[24, 25, 30, 60].map((v) => ({ v, l: `${v}` }))} onChange={(v) => set({ fps: v })} />
      </Section>
      <Section>
        <ToggleRow title="Resume playback" checked={p.resume} onChange={(v) => set({ resume: v })} />
        <ToggleRow title="Auto-play next" checked={p.autoPlayNext} onChange={(v) => set({ autoPlayNext: v })} />
        <ToggleRow title="Auto-skip intro" sub="Uses timestamps you mark per video" checked={p.autoSkipIntro} onChange={(v) => set({ autoSkipIntro: v })} />
        <ToggleRow title="Remember settings per video" sub="Speed, aspect, subtitle & audio delay" checked={p.perVideo} onChange={(v) => set({ perVideo: v })} />
        <SliderRow title="Hide controls after" value={p.controlsTimeout / 1000} min={2} max={10} step={0.5} onChange={(v) => set({ controlsTimeout: v * 1000 })} fmt={(v) => `${v}s`} />
      </Section>
      <Section title="Visible player controls">
        <ControlToggles />
      </Section>
      <Section title="Headphones and buttons">
        {isNativePlatform()
          ? <ToggleRow title="Pause when headphones disconnect" sub="Earphones, earbuds or a Bluetooth speaker: playback stops instead of moving to the phone speaker" checked={p.pauseOnUnplug} onChange={(v) => set({ pauseOnUnplug: v })} />
          : <Unavailable title="Pause when headphones disconnect" why="A web page is not told when headphones are unplugged. It works in the Android app." />}
        <div className="px-4 py-3 text-xs text-muted">Keyboard: Space or K play/pause · ← → seek · J L 10 s · ↑ ↓ volume · M mute · N P next/previous · [ ] speed. Earbud, headset and remote play/pause and next/previous buttons work too.</div>
      </Section>
      <Section title="Background">
        {isNativePlatform()
          ? <ToggleRow title="Keep playing in background" sub="Android foreground service with a notification, so audio continues when you leave the app or turn the screen off" checked={p.backgroundAudio} onChange={(v) => set({ backgroundAudio: v })} />
          : <>
              <Unavailable title="Guaranteed background audio" why={WEB_UNAVAILABLE.trueBackgroundAudio} />
              <ToggleRow title="Lock-screen / notification controls" sub="Media Session API where the browser supports it" checked={p.backgroundAudio} onChange={(v) => set({ backgroundAudio: v })} />
            </>}
        {isNativePlatform() && <ToggleRow title="Auto Picture-in-Picture" sub="Pressing Home while a video plays shrinks it into a floating window (Android 8+)" checked={p.autoPip} onChange={(v) => set({ autoPip: v })} />}
      </Section>
    </Screen>
  );
}

function ControlToggles() {
  const c = useSettings().controls;
  const L: Record<keyof typeof c, string> = { frameStep: 'Frame step', ab: 'A-B repeat', speed: 'Speed', pip: 'Picture-in-Picture', aspect: 'Aspect', rotate: 'Rotate', sleep: 'Sleep timer', cast: 'Cast', capture: 'Frame capture' };
  return <>{(Object.keys(L) as (keyof typeof c)[]).map((k) => <ToggleRow key={k} title={L[k]} checked={c[k]} onChange={(v) => patchSettings({ controls: { [k]: v } })} />)}</>;
}

function GestureSettings() {
  const g = useSettings().gestures;
  const set = (x: Partial<typeof g>) => patchSettings({ gestures: x });
  const acts: { v: GestureAction; l: string }[] = [{ v: 'none', l: 'None' }, { v: 'brightness', l: 'Brightness' }, { v: 'volume', l: 'Volume' }];
  return (
    <Screen title="Gestures">
      <Section>
        <ToggleRow title="Enable gestures" checked={g.enabled} onChange={(v) => set({ enabled: v })} />
        <SliderRow title="Sensitivity" value={g.sensitivity} min={0.4} max={2} step={0.1} onChange={(v) => set({ sensitivity: v })} fmt={(v) => `${v.toFixed(1)}x`} />
        <SelectRow title="Left side, swipe up/down" value={g.leftVertical} options={acts} onChange={(v) => set({ leftVertical: v })} />
        <SelectRow title="Right side, swipe up/down" value={g.rightVertical} options={acts} onChange={(v) => set({ rightVertical: v })} />
        <SelectRow title="Swipe left/right" value={g.horizontal} options={[{ v: 'seek', l: 'Seek' }, { v: 'none', l: 'None' }]} onChange={(v) => set({ horizontal: v })} />
        <SelectRow title="Double-tap left/right" value={g.doubleTapSide} options={[{ v: 'seek', l: 'Seek ± step' }, { v: 'none', l: 'None' }]} onChange={(v) => set({ doubleTapSide: v })} />
        <SelectRow title="Double-tap centre" value={g.doubleTapCenter} options={[{ v: 'playpause', l: 'Play / pause' }, { v: 'none', l: 'None' }]} onChange={(v) => set({ doubleTapCenter: v })} />
        <ToggleRow title="Pinch to zoom" checked={g.pinchZoom} onChange={(v) => set({ pinchZoom: v })} />
      </Section>
      <p className="px-1 text-xs text-muted">Brightness gesture changes in-player brightness only (not the Android system brightness).</p>
    </Screen>
  );
}

function AudioSettings() {
  const a = useSettings().audio;
  return (
    <Screen title="Audio">
      <Section>
        <ToggleRow title="Audio effects for network streams" sub="Equalizer/boost/visualizer on remote MP4. The server must send CORS headers or the video fails to load." checked={a.effectsOnStreams} onChange={(v) => patchSettings({ audio: { effectsOnStreams: v } })} />
        <SliderRow title="Volume boost" value={a.boost} min={1} max={2} step={0.05} onChange={(v) => patchSettings({ audio: { boost: v } })} fmt={(v) => `${Math.round(v * 100)}%`} />
        <SliderRow title="Bass boost" value={a.bass} min={0} max={15} step={1} onChange={(v) => patchSettings({ audio: { bass: v } })} fmt={(v) => `+${v} dB`} />
      </Section>
      <Section title="Not available on web">
        <Unavailable title="Virtualizer" why={WEB_UNAVAILABLE.virtualizer} />
        <Unavailable title="Negative audio delay" why={WEB_UNAVAILABLE.audioDelayNegative} />
      </Section>
      <p className="px-1 text-xs text-muted">The equalizer, delay and track selection live in the player's Audio menu. The native player has its own "Audio delay" chip (-2 s to +2 s, experimental). Android audio focus is handled by the system/WebView; the native engine adds explicit audio-focus control.</p>
    </Screen>
  );
}

/** Phone only: files like Lecture.srt next to Lecture.mp4. Android 11+ shows them to an app only with All files access. */
function SidecarSettings({ on, shownByDefault, set }: { on: boolean; shownByDefault: boolean; set: (v: boolean) => void }) {
  const [access, setAccess] = useState<boolean | null | undefined>(undefined);
  useEffect(() => {
    const check = () => { if (!document.hidden) void findSidecars([]).then((r) => setAccess(r.allowed)); };
    check();
    document.addEventListener('visibilitychange', check); // the user comes back from the Android page
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  const ask = () => { S.vaultRequestAccess().catch(() => toast('Open Android Settings > Apps > HCC Player > All files access', 6000)); };
  return (
    <Section title="Subtitle files on this phone">
      <ToggleRow title="Load files next to a video" sub="Lecture.srt or Lecture.hi.srt beside Lecture.mp4, or in a Subs folder" checked={on} onChange={set} disabled={access === null} />
      {access === null && <Row title="Not in this build" sub="This app build cannot look for subtitle files. Use the Sub+ button in the player." />}
      {access === false && on && <Row title="Allow All files access" sub="Needed to see subtitle files. Tap, then switch it on for this app." onClick={ask} />}
      {access === true && on && <Row title="All files access is on" sub={shownByDefault ? 'Matching files load by themselves' : 'Subtitles are off by default, so the native player does not load them'} />}
    </Section>
  );
}

function SubtitleSettings() {
  const s = useSettings().subtitle;
  const set = (x: Partial<typeof s>) => patchSettings({ subtitle: x });
  return (
    <Screen title="Subtitles">
      <Section>
        <ToggleRow title="Show subtitles by default" checked={s.enabled} onChange={(v) => set({ enabled: v })} />
        <SelectRow title="Preferred language" value={s.lang} options={['en', 'hi', 'es', 'fr', 'de', 'ar'].map((v) => ({ v, l: v }))} onChange={(v) => set({ lang: v })} />
        <SliderRow title="Font size" value={s.size} min={12} max={48} step={1} onChange={(v) => set({ size: v })} />
        <SliderRow title="Position from bottom" value={s.bottom} min={2} max={60} step={1} onChange={(v) => set({ bottom: v })} fmt={(v) => `${v}%`} />
        <SliderRow title="Background opacity" value={s.bgOpacity} min={0} max={1} step={0.05} onChange={(v) => set({ bgOpacity: v })} fmt={(v) => `${Math.round(v * 100)}%`} />
        <div className="flex items-center gap-4 px-4 py-3 text-sm"><span className="flex-1">Text · background · outline colour</span>
          <input type="color" value={s.color} onChange={(e) => set({ color: e.target.value })} /><input type="color" value={s.bg} onChange={(e) => set({ bg: e.target.value })} /><input type="color" value={s.outlineColor} onChange={(e) => set({ outlineColor: e.target.value })} /></div>
        <ToggleRow title="Outline" checked={s.outline} onChange={(v) => set({ outline: v })} />
        <SelectRow title="Font" value={s.font} options={[{ v: 'system-ui', l: 'System' }, { v: 'serif', l: 'Serif' }, { v: 'monospace', l: 'Mono' }]} onChange={(v) => set({ font: v })} />
      </Section>
      {isNativePlatform() && <SidecarSettings on={s.autoDetect} shownByDefault={s.enabled} set={(v) => set({ autoDetect: v })} />}
      <div className="card mb-4 p-6 text-center"><span className="whitespace-pre-line rounded-md px-2 py-1 font-medium" style={{ fontSize: s.size, color: s.color, background: `${s.bg}${Math.round(s.bgOpacity * 255).toString(16).padStart(2, '0')}`, textShadow: s.outline ? `0 0 3px ${s.outlineColor},0 0 3px ${s.outlineColor}` : 'none', fontFamily: s.font }}>Preview subtitle text{'\n'}पूर्वावलोकन</span></div>
      <Section title="Format support">
        <Row title="SRT, VTT" sub="Full text and timing" /><Row title="ASS / SSA" sub="Text and timing only; styling and positioning are not rendered" />
        <Row title="Embedded tracks" sub="Listed when the browser exposes them (HLS/WebVTT, some MP4). Embedded ASS in MKV needs the native engine." />
        <Row title="Auto-detect" sub="Subtitle files with the same name next to a video are matched. On a phone this needs All files access; in a browser, add the folder or select the files together" />
      </Section>
    </Screen>
  );
}

const NATIVE_MIMES: [string, string][] = [['H.264', 'video/avc'], ['HEVC / H.265', 'video/hevc'], ['VP9', 'video/x-vnd.on2.vp9'], ['AV1', 'video/av01'], ['Dolby Vision', 'video/dolby-vision'], ['MPEG-4 part 2', 'video/mp4v-es'], ['AAC', 'audio/mp4a-latm'], ['AC-3 (Dolby Digital)', 'audio/ac3'], ['E-AC-3 (Dolby Digital+)', 'audio/eac3'], ['DTS', 'audio/vnd.dts'], ['TrueHD', 'audio/true-hd'], ['Opus', 'audio/opus'], ['FLAC', 'audio/flac']];

function DecoderSettings() {
  const caps = detectCaps();
  const [rows, setRows] = useState<CodecRow[] | null>(null);
  const [native, setNative] = useState<boolean | null>(null);
  const [ndec, setNdec] = useState<Record<string, { ok: boolean; hw: boolean }> | null>(null);
  const onPhone = isNativePlatform();
  const p = useSettings().playback;
  useEffect(() => { void codecMatrix().then(setRows); void nativePlayerAvailable().then(setNative);
    if (isNativePlatform()) void nativeShell.decoderSupport({ mimes: NATIVE_MIMES.map((x) => x[1]) }).then(setNdec).catch(() => setNdec(null)); }, []);
  const cell = (e: CodecRow['hd']) => (e === null ? <span className="text-muted">n/a</span> : !e.supported ? <span className="text-red-400">No</span> : <span className={e.smooth ? 'text-green-400' : 'text-amber-400'}>{e.smooth ? 'Yes' : 'Choppy'}{e.efficient ? ' · HW' : ''}</span>);
  return (
    <Screen title="Decoder">
      <Section title="Engine">
        <Row title="Web engine (HTML5 / hls.js / dash.js)" sub="Active in this build" right={<span className="text-green-400">Active</span>} />
        <Row title="Native Android engine (Media3 / ExoPlayer)" sub={!onPhone ? 'Only exists in the Android app. In a browser the web engine is used.' : native ? 'Native player is built into this app' : 'This build was compiled without the native player (see the CI warning). Update to a build where the Android build step succeeded.'} right={<span className={native ? 'text-green-400' : 'text-muted'}>{native ? 'Yes · Active' : onPhone ? 'No' : 'Android only'}</span>} />
        {onPhone && native ? <Row title="Manual HW / SW decoder" sub="Works in the native player: set below (Auto / Hardware / Software). The other kind stays as fallback so the file still plays." right={<span className="text-green-400">Yes</span>} /> : <Unavailable title="Manual HW / SW decoder" why={WEB_UNAVAILABLE.decoderSelect} />}
        {isNativePlatform() && <SelectRow title="Video player engine" value={p.engine} options={[{ v: 'native', l: 'One player: native (all device files)' }, { v: 'auto', l: 'Auto (native only MKV/TS/FLV)' }, { v: 'web', l: 'HCC web player' }]} onChange={(v) => patchSettings({ playback: { engine: v } })} />}
        {isNativePlatform() && <p className="px-4 pb-3 text-xs text-muted">Native = one Media3 player for every phone-scanned file and network link: all codecs the phone supports, playlist with next/previous/auto-next, resume per video, speed, Fit/Crop/Stretch, rotation, lock, PiP, sleep timer, swipe volume/brightness, audio and subtitle menus. It also has A-B repeat, bookmarks (saved back into the library, existing bookmarks/chapters/doubts can be opened from the Marks button) and Sub+ to load an .srt/.vtt/.ass file (remembered per video). It has no notes, custom subtitle style or quiz/learning tools: choose the web player for those. Files added with the file picker live inside the app and always use the web player.</p>}
        {isNativePlatform() && <ToggleRow title="Native player for MKV, TS, FLV, MPG" sub="Opens these files in a separate Media3/ExoPlayer screen (audio and subtitle track menus, speed). It has its own controls, so no queue, gestures or custom subtitles there. Only for device-scanned files and network links. AVI and WMV are not supported by it either." checked={p.nativeFallback} onChange={(v) => patchSettings({ playback: { nativeFallback: v } })} />}
        <SelectRow title="Decoder preference (native player)" value={p.decoder} options={[{ v: 'auto', l: 'Auto' }, { v: 'hw', l: 'Hardware' }, { v: 'sw', l: 'Software' }]} onChange={(v) => patchSettings({ playback: { decoder: v } })} />
      </Section>
      <Section title="This device: video decode (MediaCapabilities)">
        {rows ? <div className="overflow-x-auto p-3"><table className="w-full text-left text-xs"><thead className="text-muted"><tr><th className="pb-2">Codec</th><th>1080p</th><th>4K</th><th>8K</th><th>HDR10</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.codec} className="border-t border-white/5"><td className="py-2">{r.codec}</td><td>{cell(r.hd)}</td><td>{cell(r.uhd)}</td><td>{cell(r.k8)}</td><td>{cell(r.hdr)}</td></tr>)}</tbody></table>
          <p className="mt-2 text-[11px] text-muted">HW = power efficient (usually hardware). Display HDR: {caps.hdrDisplay ? 'screen reports HDR' : 'not reported'}. Only "Yes" should be treated as playable.</p></div> : <Row title="Probing…" />}
      </Section>
      <Section title="Containers (browser claim)">{containerSupport().map(([n, s]) => <Row key={n} title={n} right={<span className={s ? 'text-green-400' : 'text-amber-400'}>{s ? s : 'not claimed (may still play by sniffing)'}</span>} />)}</Section>
      <Section title="Audio codecs">{audioSupport().map(([n, s]) => <Row key={n} title={n} right={<span className={s ? 'text-green-400' : 'text-red-400'}>{s ? 'Yes' : 'No'}</span>} />)}</Section>
      {onPhone && native && <Section title="Native player (Media3): decoders on this phone">
        {ndec ? NATIVE_MIMES.map(([n, mime]) => { const r = ndec[mime]; return <Row key={mime} title={n} right={<span className={r?.ok ? 'text-green-400' : 'text-red-400'}>{r?.ok ? (r.hw ? 'Yes · HW' : 'Yes · SW') : 'No'}</span>} />; }) : <Row title="Probing…" />}
        <p className="px-4 pb-3 text-xs text-muted">Read from the phone's own codec list. "No" means this phone has no decoder for it, so the native player cannot play that track either (the file may still play without its audio).</p>
      </Section>}
      <Section title="Platform features">
        {([['Picture-in-Picture', caps.pip || (onPhone && !!native)], ['Orientation lock', caps.orientationLock], ['Folder picker with persistent access', caps.directoryPicker || onPhone], ['Audio track API', caps.audioTracks || (onPhone && !!native)], ['Battery API', caps.battery]] as [string, boolean][]).map(([n, v]) => <Row key={n} title={n} sub={onPhone && native && (n === 'Picture-in-Picture' || n === 'Audio track API') ? 'Via the native player (Android 8+ for PiP)' : undefined} right={<span className={v ? 'text-green-400' : 'text-muted'}>{v ? 'Yes' : 'No'}</span>} />)}
        <Row title="Multi-window" sub={onPhone ? 'Native player and app are resizable (split screen)' : undefined} right={<span className={onPhone ? 'text-green-400' : 'text-muted'}>{onPhone ? 'Yes' : 'No'}</span>} />
        <Row title="External player" sub={onPhone ? 'Library: Open in another app; and this app can open files from other apps' : undefined} right={<span className={onPhone ? 'text-green-400' : 'text-muted'}>{onPhone ? 'Yes' : 'No'}</span>} />
        <Row title="Screen cast (Cast / Miracast)" sub={onPhone && native ? 'Native player: Cast button opens the phone\'s own screen-cast picker (mirrors the screen to a Chromecast or smart TV)' : 'Android app with native player only'} right={<span className={onPhone && native ? 'text-green-400' : 'text-muted'}>{onPhone && native ? 'Yes' : 'No'}</span>} />
        <Row title="DLNA / UPnP" sub={onPhone && native ? 'Native player: TV button finds DLNA TVs on the same Wi-Fi and sends the video. Many TVs cannot play MKV/HEVC this way' : 'Android app with native player only'} right={<span className={onPhone && native ? 'text-green-400' : 'text-muted'}>{onPhone && native ? 'Yes' : 'No'}</span>} />
        <Row title="Media Session (lock-screen controls)" sub={onPhone && native ? 'Native player: play/pause, next/previous and seek from lock screen, notification shade and Bluetooth headset' : 'Android app with native player only'} right={<span className={onPhone && native ? 'text-green-400' : 'text-muted'}>{onPhone && native ? 'Yes' : 'No'}</span>} />
        <Unavailable title="Chromecast app-to-TV casting (Cast SDK)" why="Sending a video link straight to a Chromecast needs Google's Cast SDK and a registered receiver. Not built. Use Cast (screen mirroring) or DLNA instead." />
      </Section>
    </Screen>
  );
}

function ThemeSettings() {
  const t = useSettings().theme;
  const set = (x: Partial<typeof t>) => patchSettings({ theme: x });
  return (
    <Screen title="Theme">
      <Section>
        <SelectRow title="Mode" value={t.mode} options={[{ v: 'amoled', l: 'AMOLED black' }, { v: 'dark', l: 'Premium dark' }]} onChange={(v) => set({ mode: v })} />
        <div className="flex items-center gap-3 px-4 py-3 text-sm"><span className="flex-1">Primary</span><input type="color" value={t.primary} onChange={(e) => set({ primary: e.target.value })} /></div>
        <div className="flex items-center gap-3 px-4 py-3 text-sm"><span className="flex-1">Secondary / accent</span><input type="color" value={t.secondary} onChange={(e) => set({ secondary: e.target.value })} /></div>
        <div className="flex items-center gap-3 px-4 py-3 text-sm"><span className="flex-1">Surface (Premium dark mode)</span><input type="color" value={t.surface} onChange={(e) => set({ surface: e.target.value })} /></div>
        <Row title="Reset to HCC Emerald" onClick={() => { set({ primary: '#078F70', secondary: '#10B981', surface: '#1C1E23' }); toast('Theme reset'); }} />
      </Section>
      <div className="flex gap-2">{['#078F70', '#2563EB', '#DB2777', '#F59E0B', '#7C3AED'].map((c) => <button key={c} aria-label={`Accent ${c}`} onClick={() => set({ primary: c, secondary: c })} className="h-10 flex-1 rounded-xl" style={{ background: c }} />)}</div>
    </Screen>
  );
}

function ProfileSettings() {
  const cur = useSettings().profile;
  return (
    <Screen title="Playback profiles">
      <Section>{(Object.keys(PROFILE_INFO) as (keyof typeof PROFILE_INFO)[]).map((k) => <Row key={k} title={PROFILE_INFO[k].label} sub={PROFILE_INFO[k].blurb} right={cur === k ? <span className="text-secondary">Active</span> : undefined} onClick={async () => { await applyProfile(k); toast(`${PROFILE_INFO[k].label} applied`); }} />)}</Section>
      <button className="btn btn-primary w-full" onClick={async () => { await saveCustomProfile(); toast('Current playback, gesture, subtitle and control settings saved as Custom Mode'); }}>Save current settings as Custom Mode</button>
    </Screen>
  );
}

function EduSettings() {
  const e = useSettings().edu;
  return (
    <Screen title="Educational mode">
      <Section>
        <ToggleRow title="Enable educational tools" sub="Notes, bookmarks, chapters, quizzes, formulas, analytics" checked={e.enabled} onChange={(v) => patchSettings({ edu: { enabled: v } })} />
        <ToggleRow title="Pop quiz at timestamps" checked={e.popQuizzes} onChange={(v) => patchSettings({ edu: { popQuizzes: v } })} />
        <SliderRow title="Mark lecture complete at" value={e.autoCompletePct} min={50} max={100} step={5} onChange={(v) => patchSettings({ edu: { autoCompletePct: v } })} fmt={(v) => `${v}%`} />
      </Section>
      <Section><Row title="Learning analytics" onClick={() => nav('/learning')} /></Section>
      <p className="px-1 text-xs text-muted">Integration with HCC Study Hub and Smart Quiz is exposed as an adapter only (integration/hccBridge.ts). Data stays on this device until the adapter is connected.</p>
    </Screen>
  );
}
