import { useSyncExternalStore } from 'react';
import { getSettings, patchSettings } from '../settings';
import { Capacitor } from '@capacitor/core';
import { checkPin, hashPin } from './crypto';
import { nativeShell } from './mediastore';
import { db } from '../db';
import { safeLock, safeRefresh, safeState } from './vault';
import { vaultBioOff } from './vaultBio';

// Vault: 0 = locked, 1 = section opened with the main PIN, 2 = section opened with the second PIN.
let vaultSection: 0 | 1 | 2 = 0;
let pinRequest: { resolve: (s: 0 | 1 | 2) => void } | null = null;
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
/* ---- second Vault password: opens a separate Vault section; it never opens the app lock or settings ---- */
export const hasPin2 = () => !!getSettings().security.pin2Hash;
export async function setPin2(pin: string) {
  const r = await hashPin(pin);
  patchSettings({ security: { pin2Hash: r.hash, pin2Salt: r.salt } });
}
export async function verifyPin2(pin: string) {
  const s = getSettings().security;
  return s.pin2Hash ? checkPin(pin, s.pin2Salt, s.pin2Hash) : false;
}
/** Which Vault section a PIN opens: 1 (main PIN), 2 (second PIN) or 0 (neither). */
export async function vaultSectionFor(pin: string): Promise<0 | 1 | 2> {
  if (await verifyPin(pin)) return 1;
  if (await verifyPin2(pin)) return 2;
  return 0;
}
/** Second password removed: its files join section 1 so nothing is lost. */
export async function removePin2() {
  patchSettings({ security: { pin2Hash: '', pin2Salt: '' } });
  await db.media.where('private').equals(2).modify({ private: 1 });
  await db.positions.where('private').equals(2).modify({ private: 1 });
  await db.history.where('private').equals(2).modify({ private: 1 });
  await db.images.toCollection().filter((i) => i.vault === 2).modify({ vault: 1 });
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
  void removePin2();
  void vaultBioOff();
  vaultSection = 0; appLocked = false; emit();
}
export const unlockPrivate = (section: 1 | 2 = 1) => { vaultSection = section; emit(); };
export const lockPrivate = () => {
  const a = safeState();
  if (vaultSection || a.unlocked1 || a.unlocked2) safeLock(); // the encrypted Vault keys are wiped from memory too
  if (vaultSection) { vaultSection = 0; emit(); }
};
export const currentVaultSection = () => vaultSection;
export const unlockApp = () => { appLocked = false; emit(); };
export const lockAppNow = () => { if (hasPin()) { appLocked = true; emit(); } };

export function initAppLock() {
  void safeRefresh();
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
  const v = useSyncExternalStore((cb) => { ls.add(cb); return () => ls.delete(cb); }, () => vaultSection | (appLocked ? 4 : 0) | (pinRequest ? 8 : 0));
  const section = (v & 3) as 0 | 1 | 2;
  return { privateUnlocked: section > 0, section, appLocked: !!(v & 4), pinRequest: !!(v & 8) };
}

/** Which Vault section new files go to. Inside the Vault it is the open section; from anywhere else a small PIN box asks, and the PIN decides
 *  the section (main PIN = section 1, second PIN = section 2). Returns 0 when cancelled or when no PIN exists yet. */
export function requestVaultSection(nav: (to: string) => void, toast: (m: string) => void): Promise<0 | 1 | 2> {
  if (!hasPin()) { toast('Create a PIN in the Vault first'); nav('/private'); return Promise.resolve(0); }
  if (vaultSection) return Promise.resolve(vaultSection);
  return new Promise((resolve) => { pinRequest?.resolve(0); pinRequest = { resolve }; emit(); });
}
export function answerVaultRequest(s: 0 | 1 | 2) { const r = pinRequest; pinRequest = null; emit(); r?.resolve(s); }
