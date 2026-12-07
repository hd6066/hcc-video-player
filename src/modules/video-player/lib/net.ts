export interface ErrInfo { title: string; detail: string }

export function explainMediaError(err: MediaError | null, ext = '', isUrl = false): ErrInfo {
  const code = err?.code ?? 0;
  const fmt = ext ? ` (.${ext})` : '';
  if (code === 1) return { title: 'Playback aborted', detail: 'Loading was stopped before it finished.' };
  if (code === 2)
    return {
      title: 'Network error',
      detail: isUrl
        ? 'The connection dropped or the server refused the request. Check your internet, the URL, and whether the server needs authentication. The player retries automatically.'
        : 'The file could not be read from storage. It may have been moved or the permission was revoked.',
    };
  if (code === 3)
    return { title: 'Decode error', detail: 'The file is damaged or uses an encoding the browser engine could not decode. Try another file, or use the Android native engine if installed.' };
  if (code === 4)
    return {
      title: 'Format not supported by the web engine',
      detail: `This browser cannot play this container/codec${fmt}. Common causes: AVI/WMV/FLV containers, HEVC or AV1 without hardware support, or a stream that blocks cross-origin access (CORS). Open Decoder Settings to see what this device supports.`,
    };
  return { title: 'Playback error', detail: err?.message || 'Unknown playback error.' };
}

export type { DiagLine as _DL };
export interface DiagLine { label: string; value: string; ok: boolean }

export async function diagnoseNetwork(url: string, headers: Record<string, string> = {}): Promise<DiagLine[]> {
  const out: DiagLine[] = [];
  const nav = navigator as Navigator & { connection?: { effectiveType?: string; downlink?: number; rtt?: number; saveData?: boolean } };
  out.push({ label: 'Device online', value: navigator.onLine ? 'Yes' : 'No', ok: navigator.onLine });
  const c = nav.connection;
  if (c) out.push({ label: 'Connection', value: `${c.effectiveType ?? '?'} · ${c.downlink ?? '?'} Mbps · rtt ${c.rtt ?? '?'} ms${c.saveData ? ' · data saver' : ''}`, ok: true });
  if (location.protocol === 'https:' && url.startsWith('http://'))
    out.push({ label: 'Mixed content', value: 'HTTP stream on an HTTPS app is blocked by the browser. Use an HTTPS URL.', ok: false });
  const t0 = performance.now();
  try {
    const r = await fetch(url, { method: 'HEAD', mode: 'cors', headers });
    out.push({ label: 'Server (CORS)', value: `HTTP ${r.status} in ${Math.round(performance.now() - t0)} ms`, ok: r.ok });
    out.push({ label: 'Content-Type', value: r.headers.get('content-type') ?? 'not exposed', ok: true });
    const ar = r.headers.get('accept-ranges');
    out.push({ label: 'Seek / resume (Range)', value: ar === 'bytes' ? 'Supported' : 'Not advertised', ok: ar === 'bytes' });
  } catch {
    try {
      await fetch(url, { method: 'HEAD', mode: 'no-cors' });
      out.push({ label: 'Server', value: 'Reachable, but blocked by CORS. Plain MP4 may play; HLS/DASH, audio effects and downloads need CORS headers.', ok: false });
    } catch {
      out.push({ label: 'Server', value: 'Not reachable (DNS, offline, TLS or firewall problem).', ok: false });
    }
  }
  return out;
}
