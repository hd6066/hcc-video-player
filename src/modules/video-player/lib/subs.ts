import type { Cue } from '../types';

const TS = /((?:\d+:)?\d+:\d+[,.]\d+)\s*-->\s*((?:\d+:)?\d+:\d+[,.]\d+)/;

function ts(s: string): number {
  const parts = s.replace(',', '.').split(':').map(Number);
  let t = 0;
  for (const p of parts) t = t * 60 + p;
  return t;
}

const decodeEntities = (s: string) =>
  s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"');

const clean = (s: string) => decodeEntities(s.replace(/\{\\[^}]*\}/g, '').replace(/<[^>]+>/g, '')).trim();

function parseGeneric(text: string): Cue[] {
  const cues: Cue[] = [];
  const blocks = text.replace(/\r/g, '').replace(/^﻿/, '').split(/\n{2,}/);
  for (const b of blocks) {
    const lines = b.split('\n');
    const i = lines.findIndex((l) => TS.test(l));
    if (i < 0) continue;
    const m = TS.exec(lines[i])!;
    const body = clean(lines.slice(i + 1).join('\n'));
    if (body) cues.push({ s: ts(m[1]), e: ts(m[2]), text: body });
  }
  return cues;
}

function parseAss(text: string): Cue[] {
  const cues: Cue[] = [];
  let idx = { start: 1, end: 2, text: 9 };
  let inEvents = false;
  for (const raw of text.replace(/\r/g, '').split('\n')) {
    const line = raw.trim();
    if (/^\[events\]/i.test(line)) { inEvents = true; continue; }
    if (/^\[/.test(line)) { inEvents = false; continue; }
    if (!inEvents) continue;
    if (/^format:/i.test(line)) {
      const f = line.slice(7).split(',').map((x) => x.trim().toLowerCase());
      idx = { start: f.indexOf('start'), end: f.indexOf('end'), text: f.indexOf('text') };
    } else if (/^dialogue:/i.test(line)) {
      const parts = line.slice(9).split(',');
      const body = parts.slice(idx.text).join(',').replace(/\{[^}]*\}/g, '').replace(/\\N/gi, '\n').trim();
      if (body) cues.push({ s: ts(parts[idx.start]), e: ts(parts[idx.end]), text: body });
    }
  }
  return cues.sort((a, b) => a.s - b.s);
}

/** ASS/SSA: text and timing only; styling/positioning is not rendered (stated in UI). */
export function parseSubs(text: string, name = ''): Cue[] {
  const isAss = /\.(ass|ssa)$/i.test(name) || /\[Script Info\]/i.test(text.slice(0, 2000)) || /^Dialogue:/m.test(text);
  return (isAss ? parseAss(text) : parseGeneric(text)).sort((a, b) => a.s - b.s);
}

export function decodeText(buf: ArrayBuffer): string {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1252').decode(buf); }
}

const pad = (n: number, l = 2) => String(n).padStart(l, '0');
const srtTs = (t: number) => {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60), ms = Math.round((t % 1) * 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
};
export const cuesToSrt = (cues: Cue[]) =>
  cues.map((c, i) => `${i + 1}\n${srtTs(c.s)} --> ${srtTs(c.e)}\n${c.text}\n`).join('\n');

const LANGS: Record<string, string> = { english: 'en', hindi: 'hi', spanish: 'es', french: 'fr', german: 'de', arabic: 'ar', urdu: 'ur', bengali: 'bn' };
const THREE: Record<string, string> = { eng: 'en', hin: 'hi', urd: 'ur', ben: 'bn', tam: 'ta', tel: 'te', mar: 'mr', guj: 'gu', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ara: 'ar', rus: 'ru', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh' };
export function langFromName(name: string): string {
  // "movie.en.forced.srt" -> the flag words are not the language
  const lower = name.toLowerCase().replace(/(?:[._\-\s\[(]+(?:forced|sdh|cc)[\])]?)+(?=\.(?:srt|vtt|ass|ssa)$)/, '');
  const m = lower.match(/[._\-\s\[(]([a-z]{2,3})(?:[-_][a-z]{2})?[\])._\-\s]*\.(?:srt|vtt|ass|ssa)$/);
  if (m && /^(en|hi|es|fr|de|ar|ur|bn|ta|te|mr|gu|pt|ru|ja|ko|zh|it|tr|id)$/.test(m[1])) return m[1];
  if (m && THREE[m[1]]) return THREE[m[1]];
  for (const [w, c] of Object.entries(LANGS)) if (lower.includes(w)) return c;
  return 'und';
}

export function activeCues(cues: Cue[], t: number, delay: number): Cue[] {
  const x = t - delay;
  return cues.filter((c) => x >= c.s && x <= c.e);
}
