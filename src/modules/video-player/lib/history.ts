import { db } from '../db';
import { getSettings } from '../settings';

const DAY = 86_400_000;
const HARD_CAP = 2000; // rows kept in total, so the table never grows without bound

/** Records one play. Honours the "Save watch history" switch of the Recently played screen. */
export async function recordHistory(key: string, priv: 0 | 1 | 2): Promise<void> {
  if (!getSettings().library.keepHistory) return;
  await db.history.add({ key, at: Date.now(), private: priv });
  const n = await db.history.count();
  if (n > HARD_CAP + 200) {
    const old = await db.history.orderBy('at').limit(n - HARD_CAP).primaryKeys();
    await db.history.bulkDelete(old);
  }
}

export async function removeFromHistory(keys: string[]): Promise<number> {
  return db.history.where('key').anyOf(keys).delete();
}

/** Clears history (not the videos, not the resume positions). olderThanDays omitted = everything non-private. */
export async function clearHistory(olderThanDays?: number): Promise<number> {
  const cutoff = olderThanDays ? Date.now() - olderThanDays * DAY : Infinity;
  return db.history.where('private').equals(0).and((r) => r.at < cutoff).delete();
}

/** Forget the resume position: the video leaves Continue watching and starts from 0 next time. */
export async function forgetPositions(keys: string[]): Promise<number> {
  await db.positions.where('key').anyOf(keys).delete();
  return keys.length;
}

/** Mark as fully watched: leaves Continue watching, next play starts from 0. */
export async function markWatched(keys: string[]): Promise<number> {
  return db.positions.where('key').anyOf(keys).modify((r) => { r.completed = 1; r.position = 0; });
}
