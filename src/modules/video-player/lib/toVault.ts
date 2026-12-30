import { addImagesToVault, addMediaToVault } from './vaultMove';
import { requestVaultSection } from './security';
import { afterPop, back, nav } from './router';
import { getSettings } from '../settings';
import { player } from '../engine/player';
import { toast } from './toast';

let running = false;

/** The one path every "Move to Vault" button outside the Vault uses (menus, selection bars, photo viewer).
 *  Asks for the Vault PIN, copies the files in (which shows the usual warning box and Android's delete dialog) and reports.
 *  Returns true when something was moved, so the caller can clear its selection. */
export async function moveToVault(pick: { media?: string[]; images?: string[] }): Promise<boolean> {
  const media = pick.media ?? [], images = pick.images ?? [];
  if (!media.length && !images.length) return false;
  if (!getSettings().admin.features.privateFolder) { toast('Private folder is disabled by admin'); return false; }
  if (running) { toast('A move into the Vault is already running'); return false; }
  running = true;
  try {
    const section = await requestVaultSection(nav, toast);
    if (!section) return false;
    // a file that is loaded in the player is closed first: its original may be removed from the phone in a moment
    if (player.state.key && media.includes(player.state.key)) player.close();
    const msgs: string[] = [];
    if (media.length) { const m = await addMediaToVault(media, section); if (m) msgs.push(m); }
    if (images.length) { const m = await addImagesToVault(images, section); if (m) msgs.push(m); }
    if (!msgs.length) return false; // cancelled at the warning box
    toast(msgs.join(' '), 9000);
    return true;
  } catch (e) {
    toast((e as Error).message || 'Moving into the Vault failed', 9000);
    return false;
  } finally { running = false; }
}

/** From inside the player: the player is left first (the file may disappear from the phone), then the PIN is asked and the file moved. */
export async function moveToVaultFromPlayer(key: string, sheetWasOpen: boolean): Promise<void> {
  player.pause();
  if (sheetWasOpen) await afterPop();
  const left = afterPop();
  player.close();
  back();
  await left;
  await moveToVault({ media: [key] });
}
