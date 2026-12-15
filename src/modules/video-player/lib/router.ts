import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

/** Tiny hash router. Hash history means the Android hardware back button (WebView history) works
 *  without extra plugins. Set a base when mounting inside another app, e.g. configureRouter({ base: '/player' }). */
let base = '';
export const configureRouter = (o: { base?: string }) => { base = o.base ?? ''; };

export const currentPath = () => current();
function current(): string {
  const h = location.hash.replace(/^#/, '');
  const p = h.startsWith(base) ? h.slice(base.length) : '';
  return p || '/';
}

/* ---- back-navigation memory: scroll position and screen state come back when the user goes back ---- */
let pushing = false;          // true while OUR code is changing the hash (forward navigation)
let lastPopAt = 0;            // when the last backward/forward history move happened
window.addEventListener('hashchange', () => { if (!pushing) lastPopAt = Date.now(); pushing = false; });
/** True right after the user went back (hardware back button, gesture or the arrow), false after a normal forward navigation. */
export const justWentBack = () => Date.now() - lastPopAt < 1200;
export const scrollMem = new Map<string, number>();
const kept = new Map<string, unknown>();

/** useState that survives leaving the screen and coming back with Back (not when opening it fresh). */
export function useKept<T>(name: string, init: T) {
  const k = useRef(`${location.hash}|${name}`);
  const [v, set] = useState<T>(() => (justWentBack() && kept.has(k.current) ? (kept.get(k.current) as T) : init));
  useEffect(() => { kept.set(k.current, v); if (kept.size > 200) kept.delete(kept.keys().next().value as string); }, [v]);
  return [v, set] as const;
}

const subscribe = (cb: () => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};

export function useRoute() {
  const full = useSyncExternalStore(subscribe, current);
  return useMemo(() => {
    const [path, q] = full.split('?');
    return { path, query: new URLSearchParams(q ?? ''), parts: path.split('/').filter(Boolean) };
  }, [full]);
}

export const nav = (to: string) => {
  if (location.hash === `#${base}${to}`) return;                // tapping the screen you are already on adds nothing
  pushing = true;
  if ((history.state as { hccGuard?: number } | null)?.hccGuard) {
    // a sheet/selection guard entry is on top: replace it so Back returns to the page the sheet was opened on
    history.replaceState(null, '', `#${base}${to}`);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else location.hash = base + to;
};
export const replace = (to: string) => {
  pushing = true;
  history.replaceState(null, '', `#${base}${to}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};
export const back = () => { if (history.length <= 1) replace('/'); else history.back(); };

let guardSeq = 0;
/** While `active`, the Back button (hardware or gesture) calls onBack instead of leaving the page: closes sheets, clears selections. */
/* A guard that closes itself calls history.back(); the guards underneath must not treat that as a user Back press. */
let selfBack = false;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => { setTimeout(() => { selfBack = false; }, 0); }, true);

export function useBackGuard(active: boolean, onBack: () => void) {
  const cb = useRef(onBack); cb.current = onBack;
  useEffect(() => {
    if (!active) return;
    const id = ++guardSeq; let consumed = false;
    history.pushState({ hccGuard: id }, '', location.href);
    const onPop = () => { if (selfBack) return; consumed = true; window.removeEventListener('popstate', onPop); cb.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (!consumed && (history.state as { hccGuard?: number } | null)?.hccGuard === id) { selfBack = true; history.back(); }
    };
  }, [active]);
}
export const q = encodeURIComponent;
