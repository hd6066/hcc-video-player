import { Capacitor, registerPlugin } from '@capacitor/core';
import { lockSettled, safeRefresh, safeState } from './vault';

/* Fingerprint unlock of the encrypted Vault's main section (HccVaultBioPlugin.java). The key never reaches JavaScript. */
interface BioAnswer { ok: boolean; reason: string }
interface BioPlugin {
  bioStatus(): Promise<{ supported: boolean; on: boolean }>;
  bioEnable(): Promise<BioAnswer>;
  bioUnlock(): Promise<BioAnswer>;
  bioDisable(): Promise<BioAnswer>;
}
const B = registerPlugin<BioPlugin>('HccVaultBio');

const KEY = 'hcc.vbio';
const inBuild = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('HccVaultBio');
const mark = (on: boolean) => { try { if (on) localStorage.setItem(KEY, '1'); else localStorage.removeItem(KEY); } catch { /* the PIN still works */ } };
/** Last known state, for the PIN pad (which cannot wait). */
export const vaultBioKnown = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

export interface BioState { inBuild: boolean; supported: boolean; on: boolean }
export async function vaultBioStatus(): Promise<BioState> {
  if (!inBuild()) return { inBuild: false, supported: false, on: false };
  try { const r = await B.bioStatus(); mark(r.on); return { inBuild: true, supported: r.supported, on: r.on }; }
  catch { return { inBuild: true, supported: false, on: false }; }
}
/** '' when it is on now. */
export async function vaultBioEnable(): Promise<string> {
  try { const r = await B.bioEnable(); mark(r.ok); return r.ok ? '' : r.reason; }
  catch (e) { mark(false); return `failed: ${(e as Error)?.message ?? ''}`; }
}
export async function vaultBioOff(): Promise<void> {
  mark(false);
  if (inBuild()) { try { await B.bioDisable(); } catch { /* nothing was stored */ } }
}
/** 'ok' = the main section is open. Otherwise the reason: cancel, off, changed, stale, noaccess, failed. */
export async function vaultBioUnlock(): Promise<string> {
  if (!inBuild()) return 'off';
  try {
    await lockSettled(); // a lock still under way would wipe the key again
    const r = await B.bioUnlock();
    if (r.ok) {
      await lockSettled(); // the app may have been left while the sheet was up
      await safeRefresh();
      return safeState().unlocked1 ? 'ok' : 'cancel';
    }
    const why = r.reason.startsWith('failed') ? 'failed' : r.reason;
    if (why === 'off' || why === 'changed' || why === 'stale' || why === 'failed') mark(false);
    return why;
  } catch { return 'failed'; }
}

/* After the Lock button (or "Close video") the fingerprint sheet does not jump up by itself. */
let quietUntil = 0;
export const quietBio = () => { quietUntil = Date.now() + 1500; };
export const bioQuiet = () => Date.now() < quietUntil;
