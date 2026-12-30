import { Sheet, Progress } from './ui';
import { SHARE_MAX, cancelShare, closeShareParts, shareBatch, useShareState } from '../lib/share';
import { fmtSize } from '../lib/util';

/** The two things sharing may need to show: copying progress, and "share in parts" for very large selections.
 *  One sheet for both, so switching between them does not add or remove a back-button step. */
export function ShareHost() {
  const { busy, parts } = useShareState();
  const n = parts ? Math.ceil(parts.files.length / SHARE_MAX) : 0;
  return (
    <Sheet open={!!busy || !!parts} onClose={busy ? cancelShare : closeShareParts} title={busy ? 'Preparing to share' : 'Share in parts'}>
      {busy ? <>
        <p className="mb-2 truncate text-sm">{busy.label}</p>
        <Progress value={busy.pct / 100} />
        <p className="mt-2 text-xs text-muted">{busy.pct}% · {busy.vault ? 'A temporary readable copy of this Vault file is made first.' : 'This file is kept inside the app, so a copy is made first.'}</p>
        <button className="btn btn-ghost mt-3 w-full" onClick={cancelShare}>Cancel</button>
      </> : parts && <>
        <p className="mb-3 text-xs text-muted">{parts.files.length} files. Up to {SHARE_MAX} go in one share, so send them part by part. Some apps accept fewer at once.</p>
        <div className="flex flex-col gap-2">
          {Array.from({ length: n }, (_, i) => {
            const slice = parts.files.slice(i * SHARE_MAX, (i + 1) * SHARE_MAX);
            return <button key={i} className="btn btn-ghost justify-between" onClick={() => void shareBatch(slice, parts.title)}>
              <span>Files {i * SHARE_MAX + 1} to {i * SHARE_MAX + slice.length}</span><span className="text-xs text-muted">{fmtSize(slice.reduce((t, f) => t + f.size, 0))}</span>
            </button>;
          })}
        </div>
      </>}
    </Sheet>
  );
}
