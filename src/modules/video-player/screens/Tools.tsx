import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Pause, Play, Plus, Trash2, Lock, Unlock, Shield, Activity, Folder, Film, Music, Image as ImageIcon, LayoutGrid, List as ListIcon, Check } from 'lucide-react';
import { db } from '../db';
import { Empty, Progress, Row, Screen, Section, Sheet, Toggle, ToggleRow } from '../ui/ui';
import { openMedia } from '../ui/MediaViews';
import { PinPad } from '../ui/PinPad';
import { addDownload, deleteDownload, pauseDownload, resumeDownload, usedBytes } from '../lib/downloads';
import { addUrlItem, importPicked, pickFiles, removeMedia, resolveBlob } from '../lib/files';
import { addImagesToVault, addMediaToVault, encryptPlainVault, exportVaultBackup, importVaultBackup, pendingOriginals, plainVaultFiles, reconcileOriginals, removePendingOriginals, restoreFromSafe, softHidden, takeImagesOut, takeMediaOut, upgradeSoftHidden, vaultRowCount } from '../lib/vaultMove';
import { S, V, safeKeysKnown, safeMerge2, safeRefresh, safeRewrap, safeUnlock, useSafe, vaultNativeAvailable, vaultStatus, vaultWhyNot, vlogClear, vlogRead } from '../lib/vault';
import { encryptText } from '../lib/crypto';
import { isYouTubeUrl } from '../lib/youtube';
import { q } from '../lib/router';
import { diagnoseNetwork, type DiagLine } from '../lib/net';
import { sniffCodecs, codecPlayable } from '../lib/probe';
import { fmtSize, fmtTime, fmtWatched, fileNameFromUrl } from '../lib/util';
import { hasPin, hasPin2, lockPrivate, removePin2, setPin, setPin2, unlockPrivate, useSecurity, vaultSectionFor, verifyPin, verifyPin2 } from '../lib/security';
import { nav, useRoute } from '../lib/router';
import { toast } from '../lib/toast';
import { patchSettings, useSettings } from '../settings';
import { player } from '../engine/player';
import { useBatterySaver } from '../lib/battery';
import type { ImageItem, MediaItem } from '../types';

export function Downloads() {
  const rows = useLiveQuery(() => db.downloads.orderBy('id').reverse().toArray(), [], []);
  const [url, setUrl] = useState('');
  const [ok, setOk] = useState(false);
  const [used, setUsed] = useState(0);
  const cfg = useSettings();
  useEffect(() => { void usedBytes().then(setUsed); }, [rows]);
  if (!cfg.admin.features.downloads) return <Screen title="Downloads"><Empty text="Downloads are disabled by the administrator." /></Screen>;
  return (
    <Screen title="Downloads" noBack>
      <Section title="New download">
        <div className="space-y-2 p-3">
          <input className="input" placeholder="https://… direct video/audio file link" value={url} onChange={(e) => setUrl(e.target.value)} />
          <label className="flex items-start gap-2 text-xs text-muted"><input type="checkbox" className="mt-0.5" checked={ok} onChange={(e) => setOk(e.target.checked)} />I have permission to download this content. DRM or access restrictions are never bypassed.</label>
          <button className="btn btn-primary w-full" disabled={!ok || !url.trim()} onClick={async () => { try { await addDownload(url.trim()); setUrl(''); setOk(false); } catch (e) { toast((e as Error).message, 5000); } }}><Download size={16} />Add to queue</button>
        </div>
      </Section>
      <p className="mb-3 px-1 text-xs text-muted">Stored in app storage: {fmtSize(used)}{cfg.admin.storageLimitMB ? ` of ${cfg.admin.storageLimitMB} MB limit` : ''}. Servers must allow CORS and (for pause/resume) Range requests.</p>
      {rows.length === 0 ? <Empty text="No downloads." /> : rows.map((d) => (
        <div key={d.id} className="mb-2 rounded-2xl bg-surface p-3">
          <div className="mb-1 flex items-center gap-2"><div className="min-w-0 flex-1 truncate text-sm">{d.name}</div>
            <span className="text-[11px] uppercase text-muted">{d.status}</span></div>
          {d.status !== 'done' && <Progress value={d.total ? d.received / d.total : 0} />}
          <div className="mt-1 flex items-center justify-between text-xs text-muted">
            <span>{fmtSize(d.received)}{d.total ? ` / ${fmtSize(d.total)}` : ''}</span>
            <div className="flex gap-2">
              {d.status === 'downloading' && <button aria-label="Pause" onClick={() => pauseDownload(d.id!)}><Pause size={18} /></button>}
              {(d.status === 'paused' || d.status === 'error') && <button aria-label="Resume" onClick={() => resumeDownload(d.id!)}><Play size={18} /></button>}
              {d.status === 'done' && d.mediaKey && <button className="chip" onClick={async () => { const m = await db.media.get(d.mediaKey!); if (m) openMedia(m, [m.key]); }}>Play offline</button>}
              <button aria-label="Delete download" onClick={() => deleteDownload(d.id!)}><Trash2 size={18} className="text-red-400" /></button>
            </div>
          </div>
          {d.error && <p className="mt-1 text-xs text-red-300">{d.error}</p>}
        </div>))}
    </Screen>
  );
}

export function Network() {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [hdr, setHdr] = useState('');
  const [token, setToken] = useState('');
  const [diag, setDiag] = useState<DiagLine[] | null>(null);
  const recent = useLiveQuery(() => db.media.where('source').equals('url').reverse().sortBy('lastPlayed'), [], [] as MediaItem[]);
  const headers = () => {
    const h: Record<string, string> = {};
    hdr.split('\n').forEach((l) => { const i = l.indexOf(':'); if (i > 0) h[l.slice(0, i).trim()] = l.slice(i + 1).trim(); });
    if (token.trim()) h.Authorization = `Bearer ${token.trim()}`;
    return h;
  };
  const play = async () => {
    if (isYouTubeUrl(url)) return nav(`/youtube?u=${q(url.trim())}`);
    if (!/^https?:\/\//i.test(url.trim())) return toast('Enter a valid http(s) URL');
    const h = headers();
    const authEnc = Object.keys(h).length ? await encryptText(JSON.stringify(h)) : undefined;
    const key = await addUrlItem(url.trim(), name.trim() || fileNameFromUrl(url), authEnc);
    const m = await db.media.get(key)!;
    if (m) openMedia(m, [key]);
  };
  return (
    <Screen title="Network stream" noBack>
      <div className="space-y-2">
        <input className="input" placeholder="https://… (MP4, HLS .m3u8, DASH .mpd, audio)" value={url} onChange={(e) => setUrl(e.target.value)} />
        <input className="input" placeholder="Title (optional)" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea className="input min-h-16" placeholder={'Custom headers (one per line)\nX-Api-Key: value'} value={hdr} onChange={(e) => setHdr(e.target.value)} />
        <input className="input" type="password" placeholder="Bearer token (optional)" value={token} onChange={(e) => setToken(e.target.value)} />
        <p className="text-xs text-muted">Headers/tokens are applied to HLS and DASH requests and stored encrypted on this device. Browsers cannot send custom headers for plain MP4 links; use the native engine for that. Only use streams you are authorised to watch.</p>
        <div className="flex gap-2"><button className="btn btn-primary flex-1" onClick={play}><Play size={16} />Play</button>
          <button className="btn btn-ghost flex-1" onClick={async () => { if (!url.trim()) return; setDiag(null); setDiag(await diagnoseNetwork(url.trim(), headers())); }}><Activity size={16} />Diagnose</button></div>
      </div>
      {diag && <Section title="Network diagnostics">{diag.map((d) => <Row key={d.label} title={d.label} sub={d.value} right={<span className={d.ok ? 'text-green-400' : 'text-red-400'}>{d.ok ? '●' : '●'}</span>} />)}</Section>}
      {recent.length > 0 && <Section title="Recent streams">{recent.map((m) => <Row key={m.key} title={m.name} sub={m.url} onClick={() => openMedia(m, [m.key])} right={<button aria-label="Forget" onClick={(e) => { e.stopPropagation(); void removeMedia([m.key]); }}><Trash2 size={15} className="text-muted" /></button>} />)}</Section>}
    </Screen>
  );
}

type VTab = 'video' | 'audio' | 'photo';
const lastSeg = (f: string) => f.split('/').filter(Boolean).pop() || f;

/** Vault: a PIN-protected space. Folders moved here disappear from every list outside (Library, Folders, Home, Search, Photos, Collections). */
export function Private() {
  const sec = useSecurity();
  const cfg = useSettings();
  const section = sec.section;
  const items = useLiveQuery(() => (section ? db.media.where('private').equals(section).toArray() : Promise.resolve([] as MediaItem[])), [section], [] as MediaItem[]);
  const photos = useLiveQuery(async () => (section ? (await db.images.toArray()).filter((i) => i.vault === section) : []), [section], [] as ImageItem[]);
  const hist = useLiveQuery(async () => { if (!section) return []; const ks = new Set((await db.media.where('private').equals(section).primaryKeys()) as string[]); return (await db.history.where('private').above(0).reverse().sortBy('at')).filter((h) => ks.has(h.key)).slice(0, 30); }, [section], []);
  const [p2, setP2] = useState(false);
  const [old2, setOld2] = useState('');
  const safe = useSafe();
  const plain = useLiveQuery(async () => { const f = await plainVaultFiles(section); return f.media.length + f.photos.length; }, [section, items.length, photos.length], 0);
  useEffect(() => { void safeRefresh(); }, [section]);
  const [realOk, setRealOk] = useState(false);
  useEffect(() => { void vaultNativeAvailable().then(setRealOk); }, []);
  useEffect(() => { if (section) void vaultNativeAvailable().then((ok) => { if (ok) void reconcileOriginals(section); }); }, [section]);
  // reinstall / cleared data: encrypted files that are in .HCC_Vault but missing from the list come back as soon as their section is open
  useEffect(() => {
    if (!section) return;
    void (async () => {
      try {
        const r = await restoreFromSafe();
        if (r.restored) toast(`${r.restored} file(s) restored from your encrypted Vault folder.${r.noDetails ? ` ${r.noDetails} had no saved details and show as "Restored ...".` : ''}`, 8000);
      } catch (e) { toast(`Could not look through the encrypted folder: ${(e as Error).message}`, 6000); }
    })();
  }, [section]);
  const pending = useLiveQuery(() => pendingOriginals(section), [section, items.length, photos.length], 0);
  const soft = useLiveQuery(() => softHidden(section), [section, items.length, photos.length], { media: [] as string[], photos: [] as string[] });
  const [chk, setChk] = useState(false);
  const [chkText, setChkText] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<VTab>('video');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [add, setAdd] = useState(false);
  const [addF, setAddF] = useState(false);
  const [fq, setFq] = useState('');
  const [pickK, setPickK] = useState<Set<string>>(new Set());
  const [pickF, setPickF] = useState<Set<string>>(new Set());
  const [pickA, setPickA] = useState<Set<string>>(new Set());
  const open = useLiveQuery(async () => (add || addF ? { media: await db.media.where('private').equals(0).toArray(), imgs: (await db.images.toArray()).filter((i) => !i.vault) } : null), [add, addF], null);
  if (!cfg.admin.features.privateFolder) return <Screen title="Vault"><Empty text="The Vault is disabled by the administrator." /></Screen>;
  if (!sec.privateUnlocked) return <Screen title="Vault" noBack><PinPad vault onDone={(sc) => unlockPrivate(sc ?? 1)} /><p className="mt-4 text-center text-xs text-muted">{hasPin() ? '' : 'Set a PIN to open the Vault. The same PIN also protects app lock and settings.'}</p><RestoreBox /></Screen>;

  const vids = items.filter((m) => m.kind === 'video'), auds = items.filter((m) => m.kind === 'audio');
  const group = <T extends { folder: string }>(l: T[]) => { const g = new Map<string, T[]>(); for (const m of l) g.set(m.folder, [...(g.get(m.folder) ?? []), m]); return [...g.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })); };
  const cur = tab === 'video' ? vids : auds;
  const folders = group(cur);
  const albums = group(photos);
  const tog = (set: Set<string>, fn: (s: Set<string>) => void, k: string) => { const n = new Set(set); if (n.has(k)) n.delete(k); else n.add(k); fn(n); };

  const outFolder = async (f: string, l: MediaItem[]) => { toast(`"${lastSeg(f)}": ${await takeMediaOut(l.map((m) => m.key))}`, 7000); };
  const outAlbum = async (f: string, l: ImageItem[]) => { toast(`"${lastSeg(f)}": ${await takeImagesOut(l.map((i) => i.key))}`, 7000); };
  const doAdd = async () => {
    if (!open) return;
    setBusy(true);
    const mk = open.media.filter((m) => pickF.has(`${m.kind}|${m.folder}`)).map((m) => m.key);
    const ik = open.imgs.filter((i) => pickA.has(i.folder)).map((i) => i.key);
    setAdd(false);
    const msgs: string[] = [];
    try {
      if (mk.length && section) { const m = await addMediaToVault(mk, section as 1 | 2); if (m) msgs.push(m); }
      if (ik.length && section) { const m = await addImagesToVault(ik, section as 1 | 2); if (m) msgs.push(m); }
    } catch (e) { msgs.push((e as Error).message || 'Moving into the Vault failed'); }
    setBusy(false); setPickF(new Set()); setPickA(new Set());
    if (msgs.length) toast(msgs.join(' '), 9000);
  };
  const addFolders = open ? group(open.media) : [];
  const addAlbums = open ? group(open.imgs) : [];
  const nPick = pickF.size + pickA.size;

  return (
    <Screen title="Vault" noBack actions={<button className="chip" onClick={() => lockPrivate()}><Lock size={14} />Lock</button>}>
      <>
        {pending > 0 && cfg.security.vaultHide && <button className="mb-3 w-full rounded-2xl bg-amber-500/15 p-3 text-left text-xs text-amber-200" onClick={async () => { toast(await removePendingOriginals(section), 6000); }}><b>{pending} file(s) are still visible in the Gallery.</b> Tap to ask Android to remove the originals.</button>}
        {realOk && cfg.security.vaultHide && soft.media.length + soft.photos.length > 0 && <button className="mb-3 w-full rounded-2xl bg-amber-500/15 p-3 text-left text-xs text-amber-200" disabled={busy} onClick={async () => { setBusy(true); try { toast(await upgradeSoftHidden(section as 1 | 2), 9000); } catch (e) { toast((e as Error).message || 'Moving failed', 9000); } setBusy(false); }}><b>{soft.media.length + soft.photos.length} file(s) are hidden only inside the app; their originals are still in the Gallery.</b> Tap to move them into real Vault storage and remove the originals.</button>}
        <div className="mb-3 flex gap-2">
          <button className="btn btn-primary flex-1" onClick={() => setAdd(true)}><Plus size={16} />Add folders to Vault</button>
          {realOk && <button className="btn btn-ghost" disabled={busy} onClick={() => { setPickK(new Set()); setFq(''); setAddF(true); }}>Add files</button>}
          <button className="btn btn-ghost" disabled={busy} onClick={async () => { const f = await pickFiles(); if (!f.length) return; setBusy(true); const r = await importPicked(f, undefined, { private: section as 1 | 2 }); setBusy(false); toast(realOk ? `${r.added} copied into the Vault. The ORIGINAL file stays where it was: files chosen through the file picker cannot be deleted by this app. To move a file off the phone use "Add files" instead.` : `${r.added} added privately (copied into app storage)`, realOk ? 10000 : 4000); }}>{realOk ? 'Pick' : 'Files'}</button>
        </div>
        <div className="mb-3 flex gap-2">{([['video', <Film size={14} key="v" />, 'Videos', vids.length], ['audio', <Music size={14} key="a" />, 'Audio', auds.length], ['photo', <ImageIcon size={14} key="p" />, 'Photos', photos.length]] as const).map(([v, ic, l, n]) => <button key={v} className={`chip flex-1 justify-center ${tab === v ? 'chip-on' : ''}`} onClick={() => setTab(v)}>{ic}{l} ({n})</button>)}</div>
        {tab !== 'photo' && cur.length > 0 && <button className="btn btn-primary mb-3 w-full" onClick={() => nav(`/${tab === 'audio' ? 'audio' : 'videos'}?vault=1`)}><Play size={16} />Open all Vault {tab === 'audio' ? 'audio' : 'videos'} ({cur.length}): search, sort, group</button>}
        {tab !== 'photo' && <div className="mb-2 flex justify-end gap-1"><button aria-label="List view" className={`rounded-lg p-2 ${view === 'list' ? 'bg-primary text-white' : 'bg-surface'}`} onClick={() => setView('list')}><ListIcon size={16} /></button><button aria-label="Grid view" className={`rounded-lg p-2 ${view === 'grid' ? 'bg-primary text-white' : 'bg-surface'}`} onClick={() => setView('grid')}><LayoutGrid size={16} /></button></div>}
        {tab !== 'photo' && (folders.length === 0 ? <Empty icon={<Lock size={44} />} text={`No ${tab} folders in the Vault yet. Tap "Add folders to Vault".`} /> : (
          <div className={view === 'grid' ? 'grid grid-cols-2 gap-3' : 'flex flex-col gap-2'}>
            {folders.map(([f, l]) => (
              <div key={f} className={`rounded-2xl bg-surface ${view === 'grid' ? 'p-3' : 'flex items-center gap-3 p-3'}`}>
                <button className={`flex min-w-0 items-center gap-3 text-left ${view === 'grid' ? 'w-full' : 'flex-1'}`} onClick={() => nav(`/${tab === 'audio' ? 'audio' : 'videos'}?vault=1&f=${q(f)}`)}>
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-primary/20 text-secondary"><Folder size={22} /></span>
                  <span className="min-w-0"><span className="block truncate text-sm font-medium">{lastSeg(f)}</span><span className="block text-xs text-muted">{l.length} files · {fmtSize(l.reduce((t, m) => t + (m.size || 0), 0))}</span></span>
                </button>
                <button aria-label={`Move ${lastSeg(f)} out of the Vault`} className={`chip ${view === 'grid' ? 'mt-2' : ''}`} onClick={() => { if (confirm(`Move "${lastSeg(f)}" (${l.length} files) out of the Vault? It will show in the library again.`)) void outFolder(f, l); }}><Unlock size={13} />Out</button>
              </div>))}
          </div>))}
        {tab === 'photo' && <>
          <button className="btn btn-primary mb-3 w-full" disabled={photos.length === 0} onClick={() => nav('/images?vault=1')}><ImageIcon size={16} />Open Vault photos ({photos.length})</button>
          {albums.length === 0 ? <Empty icon={<Lock size={44} />} text='No photo albums in the Vault yet. Tap "Add folders to Vault".' /> : (
            <div className="flex flex-col gap-2">{albums.map(([f, l]) => (
              <div key={f} className="flex items-center gap-3 rounded-2xl bg-surface p-3">
                <img src={l[0].thumb} alt="" className="h-11 w-11 shrink-0 rounded-xl bg-surface2 object-cover" />
                <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{lastSeg(f)}</div><div className="text-xs text-muted">{l.length} photos</div></div>
                <button className="chip" onClick={() => { if (confirm(`Move "${lastSeg(f)}" (${l.length} photos) out of the Vault?`)) void outAlbum(f, l); }}><Unlock size={13} />Out</button>
              </div>))}</div>)}
        </>}
        {section === 1 && <Section title="Vault passwords">
          <Row title={cfg.security.pin2Hash ? 'Change second password' : 'Add a second password'} sub={cfg.security.pin2Hash ? 'Opens a separate section. Files here never show there.' : 'A second PIN that opens a different, separate section. Whichever PIN you type decides which section opens.'} onClick={async () => {
            if (cfg.security.pin2Hash) {
              const p = prompt('Enter the current second PIN');
              if (!p) return;
              if (!(await verifyPin2(p))) { toast('Wrong second PIN'); return; }
              setOld2(p);
            } else setOld2('');
            setP2(true);
          }} />
          {cfg.security.pin2Hash && <Row title="Remove second password" sub="Its files move into this section" onClick={async () => {
            const p = prompt('Enter the second PIN to remove it');
            if (!p) return;
            if (!(await verifyPin2(p))) { toast('Wrong second PIN'); return; }
            if (!confirm('Remove the second password? Everything in the second section moves into this section.')) return;
            const r = await safeMerge2(p); // the encrypted files of that section stay readable: their key joins this section's
            if (r === 'locked') { toast('Open the Vault again with your main PIN, then retry.', 6000); return; }
            if (r === 'noaccess') { toast('Allow "All files access" first (Safe storage), so the encrypted files of that section can be moved into this one.', 7000); return; }
            if (r === 'badpin' || r.startsWith('error:')) { toast(`Could not move the encrypted files of that section (${r}). Nothing was changed.`, 7000); return; }
            await removePin2(); toast('Second password removed');
          }} />}
        </Section>}
        {safe.plugin && <Section title="Safe storage (encrypted, kept after uninstall)">
          {!safe.granted ? (
            <Row title="Turn on Safe storage" sub={`Vault files get AES-256 encryption and are kept in the hidden folder .HCC_Vault, so they stay on the phone if the app is uninstalled and come back after reinstalling with your PIN. Needs Android's "All files access". Tap, allow it, come back, then open the Vault again with your PIN.${safeKeysKnown() ? ' (It was turned on before: allow it again to open your encrypted files.)' : ''}`} onClick={async () => { try { await S.vaultRequestAccess(); } catch (e) { toast((e as Error).message || 'Could not open the permission page', 7000); } }} />
          ) : (<>
            <Row title="Safe storage is ON" sub={`${safe.files} encrypted file(s) in ${safe.root}. ${(section === 1 ? safe.unlocked1 : safe.unlocked2) ? 'This section\'s key is open.' : 'This section\'s key is closed.'}${safe.serve ? '' : ' This app build cannot show encrypted files in lists (missing part).'}${safe.player ? '' : ' The native player cannot play encrypted files in this build; the normal player is used.'}`} />
            {!(section === 1 ? safe.unlocked1 : safe.unlocked2) && <Row title="Open the encrypted key now" sub="Type your PIN once more so new files can be encrypted." onClick={async () => {
              const p = prompt('Enter your Vault PIN');
              if (!p) return;
              if ((await vaultSectionFor(p)) !== section) { toast('That PIN does not belong to this section'); return; }
              const r = await safeUnlock(p, section as 1 | 2);
              toast(r === 'ok' || r === 'created' ? 'Safe storage is ready for this section' : r === 'badpin' ? 'This PIN does not open the encrypted Vault on this phone' : `Safe storage problem: ${r}`, 6000);
            }} />}
            {plain > 0 && (section === 1 ? safe.unlocked1 : safe.unlocked2) && <Row title={`Encrypt ${plain} older file(s)`} sub="These still sit in the app's plain storage (not encrypted, lost on uninstall). Tap to move them into the encrypted folder." onClick={async () => {
              setBusy(true);
              try { toast(await encryptPlainVault(section as 1 | 2), 8000); } catch (e) { toast((e as Error).message || 'Encrypting failed', 8000); }
              setBusy(false); void safeRefresh();
            }} />}
            {!safe.backup && <Row title="Backup is not in this app build" sub="Export and Import of the encrypted Vault need a part that this build does not include." />}
            {safe.backup && <Row title="Export backup to a folder" sub="Copies the encrypted files and their key file (nothing is decrypted) into a folder you pick, for example on an SD card, a USB drive or a cloud-synced folder. It opens only with your PIN. Older plain files, playback positions, history and notes are not included." onClick={async () => {
              if (busy) return;
              setBusy(true);
              try { const m = await exportVaultBackup(); if (m) toast(m, 15000); } catch (e) { toast((e as Error).message || 'Export failed', 9000); }
              setBusy(false); void safeRefresh();
            }} />}
            {safe.backup && <Row title="Import backup from a folder" sub="Pick the folder HCC_Vault_Backup_... (or the folder around it). Its files are copied back into the hidden Vault folder; files that are already here are not copied twice." onClick={async () => {
              if (busy) return;
              setBusy(true);
              try {
                const r = await importVaultBackup();
                if (r.cancelled) { /* nothing picked */ }
                else if (!r.ok) toast(r.message, 14000);
                else if (r.keysInstalled) { toast(`${r.message} The Vault locks now. Tap "Restore your earlier Vault" and type the PIN you had when you made the backup.`, 15000); lockPrivate(); }
                else {
                  const res = await restoreFromSafe();
                  toast(`${r.message}${res.restored ? ` ${res.restored} file(s) are in your Vault now.` : ''}${res.closed ? ` ${res.closed} belong to a section whose key is closed (open it with its PIN).` : ''}`, 12000);
                }
              } catch (e) { toast((e as Error).message || 'Import failed', 9000); }
              setBusy(false); void safeRefresh();
            }} />}
          </>)}
        </Section>}
        <Section title="Vault storage">
          <Row title="Storage check" sub={realOk ? 'Real removal from the Gallery is ready. Tap to see details and the last moves.' : 'Real removal is NOT active. Tap to see why.'} onClick={async () => {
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
        <Section title="Vault playback history">{hist.length === 0 ? <Row title="No history" /> : hist.map((h) => <Row key={h.id} title={items.find((m) => m.key === h.key)?.name ?? h.key} sub={new Date(h.at).toLocaleString()} />)}</Section>
        <p className="mt-2 flex items-start gap-2 text-xs text-muted"><Shield size={14} className="mt-0.5 shrink-0" />{safe.plugin && safe.granted ? `Files added now are encrypted (AES-256) in the hidden folder .HCC_Vault and open only with your PIN. They stay if the app is uninstalled and come back after reinstalling with the same PIN. ${plain > 0 ? `${plain} older file(s) are still plain: use "Encrypt older files" above. ` : ''}If you forget the PIN, nobody can open them. A short PIN is weak against someone who copies the folder: use 6 to 8 digits. The names of encrypted files are not visible outside this app. ` : (realOk && cfg.security.vaultHide ? 'Files added from your phone are copied into this app\'s private storage and, once you allow Android to delete the originals, they are gone from the Gallery and from every other app. After that they exist only here: they are not in any backup, and uninstalling the app or clearing its data erases them. Turn on Safe storage above to encrypt them and keep them after uninstall. ' : 'Files are hidden inside this app only: other gallery or file apps can still see the originals' + (realOk ? ' (turn on "Also remove from Gallery" when adding)' : '') + '. ')}They vanish from Library, Folders, Home, Search, Photos and Collections and open only after the PIN. Screenshot blocking is not claimed.</p>
      </>
      <Sheet open={addF} onClose={() => setAddF(false)} title="Add files to Vault" tall>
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
              const ks = [...pickK]; setBusy(true); setAddF(false);
              try { const m = await addMediaToVault(ks, section as 1 | 2); if (m) toast(m, 9000); } catch (e) { toast((e as Error).message || 'Moving into the Vault failed', 9000); }
              setBusy(false); setPickK(new Set());
            }}><Lock size={16} />{busy ? 'Moving…' : pickK.size ? `Move ${pickK.size} file${pickK.size > 1 ? 's' : ''} to Vault` : 'Select files'}</button>
          </>;
        })()}
      </Sheet>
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
      <Sheet open={add} onClose={() => setAdd(false)} title="Add to Vault" tall>
        {!open ? <p className="text-sm text-muted">Loading…</p> : <>
          <p className="mb-3 text-xs text-muted">Tick whole folders. Everything inside moves to the Vault and disappears from the rest of the app.</p>
          {realOk && <div className="mb-3 rounded-2xl bg-surface2 p-1"><ToggleRow title="Also remove from Gallery" sub="Recommended. Files are copied into this app's private storage and Android asks once to delete the originals, so no other app can see them. Off = only hidden inside this app." checked={cfg.security.vaultHide} onChange={(v) => patchSettings({ security: { vaultHide: v } })} /></div>}
          {addFolders.length === 0 && addAlbums.length === 0 && <Empty text="Nothing to add. Scan or add folders first." />}
          {(['video', 'audio'] as const).map((kd) => { const fl = group(open.media.filter((m) => m.kind === kd)); return fl.length === 0 ? null : (
            <Section key={kd} title={kd === 'video' ? 'Video folders' : 'Audio folders'}>
              {fl.map(([f, l]) => <Row key={f} icon={<Folder size={18} />} title={lastSeg(f)} sub={`${l.length} files`} onClick={() => tog(pickF, setPickF, `${kd}|${f}`)} right={<span className={`grid h-6 w-6 place-items-center rounded-md border ${pickF.has(`${kd}|${f}`) ? 'border-primary bg-primary text-white' : 'border-white/20'}`}>{pickF.has(`${kd}|${f}`) && <Check size={14} />}</span>} />)}
            </Section>); })}
          {addAlbums.length > 0 && <Section title="Photo albums">
            {addAlbums.map(([f, l]) => <Row key={f} icon={<ImageIcon size={18} />} title={lastSeg(f)} sub={`${l.length} photos`} onClick={() => tog(pickA, setPickA, f)} right={<span className={`grid h-6 w-6 place-items-center rounded-md border ${pickA.has(f) ? 'border-primary bg-primary text-white' : 'border-white/20'}`}>{pickA.has(f) && <Check size={14} />}</span>} />)}
          </Section>}
          <button className="btn btn-primary mt-3 w-full" disabled={!nPick || busy} onClick={() => void doAdd()}><Lock size={16} />{busy ? 'Moving…' : nPick ? `Move ${nPick} folder${nPick > 1 ? 's' : ''} to Vault` : 'Select folders'}</button>
        </>}
      </Sheet>
    </Screen>
  );
}

export function Info() {
  const key = decodeURIComponent(useRoute().parts[1] ?? '');
  const m = useLiveQuery(() => db.media.get(key), [key]);
  const pos = useLiveQuery(() => db.positions.get(key), [key]);
  const [codecs, setCodecs] = useState<{ video: string[]; audio: string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  if (!m) return <Screen title="Video information"><Empty text="Item not found." /></Screen>;
  const inspect = async () => {
    setBusy(true);
    const b = await resolveBlob(m);
    if (!b) { toast('File not accessible; open it once or locate it'); setBusy(false); return; }
    const c = await sniffCodecs(b); setCodecs(c); await db.media.update(key, { codecs: c }); setBusy(false);
  };
  const cd = codecs ?? m.codecs;
  const rows: [string, string][] = [
    ['Name', m.name], ['Type', m.kind], ['Container', m.ext.toUpperCase() || '—'], ['MIME', m.mime || '—'], ['Size', fmtSize(m.size)], ['Duration', m.duration ? fmtTime(m.duration) : '—'],
    ['Resolution', m.width ? `${m.width}×${m.height}` : '—'], ['Avg bitrate (file)', m.duration && m.size ? `${Math.round((m.size * 8) / m.duration / 1000)} kbps` : '—'],
    ['Folder', m.folder], ['Source', m.source + (m.stored ? ' · copied into app storage' : '')], ['Modified', m.lastModified ? new Date(m.lastModified).toLocaleString() : '—'],
    ['Play count', String(m.playCount)], ['Resume position', pos ? fmtTime(pos.position) : '—'],
  ];
  return (
    <Screen title="Video information">
      <Section>{rows.map(([k, v]) => <Row key={k} title={k} right={<span className="max-w-[60%] truncate text-sm text-muted">{v}</span>} />)}</Section>
      <Section title="Codecs (header scan)">
        {cd ? <>
          {[...cd.video.map((c) => ['Video', c] as const), ...cd.audio.map((c) => ['Audio', c] as const)].map(([t, c]) => <Row key={t + c} title={`${t}: ${c}`} right={<span className={codecPlayable(c) ? 'text-green-400' : 'text-amber-400'}>{codecPlayable(c) ? 'Web: playable' : 'Web: not supported'}</span>} />)}
          {!cd.video.length && !cd.audio.length && <Row title="No known codec signature found" sub="Heuristic scan of the file header/footer; not a full demuxer." />}</>
          : <div className="p-3"><button className="btn btn-primary w-full" disabled={busy} onClick={inspect}>{busy ? 'Scanning…' : 'Scan file for codecs'}</button><p className="mt-2 text-xs text-muted">Best-effort scan of the container header. FPS and live stats are in the player's More menu.</p></div>}
      </Section>
      {m.unsupported ? <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-300">The web engine could not decode this file at import. It needs the native Android engine or another player.</p> : null}
    </Screen>
  );
}

export function Compare() {
  const items = useLiveQuery(() => db.media.where('kind').equals('video').and((m) => !m.private && !m.unsupported).toArray(), [], [] as MediaItem[]);
  const saver = useBatterySaver();
  const [a, setA] = useState(''); const [b, setB] = useState('');
  const va = useRef<HTMLVideoElement>(null); const vb = useRef<HTMLVideoElement>(null);
  const [urls, setUrls] = useState<[string, string]>(['', '']);
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  useEffect(() => { player.pause(); }, []);
  useEffect(() => () => { urls.forEach((u) => u && URL.revokeObjectURL(u)); }, [urls]);
  const load = async (which: 0 | 1, key: string) => {
    const m = items.find((x) => x.key === key); if (!m) return;
    const blob = await resolveBlob(m); if (!blob) return toast('File not accessible');
    setUrls((u) => { const n: [string, string] = [...u]; if (n[which]) URL.revokeObjectURL(n[which]); n[which] = URL.createObjectURL(blob); return n; });
  };
  const toggle = () => { const p = va.current?.paused; [va.current, vb.current].forEach((v) => { if (v) { if (p) void v.play(); else v.pause(); } }); setPlaying(!!p); };
  const seek = (x: number) => { [va.current, vb.current].forEach((v) => { if (v) v.currentTime = x; }); setT(x); };
  const dur = Math.max(va.current?.duration || 0, vb.current?.duration || 0);
  if (saver) return <Screen title="Compare videos"><Empty text="Battery saver is on, so two simultaneous decoders are disabled. Charge the device or turn battery saver off in Settings." /></Screen>;
  return (
    <Screen title="Compare videos">
      <p className="mb-3 text-xs text-muted">Plays two library videos side by side with synchronised play/pause/seek. Two decoders at once can be heavy on low-end devices; 4K pairs may stutter.</p>
      <div className="grid grid-cols-2 gap-2">
        {[0, 1].map((i) => (
          <div key={i}>
            <select className="input mb-2" value={i ? b : a} onChange={(e) => { (i ? setB : setA)(e.target.value); void load(i as 0 | 1, e.target.value); }}>
              <option value="">Choose video {i + 1}</option>{items.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}</select>
            <video ref={i ? vb : va} src={urls[i] || undefined} muted={i === 1} playsInline className="aspect-video w-full rounded-xl bg-surface" onTimeUpdate={i === 0 ? (e) => { setT(e.currentTarget.currentTime); const o = vb.current; if (o && Math.abs(o.currentTime - e.currentTarget.currentTime) > 0.4) o.currentTime = e.currentTarget.currentTime; } : undefined} />
          </div>))}
      </div>
      <input type="range" className="mt-3 w-full" min={0} max={dur || 1} step={0.1} value={t} onChange={(e) => seek(Number(e.target.value))} />
      <div className="mt-2 flex items-center justify-between"><span className="text-xs text-muted">{fmtTime(t)} / {fmtTime(dur)}</span>
        <button className="btn btn-primary" onClick={toggle}>{playing ? <Pause size={16} /> : <Play size={16} />}{playing ? 'Pause both' : 'Play both'}</button>
        <div className="flex items-center gap-2 text-xs">Audio from 2 <Toggle checked={false} onChange={(v) => { if (vb.current) vb.current.muted = !v; if (va.current) va.current.muted = v; }} /></div></div>
    </Screen>
  );
}

export function Learning() {
  const cfg = useSettings();
  const learn = useLiveQuery(() => db.learning.toArray(), [], []);
  const media = useLiveQuery(() => db.media.toArray(), [], [] as MediaItem[]);
  const daily = useLiveQuery(() => db.daily.orderBy('day').reverse().limit(7).toArray(), [], []);
  const att = useLiveQuery(() => db.attempts.toArray(), [], []);
  const bms = useLiveQuery(() => db.bookmarks.filter((b) => b.kind === 'doubt' || b.kind === 'revise').toArray(), [], []);
  if (!cfg.edu.enabled || !cfg.admin.features.edu) return <Screen title="Learning analytics"><Empty text="Educational mode is turned off (Settings → Educational mode)." /></Screen>;
  const name = (k: string) => media.find((m) => m.key === k)?.name ?? k;
  const done = learn.filter((l) => l.completed).length;
  const mins = Math.round(learn.reduce((a, l) => a + l.watched, 0) / 60);
  const acc = att.length ? Math.round((att.filter((a) => a.correct).length / att.length) * 100) : null;
  const max = Math.max(60, ...daily.map((d) => d.seconds));
  const revKeys = [...new Set(bms.map((b) => b.key))];
  return (
    <Screen title="Learning analytics">
      <div className="mb-4 grid grid-cols-3 gap-2 text-center">
        {[['Completed', String(done)], ['Minutes', String(mins)], ['Quiz accuracy', acc == null ? '—' : `${acc}%`]].map(([k, v]) => <div key={k} className="card p-3"><div className="text-xl font-semibold text-secondary">{v}</div><div className="text-[11px] text-muted">{k}</div></div>)}
      </div>
      <Section title="Last 7 days">{daily.length ? daily.map((d) => <div key={d.day} className="px-4 py-2 text-xs"><div className="mb-1 flex justify-between"><span>{d.day}</span><span className="text-muted">{Math.round(d.seconds / 60)} min</span></div><Progress value={d.seconds / max} /></div>) : <Row title="No study time yet" />}</Section>
      <Section title="Lectures">{learn.length ? learn.map((l) => <Row key={l.key} title={name(l.key)} sub={`${fmtWatched(l.watched)} watched`} right={<span className={l.completed ? 'text-green-400' : 'text-muted'}>{l.completed ? 'Done' : 'In progress'}</span>} onClick={() => nav(`/info/${encodeURIComponent(l.key)}`)} />) : <Row title="No lectures tracked yet" />}</Section>
      <Section title="Revision playlist">
        <div className="p-3 text-sm"><p className="mb-2 text-xs text-muted">{revKeys.length} lecture(s) have doubts or revision marks.</p>
          <button className="btn btn-primary w-full" disabled={!revKeys.length} onClick={async () => { await db.playlists.put({ id: (await db.playlists.where('name').equals('Revision').first())?.id, name: 'Revision', keys: revKeys, createdAt: Date.now() }); toast('Revision playlist updated'); nav('/playlists'); }}>Create / refresh “Revision” playlist</button></div>
      </Section>
      <p className="text-xs text-muted">Analytics are local to this device. Study Hub / Smart Quiz are not connected in this build (adapter: integration/hccBridge.ts).</p>
    </Screen>
  );
}


/** On the locked Vault screen: bring back an encrypted Vault that is still in .HCC_Vault after a reinstall or cleared app data. */
function RestoreBox() {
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
          <p className="text-xs text-muted">Your encrypted Vault files stay on the phone in the hidden folder .HCC_Vault even after the app is uninstalled. Allow file access, type the PIN you used, and they come back. Only the files and their names, folders and favourites return; playback positions, history and notes do not.</p>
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
