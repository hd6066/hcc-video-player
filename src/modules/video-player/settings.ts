import type { GroupMode } from './lib/group';
import { useSyncExternalStore } from 'react';
import { db } from './db';
import type { AspectMode } from './types';

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends unknown[] ? T[K] : T[K] extends object ? DeepPartial<T[K]> : T[K] };
export type GestureAction = 'none' | 'brightness' | 'volume' | 'seek';
export type Role = 'student' | 'teacher' | 'admin';
export type ProfileName = 'movie' | 'lecture' | 'music' | 'sports' | 'custom';

export interface Settings {
  theme: { mode: 'amoled' | 'dark'; primary: string; secondary: string; surface: string };
  playback: {
    defaultSpeed: number; resume: boolean; autoPlayNext: boolean; loop: 'off' | 'one' | 'all'; seekStep: number;
    aspect: AspectMode; orientation: 'auto' | 'landscape' | 'portrait' | 'sensor'; fps: number; autoSkipIntro: boolean;
    perVideo: boolean; controlsTimeout: number; decoder: 'auto' | 'hw' | 'sw'; backgroundAudio: boolean; autoPip: boolean; nativeFallback: boolean; engine: 'native' | 'auto' | 'web'; pauseOnUnplug: boolean;
  };
  controls: { frameStep: boolean; ab: boolean; speed: boolean; pip: boolean; aspect: boolean; rotate: boolean; sleep: boolean; cast: boolean; capture: boolean };
  gestures: {
    enabled: boolean; sensitivity: number; leftVertical: GestureAction; rightVertical: GestureAction;
    horizontal: 'seek' | 'none'; doubleTapSide: 'seek' | 'none'; doubleTapCenter: 'playpause' | 'none'; pinchZoom: boolean;
  };
  subtitle: { enabled: boolean; lang: string; size: number; color: string; bg: string; bgOpacity: number; outline: boolean; outlineColor: string; bottom: number; font: string; autoDetect: boolean };
  audio: { volume: number; boost: number; eqEnabled: boolean; eq: number[]; bass: number; effectsOnStreams: boolean };
  streaming: { bufferSeconds: number; retries: number };
  security: { pinHash: string; pinSalt: string; pin2Hash: string; pin2Salt: string; appLock: boolean; lockAfterMin: number; privateMode: boolean; biometric: boolean; vaultHide: boolean; backupRemindDays: number };
  ai: { enabled: boolean; endpoint: string; anonKey: string; accessToken: string; dailyLimit: number; usedDay: string; usedCount: number; lang: 'en' | 'hi' };
  dashboard: { goalMin: number };
  edu: { enabled: boolean; autoCompletePct: number; popQuizzes: boolean };
  admin: {
    role: Role; storageLimitMB: number;
    features: { ai: boolean; edu: boolean; downloads: boolean; streaming: boolean; privateFolder: boolean; compare: boolean };
  };
  library: { view: 'grid' | 'list' | 'cards'; folderView: 'list' | 'grid' | 'cards'; sort: 'name' | 'date' | 'duration' | 'size'; dir: 'asc' | 'desc'; hiddenFolders: string[]; pinnedFolders: string[]; importMode: 'auto' | 'copy' | 'link'; showHidden: boolean; autoScan: boolean; groupBy: GroupMode; keepHistory: boolean; recentLimit: number; recentDays: number };
  profile: ProfileName;
  batterySaver: 'auto' | 'on' | 'off';
  autoResumeDownloads: boolean;
}

export const DEFAULTS: Settings = {
  theme: { mode: 'amoled', primary: '#078F70', secondary: '#10B981', surface: '#1C1E23' },
  playback: {
    defaultSpeed: 1, resume: true, autoPlayNext: true, loop: 'off', seekStep: 10, aspect: 'fit', orientation: 'auto',
    fps: 30, autoSkipIntro: false, perVideo: true, controlsTimeout: 3500, decoder: 'auto', backgroundAudio: true, autoPip: true, nativeFallback: true, engine: 'native', pauseOnUnplug: true,
  },
  controls: { frameStep: true, ab: true, speed: true, pip: true, aspect: true, rotate: true, sleep: true, cast: true, capture: true },
  gestures: {
    enabled: true, sensitivity: 1, leftVertical: 'brightness', rightVertical: 'volume', horizontal: 'seek',
    doubleTapSide: 'seek', doubleTapCenter: 'playpause', pinchZoom: true,
  },
  subtitle: { enabled: true, lang: 'en', size: 22, color: '#FFFFFF', bg: '#000000', bgOpacity: 0.5, outline: true, outlineColor: '#000000', bottom: 12, font: 'system-ui', autoDetect: true },
  audio: { volume: 1, boost: 1, eqEnabled: false, eq: [0, 0, 0, 0, 0], bass: 0, effectsOnStreams: false },
  streaming: { bufferSeconds: 30, retries: 4 },
  security: { pinHash: '', pinSalt: '', pin2Hash: '', pin2Salt: '', appLock: false, lockAfterMin: 1, privateMode: false, biometric: false, vaultHide: true, backupRemindDays: 7 },
  ai: { enabled: false, endpoint: '', anonKey: '', accessToken: '', dailyLimit: 30, usedDay: '', usedCount: 0, lang: 'en' },
  dashboard: { goalMin: 60 },
  edu: { enabled: true, autoCompletePct: 90, popQuizzes: true },
  admin: {
    role: 'admin', storageLimitMB: 0,
    features: { ai: true, edu: true, downloads: true, streaming: true, privateFolder: true, compare: true },
  },
  library: { view: 'grid', folderView: 'cards', sort: 'date', dir: 'desc', hiddenFolders: [], pinnedFolders: [], importMode: 'auto', showHidden: false, autoScan: true, groupBy: 'name', keepHistory: true, recentLimit: 100, recentDays: 0 },
  profile: 'movie',
  batterySaver: 'auto',
  autoResumeDownloads: true,
};

function merge<T>(base: T, patch: unknown): T {
  if (patch == null || typeof patch !== 'object') return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, pv] of Object.entries(patch as Record<string, unknown>)) {
    const bv = out[k];
    out[k] = pv && typeof pv === 'object' && !Array.isArray(pv) && bv && typeof bv === 'object' && !Array.isArray(bv) ? merge(bv, pv) : pv;
  }
  return out as T;
}

let state: Settings = structuredClone(DEFAULTS);
const listeners = new Set<() => void>();
let saveTimer: number | undefined;

export const getSettings = () => state;

export function patchSettings(p: DeepPartial<Settings>) {
  state = merge(state, p);
  applyTheme();
  listeners.forEach((l) => l());
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { void db.settings.put({ k: 'app', v: state }); }, 250);
}

export function useSettings(): Settings {
  return useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getSettings);
}

export async function loadSettings() {
  const row = await db.settings.get('app');
  if (row) state = merge(structuredClone(DEFAULTS), row.v);
  applyTheme();
}

const hexRgb = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return '7 143 112';
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};

export function applyTheme() {
  const t = state.theme, r = document.documentElement.style;
  r.setProperty('--c-primary', hexRgb(t.primary));
  r.setProperty('--c-secondary', hexRgb(t.secondary));
  r.setProperty('--c-bg', t.mode === 'amoled' ? '0 0 0' : '16 17 20');
  r.setProperty('--c-surface', t.mode === 'amoled' ? '17 18 21' : hexRgb(t.surface));
  r.setProperty('--c-surface2', t.mode === 'amoled' ? '31 33 39' : '40 43 50');
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', t.mode === 'amoled' ? '#000000' : '#101114');
}
