import { useState } from 'react';
import { Check, FileArchive, Play } from 'lucide-react';
import { Sheet } from './ui';
import { pickFilesInput, addStoredBlob } from '../lib/files';
import { extractEntry, readZipIndex, type ZipEntry } from '../lib/zip';
import { extOf, fmtSize } from '../lib/util';
import { toast } from '../lib/toast';
import { db } from '../db';
import { player } from '../engine/player';
import { nav } from '../lib/router';

const VIDEO = new Set(['mp4', 'm4v', 'mkv', 'mov', 'webm', 'ts', '3gp', 'mpg', 'mpeg', 'ogv', 'flv', 'avi', 'wmv']);
const AUDIO = new Set(['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus']);
const MIME: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mkv: 'video/x-matroska', mov: 'video/quicktime', webm: 'video/webm', ts: 'video/mp2t', '3gp': 'video/3gpp', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg' };

/** Look inside a ZIP and add chosen videos/audio to the library (copied into app storage, so they also play offline). */
export function ZipSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [zip, setZip] = useState<File | null>(null);
  const [list, setList] = useState<ZipEntry[]>([]);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const choose = async () => {
    const [f] = await pickFilesInput({ multiple: false, accept: '.zip,application/zip,application/x-zip-compressed' });
    if (!f) return;
    setBusy('Reading ZIP…');
    try {
      const idx = (await readZipIndex(f)).filter((e) => !e.dir && (VIDEO.has(extOf(e.name)) || AUDIO.has(extOf(e.name))));
      setZip(f); setList(idx); setPick(new Set());
      if (!idx.length) toast('No video or audio files inside this ZIP');
    } catch (e) { toast((e as Error).message, 5000); } finally { setBusy(''); }
  };
  const total = list.filter((e) => pick.has(e.name)).reduce((t, e) => t + e.size, 0);
  const add = async (play: boolean) => {
    if (!zip) return;
    const chosen = list.filter((e) => pick.has(e.name));
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota && est.usage != null && total > est.quota - est.usage) { toast(`Not enough storage: needs ${fmtSize(total)}`, 5000); return; }
    } catch { /* ignore */ }
    const keys: string[] = [];
    try {
      for (let i = 0; i < chosen.length; i++) {
        const e = chosen[i];
        setBusy(`Adding ${i + 1}/${chosen.length}: ${e.name.split('/').pop()}…`);
        const ext = extOf(e.name);
        const blob = await extractEntry(zip, e, MIME[ext] ?? '');
        const base = e.name.split('/').pop() || e.name;
        const key = `zip:${zip.name}:${zip.size}:${e.name}`;
        await addStoredBlob(key, base, blob, 'local');
        await db.media.update(key, { folder: `ZIP/${zip.name.replace(/\.zip$/i, '')}` });
        keys.push(key);
      }
      toast(`${keys.length} added to the library (ZIP/${zip.name.replace(/\.zip$/i, '')})`, 4000);
      onClose();
      if (play && keys.length) { void player.open(keys[0], { queue: keys, mode: 'full' }); nav('/play'); }
    } catch (e) { toast((e as Error).message || 'Could not extract', 6000); } finally { setBusy(''); }
  };
  return (
    <Sheet open={open} onClose={() => { if (!busy) onClose(); }} title="Videos inside a ZIP" tall>
      <button className="btn btn-ghost mb-3 w-full" disabled={!!busy} onClick={choose}><FileArchive size={16} />{zip ? `Change ZIP (${zip.name})` : 'Choose a ZIP file'}</button>
      {busy && <p className="mb-3 rounded-xl bg-surface2 px-3 py-2 text-xs">{busy}</p>}
      {zip && list.length > 0 && <>
        <div className="mb-2 flex items-center justify-between text-xs text-muted"><span>{list.length} media files</span>
          <button className="chip" onClick={() => setPick(pick.size === list.length ? new Set() : new Set(list.map((e) => e.name)))}>{pick.size === list.length ? 'None' : 'All'}</button></div>
        <div className="mb-3 flex flex-col gap-1.5">{list.map((e) => (
          <button key={e.name} onClick={() => setPick((s) => { const n = new Set(s); if (n.has(e.name)) n.delete(e.name); else n.add(e.name); return n; })} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm ${pick.has(e.name) ? 'bg-primary/30' : 'bg-surface2'}`}>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-white/30">{pick.has(e.name) && <Check size={14} />}</span>
            <span className="min-w-0 flex-1"><span className="block truncate">{e.name.split('/').pop()}</span><span className="block truncate text-[11px] text-muted">{e.name.includes('/') ? e.name.slice(0, e.name.lastIndexOf('/')) + ' · ' : ''}{fmtSize(e.size)}{e.method === 8 ? ' · compressed' : ''}{e.encrypted ? ' · password' : ''}</span></span>
          </button>))}</div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-primary" disabled={!pick.size || !!busy} onClick={() => add(true)}><Play size={16} />Add & play</button>
          <button className="btn btn-ghost" disabled={!pick.size || !!busy} onClick={() => add(false)}>Add {pick.size ? `(${fmtSize(total)})` : ''}</button>
        </div>
        <p className="mt-2 text-xs text-muted">Files are copied out of the ZIP into app storage so they play offline. The ZIP itself is not changed. Password-protected ZIPs are not supported.</p>
      </>}
      {!zip && <p className="text-xs text-muted">Pick a .zip from your phone. The app reads only the file list first, then unpacks just the videos you select.</p>}
    </Sheet>
  );
}
