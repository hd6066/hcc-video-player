import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Play, Clock, FilePlus2, FolderPlus, Globe, Heart, History, ListMusic, Music, PlayCircle, Download, GraduationCap, LayoutDashboard, Folders, FileArchive, Search as SearchIcon, PlaySquare, Image as ImageIcon, Lock } from 'lucide-react';
import { db } from '../db';
import { Empty, Screen } from '../ui/ui';
import { Thumb, openMedia, usePositions } from '../ui/MediaViews';
import { MoreButton, openItemMenu } from '../ui/ItemMenu';
import { leaveSafeMode, useSafeMode, useThumbProgress } from '../lib/mediastore';
import { nav } from '../lib/router';
import { useAddMedia } from './Library';
import { ZipSheet } from '../ui/ZipSheet';
import { Welcome } from '../ui/Welcome';
import { useSettings } from '../settings';
import type { MediaItem } from '../types';
import { fmtSize, fmtTime } from '../lib/util';
import { autoCheck, type UpdateInfo } from '../lib/update';

const fileMenu = (m: MediaItem, queue: string[]) => openItemMenu({
  kind: m.kind === 'audio' ? 'Audio' : 'Video', name: m.name, sub: `${fmtSize(m.size)} · ${m.folder || 'No folder'}`, media: [m.key],
  open: { label: 'Play', run: () => void openMedia(m, queue) },
});

function Rail({ title, items, to }: { title: string; items: MediaItem[]; to?: string }) {
  const pos = usePositions();
  if (!items.length) return null;
  return (
    <section className="mb-6">
      <div className="mb-2.5 flex items-center justify-between px-1"><h2 className="text-[15px] font-bold tracking-tight">{title}</h2>{to && <button className="rounded-full bg-surface px-2.5 py-1 text-[11px] font-medium text-secondary active:scale-95" onClick={() => nav(to)}>See all ›</button>}</div>
      <div className="no-scrollbar -mx-3 flex gap-3 overflow-x-auto px-3 pb-1">
        {items.map((m) => {
          const p = pos.get(m.key); const f = p && m.duration ? p.position / m.duration : 0;
          return (
            <div key={m.key} className="relative w-44 shrink-0">
            <button onClick={() => openMedia(m, items.map((x) => x.key))} className="block w-full text-left transition active:scale-[.97]">
              <div className="relative overflow-hidden rounded-2xl shadow-md shadow-black/40 ring-1 ring-white/5"><Thumb m={m} className="aspect-video w-full" />
                {f > 0 && <div className="absolute inset-x-0 bottom-0 h-1 bg-black/60"><div className="h-full bg-secondary" style={{ width: `${f * 100}%` }} /></div>}</div>
              <div className="mt-2 line-clamp-2 px-0.5 text-[13px] font-medium leading-snug">{m.name}</div>
            </button>
            <MoreButton name={m.name} onClick={() => fileMenu(m, items.map((x) => x.key))} size={15} className="absolute right-1.5 top-1.5 rounded-full bg-black/65 p-1.5 backdrop-blur" />
            </div>);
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
    return ((await db.media.bulkGet(p.map((x) => x.key))).filter(Boolean) as MediaItem[]).filter((m) => !m.private);
  }, [], [] as MediaItem[]);
  const recent = useLiveQuery(async () => {
    const h = await db.history.where('private').equals(0).reverse().sortBy('at');
    const keys = [...new Set(h.map((r) => r.key))].slice(0, 12);
    return ((await db.media.bulkGet(keys)).filter(Boolean) as MediaItem[]).filter((m) => !m.private);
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
    <button onClick={on} className="flex flex-col items-center gap-1.5 rounded-2xl py-1.5 text-[11px] font-medium text-white/90 transition active:scale-90"><span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/35 to-primary/10 text-secondary ring-1 ring-white/5 [&>svg]:h-[22px] [&>svg]:w-[22px]">{icon}</span>{label}</button>);

  return (
    <Screen title="HCC Player" noBack>
      <ZipSheet open={zipOpen} onClose={() => setZipOpen(false)} />
      <Welcome empty={total === 0} />
      {upd && <button onClick={() => nav('/settings/update')} className="mb-3 flex w-full items-center justify-between rounded-xl bg-primary/20 px-3 py-2.5 text-left text-sm"><span>New version available (build {upd.build})</span><span className="text-secondary">Update</span></button>}
      {safeMode && <div className="mb-3 rounded-2xl bg-amber-500/15 px-3 py-2 text-xs text-amber-200">Safe mode: the last start froze, so device scan and thumbnails are paused.<button className="ml-2 rounded-full bg-amber-500/30 px-3 py-1 font-semibold text-white" onClick={() => leaveSafeMode()}>Resume</button></div>}
      {tTotal > 0 && <div className="mb-3 rounded-2xl bg-surface px-3 py-2 text-xs text-muted">Creating video thumbnails… {tDone}/{tTotal}<div className="mt-1.5 h-1 rounded-full bg-surface2"><div className="h-full rounded-full bg-secondary transition-all" style={{ width: `${(tDone / tTotal) * 100}%` }} /></div></div>}
      {resume && rp ? (
        <div className="relative mb-4">
        <button onClick={() => openMedia(resume, cont.map((x) => x.key))} className="card group relative block w-full overflow-hidden text-left transition active:scale-[.985]">
          <Thumb m={resume} bare className="aspect-[16/10] w-full" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/30" />
          <span className="absolute left-3.5 top-3.5 rounded-full bg-secondary px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-black">Continue watching</span>
          <span className="absolute right-3.5 bottom-[58px] flex h-12 w-12 items-center justify-center rounded-full bg-primary shadow-xl shadow-black/50"><Play size={22} className="ml-0.5 fill-white" /></span>
          <div className="absolute inset-x-4 bottom-4 pr-14">
            <div className="line-clamp-2 text-[15px] font-semibold leading-snug drop-shadow">{resume.name}</div>
            <div className="mt-0.5 text-xs text-white/75">{fmtTime(rp.position)}{resume.duration ? ` of ${fmtTime(resume.duration)} · ${fmtTime(Math.max(0, resume.duration - rp.position))} left` : ''}</div>
          </div>
          {resume.duration > 0 && <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/50"><div className="h-full bg-secondary" style={{ width: `${Math.min(100, (rp.position / resume.duration) * 100)}%` }} /></div>}
        </button>
        <MoreButton name={resume.name} onClick={() => fileMenu(resume, cont.map((x) => x.key))} className="absolute right-3 top-3 rounded-full bg-black/65 p-2 backdrop-blur" />
        </div>
      ) : null}
      <button onClick={() => nav('/dashboard')} className="mb-4 flex w-full items-center gap-3 rounded-2xl p-3 text-left active:scale-[0.99]" style={{ background: 'linear-gradient(135deg,#078F70,#0b5e4c)' }}>
        <LayoutDashboard size={22} />
        <div className="min-w-0 flex-1"><div className="text-sm font-semibold">Today: {Math.round(today / 60)} / {cfg.dashboard.goalMin} min</div>
          <div className="mt-1.5 h-1.5 rounded-full bg-black/30"><div className="h-full rounded-full bg-white" style={{ width: `${Math.min(100, (today / (cfg.dashboard.goalMin * 60)) * 100)}%` }} /></div></div>
        <span className="text-xs text-white/80">Dashboard ›</span>
      </button>
      <div className="mb-5 grid grid-cols-4 gap-x-1 gap-y-2">
        {tile(<FilePlus2 />, 'Add files', addFiles)}
        {tile(<FolderPlus />, 'Add folder', addFolder)}
        {tile(<FileArchive />, 'From ZIP', () => setZipOpen(true))}
        {cfg.admin.features.streaming && tile(<Globe />, 'Network', () => nav('/network'))}
        {tile(<Music />, 'Audio', () => nav('/audio'))}
        {tile(<ListMusic />, 'Playlists', () => nav('/playlists'))}
        {tile(<ImageIcon />, 'Photos', () => nav('/images'))}
        {cfg.admin.features.privateFolder && tile(<Lock />, 'Vault', () => nav('/private'))}
        {tile(<PlaySquare />, 'YouTube', () => nav('/youtube'))}
        {tile(<SearchIcon />, 'Search', () => nav('/search'))}
        {tile(<Folders />, 'Collections', () => nav('/collections'))}
        {tile(<Heart />, 'Favorites', () => nav('/favorites'))}
        {tile(<LayoutDashboard />, 'Dashboard', () => nav('/dashboard'))}
        {tile(<History />, 'Recent', () => nav('/recent'))}
        {cfg.admin.features.downloads && tile(<Download />, 'Downloads', () => nav('/downloads'))}
        {cfg.edu.enabled && cfg.admin.features.edu && tile(<GraduationCap />, 'Learning', () => nav('/learning'))}
      </div>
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
