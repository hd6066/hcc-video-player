import { useSyncExternalStore } from 'react';

interface Toast { id: number; text: string }
let list: Toast[] = [];
let n = 0;
const ls = new Set<() => void>();
const emit = () => ls.forEach((l) => l());

export function toast(text: string, ms = 2800) {
  const t = { id: ++n, text };
  list = [...list, t];
  emit();
  setTimeout(() => { list = list.filter((x) => x !== t); emit(); }, ms);
}

export function useToasts() {
  return useSyncExternalStore((cb) => { ls.add(cb); return () => ls.delete(cb); }, () => list);
}
