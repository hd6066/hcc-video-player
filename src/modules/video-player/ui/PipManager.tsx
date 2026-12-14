import { useEffect } from 'react';
import { player, usePlayer } from '../engine/player';
import { useSettings } from '../settings';
import { hookPip, hookPipActions, setAutoPip, usePipActive } from '../lib/nativePip';

/** App-level Picture-in-Picture: works from the full player AND the floating mini player, so the video keeps showing
 *  over other apps after Home is pressed. Android only (web: no-op). Controls in the PiP window call back here. */
export function PipManager() {
  const st = usePlayer();
  const cfg = useSettings();
  const pip = usePipActive();
  useEffect(() => { hookPip(); return hookPipActions((a) => {
    if (a === 'rew') player.seekBy(-10); else if (a === 'ff') player.seekBy(10); else if (a === 'toggle') player.toggle();
  }); }, []);
  const video = !!st.item && st.item.kind === 'video' && !st.audioOnly && st.mode !== 'closed';
  useEffect(() => {
    // while in PiP keep the window's play/pause icon in sync (a paused video must not auto-enter again)
    setAutoPip(video && st.playing && cfg.playback.autoPip, st.item?.width ?? 16, st.item?.height ?? 9, st.playing);
  }, [video, st.playing, st.item, cfg.playback.autoPip, pip]);
  useEffect(() => () => setAutoPip(false, 16, 9), []);
  return null;
}
