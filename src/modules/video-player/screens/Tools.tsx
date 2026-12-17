import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Pause, Play, Plus, Trash2, Lock, Unlock, Shield, Activity } from 'lucide-react';
import { db } from '../db';
import { Empty, Progress, Row, Screen, Section, Toggle } from '../ui/ui';
import { MediaBrowser, openMedia } from '../ui/MediaViews';
import { PinPad } from '../ui/PinPad';
import { addDownload, deleteDownload, pauseDownload, resumeDownload, usedBytes } from '../lib/downloads';
import { addUrlItem, importPicked, moveToPrivate, pickFiles, removeMedia, resolveBlob } from '../lib/files';
import { encryptText } from '../lib/crypto';
import { isYouTubeUrl } from '../lib/youtube';
import { q } from '../lib/router';
import { diagnoseNetwork, type DiagLine } from '../lib/net';
import { sniffCodecs, codecPlayable } from '../lib/probe';
import { fmtSize, fmtTime, fmtWatched, fileNameFromUrl } from '../lib/util';
import { hasPin, lockPrivate, unlockPrivate, useSecurity } from '../lib/security';
import { nav, useRoute } from '../lib/router';
import { toast } from '../lib/toast';
import { useSettings } from '../settings';
import { player } from '../engine/player';
import { useBatterySaver } from '../lib/battery';
import type { MediaItem } from '../types';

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

export function Private() {
  const sec = useSecurity();
  const cfg = useSettings();
  const items = useLiveQuery(() => db.media.where('private').equals(1).toArray(), [], [] as MediaItem[]);
  const hist = useLiveQuery(() => db.history.where('private').equals(1).reverse().limit(30).toArray(), [], []);
  const [busy, setBusy] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => () => lockPrivate(), []);
  if (!cfg.admin.features.privateFolder) return <Screen title="Private folder"><Empty text="The private folder is disabled by the administrator." /></Screen>;
  if (!sec.privateUnlocked) return <Screen title="Private folder" noBack><PinPad onDone={unlockPrivate} /><p className="mt-4 text-center text-xs text-muted">{hasPin() ? '' : 'Set a PIN to protect private videos. The same PIN also protects app lock and settings.'}</p></Screen>;
  const keys = items.map((m) => m.key);
  return (
    <Screen title="Private folder" noBack actions={<button className="chip" onClick={() => lockPrivate()}><Lock size={14} />Lock</button>}>
      <div className="mb-3 flex gap-2"><button className="btn btn-primary flex-1" disabled={busy} onClick={async () => { const f = await pickFiles(); if (!f.length) return; setBusy(true); const r = await importPicked(f, undefined, { private: true }); setBusy(false); toast(`${r.added} added privately (copied into app storage)`); }}><Plus size={16} />Add private files</button></div>
      {items.length === 0 ? <Empty text="No private media." /> : <MediaBrowser items={items} view="list" selecting={sel.size > 0} selected={sel} onToggle={(k) => setSel((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} onLongPress={(k) => setSel(new Set([k]))} queue={keys} />}
      {sel.size > 0 && <div className="mt-3 flex gap-2"><button className="btn btn-ghost flex-1" onClick={async () => { await moveToPrivate([...sel], false); setSel(new Set()); }}><Unlock size={16} />Move out</button>
        <button className="btn btn-ghost flex-1" onClick={async () => { if (confirm('Delete from app storage permanently?')) { await removeMedia([...sel]); setSel(new Set()); } }}><Trash2 size={16} className="text-red-400" />Delete</button></div>}
      <Section title="Private playback history">{hist.length === 0 ? <Row title="No history" /> : hist.map((h) => <Row key={h.id} title={items.find((m) => m.key === h.key)?.name ?? h.key} sub={new Date(h.at).toLocaleString()} />)}</Section>
      <p className="mt-2 flex items-start gap-2 text-xs text-muted"><Shield size={14} className="mt-0.5 shrink-0" />Private files live in this app's sandboxed storage and are shown only after PIN entry. They are not encrypted on disk, and the original file (if any) stays at its old location. Screenshot/screen-recording blocking is not guaranteed on any device and is not claimed.</p>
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
