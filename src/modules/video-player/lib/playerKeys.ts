import { player } from '../engine/player';
import { getSettings } from '../settings';
import { getSysVolume, levelsNative, setSysVolume } from './nativeLevel';
import { onBackgroundAction } from './nativePip';
import { currentPath } from './router';
import { toast } from './toast';
import { clamp } from './util';

/** Keyboard, earbud, headset, remote and notification buttons for the web player (video, music and the mini player),
 *  and "headphones unplugged". The native Android player handles its own keys in NativePlayerActivity. */
export type PlayerCommand = 'toggle' | 'play' | 'pause' | 'stop' | 'next' | 'prev' | 'forward' | 'rewind' | 'forward10' | 'back10'
  | 'volUp' | 'volDown' | 'mute' | 'faster' | 'slower' | 'fullscreen';

const MEDIA: Record<string, PlayerCommand> = { MediaPlayPause: 'toggle', MediaPlay: 'play', MediaPause: 'pause', MediaStop: 'stop', MediaTrackNext: 'next', MediaTrackPrevious: 'prev', MediaFastForward: 'forward', MediaRewind: 'rewind' };
const ANYWHERE: Record<string, PlayerCommand> = { ' ': 'toggle', k: 'toggle' };
const ON_PLAYER: Record<string, PlayerCommand> = { ArrowLeft: 'rewind', ArrowRight: 'forward', ArrowUp: 'volUp', ArrowDown: 'volDown', j: 'back10', l: 'forward10', m: 'mute', n: 'next', p: 'prev', '[': 'slower', ']': 'faster', f: 'fullscreen' };
/** Keys that keep working while they are held down. */
const HOLD = new Set<PlayerCommand>(['forward', 'rewind', 'forward10', 'back10', 'volUp', 'volDown']);
const own = (o: Record<string, PlayerCommand>, k: string) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : null);

export function commandFor(key: string, onPlayer: boolean): PlayerCommand | null {
  const k = key.length === 1 ? key.toLowerCase() : key;
  return own(MEDIA, k) ?? own(ANYWHERE, k) ?? (onPlayer ? own(ON_PLAYER, k) : null);
}

export interface KeyHud { text: string; icon?: 'vol' | 'seek'; pct?: number }
/** The video screen shows these in its own bubble; elsewhere (music screen) only the ones with no other sign become a toast. */
function hud(h: KeyHud, elseToast = false) {
  const unhandled = window.dispatchEvent(new CustomEvent('hcc:keyhud', { detail: h, cancelable: true }));
  if (unhandled && elseToast) toast(h.text);
}

let volChain: Promise<unknown> = Promise.resolve();
function nudgeVolume(dir: 1 | -1) {
  const web = () => {
    const v = player.video, nv = clamp((v.muted ? 0 : v.volume) + dir * 0.05, 0, 1);
    player.setVolume(nv);
    hud({ text: `${Math.round(nv * 100)}%`, icon: 'vol', pct: nv }, true);
  };
  if (!levelsNative()) { web(); return; }
  // phone volume, one step at a time (presses are queued so quick repeats do not read a stale value)
  volChain = volChain.then(async () => {
    const cur = await getSysVolume();
    if (cur == null) { web(); return; }
    const nv = clamp(cur + dir / 15, 0, 1);
    await setSysVolume(nv);
    hud({ text: `${Math.round(nv * 100)}%`, icon: 'vol', pct: nv }, true);
  }).catch(() => 0);
}

export function runPlayerCommand(c: PlayerCommand): boolean {
  const st = player.getState();
  if (!st.key) return false;
  const step = getSettings().playback.seekStep;
  const seek = (s: number) => { if (st.live) return; player.seekBy(s); hud({ text: `${s > 0 ? '+' : '−'}${Math.abs(s)}s`, icon: 'seek' }); };
  const state = () => hud({ text: player.video.paused ? 'Paused' : 'Playing' });
  switch (c) {
    case 'toggle': player.toggle(); state(); break;
    case 'play': player.play(); state(); break;
    case 'pause': case 'stop': player.pause(); state(); break;
    case 'next': player.next(); break;
    case 'prev': player.prev(); break;
    case 'forward': seek(step); break;
    case 'rewind': seek(-step); break;
    case 'forward10': seek(10); break;
    case 'back10': seek(-10); break;
    case 'volUp': nudgeVolume(1); break;
    case 'volDown': nudgeVolume(-1); break;
    case 'mute': player.toggleMute(); hud({ text: player.video.muted ? 'Muted' : 'Sound on', icon: 'vol' }, true); break;
    case 'faster': case 'slower': player.setSpeed(st.speed + (c === 'faster' ? 0.25 : -0.25)); hud({ text: `${player.getState().speed}x` }, true); break;
    case 'fullscreen': window.dispatchEvent(new CustomEvent('hcc:keyfs')); break;
  }
  return true;
}

/** Earphones / earbuds / Bluetooth speaker disconnected: stop before the sound comes out of the phone speaker. */
export function pauseForUnplug() {
  if (!getSettings().playback.pauseOnUnplug) return;
  player.pause();
  document.querySelectorAll<HTMLMediaElement>('video, audio').forEach((m) => { if (!m.muted && !m.paused) m.pause(); });
  document.querySelectorAll<HTMLIFrameElement>('iframe[src^="https://www.youtube-nocookie.com/"]').forEach((f) => {
    f.contentWindow?.postMessage('{"event":"command","func":"pauseVideo","args":""}', 'https://www.youtube-nocookie.com');
  });
}

/** Actions coming from Android: notification buttons, earbud / headset / keyboard media keys, headphones unplugged. */
export function handleNativeAction(a: string) {
  if (a === 'noisy') { pauseForUnplug(); return; }
  if (['toggle', 'play', 'pause', 'stop', 'next', 'prev', 'forward', 'rewind'].includes(a)) runPlayerCommand(a as PlayerCommand);
}

const TEXT_FREE = ['range', 'checkbox', 'radio', 'button', 'submit', 'color', 'file'];
function typing(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT') return true;
  return t.tagName === 'INPUT' && !TEXT_FREE.includes((t as HTMLInputElement).type);
}

export function initPlayerKeys(): () => void {
  let tabbing = false; // moving around with Tab: Space must keep pressing the highlighted button
  let spaceTaken = false;
  const pointer = () => { tabbing = false; };
  const down = (e: KeyboardEvent) => {
    if (e.key === 'Tab') { tabbing = true; return; }
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!player.getState().key) return;
    const media = e.key.startsWith('Media');
    // a desktop browser already routes media keys through its Media Session: acting here too would undo it
    if (media && !levelsNative() && 'mediaSession' in navigator) return;
    const t = e.target;
    if (!media && typing(t)) return;
    if (t instanceof HTMLInputElement && t.type === 'range' && e.key.startsWith('Arrow')) return;
    if (e.key === ' ' && tabbing && t instanceof HTMLElement && t.closest('button, a, input, [role="button"]')) return;
    const c = commandFor(e.key, currentPath().split('?')[0] === '/play');
    if (!c) return;
    e.preventDefault();
    if (e.key === ' ') spaceTaken = true;
    if (!e.repeat || HOLD.has(c)) runPlayerCommand(c);
  };
  // Space presses a focused button on key up: swallow that too, or the button would act as well
  const up = (e: KeyboardEvent) => { if (e.key === ' ' && spaceTaken) { spaceTaken = false; e.preventDefault(); } };
  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('pointerdown', pointer, true);
  const off = onBackgroundAction(handleNativeAction);
  return () => {
    window.removeEventListener('keydown', down);
    window.removeEventListener('keyup', up);
    window.removeEventListener('pointerdown', pointer, true);
    off();
  };
}
