import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Play, Clock, FilePlus2, FolderPlus, Globe, Heart, History, ListMusic, Music, PlayCircle, Download, GraduationCap, LayoutDashboard, Folders, FileArchive } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen } from '../ui/ui';
import { Thumb, openMedia, usePositions } from '../ui/MediaViews';
import { leaveSafeMode, useSafeMode, useThumbProgress } from '../lib/mediastore';
import { nav } from '../lib/router';
import { useAddMedia } from './Library';
import { ZipSheet } from '../ui/ZipSheet';
import { useSettings } from '../settings';
import type { MediaItem } from '../types';
import { fmtSize, fmtTime } from '../lib/util';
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
  const added = useLiveQuery(() => db.media.where('private').equals(0).reverse().sortBy('addedAt').then((l) => l.slice(0, 12)), [], [] as MediaItem[]);
  const stats = useLiveQuery(async () => { const l = await db.media.where('private').equals(0).toArray(); return { v: l.filter((m) => m.kind === 'video').length, a: l.filter((m) => m.kind === 'audio').length, size: l.reduce((t, m) => t + (m.size || 0), 0) }; }, [], { v: 0, a: 0, size: 0 });
  const pos = usePositions();
  const today = useLiveQuery(async () => (await db.daily.get(new Date().toISOString().slice(0, 10)))?.seconds ?? 0, [], 0);
  const [tDone, tTotal] = useThumbProgress();
  const safeMode = useSafeMode();
  const resume = cont[0];
  const rp = resume ? pos.get(resume.key) : undefined;
  const [upd, setUpd] = useState<UpdateInfo | null>(null);
  const [zipOpen, setZipOpen] = useState(false);
  useEffect(() => { void autoCheck().then(setUpd); }, []);

  const tile = (icon: React.ReactNode, label: string, on: () => void) => (
    <button onClick={on} className="flex flex-col items-center gap-2 rounded-2xl bg-surface p-3 text-xs active:scale-95"><span className="text-secondary">{icon}</span>{label}</button>);

  return (
    <Screen title="HCC Player" noBack>
      <ZipSheet open={zipOpen} onClose={() => setZipOpen(false)} />
      <div className="mb-4 grid grid-cols-4 gap-2">
        {tile(<FilePlus2 />, 'Add files', addFiles)}
        {tile(<FolderPlus />, 'Add folder', addFolder)}
        {tile(<FileArchive />, 'From ZIP', () => setZipOpen(true))}
        {cfg.admin.features.streaming && tile(<Globe />, 'Network', () => nav('/network'))}
        {tile(<Music />, 'Audio', () => nav('/audio'))}
        {tile(<ListMusic />, 'Playlists', () => nav('/playlists'))}
        {tile(<Folders />, 'Collections', () => nav('/collections'))}
        {tile(<Heart />, 'Favorites', () => nav('/favorites'))}
        {tile(<LayoutDashboard />, 'Dashboard', () => nav('/dashboard'))}
        {tile(<History />, 'Recent', () => nav('/recent'))}
        {cfg.admin.features.downloads && tile(<Download />, 'Downloads', () => nav('/downloads'))}
        {cfg.edu.enabled && cfg.admin.features.edu && tile(<GraduationCap />, 'Learning', () => nav('/learning'))}
      </div>
      {upd && <button onClick={() => nav('/settings/update')} className="mb-3 flex w-full items-center justify-between rounded-xl bg-primary/20 px-3 py-2.5 text-left text-sm"><span>New version available (build {upd.build})</span><span className="text-secondary">Update</span></button>}
      {safeMode && <div className="mb-3 rounded-2xl bg-amber-500/15 px-3 py-2 text-xs text-amber-200">Safe mode: the last start froze, so device scan and thumbnails are paused.<button className="ml-2 rounded-full bg-amber-500/30 px-3 py-1 font-semibold text-white" onClick={() => leaveSafeMode()}>Resume</button></div>}
      {tTotal > 0 && <div className="mb-3 rounded-2xl bg-surface px-3 py-2 text-xs text-muted">Creating video thumbnails… {tDone}/{tTotal}<div className="mt-1.5 h-1 rounded-full bg-surface2"><div className="h-full rounded-full bg-secondary transition-all" style={{ width: `${(tDone / tTotal) * 100}%` }} /></div></div>}
      <button onClick={() => nav('/dashboard')} className="mb-4 flex w-full items-center gap-3 rounded-2xl p-3 text-left active:scale-[0.99]" style={{ background: 'linear-gradient(135deg,#078F70,#0b5e4c)' }}>
        <LayoutDashboard size={22} />
        <div className="min-w-0 flex-1"><div className="text-sm font-semibold">Today: {Math.round(today / 60)} / {cfg.dashboard.goalMin} min</div>
          <div className="mt-1.5 h-1.5 rounded-full bg-black/30"><div className="h-full rounded-full bg-white" style={{ width: `${Math.min(100, (today / (cfg.dashboard.goalMin * 60)) * 100)}%` }} /></div></div>
        <span className="text-xs text-white/80">Dashboard ›</span>
      </button>
      {resume && rp && (
        <button onClick={() => openMedia(resume, cont.map((x) => x.key))} className="mb-4 flex w-full items-center gap-3 rounded-2xl bg-surface p-2.5 text-left active:scale-[0.99]">
          <div className="relative w-32 shrink-0"><Thumb m={resume} className="aspect-video rounded-xl" /><span className="absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-black/60 p-2"><Play size={18} /></span></span></div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary">Resume</div>
            <div className="truncate text-sm font-medium">{resume.name}</div>
            <div className="text-xs text-muted">{fmtTime(rp.position)}{resume.duration ? ` of ${fmtTime(resume.duration)}` : ''}</div>
            {resume.duration > 0 && <div className="mt-1.5 h-1 rounded bg-white/10"><div className="h-full rounded bg-secondary" style={{ width: `${Math.min(100, (rp.position / resume.duration) * 100)}%` }} /></div>}
          </div>
        </button>)}
      {total > 0 && <div className="mb-4 flex gap-2 text-xs"><span className="chip">{stats.v} videos</span><span className="chip">{stats.a} songs</span><span className="chip">{fmtSize(stats.size)}</span></div>}
      {prog && <div className="mb-3 rounded-xl bg-surface p-3 text-xs">Importing {prog.done}/{prog.total} · {prog.current}</div>}
      <Rail title="Continue watching" items={cont} to="/continue" />
      <Rail title="Recently played" items={recent} to="/recent" />
      <Rail title="Favorites" items={favs} to="/favorites" />
      <Rail title="Recently added" items={added} to="/videos" />
      {!cont.length && !recent.length && !favs.length && !added.length && (
        <Empty icon={<PlayCircle size={48} />} text={total ? 'Pick something from your library to start watching.' : 'Add videos or a folder to build your library. Files stay on your device.'}
          action={<button className="btn btn-primary" onClick={() => nav('/videos')}><Clock size={16} />Open library</button>} />)}
    </Screen>
  );
}
