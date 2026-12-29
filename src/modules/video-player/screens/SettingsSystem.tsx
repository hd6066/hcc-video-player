import { rebuildThumbs } from '../lib/mediastore';
import { useEffect, useState } from 'react';
import { Empty, Row, Screen, Section, SelectRow, SliderRow, ToggleRow, Unavailable } from '../ui/ui';
import { PinPad } from '../ui/PinPad';
import { vaultBioKnown, vaultBioOff } from '../lib/vaultBio';
import { patchSettings, useSettings, type Role } from '../settings';
import { biometricAvailable, clearPin, hasPin, hasPin2, lockAppNow, pinFailed, pinLockedForSec, pinSucceeded, setPin, verifyPin, verifyPin2 } from '../lib/security';
import { S, safeKeysKnown, safeRefresh, safeRewrap } from '../lib/vault';
import { isNativePlatform } from '../lib/native';
import { WEB_UNAVAILABLE } from '../lib/caps';
import { db } from '../db';
import { clearThumbCache, removeMedia } from '../lib/files';
import type { MediaItem } from '../types';
import { exportBackup, restoreBackup } from '../lib/backup';
import { fmtSize } from '../lib/util';
import { toast } from '../lib/toast';
import { nav } from '../lib/router';
import { aiPing } from '../lib/ai';
import { pickFilesInput } from '../lib/files';
import { mediaStoreAvailable } from '../lib/mediastore';
import { APP_BUILD, cachedUpdate, checkUpdate, installDownloaded, installUpdate, openUpdate, type UpdateInfo } from '../lib/update';
import { usedBytes } from '../lib/downloads';

/** PIN gate for protected settings: only shown when a PIN exists. */
function Protected({ title, children }: { title: string; children: React.ReactNode }) {
  const [ok, setOk] = useState(!hasPin());
  if (ok) return <>{children}</>;
  return <Screen title={title}><PinPad mode="verify" title="Enter PIN to open protected settings" onDone={() => setOk(true)} /></Screen>;
}

export function SecuritySettings() {
  const s = useSettings().security;
  const [stage, setStage] = useState<'idle' | 'create' | 'change'>('idle');
  const [old, setOld] = useState('');
  const [bioOk, setBioOk] = useState(false);
  useEffect(() => { void biometricAvailable().then(setBioOk); }, []);
  return (
    <Protected title="Security">
      <Screen title="Security">
        {stage === 'create' || stage === 'change' ? <PinPad mode="create" title={stage === 'change' ? 'New PIN' : undefined}
          onSet={stage === 'change' ? async (pin) => {
            if (hasPin2() && await verifyPin2(pin)) return 'Choose a different PIN';
            // the encrypted Vault key is wrapped with this PIN: it is re-locked with the new one first, so nothing becomes unreadable
            const r = await safeRewrap(1, old, pin);
            if (r === 'noaccess') return 'Allow "All files access" first (Vault > Safe storage): the encrypted Vault must be re-locked with the new PIN.';
            if (r === 'badpin' || r.startsWith('error:')) return `The encrypted Vault could not be re-locked with the new PIN, so the PIN was not changed (${r}).`;
            await setPin(pin);
            if (vaultBioKnown()) { await vaultBioOff(); toast('Fingerprint unlock of the Vault is off. Turn it on again in Vault settings.', 5000); }
          } : undefined}
          onDone={() => { setStage('idle'); setOld(''); toast('PIN saved'); }} /> : (
          <>
            <Section title="PIN">
              <Row title={hasPin() ? 'Change PIN' : 'Create PIN'} sub="One PIN protects the private folder, app lock and these settings. Stored as a salted PBKDF2 hash." onClick={async () => {
                if (!hasPin()) { setStage('create'); return; }
                if (pinLockedForSec() > 0) { toast(`Too many wrong PINs. Wait ${pinLockedForSec()}s.`); return; }
                const p = prompt('Enter your current PIN');
                if (!p) return;
                if (await verifyPin(p)) { pinSucceeded(); setOld(p); setStage('change'); } else { pinFailed(); toast('Wrong PIN'); }
              }} />
              {hasPin() && <Row title="Remove PIN" sub="Also disables app lock" onClick={async () => { if (pinLockedForSec() > 0) { toast(`Too many wrong PINs. Wait ${pinLockedForSec()}s.`); return; } const p = prompt('Enter current PIN to remove it'); if (p && (await verifyPin(p))) {
                pinSucceeded();
                const a = await safeRefresh();
                if (a.plugin && !a.granted && safeKeysKnown()) { toast('Allow "All files access" first: the encrypted Vault is locked with this PIN.', 6000); return; }
                if (a.plugin && a.granted && a.files > 0) { alert(`The Vault holds ${a.files} encrypted file(s) that are locked with this PIN. Take them out of the Vault first, or change the PIN instead of removing it.`); return; }
                if (a.plugin && a.granted && a.hasKeys) { try { await S.vaultReset(); } catch { /* no keys to remove */ } }
                clearPin(); toast('PIN removed');
              } else if (p) { pinFailed(); toast('Wrong PIN'); } }} />}
              <ToggleRow title="App lock" sub="Ask for PIN on launch and after the app was in background" checked={s.appLock} disabled={!hasPin()} onChange={(v) => patchSettings({ security: { appLock: v } })} />
              <SelectRow title="Lock after background for" value={s.lockAfterMin} options={[0, 1, 5, 15].map((v) => ({ v, l: v ? `${v} min` : 'Immediately' }))} onChange={(v) => patchSettings({ security: { lockAfterMin: v } })} />
              {hasPin() && <Row title="Lock now" onClick={lockAppNow} />}
            </Section>
            <Section title="Privacy">
              <ToggleRow title="Private viewing mode" sub="Do not save history, resume positions or learning data for non-private items" checked={s.privateMode} onChange={(v) => patchSettings({ security: { privateMode: v } })} />
              {bioOk
                ? <ToggleRow title="Biometric unlock" sub="Fingerprint or face instead of typing the PIN. The PIN always still works. The encrypted Vault has its own switch in Vault settings." checked={s.biometric} disabled={!hasPin()} onChange={(v) => patchSettings({ security: { biometric: v } })} />
                : <Unavailable title="Biometric unlock" why={isNativePlatform() ? 'No fingerprint or face is enrolled on this phone, or the phone does not support it.' : WEB_UNAVAILABLE.biometric} />}
            </Section>
            <p className="px-1 text-xs text-muted">Stream credentials are encrypted with a non-extractable key kept in IndexedDB. Screenshot and screen-recording prevention is not available/guaranteed on all devices and is not claimed. Permissions: file access is limited to what you pick. On Android the optional device scan reads only videos and music through the media permission (switch it off in Storage).</p>
          </>)}
        <span className="hidden">{old}{void setOld}</span>
      </Screen>
    </Protected>
  );
}

export function StorageScreen() {
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null);
  const [mine, setMine] = useState(0);
  const [counts, setCounts] = useState({ media: 0, thumbs: 0, history: 0, orphan: 0 });
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const cfg = useSettings();
  const [mediaStoreOn, setMediaStoreOn] = useState(false);
  useEffect(() => { void mediaStoreAvailable().then(setMediaStoreOn); }, []);
  const [big, setBig] = useState<MediaItem[]>([]);
  const refresh = async () => {
    setBig((await db.media.where('private').equals(0).toArray()).sort((a, b) => b.size - a.size).slice(0, 8));
    setEst((await navigator.storage?.estimate?.()) ?? null);
    setMine(await usedBytes());
    const [media, history, thumbs, chunks, dls] = await Promise.all([db.media.count(), db.history.count(), db.media.filter((m) => !!m.thumb).count(), db.dlChunks.toArray(), db.downloads.toArray()]);
    const live = new Set(dls.filter((d) => d.status !== 'done').map((d) => d.id));
    setCounts({ media, thumbs, history, orphan: chunks.filter((c) => !live.has(c.dl)).length });
    setPersisted((await navigator.storage?.persisted?.()) ?? null);
  };
  useEffect(() => { void refresh(); }, []);
  return (
    <Screen title="Storage">
      <Section title="Usage">
        <Row title="Browser storage used" right={<span className="text-sm text-muted">{est?.usage != null ? fmtSize(est.usage) : 'n/a'}{est?.quota ? ` / ${fmtSize(est.quota)}` : ''}</span>} />
        <Row title="Media copies & downloads" right={<span className="text-sm text-muted">{fmtSize(mine)}</span>} />
        <Row title="Library items" right={<span className="text-sm text-muted">{counts.media}</span>} />
        <Row title="Persistent storage" sub="Stops the browser clearing data under pressure" right={persisted ? <span className="text-green-400">Granted</span> : <button className="chip" onClick={async () => { setPersisted(await navigator.storage.persist()); }}>Request</button>} />
      </Section>
      {mediaStoreOn && <Section title="Device library"><ToggleRow title="Auto-scan device media on launch" sub="Adds new videos and music from your phone (needs media permission)" checked={cfg.library.autoScan} onChange={(v) => patchSettings({ library: { autoScan: v } })} /></Section>}
      <Section title="Largest in your library">
        {big.length === 0 ? <Row title="Nothing yet" sub="Add videos to see which ones take the most space" /> : big.map((m) => (
          <Row key={m.key} title={m.name} sub={`${fmtSize(m.size)}${m.key.startsWith('ms:') ? ' · on your phone' : ''}`}
            right={<button className="chip text-red-400" onClick={async () => { if (confirm(`Remove "${m.name}" from the library? The file itself is not deleted${m.key.startsWith('ms:') ? ' (use Videos > select > Delete from phone to free space)' : ' unless it was copied into app storage'}.`)) { await removeMedia([m.key]); void refresh(); } }}>Remove</button>} />))}
      </Section>
      <Section title="Cleaner">
        <Row title="Clear thumbnail cache" sub={`${counts.thumbs} thumbnails; pictures are taken from the videos again as you scroll`} onClick={async () => { await db.media.toCollection().modify((m) => { delete m.thumb; }); clearThumbCache(); toast('Thumbnails cleared; they come back as you scroll'); void rebuildThumbs(); void refresh(); }} />
        <Row title="Retry failed thumbnails" sub="Videos whose picture could not be taken are tried again" onClick={async () => { await rebuildThumbs(); toast('Scroll the library: failed pictures are retried'); }} />
        <Row title="Clear playback history" sub={`${counts.history} entries`} onClick={async () => { if (confirm('Clear history (resume positions are kept)?')) { await db.history.clear(); void refresh(); } }} />
        <Row title="Clear resume positions" sub="Every video will start from the beginning" onClick={async () => { if (confirm('Clear all resume positions? Videos will start from the beginning.')) { await db.positions.clear(); toast('Resume positions cleared'); } }} />
        <Row title="Remove orphan download chunks" sub={`${counts.orphan} chunks`} onClick={async () => { const dls = await db.downloads.toArray(); const live = new Set(dls.filter((d) => d.status !== 'done').map((d) => d.id!)); await db.dlChunks.filter((c) => !live.has(c.dl)).delete(); toast('Cleaned'); void refresh(); }} />
        <Row title="Clear AI cache" onClick={async () => { await db.aiCache.clear(); toast('AI cache cleared'); }} />
      </Section>
    </Screen>
  );
}

export function BackupScreen() {
  const [busy, setBusy] = useState(false);
  return (
    <Screen title="Backup & restore">
      <Section>
        <Row title="Export full backup (JSON)" sub="Settings, library metadata, playlists, history, positions, bookmarks, notes, quizzes, subtitles. No media files, no PIN, no stream credentials." onClick={async () => { await exportBackup(false); toast('Backup downloaded'); }} />
        <Row title="Export playlists only" onClick={async () => { await exportBackup(true); toast('Playlist backup downloaded'); }} />
        <Row title="Restore from backup file" sub="Merges into current data" onClick={async () => {
          const [f] = await pickFilesInput({ accept: '.json,application/json', multiple: false }); if (!f) return;
          setBusy(true); try { toast(await restoreBackup(f), 6000); } catch (e) { toast((e as Error).message, 5000); } setBusy(false);
        }} />
      </Section>
      {busy && <p className="text-xs text-muted">Restoring…</p>}
      <Section title="Cloud"><Unavailable title="Cloud backup / sync" why={WEB_UNAVAILABLE.cloud} /></Section>
    </Screen>
  );
}

export function AISettings() {
  const ai = useSettings().ai;
  const set = (x: Partial<typeof ai>) => patchSettings({ ai: x });
  return (
    <Screen title="AI (optional)">
      <Section>
        <ToggleRow title="Enable AI tools" sub="Off by default. Nothing is sent anywhere while off." checked={ai.enabled} onChange={(v) => set({ enabled: v })} />
        <div className="space-y-2 p-4"><label className="text-xs text-muted">Backend endpoint (Supabase Edge Function URL)</label>
          <input className="input" placeholder="https://<project>.supabase.co/functions/v1/video-ai" value={ai.endpoint} onChange={(e) => set({ endpoint: e.target.value })} />
          <label className="text-xs text-muted">Public anon key (not the AI provider key)</label>
          <input className="input" value={ai.anonKey} onChange={(e) => set({ anonKey: e.target.value })} />
          <label className="text-xs text-muted">Access token (optional, must match AI_ACCESS_TOKEN in the backend)</label>
          <input className="input" type="password" value={ai.accessToken} onChange={(e) => set({ accessToken: e.target.value })} />
          <button className="btn btn-ghost w-full" onClick={async () => { try { toast(await aiPing(), 3500); } catch (e) { toast((e as Error).message.replace(/^Failed to fetch$/, 'Cannot reach the endpoint (offline, wrong URL or CORS).'), 5500); } }}>Test connection (free)</button></div>
        <SelectRow title="Answer language" value={ai.lang} options={[{ v: 'en', l: 'English' }, { v: 'hi', l: 'हिन्दी' }]} onChange={(v) => set({ lang: v })} />
        <SliderRow title="Daily request limit (0 = unlimited)" value={ai.dailyLimit} min={0} max={200} step={5} onChange={(v) => set({ dailyLimit: v })} />
      </Section>
      <p className="px-1 text-xs text-muted">The AI provider key lives only in the backend function's secrets (see supabase/functions/video-ai). The function is provided; deploy it yourself, then use Test connection. Used today: {ai.usedCount}.</p>
    </Screen>
  );
}

export function AdminScreen() {
  const a = useSettings().admin;
  const F: Record<keyof typeof a.features, string> = { ai: 'AI features', edu: 'Educational mode', downloads: 'Downloads', streaming: 'Network streaming', privateFolder: 'Private folder', compare: 'Video comparison' };
  return (
    <Protected title="Admin controls">
      <Screen title="Admin controls">
        <Section title="Role (standalone preview)">
          <SelectRow<Role> title="Active role" value={a.role} options={[{ v: 'student', l: 'Student' }, { v: 'teacher', l: 'Teacher' }, { v: 'admin', l: 'Admin' }]} onChange={(v) => patchSettings({ admin: { role: v } })} />
        </Section>
        <Section title="Features">{(Object.keys(F) as (keyof typeof a.features)[]).map((k) => <ToggleRow key={k} title={F[k]} checked={a.features[k]} onChange={(v) => patchSettings({ admin: { features: { [k]: v } } })} />)}</Section>
        <Section title="Limits"><SliderRow title="Offline storage limit (0 = none)" value={a.storageLimitMB} min={0} max={10000} step={250} onChange={(v) => patchSettings({ admin: { storageLimitMB: v } })} fmt={(v) => (v ? `${v} MB` : 'None')} /></Section>
        <Empty text="In the Hariom App these controls should be driven by real HCC accounts via setHccBridge(). Here they are local and can be changed by anyone who can open Settings (PIN-gated if a PIN is set)." />
      </Screen>
    </Protected>
  );
}

export function UpdateScreen() {
  const [info, setInfo] = useState<UpdateInfo | null>(cachedUpdate());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pct, setPct] = useState<number | null>(null);
  const [msg, setMsg] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const check = async () => {
    setBusy(true); setErr('');
    try { setInfo(await checkUpdate()); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const install = async () => {
    setErr(''); setMsg(''); setPct(0); setMismatch(false);
    try {
      const r = await installUpdate(info!.apkUrl!, setPct);
      if (r === 'need-permission') setMsg('Allow "Install unknown apps" for this app in the settings screen that just opened, press Back, then tap Download & install again.');
      else if (r === 'mismatch') { setMismatch(true); setMsg('This update is signed with a different key than the app installed now, so Android will refuse to install it over the top. One-time fix: export a backup (Settings > Backup & restore), uninstall the app, install the new APK, then restore the backup.'); }
      else if (r === 'installing') setMsg('Download complete. Confirm the install in the Android dialog.');
    } catch (e) { setErr((e as Error).message ?? String(e)); }
    setPct(null);
  };
  const newer = info && info.build > APP_BUILD && info.apkUrl;
  return (
    <Screen title="App update">
      <Section>
        <Row title="Installed build" sub={APP_BUILD ? `Build ${APP_BUILD}` : 'Development build (no build number)'} />
        <Row title={busy ? 'Checking…' : 'Check for updates'} sub={info ? `Last check: ${new Date(info.checkedAt).toLocaleString()}` : 'Looks at the latest release on GitHub'} onClick={busy ? undefined : check} />
      </Section>
      {err && <p className="px-1 text-sm text-red-400">{err}</p>}
      {info && !err && (newer ? (
        <div className="rounded-2xl bg-surface p-4">
          <div className="font-medium">New version available: build {info.build}</div>
          {info.notes && <p className="mt-1 whitespace-pre-wrap text-xs text-muted">{info.notes}</p>}
          <button className="btn btn-primary mt-3 w-full" disabled={pct !== null} onClick={install}>{pct === null ? 'Download & install' : pct < 0 ? 'Downloading…' : `Downloading ${pct}%`}</button>
          {msg && <p className="mt-2 text-xs text-secondary">{msg}</p>}
          {mismatch && <div className="mt-2 flex gap-2">
            <button className="btn btn-ghost flex-1" onClick={() => nav('/settings/backup')}>Open backup</button>
            <button className="btn btn-ghost flex-1" onClick={() => void openUpdate(info!.apkUrl!)}>Download link</button>
            <button className="btn btn-ghost flex-1" onClick={() => void installDownloaded()}>Install anyway</button>
          </div>}
          <p className="mt-2 text-xs text-muted">The update downloads inside the app and Android asks you to confirm the install; your library and settings stay. Android asks for the “Install unknown apps” permission once.</p>
        </div>
      ) : <p className="px-1 text-sm text-muted">You are on the latest build.</p>)}
    </Screen>
  );
}
