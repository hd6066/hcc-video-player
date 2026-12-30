import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { back, justWentBack, scrollMem, useBackGuard } from '../lib/router';
import { useToasts } from '../lib/toast';

export function Screen({ title, children, actions, onBack, noBack }: { title: string; children: ReactNode; actions?: ReactNode; onBack?: () => void; noBack?: boolean }) {
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    const key = location.hash;
    const want = justWentBack() ? scrollMem.get(key) : undefined;
    let raf = 0, tries = 0;
    if (want) { const tick = () => { el.scrollTop = want; if (Math.abs(el.scrollTop - want) > 2 && tries++ < 60) raf = requestAnimationFrame(tick); }; tick(); }
    const on = () => { scrollMem.set(key, el.scrollTop); if (scrollMem.size > 200) scrollMem.delete(scrollMem.keys().next().value as string); };
    el.addEventListener('scroll', on, { passive: true });
    return () => { cancelAnimationFrame(raf); el.removeEventListener('scroll', on); };
  }, []);
  return (
    <div className="flex h-full animate-pageIn flex-col bg-bg">
      <header className="safe-t flex items-center gap-2 px-3 pb-2.5 pt-3">
        {!noBack && (
          <button aria-label="Back" onClick={onBack ?? back} className="rounded-full bg-surface p-2 active:scale-90"><ChevronLeft size={20} /></button>
        )}
        <h1 className="flex-1 truncate text-[19px] font-bold tracking-tight">{title}</h1>
        {actions}
      </header>
      <div ref={scroller} className="flex-1 overflow-y-auto px-3 pb-28">{children}</div>
    </div>
  );
}

export function Sheet({ open, onClose, title, children, tall, side, top }: { open: boolean; onClose: () => void; title?: string; children: ReactNode; tall?: boolean; side?: boolean; top?: boolean }) {
  useBackGuard(open, onClose);
  if (!open) return null;
  return (
    <div className={`fixed inset-0 ${top ? 'z-[96]' : 'z-[90]'} flex items-end justify-center bg-black/60 ${side ? 'landscape:items-stretch landscape:justify-end' : ''}`} onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()} className={`safe-b w-full max-w-xl animate-fadeUp overflow-y-auto rounded-t-3xl bg-surface p-4 ${tall ? 'h-[85%]' : 'max-h-[80%]'} ${side ? 'landscape:h-full landscape:max-h-full landscape:w-[min(340px,48vw)] landscape:max-w-none landscape:rounded-none landscape:rounded-l-3xl' : ''}`}>
        <div className="mb-3 flex items-center">
          <h2 className="flex-1 text-base font-semibold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="rounded-full bg-surface2 p-1.5"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition disabled:opacity-40 ${checked ? 'bg-primary' : 'bg-surface2'}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  );
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="mb-4">
      {title && <h3 className="mb-2 px-1 text-xs font-semibold uppercase tracking-wider text-muted">{title}</h3>}
      <div className="card divide-y divide-white/5 overflow-hidden">{children}</div>
    </section>
  );
}

export function Row({ icon, title, sub, right, onClick, disabled }: { icon?: ReactNode; title: string; sub?: string; right?: ReactNode; onClick?: () => void; disabled?: boolean }) {
  const Tag = onClick && !disabled ? 'button' : 'div';
  return (
    <Tag onClick={onClick} className={`flex w-full items-center gap-3 px-4 py-3 text-left ${disabled ? 'opacity-50' : ''} ${onClick && !disabled ? 'active:bg-white/5' : ''}`}>
      {icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-primary/35 to-primary/10 text-secondary ring-1 ring-white/5 [&>svg]:h-[18px] [&>svg]:w-[18px]">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-sm">{title}</span>
        {sub && <span className="mt-0.5 block text-xs text-muted">{sub}</span>}
      </span>
      {right}
    </Tag>
  );
}

export const ToggleRow = (p: { title: string; sub?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) =>
  <Row title={p.title} sub={p.sub} disabled={p.disabled} right={<Toggle checked={p.checked} onChange={p.onChange} disabled={p.disabled} />} />;

export function SliderRow({ title, value, min, max, step, onChange, fmt }: { title: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; fmt?: (v: number) => string }) {
  return (
    <div className="px-4 py-3">
      <div className="mb-1 flex justify-between text-sm"><span>{title}</span><span className="text-muted">{fmt ? fmt(value) : value}</span></div>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

export function SelectRow<T extends string | number>({ title, value, options, onChange }: { title: string; value: T; options: { v: T; l: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="px-4 py-3">
      <div className="mb-2 text-sm">{title}</div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <button key={String(o.v)} onClick={() => onChange(o.v)} className={`chip ${o.v === value ? 'chip-on' : ''}`}>{o.l}</button>
        ))}
      </div>
    </div>
  );
}

/** Honest "not available" row: visible, disabled, with the reason. */
export const Unavailable = ({ title, why }: { title: string; why: string }) =>
  <Row title={title} sub={why} disabled right={<span className="rounded-full bg-surface2 px-2 py-0.5 text-[10px] text-muted">Unavailable</span>} />;

export function Empty({ icon, text, action }: { icon?: ReactNode; text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center text-sm text-muted">
      {icon && <div className="flex h-24 w-24 items-center justify-center rounded-full bg-surface text-muted/70 shadow-inner ring-1 ring-white/5">{icon}</div>}<p className="max-w-xs leading-relaxed">{text}</p>{action}
    </div>
  );
}

export function Toasts() {
  const t = useToasts();
  return (
    <div className="pointer-events-none fixed inset-x-0 top-12 z-[200] flex flex-col items-center gap-2 px-4">
      {t.map((x) => <div key={x.id} className="animate-fadeUp rounded-full bg-surface2 px-4 py-2 text-xs shadow-lg">{x.text}</div>)}
    </div>
  );
}

export function Progress({ value }: { value: number }) {
  return <div className="h-1.5 overflow-hidden rounded-full bg-surface2"><div className="h-full bg-secondary" style={{ width: `${Math.min(100, Math.max(0, value * 100))}%` }} /></div>;
}
