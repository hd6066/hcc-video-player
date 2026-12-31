import { getSettings, patchSettings } from '../settings';

/** Folder paths are compared without a trailing slash, so the Folders screen and the Vault file browser agree. */
export const cleanFolder = (f: string) => f.replace(/\/+$/, '') || 'Device';
export const isPinned = (pins: string[], folder: string) => pins.includes(cleanFolder(folder));
export function togglePin(folder: string) {
  const pins = getSettings().library.pinnedFolders, f = cleanFolder(folder);
  patchSettings({ library: { pinnedFolders: pins.includes(f) ? pins.filter((x) => x !== f) : [...pins, f] } });
}
