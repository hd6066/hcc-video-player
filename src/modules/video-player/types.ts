export type Kind = 'video' | 'audio';
export type AspectMode = 'fit' | 'fill' | 'stretch' | 'zoom' | '16:9' | '4:3';
export interface Cue { s: number; e: number; text: string }

export interface MediaItem {
  key: string;
  name: string;
  kind: Kind;
  size: number;
  duration: number;
  width: number;
  height: number;
  lastModified: number;
  folder: string;
  ext: string;
  mime: string;
  addedAt: number;
  favorite: 0 | 1;
  hidden: 0 | 1;
  private: 0 | 1 | 2; // 0 = normal library, 1 = Vault section 1, 2 = Vault section 2 (second password)
  source: 'local' | 'url' | 'download' | 'mediastore' | 'vault'; // 'vault' = the file now lives in the app's private Vault folder
  vaultFile?: string; // file name inside the Vault folder
  vaultPath?: string; // absolute path of that file (native player)
  vaultOrig?: 0 | 1; // 1 = the original is possibly still in the Gallery (its deletion was not confirmed yet)
  url?: string;
  authEnc?: string; // encrypted JSON of request headers for protected streams
  stored: 0 | 1; // 1 = bytes copied into app storage (db.blobs)
  thumb?: Blob;
  hash?: string;
  unsupported: 0 | 1;
  playCount: number;
  lastPlayed: number;
  codecs?: { video: string[]; audio: string[] };
}

export interface PositionRow { key: string; position: number; duration: number; updatedAt: number; completed: 0 | 1; private: 0 | 1 | 2 }
export interface HistoryRow { id?: number; key: string; at: number; private: 0 | 1 | 2 }
export interface Playlist { id?: number; name: string; keys: string[]; createdAt: number }
export interface Bookmark { id?: number; key: string; t: number; label: string; kind: 'bookmark' | 'doubt' | 'chapter' | 'revise' | 'comment'; text?: string; author?: string; createdAt: number }
export interface Note { id?: number; key: string; t: number | null; text: string; createdAt: number }
export interface Formula { id?: number; title: string; body: string; key: string | null; createdAt: number }
export interface Quiz { id?: number; key: string; t: number; question: string; options: string[]; answer: number; explain?: string }
export interface Attempt { id?: number; quizId: number; key: string; choice: number; correct: 0 | 1; at: number }
export interface SubRow { id?: number; key: string; name: string; lang: string; cues: Cue[]; origin: 'file' | 'ai' | 'edit' }
export interface PerVideo { key: string; speed?: number; aspect?: AspectMode; subDelay?: number; audioDelay?: number; subId?: string | null; zoom?: number; rotation?: number }
export interface SkipRow { key: string; introS?: number; introE?: number; outroS?: number }
export interface LearningRow { key: string; watched: number; completed: 0 | 1; lastAt: number }
export interface DailyRow { day: string; seconds: number }
export interface DownloadRow { id?: number; url: string; name: string; status: 'queued' | 'downloading' | 'paused' | 'done' | 'error'; received: number; total: number; error?: string; createdAt: number; mediaKey?: string }
export interface ChunkRow { id?: number; dl: number; idx: number; blob: Blob }
export interface AttachmentRow { id?: number; key: string; name: string; mime: string; blob: Blob }
export interface AiCacheRow { id: string; result: unknown; at: number }

/** A Collection is a library folder you create: it holds videos/audio AND playlists. Virtual (nothing moves on the device). */
export interface Collection { id?: number; name: string; keys: string[]; playlistIds: number[]; createdAt: number }

/** A photo / picture from the phone gallery (separate from videos so video filters and queries are untouched). */
export interface ImageItem { key: string; name: string; ext: string; size: number; width: number; height: number; lastModified: number; addedAt: number; folder: string; mime: string; url: string; thumb: string; favorite: 0 | 1; vault?: 0 | 1 | 2; vaultFile?: string; vaultPath?: string; vaultOrig?: 0 | 1 }
