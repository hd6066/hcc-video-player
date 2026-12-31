import { recordHistory } from '../lib/history';
import { importSidecars } from '../lib/autoSubs';
import { getHccBridge } from '../integration/hccBridge';
import { setMediaKeys, startBackground, stopBackground } from '../lib/nativePip';
import { makeNativeLoader, useNativeHttp } from '../lib/nativeLoader';
import { useSyncExternalStore } from 'react';
import { db } from '../db';
import { getSettings, patchSettings } from '../settings';
import { resolveBlob } from '../lib/files';
import { clamp, extOf, todayStr } from '../lib/util';
import { explainMediaError } from '../lib/net';
import { decryptText } from '../lib/crypto';
import { toast } from '../lib/toast';
import { AudioFx } from './audioFx';
import type { AspectMode, Cue, MediaItem } from '../types';

export interface TrackInfo { id: number; label: string; lang?: string }
export interface SubInfo { id: string; name: string; lang: string; embedded?: boolean }
export interface PError { title: string; detail: string; relink?: boolean; retry?: boolean; code?: 'novideo' }

export interface PState {
  key: string | null; item: MediaItem | null; mode: 'closed' | 'full' | 'mini';
  playing: boolean; buffering: boolean; ended: boolean; speed: number; volume: number; muted: boolean;
  error: PError | null; live: boolean; srcType: 'file' | 'hls' | 'dash' | 'progressive' | null;
  queue: string[]; loop: 'off' | 'one' | 'all'; abA: number | null; abB: number | null;
  audioOnly: boolean; aspect: AspectMode; zoom: number; rotation: number; brightness: number;
  levels: TrackInfo[]; level: number; audioTracks: TrackInfo[]; audioTrack: number;
  subs: SubInfo[]; subId: string | null; cues: Cue[]; embText: string; subDelay: number; audioDelay: number;
  fps: number; fpsMeasured: boolean; sleepAt: number | null; sleepEnd: boolean; fxOk: boolean; vid: number; locked: boolean;
  introS: number | null; introE: number | null; outroS: number | null;
}
export interface Clock { time: number; duration: number; buffered: number }

const initial = (): PState => ({
  key: null, item: null, mode: 'closed', playing: false, buffering: false, ended: false, speed: 1, volume: 1, muted: false,
  error: null, live: false, srcType: null, queue: [], loop: 'off', abA: null, abB: null, audioOnly: false, aspect: 'fit',
  zoom: 1, rotation: 0, brightness: 1, levels: [], level: -1, audioTracks: [], audioTrack: 0, subs: [], subId: null, cues: [],
  embText: '', subDelay: 0, audioDelay: 0, fps: 30, fpsMeasured: false, sleepAt: null, sleepEnd: false, fxOk: false, vid: 0,
  locked: false, introS: null, introE: null, outroS: null,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

class Player {
  state: PState = initial();
  clock: Clock = { time: 0, duration: 0, buffered: 0 };
  video: HTMLVideoElement = document.createElement('video');
  private ls = new Set<() => void>();
  private cls = new Set<() => void>();
  private hls: Any = null;
  private dash: Any = null;
  private objUrl: string | null = null;
  private fx: AudioFx | null = null;
  private embTracks: TextTrack[] = [];
  private retries = 0;
  private noPicChecked = false;
  private frames = 0;
  /** Set by the app: called when audio plays but the web engine cannot decode the picture (HEVC, 10-bit, odd encodes). */
  onNoPicture: ((it: MediaItem) => void) | null = null;
  private lastSave = 0;
  private lastTick = 0;
  private abRaf = 0;
  private openToken = 0;
  private pendingStart: number | null = null;

  subscribe = (l: () => void) => { this.ls.add(l); return () => this.ls.delete(l); };
  getState = () => this.state;
  subscribeClock = (l: () => void) => { this.cls.add(l); return () => this.cls.delete(l); };
  getClock = () => this.clock;
  private set(p: Partial<PState>) { this.state = { ...this.state, ...p }; this.ls.forEach((l) => l()); }
  private setClock(p: Partial<Clock>) { this.clock = { ...this.clock, ...p }; this.cls.forEach((l) => l()); }

  /* ---------- lifecycle ---------- */
  private makeVideo() {
    this.destroyEngines();
    const old = this.video;
    old.pause(); old.removeAttribute('src'); old.load();
    const v = document.createElement('video');
    v.playsInline = true; v.preload = 'auto';
    (v as Any).disablePictureInPicture = false;
    v.style.cssText = 'width:100%;height:100%;background:#000';
    this.video = v;
    // hide Android WebView's grey default poster (play icon in an oval) - it shows when no picture is decoded
    v.poster = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    this.bind(v);
    return v;
  }

  private destroyEngines() {
    this.hls?.destroy(); this.hls = null;
    try { this.dash?.reset(); } catch { /* ignore */ }
    this.dash = null;
    this.fx?.dispose(); this.fx = null;
    if (this.objUrl) { URL.revokeObjectURL(this.objUrl); this.objUrl = null; }
    cancelAnimationFrame(this.abRaf);
  }

  /** Tells Android what is playing, so earbud / headset buttons reach this app. A Vault file's name is not sent. */
  syncMediaKeys() {
    const it = this.state.item;
    if (this.state.key && it) setMediaKeys(true, it.private ? 'HCC Player' : it.name, !this.video.paused && !this.video.ended);
    else setMediaKeys(false);
  }

  private bind(v: HTMLVideoElement) {
    const s = () => this.state;
    v.addEventListener('play', () => { this.set({ playing: true, ended: false }); this.fx?.resume(); this.syncMediaKeys(); if (getSettings().playback.backgroundAudio && this.state.item) startBackground(this.state.item.name); });
    v.addEventListener('pause', () => { this.set({ playing: false }); void this.savePos(true); this.syncMediaKeys(); if (getSettings().playback.backgroundAudio && this.state.item && !this.video.ended) startBackground(this.state.item.name, false); else stopBackground(); });
    v.addEventListener('waiting', () => this.set({ buffering: true }));
    v.addEventListener('playing', () => { this.set({ buffering: false, error: null }); this.retries = 0; this.measureFps(); this.abLoop(); });
    v.addEventListener('canplay', () => this.set({ buffering: false }));
    v.addEventListener('durationchange', () => {
      const d = v.duration;
      this.setClock({ duration: isFinite(d) ? d : 0 });
      if (!isFinite(d) && s().srcType !== 'file') this.set({ live: true });
    });
    v.addEventListener('timeupdate', () => this.tick());
    v.addEventListener('ratechange', () => this.set({ speed: v.playbackRate }));
    v.addEventListener('volumechange', () => this.set({ volume: v.volume, muted: v.muted }));
    v.addEventListener('ended', () => this.onEnded());
    v.addEventListener('loadedmetadata', () => this.onMeta());
    v.addEventListener('error', () => this.onError());
    v.textTracks.addEventListener?.('addtrack', () => this.refreshEmbedded());
  }

  private tick() {
    const v = this.video;
    let buf = 0;
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= v.currentTime) buf = v.buffered.end(i);
    this.setClock({ time: v.currentTime, buffered: buf, duration: isFinite(v.duration) ? v.duration : this.clock.duration });
    const st = this.state;
    if (st.sleepAt && Date.now() >= st.sleepAt) { v.pause(); this.set({ sleepAt: null }); toast('Sleep timer: playback paused'); }
    if (st.introS != null && st.introE != null && v.currentTime >= st.introS && v.currentTime < st.introE - 0.5 && getSettings().playback.autoSkipIntro) {
      v.currentTime = st.introE;
    }
    this.checkPicture();
    const now = Date.now();
    if (now - this.lastSave > 5000) { void this.savePos(false); }
    if (this.lastTick && st.playing) { /* learning tracked in savePos */ }
  }

  private watchFrames() {
    const v = this.video as Any;
    if (!v.requestVideoFrameCallback) return;
    const tok = this.openToken;
    const cb = () => { if (tok !== this.openToken) return; this.frames++; };
    v.requestVideoFrameCallback(cb);
  }

  /** Local video that was started but never moved (no audio track + undecodable picture, e.g. some screen recordings): hand it to the native player. */
  private armStall(token: number) {
    setTimeout(() => {
      if (token !== this.openToken) return;
      const v = this.video, st = this.state, it = st.item;
      if (!it || it.kind !== 'video' || st.live || st.audioOnly || it.source === 'url' || this.noPicChecked) return;
      if (!st.playing || document.hidden || v.seeking || st.error) return;
      if (v.currentTime > 0.3 && v.videoWidth) return;
      this.noPicChecked = true;
      v.pause();
      this.set({ playing: false, buffering: false, error: { code: 'novideo', title: 'This video does not start here', detail: `The built-in web engine could not start this file (some screen recordings and unusual encodes). The native player can usually play it. [ready ${v.readyState}, net ${v.networkState}, size ${v.videoWidth}x${v.videoHeight}, time ${v.currentTime.toFixed(1)}s]` } });
      try { this.onNoPicture?.(it); } catch { /* ignore */ }
    }, 6000);
  }

  /** Audio runs but no video frame was ever presented -> the picture cannot be decoded by the WebView. */
  private checkPicture() {
    const v = this.video as Any, st = this.state, it = st.item;
    if (this.noPicChecked || !it || it.kind !== 'video' || st.audioOnly || st.live || !st.playing || document.hidden) return;
    if (v.currentTime < 2.5 || v.paused || v.seeking) return;
    this.noPicChecked = true;
    const noSize = !v.videoWidth;
    const noFrames = !!v.requestVideoFrameCallback && this.frames === 0;
    if (!noSize && !noFrames) return;
    v.pause();
    this.set({ playing: false, error: { code: 'novideo', title: "Picture can't be decoded here", detail: 'The sound plays but this video\'s picture is not supported by the built-in web engine (often HEVC / 10-bit / HDR). The native player can usually play it.' } });
    try { this.onNoPicture?.(it); } catch { /* ignore */ }
  }

  private abLoop() {
    cancelAnimationFrame(this.abRaf);
    const step = () => {
      const { abA, abB, playing } = this.state;
      if (abA != null && abB != null && abB > abA && this.video.currentTime >= abB) this.video.currentTime = abA;
      if (playing) this.abRaf = requestAnimationFrame(step);
    };
    if (this.state.abA != null) this.abRaf = requestAnimationFrame(step);
  }

  private measureFps() {
    const v = this.video as Any;
    if (!v.requestVideoFrameCallback || this.state.fpsMeasured) return;
    let first: { t: number; f: number } | null = null;
    const cb = (_n: number, md: { mediaTime: number; presentedFrames: number }) => {
      if (!first) first = { t: md.mediaTime, f: md.presentedFrames };
      else if (md.mediaTime - first.t > 1.5 && md.presentedFrames > first.f + 5) {
        const raw = (md.presentedFrames - first.f) / (md.mediaTime - first.t);
        const common = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];
        const best = common.reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a));
        if (Math.abs(best - raw) < 1.5) { this.set({ fps: best, fpsMeasured: true }); return; }
        first = null;
      }
      if (!this.state.fpsMeasured) v.requestVideoFrameCallback(cb);
    };
    v.requestVideoFrameCallback(cb);
  }

  private onMeta() {
    const v = this.video;
    if (this.pendingStart != null && isFinite(v.duration)) {
      v.currentTime = clamp(this.pendingStart, 0, v.duration - 1);
      this.pendingStart = null;
    }
    this.refreshEmbedded();
    if (this.state.srcType === 'file' || this.state.srcType === 'progressive') {
      const at = (v as Any).audioTracks as { length: number; [i: number]: { label: string; language: string; enabled: boolean } } | undefined;
      if (at && at.length > 1) {
        const list: TrackInfo[] = [];
        for (let i = 0; i < at.length; i++) list.push({ id: i, label: at[i].label || `Audio ${i + 1}`, lang: at[i].language });
        this.set({ audioTracks: list, audioTrack: 0 });
      }
    }
    const it = this.state.item;
    if (it && (!it.duration || !it.width) && it.source !== 'url') {
      void db.media.update(it.key, { duration: v.duration || 0, width: v.videoWidth, height: v.videoHeight });
    }
  }

  private onEnded() {
    const st = this.state;
    void this.savePos(true, true);
    if (st.loop === 'one') { this.video.currentTime = 0; void this.video.play(); return; }
    if (st.sleepEnd) { this.set({ sleepEnd: false, ended: true }); toast('Sleep timer: stopped at end'); return; }
    const idx = st.queue.indexOf(st.key ?? '');
    if (getSettings().playback.autoPlayNext || st.loop === 'all') {
      if (idx >= 0 && idx < st.queue.length - 1) { void this.open(st.queue[idx + 1]); return; }
      if (st.loop === 'all' && st.queue.length) { void this.open(st.queue[0]); return; }
    }
    this.set({ ended: true, playing: false });
  }

  private onError() {
    const v = this.video, st = this.state;
    const e = explainMediaError(v.error, st.item?.ext);
    if (v.error?.code === 2 && st.item?.source === 'url' && this.retries < getSettings().streaming.retries) {
      const at = v.currentTime; this.retries++;
      const wait = Math.min(8000, 800 * 2 ** this.retries);
      toast(`Connection lost. Reconnecting (${this.retries}/${getSettings().streaming.retries})…`);
      setTimeout(() => { if (this.video !== v) return; const src = v.src; v.src = src; v.currentTime = at; void v.play().catch(() => 0); }, wait);
      return;
    }
    if ((v.error?.code === 3 || v.error?.code === 4) && st.item?.kind === 'video' && !st.live && st.item.source !== 'url') {
      this.set({ buffering: false, error: { ...e } });
      try { this.onNoPicture?.(st.item); } catch { /* ignore */ }
      return;
    }
    this.set({ error: { ...e, retry: v.error?.code === 2, relink: st.item?.source === 'local' && !st.item.stored && v.error?.code === 4 ? false : false }, buffering: false });
  }

  /* ---------- open / close ---------- */
  async open(key: string, opts: { queue?: string[]; startAt?: number; mode?: 'full' | 'mini' } = {}) {
    const token = ++this.openToken;
    const item = await db.media.get(key);
    if (!item) { toast('Item not found in library'); return; }
    const s = getSettings();
    await this.savePos(true);
    const v = this.makeVideo();
    const queue = opts.queue ?? (this.state.queue.includes(key) ? this.state.queue : [key]);
    const [pv, skip, pos] = await Promise.all([
      s.playback.perVideo ? db.perVideo.get(key) : Promise.resolve(undefined), db.skips.get(key), db.positions.get(key),
    ]);
    this.setClock({ time: 0, duration: item.duration, buffered: 0 });
    this.set({
      ...initial(), key, item, queue, mode: opts.mode ?? 'full', loop: this.state.loop === 'off' ? s.playback.loop : this.state.loop,
      speed: pv?.speed ?? s.playback.defaultSpeed, aspect: pv?.aspect ?? s.playback.aspect, zoom: pv?.zoom ?? 1, rotation: pv?.rotation ?? 0,
      subDelay: pv?.subDelay ?? 0, audioDelay: Math.max(0, pv?.audioDelay ?? 0), volume: s.audio.volume, fps: s.playback.fps,
      sleepAt: this.state.sleepAt, sleepEnd: this.state.sleepEnd, introS: skip?.introS ?? null, introE: skip?.introE ?? null, outroS: skip?.outroS ?? null,
      audioOnly: item.kind === 'audio', vid: this.state.vid + 1, brightness: this.state.brightness,
    });
    this.noPicChecked = false; this.frames = 0; this.watchFrames(); this.armStall(token);
    v.defaultPlaybackRate = this.state.speed; v.playbackRate = this.state.speed; v.volume = clamp(s.audio.volume, 0, 1);
    (v as Any).preservesPitch = true;

    let type: PState['srcType'] = 'file';
    let url = '';
    let headers: Record<string, string> = {};
    if (item.source === 'url') {
      url = item.url!;
      const clean = url.split('?')[0].toLowerCase();
      type = clean.endsWith('.m3u8') || /m3u8/.test(clean) ? 'hls' : clean.endsWith('.mpd') ? 'dash' : 'progressive';
      if (item.authEnc) { try { headers = JSON.parse(await decryptText(item.authEnc)); } catch { toast('Saved credentials could not be decrypted'); } }
    } else if (item.source === 'mediastore' || item.source === 'vault') {
      url = item.url!; type = 'progressive';
    } else {
      const blob = await resolveBlob(item);
      if (token !== this.openToken) return;
      if (!blob) { this.set({ error: { title: 'File not accessible', detail: 'This file was linked but the browser no longer has access. Locate it again to continue.', relink: true } }); return; }
      url = URL.createObjectURL(blob); this.objUrl = url;
    }
    this.set({ srcType: type });
    const sameOrigin = item.source === 'mediastore' || item.source === 'vault'; // served by the app's own WebView, no CORS needed
    const allowFx = type !== 'progressive' || sameOrigin || s.audio.effectsOnStreams;
    if (type === 'progressive' && allowFx && !sameOrigin) v.crossOrigin = 'anonymous';

    this.pendingStart = opts.startAt ?? (s.playback.resume && pos && !pos.completed && pos.position > 5 && (!item.duration || pos.position < item.duration - 8) ? pos.position : null);
    await this.loadSubs(key, pv?.subId);
    if (token !== this.openToken) return;
    try {
      if (type === 'hls') await this.attachHls(v, url, headers);
      else if (type === 'dash') await this.attachDash(v, url, headers);
      else v.src = url;
    } catch (e) { this.set({ error: { title: 'Could not start playback', detail: (e as Error).message } }); return; }
    if (token !== this.openToken) return;

    if (allowFx) { try { this.fx = new AudioFx(v); this.set({ fxOk: true }); this.applyFx(); } catch { this.set({ fxOk: false }); } }
    this.mediaSession();
    void db.media.update(key, { lastPlayed: Date.now(), playCount: item.playCount + 1 });
    if (!(s.security.privateMode && !item.private)) await recordHistory(key, item.private);
    try { await v.play(); } catch { /* autoplay blocked: user presses play */ }
  }

  private async attachHls(v: HTMLVideoElement, url: string, headers: Record<string, string>) {
    const Hls = (await import('hls.js')).default;
    if (!Hls.isSupported()) {
      if (v.canPlayType('application/vnd.apple.mpegurl')) { v.src = url; return; }
      throw new Error('HLS is not supported by this browser engine.');
    }
    const s = getSettings();
    const hls = new Hls({
      maxBufferLength: s.streaming.bufferSeconds, enableWorker: true,
      ...(useNativeHttp() ? { loader: makeNativeLoader(headers) as unknown as typeof Hls.DefaultConfig.loader } : {}),
      xhrSetup: (xhr: XMLHttpRequest) => { for (const [k, val] of Object.entries(headers)) xhr.setRequestHeader(k, val); },
    });
    this.hls = hls;
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      this.set({ levels: hls.levels.map((l: Any, i: number) => ({ id: i, label: l.height ? `${l.height}p` : `${Math.round(l.bitrate / 1000)} kbps` })), level: -1 });
    });
    hls.on(Hls.Events.LEVEL_LOADED, (_e: unknown, d: Any) => { if (d.details?.live) this.set({ live: true }); });
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      this.set({ audioTracks: hls.audioTracks.map((t: Any, i: number) => ({ id: i, label: t.name || `Audio ${i + 1}`, lang: t.lang })), audioTrack: hls.audioTrack });
    });
    hls.on(Hls.Events.ERROR, (_e: unknown, d: Any) => {
      if (!d.fatal) return;
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR && this.retries < s.streaming.retries) {
        this.retries++;
        toast(`Network error. Reconnecting (${this.retries}/${s.streaming.retries})…`);
        setTimeout(() => hls.startLoad(), Math.min(8000, 800 * 2 ** this.retries));
      } else if (d.type === Hls.ErrorTypes.MEDIA_ERROR && this.retries < 3) { this.retries++; hls.recoverMediaError(); }
      else this.set({ buffering: false, error: { title: d.type === Hls.ErrorTypes.NETWORK_ERROR ? 'Stream unreachable' : 'Stream error', detail: `${d.details}. For protected streams check credentials; cross-origin streams need CORS headers.`, retry: true } });
    });
    hls.loadSource(url);
    hls.attachMedia(v);
  }

  private async attachDash(v: HTMLVideoElement, url: string, headers: Record<string, string>) {
    const mod: Any = await import('dashjs');
    const dashjs: Any = mod.default ?? mod;
    const p = dashjs.MediaPlayer().create();
    this.dash = p;
    p.extend('RequestModifier', () => ({
      modifyRequestHeader: (xhr: XMLHttpRequest) => { for (const [k, val] of Object.entries(headers)) xhr.setRequestHeader(k, val); return xhr; },
      modifyRequestURL: (u: string) => u,
    }), true);
    p.updateSettings({ streaming: { buffer: { bufferTimeDefault: getSettings().streaming.bufferSeconds } } });
    p.on('streamInitialized', () => {
      const br: Any[] = p.getBitrateInfoListFor('video') ?? [];
      const at: Any[] = p.getTracksFor('audio') ?? [];
      this.set({
        levels: br.map((b, i) => ({ id: i, label: b.height ? `${b.height}p` : `${Math.round(b.bitrate / 1000)} kbps` })), level: -1,
        audioTracks: at.map((t, i) => ({ id: i, label: t.labels?.[0]?.text || t.lang || `Audio ${i + 1}`, lang: t.lang })), live: !!p.isDynamic(),
      });
    });
    p.on('error', (e: Any) => this.set({ buffering: false, error: { title: 'Stream error', detail: `${e?.error?.message ?? 'DASH playback failed'}. Check URL, credentials and CORS.`, retry: true } }));
    p.initialize(v, url, false);
  }

  retry() {
    const k = this.state.key;
    if (k) void this.open(k, { startAt: this.clock.time });
  }

  close() {
    void this.savePos(true);
    stopBackground();
    setMediaKeys(false);
    this.openToken++;
    this.video.pause();
    this.destroyEngines();
    this.video.removeAttribute('src'); this.video.load();
    const q = this.state.queue, loop = this.state.loop;
    this.set({ ...initial(), queue: q, loop, vid: this.state.vid + 1 });
    this.setClock({ time: 0, duration: 0, buffered: 0 });
  }

  setMode(m: PState['mode']) { if (this.state.key) this.set({ mode: m }); }

  /* ---------- transport ---------- */
  play() { this.fx?.resume(); void this.video.play().catch(() => 0); }
  pause() { this.video.pause(); }
  toggle() { if (this.video.paused || this.video.ended) this.play(); else this.pause(); }
  seek(t: number) {
    const d = this.clock.duration;
    this.video.currentTime = clamp(t, 0, d > 0 ? d : t);
    this.setClock({ time: this.video.currentTime });
  }
  seekBy(d: number) { this.seek(this.video.currentTime + d); }
  stepFrame(dir: 1 | -1) { this.pause(); this.seek(this.video.currentTime + dir / (this.state.fps || 30)); }
  next() {
    const { queue, key, loop } = this.state, i = queue.indexOf(key ?? '');
    if (i >= 0 && i < queue.length - 1) void this.open(queue[i + 1]);
    else if (loop === 'all' && queue.length) void this.open(queue[0]);
    else toast('End of queue');
  }
  prev() {
    const { queue, key } = this.state, i = queue.indexOf(key ?? '');
    if (this.video.currentTime > 3 || i <= 0) this.seek(0); else void this.open(queue[i - 1]);
  }
  setQueue(keys: string[]) { this.set({ queue: keys }); }
  removeFromQueue(k: string) { this.set({ queue: this.state.queue.filter((x) => x !== k) }); }

  setSpeed(n: number) {
    const sp = clamp(Math.round(n * 100) / 100, 0.25, 4);
    this.video.defaultPlaybackRate = sp; this.video.playbackRate = sp; this.set({ speed: sp }); void this.savePV({ speed: sp });
  }
  setVolume(n: number) { this.video.muted = false; this.video.volume = clamp(n, 0, 1); patchSettings({ audio: { volume: this.video.volume } }); }
  toggleMute() { this.video.muted = !this.video.muted; }
  setLoop(l: PState['loop']) { this.set({ loop: l }); }
  cycleLoop() { this.setLoop(this.state.loop === 'off' ? 'one' : this.state.loop === 'one' ? 'all' : 'off'); }
  setAB() {
    const { abA, abB } = this.state, t = this.video.currentTime;
    if (abA == null) this.set({ abA: t });
    else if (abB == null) { this.set({ abB: t > abA ? t : abA + 1 }); this.abLoop(); }
    else this.set({ abA: null, abB: null });
  }
  setAspect(a: AspectMode) { this.set({ aspect: a, zoom: a === 'zoom' ? this.state.zoom : 1 }); void this.savePV({ aspect: a }); }
  setZoom(z: number) { this.set({ zoom: clamp(z, 1, 4) }); }
  rotate() { const r = (this.state.rotation + 90) % 360; this.set({ rotation: r }); void this.savePV({ rotation: r }); }
  setBrightness(b: number) { this.set({ brightness: clamp(b, 0.2, 1.6) }); }
  setLocked(l: boolean) { this.set({ locked: l }); }
  setAudioOnly(a: boolean) { this.set({ audioOnly: a }); }

  setLevel(i: number) {
    if (this.hls) this.hls.currentLevel = i;
    else if (this.dash) {
      this.dash.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: i < 0 } } } });
      if (i >= 0) this.dash.setQualityFor('video', i);
    }
    this.set({ level: i });
  }

  setAudioTrack(i: number) {
    if (this.hls) this.hls.audioTrack = i;
    else if (this.dash) { const t = this.dash.getTracksFor('audio')[i]; if (t) this.dash.setCurrentTrack(t); }
    else {
      const at = (this.video as Any).audioTracks;
      if (at) for (let k = 0; k < at.length; k++) at[k].enabled = k === i;
    }
    this.set({ audioTrack: i });
  }

  /* ---------- subtitles ---------- */
  async loadSubs(key: string, preferred?: string | null) {
    const token = this.openToken;
    await importSidecars(key); // subtitle files found next to the video on the phone
    if (token !== this.openToken) return;
    const rows = await db.subs.where('key').equals(key).toArray();
    const subs: SubInfo[] = rows.map((r) => ({ id: `db:${r.id}`, name: r.name, lang: r.lang }));
    this.set({ subs, subId: null, cues: [], embText: '' });
    const s = getSettings().subtitle;
    const pick = preferred !== undefined ? subs.find((x) => x.id === preferred) : s.enabled ? subs.find((x) => x.lang === s.lang) ?? subs[0] : undefined;
    if (pick) await this.selectSub(pick.id, false);
  }

  private refreshEmbedded() {
    const tracks = Array.from(this.video.textTracks).filter((t) => t.kind === 'subtitles' || t.kind === 'captions');
    this.embTracks = tracks;
    const emb: SubInfo[] = tracks.map((t, i) => ({ id: `emb:${i}`, name: t.label || `Embedded ${i + 1}`, lang: t.language || 'und', embedded: true }));
    const ext = this.state.subs.filter((x) => !x.embedded);
    this.set({ subs: [...ext, ...emb] });
  }

  async selectSub(id: string | null, persist = true) {
    this.embTracks.forEach((t) => { t.mode = 'disabled'; });
    if (!id) { this.set({ subId: null, cues: [], embText: '' }); }
    else if (id.startsWith('emb:')) {
      const t = this.embTracks[Number(id.slice(4))];
      if (t) {
        t.mode = 'hidden';
        t.oncuechange = () => this.set({ embText: Array.from(t.activeCues ?? []).map((c) => (c as VTTCue).text.replace(/<[^>]+>/g, '')).join('\n') });
        const grab = () => { if (t.cues?.length) this.set({ cues: Array.from(t.cues).map((c) => ({ s: c.startTime, e: c.endTime, text: (c as VTTCue).text.replace(/<[^>]+>/g, '') })) }); };
        setTimeout(grab, 600);
      }
      this.set({ subId: id, cues: [], embText: '' });
    } else {
      const row = await db.subs.get(Number(id.slice(3)));
      this.set({ subId: id, cues: row?.cues ?? [], embText: '' });
    }
    if (persist) void this.savePV({ subId: id });
  }

  async addSub(name: string, cues: Cue[], lang: string, origin: 'file' | 'ai' | 'edit' = 'file') {
    const key = this.state.key; if (!key) return;
    const id = await db.subs.add({ key, name, lang, cues, origin });
    this.set({ subs: [...this.state.subs.filter((s) => !s.embedded), { id: `db:${id}`, name, lang }, ...this.state.subs.filter((s) => s.embedded)] });
    await this.selectSub(`db:${id}`);
  }

  setSubDelay(ms: number) { this.set({ subDelay: ms }); void this.savePV({ subDelay: ms }); }
  setAudioDelay(ms: number) { const v = clamp(ms, 0, 2000); this.set({ audioDelay: v }); this.applyFx(); void this.savePV({ audioDelay: v }); }

  /* ---------- audio fx ---------- */
  applyFx() { const a = getSettings().audio; this.fx?.apply(a, this.state.audioDelay); }
  analyser() { return this.fx?.analyser ?? null; }

  /* ---------- misc ---------- */
  setSleep(min: number | 'end' | null) {
    if (min === 'end') this.set({ sleepEnd: true, sleepAt: null });
    else this.set({ sleepEnd: false, sleepAt: min ? Date.now() + min * 60_000 : null });
  }

  async setSkip(p: { introS?: number | null; introE?: number | null; outroS?: number | null }) {
    const key = this.state.key; if (!key) return;
    const cur = (await db.skips.get(key)) ?? { key };
    const next = { ...cur, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? undefined])) };
    await db.skips.put(next);
    this.set({ introS: next.introS ?? null, introE: next.introE ?? null, outroS: next.outroS ?? null });
  }

  private async savePV(p: Record<string, unknown>) {
    const key = this.state.key;
    if (!key || !getSettings().playback.perVideo) return;
    const cur = (await db.perVideo.get(key)) ?? { key };
    await db.perVideo.put({ ...cur, ...p } as Any);
  }

  async capture(): Promise<Blob | null> {
    const v = this.video;
    if (!v.videoWidth) return null;
    const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d')!.drawImage(v, 0, 0);
    try { return await new Promise((r) => c.toBlob(r, 'image/png')); } catch { return null; }
  }

  getStats() {
    const v = this.video, q = v.getVideoPlaybackQuality?.();
    const hl = this.hls?.levels?.[this.hls.currentLevel];
    const it = this.state.item;
    const est = it && it.duration && it.size ? (it.size * 8) / it.duration : 0;
    return {
      resolution: v.videoWidth ? `${v.videoWidth}×${v.videoHeight}` : '—',
      fps: this.state.fpsMeasured ? `${this.state.fps} (measured)` : `${this.state.fps} (assumed)`,
      dropped: q ? `${q.droppedVideoFrames} / ${q.totalVideoFrames}` : 'n/a',
      bitrate: hl?.bitrate ? `${Math.round(hl.bitrate / 1000)} kbps (stream level)` : est ? `${Math.round(est / 1000)} kbps (file average)` : 'n/a',
      bufferAhead: `${Math.max(0, this.clock.buffered - this.clock.time).toFixed(1)} s`,
      engine: this.state.srcType === 'hls' ? 'Web · hls.js' : this.state.srcType === 'dash' ? 'Web · dash.js' : 'Web · HTML5',
    };
  }

  /** Persist resume position, learning time, crash-recovery session. */
  async savePos(force: boolean, completed = false) {
    const st = this.state, it = st.item, v = this.video;
    const now = Date.now();
    if (!it || (!force && now - this.lastSave < 5000)) return;
    const elapsed = this.lastSave ? Math.min(10, (now - this.lastSave) / 1000) : 0;
    this.lastSave = now;
    const dur = isFinite(v.duration) ? v.duration : 0;
    const s = getSettings();
    const priv = s.security.privateMode && !it.private;
    try { localStorage.setItem('hcc.session', JSON.stringify({ key: it.key, t: v.currentTime, queue: st.queue, clean: false })); } catch { /* ignore */ }
    if (st.live || priv) return;
    const done = completed || (dur > 0 && v.currentTime >= dur - 5) ? 1 : 0;
    await db.positions.put({ key: it.key, position: done ? 0 : v.currentTime, duration: dur, updatedAt: now, completed: done as 0 | 1, private: it.private });
    if (st.playing && elapsed > 0) {
      // watch time feeds the Dashboard, independent of Educational mode
      const row = (await db.learning.get(it.key)) ?? { key: it.key, watched: 0, completed: 0 as 0 | 1, lastAt: 0 };
      const pct = dur ? (v.currentTime / dur) * 100 : 0;
      const nowDone = row.completed || (s.edu.enabled && pct >= s.edu.autoCompletePct) ? 1 : 0;
      await db.learning.put({ ...row, watched: row.watched + elapsed, lastAt: now, completed: nowDone });
      if (s.edu.enabled && nowDone && !row.completed) { try { getHccBridge().onLectureCompleted?.(it.key); } catch { /* bridge errors must not break playback */ } }
      const day = todayStr();
      const d = (await db.daily.get(day)) ?? { day, seconds: 0 };
      await db.daily.put({ day, seconds: d.seconds + elapsed });
    }
  }

  private mediaSession() {
    const ms = navigator.mediaSession; const it = this.state.item;
    if (!ms || !it) return;
    ms.metadata = new MediaMetadata({ title: it.name, artist: 'HCC Premium Video Player' });
    const set = (a: MediaSessionAction, f: MediaSessionActionHandler) => { try { ms.setActionHandler(a, f); } catch { /* unsupported */ } };
    set('play', () => this.play()); set('pause', () => this.pause());
    set('previoustrack', () => this.prev()); set('nexttrack', () => this.next());
    set('seekbackward', () => this.seekBy(-10)); set('seekforward', () => this.seekBy(10));
    set('seekto', (d) => { if (d.seekTime != null) this.seek(d.seekTime); });
  }
}

export const player = new Player();
/** A file of the Vault must not keep playing (mini player, lock-screen controls) once the Vault has been left or locked by hand. */
export function closeVaultPlayback(): void { if (player.state.key && player.state.item?.private) player.close(); }
export const usePlayer = () => useSyncExternalStore(player.subscribe, player.getState);
export const useClock = () => useSyncExternalStore(player.subscribeClock, player.getClock);

window.addEventListener('pagehide', () => {
  void player.savePos(true);
  try { const s = JSON.parse(localStorage.getItem('hcc.session') ?? 'null'); if (s) localStorage.setItem('hcc.session', JSON.stringify({ ...s, clean: true })); } catch { /* ignore */ }
});
export { extOf };
