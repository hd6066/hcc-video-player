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
export const usePipActive = () => useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => active);

export async function enterNativePip(w: number, h: number): Promise<boolean> {
  try { await P.enterPip({ w: w || 16, h: h || 9 }); return true; } catch { return false; }
}
export function setAutoPip(enabled: boolean, w: number, h: number) {
  if (Capacitor.isNativePlatform()) void P.setAutoPip({ enabled, w: w || 16, h: h || 9 }).catch(() => 0);
}

let bg = false;
export function startBackground(title: string) {
  if (!Capacitor.isNativePlatform()) return;
  bg = true; void P.startBackground({ title }).catch(() => { bg = false; });
}
export function stopBackground() {
  if (!bg || !Capacitor.isNativePlatform()) return;
  bg = false; void P.stopBackground().catch(() => 0);
}
