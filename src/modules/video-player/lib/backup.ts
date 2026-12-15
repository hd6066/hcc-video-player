import { db } from '../db';
import { getSettings, patchSettings } from '../settings';
import { download } from './util';

const TABLES = ['positions', 'history', 'playlists', 'bookmarks', 'notes', 'formulas', 'quizzes', 'attempts', 'subs', 'perVideo', 'skips', 'learning', 'daily', 'profiles', 'collections'] as const;

export async function exportBackup(onlyPlaylists = false) {
  const data: Record<string, unknown> = {};
  if (onlyPlaylists) data.playlists = await db.playlists.toArray();
  else {
    for (const t of TABLES) data[t] = await (db as unknown as Record<string, { toArray(): Promise<unknown[]> }>)[t].toArray();
    // library metadata only (no media bytes, no thumbnails, no stream credentials)
    data.media = (await db.media.where('private').equals(0).toArray()).map(({ thumb, authEnc, ...m }) => { void thumb; void authEnc; return m; });
    const { security, ai, ...rest } = getSettings();
    void security; data.settings = { ...rest, ai: { ...ai, anonKey: '' } };
  }
  const payload = { app: 'hcc-video-player', version: 1, exportedAt: new Date().toISOString(), onlyPlaylists, data };
  download(new Blob([JSON.stringify(payload)], { type: 'application/json' }), `hcc-player-${onlyPlaylists ? 'playlists' : 'backup'}-${new Date().toISOString().slice(0, 10)}.json`);
}

export async function restoreBackup(file: File): Promise<string> {
  const j = JSON.parse(await file.text());
  if (j.app !== 'hcc-video-player') throw new Error('Not an HCC Video Player backup file.');
  const d = j.data as Record<string, unknown[] & Record<string, unknown>>;
  let n = 0;
  for (const t of [...TABLES, 'media'] as const) {
    const rows = d[t] as unknown[] | undefined;
    if (!rows?.length) continue;
    const table = (db as unknown as Record<string, { bulkPut(r: unknown[]): Promise<unknown> }>)[t];
    const fixed = t === 'media' ? rows.map((r) => ({ stored: 0, unsupported: 0, ...(r as object) })) : rows;
    await table.bulkPut(fixed); n += rows.length;
  }
  if (d.settings) patchSettings(d.settings as never);
  return `Restored ${n} records. Media files are not part of backups: re-add them (or re-locate) to play.`;
}
