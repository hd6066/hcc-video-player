import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Contract for the native Android engine (AndroidX Media3 / ExoPlayer) Capacitor plugin.
 * The Kotlin/Java side is NOT part of this build (see docs/ANDROID_NATIVE.md). The web build
 * probes `ping()`; when the plugin is absent the UI shows the native-only features as unavailable.
 */
export interface HccMedia3Plugin {
  ping(): Promise<{ version: string }>;
  listDecoders(): Promise<{ decoders: { name: string; mime: string; hardware: boolean }[] }>;
  scanMedia(): Promise<{ items: { uri: string; name: string; size: number; duration: number; folder: string }[] }>;
  play(o: { uri: string; headers?: Record<string, string>; decoder?: 'auto' | 'hw' | 'sw'; startMs?: number }): Promise<void>;
  setAudioDelay(o: { ms: number }): Promise<void>;
  setEqualizer(o: { bands: number[]; bass: number; virtualizer: number }): Promise<void>;
  enterPip(): Promise<void>;
  startBackgroundService(): Promise<void>;
  biometricUnlock(): Promise<{ ok: boolean }>;
}

export const HccMedia3 = registerPlugin<HccMedia3Plugin>('HccMedia3');
export const isNativePlatform = () => Capacitor.isNativePlatform();

export async function nativeEngineAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try { await HccMedia3.ping(); return true; } catch { return false; }
}
