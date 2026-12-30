import { useSyncExternalStore, type ReactNode } from 'react';
import { CheckSquare, Lock, MoreVertical, Play, Share2 } from 'lucide-react';
import { Row, Sheet } from './ui';
import { useSettings } from '../settings';
import { afterPop } from '../lib/router';
import { moveToVault } from '../lib/toVault';
import { canShare, requestShare } from '../lib/share';

/** What the three-dot button of one file, folder or album offers. */
export interface ItemMenuTarget {
  kind: string;          // heading: Video, Audio, Photo, Folder, Album
  name: string;
  sub?: string;
  media?: string[];      // video / audio keys
  images?: string[];     // photo keys
  open?: { label: string; run: () => void };
  select?: () => void;
  moved?: () => void;    // runs after the files really went into the Vault
  extra?: { icon: ReactNode; label: string; sub?: string; run: () => void }[];
}

let target: ItemMenuTarget | null = null;
const subs = new Set<() => void>();
const set = (t: ItemMenuTarget | null) => { target = t; subs.forEach((f) => f()); };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const openItemMenu = (t: ItemMenuTarget) => set(t);

/** Sits NEXT TO a card button (never inside it), so tapping it does not open the file. */
export function MoreButton({ name, onClick, className = '', size = 18 }: { name: string; onClick: () => void; className?: string; size?: number }) {
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <button type="button" aria-label={`More options for ${name}`} onPointerDown={stop} onPointerUp={stop}
      onClick={(e) => { e.stopPropagation(); onClick(); }} className={`active:scale-90 ${className}`}>
      <MoreVertical size={size} />
    </button>
  );
}

export function ItemMenuHost() {
  const t = useSyncExternalStore(subscribe, () => target);
  const vaultOn = useSettings().admin.features.privateFolder;
  const after = (fn: () => void) => () => { const closed = afterPop(); set(null); void closed.then(fn); };
  const count = (t?.media?.length ?? 0) + (t?.images?.length ?? 0);
  return (
    <Sheet open={!!t} onClose={() => set(null)} title={t?.kind}>
      {t && <>
        <p className="line-clamp-2 break-all text-sm font-medium">{t.name}</p>
        {t.sub && <p className="mt-0.5 line-clamp-2 break-all text-xs text-muted">{t.sub}</p>}
        <div className="card mt-3 divide-y divide-white/5 overflow-hidden">
          <Row icon={<Lock />} title="Move to Vault" disabled={!vaultOn || !count}
            sub={!vaultOn ? 'Turned off by the administrator' : count > 1 ? `All ${count} files. They leave this list and open only with your PIN` : 'It leaves this list and opens only with your PIN'}
            onClick={after(() => void moveToVault({ media: t.media, images: t.images }).then((ok) => { if (ok) t.moved?.(); }))} />
          {canShare() && count > 0 && <Row icon={<Share2 />} title="Share" onClick={after(() => void requestShare([...(t.media ?? []), ...(t.images ?? [])]))} />}
          {t.open && <Row icon={<Play />} title={t.open.label} onClick={after(t.open.run)} />}
          {t.select && <Row icon={<CheckSquare />} title="Select" sub="Then pick more items" onClick={after(t.select)} />}
          {t.extra?.map((x) => <Row key={x.label} icon={x.icon} title={x.label} sub={x.sub} onClick={after(x.run)} />)}
        </div>
      </>}
    </Sheet>
  );
}
