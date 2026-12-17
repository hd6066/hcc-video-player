import Dexie, { type Table } from 'dexie';
import type {
  AiCacheRow, Attempt, AttachmentRow, Bookmark, ChunkRow, DailyRow, DownloadRow, Formula, HistoryRow,
  LearningRow, ImageItem, MediaItem, Collection, Note, PerVideo, Playlist, PositionRow, Quiz, SkipRow, SubRow,
} from './types';

/** Separate IndexedDB database so the module stays independent of the host app's Dexie DB. */
export class HccPlayerDB extends Dexie {
  media!: Table<MediaItem, string>;
  images!: Table<ImageItem, string>;
  blobs!: Table<{ key: string; blob: Blob }, string>;
  handles!: Table<{ key: string; handle: unknown }, string>;
  positions!: Table<PositionRow, string>;
  history!: Table<HistoryRow, number>;
  playlists!: Table<Playlist, number>;
  bookmarks!: Table<Bookmark, number>;
  notes!: Table<Note, number>;
  formulas!: Table<Formula, number>;
  quizzes!: Table<Quiz, number>;
  attempts!: Table<Attempt, number>;
  subs!: Table<SubRow, number>;
  perVideo!: Table<PerVideo, string>;
  skips!: Table<SkipRow, string>;
  learning!: Table<LearningRow, string>;
  daily!: Table<DailyRow, string>;
  downloads!: Table<DownloadRow, number>;
  dlChunks!: Table<ChunkRow, number>;
  attachments!: Table<AttachmentRow, number>;
  settings!: Table<{ k: string; v: unknown }, string>;
  profiles!: Table<{ name: string; data: unknown }, string>;
  keys!: Table<{ id: string; key: CryptoKey }, string>;
  aiCache!: Table<AiCacheRow, string>;
  collections!: Table<Collection, number>;

  constructor() {
    super('hcc-video-player');
    this.version(1).stores({
      media: 'key, kind, folder, favorite, private, hidden, lastPlayed, addedAt, hash, size, source',
      blobs: 'key',
      handles: 'key',
      positions: 'key, updatedAt, completed, private',
      history: '++id, key, at, private',
      playlists: '++id, name',
      bookmarks: '++id, key, kind, t',
      notes: '++id, key',
      formulas: '++id, key',
      quizzes: '++id, key',
      attempts: '++id, quizId, key',
      subs: '++id, key',
      perVideo: 'key',
      skips: 'key',
      learning: 'key, completed',
      daily: 'day',
      downloads: '++id, status',
      dlChunks: '++id, dl, [dl+idx]',
      attachments: '++id, key',
      settings: 'k',
      profiles: 'name',
      keys: 'id',
      aiCache: 'id',
    });
    this.version(2).stores({ collections: '++id, name' });
    this.version(3).stores({ images: 'key, folder, addedAt, lastModified, size, favorite' });
  }
}

export const db = new HccPlayerDB();
