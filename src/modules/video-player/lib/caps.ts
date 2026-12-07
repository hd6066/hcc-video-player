/** Honest capability detection for the WEB engine. Nothing here is assumed; it is probed. */
export interface Caps {
  engine: 'web';
  pip: boolean;
  remotePlayback: boolean;
  hdrDisplay: boolean;
  hlsMse: boolean;
  fullscreen: boolean;
  orientationLock: boolean;
  directoryPicker: boolean;
  filePicker: boolean;
  audioTracks: boolean;
  frameCallback: boolean;
  mediaSession: boolean;
  battery: boolean;
  storageEstimate: boolean;
  webAudio: boolean;
  secureContext: boolean;
}

export function detectCaps(): Caps {
  const v = document.createElement('video') as HTMLVideoElement & { remote?: unknown };
  return {
    engine: 'web',
    pip: !!document.pictureInPictureEnabled,
    remotePlayback: !!v.remote,
    hdrDisplay: matchMedia('(dynamic-range: high)').matches,
    hlsMse: typeof MediaSource !== 'undefined',
    fullscreen: !!document.documentElement.requestFullscreen,
    orientationLock: !!(screen.orientation && 'lock' in screen.orientation),
    directoryPicker: 'showDirectoryPicker' in window,
    filePicker: 'showOpenFilePicker' in window,
    audioTracks: 'audioTracks' in HTMLMediaElement.prototype,
    frameCallback: 'requestVideoFrameCallback' in HTMLVideoElement.prototype,
    mediaSession: 'mediaSession' in navigator,
    battery: 'getBattery' in navigator,
    storageEstimate: !!navigator.storage?.estimate,
    webAudio: 'AudioContext' in window || 'webkitAudioContext' in window,
    secureContext: window.isSecureContext,
  };
}

export interface CodecRow {
  codec: string;
  hd: Support | null;
  uhd: Support | null;
  k8: Support | null;
  hdr: Support | null;
}
export interface Support { supported: boolean; smooth: boolean; efficient: boolean }

const CODECS: { name: string; type: string; hdr?: string }[] = [
  { name: 'H.264 / AVC', type: 'video/mp4; codecs="avc1.640033"' },
  { name: 'H.265 / HEVC', type: 'video/mp4; codecs="hvc1.1.6.L153.B0"', hdr: 'video/mp4; codecs="hvc1.2.4.L153.B0"' },
  { name: 'VP8', type: 'video/webm; codecs="vp8"' },
  { name: 'VP9', type: 'video/webm; codecs="vp09.00.51.08"', hdr: 'video/webm; codecs="vp09.02.51.10"' },
  { name: 'AV1', type: 'video/mp4; codecs="av01.0.12M.08"', hdr: 'video/mp4; codecs="av01.0.12M.10"' },
];

async function probe(contentType: string, w: number, h: number, bitrate: number, hdr = false): Promise<Support | null> {
  const mc = navigator.mediaCapabilities;
  if (!mc?.decodingInfo) return null;
  try {
    const cfg: MediaDecodingConfiguration = {
      type: 'file',
      video: {
        contentType, width: w, height: h, bitrate, framerate: 30,
        ...(hdr ? { transferFunction: 'pq', colorGamut: 'rec2020' } : {}),
      } as VideoConfiguration,
    };
    const r = await mc.decodingInfo(cfg);
    return { supported: r.supported, smooth: r.smooth, efficient: r.powerEfficient };
  } catch { return { supported: false, smooth: false, efficient: false }; }
}

export async function codecMatrix(): Promise<CodecRow[]> {
  return Promise.all(CODECS.map(async (c) => ({
    codec: c.name,
    hd: await probe(c.type, 1920, 1080, 8_000_000),
    uhd: await probe(c.type, 3840, 2160, 25_000_000),
    k8: await probe(c.type, 7680, 4320, 80_000_000),
    hdr: c.hdr ? await probe(c.hdr, 3840, 2160, 25_000_000, true) : null,
  })));
}

export function containerSupport(): [string, string][] {
  const v = document.createElement('video');
  const list: [string, string, string][] = [
    ['MP4', 'mp4', 'video/mp4'], ['MKV', 'mkv', 'video/x-matroska'], ['AVI', 'avi', 'video/x-msvideo'],
    ['MOV', 'mov', 'video/quicktime'], ['WebM', 'webm', 'video/webm'], ['MPEG-TS', 'ts', 'video/mp2t'], ['3GP', '3gp', 'video/3gpp'],
  ];
  return list.map(([name, , mime]) => [name, v.canPlayType(mime)] as [string, string]);
}

export function audioSupport(): [string, boolean][] {
  const a = document.createElement('audio');
  const list: [string, string][] = [
    ['AAC', 'audio/mp4; codecs="mp4a.40.2"'], ['MP3', 'audio/mpeg'], ['Opus', 'audio/ogg; codecs="opus"'],
    ['Vorbis', 'audio/ogg; codecs="vorbis"'], ['FLAC', 'audio/flac'], ['AC-3 (Dolby Digital)', 'audio/mp4; codecs="ac-3"'],
    ['E-AC-3', 'audio/mp4; codecs="ec-3"'],
  ];
  return list.map(([name, t]) => [name, a.canPlayType(t) !== ''] as [string, boolean]);
}

export const hdrDisplay = () => matchMedia('(dynamic-range: high)').matches;

/** Reasons shown next to features the WEB build genuinely cannot provide. */
export const WEB_UNAVAILABLE = {
  stt: 'Speech-to-text needs a backend transcription service; it is not part of this package. Only existing subtitles are used as transcript.',
  autoScan: 'Browsers cannot scan the whole device. Use "Add folder" (you choose the folder) or "Add files". Automatic MediaStore scanning needs the native Android plugin.',
  biometric: 'Biometric unlock needs the native Android plugin (BiometricPrompt). Not available in the web build.',
  cloud: 'Cloud backup/sync is not implemented. Backups are local JSON files. (Supabase schema is provided in docs for a future sync.)',
  trueBackgroundAudio: 'Android WebView may pause audio when the app is backgrounded. Guaranteed background playback needs a native foreground service.',
  virtualizer: 'The Web Audio API has no virtualizer effect. Android native AudioEffect would be required.',
  audioDelayNegative: 'The web engine can delay audio (positive values) but cannot advance it ahead of the video.',
  decoderSelect: 'Browsers choose the decoder themselves. Manual HW/SW selection needs the native Media3 engine.',
  dlna: 'DLNA/UPnP discovery is not available to web apps; it needs a native plugin.',
  multiWindow: 'Multi-window is an Android Activity setting (resizeableActivity); it is not controllable from web code.',
  externalPlayer: 'Handing a file to another app needs an Android intent (native plugin).',
} as const;
