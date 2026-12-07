import { db } from './db';
import { DeepPartial, Settings, getSettings, patchSettings, ProfileName } from './settings';

export const PROFILE_INFO: Record<ProfileName, { label: string; blurb: string }> = {
  movie: { label: 'Movie Mode', blurb: '1x speed, fit aspect, subtitles on, auto-play next' },
  lecture: { label: 'Lecture Mode', blurb: '1.25x speed, 10s seek, educational tools on' },
  music: { label: 'Music Mode', blurb: 'Playlist loop, audio effects on, no seek gestures' },
  sports: { label: 'Sports Mode', blurb: 'Fill screen, 5s seek, subtitles off' },
  custom: { label: 'Custom Mode', blurb: 'Your own saved snapshot' },
};

const PRESETS: Record<Exclude<ProfileName, 'custom'>, DeepPartial<Settings>> = {
  movie: {
    playback: { defaultSpeed: 1, aspect: 'fit', seekStep: 10, autoPlayNext: true, loop: 'off' },
    subtitle: { enabled: true, size: 22 },
    gestures: { horizontal: 'seek' },
  },
  lecture: {
    playback: { defaultSpeed: 1.25, aspect: 'fit', seekStep: 10, resume: true, autoPlayNext: true, loop: 'off' },
    subtitle: { enabled: true, size: 20 },
    edu: { enabled: true },
  },
  music: {
    playback: { defaultSpeed: 1, loop: 'all', autoPlayNext: true },
    audio: { eqEnabled: true },
    gestures: { horizontal: 'none' },
  },
  sports: {
    playback: { defaultSpeed: 1, aspect: 'fill', seekStep: 5, loop: 'off' },
    subtitle: { enabled: false },
    gestures: { horizontal: 'seek' },
  },
};

export async function applyProfile(name: ProfileName) {
  if (name === 'custom') {
    const row = await db.profiles.get('custom');
    if (row) patchSettings({ ...(row.data as DeepPartial<Settings>), profile: 'custom' });
    else patchSettings({ profile: 'custom' });
    return;
  }
  patchSettings({ ...PRESETS[name], profile: name });
}

export async function saveCustomProfile() {
  const s = getSettings();
  await db.profiles.put({
    name: 'custom',
    data: { playback: s.playback, gestures: s.gestures, subtitle: s.subtitle, controls: s.controls },
  });
  patchSettings({ profile: 'custom' });
}
