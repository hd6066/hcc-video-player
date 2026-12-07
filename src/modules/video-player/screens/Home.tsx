import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, FilePlus2, FolderPlus, Globe, Heart, History, ListMusic, Music, PlayCircle, Download, GraduationCap } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen } from '../ui/ui';
import { Thumb, openMedia, usePositions } from '../ui/MediaViews';
import { nav } from '../lib/router';
import { useAddMedia } from './Library';
import { useSettings } from '../settings';
import type { MediaItem } from '../types';
import { autoCheck, type UpdateInfo } from '../lib/update';

function Rail({ title, items, to }: { title: string; items: MediaItem[]; to?: string }) {
  const pos = usePositions();
  if (!items.length) return null;
  return (
    <section className="mb-5">
      <div className="mb-2 flex items-center justify-between px-1"><h2 className="text-sm font-semibold">{title}</h2>{to && <button className="text-xs text-secondary" onClick={() => nav(to)}>See all</button>}</div>
      <div className="flex gap-3 overflow-x-auto pb-1">
        {items.map((m) => {
          const p = pos.get(m.key); const f = p && m.duration ? p.position / m.duration : 0;
          return (
            <button key={m.key} onClick={() => openMedia(m, items.map((x) => x.key))} className="w-40 shrink-0 text-left">
              <div className="relative"><Thumb m={m} className="aspect-video rounded-2xl" />
                {f > 0 && <div className="absolute inset-x-2 bottom-5 h-1 rounded bg-black/60"><div className="h-full rounded bg-secondary" style={{ width: `${f * 100}%` }} /></div>}</div>
              <div className="mt-1.5 truncate text-xs">{m.name}</div>
            </button>);
        })}
      </div>
    </section>
  );
}

export default function Home() {
  const { addFiles, addFolder, prog } = useAddMedia();
  const cfg = useSettings();
  const cont = useLiveQuery(async () => {
    const p = (await db.positions.where('completed').equals(0).and((r) => r.position > 5 && !r.private).toArray()).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
    return (await db.media.bulkGet(p.map((x) => x.key))).filter(Boolean) as MediaItem[];
  }, [], [] as MediaItem[]);
  const recent = useLiveQuery(async () => {
    const h = await db.history.where('private').equals(0).reverse().sortBy('at');
    const keys = [...new Set(h.map((r) => r.key))].slice(0, 12);
    return (await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[];
  }, [], [] as MediaItem[]);
  const favs = useLiveQuery(() => db.media.where('favorite').equals(1).and((m) => !m.private).limit(12).toArray(), [], [] as MediaItem[]);
  const total = useLiveQuery(() => db.media.where('private').equals(0).count(), [], 0);
  const [upd, setUpd] = useState<UpdateInfo | null>(null);
  useEffect(() => { void autoCheck().then(setUpd); }, []);

  const tile = (icon: React.ReactNode, label: string, on: () => void) => (
    <button onClick={on} className="flex flex-col items-center gap-2 rounded-2xl bg-surface p-3 text-xs active:scale-95"><span className="text-secondary">{icon}</span>{label}</button>);

  return (
    <Screen title="HCC Player" noBack>
      <div className="mb-4 grid grid-cols-4 gap-2">
        {tile(<FilePlus2 />, 'Add files', addFiles)}
        {tile(<FolderPlus />, 'Add folder', addFolder)}
        {cfg.admin.features.streaming && tile(<Globe />, 'Network', () => nav('/network'))}
        {tile(<Music />, 'Audio', () => nav('/audio'))}
        {tile(<ListMusic />, 'Playlists', () => nav('/playlists'))}
        {tile(<Heart />, 'Favorites', () => nav('/favorites'))}
        {tile(<History />, 'Recent', () => nav('/recent'))}
        {cfg.admin.features.downloads && tile(<Download />, 'Downloads', () => nav('/downloads'))}
        {cfg.edu.enabled && cfg.admin.features.edu && tile(<GraduationCap />, 'Learning', () => nav('/learning'))}
      </div>
      {upd && <button onClick={() => nav('/settings/update')} className="mb-3 flex w-full items-center justify-between rounded-xl bg-primary/20 px-3 py-2.5 text-left text-sm"><span>New version available (build {upd.build})</span><span className="text-secondary">Update</span></button>}
      {prog && <div className="mb-3 rounded-xl bg-surface p-3 text-xs">Importing {prog.done}/{prog.total} · {prog.current}</div>}
      <Rail title="Continue watching" items={cont} to="/continue" />
      <Rail title="Recently played" items={recent} to="/recent" />
      <Rail title="Favorites" items={favs} to="/favorites" />
      {!cont.length && !recent.length && !favs.length && (
        <Empty icon={<PlayCircle size={48} />} text={total ? 'Pick something from your library to start watching.' : 'Add videos or a folder to build your library. Files stay on your device.'}
          action={<button className="btn btn-primary" onClick={() => nav('/videos')}><Clock size={16} />Open library</button>} />)}
    </Screen>
  );
}
