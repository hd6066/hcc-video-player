import { useSyncExternalStore } from 'react';
import { getSettings, patchSettings } from '../settings';
import { checkPin, hashPin } from './crypto';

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
export function clearPin() {
  patchSettings({ security: { pinHash: '', pinSalt: '', appLock: false } });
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
