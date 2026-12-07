/** Header scan for codec names (no full demuxer). Result is labelled "detected by header scan" in the UI. */
const MP4_IDS: [string, 'v' | 'a', string][] = [
  ['avc1', 'v', 'H.264'], ['avc3', 'v', 'H.264'], ['hvc1', 'v', 'H.265/HEVC'], ['hev1', 'v', 'H.265/HEVC'],
  ['av01', 'v', 'AV1'], ['vp09', 'v', 'VP9'], ['vp08', 'v', 'VP8'],
  ['mp4a', 'a', 'AAC'], ['ac-3', 'a', 'AC-3'], ['ec-3', 'a', 'E-AC-3'], ['Opus', 'a', 'Opus'], ['fLaC', 'a', 'FLAC'],
];
const MKV_IDS: [string, 'v' | 'a', string][] = [
  ['V_MPEG4/ISO/AVC', 'v', 'H.264'], ['V_MPEGH/ISO/HEVC', 'v', 'H.265/HEVC'], ['V_VP9', 'v', 'VP9'], ['V_VP8', 'v', 'VP8'], ['V_AV1', 'v', 'AV1'],
  ['A_AAC', 'a', 'AAC'], ['A_AC3', 'a', 'AC-3'], ['A_EAC3', 'a', 'E-AC-3'], ['A_DTS', 'a', 'DTS'], ['A_OPUS', 'a', 'Opus'],
  ['A_VORBIS', 'a', 'Vorbis'], ['A_FLAC', 'a', 'FLAC'], ['A_TRUEHD', 'a', 'TrueHD'],
];
const AVI_IDS: [string, 'v' | 'a', string][] = [
  ['H264', 'v', 'H.264'], ['XVID', 'v', 'MPEG-4 (Xvid)'], ['DIVX', 'v', 'MPEG-4 (DivX)'], ['MJPG', 'v', 'Motion JPEG'],
];

const REPRESENTATIVE: Record<string, string> = {
  'H.264': 'video/mp4; codecs="avc1.640033"', 'H.265/HEVC': 'video/mp4; codecs="hvc1.1.6.L153.B0"',
  VP8: 'video/webm; codecs="vp8"', VP9: 'video/webm; codecs="vp09.00.51.08"', AV1: 'video/mp4; codecs="av01.0.12M.08"',
  AAC: 'audio/mp4; codecs="mp4a.40.2"', Opus: 'audio/ogg; codecs="opus"', Vorbis: 'audio/ogg; codecs="vorbis"', FLAC: 'audio/flac',
  'AC-3': 'audio/mp4; codecs="ac-3"', 'E-AC-3': 'audio/mp4; codecs="ec-3"',
};

/** true/false when the browser can say, null when unknown (e.g. DTS, TrueHD, Xvid). */
export function codecPlayable(name: string): boolean | null {
  const t = REPRESENTATIVE[name];
  if (!t) return null;
  if (typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(t)) return true;
  return document.createElement('video').canPlayType(t) !== '';
}

export async function sniffCodecs(blob: Blob, extIn?: string): Promise<{ video: string[]; audio: string[] }> {
  const head4 = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
  const ext = extIn ?? (head4[0] === 0x1a && head4[1] === 0x45 ? 'mkv' : String.fromCharCode(...head4) === 'RIFF' ? 'avi' : 'mp4');
  const dec = new TextDecoder('windows-1252');
  const parts: Blob[] = [blob.slice(0, 3_000_000)];
  if (blob.size > 6_000_000) parts.push(blob.slice(blob.size - 3_000_000));
  const texts = await Promise.all(parts.map(async (p) => dec.decode(await p.arrayBuffer())));
  const hay = texts.join('\n');
  const table = ext === 'mkv' || ext === 'webm' ? MKV_IDS : ext === 'avi' ? AVI_IDS : MP4_IDS;
  const video = new Set<string>(), audio = new Set<string>();
  for (const [id, kind, name] of table) if (hay.includes(id)) (kind === 'v' ? video : audio).add(name);
  return { video: [...video], audio: [...audio] };
}
