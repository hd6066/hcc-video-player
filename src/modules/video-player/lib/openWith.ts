import { Capacitor } from '@capacitor/core';
import { nativeShell } from './mediastore';
import { nativePlayerAvailable } from './nativePlay';
import { toast } from './toast';

/** "Open with HCC Player": another app (file manager, WhatsApp, browser) handed us a video/audio. It plays in the native Media3 player. */
async function check() {
  try {
    const r = await nativeShell.takeOpenIntent();
    if (!r.uri) return;
    if (!(await nativePlayerAvailable())) { toast('The native player is not part of this build, so files from other apps cannot be opened.', 6000); return; }
    const res = await nativeShell.openNative({ uri: r.uri, title: r.name || 'Video', startMs: 0 });
    if (res.error) toast(`Could not play: ${res.error}`, 6000);
  } catch (e) { toast((e as Error).message || 'Could not open the file', 5000); }
}

export function initOpenWith(): () => void {
  if (!Capacitor.isNativePlatform()) return () => undefined;
  const t = setTimeout(() => { void check(); }, 1200);
  const f = () => { void check(); };
  window.addEventListener('hccopenintent', f);
  return () => { clearTimeout(t); window.removeEventListener('hccopenintent', f); };
}
