import { Capacitor, CapacitorHttp } from '@capacitor/core';

/** Request function: injectable so the loader can be tested on web. */
export type NativeRequest = (o: { url: string; headers: Record<string, string>; text: boolean; timeout: number }) => Promise<{ status: number; data: ArrayBuffer | string }>;

const b64ToBuf = (b64: string): ArrayBuffer => {
  const bin = atob(b64); const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
};

export const capacitorRequest: NativeRequest = async ({ url, headers, text, timeout }) => {
  const r = await CapacitorHttp.request({ url, method: 'GET', headers, responseType: text ? 'text' : 'arraybuffer', readTimeout: timeout, connectTimeout: timeout });
  return { status: r.status, data: text ? String(r.data) : b64ToBuf(String(r.data)) };
};

/** True when HLS requests should go through the native HTTP client (no CORS limits). */
export const useNativeHttp = () => Capacitor.isNativePlatform();

/** hls.js loader that uses the app's native HTTP client. Same trust model as any native player:
 *  the user supplies the URL and headers; nothing is bypassed beyond the browser's CORS sandbox. */
export function makeNativeLoader(headers: Record<string, string>, request: NativeRequest = capacitorRequest) {
  return class NativeLoader {
    private dead = false;
    context: any = null;
    stats: any = {
      aborted: false, loaded: 0, retry: 0, total: 0, chunkCount: 0, bwEstimate: 0,
      loading: { start: 0, first: 0, end: 0 }, parsing: { start: 0, end: 0 }, buffering: { start: 0, first: 0, end: 0 },
    };
    constructor(_config: unknown) { /* hls.js passes its config */ }
    destroy() { this.dead = true; }
    abort() { this.dead = true; this.stats.aborted = true; }
    load(context: any, config: any, callbacks: any) {
      this.context = context; this.dead = false;
      const st = this.stats; st.loading.start = performance.now();
      const h = { ...headers };
      if (context.rangeEnd !== undefined && context.rangeStart !== undefined) h.Range = `bytes=${context.rangeStart}-${context.rangeEnd - 1}`;
      const text = context.responseType === 'text' || context.responseType === 'json' || !context.responseType;
      const timeout = config?.timeout || 20000;
      request({ url: context.url, headers: h, text, timeout }).then((r) => {
        if (this.dead) return;
        st.loading.first = st.loading.end = performance.now();
        if (r.status >= 200 && r.status < 300) {
          const len = typeof r.data === 'string' ? r.data.length : r.data.byteLength;
          st.loaded = st.total = len;
          callbacks.onSuccess({ url: context.url, data: r.data }, st, context, null);
        } else callbacks.onError({ code: r.status, text: `HTTP ${r.status}` }, context, null, st);
      }).catch((e) => {
        if (this.dead) return;
        callbacks.onError({ code: 0, text: e?.message || 'Network request failed' }, context, null, st);
      });
    }
    getCacheAge() { return null; }
    getResponseHeader() { return null; }
  };
}
