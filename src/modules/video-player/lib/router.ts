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
/* Guards in the order they were opened: one Back press closes only the newest one (a folder before the picker around it,
 * a sheet before the selection under it). */
const guards: number[] = [];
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
    guards.push(id);
    const drop = () => { const i = guards.indexOf(id); if (i >= 0) guards.splice(i, 1); };
    // listeners run oldest first, so an older guard still sees the newer one on top and stays open
    const onPop = () => { if (selfBack || guards[guards.length - 1] !== id) return; consumed = true; window.removeEventListener('popstate', onPop); setTimeout(drop, 0); cb.current(); };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      drop();
      if (!consumed && (history.state as { hccGuard?: number } | null)?.hccGuard === id) { selfBack = true; history.back(); }
    };
  }, [active]);
}
export const q = encodeURIComponent;

/** A closing sheet (and back()) take a step off the history with history.back(), which lands a moment later.
 *  Call this BEFORE the change, then await it before opening or navigating anything else. */
export const afterPop = () => new Promise<void>((resolve) => {
  let done = false;
  const fin = () => { if (done) return; done = true; window.removeEventListener('popstate', fin); setTimeout(resolve, 30); };
  window.addEventListener('popstate', fin);
  setTimeout(fin, 300);
});
