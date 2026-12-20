import { useState } from 'react';
import { Film, Image as ImageIcon, PlaySquare, ShieldCheck, X } from 'lucide-react';
import { nav } from '../lib/router';
import { scanDevice } from '../lib/mediastore';
import { toast } from '../lib/toast';

const KEY = 'hcc.welcome.done';
const seen = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return true; } };

/** First-run guide: shown only while the library is empty and it was not dismissed before. Every button does a real action. */
export function Welcome({ empty }: { empty: boolean }) {
  const [hide, setHide] = useState(seen);
  const [busy, setBusy] = useState(false);
  if (hide || !empty) return null;
  const done = () => { try { localStorage.setItem(KEY, '1'); } catch { /* storage unavailable */ } setHide(true); };
  const scan = async () => {
    setBusy(true);
    const r = await scanDevice({ interactive: true });
    setBusy(false);
    if (!r) return toast('Media permission not granted. You can also add files or a folder.');
    toast(`Found ${r.total} files`);
    done();
  };
  const row = (icon: React.ReactNode, title: string, sub: string, on: () => void) => (
    <button onClick={on} className="flex w-full items-center gap-3 rounded-2xl bg-surface2 p-3 text-left active:scale-[.985]">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/20 text-secondary">{icon}</span>
      <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{title}</span><span className="block text-xs text-muted">{sub}</span></span>
    </button>);
  return (
    <div className="card mb-4 p-4">
      <div className="mb-3 flex items-start justify-between"><div><div className="text-lg font-bold">Welcome to HCC Player</div><div className="text-xs text-muted">Start here. Files stay on your phone; nothing is uploaded.</div></div>
        <button aria-label="Close welcome" onClick={done} className="p-1 text-muted"><X size={18} /></button></div>
      <div className="flex flex-col gap-2">
        <button disabled={busy} onClick={scan} className="btn btn-primary w-full"><Film size={16} />{busy ? 'Scanning…' : 'Scan my videos and music'}</button>
        {row(<ImageIcon size={18} />, 'Photos', 'Browse, filter and manage your gallery', () => { done(); nav('/images'); })}
        {row(<PlaySquare size={18} />, 'YouTube link', 'Paste a link and watch inside the app', () => { done(); nav('/youtube'); })}
        {row(<ShieldCheck size={18} />, 'Check this phone', 'Self-test: tells what works on your device', () => { done(); nav('/settings/selftest'); })}
      </div>
    </div>);
}
