import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Check, Copy, Play, X, Minus } from 'lucide-react';
import { Row, Screen, Section } from '../ui/ui';
import { db } from '../db';
import { getSettings } from '../settings';
import { APP_BUILD } from '../lib/update';
import { mediaStoreAvailable, nativeShell, thumbProbe } from '../lib/mediastore';
import { nativePipSupported } from '../lib/nativePip';
import { nativePlayerAvailable } from '../lib/nativePlay';
import { biometricAvailable } from '../lib/security';
import { detectCaps } from '../lib/caps';
import { toast } from '../lib/toast';

type St = 'pass' | 'fail' | 'na' | 'info';
interface R { name: string; st: St; note: string }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function playbackTest(): Promise<string> {
  const cv = document.createElement('canvas'); cv.width = 320; cv.height = 180; const g = cv.getContext('2d')!;
  const mt = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t));
  if (!mt) throw new Error('MediaRecorder not available: cannot generate a test clip');
  const rec = new MediaRecorder(cv.captureStream(25), { mimeType: mt }); const chunks: Blob[] = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise<void>((r) => { rec.onstop = () => r(); });
  rec.start(); const t0 = performance.now();
  while (performance.now() - t0 < 1500) { g.fillStyle = `hsl(${(performance.now() / 5) % 360},80%,50%)`; g.fillRect(0, 0, 320, 180); await sleep(40); }
  rec.stop(); await done;
  const url = URL.createObjectURL(new Blob(chunks, { type: mt }));
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = url;
  try {
    await new Promise<void>((res, rej) => { v.onerror = () => rej(new Error('decode error code ' + v.error?.code)); v.onloadeddata = () => res(); setTimeout(() => rej(new Error('timeout loading clip')), 6000); });
    await v.play(); await sleep(800);
    const q = v.getVideoPlaybackQuality?.();
    if (v.currentTime <= 0.1) throw new Error('clip loaded but did not advance');
    return `played ${v.currentTime.toFixed(1)} s, decoded ${q?.totalVideoFrames ?? '?'} frames, dropped ${q?.droppedVideoFrames ?? '?'} (${mt})`;
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}
const MIMES: [string, string][] = [
  ['H.264 MP4', 'video/mp4; codecs="avc1.640028,mp4a.40.2"'], ['HEVC MP4', 'video/mp4; codecs="hvc1.1.6.L120.B0"'],
  ['VP9 WebM', 'video/webm; codecs="vp9"'], ['AV1 MP4', 'video/mp4; codecs="av01.0.08M.08"'],
  ['MKV', 'video/x-matroska'], ['MPEG-TS', 'video/mp2t'], ['HLS native', 'application/vnd.apple.mpegurl'],
];

async function runAll(set: (r: R[]) => void) {
  const out: R[] = [];
  const add = (name: string, st: St, note = '') => { out.push({ name, st, note }); set([...out]); };
  const native = Capacitor.isNativePlatform();
  add('App build', 'info', String(APP_BUILD || 'dev'));
  add('Platform', 'info', `${Capacitor.getPlatform()} · ${navigator.userAgent.replace(/^Mozilla\/5.0 /, '').slice(0, 110)}`);
  add('Native plugin (HccMediaStore)', native ? ((await mediaStoreAvailable()) ? 'pass' : 'fail') : 'na', native ? '' : 'web build: not applicable');
  if (native) {
    try { const g = (await nativeShell.permissionState()).granted; add('Media permission', g ? 'pass' : 'fail', g ? 'granted' : 'not granted (Library > scan)'); } catch (e) { add('Media permission', 'fail', String(e)); }
    try { const sg = await nativeShell.apkSignatureCheck(); add('App signing key (SHA-256)', sg.installed ? 'info' : 'fail', sg.installed || 'could not read'); } catch { add('App signing key (SHA-256)', 'na', 'older native build'); }
    add('Picture-in-Picture supported', (await nativePipSupported()) ? 'pass' : 'fail');
    add('Biometric available', (await biometricAvailable()) ? 'pass' : 'na', 'n/a = no fingerprint/face lock set up on this phone (not a bug)');
    add('Native Media3 player included', (await nativePlayerAvailable()) ? 'pass' : 'fail', 'fail = CI built the fallback without it');
  } else {
    for (const n of ['Media permission', 'Picture-in-Picture (native)', 'Biometric', 'Native Media3 player']) add(n, 'na', 'Android only');
  }
  const v = document.createElement('video');
  for (const [n, m] of MIMES) { const r = v.canPlayType(m); add(`Codec: ${n}`, r ? 'pass' : 'na', r || 'not in the web engine (the native player handles it)'); }
  const c = detectCaps();
  add('Web: MSE (HLS.js)', c.hlsMse ? 'pass' : 'fail'); add('Web: Web Audio (equalizer)', c.webAudio ? 'pass' : 'fail');
  add('Web: Media Session', c.mediaSession ? 'pass' : 'na', c.mediaSession ? '' : 'WebView has none; the native player has its own lock-screen controls'); add('Web: secure context', c.secureContext ? 'pass' : 'fail', c.secureContext ? '' : 'crypto/PIN may misbehave');
  try { const e = await navigator.storage.estimate(); add('Storage', 'info', `${Math.round((e.usage ?? 0) / 1e6)} MB used of ${Math.round((e.quota ?? 0) / 1e6)} MB`); } catch { add('Storage', 'na'); }
  try { add('Database', 'info', `media ${await db.media.count()} · history ${await db.history.count()} · playlists ${await db.playlists.count()}`); } catch (e) { add('Database', 'fail', String(e)); }
  const s = getSettings();
  if (Capacitor.isNativePlatform() && s.playback.engine !== 'native') add('Player engine setting', 'fail', `engine is "${s.playback.engine}": MKV/TS will not play. Settings > Decoder > Video player engine > native`);
  add('Settings flags', 'info', `engine ${s.playback.engine} · decoder ${s.playback.decoder} · autoPip ${s.playback.autoPip} · nativeFallback ${s.playback.nativeFallback} · biometric ${s.security.biometric}`);
  return out;
}

const CHECKS = [
  'Device scan finds my videos and music', 'Video plays (MP4) with sound', 'MKV / HEVC video plays (native player)', 'Screen-recording video (720x1600) plays',
  'Portrait video fills the screen', 'Back button closes sheets, then leaves screens (not the app)', 'Picture-in-Picture on Home press', 'Thumbnails appear without freezing',
  'Resume continues from the last position', 'Next / previous in the native player', 'Rename a file on the phone', 'Move a file to another folder',
  'Trash a file (system dialog)', 'Select a Group (Folder) in the video library', 'Open with HCC Player from another app', 'Photos: scan, filters, group by',
  'Photos: move / rename / trash', 'DLNA: TV button finds my TV', 'Lock-screen controls while playing', 'Update screen finds the newest build',
  'Native player: seek bar can be dragged (MKV)', 'Native player: A-B chip loops a section', 'Native player: Marks chip saves a bookmark', 'Native player: Sub+ loads a .srt',
  'Native player: subtitle colour/size follow Settings', 'Notification: Pause / Next / Previous buttons work', 'Share: photos open the share sheet', 'Share: videos open the share sheet',
  'Photo viewer: pinch zoom and pan', 'Photo viewer: slideshow and rotate', 'Backup then Restore keeps favourite photos', 'YouTube link plays in the app',
  'Native player: swipe left/right on the picture seeks', 'Native player: Frame, Loop, Mute, Info chips', 'Native player: Audio FX equalizer changes the sound', 'Native player: Study chip saves note / doubt / formula',
  'Native player: pop quiz appears at its time', 'Native player: speed and A-B are remembered per video', 'Native player: Sub delay shifts an .srt', 'Native player: audio continues with screen off (Background audio ON)',
  'Photos: Duplicates filter and Select extra copies', 'Photos: add to Collection', 'Skip intro / outro button appears',
  'Native player: Audio delay + and - moves the sound against the picture', 'Vault: Android asks to delete originals and the files leave the Gallery', 'Vault: Out puts the file back in the Gallery', 'Safe storage: after "Turn on Safe storage" new Vault files are encrypted in .HCC_Vault and play (web player and native player)', 'Safe storage: uninstall, reinstall, Vault > "Restore your earlier Vault" > allow All files access > type the OLD PIN, and the files are back in the Vault (opens and plays)', 'Safe storage: rename or favourite an encrypted file, uninstall and reinstall, restore, and the new name / favourite is kept', 'Safe storage: watch part of a Vault video, add a bookmark and a note, leave the player, open the Vault again, uninstall and reinstall, restore: the position, history, bookmark and note are back', 'Vault > Search: a file name, a folder name and a note are found; a file of the other password section is never found', 'Vault > Videos > Rename on a folder card: the new name shows, and stays after leaving and reopening the Vault', 'Play a Vault video, go back, then tap Home: the video stops (no mini player left)', 'Backup: Vault > Backup card > Export backup to a folder (a folder HCC_Vault_Backup_... appears there), then Import it again: nothing is copied twice', 'Backup on a second phone (or after clearing the .HCC_Vault folder): Restore sheet > Import a backup folder > type the PIN: the files are back and play',
  'Vault: folder cards and Search show a picture for MKV / HEVC videos', 'Vault: screen off during a video, then back: PIN asked, then it goes on', 'Vault: video in picture-in-picture, then Home: nothing keeps playing unlocked',
  'Vault: backup card shows, Export removes it, the tile shows the date', 'Vault: after Export, type the PIN again and the card is gone',
  'Share: one video to WhatsApp, Telegram or Quick Share arrives and plays', 'Share: a folder (several files) and a photo album arrive complete',
  'Share: the button inside the MKV (native) player sends that video; in portrait the top buttons can be swiped',
  'Vault share: select a video and a photo inside the Vault, Share, confirm: they arrive and open in WhatsApp / Quick Share; Cancel sends nothing',
  'Vault: fingerprint switch on in Vault settings, leave and come back: the fingerprint opens it', 'Vault: add a new fingerprint on the phone: the Vault asks for the PIN and says fingerprint unlock is off',
  'Move to Vault: the 3-dot menu on a video, a song, a photo and a folder moves it; it leaves the Library and the Gallery',
  'Vault > Add files > Browse folders and files: open a folder, sort, search, preview, tick and move; Back steps one level at a time',
  'Native player: swipe the second button row, press Move to Vault, enter the PIN: that video moves (also after Next to another video)',
  'Folders: pin a folder from its menu; it stays first, also in the Vault file browser and after reopening the app',
  'Subtitles: with All files access on, put a .srt with the same name next to a video and play it: the subtitle shows by itself (native and web player)',
  'Headphones: play a video and a song, pull out the earphones (or switch off the earbuds): playback pauses both times',
  'Buttons: earbud / headset play-pause and next, and a keyboard (Space, arrows) control the player, also with the screen off',
  'Lock: lock the screen in the player, press Back once (it stays), press Back twice quickly (it leaves)',
] as const;
type Mark = 'pass' | 'fail' | undefined;
const CK = 'hcc.checklist3';
function loadMarks(): Record<string, Mark> { try { return JSON.parse(localStorage.getItem(CK) ?? '{}'); } catch { return {}; } }

/** Plays ONE device video in a plain <video> and reports what the WebView does. */
async function webOne(m: { key: string; name: string; ext: string; size?: number }, fx = false): Promise<{ ok: boolean; line: string }> {
  const id = m.key.split(':')[2];
  const url = `/_hcc_media_/video/${id}`;
  let fetched = '';
  try {
    const r = await fetch(url, { headers: { Range: 'bytes=0-99' } });
    const b = await r.arrayBuffer();
    fetched = `HTTP ${r.status}/${b.byteLength}B`;
  } catch (e) { fetched = `fetch FAILED ${(e as Error).message}`; }
  const v = document.createElement('video');
  v.muted = !fx; v.playsInline = true; v.preload = 'auto';
  let ctx: AudioContext | null = null;
  if (fx) { try { ctx = new AudioContext(); const src = ctx.createMediaElementSource(v); const g = ctx.createGain(); src.connect(g); g.connect(ctx.destination); await ctx.resume().catch(() => 0); } catch { /* no Web Audio */ } v.defaultPlaybackRate = 1; v.playbackRate = 1; }
  v.src = url;
  const res = await new Promise<{ ok: boolean; t: string }>((done) => {
    const fin = (ok: boolean, why: string) => { const out = `${why} err=${v.error ? v.error.code : '-'} ready=${v.readyState} ${v.videoWidth}x${v.videoHeight} t=${v.currentTime.toFixed(1)}`; v.pause(); v.removeAttribute('src'); v.load(); void ctx?.close().catch(() => 0); done({ ok, t: out }); };
    v.onerror = () => fin(false, 'ERROR');
    v.onplaying = () => setTimeout(() => fin(v.currentTime > 0.3 && !!v.videoWidth, v.currentTime > 0.3 && v.videoWidth ? 'PLAYS' : 'STUCK'), 2000);
    void v.play().catch((e) => fin(false, `REJECTED ${(e as Error).name}`));
    setTimeout(() => fin(false, 'NO START 6s'), 6000);
  });
  const mb = m.size ? `${Math.round(m.size / 1e6)}MB` : '?';
  return { ok: res.ok, line: `${fx ? 'FX ' : ''}${res.ok ? 'OK ' : 'BAD'} ${m.name} [.${m.ext} ${mb}] ${fetched} ${res.t}` };
}

/** Tests up to 12 device videos (a mix of every extension, biggest and smallest) so we can see WHICH files the web engine cannot play. */
async function webDeviceTest(): Promise<string> {
  const all = await db.media.where('source').equals('mediastore').filter((m) => m.kind === 'video').toArray();
  if (!all.length) throw new Error('no device videos in the library yet (run a device scan first)');
  const pick: typeof all = [];
  const seen = new Set<string>();
  const bySize = [...all].sort((a, b) => (a.size ?? 0) - (b.size ?? 0));
  for (const m of all) { if (!seen.has(m.ext) && pick.length < 8) { seen.add(m.ext); pick.push(m); } }
  for (const m of [bySize[0], bySize[bySize.length - 1], ...all.slice(0, 4)]) if (m && !pick.includes(m) && pick.length < 12) pick.push(m);
  const lines: string[] = []; let bad = 0;
  for (const m of pick) { const r = await webOne(m); lines.push(r.line); if (!r.ok) bad++; }
  const good = pick.find((_, i) => lines[i].startsWith('OK'));
  if (good) { const r = await webOne(good, true); lines.push(r.line + '  <- same file through the Web Audio path the app uses'); if (!r.ok) bad++; }
  const text = `${pick.length} files tested, ${bad} bad:\n` + lines.join('\n');
  if (bad) throw new Error(text);
  return text;
}

export function SelfTest() {
  const [marks, setMarks] = useState<Record<string, Mark>>(loadMarks);
  const mark = (n: string, v: Mark) => setMarks((m) => { const x = { ...m, [n]: m[n] === v ? undefined : v }; try { localStorage.setItem(CK, JSON.stringify(x)); } catch { /* storage unavailable */ } return x; });
  const [rows, setRows] = useState<R[]>([]);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState('');
  const native = Capacitor.isNativePlatform();

  const run = async () => { setBusy(true); setRows([]); try { await runAll(setRows); } catch (e) { toast(String(e)); } setBusy(false); };
  const push = (r: R) => setRows((x) => [...x.filter((y) => y.name !== r.name), r]);
  const active_test = async (name: string, fn: () => Promise<string>) => {
    setActive(name);
    try { push({ name, st: 'pass', note: await fn() }); } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      push(/not available|no biometric|hardware/i.test(msg) && name.includes('biometric') ? { name, st: 'na', note: `${msg} (this phone has no fingerprint/face lock set up: not a bug)` } : { name, st: 'fail', note: msg });
    }
    setActive('');
  };
  const tests: [string, () => Promise<string>][] = [
    ['Test: video playback pipeline', playbackTest],
    ['Test: video thumbnails', thumbProbe],
    ['Test: web engine on 12 device videos (finds the bad file)', webDeviceTest],
    ['Test: background service (3 s)', async () => { await nativeShell.startBackground({ title: 'HCC self-test' }); await sleep(3000); await nativeShell.stopBackground(); return 'started & stopped; a notification should have appeared'; }],
    ['Test: immersive mode (2 s)', async () => { await nativeShell.immersive({ on: true }); await sleep(2000); await nativeShell.immersive({ on: false }); return 'bars should have hidden for 2 s'; }],
    ['Test: biometric prompt', async () => { await nativeShell.biometricAuth({ title: 'HCC self-test' }); return 'authenticated'; }],
  ];
  const report = (rs: R[] = rows) => `HCC self-test · ${new Date().toISOString()} · build ${APP_BUILD || 'dev'}\n` + rs.map((r) => `[${r.st.toUpperCase()}] ${r.name}${r.note ? ' — ' + r.note : ''}`).join('\n')
    + `\n\nPhone checklist\n` + CHECKS.map((c) => `[${(marks[c] ?? 'not tested').toUpperCase()}] ${c}`).join('\n');
  const copy = async () => {
    try { await navigator.clipboard.writeText(report()); toast('Report copied'); }
    catch {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([report()], { type: 'text/plain' })); a.download = 'hcc-selftest.txt'; a.click(); toast('Clipboard blocked: downloaded as file');
    }
  };
  const [auto, setAuto] = useState('');
  /** One tap: all checks + every active test that needs no touch (biometric prompt is skipped), then the report is built and copied. */
  const runEverything = async () => {
    setBusy(true); setAuto(''); setRows([]);
    let acc: R[] = [];
    try { await runAll((r) => { acc = r; setRows(r); }); } catch (e) { acc = [...acc, { name: 'Checks', st: 'fail', note: String(e) }]; setRows(acc); }
    for (const [name, fn] of tests) {
      if (name.includes('biometric')) continue;
      if (!native && !name.includes('playback')) continue;
      setActive(name);
      let r: R;
      try { r = { name, st: 'pass', note: await fn() }; } catch (e) { r = { name, st: 'fail', note: String((e as Error)?.message ?? e) }; }
      acc = [...acc.filter((y) => y.name !== name), r]; setRows(acc);
    }
    setActive('');
    const text = report(acc);
    setAuto(text);
    try { await navigator.clipboard.writeText(text); toast('All tests done. Report copied: paste it to me'); } catch { toast('All tests done. Tap Copy below'); }
    setBusy(false);
  };
  const Icon = ({ s }: { s: St }) => s === 'pass' ? <Check size={16} className="text-emerald-400" /> : s === 'fail' ? <X size={16} className="text-red-400" /> : <Minus size={16} className="text-muted" />;

  return (
    <Screen title="Self-test">
      <button disabled={busy} onClick={runEverything} className="mb-2 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-4 text-base font-bold text-white disabled:opacity-50"><Play size={18} />{busy ? (active ? `Testing: ${active.replace('Test: ', '')}` : 'Running…') : 'Run ALL tests (one tap)'}</button>
      {auto && <div className="mb-3 rounded-2xl bg-surface p-3"><div className="mb-2 text-xs text-muted">Report is ready. Copy it and paste it in the chat.</div><textarea readOnly value={auto} className="h-40 w-full rounded-xl bg-surface2 p-2 text-[11px]" onFocus={(e) => e.currentTarget.select()} /><button onClick={() => { void navigator.clipboard.writeText(auto).then(() => toast('Report copied'), () => toast('Long-press the text to copy')); }} className="btn btn-primary mt-2 w-full"><Copy size={16} />Copy report</button></div>}
      <div className="flex gap-2">
        <button disabled={busy} onClick={run} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-semibold disabled:opacity-50"><Play size={16} />{busy ? 'Running…' : 'Run checks'}</button>
        <button onClick={copy} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-surface py-3 text-sm font-semibold disabled:opacity-40"><Copy size={16} />Copy report</button>
      </div>
      <Section title="Active tests">
        {tests.map(([n, fn]) => (
          <button key={n} disabled={(!native && !n.includes('playback')) || !!active || busy} onClick={() => active_test(n, fn)} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm disabled:opacity-40">
            <span>{n}</span><span className="text-xs text-muted">{!native && !n.includes('playback') ? 'Android only' : active === n ? 'running…' : 'tap'}</span>
          </button>
        ))}
      </Section>
      <Section title={`Phone checklist (${CHECKS.filter((c) => marks[c] === 'pass').length}/${CHECKS.length} passed)`}>
        {CHECKS.map((c) => (
          <div key={c} className="flex items-center gap-2 px-4 py-2.5 text-sm">
            <span className="min-w-0 flex-1">{c}</span>
            <button aria-label={`Pass: ${c}`} onClick={() => mark(c, 'pass')} className={`rounded-lg px-2.5 py-1 text-xs ${marks[c] === 'pass' ? 'bg-emerald-600 text-white' : 'bg-surface2 text-muted'}`}>Pass</button>
            <button aria-label={`Fail: ${c}`} onClick={() => mark(c, 'fail')} className={`rounded-lg px-2.5 py-1 text-xs ${marks[c] === 'fail' ? 'bg-red-600 text-white' : 'bg-surface2 text-muted'}`}>Fail</button>
          </div>
        ))}
        <Row title="Reset checklist" onClick={() => { setMarks({}); try { localStorage.removeItem(CK); } catch { /* storage unavailable */ } }} />
      </Section>
      {rows.length > 0 && <Section title="Results">
        {rows.map((r) => (
          <div key={r.name} className="flex items-start gap-3 px-4 py-2.5 text-sm">
            <span className="mt-0.5"><Icon s={r.st} /></span>
            <div className="min-w-0 flex-1"><div>{r.name}</div>{r.note && <div className="break-words text-xs text-muted">{r.note}</div>}</div>
          </div>
        ))}
      </Section>}
      <p className="px-1 text-center text-xs text-muted">Run checks, tap the active tests, mark the phone checklist, then Copy report and send it to me.</p>
    </Screen>
  );
}
