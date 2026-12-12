import { useEffect, useState } from 'react';
import { Delete, Lock } from 'lucide-react';
import { setPin, verifyPin, hasPin, pinFailed, pinSucceeded, pinLockedForSec, biometricUnlock } from '../lib/security';
import { getSettings } from '../settings';

/** mode "verify" checks the stored PIN; "create" asks twice and stores a PBKDF2 hash. */
export function PinPad({ mode, title, onDone }: { mode?: 'verify' | 'create'; title?: string; onDone: () => void }) {
  const m = mode ?? (hasPin() ? 'verify' : 'create');
  const [pin, setP] = useState('');
  const [first, setFirst] = useState('');
  const [msg, setMsg] = useState('');
  const len = 4;
  const [wait, setWait] = useState(pinLockedForSec());
  useEffect(() => { if (!wait) return; const t = setInterval(() => setWait(pinLockedForSec()), 1000); return () => clearInterval(t); }, [wait]);
  const bio = m === 'verify' && getSettings().security.biometric;
  const tryBio = async () => { if (await biometricUnlock()) onDone(); };
  useEffect(() => { if (bio) void tryBio(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const press = async (d: string) => {
    const next = (pin + d).slice(0, 8);
    setP(next); setMsg('');
  };
  const submit = async () => {
    if (pin.length < len) return setMsg(`Use at least ${len} digits`);
    if (m === 'verify') {
      if (pinLockedForSec() > 0) { setWait(pinLockedForSec()); return; }
      if (await verifyPin(pin)) { pinSucceeded(); onDone(); }
      else { const r = pinFailed(); setP(''); setWait(pinLockedForSec()); setMsg(r.wait ? `Too many wrong tries. Wait ${r.wait}s.` : `Wrong PIN (${Math.max(0, 5 - r.tries)} tries before a delay)`); }
    } else if (!first) { setFirst(pin); setP(''); setMsg('Re-enter PIN to confirm'); }
    else if (first === pin) { await setPin(pin); onDone(); }
    else { setFirst(''); setP(''); setMsg('PINs did not match. Start again.'); }
  };

  return (
    <div className="flex flex-col items-center gap-5 py-8">
      <div className="rounded-full bg-primary/20 p-4 text-secondary"><Lock size={28} /></div>
      <div className="text-base font-semibold">{title ?? (m === 'verify' ? 'Enter PIN' : first ? 'Confirm PIN' : 'Create a PIN')}</div>
      <div className="flex h-4 gap-3">{Array.from({ length: Math.max(len, pin.length) }).map((_, i) => <span key={i} className={`h-3 w-3 rounded-full ${i < pin.length ? 'bg-secondary' : 'bg-surface2'}`} />)}</div>
      <div className="h-4 text-xs text-red-400">{wait > 0 ? `Locked for ${wait}s after wrong PINs` : msg}</div>
      <div className="grid grid-cols-3 gap-3">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} onClick={() => press(d)} className="h-14 w-14 rounded-full bg-surface text-xl active:bg-primary">{d}</button>)}
        <button aria-label="Delete" onClick={() => setP(pin.slice(0, -1))} className="flex h-14 w-14 items-center justify-center rounded-full bg-surface"><Delete size={20} /></button>
        <button onClick={() => press('0')} className="h-14 w-14 rounded-full bg-surface text-xl active:bg-primary">0</button>
        <button onClick={submit} disabled={wait > 0} className="h-14 w-14 rounded-full bg-primary text-sm font-semibold disabled:opacity-40">OK</button>
        {bio && <button onClick={tryBio} className="col-span-3 rounded-full bg-surface py-2 text-sm">Use fingerprint / face</button>}
      </div>
    </div>
  );
}
