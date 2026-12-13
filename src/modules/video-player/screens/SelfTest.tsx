import { useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Check, Copy, Play, X, Minus } from 'lucide-react';
import { Screen, Section } from '../ui/ui';
import { db } from '../db';
import { getSettings } from '../settings';
import { APP_BUILD } from '../lib/update';
import { mediaStoreAvailable, nativeShell } from '../lib/mediastore';
import { nativePipSupported } from '../lib/nativePip';
import { nativePlayerAvailable } from '../lib/nativePlay';
import { biometricAvailable } from '../lib/security';
import { detectCaps } from '../lib/caps';
import { toast } from '../lib/toast';

type St = 'pass' | 'fail' | 'na' | 'info';
interface R { name: string; st: St; note: string }
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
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
    add('Picture-in-Picture supported', (await nativePipSupported()) ? 'pass' : 'fail');
    add('Biometric available', (await biometricAvailable()) ? 'pass' : 'fail', 'needs a fingerprint/face enrolled');
    add('Native Media3 player included', (await nativePlayerAvailable()) ? 'pass' : 'fail', 'fail = CI built the fallback without it');
  } else {
    for (const n of ['Media permission', 'Picture-in-Picture (native)', 'Biometric', 'Native Media3 player']) add(n, 'na', 'Android only');
  }
  const v = document.createElement('video');
  for (const [n, m] of MIMES) { const r = v.canPlayType(m); add(`Codec: ${n}`, r ? 'pass' : 'fail', r || 'not supported by this WebView'); }
  const c = detectCaps();
  add('Web: MSE (HLS.js)', c.hlsMse ? 'pass' : 'fail'); add('Web: Web Audio (equalizer)', c.webAudio ? 'pass' : 'fail');
  add('Web: Media Session', c.mediaSession ? 'pass' : 'fail'); add('Web: secure context', c.secureContext ? 'pass' : 'fail', c.secureContext ? '' : 'crypto/PIN may misbehave');
  try { const e = await navigator.storage.estimate(); add('Storage', 'info', `${Math.round((e.usage ?? 0) / 1e6)} MB used of ${Math.round((e.quota ?? 0) / 1e6)} MB`); } catch { add('Storage', 'na'); }
  try { add('Database', 'info', `media ${await db.media.count()} · history ${await db.history.count()} · playlists ${await db.playlists.count()}`); } catch (e) { add('Database', 'fail', String(e)); }
  const s = getSettings();
  add('Settings flags', 'info', `autoPip ${s.playback.autoPip} · nativeFallback ${s.playback.nativeFallback} · biometric ${s.security.biometric}`);
  return out;
}

export function SelfTest() {
  const [rows, setRows] = useState<R[]>([]);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState('');
  const native = Capacitor.isNativePlatform();

  const run = async () => { setBusy(true); setRows([]); try { await runAll(setRows); } catch (e) { toast(String(e)); } setBusy(false); };
  const push = (r: R) => setRows((x) => [...x.filter((y) => y.name !== r.name), r]);
  const active_test = async (name: string, fn: () => Promise<string>) => {
    setActive(name);
    try { push({ name, st: 'pass', note: await fn() }); } catch (e) { push({ name, st: 'fail', note: String((e as Error)?.message ?? e) }); }
    setActive('');
  };
  const tests: [string, () => Promise<string>][] = [
    ['Test: background service (3 s)', async () => { await nativeShell.startBackground({ title: 'HCC self-test' }); await sleep(3000); await nativeShell.stopBackground(); return 'started & stopped; a notification should have appeared'; }],
    ['Test: immersive mode (2 s)', async () => { await nativeShell.immersive({ on: true }); await sleep(2000); await nativeShell.immersive({ on: false }); return 'bars should have hidden for 2 s'; }],
    ['Test: biometric prompt', async () => { await nativeShell.biometricAuth({ title: 'HCC self-test' }); return 'authenticated'; }],
  ];
  const report = () => `HCC self-test · ${new Date().toISOString()}\n` + rows.map((r) => `[${r.st.toUpperCase()}] ${r.name}${r.note ? ' — ' + r.note : ''}`).join('\n');
  const copy = async () => {
    try { await navigator.clipboard.writeText(report()); toast('Report copied'); }
    catch {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([report()], { type: 'text/plain' })); a.download = 'hcc-selftest.txt'; a.click(); toast('Clipboard blocked: downloaded as file');
    }
  };
  const Icon = ({ s }: { s: St }) => s === 'pass' ? <Check size={16} className="text-emerald-400" /> : s === 'fail' ? <X size={16} className="text-red-400" /> : <Minus size={16} className="text-muted" />;

  return (
    <Screen title="Self-test">
      <div className="flex gap-2">
        <button disabled={busy} onClick={run} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-primary py-3 text-sm font-semibold disabled:opacity-50"><Play size={16} />{busy ? 'Running…' : 'Run checks'}</button>
        <button disabled={!rows.length} onClick={copy} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-surface py-3 text-sm font-semibold disabled:opacity-40"><Copy size={16} />Copy report</button>
      </div>
      <Section title="Active tests (Android only)">
        {tests.map(([n, fn]) => (
          <button key={n} disabled={!native || !!active || busy} onClick={() => active_test(n, fn)} className="flex w-full items-center justify-between px-4 py-3 text-left text-sm disabled:opacity-40">
            <span>{n}</span><span className="text-xs text-muted">{!native ? 'Android only' : active === n ? 'running…' : 'tap'}</span>
          </button>
        ))}
      </Section>
      {rows.length > 0 && <Section title="Results">
        {rows.map((r) => (
          <div key={r.name} className="flex items-start gap-3 px-4 py-2.5 text-sm">
            <span className="mt-0.5"><Icon s={r.st} /></span>
            <div className="min-w-0 flex-1"><div>{r.name}</div>{r.note && <div className="break-words text-xs text-muted">{r.note}</div>}</div>
          </div>
        ))}
      </Section>}
      <p className="px-1 text-center text-xs text-muted">Run checks, tap the 3 active tests, then Copy report and send it to me.</p>
    </Screen>
  );
}
