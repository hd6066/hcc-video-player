import { useMemo } from 'react';
import { Award, Lightbulb, Lock } from 'lucide-react';
import { Thumb, openMedia } from '../ui/MediaViews';
import { fmtSize } from '../lib/util';
import { nav, q } from '../lib/router';
import { resLabel } from '../lib/selection';
import { Card, DAY, dayKey, fmtDur } from './Dashboard';
import type { DailyRow, HistoryRow, LearningRow, MediaItem, PositionRow } from '../types';

export interface DashData { daily: DailyRow[]; learning: LearningRow[]; history: HistoryRow[]; positions: PositionRow[]; media: MediaItem[] }
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function Bars({ items, unit }: { items: { label: string; v: number; sub?: string; on?: () => void }[]; unit: (v: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.v));
  return (
    <div className="space-y-2">{items.map((i) => (
      <button key={i.label} onClick={i.on} disabled={!i.on} className="block w-full text-left disabled:cursor-default">
        <div className="mb-0.5 flex justify-between text-xs"><span className="truncate pr-2">{i.label}</span><span className="shrink-0 text-muted">{i.sub ?? unit(i.v)}</span></div>
        <div className="h-2 rounded-full bg-surface2"><div className="h-full rounded-full bg-secondary" style={{ width: `${Math.max(2, (i.v / max) * 100)}%` }} /></div>
      </button>))}</div>
  );
}

export function DashboardExtras({ data, goalSec }: { data: DashData; goalSec: number }) {
  const x = useMemo(() => {
    const now = Date.now();
    const map = new Map(data.daily.map((d) => [d.day, d.seconds]));
    const sec = (back: number) => map.get(dayKey(now - back * DAY)) ?? 0;
    // weekday averages over the last 12 weeks
    const wdSum = Array(7).fill(0) as number[], wdN = Array(7).fill(0) as number[];
    for (let b = 0; b < 84; b++) { const d = (new Date(now - b * DAY).getUTCDay() + 6) % 7; wdSum[d] += sec(b); wdN[d]++; }
    const wdAvg = wdSum.map((v, i) => v / Math.max(1, wdN[i]));
    // goal dots for the last 7 days
    const dots = Array.from({ length: 7 }, (_, k) => { const b = 6 - k; return { t: now - b * DAY, hit: goalSec > 0 && sec(b) >= goalSec, v: sec(b) }; });
    const month = Array.from({ length: 30 }, (_, i) => sec(i)).reduce((a, b) => a + b, 0);
    const activeDays = Array.from({ length: 30 }, (_, i) => sec(i)).filter((v) => v > 0).length;
    const total = data.daily.reduce((a, b) => a + b.seconds, 0);
    let bestStreak = 0, run = 0;
    const days = [...data.daily].filter((d) => d.seconds > 0).map((d) => d.day).sort();
    let prev = '';
    for (const d of days) { run = prev && new Date(d).getTime() - new Date(prev).getTime() === DAY ? run + 1 : 1; bestStreak = Math.max(bestStreak, run); prev = d; }
    const finished = data.positions.filter((p) => p.completed && !p.private).length;
    const hitDays = data.daily.filter((d) => goalSec > 0 && d.seconds >= goalSec).length;
    // hour & weekday insight
    const hours = Array(24).fill(0) as number[]; for (const h of data.history) hours[new Date(h.at).getHours()]++;
    const bestHour = hours.indexOf(Math.max(...hours));
    const bestWd = wdAvg.indexOf(Math.max(...wdAvg));
    // storage by folder, quality split
    const folders = new Map<string, number>(); const res = new Map<string, number>();
    for (const m of data.media) { folders.set(m.folder || 'No folder', (folders.get(m.folder || 'No folder') ?? 0) + (m.size || 0)); if (m.kind === 'video') res.set(resLabel(m), (res.get(resLabel(m)) ?? 0) + 1); }
    const topFolders = [...folders].sort((a, b) => b[1] - a[1]).slice(0, 6);
    const quality = [...res].sort((a, b) => b[1] - a[1]);
    // in progress
    const byKey = new Map(data.media.map((m) => [m.key, m]));
    const cont = data.positions.filter((p) => !p.completed && p.position > 5 && !p.private && byKey.has(p.key)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6)
      .map((p) => ({ m: byKey.get(p.key)!, p }));
    const notStarted = data.media.filter((m) => m.kind === 'video' && !data.positions.some((p) => p.key === m.key)).length;
    return { wdAvg, dots, month, activeDays, total, bestStreak, finished, hitDays, bestHour, bestWd, hasPlays: data.history.length > 0, topFolders, quality, cont, notStarted };
  }, [data, goalSec]);

  const badges = [
    { n: '3-day streak', ok: x.bestStreak >= 3, p: x.bestStreak / 3 }, { n: '7-day streak', ok: x.bestStreak >= 7, p: x.bestStreak / 7 }, { n: '30-day streak', ok: x.bestStreak >= 30, p: x.bestStreak / 30 },
    { n: '1 hour watched', ok: x.total >= 3600, p: x.total / 3600 }, { n: '10 hours', ok: x.total >= 36000, p: x.total / 36000 }, { n: '100 hours', ok: x.total >= 360000, p: x.total / 360000 },
    { n: '10 finished', ok: x.finished >= 10, p: x.finished / 10 }, { n: '50 finished', ok: x.finished >= 50, p: x.finished / 50 },
    { n: 'Goal hit 5 days', ok: x.hitDays >= 5, p: x.hitDays / 5 }, { n: 'Goal hit 30 days', ok: x.hitDays >= 30, p: x.hitDays / 30 },
  ];
  const next = badges.filter((b) => !b.ok).sort((a, b) => b.p - a.p)[0];
  const h12 = (h: number) => `${h % 12 || 12}${h < 12 ? ' AM' : ' PM'}`;
  const insights = [
    x.hasPlays && `Most plays start around ${h12(x.bestHour)}.`,
    x.wdAvg[x.bestWd] > 0 && `${WD[x.bestWd]} is your strongest day (about ${fmtDur(x.wdAvg[x.bestWd])} on average).`,
    x.activeDays > 0 && `You watched on ${x.activeDays} of the last 30 days, ${fmtDur(x.month / 30)} per day on average.`,
    x.notStarted > 0 && `${x.notStarted} videos in your library have never been started.`,
    next && `Next badge: ${next.n} (${Math.round(next.p * 100)}% there).`,
  ].filter(Boolean) as string[];

  return (
    <>
      <Card title="Insights" right={<Lightbulb size={16} className="text-secondary" />}>
        {insights.length === 0 ? <p className="text-xs text-muted">Watch a few videos and personal insights appear here.</p> : <ul className="space-y-1.5 text-xs">{insights.map((t) => <li key={t} className="rounded-xl bg-surface2 px-3 py-2">{t}</li>)}</ul>}
      </Card>

      {x.cont.length > 0 && <Card title="Pick up where you left" right={<button className="text-[11px] text-secondary" onClick={() => nav('/continue')}>See all</button>}>
        <div className="flex gap-2.5 overflow-x-auto pb-1">{x.cont.map(({ m, p }) => (
          <button key={m.key} onClick={() => openMedia(m, x.cont.map((c) => c.m.key))} className="w-32 shrink-0 text-left active:opacity-80">
            <div className="relative"><Thumb m={m} className="h-[72px] w-32 rounded-xl" /><div className="absolute inset-x-0 bottom-0 h-1 rounded-b-xl bg-black/50"><div className="h-full rounded-bl-xl bg-secondary" style={{ width: `${Math.min(100, (p.position / Math.max(1, p.duration || m.duration)) * 100)}%` }} /></div></div>
            <div className="mt-1 truncate text-[11px]">{m.name}</div></button>))}</div>
      </Card>}

      <Card title="This week's goal" right={<span className="text-[11px] text-muted">{x.dots.filter((d) => d.hit).length}/7 days</span>}>
        <div className="flex justify-between">{x.dots.map((d) => (
          <div key={d.t} className="flex flex-col items-center gap-1" title={`${new Date(d.t).toLocaleDateString()} · ${fmtDur(d.v)}`}>
            <span className={`flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-semibold ${d.hit ? 'bg-secondary text-black' : d.v > 0 ? 'bg-primary/30' : 'bg-surface2 text-muted'}`}>{d.hit ? '✓' : d.v > 0 ? '•' : ''}</span>
            <span className="text-[10px] text-muted">{WD[(new Date(d.t).getUTCDay() + 6) % 7][0]}</span></div>))}</div>
      </Card>

      <Card title="Best days" right={<span className="text-[11px] text-muted">avg per day, 12 weeks</span>}>
        <Bars items={x.wdAvg.map((v, i) => ({ label: WD[i], v, sub: fmtDur(v) }))} unit={fmtDur} />
      </Card>

      <Card title="Achievements" right={<Award size={16} className="text-secondary" />}>
        <div className="grid grid-cols-2 gap-2">{badges.map((b) => (
          <div key={b.n} className={`rounded-2xl p-2.5 text-xs ${b.ok ? 'bg-primary/30 ring-1 ring-secondary' : 'bg-surface2 text-muted'}`}>
            <div className="flex items-center gap-1.5 font-medium">{b.ok ? <Award size={14} className="text-secondary" /> : <Lock size={13} />}{b.n}</div>
            {!b.ok && <div className="mt-1.5 h-1 rounded-full bg-black/30"><div className="h-full rounded-full bg-secondary" style={{ width: `${Math.min(100, b.p * 100)}%` }} /></div>}
          </div>))}</div>
      </Card>

      <Card title="Storage by folder">
        {x.topFolders.length === 0 ? <p className="text-xs text-muted">No files yet.</p> : <Bars items={x.topFolders.map(([f, v]) => ({ label: f.split('/').pop() || f, v, sub: fmtSize(v), on: () => nav(`/videos?f=${q(f)}`) }))} unit={fmtSize} />}
      </Card>

      {x.quality.length > 0 && <Card title="Video quality">
        <Bars items={x.quality.map(([l, v]) => ({ label: l, v, sub: `${v} videos` }))} unit={String} />
      </Card>}
    </>
  );
}
