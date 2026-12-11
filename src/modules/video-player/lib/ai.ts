import { db } from '../db';
import { getSettings, patchSettings } from '../settings';
import { todayStr } from './util';
import { fmtTime } from './util';
import type { Cue } from '../types';

/** All AI calls go to a backend endpoint (Supabase Edge Function in /supabase). The provider API key
 *  lives only in that function's secrets. The anon key below is a public client key, not a secret. */
export const aiAvailable = () => { const s = getSettings(); return s.admin.features.ai && s.ai.enabled && !!s.ai.endpoint; };

function useQuota() {
  const a = getSettings().ai, today = todayStr();
  const used = a.usedDay === today ? a.usedCount : 0;
  if (a.dailyLimit > 0 && used >= a.dailyLimit) throw new Error(`Daily AI limit (${a.dailyLimit}) reached.`);
  patchSettings({ ai: { usedDay: today, usedCount: used + 1 } });
}

async function call<T>(action: string, body: Record<string, unknown>): Promise<T> {
  const { endpoint, anonKey, accessToken } = getSettings().ai;
  if (!aiAvailable()) throw new Error('AI is turned off or no backend endpoint is configured.');
  useQuota();
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { 'x-hcc-token': accessToken } : {}), ...(anonKey ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` } : {}) },
    body: JSON.stringify({ action, ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || `Backend error ${r.status}`);
  return j.result as T;
}

export function transcriptText(cues: Cue[], maxChars = 60_000): { text: string; truncated: boolean } {
  let lines = cues.map((c) => `[${fmtTime(c.s)}] ${c.text.replace(/\n/g, ' ')}`);
  let text = lines.join('\n');
  let truncated = false;
  if (text.length > maxChars) { // merge into 30s windows
    const win = new Map<number, string[]>();
    for (const c of cues) { const k = Math.floor(c.s / 30) * 30; win.set(k, [...(win.get(k) ?? []), c.text.replace(/\n/g, ' ')]); }
    lines = [...win.entries()].map(([k, v]) => `[${fmtTime(k)}] ${v.join(' ')}`);
    text = lines.join('\n');
    if (text.length > maxChars) { text = text.slice(0, maxChars); truncated = true; }
  }
  return { text, truncated };
}

async function cached<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const hit = await db.aiCache.get(id);
  if (hit) return hit.result as T;
  const r = await fn();
  await db.aiCache.put({ id, result: r, at: Date.now() });
  return r;
}

export const aiSummary = (key: string, cues: Cue[], mode: 'short' | 'detailed' | 'points', lang: 'en' | 'hi') =>
  cached<string>(`${key}|sum|${mode}|${lang}|${cues.length}`, () => call<string>('summary', { mode, lang, ...transcriptText(cues) }));

export const aiChapters = (key: string, cues: Cue[]) =>
  cached<{ t: number; title: string }[]>(`${key}|chap|${cues.length}`, () => call('chapters', { ...transcriptText(cues) }));

export interface AskResult { answer: string; refs: { t: number; quote: string }[] }
export const aiAsk = (cues: Cue[], question: string, lang: 'en' | 'hi') => call<AskResult>('ask', { question, lang, ...transcriptText(cues) });

export async function aiTranslate(cues: Cue[], to: 'hi' | 'en', onProgress?: (p: number) => void): Promise<Cue[]> {
  const out: Cue[] = [];
  const B = 40;
  for (let i = 0; i < cues.length; i += B) {
    const batch = cues.slice(i, i + B);
    const res = await call<string[]>('translate', { to, lines: batch.map((c) => c.text) });
    if (!Array.isArray(res) || res.length !== batch.length) throw new Error('Translation response did not match the number of subtitle lines.');
    batch.forEach((c, k) => out.push({ ...c, text: String(res[k]) }));
    onProgress?.(Math.min(1, (i + B) / cues.length));
  }
  return out;
}

/** Free connectivity check: hits the backend's "ping" action, which never calls the AI provider and is not counted against the daily limit. */
export async function aiPing(): Promise<string> {
  const { endpoint, anonKey, accessToken } = getSettings().ai;
  if (!endpoint) throw new Error('Enter the backend endpoint first.');
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(accessToken ? { 'x-hcc-token': accessToken } : {}), ...(anonKey ? { apikey: anonKey, Authorization: `Bearer ${anonKey}` } : {}) },
    body: JSON.stringify({ action: 'ping' }),
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error(j.error || 'Rejected (401): check the anon key and access token.');
  if (r.status === 404) throw new Error('Function not found (404): deploy video-ai or fix the URL.');
  if (!r.ok || j.error) throw new Error(j.error || `Backend error ${r.status}`);
  return 'Backend reachable';
}
