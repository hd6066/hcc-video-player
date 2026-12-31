import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { currentPath, replace } from './router';
import { player } from '../engine/player';
import { toast } from './toast';

const parentOf = (p: string) => { const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); };

/** Android hardware / gesture Back, handled by the app itself so it always goes ONE step back inside the app
 *  (sheet -> page -> parent page -> Home) and only leaves after a second press on Home. */
export function initBackButton(): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let lastHomePress = 0, lastLockPress = 0;
  const handle = App.addListener('backButton', () => {
    // screen controls locked: one accidental Back does nothing, two in a row unlock and go back
    if (currentPath().split('?')[0] === '/play' && player.getState().locked) {
      if (Date.now() - lastLockPress >= 2000) { lastLockPress = Date.now(); toast('Screen is locked. Press back again to leave'); return; }
      lastLockPress = 0;
      player.setLocked(false);
    }
    // a sheet / selection guard entry is on top: popping it closes that sheet (see useBackGuard)
    if ((history.state as { hccGuard?: number } | null)?.hccGuard) { history.back(); return; }
    const path = currentPath();
    if (path === '/') {
      if (Date.now() - lastHomePress < 2000) { void App.exitApp(); return; }
      lastHomePress = Date.now();
      toast('Press back again to exit');
      return;
    }
    const before = location.hash;
    history.back();
    // nothing earlier in history (app opened straight on this page): go to its parent instead of leaving the app
    setTimeout(() => { if (location.hash === before) replace(parentOf(path)); }, 350);
  });
  return () => { void handle.then((h) => h.remove()); };
}
