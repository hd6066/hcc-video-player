import { useEffect, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Archive, Check, ChevronRight, Film, Folder, FolderPlus, History as HistoryIcon, Image as ImageIcon, KeyRound, LayoutGrid, List as ListIcon, Lock, Music, Pencil, Play, Plus, Search, Settings as SettingsIcon, Shield, ShieldCheck, TriangleAlert, Unlock } from 'lucide-react';
import { db } from '../db';
import { Empty, Row, Screen, Section, Sheet, ToggleRow, Unavailable } from '../ui/ui';
import { PinPad } from '../ui/PinPad';
import { closeVaultPlayback } from '../engine/player';
import { VaultSearch } from './VaultSearch';
import { Thumb } from '../ui/MediaViews';
import { importPicked, pickFiles } from '../lib/files';
import { addImagesToVault, addMediaToVault, encryptPlainVault, exportVaultBackup, flushVaultState, folderNameProblem, renameVaultFolder, importVaultBackup, pendingOriginals, plainVaultFiles, reconcileOriginals, removePendingOriginals, restoreFromSafe, softHidden, takeImagesOut, takeMediaOut, upgradeSoftHidden, vaultRowCount } from '../lib/vaultMove';
import { S, V, isEncFile, safeKeysKnown, safeMerge2, safeRefresh, safeRewrap, safeUnlock, useSafe, vaultNativeAvailable, vaultStatus, vaultWhyNot, vlogClear, vlogRead } from '../lib/vault';
import { hasPin, hasPin2, lockPrivate, removePin2, setPin, setPin2, unlockPrivate, useSecurity, vaultSectionFor, verifyPin, verifyPin2 } from '../lib/security';
import { nav, q, useRoute } from '../lib/router';
import { backupDay, backupStatus, clearSnooze, snoozeBackup } from '../lib/vaultReminder';
import { quietBio, vaultBioEnable, vaultBioOff, vaultBioStatus, type BioState } from '../lib/vaultBio';
import { fmtSize } from '../lib/util';
import { toast } from '../lib/toast';
import { patchSettings, useSettings } from '../settings';
import type { ImageItem, MediaItem } from '../types';

/* The Vault, split in three kinds of screens that all live on the route /private (so the Vault stays unlocked between them):
 *   /private                 dashboard: status, one Add button, 2-column cards
 *   /private?t=video|audio|photo   folders of one kind (open, take out)
 *   /private?t=history       Vault playback history
 *   /private?t=search        one search over the files, notes and bookmarks of the open section
 *   /private?t=settings      every setting, check and explanation, kept off the dashboard */

type VTab = 'video' | 'audio' | 'photo';
type Sec = 1 | 2;
const lastSeg = (f: string) => f.split('/').filter(Boolean).pop() || f;
const group = <T extends { folder: string }>(l: T[]) => {
  const g = new Map<string, T[]>();
  for (const m of l) g.set(m.folder, [...(g.get(m.folder) ?? []), m]);
  return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
};
const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
const sizeOf = (l: { size?: number }[]) => l.reduce((t, m) => t + (m.size || 0), 0);

/** Everything the Vault screens share (queries, status, actions). Called once, in Private. */
function useVault() {
  const sec = useSecurity();
  const cfg = useSettings();
  const section = sec.section;
  const items = useLiveQuery(() => (section ? db.media.where('private').equals(section).toArray() : Promise.resolve([] as MediaItem[])), [section], [] as MediaItem[]);
  const photos = useLiveQuery(async () => (section ? (await db.images.toArray()).filter((i) => i.vault === section) : []), [section], [] as ImageItem[]);
  const hist = useLiveQuery(async () => { if (!section) return []; const ks = new Set((await db.media.where('private').equals(section).primaryKeys()) as string[]); return (await db.history.where('private').above(0).reverse().sortBy('at')).filter((h) => ks.has(h.key)).slice(0, 30); }, [section], []);
  const safe = useSafe();
  const plain = useLiveQuery(async () => { const f = await plainVaultFiles(section); return f.media.length + f.photos.length; }, [section, items.length, photos.length], 0);
  const [realOk, setRealOk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { void safeRefresh(); }, [section]);
  useEffect(() => { void vaultNativeAvailable().then(setRealOk); }, []);
  useEffect(() => { if (section) void vaultNativeAvailable().then((ok) => { if (ok) void reconcileOriginals(section); }); }, [section]);
  // reinstall / cleared data: encrypted files that are in .HCC_Vault but missing from the list come back as soon as their section is open
  useEffect(() => {
    if (!section) return;
    void (async () => {
      try {
        const r = await restoreFromSafe();
        if (r.restored) toast(`${r.restored} file(s) restored from your encrypted Vault folder.${r.withState ? ` Playback positions, history and notes came back for ${r.withState}.` : ''}${r.noDetails ? ` ${r.noDetails} had no saved details and show as "Restored ...".` : ''}`, 8000);
      } catch (e) { toast(`Could not look through the encrypted folder: ${(e as Error).message}`, 6000); }
    })();
  }, [section]);
  const pending = useLiveQuery(() => pendingOriginals(section), [section, items.length, photos.length], 0);
  const soft = useLiveQuery(() => softHidden(section), [section, items.length, photos.length], { media: [] as string[], photos: [] as string[] });
  const keyOpen = section === 1 ? safe.unlocked1 : safe.unlocked2;
  // playback details that changed while the key was closed are written as soon as the Vault is open
  useEffect(() => { if (section && keyOpen) { const t = setTimeout(() => { void flushVaultState(); }, 1500); return () => clearTimeout(t); } }, [section, keyOpen]);
  const act = {
    removePending: async () => { toast(await removePendingOriginals(section), 6000); },
    upgradeSoft: async () => { setBusy(true); try { toast(await upgradeSoftHidden(section as Sec), 9000); } catch (e) { toast((e as Error).message || 'Moving failed', 9000); } setBusy(false); },
    encryptOlder: async () => { setBusy(true); try { toast(await encryptPlainVault(section as Sec), 8000); } catch (e) { toast((e as Error).message || 'Encrypting failed', 8000); } setBusy(false); void safeRefresh(); },
    openKey: async () => {
      const p = prompt('Enter your Vault PIN');
      if (!p) return;
      if ((await vaultSectionFor(p)) !== section) { toast('That PIN does not belong to this section'); return; }
      const r = await safeUnlock(p, section as Sec);
      toast(r === 'ok' || r === 'created' ? 'Safe storage is ready for this section' : r === 'badpin' ? 'This PIN does not open the encrypted Vault on this phone' : `Safe storage problem: ${r}`, 6000);
    },
  };
  return { sec, cfg, section, items, photos, hist, safe, plain, realOk, busy, setBusy, pending, soft, keyOpen, act };
}
type Ctx = ReturnType<typeof useVault>;

export function Private() {
  const c = useVault();
  const route = useRoute();
  const t = route.query.get('t') ?? '';
  const [add, setAdd] = useState<AddMode>('');
  if (!c.cfg.admin.features.privateFolder) return <Screen title="Vault"><Empty text="The Vault is disabled by the administrator." /></Screen>;
  if (!c.sec.privateUnlocked) return <Screen title="Vault" noBack><PinPad vault onDone={(sc) => unlockPrivate(sc ?? 1)} /><p className="mt-4 text-center text-xs text-muted">{hasPin() ? '' : 'Set a PIN to open the Vault. The same PIN also protects app lock and settings.'}</p><RestoreBox /></Screen>;
  const onAdd = () => setAdd('choose');
  const view = t === 'settings' ? <SettingsView c={c} />
    : t === 'history' ? <HistoryView c={c} />
    : t === 'video' || t === 'audio' || t === 'photo' ? <FolderView key={t} c={c} tab={t} onAdd={onAdd} />
    : t === 'search' && c.section ? <VaultSearch section={c.section} items={c.items} photos={c.photos} />
    : <Dashboard c={c} onAdd={onAdd} />;
  return <>{view}<AddFlow c={c} mode={add} setMode={setAdd} /></>;
}

/* ------------------------------ dashboard ------------------------------ */

function Tile({ icon, title, sub, big, onClick, dim, children }: { icon: ReactNode; title: string; sub: string; big?: number | string; onClick: () => void; dim?: boolean; children?: ReactNode }) {
  return (
    <button onClick={onClick} className={`relative flex min-h-[120px] flex-col justify-between overflow-hidden rounded-3xl bg-surface p-3.5 text-left shadow-lg shadow-black/30 ring-1 ring-white/5 transition active:scale-[.97] ${dim ? 'opacity-60' : ''}`}>
      <span className="flex items-start justify-between">
        <span className="grid h-10 w-10 place-items-center rounded-2xl bg-gradient-to-br from-primary/40 to-primary/10 text-secondary ring-1 ring-white/10 [&>svg]:h-5 [&>svg]:w-5">{icon}</span>
        {big !== undefined ? <span className="text-[26px] font-bold leading-none tracking-tight">{big}</span> : <ChevronRight size={18} className="text-muted" />}
      </span>
      {children}
      <span className="mt-3 block min-w-0"><span className="block text-sm font-semibold">{title}</span><span className="block truncate text-xs text-muted">{sub}</span></span>
    </button>
  );
}

function Dashboard({ c, onAdd }: { c: Ctx; onAdd: () => void }) {
  const { items, photos, hist, safe, plain, section, pending, soft, keyOpen, busy, act, cfg, realOk } = c;
  const [backup, setBackup] = useState(false);
  const vids = items.filter((m) => m.kind === 'video'), auds = items.filter((m) => m.kind === 'audio');
  const total = items.length + photos.length;
  const bytes = sizeOf(items) + sizeOf(photos);
  const encrypted = safe.plugin && safe.granted;
  const line = encrypted ? (plain > 0 ? `${plain} older file(s) are not encrypted yet` : 'Encrypted with AES-256 · kept after uninstall') : safe.plugin ? 'Not encrypted yet · turn on Safe storage in Settings' : 'Hidden inside this app';
  const att: { key: string; text: string; go: () => void }[] = [];
  if (pending > 0 && cfg.security.vaultHide) att.push({ key: 'pend', text: `${pending} file(s) are still visible in the Gallery. Tap to ask Android to remove the originals.`, go: () => void act.removePending() });
  if (realOk && cfg.security.vaultHide && soft.media.length + soft.photos.length > 0) att.push({ key: 'soft', text: `${soft.media.length + soft.photos.length} file(s) are hidden only inside the app; their originals are still in the Gallery. Tap to move them into real Vault storage.`, go: () => void act.upgradeSoft() });
  if (encrypted && !keyOpen) att.push({ key: 'key', text: 'The encrypted key of this section is closed. Tap and type your PIN once more so new files can be encrypted.', go: () => void act.openKey() });
  if (encrypted && keyOpen && plain > 0) att.push({ key: 'plain', text: `${plain} older file(s) are not encrypted and would be lost on uninstall. Tap to encrypt them.`, go: () => void act.encryptOlder() });
  const backupReady = safe.plugin && safe.granted && safe.backup;
  const enc = encNames(items, photos);
  const bk = backupStatus(section, enc);
  const [, setSnoozed] = useState(0);
  const thumbs = photos.filter((p) => p.thumb).slice(0, 3);
  return (
    <Screen title="Vault" noBack actions={<div className="flex items-center gap-2"><button className="chip" onClick={() => nav('/private?t=search')}><Search size={14} />Search</button><button className="chip" onClick={() => { quietBio(); closeVaultPlayback(); lockPrivate(); }}><Lock size={14} />Lock</button></div>}>
      <div className="relative mb-3 overflow-hidden rounded-3xl p-4 ring-1 ring-white/10" style={{ background: 'linear-gradient(135deg, rgb(7 143 112 / .55) 0%, rgb(16 40 36) 55%, rgb(28 30 35) 100%)' }}>
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-black/30 text-secondary ring-1 ring-white/10">{encrypted && plain === 0 ? <ShieldCheck size={26} /> : <Shield size={26} />}</span>
          <div className="min-w-0 flex-1"><div className="text-base font-semibold">{section === 2 ? 'Second section' : 'Your Vault'}</div><div className="text-xs text-white/70">{line}</div></div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 text-center">
          {([[String(total), 'Files'], [total ? fmtSize(bytes) : '0 B', 'Size'], [encrypted ? 'AES-256' : 'App only', 'Protection']] as const).map(([n, l]) => <div key={l} className="rounded-2xl bg-black/25 px-1 py-2"><div className="truncate text-sm font-bold">{n}</div><div className="text-[11px] text-white/60">{l}</div></div>)}
        </div>
      </div>
      {att.map((a) => <button key={a.key} disabled={busy} className="mb-2 flex w-full items-start gap-2 rounded-2xl bg-amber-500/15 p-3 text-left text-xs text-amber-100 disabled:opacity-50" onClick={a.go}><TriangleAlert size={15} className="mt-0.5 shrink-0 text-amber-300" /><span>{a.text}</span></button>)}
      {backupReady && bk.due && (
        <div role="region" aria-label="Backup reminder" className="mb-3 rounded-3xl bg-surface p-3.5 shadow-lg shadow-black/30 ring-1 ring-secondary/40">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary/25 text-secondary"><Archive size={20} /></span>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">Back up your Vault</div>
              <div className="text-xs text-muted">{bk.at ? `${pl(bk.missing, 'file')} added since the last backup (${backupDay(bk.at)}).` : `${pl(bk.missing, 'file')} with no backup recorded.`} If this phone is lost or broken, anything not backed up goes with it.</div>
            </div>
          </div>
          <div className="mt-2 flex justify-end gap-2"><button className="chip" onClick={() => { snoozeBackup(section); setSnoozed((n) => n + 1); }}>Later</button><button className="chip chip-on" onClick={() => setBackup(true)}>Back up now</button></div>
        </div>
      )}
      <button className="mb-3 flex w-full items-center gap-3 rounded-3xl bg-gradient-to-r from-primary to-emerald-700 p-3.5 text-left shadow-lg shadow-black/30 transition active:scale-[.98]" onClick={onAdd}>
        <span className="grid h-10 w-10 place-items-center rounded-2xl bg-black/25"><Plus size={22} /></span>
        <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">Add to Vault</span><span className="block text-xs text-white/75">Folders, phone files or the file picker</span></span>
        <ChevronRight size={18} className="text-white/70" />
      </button>
      <div className="grid grid-cols-2 gap-3">
        <Tile icon={<Film />} title="Videos" big={vids.length} sub={vids.length ? `${pl(group(vids).length, 'folder')} · ${fmtSize(sizeOf(vids))}` : 'Empty'} onClick={() => nav('/private?t=video')} />
        <Tile icon={<Music />} title="Audio" big={auds.length} sub={auds.length ? `${pl(group(auds).length, 'folder')} · ${fmtSize(sizeOf(auds))}` : 'Empty'} onClick={() => nav('/private?t=audio')} />
        <Tile icon={<ImageIcon />} title="Photos" big={photos.length} sub={photos.length ? `${pl(group(photos).length, 'album')} · ${fmtSize(sizeOf(photos))}` : 'Empty'} onClick={() => nav('/private?t=photo')}>
          {thumbs.length > 0 && <span className="mt-2 flex gap-1.5">{thumbs.map((p) => <img key={p.key} src={p.thumb} alt="" className="h-9 w-9 rounded-lg bg-surface2 object-cover" />)}</span>}
        </Tile>
        <Tile icon={<HistoryIcon />} title="History" big={hist.length} sub={hist.length ? 'Recently played here' : 'Empty'} onClick={() => nav('/private?t=history')} />
        <Tile icon={<Archive />} title="Backup" sub={backupReady ? (enc.length === 0 ? 'Export or import a copy' : bk.missing ? `${pl(bk.missing, 'file')} not backed up` : `Backed up ${backupDay(bk.at)}`) : safe.plugin && safe.backup ? 'Needs Safe storage' : 'Not in this build'} dim={!backupReady} onClick={() => setBackup(true)} />
        <Tile icon={<SettingsIcon />} title="Settings" sub="PIN, encryption, storage" onClick={() => nav('/private?t=settings')} />
      </div>
      <BackupSheet c={c} open={backup} onClose={() => setBackup(false)} />
    </Screen>
  );
}

const encNames = (items: MediaItem[], photos: ImageItem[]) => [...items, ...photos].map((x) => x.vaultFile).filter((f): f is string => isEncFile(f));

/** Opt-in: a copy of the main section's key, sealed by the phone's secure hardware and released only by a fingerprint. */
function FingerprintRow({ keyOpen }: { keyOpen: boolean }) {
  const [s, setS] = useState<BioState>();
  const [wait, setWait] = useState(false);
  useEffect(() => { void vaultBioStatus().then(setS); }, []);
  const title = 'Unlock with fingerprint';
  if (!s) return <Unavailable title={title} why="Checking…" />;
  if (!s.inBuild) return <Unavailable title={title} why="Not part of this app build." />;
  if (!s.supported) return <Unavailable title={title} why="Needs Android 11 or newer and a saved fingerprint that Android rates as strong (most face unlocks are not)." />;
  if (!s.on && !keyOpen) return <Unavailable title={title} why="Turn on Safe storage, then lock the Vault and type your PIN once." />;
  return <ToggleRow title={title} sub="Opens this Vault without the PIN. Anyone whose fingerprint is saved on this phone can then open it. Your PIN keeps working." checked={s.on} disabled={wait} onChange={async (v) => {
    setWait(true);
    if (v) {
      const why = await vaultBioEnable();
      if (!why) toast('Fingerprint unlock is on.');
      else if (why !== 'cancel') toast(why === 'locked' ? 'Lock the Vault and type your PIN once, then try again.' : `Could not turn it on (${why}).`, 6000);
    } else await vaultBioOff();
    setS(await vaultBioStatus());
    setWait(false);
  }} />;
}

/** Export / Import of the encrypted Vault (the copy keeps working with your PIN; nothing is decrypted). */
function BackupSheet({ c, open, onClose }: { c: Ctx; open: boolean; onClose: () => void }) {
  const { safe, busy, setBusy, items, photos, section } = c;
  const enc = encNames(items, photos);
  const bk = backupStatus(section, enc);
  return (
    <Sheet open={open} onClose={onClose} title="Backup">
      {!safe.plugin ? <p className="text-sm text-muted">Backup needs the encrypted Safe storage, which is not part of this app build.</p>
        : !safe.granted ? (<>
          <p className="mb-3 text-sm text-muted">Backup copies the encrypted Vault. Turn on Safe storage first (Android's "All files access").</p>
          <button className="btn btn-primary w-full" onClick={() => { onClose(); nav('/private?t=settings'); }}>Open Vault settings</button>
        </>)
        : !safe.backup ? <p className="text-sm text-muted">Backup is not part of this app build. Everything else in the Vault works.</p>
        : (<>
          <p className="mb-2 text-xs text-muted">The backup is a folder with your encrypted files and their key file. It opens only with your PIN. Playback positions, history, bookmarks and notes are included as of their last save. Older plain files are not.</p>
          {enc.length > 0 && <p className="mb-2 text-xs font-medium text-secondary">{bk.at ? `Last backup from this app: ${new Date(bk.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}. ${bk.missing ? `${pl(bk.missing, 'file')} not in it.` : 'All files of this section are in it.'}` : 'No backup recorded in this app yet.'}</p>}
          <div className="card divide-y divide-white/5 overflow-hidden">
            <Row icon={<Archive />} title="Export backup to a folder" sub="Copies the encrypted files and their key file into a folder you pick, for example on an SD card, a USB drive or a cloud-synced folder." onClick={async () => {
              if (busy) return;
              setBusy(true);
              try { const m = await exportVaultBackup(); if (m) toast(m, 15000); } catch (e) { toast((e as Error).message || 'Export failed', 9000); }
              setBusy(false); void safeRefresh();
            }} />
            <Row icon={<FolderPlus />} title="Import backup from a folder" sub="Pick the folder HCC_Vault_Backup_... (or the folder around it). Files that are already here are not copied twice." onClick={async () => {
              if (busy) return;
              setBusy(true);
              try {
                const r = await importVaultBackup();
                if (r.cancelled) { /* nothing picked */ }
                else if (!r.ok) toast(r.message, 14000);
                else if (r.keysInstalled) { toast(`${r.message} The Vault locks now. Tap "Restore your earlier Vault" and type the PIN you had when you made the backup.`, 15000); onClose(); closeVaultPlayback(); lockPrivate(); }
                else {
                  const res = await restoreFromSafe();
                  toast(`${r.message}${res.restored ? ` ${res.restored} file(s) are in your Vault now.` : ''}${res.closed ? ` ${res.closed} belong to a section whose key is closed (open it with its PIN).` : ''}`, 12000);
                }
              } catch (e) { toast((e as Error).message || 'Import failed', 9000); }
              setBusy(false); void safeRefresh();
            }} />
          </div>
        </>)}
    </Sheet>
  );
}

/* ------------------------------ folders of one kind ------------------------------ */

function FolderView({ c, tab, onAdd }: { c: Ctx; tab: VTab; onAdd: () => void }) {
  const { items, photos, section } = c;
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [by, setBy] = useState<'name' | 'size' | 'count'>('name');
  const [ren, setRen] = useState<{ folder: string; keys: string[] } | null>(null);
  const [newName, setNewName] = useState('');
  const cur = tab === 'photo' ? [] : items.filter((m) => m.kind === tab);
  const ordered = <T extends { size?: number }>(l: [string, T[]][]) => by === 'name' ? l : [...l].sort((a, b) => (by === 'size' ? sizeOf(b[1]) - sizeOf(a[1]) : b[1].length - a[1].length));
  const folders = ordered(group(cur));
  const albums = ordered(group(photos));
  const label = tab === 'video' ? 'Videos' : tab === 'audio' ? 'Audio' : 'Photos';
  const outFolder = async (f: string, l: MediaItem[]) => { toast(`"${lastSeg(f)}": ${await takeMediaOut(l.map((m) => m.key))}`, 7000); };
  const outAlbum = async (f: string, l: ImageItem[]) => { toast(`"${lastSeg(f)}": ${await takeImagesOut(l.map((i) => i.key))}`, 7000); };
  const n = tab === 'photo' ? photos.length : cur.length;
  const startRename = (folder: string, keys: string[]) => { setRen({ folder, keys }); setNewName(lastSeg(folder)); };
  const taken = ren ? (tab === 'photo' ? albums : folders).some(([f]) => f !== ren.folder && lastSeg(f).toLowerCase() === newName.trim().toLowerCase() && f.split('/').slice(0, -1).join('/') === ren.folder.split('/').slice(0, -1).join('/')) : false;
  const problem = ren ? folderNameProblem(newName) : '';
  const doRename = async () => {
    if (!ren || problem || newName.trim() === lastSeg(ren.folder)) { if (!problem) setRen(null); return; }
    try {
      const r = await renameVaultFolder(tab === 'photo' ? 'images' : 'media', ren.keys, newName);
      toast(`Folder renamed to "${lastSeg(r.folder)}".${r.skipped ? ` ${r.skipped} file(s) that are only hidden inside the app keep the old name.` : ''}`, 6000);
      setRen(null);
    } catch (e) { toast((e as Error).message, 6000); }
  };
  const toggle = <div className="mb-3 flex items-center justify-between gap-2"><div className="flex items-center gap-1.5">{([['name', 'Name'], ['size', 'Size'], ['count', 'Files']] as const).map(([v, l]) => <button key={v} className={`chip ${by === v ? 'chip-on' : ''}`} aria-pressed={by === v} onClick={() => setBy(v)}>{l}</button>)}</div><div className="flex gap-1"><button aria-label="Grid view" className={`rounded-lg p-2 ${view === 'grid' ? 'bg-primary text-white' : 'bg-surface'}`} onClick={() => setView('grid')}><LayoutGrid size={16} /></button><button aria-label="List view" className={`rounded-lg p-2 ${view === 'list' ? 'bg-primary text-white' : 'bg-surface'}`} onClick={() => setView('list')}><ListIcon size={16} /></button></div></div>;
  /* pic: a picture URL (photo albums), the folder's first video (its scene becomes the folder picture) or nothing (audio) */
  const card = (key: string, pic: string | MediaItem | undefined, name: string, subtitle: string, open: () => void, out: () => void, rename: () => void) => view === 'grid' ? (
    <div key={key} className="flex flex-col rounded-3xl bg-surface p-3 shadow-lg shadow-black/30 ring-1 ring-white/5">
      <button className="min-w-0 text-left" onClick={open}>
        {typeof pic === 'object' ? <span className="relative block"><Thumb key={pic.key} m={pic} bare className="h-20 w-full rounded-2xl" /><span className="absolute right-1.5 top-1.5 rounded-lg bg-black/60 p-1 text-secondary"><Folder size={13} /></span></span>
          : pic ? <img src={pic} alt="" className="h-20 w-full rounded-2xl bg-surface2 object-cover" /> : <span className="grid h-20 w-full place-items-center rounded-2xl bg-gradient-to-br from-primary/30 to-primary/5 text-secondary"><Folder size={28} /></span>}
        <span className="mt-2 block truncate text-sm font-medium">{name}</span><span className="block truncate text-xs text-muted">{subtitle}</span>
      </button>
      <div className="mt-2 flex flex-wrap gap-1.5"><button aria-label={`Rename folder ${name}`} className="chip" onClick={rename}><Pencil size={13} />Rename</button><button aria-label={`Move ${name} out of the Vault`} className="chip" onClick={out}><Unlock size={13} />Out</button></div>
    </div>
  ) : (
    <div key={key} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
      <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={open}>
        {typeof pic === 'object' ? <Thumb key={pic.key} m={pic} bare className="h-11 w-11 shrink-0 rounded-xl" />
          : pic ? <img src={pic} alt="" className="h-11 w-11 shrink-0 rounded-xl bg-surface2 object-cover" /> : <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/20 text-secondary"><Folder size={22} /></span>}
        <span className="min-w-0"><span className="block truncate text-sm font-medium">{name}</span><span className="block text-xs text-muted">{subtitle}</span></span>
      </button>
      <button aria-label={`Rename folder ${name}`} className="chip !px-2" onClick={rename}><Pencil size={13} /></button>
      <button aria-label={`Move ${name} out of the Vault`} className="chip" onClick={out}><Unlock size={13} />Out</button>
    </div>
  );
  return (
    <Screen title={label} actions={<button className="chip" onClick={onAdd}><Plus size={14} />Add</button>}>
      {n > 0 && <button className="btn btn-primary mb-3 w-full" onClick={() => nav(tab === 'photo' ? '/images?vault=1' : `/${tab === 'audio' ? 'audio' : 'videos'}?vault=1`)}>{tab === 'photo' ? <ImageIcon size={16} /> : <Play size={16} />}{tab === 'photo' ? `Open Vault photos (${n})` : `Open all Vault ${tab === 'audio' ? 'audio' : 'videos'} (${n}): search, sort, group`}</button>}
      {tab !== 'photo' ? (folders.length === 0 ? <Empty icon={<Lock size={44} />} text={`No ${tab} folders in the Vault yet. Tap "Add".`} /> : <>{toggle}<div className={view === 'grid' ? 'grid grid-cols-2 gap-3' : 'flex flex-col gap-2'}>
        {folders.map(([f, l]) => card(f, tab === 'video' ? l[0] : undefined, lastSeg(f), `${pl(l.length, 'file')} · ${fmtSize(sizeOf(l))}`, () => nav(`/${tab === 'audio' ? 'audio' : 'videos'}?vault=1&f=${q(f)}`), () => { if (confirm(`Move "${lastSeg(f)}" (${l.length} files) out of the Vault? It will show in the library again.`)) void outFolder(f, l); }, () => startRename(f, l.map((m) => m.key))))}
      </div></>)
        : (albums.length === 0 ? <Empty icon={<Lock size={44} />} text='No photo albums in the Vault yet. Tap "Add".' /> : <>{toggle}<div className={view === 'grid' ? 'grid grid-cols-2 gap-3' : 'flex flex-col gap-2'}>
          {albums.map(([f, l]) => card(f, l[0].thumb, lastSeg(f), pl(l.length, 'photo'), () => nav('/images?vault=1'), () => { if (confirm(`Move "${lastSeg(f)}" (${l.length} photos) out of the Vault?`)) void outAlbum(f, l); }, () => startRename(f, l.map((i) => i.key))))}
        </div></>)}
      {section === 2 && <p className="mt-4 text-center text-[11px] text-muted">You are in the second section: only its own files show here.</p>}
      <Sheet open={!!ren} onClose={() => setRen(null)} title="Rename folder">
        <input aria-label="New folder name" autoFocus className="w-full rounded-2xl bg-surface2 px-3 py-3 text-sm outline-none" value={newName} maxLength={60} onChange={(e) => setNewName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void doRename(); }} />
        {problem && <p className="mt-2 text-xs text-amber-200">{problem}</p>}
        {!problem && taken && <p className="mt-2 text-xs text-amber-200">A folder with this name already exists here: the two will be shown as one.</p>}
        <p className="mt-2 text-xs text-muted">Only the name inside the Vault changes, for the {tab === 'photo' ? 'photos' : tab === 'audio' ? 'audio files' : 'videos'} of this folder. If you later move them out, they go to a folder with the new name, or to "HCC Restored" when Android does not allow that name.</p>
        <button className="btn btn-primary mt-3 w-full" disabled={!!problem} onClick={() => void doRename()}>Save name</button>
      </Sheet>
    </Screen>
  );
}

function HistoryView({ c }: { c: Ctx }) {
  const { hist, items } = c;
  return (
    <Screen title="Vault history">
      {hist.length === 0 ? <Empty icon={<HistoryIcon size={44} />} text="Nothing played from the Vault yet." /> : <Section>{hist.map((h) => <Row key={h.id} title={items.find((m) => m.key === h.key)?.name ?? h.key} sub={new Date(h.at).toLocaleString()} />)}</Section>}
      <p className="mt-2 text-xs text-muted">Only plays of Vault files are listed here. They never show in the normal Recently played.</p>
    </Screen>
  );
}

/* ------------------------------ settings (everything that is not daily use) ------------------------------ */

function SettingsView({ c }: { c: Ctx }) {
  const { cfg, section, safe, plain, realOk, busy, keyOpen, act, pending, soft } = c;
  const [p2, setP2] = useState(false);
  const [old2, setOld2] = useState('');
  const [chk, setChk] = useState(false);
  const [chkText, setChkText] = useState('');
  return (
    <Screen title="Vault settings">
      <Section title="Passwords">
        <Row icon={<KeyRound />} title="Main PIN" sub="Change it in Settings > Security (one PIN also protects app lock). The Vault locks when you leave this screen." onClick={() => nav('/settings/security')} right={<ChevronRight size={18} className="text-muted" />} />
        {section === 1 ? <>
          <Row icon={<Lock />} title={cfg.security.pin2Hash ? 'Change second password' : 'Add a second password'} sub={cfg.security.pin2Hash ? 'Opens a separate section. Files here never show there.' : 'A second PIN that opens a different, separate section. Whichever PIN you type decides which section opens.'} onClick={async () => {
            if (cfg.security.pin2Hash) {
              const p = prompt('Enter the current second PIN');
              if (!p) return;
              if (!(await verifyPin2(p))) { toast('Wrong second PIN'); return; }
              setOld2(p);
            } else setOld2('');
            setP2(true);
          }} />
          {cfg.security.pin2Hash && <Row icon={<Unlock />} title="Remove second password" sub="Its files move into this section" onClick={async () => {
            const p = prompt('Enter the second PIN to remove it');
            if (!p) return;
            if (!(await verifyPin2(p))) { toast('Wrong second PIN'); return; }
            if (!confirm('Remove the second password? Everything in the second section moves into this section.')) return;
            const r = await safeMerge2(p); // the encrypted files of that section stay readable: their key joins this section's
            if (r === 'locked') { toast('Open the Vault again with your main PIN, then retry.', 6000); return; }
            if (r === 'noaccess') { toast('Allow "All files access" first (Safe storage), so the encrypted files of that section can be moved into this one.', 7000); return; }
            if (r === 'badpin' || r.startsWith('error:')) { toast(`Could not move the encrypted files of that section (${r}). Nothing was changed.`, 7000); return; }
            await removePin2(); await vaultBioOff(); toast('Second password removed');
          }} />}
        </> : <Row icon={<Lock />} title="Second password" sub="Passwords are managed from the main section: open the Vault with your main PIN." />}
      </Section>
      <Section title="Fingerprint">
        {section !== 1 ? <Unavailable title="Unlock with fingerprint" why="Only the main section can be opened with a fingerprint. This section always needs its password." />
          : <FingerprintRow keyOpen={keyOpen} />}
      </Section>
      {safe.plugin ? <Section title="Safe storage (encrypted, kept after uninstall)">
        {!safe.granted ? (
          <Row icon={<ShieldCheck />} title="Turn on Safe storage" sub={`Vault files get AES-256 encryption and are kept in the hidden folder .HCC_Vault, so they stay on the phone if the app is uninstalled and come back after reinstalling with your PIN. Needs Android's "All files access". Tap, allow it, come back, then open the Vault again with your PIN.${safeKeysKnown() ? ' (It was turned on before: allow it again to open your encrypted files.)' : ''}`} onClick={async () => { try { await S.vaultRequestAccess(); } catch (e) { toast((e as Error).message || 'Could not open the permission page', 7000); } }} />
        ) : (<>
          <Row icon={<ShieldCheck />} title="Safe storage is ON" sub={`${safe.files} encrypted file(s) in ${safe.root}. ${keyOpen ? 'This section\'s key is open.' : 'This section\'s key is closed.'}${safe.serve ? '' : ' This app build cannot show encrypted files in lists (missing part).'}${safe.player ? '' : ' The native player cannot play encrypted files in this build; the normal player is used.'}`} />
          {!keyOpen && <Row icon={<KeyRound />} title="Open the encrypted key now" sub="Type your PIN once more so new files can be encrypted." onClick={() => void act.openKey()} />}
          {plain > 0 && keyOpen && <Row icon={<Shield />} title={`Encrypt ${plain} older file(s)`} sub="These still sit in the app's plain storage (not encrypted, lost on uninstall). Tap to move them into the encrypted folder." onClick={() => void act.encryptOlder()} />}
          <Row icon={<Archive />} title="Backup" sub="Export and Import are on the Backup card of the Vault home screen." onClick={() => nav('/private')} right={<ChevronRight size={18} className="text-muted" />} />
        </>)}
      </Section> : <Section title="Safe storage"><Row icon={<ShieldCheck />} title="Not in this app build" sub="Encrypted storage and backup are not part of this build. Files are kept in the app's own storage." /></Section>}
      <Section title="Gallery">
        {realOk ? <ToggleRow title="Also remove from Gallery" sub="Recommended. Files are copied into this app's private storage and Android asks once to delete the originals, so no other app can see them. Off = only hidden inside this app." checked={cfg.security.vaultHide} onChange={(v) => patchSettings({ security: { vaultHide: v } })} />
          : <Row title="Real removal from the Gallery is not active" sub={vaultWhyNot() || 'Needs the Android app on Android 11 or newer.'} />}
      </Section>
      {safe.plugin && safe.backup && <Section title="Backup reminder">
        <div className="p-4">
          <div className="flex gap-1.5">{([[0, 'Off'], [7, '7 days'], [30, '30 days']] as const).map(([d, l]) => <button key={d} className={`chip ${cfg.security.backupRemindDays === d ? 'chip-on' : ''}`} aria-pressed={cfg.security.backupRemindDays === d} onClick={() => { patchSettings({ security: { backupRemindDays: d } }); clearSnooze(); }}>{l}</button>)}</div>
          <p className="mt-2 text-xs leading-relaxed text-muted">If Vault files have no backup and the last one is older than this (or there is none), a card appears on the Vault home. It is not a phone notification, so nothing about the Vault shows outside the app.</p>
        </div>
      </Section>}
      <Section title="Checks">
        <Row icon={<Shield />} title="Storage check" sub={realOk ? 'Real removal from the Gallery is ready. Tap to see details and the last moves.' : 'Real removal is NOT active. Tap to see why.'} disabled={busy} onClick={async () => {
          const st = await vaultStatus(); await vaultNativeAvailable();
          let stage = ''; try { stage = (await V.vaultCheck({ items: [] })).stage; } catch { stage = '(not available in this build)'; }
          const lines = [
            `Engine: ${realOk ? `ready (Android SDK ${st.sdk}, ${st.freeMB} MB free)` : `NOT active. ${vaultWhyNot() || st.error}`}`,
            `Switch "Also remove from Gallery": ${cfg.security.vaultHide ? 'ON' : 'OFF'}`,
            `Hidden only inside the app (originals still in the Gallery): ${soft.media.length} file(s), ${soft.photos.length} photo(s)`,
            `Waiting for Android's delete dialog: ${pending}`,
            `Last Android delete request: ${stage}`,
            ...(await (async () => { const a = await safeRefresh(); return a.plugin ? [`Safe storage: ${a.granted ? 'ON' : 'OFF (All files access not allowed)'}; ${a.files} encrypted file(s); key files ${a.hasKeys ? 'present' : 'none'}; key open: section 1 ${a.unlocked1 ? 'yes' : 'no'}, section 2 ${a.unlocked2 ? 'yes' : 'no'}; player part ${a.player ? 'yes' : 'no'}; web part ${a.serve ? 'yes' : 'no'}; backup part ${a.backup ? 'yes' : 'no'}`, `Older plain files not yet encrypted: ${plain}`] : ['Safe storage: not in this build']; })()),
            '', 'Last moves:', ...(vlogRead().length ? vlogRead() : ['(none yet)']),
          ];
          setChkText(lines.join('\n')); setChk(true);
        }} />
      </Section>
      <Section title="About the Vault">
        <div className="p-4 text-xs leading-relaxed text-muted">
          {safe.plugin && safe.granted ? `Files added now are encrypted (AES-256) in the hidden folder .HCC_Vault and open only with your PIN. They stay if the app is uninstalled and come back after reinstalling with the same PIN. ${plain > 0 ? `${plain} older file(s) are still plain: encrypt them above. ` : ''}If you forget the PIN, nobody can open them. A short PIN is weak against someone who copies the folder: use 6 to 8 digits. The names of encrypted files are not visible outside this app. `
            : (realOk && cfg.security.vaultHide ? 'Files added from your phone are copied into this app\'s private storage and, once you allow Android to delete the originals, they are gone from the Gallery and from every other app. After that they exist only here: they are not in any backup, and uninstalling the app or clearing its data erases them. Turn on Safe storage above to encrypt them and keep them after uninstall. ' : 'Files are hidden inside this app only: other gallery or file apps can still see the originals' + (realOk ? ' (turn on "Also remove from Gallery" when adding)' : '') + '. ')}
          They vanish from Library, Folders, Home, Search, Photos and Collections and open only after the PIN. Screenshot blocking is not claimed.
        </div>
      </Section>
      <Sheet open={chk} onClose={() => setChk(false)} title="Vault storage check" tall>
        <pre className="whitespace-pre-wrap break-words rounded-2xl bg-surface2 p-3 text-xs text-white/90">{chkText}</pre>
        <div className="mt-3 flex gap-2">
          <button className="btn btn-primary flex-1" onClick={() => { void navigator.clipboard?.writeText(chkText).then(() => toast('Copied'), () => toast('Could not copy')); }}>Copy</button>
          <button className="btn btn-ghost flex-1" onClick={() => { vlogClear(); setChkText(chkText.split('\nLast moves:')[0] + '\nLast moves:\n(cleared)'); }}>Clear log</button>
        </div>
      </Sheet>
      <Sheet open={p2} onClose={() => setP2(false)} title="Second password" tall>
        <PinPad mode="create" title="New second PIN" onSet={async (pin) => {
          if (await verifyPin(pin)) return 'Must differ from your main PIN';
          if (old2) {
            const r = await safeRewrap(2, old2, pin); // re-lock that section's encrypted key with the new PIN
            if (r === 'noaccess') return 'Allow "All files access" first (Safe storage): that section\'s encrypted key must be re-locked.';
            if (r === 'badpin' || r.startsWith('error:')) return `Could not re-lock that section's encrypted key, so the PIN was not changed (${r}).`;
          }
          await setPin2(pin);
        }} onDone={() => { setP2(false); toast('Second password saved. On the Vault PIN screen it opens its own separate section.', 5000); }} />
      </Sheet>
    </Screen>
  );
}

/* ------------------------------ adding files ------------------------------ */

type AddMode = '' | 'choose' | 'folders' | 'files';

function AddFlow({ c, mode, setMode }: { c: Ctx; mode: AddMode; setMode: (m: AddMode) => void }) {
  const { cfg, section, realOk, busy, setBusy } = c;
  const [fq, setFq] = useState('');
  const [pickK, setPickK] = useState<Set<string>>(new Set());
  const [pickF, setPickF] = useState<Set<string>>(new Set());
  const [pickA, setPickA] = useState<Set<string>>(new Set());
  const open = useLiveQuery(async () => (mode === 'folders' || mode === 'files' ? { media: await db.media.where('private').equals(0).toArray(), imgs: (await db.images.toArray()).filter((i) => !i.vault) } : null), [mode], null);
  const tog = (set: Set<string>, fn: (s: Set<string>) => void, k: string) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); fn(n); };
  const doAdd = async () => {
    if (!open) return;
    setBusy(true);
    const mk = open.media.filter((m) => pickF.has(`${m.kind}|${m.folder}`)).map((m) => m.key);
    const ik = open.imgs.filter((i) => pickA.has(i.folder)).map((i) => i.key);
    setMode('');
    const msgs: string[] = [];
    try {
      if (mk.length && section) { const m = await addMediaToVault(mk, section as Sec); if (m) msgs.push(m); }
      if (ik.length && section) { const m = await addImagesToVault(ik, section as Sec); if (m) msgs.push(m); }
    } catch (e) { msgs.push((e as Error).message || 'Moving into the Vault failed'); }
    setBusy(false); setPickF(new Set()); setPickA(new Set());
    if (msgs.length) toast(msgs.join(' '), 9000);
  };
  const addFolders = open ? group(open.media) : [];
  const addAlbums = open ? group(open.imgs) : [];
  const nPick = pickF.size + pickA.size;
  return (<>
    <Sheet open={mode === 'choose'} onClose={() => setMode('')} title="Add to Vault">
      <div className="card divide-y divide-white/5 overflow-hidden">
        <Row icon={<FolderPlus />} title="Add folders to Vault" sub="Tick whole folders of videos, audio or photos" onClick={() => setMode('folders')} />
        <Row icon={<Film />} title="Add files from this phone" sub={realOk ? 'Choose single videos or audio files' : 'Needs real Vault storage (Android 11 or newer)'} disabled={!realOk} onClick={() => { setPickK(new Set()); setFq(''); setMode('files'); }} />
        <Row icon={<Plus />} title="Pick with the file manager" sub={realOk ? 'Copies the files in; the original stays where it was' : 'Adds the files privately (copied into app storage)'} disabled={busy} onClick={async () => {
          setMode('');
          const f = await pickFiles(); if (!f.length) return;
          setBusy(true); const r = await importPicked(f, undefined, { private: section as Sec }); setBusy(false);
          toast(realOk ? `${r.added} copied into the Vault. The ORIGINAL file stays where it was: files chosen through the file picker cannot be deleted by this app. To move a file off the phone use "Add files from this phone" instead.` : `${r.added} added privately (copied into app storage)`, realOk ? 10000 : 4000);
        }} />
      </div>
    </Sheet>
    <Sheet open={mode === 'files'} onClose={() => setMode('')} title="Add files to Vault" tall>
      {!open ? <p className="text-sm text-muted">Loading…</p> : (() => {
        const needle = fq.trim().toLowerCase();
        const all = open.media.filter((m) => m.source === 'mediastore' && (!needle || m.name.toLowerCase().includes(needle) || m.folder.toLowerCase().includes(needle))).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const shown = all.slice(0, 200);
        return <>
          <p className="mb-2 text-xs text-muted">Choose single videos or audio files from your phone. They are copied into the Vault and Android then asks once to delete the originals.</p>
          <input className="mb-2 w-full rounded-xl bg-surface2 px-3 py-2 text-sm outline-none" placeholder="Search by name or folder" value={fq} onChange={(e) => setFq(e.target.value)} />
          {all.length === 0 ? <Empty text="No phone files found. Scan the device first." /> : <Section title={`${all.length} file(s)${all.length > shown.length ? `, showing ${shown.length}: type to narrow` : ''}`}>
            {shown.map((m) => <Row key={m.key} icon={m.kind === 'audio' ? <Music size={18} /> : <Film size={18} />} title={m.name} sub={`${lastSeg(m.folder)} · ${fmtSize(m.size || 0)}`} onClick={() => tog(pickK, setPickK, m.key)} right={<span className={`grid h-6 w-6 place-items-center rounded-md border ${pickK.has(m.key) ? 'border-primary bg-primary' : 'border-white/30'}`}>{pickK.has(m.key) && <Check size={14} />}</span>} />)}
          </Section>}
          <button className="btn btn-primary mt-3 w-full" disabled={!pickK.size || busy} onClick={async () => {
            const ks = [...pickK]; setBusy(true); setMode('');
            try { const m = await addMediaToVault(ks, section as Sec); if (m) toast(m, 9000); } catch (e) { toast((e as Error).message || 'Moving into the Vault failed', 9000); }
            setBusy(false); setPickK(new Set());
          }}><Lock size={16} />{busy ? 'Moving…' : pickK.size ? `Move ${pickK.size} file${pickK.size > 1 ? 's' : ''} to Vault` : 'Select files'}</button>
        </>;
      })()}
    </Sheet>
    <Sheet open={mode === 'folders'} onClose={() => setMode('')} title="Add to Vault" tall>
      {!open ? <p className="text-sm text-muted">Loading…</p> : <>
        <p className="mb-3 text-xs text-muted">Tick whole folders. Everything inside moves to the Vault and disappears from the rest of the app.</p>
        {realOk && <div className="mb-3 rounded-2xl bg-surface2 p-1"><ToggleRow title="Also remove from Gallery" sub="Recommended. Files are copied into this app's private storage and Android asks once to delete the originals, so no other app can see them. Off = only hidden inside this app." checked={cfg.security.vaultHide} onChange={(v) => patchSettings({ security: { vaultHide: v } })} /></div>}
        {addFolders.length === 0 && addAlbums.length === 0 && <Empty text="Nothing to add. Scan or add folders first." />}
        {(['video', 'audio'] as const).map((kd) => { const fl = group(open.media.filter((m) => m.kind === kd)); return fl.length === 0 ? null : (
          <Section key={kd} title={kd === 'video' ? 'Video folders' : 'Audio folders'}>
            {fl.map(([f, l]) => <Row key={f} icon={<Folder size={18} />} title={lastSeg(f)} sub={pl(l.length, 'file')} onClick={() => tog(pickF, setPickF, `${kd}|${f}`)} right={<span className={`grid h-6 w-6 place-items-center rounded-md border ${pickF.has(`${kd}|${f}`) ? 'border-primary bg-primary text-white' : 'border-white/20'}`}>{pickF.has(`${kd}|${f}`) && <Check size={14} />}</span>} />)}
          </Section>); })}
        {addAlbums.length > 0 && <Section title="Photo albums">
          {addAlbums.map(([f, l]) => <Row key={f} icon={<ImageIcon size={18} />} title={lastSeg(f)} sub={pl(l.length, 'photo')} onClick={() => tog(pickA, setPickA, f)} right={<span className={`grid h-6 w-6 place-items-center rounded-md border ${pickA.has(f) ? 'border-primary bg-primary text-white' : 'border-white/20'}`}>{pickA.has(f) && <Check size={14} />}</span>} />)}
        </Section>}
        <button className="btn btn-primary mt-3 w-full" disabled={!nPick || busy} onClick={() => void doAdd()}><Lock size={16} />{busy ? 'Moving…' : nPick ? `Move ${nPick} folder${nPick > 1 ? 's' : ''} to Vault` : 'Select folders'}</button>
      </>}
    </Sheet>
  </>);
}

/* ------------------------------ restore after reinstall (locked screen) ------------------------------ */

export function RestoreBox() {
  const safe = useSafe();
  const rows = useLiveQuery(() => vaultRowCount(), [], 0);
  const [open, setOpen] = useState(false);
  const [pin, setPinText] = useState('');
  const [pin2, setPin2Text] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void safeRefresh(); }, [open]);
  if (!safe.plugin) return null;
  const found = safe.granted && safe.files > 0 && rows === 0;
  const digits = (v: string) => /^\d{4,8}$/.test(v);
  const importBackup = async () => {
    setMsg('');
    setBusy(true);
    try {
      const r = await importVaultBackup();
      if (r.cancelled) return;
      setMsg(r.ok ? `${r.message}${r.keysInstalled || r.copied ? ' Now type the PIN you had when you made the backup.' : ''}` : r.message);
      await safeRefresh();
    } catch (e) { setMsg((e as Error).message || 'Import failed'); }
    finally { setBusy(false); }
  };
  const go = async () => {
    setMsg('');
    if (!digits(pin)) { setMsg('Enter your main Vault PIN (4 to 8 digits).'); return; }
    if (pin2 && !digits(pin2)) { setMsg('The second PIN must be 4 to 8 digits, or leave it empty.'); return; }
    setBusy(true);
    try {
      if (hasPin() && !(await verifyPin(pin)) && (await vaultRowCount()) > 0) { setMsg('This app already has a Vault with files under a different PIN. Use that PIN, or take those files out first.'); return; }
      const r = await S.vaultUnlock({ pin });
      if (!r.ok) { setMsg(r.reason === 'nokeys' ? 'No encrypted Vault was found on this phone.' : 'That PIN does not open the encrypted Vault on this phone.'); return; }
      if (r.section !== 1) { await S.vaultLock(); setMsg('That is a second password. Enter your main Vault PIN here; the second one goes in the second box.'); return; }
      let second = false;
      if (pin2) {
        const r2 = await S.vaultUnlock({ pin: pin2, section: 2, create: false });
        if (!r2.ok) { await S.vaultLock(); setMsg(r2.reason === 'nokeys' ? 'There is no second section in this Vault. Leave the second box empty.' : 'The second PIN does not open the second section. Leave it empty to restore only the main one.'); return; }
        second = true;
      }
      if (!(hasPin() && (await verifyPin(pin)))) await setPin(pin);
      if (second && !(hasPin2() && (await verifyPin2(pin2)))) await setPin2(pin2);
      await safeRefresh();
      const res = await restoreFromSafe();
      toast(res.restored ? `Vault restored: ${res.restored} file(s) are back.${res.closed ? ` ${res.closed} more belong to a second section that stays locked until you add its password.` : ''}` : 'PIN accepted. No files were missing from the list.', 8000);
      setOpen(false);
      unlockPrivate(1);
    } catch (e) { setMsg((e as Error).message || 'Restore failed'); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-6">
      {found
        ? <button className="btn btn-primary w-full" onClick={() => setOpen(true)}><Shield size={16} />Restore your earlier Vault ({safe.files} encrypted file(s) found)</button>
        : <button className="mx-auto block text-xs text-muted underline" onClick={() => setOpen(true)}>Reinstalled the app? Restore your earlier Vault</button>}
      <Sheet open={open} onClose={() => setOpen(false)} title="Restore earlier Vault" tall>
        <div className="space-y-3 text-sm">
          <p className="text-xs text-muted">Your encrypted Vault files stay on the phone in the hidden folder .HCC_Vault even after the app is uninstalled. Allow file access, type the PIN you used, and they come back. Names, folders and favourites return, and so do playback positions, history, bookmarks and notes as of their last save (saved shortly after each change, when you leave the player and when you open the Vault).</p>
          {!safe.granted ? (<>
            <p>Step 1: allow Android's "All files access" for this app, then come back here.</p>
            <button className="btn btn-primary w-full" onClick={async () => { try { await S.vaultRequestAccess(); } catch (e) { setMsg((e as Error).message || 'Could not open the permission page'); } }}>Allow All files access</button>
          </>) : !safe.hasKeys ? (
            <>
              <p>No encrypted Vault was found in {safe.root || '.HCC_Vault'} on this phone.</p>
              <p className="text-xs text-muted">New phone, or you have a folder made with "Export backup to a folder"? Pick that folder: its files and key file are copied here, then you type your old PIN.</p>
              {safe.backup
                ? <button className="btn btn-primary w-full" disabled={busy} onClick={importBackup}>{busy ? 'Working...' : 'Import a backup folder'}</button>
                : <p className="text-xs text-amber-400">Importing a backup folder is not part of this app build.</p>}
            </>
          ) : (<>
            <p>Found {safe.files} encrypted file(s). Step 2: type the PIN.</p>
            <input className="input" type="password" inputMode="numeric" maxLength={8} placeholder="Main Vault PIN" value={pin} onChange={(e) => setPinText(e.target.value.replace(/\D/g, ''))} />
            <input className="input" type="password" inputMode="numeric" maxLength={8} placeholder="Second password (only if you had one)" value={pin2} onChange={(e) => setPin2Text(e.target.value.replace(/\D/g, ''))} />
            <button className="btn btn-primary w-full" disabled={busy || !pin} onClick={go}>{busy ? 'Restoring...' : 'Restore'}</button>
            {safe.backup && <button className="mx-auto block text-xs text-muted underline" disabled={busy} onClick={importBackup}>Have a backup folder with more files? Import it</button>}
          </>)}
          {msg && <p className="text-xs text-amber-400">{msg}</p>}
          <p className="text-xs text-muted">If you forgot the PIN the files cannot be opened by anyone.</p>
        </div>
      </Sheet>
    </div>
  );
}
