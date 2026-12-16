import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Flame, Target, Clock, CheckCircle2, Heart, PlayCircle, Minus, Plus, Table2, BarChart3 } from 'lucide-react';
import { db } from '../db';
import { Screen } from '../ui/ui';
import { Thumb, openMedia } from '../ui/MediaViews';
import { patchSettings, useSettings } from '../settings';
import { fmtSize, download } from '../lib/util';
import { toast } from '../lib/toast';
import type { MediaItem } from '../types';
import { DashboardExtras } from './DashboardExtras';

export const DAY = 86400000;
export const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10);
export const fmtDur = (sec: number) => {
  const m = Math.round(sec / 60);
  if (m < 1) return sec > 0 ? '<1m' : '0m';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
};

export function Card({ title, right, children, className = '' }: { title?: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`mb-3 rounded-3xl bg-surface p-4 ${className}`}>
      {(title || right) && <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold">{title}</h2>{right}</div>}
      {children}
    </section>
  );
}

function Ring({ pct, label, sub }: { pct: number; label: string; sub: string }) {
  const r = 42, c = 2 * Math.PI * r, f = Math.min(1, pct);
  return (
    <div className="relative h-28 w-28 shrink-0">
      <svg viewBox="0 0 100 100" className="h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgb(var(--c-surface2))" strokeWidth="9" />
        <circle cx="50" cy="50" r={r} fill="none" stroke="#10B981" strokeWidth="9" strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - f)} style={{ transition: 'stroke-dashoffset .8s ease' }} />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center"><span className="text-lg font-bold leading-none">{label}</span><span className="mt-1 text-[10px] text-muted">{sub}</span></div>
    </div>
  );
}

export default function Dashboard() {
  const cfg = useSettings();
  const goalSec = cfg.dashboard.goalMin * 60;
  const [range, setRange] = useState<7 | 30>(7);
  const [table, setTable] = useState(false);
  const [sel, setSel] = useState<number | null>(null);

  const data = useLiveQuery(async () => {
    const [daily, learning, history, positions, media] = await Promise.all([
      db.daily.toArray(), db.learning.toArray(), db.history.where('private').equals(0).toArray(),
      db.positions.toArray(), db.media.where('private').equals(0).toArray(),
    ]);
    return { daily, learning, history, positions, media };
  }, [], null);

  const m = useMemo(() => {
    if (!data) return null;
    const now = Date.now();
    const map = new Map(data.daily.map((d) => [d.day, d.seconds]));
    const sec = (back: number) => map.get(dayKey(now - back * DAY)) ?? 0;
    const week = Array.from({ length: 7 }, (_, i) => sec(i)).reduce((a, b) => a + b, 0);
    const prev = Array.from({ length: 7 }, (_, i) => sec(i + 7)).reduce((a, b) => a + b, 0);
    const all = data.daily.reduce((a, b) => a + b.seconds, 0);
    let streak = 0; let i = sec(0) > 0 ? 0 : 1;
    while (sec(i) > 0 && streak < 3650) { streak++; i++; }
    const best = data.daily.reduce((a, b) => Math.max(a, b.seconds), 0);
    // bars
    const bars = Array.from({ length: range }, (_, k) => { const back = range - 1 - k; const t = now - back * DAY; return { t, v: sec(back) }; });
    // heatmap: 12 weeks, columns = weeks, rows = weekday (Mon..Sun)
    const wd = (new Date(now).getUTCDay() + 6) % 7; // Monday=0
    const cells: { t: number; v: number; future: boolean }[][] = [];
    for (let w = 11; w >= 0; w--) {
      const col = [];
      for (let d = 0; d < 7; d++) {
        const back = w * 7 + (wd - d);
        col.push({ t: now - back * DAY, v: back >= 0 ? sec(back) : 0, future: back < 0 });
      }
      cells.push(col);
    }
    const maxCell = Math.max(1, ...cells.flat().map((c) => c.v));
    // hours (from play-start history)
    const hours = Array(24).fill(0) as number[];
    for (const h of data.history) hours[new Date(h.at).getHours()]++;
    // top watched
    const byKey = new Map(data.media.map((x) => [x.key, x]));
    const top = data.learning.filter((l) => l.watched > 0 && byKey.has(l.key)).sort((a, b) => b.watched - a.watched).slice(0, 5)
      .map((l) => ({ m: byKey.get(l.key) as MediaItem, s: l.watched }));
    const vids = data.media.filter((x) => x.kind === 'video').length, auds = data.media.filter((x) => x.kind === 'audio').length;
    const size = data.media.reduce((a, b) => a + (b.size || 0), 0);
    const fin = data.positions.filter((p) => p.completed && !p.private).length;
    const prog = data.positions.filter((p) => !p.completed && p.position > 5 && !p.private).length;
    const favs = data.media.filter((x) => x.favorite).length;
    const plays = data.history.length;
    return { week, prev, all, streak, best, bars, cells, maxCell, hours, top, vids, auds, size, fin, prog, favs, plays, today: sec(0) };
  }, [data, range]);

  const exportCsv = () => {
    if (!data) return;
    const rows = ['day,minutes', ...[...data.daily].sort((a, b) => a.day.localeCompare(b.day)).map((d) => `${d.day},${(d.seconds / 60).toFixed(1)}`)];
    download(new Blob([rows.join('\n')], { type: 'text/csv' }), 'hcc-watch-time.csv');
    toast('Exported hcc-watch-time.csv');
  };

  if (!m) return <Screen title="Dashboard"><div className="py-16 text-center text-sm text-muted">Loading…</div></Screen>;

  const delta = m.prev > 0 ? Math.round(((m.week - m.prev) / m.prev) * 100) : null;
  const barMax = Math.max(goalSec, ...m.bars.map((b) => b.v), 1);
  const hMax = Math.max(1, ...m.hours);
  const heat = (v: number) => (v <= 0 ? 'rgb(var(--c-surface2))' : `rgba(16,185,129,${0.25 + 0.75 * Math.min(1, v / m.maxCell)})`);
  const tot = m.vids + m.auds;
  const dC = 2 * Math.PI * 38, vf = tot ? m.vids / tot : 0;
  const empty = m.all === 0 && m.plays === 0;
  const lbl = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const setGoal = (d: number) => patchSettings({ dashboard: { goalMin: Math.max(5, Math.min(600, cfg.dashboard.goalMin + d)) } });

  return (
    <Screen title="Dashboard">
      {/* hero */}
      <section className="mb-3 overflow-hidden rounded-3xl p-4" style={{ background: 'linear-gradient(135deg,#078F70 0%,#0b5e4c 55%,#101114 130%)' }}>
        <div className="flex items-center gap-4">
          <Ring pct={goalSec ? m.today / goalSec : 0} label={fmtDur(m.today)} sub={`of ${cfg.dashboard.goalMin}m goal`} />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-white/70">This week</div>
            <div className="text-3xl font-bold leading-tight">{fmtDur(m.week)}</div>
            <div className="mt-1 text-xs text-white/80">
              {delta === null ? 'No data for last week yet' : delta >= 0 ? `▲ ${delta}% vs last week` : `▼ ${Math.abs(delta)}% vs last week`}
            </div>
            <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-black/25 px-2.5 py-1 text-xs"><Flame size={14} className="text-amber-300" />{m.streak} day streak</div>
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between rounded-2xl bg-black/20 px-3 py-2 text-xs">
          <span className="flex items-center gap-1.5"><Target size={14} />Daily goal</span>
          <span className="flex items-center gap-2">
            <button aria-label="Decrease goal" onClick={() => setGoal(-5)} className="rounded-full bg-white/15 p-1 active:scale-90"><Minus size={14} /></button>
            <b className="w-14 text-center">{cfg.dashboard.goalMin} min</b>
            <button aria-label="Increase goal" onClick={() => setGoal(5)} className="rounded-full bg-white/15 p-1 active:scale-90"><Plus size={14} /></button>
          </span>
        </div>
      </section>

      {empty && <Card><p className="text-sm text-muted">Abhi koi data nahi hai. Koi video chalao — watch time, streak aur charts yahan apne-aap bharne lagenge.</p></Card>}

      {/* stat tiles */}
      <div className="mb-3 grid grid-cols-2 gap-2">
        {[
          [<Clock size={16} key="a" />, fmtDur(m.all), 'Total watch time'],
          [<PlayCircle size={16} key="b" />, String(m.plays), 'Plays'],
          [<CheckCircle2 size={16} key="c" />, `${m.fin} · ${m.prog}`, 'Finished · In progress'],
          [<Heart size={16} key="d" />, String(m.favs), 'Favorites'],
        ].map(([i, v, l]) => (
          <div key={l as string} className="rounded-2xl bg-surface p-3"><div className="flex items-center gap-1.5 text-secondary">{i}</div><div className="mt-1 text-xl font-bold">{v}</div><div className="text-[11px] text-muted">{l}</div></div>
        ))}
      </div>

      {/* bars */}
      <Card title="Watch time" right={
        <div className="flex items-center gap-1.5">
          {([7, 30] as const).map((r) => <button key={r} onClick={() => { setRange(r); setSel(null); }} className={`rounded-full px-2.5 py-1 text-[11px] ${range === r ? 'bg-primary text-white' : 'bg-surface2 text-muted'}`}>{r}d</button>)}
          <button aria-label={table ? 'Show chart' : 'Show table'} onClick={() => setTable(!table)} className="rounded-full bg-surface2 p-1.5 text-muted">{table ? <BarChart3 size={14} /> : <Table2 size={14} />}</button>
        </div>}>
        {table ? (
          <div className="max-h-56 overflow-y-auto text-xs">
            {[...m.bars].reverse().map((b) => <div key={b.t} className="flex justify-between border-b border-white/5 py-1.5"><span className="text-muted">{lbl(b.t)}</span><span>{fmtDur(b.v)}</span></div>)}
          </div>
        ) : (
          <>
            <div className="mb-1 h-4 text-center text-xs text-secondary">{sel !== null ? `${lbl(m.bars[sel].t)} · ${fmtDur(m.bars[sel].v)}` : ' '}</div>
            <svg viewBox="0 0 280 110" className="w-full" role="img" aria-label={`Watch time for the last ${range} days`}>
              <line x1="0" x2="280" y1={90 - (goalSec / barMax) * 80} y2={90 - (goalSec / barMax) * 80} stroke="#A1A1AA" strokeOpacity=".35" strokeDasharray="3 3" />
              {m.bars.map((b, k) => {
                const st = 280 / range, w = st * 0.62, x = k * st + (st - w) / 2;
                const h = Math.max(b.v > 0 ? 3 : 0, (b.v / barMax) * 80);
                return (
                  <g key={b.t} onClick={() => setSel(sel === k ? null : k)} style={{ cursor: 'pointer' }}>
                    <rect x={k * st} y="0" width={st} height="100" fill="transparent" />
                    {h > 0 && <rect x={x} y={90 - h} width={w} height={h} rx="3" fill={b.v >= goalSec ? '#10B981' : '#078F70'} opacity={sel === null || sel === k ? 1 : 0.45} />}
                    {(range === 7 || k % 5 === 0) && <text x={k * st + st / 2} y="104" textAnchor="middle" fontSize="8" fill="#A1A1AA">{new Date(b.t).toLocaleDateString(undefined, range === 7 ? { weekday: 'short' } : { day: 'numeric' })}</text>}
                  </g>);
              })}
            </svg>
            <div className="mt-1 flex items-center gap-3 text-[10px] text-muted"><span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-secondary" />Goal met</span><span className="flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-sm bg-primary" />Below goal</span><span>- - goal line</span></div>
          </>
        )}
      </Card>

      {/* heatmap */}
      <Card title="Last 12 weeks" right={<span className="text-[11px] text-muted">Best day {fmtDur(m.best)}</span>}>
        <div className="flex gap-1">
          <div className="flex flex-col justify-between py-0.5 pr-1 text-[9px] text-muted"><span>Mon</span><span>Wed</span><span>Fri</span><span>Sun</span></div>
          <div className="flex flex-1 justify-between">
            {m.cells.map((col, w) => (
              <div key={w} className="flex flex-col gap-1">
                {col.map((c, d) => <button key={d} aria-label={`${lbl(c.t)} ${fmtDur(c.v)}`} title={`${lbl(c.t)} · ${fmtDur(c.v)}`} disabled={c.future}
                  onClick={() => setSel(null)} className="h-[18px] w-[18px] rounded-[5px]" style={{ background: c.future ? 'transparent' : heat(c.v) }} />)}
              </div>))}
          </div>
        </div>
        <div className="mt-2 flex items-center justify-end gap-1 text-[10px] text-muted">Less{[0, .25, .5, .75, 1].map((f) => <i key={f} className="inline-block h-2.5 w-2.5 rounded-[3px]" style={{ background: heat(f * m.maxCell) }} />)}More</div>
      </Card>

      {/* time of day */}
      <Card title="When you watch" right={<span className="text-[11px] text-muted">by play start</span>}>
        {m.plays === 0 ? <p className="text-xs text-muted">No plays yet.</p> : (
          <svg viewBox="0 0 240 70" className="w-full" role="img" aria-label="Plays by hour of day">
            {m.hours.map((n, h) => { const bh = Math.max(n ? 2 : 0, (n / hMax) * 50); return <g key={h}><title>{`${h}:00 · ${n} plays`}</title><rect x={h * 10 + 1.5} y={55 - bh} width="7" height={bh} rx="2" fill="#10B981" opacity={n === hMax ? 1 : 0.6} /></g>; })}
            {[0, 6, 12, 18].map((h) => <text key={h} x={h * 10 + 5} y="67" fontSize="7" fill="#A1A1AA" textAnchor="middle">{h === 0 ? '12a' : h === 12 ? '12p' : h > 12 ? `${h - 12}p` : `${h}a`}</text>)}
          </svg>)}
      </Card>

      {/* top watched */}
      <Card title="Most watched">
        {m.top.length === 0 ? <p className="text-xs text-muted">Watch something to see your top videos.</p> : (
          <div className="space-y-2.5">
            {m.top.map((t, i) => (
              <button key={t.m.key} onClick={() => openMedia(t.m, m.top.map((x) => x.m.key))} className="flex w-full items-center gap-3 text-left active:opacity-80">
                <span className="w-4 text-xs text-muted">{i + 1}</span>
                <Thumb m={t.m} className="h-10 w-16 shrink-0 rounded-lg" />
                <div className="min-w-0 flex-1"><div className="truncate text-xs">{t.m.name}</div>
                  <div className="mt-1 h-1.5 rounded-full bg-surface2"><div className="h-full rounded-full bg-secondary" style={{ width: `${(t.s / m.top[0].s) * 100}%` }} /></div></div>
                <span className="w-12 text-right text-xs text-muted">{fmtDur(t.s)}</span>
              </button>))}
          </div>)}
      </Card>

      {/* library */}
      <Card title="Library">
        <div className="flex items-center gap-4">
          <svg viewBox="0 0 100 100" className="h-24 w-24 shrink-0 -rotate-90" role="img" aria-label={`${m.vids} videos, ${m.auds} songs`}>
            <circle cx="50" cy="50" r="38" fill="none" stroke="#38BDF8" strokeWidth="14" />
            {tot > 0 && <circle cx="50" cy="50" r="38" fill="none" stroke="#10B981" strokeWidth="14" strokeDasharray={`${Math.max(0, dC * vf - 2)} ${dC}`} />}
          </svg>
          <div className="flex-1 space-y-1.5 text-xs">
            <div className="flex items-center justify-between"><span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-sm bg-secondary" />Videos</span><b>{m.vids}</b></div>
            <div className="flex items-center justify-between"><span className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: '#38BDF8' }} />Songs</span><b>{m.auds}</b></div>
            <div className="flex items-center justify-between border-t border-white/5 pt-1.5 text-muted"><span>Total size</span><b className="text-white">{fmtSize(m.size)}</b></div>
          </div>
        </div>
      </Card>
      <DashboardExtras data={data!} goalSec={goalSec} />
      <button onClick={exportCsv} className="mx-auto mb-3 block rounded-full bg-surface px-4 py-2 text-xs text-secondary active:scale-95">Export watch time (CSV)</button>
      <p className="px-2 pb-2 text-center text-[11px] text-muted">Stats sirf is device par store hote hain. Private videos aur Private mode count nahi hote.</p>
    </Screen>
  );
}
