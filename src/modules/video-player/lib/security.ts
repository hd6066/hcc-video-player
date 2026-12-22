import { useSyncExternalStore } from 'react';
import { getSettings, patchSettings } from '../settings';
import { Capacitor } from '@capacitor/core';
import { checkPin, hashPin } from './crypto';
import { nativeShell } from './mediastore';

let privateUnlocked = false;
let appLocked = false;
let hiddenAt = 0;
const ls = new Set<() => void>();
const emit = () => ls.forEach((l) => l());

export const hasPin = () => !!getSettings().security.pinHash;

export async function setPin(pin: string) {
  const r = await hashPin(pin);
  patchSettings({ security: { pinHash: r.hash, pinSalt: r.salt } });
}
export async function verifyPin(pin: string) {
  const s = getSettings().security;
  return s.pinHash ? checkPin(pin, s.pinSalt, s.pinHash) : false;
}
/* ---- wrong-PIN lockout: 5 free tries, then 30 s, doubling up to 15 min. Stored locally, so it slows guessing in the app UI;
 *      it cannot stop someone who copies the app data off the device. ---- */
const FAIL_KEY = 'hcc.pinfail';
const readFail = (): { n: number; until: number } => { try { return JSON.parse(localStorage.getItem(FAIL_KEY) ?? '') || { n: 0, until: 0 }; } catch { return { n: 0, until: 0 }; } };
export const pinLockedForSec = () => Math.max(0, Math.ceil((readFail().until - Date.now()) / 1000));
export function pinFailed() {
  const f = readFail(); const n = f.n + 1;
  const wait = n >= 5 ? Math.min(900, 30 * 2 ** (n - 5)) : 0;
  try { localStorage.setItem(FAIL_KEY, JSON.stringify({ n, until: wait ? Date.now() + wait * 1000 : 0 })); } catch { /* ignore */ }
  return { tries: n, wait };
}
export const pinSucceeded = () => { try { localStorage.removeItem(FAIL_KEY); } catch { /* ignore */ } };

/* ---- optional biometric (Android BiometricPrompt via the app's plugin). A UI gate, same trust level as the PIN. ---- */
export const biometricAvailable = async () => { if (!Capacitor.isNativePlatform()) return false; try { return !!(await nativeShell.biometricAvailable()).ok; } catch { return false; } };
export async function biometricUnlock(): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || !getSettings().security.biometric || !hasPin()) return false;
  try { await nativeShell.biometricAuth({ title: 'Unlock HCC Player' }); pinSucceeded(); return true; } catch { return false; }
}

export function clearPin() {
  patchSettings({ security: { pinHash: '', pinSalt: '', appLock: false, biometric: false } });
  privateUnlocked = false; appLocked = false; emit();
}
export const unlockPrivate = () => { privateUnlocked = true; emit(); };
export const lockPrivate = () => { if (privateUnlocked) { privateUnlocked = false; emit(); } };
export const unlockApp = () => { appLocked = false; emit(); };
export const lockAppNow = () => { if (hasPin()) { appLocked = true; emit(); } };

export function initAppLock() {
  appLocked = getSettings().security.appLock && hasPin();
  emit();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      lockPrivate();
    } else if (getSettings().security.appLock && hasPin() && hiddenAt) {
      if (Date.now() - hiddenAt >= getSettings().security.lockAfterMin * 60_000) { appLocked = true; emit(); }
    }
  });
}

export function useSecurity() {
  const v = useSyncExternalStore((cb) => { ls.add(cb); return () => ls.delete(cb); }, () => (privateUnlocked ? 1 : 0) | (appLocked ? 2 : 0));
  return { privateUnlocked: !!(v & 1), appLocked: !!(v & 2) };
}

/** True when files can be put into the Vault (a PIN exists). Adding needs no unlock, because it shows nothing; opening the Vault does. */
export function vaultReady(nav: (to: string) => void, toast: (m: string) => void): boolean {
  if (!hasPin()) { toast('Create a PIN in the Vault first'); nav('/private'); return false; }
  return true;
}
