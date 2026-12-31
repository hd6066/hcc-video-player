import { useSyncExternalStore } from 'react';
import { Capacitor } from '@capacitor/core';
import { nativeShell as P } from './mediastore';

/** Android Picture-in-Picture and background playback via the app's own plugin. Web: all no-ops. */
let supported: Promise<boolean> | null = null;
export function nativePipSupported(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(false);
  supported ??= P.pipSupported().then((r) => !!r.ok).catch(() => false);
  return supported;
}

let active = false;
const ls = new Set<() => void>();
let hooked = false;
export function hookPip() {
  if (hooked || !Capacitor.isNativePlatform()) return;
  hooked = true;
  P.addListener('pip', (e) => { active = !!e.active; ls.forEach((l) => l()); }).catch(() => { hooked = false; });
}
export function hookPipActions(on: (a: string) => void) {
  if (!Capacitor.isNativePlatform()) return () => {};
  let h: { remove: () => void } | null = null; let dead = false;
  void (P as unknown as { addListener: (n: string, f: (e: { action: string }) => void) => Promise<{ remove: () => void }> })
    .addListener('pipAction', (e) => on(e.action)).then((x) => { if (dead) x.remove(); else h = x; }).catch(() => 0);
  return () => { dead = true; h?.remove(); };
}
export const usePipActive = () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => active);

export async function enterNativePip(w: number, h: number): Promise<boolean> {
  try { await P.enterPip({ w: w || 16, h: h || 9 }); return true; } catch { return false; }
}
export function setAutoPip(enabled: boolean, w: number, h: number, playing = true) {
  if (Capacitor.isNativePlatform()) void P.setAutoPip({ enabled, w: w || 16, h: h || 9, playing }).catch(() => 0);
}

let keysHeld = false;
let keysOn = false;
/** Earbud / Bluetooth / headset buttons: Android only delivers them to an app that holds a media session. */
export function setMediaKeys(active: boolean, title = '', playing = false) {
  if (!Capacitor.isNativePlatform() || (active && keysHeld) || (!active && !keysOn)) return;
  keysOn = active;
  void P.mediaKeys?.({ active, title, playing })?.catch(() => 0);
}
/** While the native player is on screen it has its own session: the web player's one stays off. */
export function holdMediaKeys(on: boolean) { if (on) setMediaKeys(false); keysHeld = on; }

let bg = false;
export function startBackground(title: string, playing = true) {
  if (!Capacitor.isNativePlatform()) return;
  bg = true; void P.startBackground({ title, playing }).catch(() => { bg = false; });
}
/** Notification buttons (Previous / Play-Pause / Next) -> player. Returns an unsubscribe. */
export function onBackgroundAction(cb: (a: string) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => 0;
  let h: { remove(): Promise<void> } | null = null; let dead = false;
  void P.addListener('bgAction', (e) => cb(e.action)).then((x) => { if (dead) void x.remove(); else h = x; }).catch(() => 0);
  return () => { dead = true; if (h) void h.remove(); };
}
export function stopBackground() {
  if (!bg || !Capacitor.isNativePlatform()) return;
  bg = false; void P.stopBackground().catch(() => 0);
}
