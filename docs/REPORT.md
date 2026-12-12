# Implementation Report

## Implemented Features (verified in headless Chrome only)
- Library import (File System Access / input fallback), thumbnails, Dexie storage
- Playback: MP4, subtitles (SRT/VTT/ASS text-only, auto-match), speed, HLS stream via Network screen, mini player, audio mode
- Audio FX chain (EQ, bass, delay, gain) via WebAudio
- Playlists, queue, favorites, recent, continue watching, folders, duplicates, compare, info
- Downloads (fetch + Range resume, stored in IndexedDB), offline playback
- Private folder / app lock (PBKDF2 PIN), encrypted stream credentials (AES-GCM, non-extractable key)
- Settings, profiles, themes (AMOLED, emerald), backup/restore JSON
- Crash recovery banner, error boundary, honest "unavailable" labels
- All 19 routes visited: zero console errors

## Modified Files
New standalone project; everything under src/modules/video-player, supabase/functions/video-ai, docs.

## New Dependencies
dexie, dexie-react-hooks, hls.js, dashjs, lucide-react, react 18, @capacitor/core 6. Install with --legacy-peer-deps.

## Database Changes
Local Dexie DB `hcc-video-player` only. No Supabase tables.

## Android Requirements
Capacitor 6 project; native HccMedia3 plugin (not included). See ANDROID_NATIVE.md.

## Supported Formats (web)
MP4/H.264, WebM (VP8/VP9/AV1 where device allows), HLS, DASH, MP3/AAC/OGG audio. Actual support is device-dependent (see Decoder screen).

## Unsupported / Not Implemented
- Native Media3 engine, MediaStore auto-scan
- Guaranteed background audio
- Biometric unlock
- Chromecast on WebView, DLNA, external player, multi-window
- Virtualizer, manual HW/SW decoder selection, speech-to-text, cloud sync
- Study Hub / Smart Quiz: adapter interface only, NOT connected
- AI edge function: written, not deployed or tested
- No screenshot prevention and no DRM bypass are claimed

## Testing Results
npm run build passes (one harmless Vite dynamic/static import warning). Headless Chrome end-to-end: import, playback, subtitles, HLS, speed, download, backup export OK. NOT tested on real Android, real devices, or with large libraries.

## Remaining Work
Build native plugin, test on devices, deploy AI function, connect Study Hub/Quiz bridge, performance test on big libraries.

## Patch log
- Phase 1: player gesture layer was blocked by the controls overlay (taps/swipes ignored while controls visible; hidden controls still caught taps). Fixed.
- Phase 1: orientation lock and immersive (status bar hide) now use official Capacitor plugins on Android (@capacitor/screen-orientation, @capacitor/status-bar). Untested on a real device.
- Phase 3: playback speed reset to 1x on every load (HTML5 resets playbackRate when src changes). Now defaultPlaybackRate is set too, so per-video and default speed persist. Verified on web only.
- Phase 4: Equalizer, bass, boost, delay and visualizer were disabled for device-scanned (MediaStore) files because they were treated like remote streams. They are same-origin, so effects are now enabled. Not verifiable on web; needs a real Android check.
- Phase 4 audit (web, verified): SRT load, cue display at the right time, subtitle delay shift. Not possible: reading .srt files from device storage automatically (Android 13+ media permissions do not cover non-media files), so subtitles are added through the file picker or auto-linked when picked together with the video.
- Phase 5: Android blocked every http:// stream (allowMixedContent was false). Now true, since the user supplies stream URLs.
- Phase 5: on Android, HLS manifests and segments now load through the native HTTP client (CapacitorHttp) so CORS no longer blocks them, and custom headers/Bearer tokens apply. Loader logic unit-tested with a mock; web HLS regression-tested; real-device check pending. DASH still uses the browser (CORS needed), plain MP4 cannot take custom headers on web.
- Phase 6: Android Picture-in-Picture added natively (Activity.enterPictureInPictureMode via HccMediaStore plugin). The web PiP API does not exist in Android WebView, so the button previously never showed. Manual PiP button plus optional auto-PiP on Home press; controls hide while in PiP. Needs Android 8+. Not tested on a real device.
- Phase 6: background audio now uses a foreground service (HccPlaybackService, mediaPlayback type) with a notification, started on play and stopped on pause/close. On Android 13+ the user must allow notifications to see it; playback itself is not blocked by that. Not tested on a real device. Notification has no play/pause buttons yet (Media Session handles lock-screen controls where the WebView supports it).
- Phase 6 still open: Chromecast / DLNA, multi-window, and the floating mini-player outside the app (only in-app mini mode exists).
- Phase 7 audit (web, verified): multi-select, add to new/existing playlist, play all, reorder (up/down), remove, duplicate detection (hash of first/last 256 KB + size, tested with 3 identical files). Added: rename playlist, duplicate playlist, total duration. Fixed nothing else; no bugs found in the existing flow.
- Phase 7 limits: Rename/Move/Delete act on the library only, not on the real files on the device. Real device delete/rename on Android needs a MediaStore write/delete request with the system confirmation dialog; not implemented, so the buttons are labelled "Remove from library".
- Phase 8: backend function hardened (optional access token header x-hcc-token, POST only, free ping action) and the app got an Access token field plus a "Test connection" button. Function logic tested against a mock AI provider; frontend (ask with timestamp reference, chapters, connection test, wrong-token rejection) tested on web against that mock. Not tested against a real provider. Not deployed by me: needs the user's Supabase project and AI key.
- Phase 8 not available: speech-to-text (transcripts only from subtitle files), video frame understanding.
- Fix (user report: video not fitting the screen): with Orientation = Auto the app stayed portrait, so landscape videos showed as a thin strip. On Android, Auto now follows the video (wide -> landscape, tall -> portrait), like MX Player. Fullscreen now also hides the navigation bar and uses the notch area (native WindowInsetsController via the HccMediaStore plugin; the old status-bar-only hide is the fallback). Web unchanged. Needs a real-device check.
- Phase 9 audit (web, verified as teacher role): notes, bookmarks, revision marks, chapters, doubts, quiz creation, pop-up quiz pausing playback at its timestamp with answer saving, formulas, learning analytics (quiz accuracy, watch time), "Revision" playlist from marked lectures. Fixed: auto-complete now calls the Study Hub hook (onLectureCompleted) like manual complete; short watch times show seconds instead of "0 min".
- Phase 9 not connected: Study Hub and Smart Quiz are adapter-only (integration/hccBridge.ts; quizzes export as hcc-quiz-v1 JSON). Teacher comments, doubts and analytics stay on this device; teacher-to-student sharing needs cloud sync, which is not built. PDF notes attach as local files and open in the system viewer. Roles are a local setting, not real accounts, so they are not a security boundary.
