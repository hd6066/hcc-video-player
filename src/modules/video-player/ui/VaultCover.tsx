import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { player, usePlayer } from '../engine/player';
import { hasPin, unlockPrivate, useSecurity } from '../lib/security';
import { nav } from '../lib/router';
import { PinPad } from './PinPad';
import { quietBio } from '../lib/vaultBio';

/** A Vault file must not stay on screen (or keep playing) once the Vault has locked, for example after the app was in the background.
 *  In the full player the picture is covered until the PIN of that file's section is typed; anywhere else the file is simply closed. */
export function VaultCover() {
  const st = usePlayer();
  const sec = useSecurity();
  const owner = st.key ? st.item?.private || 0 : 0;
  const locked = !!owner && sec.section === 0 && hasPin();
  const full = st.mode === 'full';
  const at = useRef(0);
  const [seen, setSeen] = useState(!document.hidden);

  useEffect(() => {
    const f = () => setSeen(!document.hidden);
    document.addEventListener('visibilitychange', f);
    return () => document.removeEventListener('visibilitychange', f);
  }, []);

  useEffect(() => {
    if (!locked) return;
    if (!full) { player.close(); return; }
    const v = player.video; // a new element for every file, hence st.vid below
    at.current = v.currentTime;
    const hold = () => v.pause(); // also against headset / notification "play"
    hold();
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined);
    v.addEventListener('play', hold);
    return () => v.removeEventListener('play', hold);
  }, [locked, full, st.vid]);

  if (!locked || !full) return null;
  const close = () => { quietBio(); player.close(); nav('/private'); };
  const open = (section: 1 | 2 = 1) => {
    if (section !== owner) { player.close(); unlockPrivate(section); nav('/private'); return; } // that PIN opens its own section
    const { key, queue, error } = player.getState();
    const t = at.current;
    const broken = !!error || !!player.video.error; // the file could not be read while the key was away
    unlockPrivate(section);
    if (key && broken) void player.open(key, { queue, startAt: t, mode: 'full' });
  };
  return (
    <div role="dialog" aria-label="Vault locked" className="safe-t fixed inset-0 z-[150] overflow-y-auto bg-bg p-4">
      <div className="flex justify-end"><button className="chip" onClick={close}><X size={14} />Close video</button></div>
      {/* the pad (and fingerprint) only when the app is on screen again */}
      {seen && <PinPad vault noBio={owner !== 1} title="Vault locked" onDone={open} />}
      <p className="text-center text-xs text-muted">The app was in the background. Type your PIN to go on.</p>
    </div>
  );
}
