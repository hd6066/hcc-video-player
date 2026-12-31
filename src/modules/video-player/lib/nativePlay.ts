import { recordHistory } from './history';
import { Capacitor } from '@capacitor/core';
import { db } from '../db';
import { getSettings } from '../settings';
import { decryptText } from './crypto';
import { nativeShell } from './mediastore';
import { nativeShareable } from './share';
import { holdMediaKeys } from './nativePip';
import { player } from '../engine/player';
import { moveToVaultFromNative } from './toVault';
import { byLanguage, findSidecars } from './autoSubs';
import { isEncFile, safePlayerOk } from './vault';
import { toast } from './toast';
import type { MediaItem } from '../types';
import { todayStr } from './util';

/** Containers the Android WebView often cannot play but Media3/ExoPlayer can. (AVI and WMV are not supported by ExoPlayer either.) */
export const NATIVE_EXT = new Set(['mkv', 'mka', 'ts', 'm2ts', 'mts', 'flv', 'mpg', 'mpeg', 'vob']);

let avail: Promise<boolean> | null = null;
export function nativePlayerAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return Promise.resolve(false);
  avail ??= nativeShell.nativePlayerAvailable().then((r) => !!r.ok).catch(() => false);
  return avail;
}

/** Native URI for items the native player can open directly. Picked files live inside the web storage, so they are not reachable. */
export function nativeUri(m: MediaItem): string | null {
  if (m.source === 'mediastore') {
    const [, kind, id] = m.key.split(':');
    return id ? `content://media/external/${kind === 'audio' ? 'audio' : 'video'}/media/${id}` : null;
  }
  if (m.source === 'vault' && isEncFile(m.vaultFile)) return safePlayerOk() ? `hccvault://${m.vaultFile}` : null; // encrypted: decrypted on the fly by the native player
  if (m.source === 'vault' && m.vaultPath) return `file://${m.vaultPath}`;
  if (m.source === 'url' && m.url && !/\.(m3u8|mpd)(\?|$)/i.test(m.url)) return m.url;
  return null;
}
export const canPlayNative = (m: MediaItem) => !!nativeUri(m);

/** Auto route: only for the containers listed above, when the user left the option on. */
export async function shouldUseNative(m: MediaItem): Promise<boolean> {
  if (!Capacitor.isNativePlatform() || m.kind !== 'video' || !canPlayNative(m)) return false;
  const pb = getSettings().playback;
  if (pb.engine === 'web') return false;
  if (pb.engine === 'auto' && (!pb.nativeFallback || !NATIVE_EXT.has((m.ext || '').toLowerCase()))) return false;
  return nativePlayerAvailable(); // engine 'native': every file the native player can reach
}

type SavedSub = { uri: string; name: string };
const subKey = (k: string) => `hcc.nsub.${k}`;
function loadSubs(key: string): SavedSub[] { try { return JSON.parse(localStorage.getItem(subKey(key)) ?? '[]'); } catch { return []; } }
function saveSub(key: string, uri: string, name: string) { try { const l = loadSubs(key).filter((s) => s.uri !== uri); l.push({ uri, name }); localStorage.setItem(subKey(key), JSON.stringify(l.slice(-5))); } catch { /* storage unavailable */ } }

/** Opens the native player (with the whole queue, so next / previous / auto-next work) and stores every item's resume position afterwards.
 *  Returns 'left' when "Move to Vault" was pressed and the web player route under it was already closed (do not go back again). */
export async function playNative(m: MediaItem, queueKeys?: string[]): Promise<boolean | 'left'> {
  const uri = nativeUri(m); if (!uri) return false;
  let headers: Record<string, string> | undefined;
  if (m.authEnc) { try { headers = JSON.parse(await decryptText(m.authEnc)); } catch { toast('Saved credentials could not be decrypted'); } }
  // queue = items of the list that the native player can reach (videos only), current item included
  const rows = (queueKeys?.length ? (await db.media.bulkGet(queueKeys)).filter(Boolean) as MediaItem[] : [m]).filter((x) => x.kind === 'video' && !!nativeUri(x));
  if (!rows.some((x) => x.key === m.key)) rows.unshift(m);
  const cap = 200, at = Math.max(0, rows.findIndex((x) => x.key === m.key));
  const from = Math.max(0, Math.min(at - 20, rows.length - cap)), part = rows.slice(from, from + cap);
  const poss = await db.positions.bulkGet(part.map((x) => x.key));
  const queue = part.map((x, i) => ({ uri: nativeUri(x) as string, title: x.name, startMs: poss[i] && !poss[i]!.completed ? poss[i]!.position * 1000 : 0 }));
  const index = part.findIndex((x) => x.key === m.key);
  const startMs = queue[index]?.startMs ?? 0;
  try {
    // bookmarks / chapters / doubts of every queued video, and external subtitles chosen earlier
    const marks = await db.bookmarks.where('key').anyOf(part.map((x) => x.key)).toArray();
    const marksIn = JSON.stringify(marks.map((b) => ({ i: part.findIndex((x) => x.key === b.key), t: Math.floor(b.t), l: b.label || b.kind })).filter((b) => b.i >= 0));
    const chosen = part.flatMap((x, i) => loadSubs(x.key).map((s) => ({ i, uri: s.uri, name: s.name })));
    // files found next to the videos; the native player shows the first one, so they are only sent when subtitles are on by default
    const sub = getSettings().subtitle;
    const found = sub.autoDetect && sub.enabled ? byLanguage((await findSidecars(part)).files) : [];
    const subsIn = JSON.stringify([...chosen, ...found.filter((f) => !chosen.some((c) => c.i === f.i && c.name === f.name)).map((f) => ({ i: f.i, uri: f.uri, name: f.name }))]);
    const sk = await db.skips.bulkGet(part.map((x) => x.key));
    const skipsIn = JSON.stringify(sk.map((r, i) => {
      if (!r) return null;
      const hasIntro = r.introS != null && r.introE != null && r.introE > r.introS;
      if (!hasIntro && r.outroS == null) return null;
      return { i, s: hasIntro ? r.introS : -1, e: hasIntro ? r.introE : -1, o: r.outroS ?? -1 };
    }).filter(Boolean));
    const S = getSettings();
    const keys = part.map((x) => x.key);
    const idxOf = (k: string | null) => (k == null ? -1 : keys.indexOf(k));
    const edu = S.edu.enabled;
    const [notes, formulas, quizzes, pv] = await Promise.all([
      db.notes.where('key').anyOf(keys).toArray(), db.formulas.toArray(), edu ? db.quizzes.where('key').anyOf(keys).toArray() : Promise.resolve([]), S.playback.perVideo ? db.perVideo.bulkGet(keys) : Promise.resolve([]),
    ]);
    const abRows = keys.map((k, i) => { try { const v = JSON.parse(localStorage.getItem(`hcc.nab.${k}`) ?? 'null'); return v && v.b > v.a ? { i, a: v.a, b: v.b } : null; } catch { return null; } }).filter(Boolean);
    const studyIn = JSON.stringify({
      gest: S.gestures, popQuiz: edu && S.edu.popQuizzes,
      notes: notes.map((x) => ({ i: idxOf(x.key), t: x.t == null ? -1 : Math.floor(x.t), text: x.text })).filter((x) => x.i >= 0),
      formulas: formulas.filter((f) => f.key == null || keys.includes(f.key)).map((f) => ({ i: idxOf(f.key), title: f.title, body: f.body })),
      quiz: quizzes.map((q) => ({ id: q.id, i: idxOf(q.key), t: q.t, question: q.question, options: q.options, answer: q.answer, explain: q.explain ?? '' })).filter((q) => q.i >= 0),
      speed: (pv as (import('../types').PerVideo | undefined)[]).map((p, i) => (p && p.speed ? { i, v: p.speed } : null)).filter(Boolean),
      ab: abRows,
      subDelay: (pv as (import('../types').PerVideo | undefined)[]).map((p, i) => (p && p.subDelay ? { i, v: p.subDelay } : null)).filter(Boolean),
      audioDelay: (pv as (import('../types').PerVideo | undefined)[]).map((p, i) => (p && p.audioDelay ? { i, v: Math.round(p.audioDelay) } : null)).filter(Boolean),
    });
    const t0 = Date.now();
    const pbs = getSettings().playback;
    // music left playing in the mini player would sound on top of the video, and earbud buttons must reach the new player
    if (player.getState().playing) player.pause();
    holdMediaKeys(true);
    const r = await nativeShell.openNative({ pauseOnUnplug: pbs.pauseOnUnplug, seekStep: pbs.seekStep, speedDef: pbs.defaultSpeed, loop: pbs.loop, aspect: pbs.aspect, autoSkip: pbs.autoSkipIntro, skipsIn, studyIn, bgAudio: pbs.backgroundAudio, shareOk: part.map((x) => (nativeShareable(x) ? '1' : '0')).join(''), vaultOk: part.map((x) => (S.admin.features.privateFolder && !x.private ? '1' : '0')).join(''), uri, title: m.name, startMs, headers, queue: part.length > 1 ? queue : undefined, index, decoder: getSettings().playback.decoder, marksIn, subsIn, subStyle: JSON.stringify(getSettings().subtitle) });
    for (const mk of r.marks ?? []) {
      const it = part[mk.i]; if (!it || (getSettings().security.privateMode && !it.private)) continue;
      await db.bookmarks.add({ key: it.key, t: mk.ms / 1000, label: 'Bookmark (native player)', kind: 'bookmark', createdAt: Date.now() });
    }
    for (const s of r.subs ?? []) { const it = part[s.i]; if (it) saveSub(it.key, s.uri, s.name); }
    const priv = getSettings().security.privateMode;
    const save = async (it: MediaItem, posMs: number, durMs: number, done: boolean) => {
      if (priv && !it.private) return;
      if (!done && posMs < 3000) return;
      const dur = durMs > 0 ? durMs / 1000 : it.duration;
      const fin = done || (dur > 0 && posMs / 1000 >= dur - 5) ? 1 : 0;
      await db.positions.put({ key: it.key, position: fin ? 0 : posMs / 1000, duration: dur, updatedAt: Date.now(), completed: fin as 0 | 1, private: it.private });
      await recordHistory(it.key, it.private);
    };
    if (r.items?.length) {
      for (let i = 0; i < part.length && i < r.items.length; i++) await save(part[i], r.items[i].positionMs, r.items[i].durationMs, r.items[i].done);
    } else {
      await save(m, r.positionMs ?? 0, r.durationMs ?? 0, !!r.ended);
    }
    const priv2 = getSettings().security.privateMode;
    for (const line of r.study ?? []) {
      try {
        const o = JSON.parse(line) as { k: string; i: number; t?: number; text?: string; title?: string; body?: string; quizId?: number; choice?: number; correct?: 0 | 1; v?: number; a?: number; b?: number };
        const it = part[o.i]; if (!it || (priv2 && !it.private)) continue;
        if (o.k === 'note') await db.notes.add({ key: it.key, t: o.t ?? null, text: o.text ?? '', createdAt: Date.now() });
        else if (o.k === 'doubt') await db.bookmarks.add({ key: it.key, t: o.t ?? 0, label: (o.text ?? '').slice(0, 60), kind: 'doubt', text: o.text ?? '', createdAt: Date.now() });
        else if (o.k === 'formula') await db.formulas.add({ title: o.title ?? 'Formula', body: o.body ?? '', key: it.key, createdAt: Date.now() });
        else if (o.k === 'attempt' && o.quizId != null && o.quizId >= 0) await db.attempts.add({ quizId: o.quizId, key: it.key, choice: o.choice ?? 0, correct: o.correct ?? 0, at: Date.now() });
        else if (o.k === 'speed' && o.v) { const pvr = (await db.perVideo.get(it.key)) ?? { key: it.key }; await db.perVideo.put({ ...pvr, speed: o.v }); }
        else if (o.k === 'audiodelay') { const pvr = (await db.perVideo.get(it.key)) ?? { key: it.key }; await db.perVideo.put({ ...pvr, audioDelay: Math.max(-2000, Math.min(2000, o.v ?? 0)) }); }
        else if (o.k === 'subdelay') { const pvr = (await db.perVideo.get(it.key)) ?? { key: it.key }; await db.perVideo.put({ ...pvr, subDelay: o.v ?? 0 }); }
        else if (o.k === 'ab') { if ((o.a ?? -1) >= 0 && (o.b ?? -1) > (o.a ?? 0)) localStorage.setItem(`hcc.nab.${it.key}`, JSON.stringify({ a: o.a, b: o.b })); else localStorage.removeItem(`hcc.nab.${it.key}`); }
      } catch { /* skip a bad line */ }
    }
    // learning time and daily goal: forward progress of each video, never more than the session length
    try {
      const sessionS = (Date.now() - t0) / 1000;
      const items = r.items?.length ? r.items : [{ positionMs: r.positionMs ?? 0, durationMs: r.durationMs ?? 0, done: !!r.ended }];
      let left = sessionS;
      for (let i = 0; i < part.length && i < items.length && left > 0; i++) {
        const it = part[i]; if (priv2 && !it.private) continue;
        const gained = Math.min(left, Math.max(0, items[i].positionMs - queue[i].startMs) / 1000);
        if (gained < 3) continue;
        left -= gained;
        const row = (await db.learning.get(it.key)) ?? { key: it.key, watched: 0, completed: 0 as 0 | 1, lastAt: 0 };
        const dur = items[i].durationMs > 0 ? items[i].durationMs / 1000 : it.duration;
        const pct = dur ? (items[i].positionMs / 1000 / dur) * 100 : 0;
        const nowDone = row.completed || items[i].done || (getSettings().edu.enabled && pct >= getSettings().edu.autoCompletePct) ? 1 : 0;
        await db.learning.put({ ...row, watched: row.watched + gained, lastAt: Date.now(), completed: nowDone as 0 | 1 });
        const day = todayStr(); const d = (await db.daily.get(day)) ?? { day, seconds: 0 };
        await db.daily.put({ day, seconds: d.seconds + gained });
      }
    } catch { /* analytics must never break the player */ }
    if (r.error) toast(`Native player error: ${r.error}`, 6000);
    // "Move to Vault" was pressed in the player: positions are saved above, so they move into the Vault with the file
    const moveIt = r.vaultIndex != null ? part[r.vaultIndex] : undefined;
    if (moveIt && (await moveToVaultFromNative(moveIt.key))) return 'left';
    return true;
  } catch (e) {
    toast((e as Error).message || 'Could not open the native player', 5000);
    return false;
  } finally {
    holdMediaKeys(false);
    player.syncMediaKeys();
  }
}
