import { useEffect, useRef, useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import { setPin, verifyPin, verifyPin2, vaultSectionFor, hasPin, hasPin2, pinFailed, pinSucceeded, pinLockedForSec, biometricUnlock } from '../lib/security';
import { getSettings } from '../settings';
import { safeKeysKnown, safeUnlock } from '../lib/vault';
import { bioQuiet, vaultBioKnown, vaultBioUnlock } from '../lib/vaultBio';
import { toast } from '../lib/toast';

/** mode "verify" checks the stored PIN; "create" asks twice and stores a PBKDF2 hash. */
/** vault: the entered PIN may be the main PIN (section 1) or the second PIN (section 2); onDone gets the section.
 *  onSet: create mode stores the new PIN elsewhere (used for the second password); it returns an error text or nothing. */
export function PinPad({ mode, title, onDone, vault, onSet, noBio }: { mode?: 'verify' | 'create'; title?: string; onDone: (section?: 1 | 2) => void; vault?: boolean; onSet?: (pin: string) => Promise<string | void>; noBio?: boolean }) {
  const m = mode ?? (hasPin() ? 'verify' : 'create');
  const [pin, setP] = useState('');
  const [first, setFirst] = useState('');
  const [msg, setMsg] = useState('');
  const len = 4;
  const [wait, setWait] = useState(pinLockedForSec());
  useEffect(() => { if (!wait) return; const t = setInterval(() => setWait(pinLockedForSec()), 1000); return () => clearInterval(t); }, [wait]);
  // the app's fingerprint / face check only says yes or no, which cannot open the encrypted key: once the encrypted Vault
  // is in use it has its own fingerprint unlock (main section only, switched on in Vault settings)
  const [vbio, setVbio] = useState(() => !!vault && !noBio && m === 'verify' && safeKeysKnown() && vaultBioKnown());
  const asking = useRef(false);
  const tryVaultBio = async () => {
    if (asking.current) return;
    asking.current = true;
    const r = await vaultBioUnlock();
    asking.current = false;
    if (r === 'ok') { pinSucceeded(); onDone(1); return; }
    if (r === 'cancel') return;
    if (r === 'noaccess') { setMsg('Allow "All files access" first: the encrypted Vault cannot be read without it.'); return; }
    setVbio(false);
    if (r === 'changed') setMsg('The fingerprints on this phone changed, so fingerprint unlock is off. Type your PIN.');
    else if (r === 'stale') setMsg('The Vault keys changed, so fingerprint unlock is off. Type your PIN.');
    else if (r === 'failed') setMsg('Fingerprint unlock did not work and is off. Type your PIN.');
  };
  useEffect(() => {
    if (!vbio || bioQuiet()) return;
    if (!document.hidden) { void tryVaultBio(); return; }
    // not while the app is off screen: ask when it is back
    const f = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', f); void tryVaultBio(); } };
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, []);
  const bio = m === 'verify' && getSettings().security.biometric && !(vault && safeKeysKnown());
  const tryBio = async () => { if (await biometricUnlock()) onDone(1); };
  useEffect(() => { if (bio) void tryBio(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const press = async (d: string) => {
    const next = (pin + d).slice(0, 8);
    setP(next); setMsg('');
  };
  const submit = async () => {
    if (pin.length < len) return setMsg(`Use at least ${len} digits`);
    if (m === 'verify') {
      if (pinLockedForSec() > 0) { setWait(pinLockedForSec()); return; }
      const sec = vault ? await vaultSectionFor(pin) : (await verifyPin(pin)) ? 1 : 0;
      if (sec) {
        if (vault) {
          const k = await safeUnlock(pin, sec);
          if (k === 'badpin') { setP(''); setMsg('This PIN does not open the encrypted Vault on this phone. Use the PIN you had when you made it.'); return; }
          if (k.startsWith('error:')) toast(`Safe storage problem: ${k.slice(6)}. Older Vault files still open.`, 6000);
        }
        pinSucceeded(); onDone(sec);
      }
      else { const r = pinFailed(); setP(''); setWait(pinLockedForSec()); setMsg(r.wait ? `Too many wrong tries. Wait ${r.wait}s.` : `Wrong PIN (${Math.max(0, 5 - r.tries)} tries before a delay)`); }
    } else if (!first) { setFirst(pin); setP(''); setMsg('Re-enter PIN to confirm'); }
    else if (first === pin) {
      if (onSet) { const err = await onSet(pin); if (err) { setFirst(''); setP(''); setMsg(err); return; } }
      else if (hasPin2() && await verifyPin2(pin)) { setFirst(''); setP(''); setMsg('Choose a different PIN'); return; }
      else {
        if (vault) {
          // a first PIN on a phone that already has an encrypted Vault (reinstall): it must be the PIN that locked that Vault
          const k = await safeUnlock(pin, 1);
          if (k === 'badpin') { setFirst(''); setP(''); setMsg('An encrypted Vault from an earlier install is on this phone. Create the same PIN you used then.'); return; }
        }
        await setPin(pin);
      }
      onDone();
    }
    else { setFirst(''); setP(''); setMsg('PINs did not match. Start again.'); }
  };

  return (
    <div className="pinpad flex flex-col items-center gap-5 py-8">
      <div className="pinpad-head flex flex-col items-center gap-5">
      <div className="rounded-full bg-primary/20 p-4 text-secondary"><Lock size={28} /></div>
      <div className="text-base font-semibold">{title ?? (m === 'verify' ? 'Enter PIN' : first ? 'Confirm PIN' : 'Create a PIN')}</div>
      <div className="flex h-4 gap-3">{Array.from({ length: Math.max(len, pin.length) }).map((_, i) => <span key={i} className={`h-3 w-3 rounded-full ${i < pin.length ? 'bg-secondary' : 'bg-surface2'}`} />)}</div>
      <div className="min-h-4 text-center text-xs text-red-400">{wait > 0 ? `Locked for ${wait}s after wrong PINs` : msg}</div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)} className="h-14 w-14 rounded-full bg-surface text-xl active:bg-primary">{d}</button>)}
        <button aria-label="Delete" onClick={() => setP(pin.slice(0, -1))} className="flex h-14 w-14 items-center justify-center rounded-full bg-surface"><Delete size={20} /></button>
        <button onClick={() => press('0')} className="h-14 w-14 rounded-full bg-surface text-xl active:bg-primary">0</button>
        <button onClick={submit} disabled={wait > 0} className="h-14 w-14 rounded-full bg-primary text-sm font-semibold disabled:opacity-40">OK</button>
        {bio && <button onClick={tryBio} className="col-span-3 rounded-full bg-surface py-2 text-sm">Use fingerprint / face</button>}
        {vbio && <button onClick={tryVaultBio} className="col-span-3 rounded-full bg-surface py-2 text-sm">Use fingerprint</button>}
      </div>
    </div>
  );
}
