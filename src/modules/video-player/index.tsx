import { useEffect, useState } from 'react';
import { loadSettings } from './settings';
import { initAppLock } from './lib/security';
import { initBattery } from './lib/battery';
import { configureRouter } from './lib/router';
import { recoverDownloads } from './lib/downloads';
import { autoScan } from './lib/mediastore';
import { VideoPlayerApp } from './VideoPlayerApp';

export { setHccBridge } from './integration/hccBridge';
export type { HccBridge } from './integration/hccBridge';

/**
 * Mount inside any React app:  <HccVideoPlayerModule routerBase="/video" />
 * Standalone use needs no HCC account; the Dexie DB ("hcc-video-player") is separate from the host app's DB.
 */
export function HccVideoPlayerModule({ routerBase = '' }: { routerBase?: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    configureRouter({ base: routerBase });
    void loadSettings().then(() => { initAppLock(); initBattery(); void recoverDownloads(); void autoScan(); setReady(true); });
  }, [routerBase]);
  if (!ready) return <div className="h-full bg-black" />;
  return <VideoPlayerApp />;
}
