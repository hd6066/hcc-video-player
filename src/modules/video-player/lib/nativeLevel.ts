import { Capacitor } from '@capacitor/core';
import { nativeShell } from './mediastore';

/** Real system volume / screen brightness on Android (0..1). On web, or with an older native build, every call reports unavailable and the caller falls back to the in-player values. */
let ok = Capacitor.isNativePlatform();
const guard = async <T>(f: () => Promise<T>): Promise<T | null> => { if (!ok) return null; try { return await f(); } catch { ok = false; return null; } };

export const levelsNative = () => ok;
export const getSysVolume = () => guard(async () => (await nativeShell.getVolume()).value);
export const setSysVolume = (v: number) => guard(() => nativeShell.setVolume({ value: v }));
export const getSysBrightness = () => guard(async () => (await nativeShell.getBrightness()).value);
export const setSysBrightness = (v: number) => guard(() => nativeShell.setBrightness({ value: v }));
/** Give brightness control back to the system setting (called when the player closes). */
export const resetSysBrightness = () => guard(() => nativeShell.setBrightness({ value: -1 }));
