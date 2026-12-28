import { getSettings } from '../settings';

/* Backup reminder for the encrypted Vault. Only a card inside the Vault: a phone notification would give the Vault away.
 * What is kept: the time of the last complete export and the (random) names of the encrypted files it copied. */
const KEY = 'hcc.vbackup';
const DAY = 86_400_000;
interface Rec { at: number; files: string[]; later: Record<string, number> }
const read = (): Rec => {
  try {
    const r = JSON.parse(localStorage.getItem(KEY) ?? '') as Partial<Rec>;
    return { at: Number(r.at) || 0, files: Array.isArray(r.files) ? r.files : [], later: r.later ?? {} };
  } catch { return { at: 0, files: [], later: {} }; }
};
const write = (r: Rec) => { try { localStorage.setItem(KEY, JSON.stringify(r)); } catch { /* storage full: the card simply shows again */ } };

/** After an export in which every file was copied. */
export function noteBackup(files: string[], now = Date.now()) { write({ at: now, files, later: {} }); }

/** files = the encrypted files of the open section. missing = not in the last export; due = show the card now. */
export function backupStatus(section: number, files: string[], now = Date.now()) {
  const r = read();
  const done = new Set(r.files);
  const missing = files.filter((f) => !done.has(f)).length;
  const days = getSettings().security.backupRemindDays;
  const due = days > 0 && missing > 0 && now >= (r.later[section] ?? 0) && (!r.at || now - r.at >= days * DAY);
  return { at: r.at, missing, due };
}

/** "Later": quiet for one reminder period, for this section only. */
export function snoozeBackup(section: number, now = Date.now()) {
  const r = read();
  r.later[section] = now + (getSettings().security.backupRemindDays || 7) * DAY;
  write(r);
}
/** The period was changed in Vault settings: earlier "Later" taps no longer count. */
export function clearSnooze() { const r = read(); r.later = {}; write(r); }

export const backupDay = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
