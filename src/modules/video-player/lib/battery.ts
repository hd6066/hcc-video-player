import { useSyncExternalStore } from 'react';
import { getSettings } from '../settings';

interface Bat extends EventTarget { level: number; charging: boolean }
let low = false;
const ls = new Set<() => void>();

export function initBattery() {
  const nav = navigator as Navigator & { getBattery?: () => Promise<Bat> };
  nav.getBattery?.().then((b) => {
    const upd = () => { const v = b.level <= 0.2 && !b.charging; if (v !== low) { low = v; ls.forEach((l) => l()); } };
    upd();
    b.addEventListener('levelchange', upd); b.addEventListener('chargingchange', upd);
  }).catch(() => 0);
}

/** Battery saver disables thumbnail preview, audio visualizer and compare mode. Auto = on when battery <= 20% and not charging (Battery API, Chromium only). */
export function useBatterySaver(): boolean {
  const l = useSyncExternalStore((cb) => { ls.add(cb); return () => ls.delete(cb); }, () => low);
  const m = getSettings().batterySaver;
  return m === 'on' || (m === 'auto' && l);
}
