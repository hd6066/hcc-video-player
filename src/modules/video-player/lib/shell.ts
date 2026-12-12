import { Capacitor } from '@capacitor/core';

/** Android shell helpers (official Capacitor plugins). On the web these fall back or report unavailable. */
const native = () => Capacitor.isNativePlatform();

export async function lockOrientation(kind: 'landscape' | 'portrait' | 'unlock'): Promise<boolean> {
  try {
    if (native()) {
      const { ScreenOrientation } = await import('@capacitor/screen-orientation');
      if (kind === 'unlock') await ScreenOrientation.unlock();
      else await ScreenOrientation.lock({ orientation: kind });
      return true;
    }
    if (kind === 'unlock') { screen.orientation.unlock(); return true; }
    await document.documentElement.requestFullscreen?.();
    await screen.orientation.lock(kind);
    return true;
  } catch { return false; }
}

export async function currentOrientation(): Promise<'landscape' | 'portrait'> {
  return screen.orientation?.type?.startsWith('landscape') || window.innerWidth > window.innerHeight ? 'landscape' : 'portrait';
}

export async function setImmersive(on: boolean): Promise<void> {
  if (!native()) return;
  try {
    const { nativeShell } = await import('./mediastore');
    await nativeShell.immersive({ on }); // hides status + navigation bars and uses the notch area
    return;
  } catch { /* older build without the method: fall back */ }
  try {
    const { StatusBar } = await import('@capacitor/status-bar');
    if (on) await StatusBar.hide(); else await StatusBar.show();
  } catch { /* plugin missing: ignore */ }
}
