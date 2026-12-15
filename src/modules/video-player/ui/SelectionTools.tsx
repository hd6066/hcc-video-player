import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, FolderPlus } from 'lucide-react';
import { db } from '../db';
import { Sheet } from './ui';
import { toast } from '../lib/toast';
import { fmtSize, fmtTime } from '../lib/util';
import { selectionStats, statsText } from '../lib/selection';
import { usePositions } from './MediaViews';
import type { MediaItem } from '../types';

const Row = ({ k, v }: { k: string; v: string }) => <div className="flex justify-between gap-3 border-b border-white/5 py-2 text-sm"><span className="text-muted">{k}</span><span className="text-right font-medium">{v}</span></div>;
const date = (t: number) => (t ? new Date(t).toLocaleDateString() : '-');

/** Combined information about everything selected. For one file it also lists its path-like details. */
export function SelectionInfo({ open, onClose, items }: { open: boolean; onClose: () => void; items: MediaItem[] }) {
  const pos = usePositions();
  const s = useMemo(() => selectionStats(items, pos), [items, pos]);
  const one = items.length === 1 ? items[0] : null;
  return (
    <Sheet open={open} onClose={onClose} title={one ? 'File information' : `${s.count} files selected`} tall>
      {s.count === 0 ? <p className="text-sm text-muted">Nothing selected.</p> : <>
        <div className="mb-3 grid grid-cols-3 gap-2 text-center">
          {([['Size', fmtSize(s.size)], ['Duration', fmtTime(s.duration)], ['Files', String(s.count)]] as const).map(([k, v]) => <div key={k} className="rounded-2xl bg-surface2 p-2.5"><div className="text-base font-semibold">{v}</div><div className="text-[11px] text-muted">{k}</div></div>)}
        </div>
        {one && <>
          <Row k="Name" v={one.name} /><Row k="Folder" v={one.folder || '-'} /><Row k="Type" v={`${one.ext.toUpperCase()} · ${one.mime || one.kind}`} />
          {one.width > 0 && <Row k="Resolution" v={`${one.width}×${one.height}`} />}<Row k="Modified" v={date(one.lastModified)} /><Row k="Plays" v={String(one.playCount)} />
        </>}
        {!one && <>
          <Row k="Video / Audio" v={`${s.videos} / ${s.audios}`} /><Row k="Folders" v={String(s.folders)} />
          <Row k="Quality" v={s.byRes.map(([k, n]) => `${k} ×${n}`).join(', ')} /><Row k="Formats" v={s.byExt.map(([k, n]) => `${k} ×${n}`).join(', ')} />
          <Row k="Watched / in progress / new" v={`${s.watched} / ${s.inProgress} / ${s.unwatched}`} />
          <Row k="Duplicate copies" v={String(s.duplicates)} /><Row k="Oldest → newest file" v={`${date(s.oldest)} → ${date(s.newest)}`} />
          <Row k="On phone / picked on web" v={`${s.devices} / ${s.web}`} />
          {s.longest && <Row k="Longest" v={`${s.longest.name} (${fmtTime(s.longest.duration)})`} />}
          {s.biggest && <Row k="Biggest" v={`${s.biggest.name} (${fmtSize(s.biggest.size)})`} />}
          {s.unknownDuration > 0 && <p className="mt-2 text-xs text-muted">{s.unknownDuration} file(s) have no known length yet, so the total duration is a minimum.</p>}
        </>}
        <button className="btn btn-ghost mt-3 w-full" onClick={async () => { try { await navigator.clipboard.writeText(statsText(s, fmtSize, fmtTime)); toast('Summary copied'); } catch { toast('Copy is not available here'); } }}><Copy size={16} />Copy summary</button>
      </>}
    </Sheet>
  );
}

/** Add the selected files and/or playlists to a Collection (a folder of your own), or create one. */
export function CollectionPicker({ open, onClose, keys }: { open: boolean; onClose: () => void; keys: string[] }) {
  const cols = useLiveQuery(() => db.collections.toArray(), [], []);
  const [name, setName] = useState('');
  const add = async (id: number, label: string) => {
    const c = await db.collections.get(id); if (!c) return;
    const merged = [...new Set([...c.keys, ...keys])];
    await db.collections.update(id, { keys: merged });
    toast(`${merged.length - c.keys.length} added to "${label}"${keys.length - (merged.length - c.keys.length) ? ` (${keys.length - (merged.length - c.keys.length)} already there)` : ''}`); onClose();
  };
  return (
    <Sheet open={open} onClose={onClose} title="Add to Collection">
      <div className="mb-3 flex gap-2"><input className="input" placeholder="New collection name" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary" onClick={async () => { const n = name.trim(); if (!n) return; const id = await db.collections.add({ name: n, keys: [], playlistIds: [], createdAt: Date.now() }); setName(''); await add(id as number, n); }}><FolderPlus size={16} />Create</button></div>
      {cols.length === 0 && <p className="text-xs text-muted">No collections yet. A collection is your own folder: it can hold videos and playlists. Nothing moves on the phone.</p>}
      {cols.map((c) => <button key={c.id} onClick={() => add(c.id!, c.name)} className="mb-1 flex w-full items-center justify-between rounded-xl bg-surface2 px-3 py-2.5 text-sm">{c.name}<span className="flex items-center gap-1 text-muted">{c.keys.length}</span></button>)}
    </Sheet>
  );
}
