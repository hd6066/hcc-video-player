import { useMemo, useSyncExternalStore } from 'react';

/** Tiny hash router. Hash history means the Android hardware back button (WebView history) works
 *  without extra plugins. Set a base when mounting inside another app, e.g. configureRouter({ base: '/player' }). */
let base = '';
export const configureRouter = (o: { base?: string }) => { base = o.base ?? ''; };

function current(): string {
  const h = location.hash.replace(/^#/, '');
  const p = h.startsWith(base) ? h.slice(base.length) : '';
  return p || '/';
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

export const nav = (to: string) => { location.hash = base + to; };
export const replace = (to: string) => {
  history.replaceState(null, '', `#${base}${to}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
};
export const back = () => history.back();
export const q = encodeURIComponent;
