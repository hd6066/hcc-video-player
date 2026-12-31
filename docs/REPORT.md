# Implementation Report

Status date: 2026-12-20, Patch 67 (summary sections refreshed in Patch 68 and 80). Everything below marked "web" was verified in headless Chrome only. Everything marked "native" is Android Java code that is built by CI but has NOT been confirmed on a real phone unless the user has said so.

## Implemented Features
- Library and file management: Group by chooser (Layers button): name (episodes and numbered lectures in order), watch status, date, resolution, duration, file size, format, orientation, source, or none, import (picker), Android device scan of all videos and music (native, MediaStore), thumbnails (cached), folders, search, sort, grid/list, favorites, recent, continue watching, multi-select, rename/move/remove (library only), duplicate detection, hidden folders (listed in a box on Folders), Vault (per-folder private space for videos, audio and photos), paged list rendering.
- Playback (web engine): MP4/H.264, WebM, HLS, DASH, speed 0.25x-4x (per video and default), A-B repeat, loops, sleep timer, resume, per-video settings, frame step, double-tap and gesture controls (customisable), aspect/zoom/rotate, brightness, orientation lock (Android: auto follows the video), immersive fullscreen (native).
- Audio: track selection, delay, equalizer, bass, gain, visualizer, audio-only mode, music library.
- Subtitles: SRT, VTT, ASS/SSA (text and timing only), external files, auto-match when picked with the video, delay, style, position, language default.
- Streaming: HTTP/HTTPS, HLS (native HTTP loader on Android so CORS and headers work), DASH (browser CORS rules apply), live, quality selection, network diagnostics, error explanations, reconnect, encrypted stored credentials.
- Android shell (native): Picture-in-Picture, auto PiP on Home, foreground-service background playback with notification, biometric unlock, immersive mode, in-app update (GitHub releases).
- Downloads and offline: queue, pause/resume (HTTP Range), history, offline playback, storage cleaner.
- Security: PIN (PBKDF2), app lock, private folder, private viewing mode, wrong-PIN lockout, optional biometric, encrypted stream credentials.
- Educational mode: notes, bookmarks, chapters, doubts, quiz with pop-up, formulas, PDF attachments, teacher comments (local), completion and analytics, revision playlist.
- AI (optional): summary, transcript search, ask, chapters, subtitle translation via a backend function you deploy yourself.
- Backup/restore of settings and playlists, custom themes, playback profiles.
- Phases 68-79: native player now has the web player's study tools (Study chip: bookmark / note / doubt / formula, pop quiz, per-video speed, A-B memory, intro and outro skip, learning time), frame step, loop, mute, equalizer / bass / volume boost, video info, swipe seek, seek preview picture, subtitle delay for .srt/.vtt, gestures from Settings, default speed/aspect/loop, and background audio with notification buttons; Photos in Collections, photo duplicates, one-tap Self-test, one-time switch to the native engine.
- Phases 48-67: one player (native Media3 for everything it can reach, web engine for the rest); manual hardware/software decoder choice and a decoder table for this phone; DLNA "TV" casting and system Cast panel (framework-only, TV-tested by nobody yet); lock-screen Media Session; YouTube links via the official embed; Photos section (scan, filters, Group by, albums, select/move/rename/trash/favourite/share, viewer with pinch zoom, slideshow, view-only rotate); native player extras (own seek bar, A-B, bookmarks, external subtitles, app subtitle style, error dialog); notification buttons (Previous / Play-Pause / Next); Self-test with a 20-item phone checklist; first-run welcome card; Share for photos and videos.
- Later phases (23-47): Dashboard with goals, achievements and insights; auto-PiP over other apps; Back-button state memory; native overlay controls; real rename and real Move of device files (MediaStore); selection Info, Smart select, Collections (files + playlists) and Smart Collections; folder selection; Grid/List/Cards views for files, groups and folders; videos inside ZIP files; "Open with HCC Player" from other apps and "Open in another app" from the library; Global search; settings search; premium Home and navigation polish.

## Modified Files
Whole project is new under src/modules/video-player, native/android (copied into android/ by CI), supabase/functions/video-ai, .github/workflows/android.yml, capacitor.config.ts, docs. Per-phase changes are in the Patch log below.

## New Dependencies
dexie, dexie-react-hooks, hls.js, dashjs, lucide-react, react 18, @capacitor/core, screen-orientation, status-bar, browser (v6). CI adds androidx.biometric:biometric:1.1.0 to the Android app.

## Database Changes
Local Dexie DB `hcc-video-player` only (media, positions, perVideo, skips, history, downloads, dlChunks, playlists, bookmarks, notes, quizzes, learning, aiCache and more). No Supabase tables.

## Android Requirements
Android 6+ (PiP needs 8+, notifications permission on 13+). Permissions added by CI: READ_MEDIA_VIDEO, READ_MEDIA_AUDIO, READ_MEDIA_IMAGES, READ_EXTERNAL_STORAGE (to API 32), FOREGROUND_SERVICE, FOREGROUND_SERVICE_MEDIA_PLAYBACK, POST_NOTIFICATIONS, USE_BIOMETRIC, ACCESS_WIFI_STATE, CHANGE_WIFI_MULTICAST_STATE, REQUEST_INSTALL_PACKAGES. Cleartext http is allowed (DLNA and user stream URLs). allowMixedContent is on so http:// streams work. See ANDROID_NATIVE.md.

## Supported Formats
Two engines. Native Media3 (default on Android): MP4, MKV, WebM, TS, MOV, 3GP and common codecs the phone's decoders support (see Settings > Decoder table for the exact list). Web engine: whatever the WebView decodes. AVI and WMV: not supported by either. MKV/HEVC native playback has failed once on the user's phone and is unresolved (error text not yet received). The app does not advertise a format as playable unless the browser says it can (Decoder screen).

## Unsupported / Not Implemented
- AVI and WMV (ExoPlayer does not play them); 8K/HDR only where the phone's decoder allows (not guaranteed)
- Google Cast SDK sender (Chromecast app-to-TV): not built. DLNA and the system Cast panel exist but are untested with a real TV
- System-wide floating player over other apps (needs draw-over-apps permission); virtualizer
- Automatic subtitle files on the phone need "All files access" (Patch 104); without it, subtitles come from the picker
- Native player: audio delay is experimental (Patch 85, not tested on a phone), embedded / .ass subtitles cannot be delay-shifted, no teacher comment editing, no Ask-AI, no PDF notes export (notes are in the app); subtitle font family not applied
- Photo rotate is view-only (not saved to the file); no photo editing
- Speech-to-text, cloud sync, teacher-to-student sharing
- Study Hub and Smart Quiz: adapter only (integration/hccBridge.ts, quizzes export as hcc-quiz-v1 JSON)
- AI backend: code exists, not deployed by me, never tested against a real provider
- Plain MP4 with custom request headers on web; DASH over CORS-blocked hosts
- YouTube: official embed only; no download or stream extraction
- Screenshot prevention and DRM bypass: neither provided nor claimed

## Testing Results
- npm run build passes; tsc clean.
- Headless Chrome (web engine) end-to-end scripts, all with zero console errors: player buttons, library import and selection, playlists (create, reorder, play, rename, copy), duplicates, update check (mock), speed/A-B/sleep/per-video, double-tap and seekbar, subtitle load/delay, HLS via generated stream, native HLS loader unit test (mock), AI backend and panel against a mock provider, educational flow, PIN lockout, 3000-item library.
- Confirmed by the user's phone Self-test (build 57): device scan, MP4 native playback, portrait video, Back button, PiP, thumbnails, resume, next/previous, Move, Trash, group select, Open with, photos scan/filters/group/move/rename/trash, lock-screen controls, in-app update.
- Failed or unresolved on the phone: MKV/HEVC native playback (error text needed), Rename (fixed in Patch 59, retest needed), native seek bar touch (fixed in Patch 60, retest needed), one file type that the web engine refuses ("does not start here").
- Never tested on a phone: DLNA with a real TV, A-B / Marks / Sub+ chips, notification buttons, native subtitle style, Share, pinch zoom, backup restore, low-memory kills, low-end phones, multi-GB files, long background sessions.

## Remaining Work
1. Phone retests: Rename, MKV/HEVC (send the error dialog text), native seek bar, the file that fails in the web engine.
2. Phone tests of everything under "Never tested on a phone" above.
3. Deploy the AI function (Supabase secrets are yours) and test with a real provider.
4. Real Study Hub / Smart Quiz bridge; cloud sync and teacher-to-student sharing.
5. Saving photo rotation; phone test of the native audio delay (Patch 85).
6. Signed release build, app name/icon/splash polish; low-end and large-file testing.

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
- Phase 10: wrong-PIN lockout (5 tries, then 30 s doubling to 15 min; also applies to the remove-PIN prompt). Local to the app UI, so it slows guessing but cannot stop someone who copies app data off the phone.
- Phase 10: optional biometric unlock on Android (BiometricPrompt via the plugin, androidx.biometric added by CI). PIN always still works. Not compiled against the Android SDK here and not tested on a device.
- Phase 10: Library list now renders in pages of 60 with scroll loading. 3000 items: 48,077 -> 1,038 DOM nodes at first paint, list visible in 0.3 s, search 0.05 s (headless Chrome, desktop CPU: expect slower on phones).
- Library: auto-group by name (new). Strips quality tags, brackets, years and episode words, then groups 2+ files of the same kind with the same title, ordered by number (S01E02 is season then episode, Lecture 10 after Lecture 2). Group view has Play all / Continue and Save as playlist; auto-play next follows the group order. Rule-based, so odd names may group wrongly or not at all; turn it off with the Layers button. Verified on web with 7 files and a name-parser test.
- Library: Group by chooser replaces the single name toggle. Nine modes; every item lands in exactly one bucket (name mode also keeps ungrouped files under "Other files"). Verified on web: all nine modes, opening a group, Android/browser back, bucket logic unit-tested. Watch-status uses saved positions, so private-viewing items count as not watched. Resolution uses the short side, so portrait 1080x1920 counts as 1080p.
- Phase 11 (native, unverified): optional Media3/ExoPlayer screen (NativePlayerActivity) for MKV, MKA, TS, M2TS, FLV, MPG, VOB. Opens automatically for device-scanned files and network links in those formats (Settings > Decoder toggle), and as a "Play with native player" button on the error screen for any device or network file. It has Media3's own controls (play, seek, speed, audio-track and subtitle-track menus with embedded tracks) and returns the position, so resume and history still work. Limits: separate screen, so no queue/auto-next, none of our gestures or custom subtitles, picked files (stored inside the web storage) cannot be opened natively, HLS/DASH stay on the web engine, AVI/WMV are not supported by ExoPlayer. CI builds with it first; if it does not compile, CI removes the native player (file, manifest entry, dependency), prints the errors, and builds the app without it, so the APK always builds. Not compiled against the Android SDK here and not tested on a device.
- Phase 12 (native, unverified): "Delete from phone" for device-scanned items. Uses MediaStore.createTrashRequest, so Android shows its own permission dialog and the files go to the system Trash (restorable for about 30 days), not permanent deletion. Android 11+ only; on older phones the app says so. The item leaves the library only after Android confirms. Button hidden on web and for non-scanned items. Not compiled against the SDK here and not tested on a device. Unlike the native player this is in the core app, so a compile error here would fail the build (no fallback).
- Phase 13 — Self-test screen (Settings > Self-test): checks native plugin, permission, PiP, biometric, Media3 player, codec support, storage, DB counts; 3 active tests (background service, immersive, biometric); Copy report. Web-verified only; native results come from the phone.
- Phase 13b — Self-test: added 'video playback pipeline' test (generates a clip, plays it, reports decoded/dropped frames); works on web and Android.
- Phase 13c — Player 3-dot button (top and new one in bottom bar) opens an 'All options' grid with every video action; items hidden by settings/platform are not shown.
- Phase 14 — In-app updater (Android): downloads the release APK inside the app with progress, asks for 'Install unknown apps' permission once, opens the system installer via an own FileProvider. New: HccUpdateProvider.java, res/xml/hcc_update_paths.xml, plugin methods canInstallApk/openInstallSettings/downloadApk/installApk, REQUEST_INSTALL_PACKAGES + provider in CI manifest seds. Web falls back to the browser. Java syntax-checked only; real install untested on a device.
- Phase 14b — App icon: HCC play-button logo (adaptive vector + legacy PNGs); CI removes Capacitor's default icons first.
- Phase 15 — Player controls: real Android system volume + screen brightness (gestures and sliders in All options; brightness returns to system on exit), Screen-fit chips and volume/brightness sliders at the top of All options, labelled More button + current aspect chip in the bottom bar, safe-area minimum padding. Java syntax-checked only; real-device behaviour untested.
- Phase 16 — Recently played management: long-press select -> Remove from history (library actions hidden here so videos cannot be removed by mistake); History options sheet (save history on/off, show last 25-200, only last 24h/7d/30d, clear >7d / >30d / all). Clearing never deletes videos or resume positions.
- Phase 17 — Continue watching management: long-press select -> Watched / Remove (library delete actions hidden); options sheet: mark all watched, clear Continue watching. Videos are never deleted.
- Phase 18 — MX-style side menu: the 3-dot button opens a right-hand list (Lock, Sleep timer, Playback speed, Jump to time, Equalizer, Play as audio, Pop-up player, Repeat mode, Video information, Bookmarks, A-B repeat, Save playlist, Subtitles, Audio track, Quality, Screen fit, Rotate, Orientation, Frame step, Capture, Queue, Cast, Edu, AI, Stats, Control settings, Tips) plus volume/brightness sliders. New: Jump-to-time, Bookmarks and Tips sheets. Finger gestures: level bar HUD, 10px start threshold, capture errors tolerated, native-call failure falls back to the in-player level. NOT included on purpose: Digital audio passthrough (a WebView cannot do it).
- Phase 19 — Favorites and Playlists management: Play all/Shuffle on Favorites, Recent and Continue; Favorites selection bar (Remove from favorites / Add to playlist); playlist detail: Add videos picker with search, Sort (name, shortest, newest), Remove duplicates, Empty playlist; playlist list shows total duration.
- CI signing fix: every release had a different certificate, so updates could not install. The workflow now validates the KEYSTORE_B64 secret, signs explicitly with it (signingConfigs.debug in app/build.gradle) and fails the build if the APK certificate differs from the keystore. After the first correctly-signed build is installed (one last uninstall), all later updates install over it.
- Phase 20 — Player fixes: Screen rotation cycle (Auto / Portrait / Landscape / Follow phone rotation) in the menu, bottom bar and Settings; Slide-to-unlock slider that appears on any touch while locked; the options menu and every player sheet open as a narrow right-hand drawer in landscape (bottom sheet in portrait). Portrait videos play on web; the Android portrait problem is addressed by the rotation modes and is unverified on a device.
- Phase 21 — Home polish and Storage cleaner: Resume hero card (most recent unfinished video), library stats chips, Recently added rail; Storage shows the 8 largest library items with Remove, and confirms before clearing resume positions.
- Phase 22 — Update signature check: before launching the Android installer the app compares the signing key of the installed app with the downloaded APK and, if they differ, explains the one-time uninstall instead of Android's 'conflicts with an existing package'; offers Open backup / Download link / Install anyway. Self-test shows the app's signing SHA-256. Java syntax-checked only.

### Patch 23 — Premium Dashboard
- New `screens/Dashboard.tsx`, route `/dashboard`, Home tile "Dashboard".
- Widgets: hero (today vs daily goal ring, week total, vs-last-week %, streak, goal stepper), stat tiles, 7/30-day bars (tap for value, table view), 12-week heatmap, time-of-day plays, most-watched top 5, library donut + size.
- Watch time (`daily`, `learning.watched`) is now recorded for all non-private, non-live playback, no longer only when Educational mode is on. New setting `dashboard.goalMin` (default 60). No DB schema change.
- Web-tested with seeded data (no console errors). Day buckets use UTC dates (same as existing `todayStr`). Not yet verified on a real phone.

### Patch 24 — Dashboard on Home + CSV export
- Home: "Today X / goal min" card (progress bar) linking to `/dashboard`.
- Dashboard: "Export watch time (CSV)" (day, minutes) — downloads on web; on Android WebView the download behaviour is untested.
- Playwright: Home card → Dashboard → CSV download OK, no console errors.
- Note: the draggable floating mini-player already exists (web, in-app only); system-wide floating overlay is not implemented.

### Patch 25 — Picture-in-Picture over other apps
- New `ui/PipManager.tsx` (app-level): auto-PiP now works from the full player AND the floating mini player (before: only while the full player screen was open). Removed the old effect from PlayerScreen.
- PiP window has Back 10 s / Play-Pause / Forward 10 s buttons (RemoteActions → BroadcastReceiver in MainActivity → `pipAction` event → player). Play/pause icon syncs with state.
- Android 12+: `setAutoEnterEnabled` (works with gesture-navigation Home swipe); Android 8–11: `onUserLeaveHint`.
- While in PiP the video fills the small window (`PlayerHost`), controls/mini UI hidden.
- Native Media3 player (`NativePlayerActivity`): PiP on Home, controller hidden in PiP, no pause on stop while in PiP; manifest gets `supportsPictureInPicture`.
- Java only parse-checked locally; real compile in CI. NOT tested on a real phone. Needs Android 8+; some phones need "Picture-in-picture" allowed in App info → Special access. Web: no PiP from the app UI (browser limits unchanged).

### Patch 26 — Back button remembers where you were
- `lib/router.ts`: distinguishes Back from forward navigation; `useKept` (screen state kept across Back), `useBackGuard` (hardware/gesture Back closes sheets & clears selection first), `nav()` ignores taps on the current screen, `back()` falls home when there is no history.
- `ui/ui.tsx`: every `Screen` restores its scroll position on Back (`scrollMem`); every `Sheet` closes with Back.
- Library: search text/box, "load more" page count kept; selection mode exits on Back. Browse: playlist picker selection same.
- Web (Playwright): Folders → F0 → scroll 900px → other tab → Back = same folder at scroll 900; Back closes Sort sheet without leaving the page; search text kept. Android hardware Back uses the same WebView history, but is not yet tested on a phone.

### Patch 27 — Fixes from the user's screen recording (12:04, Android)
Findings from the recording: (1) 0A9A8343.MP4 and screen-recordings showed the WebView's grey default poster (play icon in an oval) while time advanced = audio plays, picture not decoded; (2) Dark.S01E08 (MKV) opened in the Media3 screen, which had only the basic controller, while other videos had the full web player UI = "some videos have all options, some don't"; (3) every thumbnail in Home/Library was a placeholder icon.
- `engine/player.ts`: no-picture watchdog (audio >2.5 s but videoWidth 0 or no video frame presented) → error "Picture can't be decoded here" + `onNoPicture` hook; default poster hidden with a transparent poster.
- `VideoPlayerApp.tsx`: on no-picture, MediaStore videos auto-open in the native Media3 player (if "Native player" setting on). Picked/web files just show the explanation.
- `NativePlayerActivity.java`: same extras as the web player — back/title bar, Fit/Crop/Stretch, speed cycle, rotation mode (Auto/Land/Port/Sensor), PiP, Lock (tap-to-unlock), swipe right-half = volume, left-half = brightness, double-tap ±10 s, HUD.
- `lib/mediastore.ts` + `ui/MediaViews.tsx`: thumbnails were only made for items added/changed in the current scan (older library rows never got any). Now `requestThumb` creates them when a card scrolls into view, and each scan back-fills all videos without a thumbnail.
- Web test (Playwright): normal H.264 plays without false alarm; 10-bit HEVC file shows the new error. Java parse-checked only (real compile in CI; if the native-player compile fails the CI fallback build drops the native player). Not tested on a phone.

### Patch 28 — Real file rename on the phone
- Native `renameMedia` (MediaStore DISPLAY_NAME). Android 11+: system write-permission dialog (`createWriteRequest`), then the rename; Android 8–10: direct update, may be refused for files other apps created (clear message shown).
- Library → select 1 item → Rename: for device-scanned files it now renames the actual file (extension kept automatically); web-picked files still rename the library name only (sheet text says which).
- Not done: real folder move (still library-virtual). Java only parse-checked; not tested on a phone. Library key is MediaStore id so history/favorites/resume survive the rename.

### Patch 29 — Video thumbnails, second pass
- Native `thumb`: if the system thumbnail is missing/fails (HEVC, freshly added, old Android), a frame at ~10% of the video is decoded with MediaMetadataRetriever (skips black intros).
- Home shows "Creating video thumbnails… x/y" progress while they are made in the background.
- Settings → Storage: "Clear thumbnail cache" now rebuilds device thumbnails automatically; new "Rebuild missing thumbnails".
- Not tested on a phone (native part parse-checked only).

### Patch 30 — Low-memory handling + split-screen check
- `MainActivity.onTrimMemory` → web event `hcclowmemory` → thumbnail object-URL cache is freed (playback untouched). Thumbnails reload on demand.
- Multi-window was already enabled in the manifest (`resizeableActivity`). Web layout checked at split-screen sizes 412×380 and 700×320: no horizontal overflow, player controls usable (bottom bar scrolls). Real multi-window on a phone: not tested.
- Still not done: Chromecast/DLNA, real folder move, Study Hub/Smart Quiz bridge, AI deployment, system-wide floating overlay.

### Patch 31 — Android Back button stays inside the app
- Report: on the phone, Back from a Settings option / inner page left the app to the phone's home screen.
- New dependency `@capacitor/app` (^6.0.3). `lib/backButton.ts` takes over the hardware/gesture Back: closes an open sheet first, else `history.back()` one step; if there is no earlier page (app opened directly on it) it goes to the parent page (`/settings/x` → `/settings` → `/`); on Home the first press shows "Press back again to exit", the second exits. Locked player screen ignores Back.
- Web behaviour unchanged (Playwright back/scroll/sheet test re-run OK). The Android path is native-only and NOT tested on a phone; CI must sync the new plugin (`npm install` + `cap sync` already run).

### Patch 32 — Settings search + thumbnail diagnostics
- Settings: search box on top (`screens/settingsIndex.ts`, ~65 settings with extra keywords); tapping a result opens that settings page. Web test OK.
- Self-test: "Test: video thumbnails" reports how many device videos have a picture and what the native thumbnail call returns for one (OK / EMPTY / ERROR) — to find why thumbnails stay empty on a phone.
- Note: the CI build of patches 25–31 failed (stale `engine/player.ts` in the repo); `catchup-all-patch.zip` carries the complete current source.

### Patch 33 — App froze on the splash screen after update / after a device scan (urgent)
- Cause (from the report): after the update the library had ~1400 videos without thumbnails; launch auto-scan started 3 parallel thumbnail workers that saved every thumbnail separately, so every save re-ran all live list queries → UI thread saturated (splash never finished; after "Clear storage" the first scan caused the same freeze).
- Fix: one thumbnail worker (240 px), batched DB writes (24 per transaction), 60 ms pause per file, work pauses while a video plays or the app is hidden, auto-scan starts 3 s after the UI is up, thumbnails start 4 s after a scan.
- Safe mode: `bootGuard()` sets a flag at start and removes it after 6 healthy seconds; if the flag is still set at the next start (the last run froze), device scan + thumbnails stay paused and Home shows "Safe mode … Resume". Web-tested (flag cleared after 6 s; simulated freeze shows banner; Resume hides it).
- Not verified on the phone (the freeze itself only happens with the real 1400-video library).

### Patch 34 — Thumbnails = a real scene from the video, taken automatically on demand
- User request: no separate thumbnail machinery; show a scene from the video itself.
- `Thumb` (ui/MediaViews.tsx): a card that is on screen loads its video's scene (~10 % in) with a tiny muted `<video>` (max 8 at once, staggered), shows it and stores a 240 px JPEG so the next time is instant. Only if the web engine cannot decode the file, the native Android thumbnail is requested as fallback.
- Removed the bulk "make every thumbnail after scan" job (that caused the freeze fixed in patch 33). Storage → "Clear thumbnail cache" / "Retry failed thumbnails" updated.
- Web-tested with 40 seeded device-style items: only the 8 visible cards produced scenes and saved pictures; no console errors. Not tested on a phone (device videos are served by the app's own `/_hcc_media_/` URL).

### Patch 35 — Instant thumbnails (native image URL)
- Feedback: web-side scene loading was too slow; all cards should show a scene as soon as the app opens.
- `MediaWebViewClient` now serves `/_hcc_thumb_/{videoId}` = small JPEG scene from Android (system thumbnail cache, MediaMetadataRetriever frame at ~10 % as fallback), on the WebView's own IO thread. Device-video cards just use `<img src=... loading="lazy">`: no bridge calls, no base64, no database writes, no decoding in JS.
- If an image request fails, the card falls back to the previous method (tiny muted video scene, then native bridge thumbnail).
- Web-tested with a mocked endpoint: cards fill within ~1.5 s, zero DB writes, no errors. The real native endpoint is Java parse-checked only; not tested on a phone.

### Patch 36 — Sharper thumbnails
- Feedback: scenes looked blurry. Native endpoint now asks Android for up to 720 px (was 320×180) at JPEG 88 (was 70); frame fallback 720 px. Device videos always use the native picture (old small stored pictures from earlier patches are only a fallback). Web-side scene fallback now 420 px at 0.85.

### Patch 37 — Group by Folder + "By name" fixes
- New "Folder" group mode: one group per device folder (name + full path shown), same folders as on the phone.
- Name grouping bugs found by testing sample names: (1) "Physics Class 12 Chapter 3" lost "Class 12", so class 11 and 12 merged → only the last sequence marker is removed now; (2) "hindi/english" were stripped as noise, so "Hindi Grammar" and "English Grammar" merged; (3) "L-01 / L01" lecture numbers not recognised; (4) WhatsApp/date-named files made one group each → dates, clock times and long id numbers are ignored so such files group together.
- Groups now follow the chosen Sort (A-Z by title only when sorting by name; otherwise by the order of the sorted list) and show the folder under the title.
- Web-tested with 12 seeded items in 6 folders (Folder mode and Name mode screenshots). Name grouping is a heuristic: unusual naming schemes can still stay ungrouped ("Other files").

### Patch 38 - Real file Move (Android)
- Native `moveMedia` (HccMediaStorePlugin): updates MediaStore RELATIVE_PATH; Android 11+ shows the system write-permission dialog (REQ_MOVE 7313 -> MainActivity -> `onMoveResult`). Android 10 works without dialog if the app owns the file; Android 9 and below: not supported (clear error).
- Allowed destinations only: video Movies/ DCIM/ Download/; audio Music/ Download/ Podcasts/ Audiobooks/ (Android rule). Path checked for `..`, illegal characters.
- Library "Move" sheet: for phone-scanned files shows root chips + optional subfolder and moves the real files; for web-picked files it stays a virtual library folder (clearly labelled).
- NOT verified on a phone (needs CI + device). Web only checks that the virtual move is unchanged.

### Patch 39 - Selection tools + Collections
- Library selection: new Info sheet (combined size, duration, quality/format split, watched/in-progress/new, duplicate copies, oldest/newest, longest/biggest, copy summary); Smart select (all, invert, not watched, watched, duplicate copies, same folder); Play selected; Add to Collection; bottom bar scrolls sideways.
- Collections (route `/collections`, Home tile): own folders that hold files AND playlists; create/rename/delete, Play all/Shuffle, add/remove files and playlists. Virtual: nothing moves on the device (real move = Move button, Patch 38).
- Database: Dexie version 2 adds table `collections`; included in Backup/Restore (old backups still restore).
- Fix: closing a Sheet (e.g. Info) while selecting no longer clears the selection (nested back-guard bug in `useBackGuard`).
- Verified on web only (Playwright, 412 px): info sheet, collection create/add/play list, playlist added to collection, no console errors.

### Patch 40 - Smart Collections
- Collections screen now starts with 8 automatic lists (added this week, not watched yet, long, short, Full HD+, big files, duplicate copies, favorites). They are computed live, nothing is stored; each has Play all, Shuffle and Save as playlist.
- Verified on web (seeded 4 clips: "Long" list shows the 2 clips over 1 hour). Not tested on a phone.

### Patch 41 - Folder selection
- Folders screen: select folders (button or long-press, All), then Play, Information (combined for all files inside), Move (real on phone for device files, Patch 38; virtual for web-picked), Add to Collection, Add to playlist, Hide. Sort folders: A-Z, Biggest, Most files, Newest.
- `MoveSheet` and `PlaylistPicker` are exported from Library.tsx and reused.
- Verified on web (3 seeded folders: info sheet totals, selection stays after closing the sheet, no console errors). Real move not verifiable here.

### Patch 42 - Dashboard part 2
- New cards (screens/DashboardExtras.tsx): Insights (best hour/weekday, 30-day average, never-started videos, next badge), Pick up where you left (in-progress strip with progress), This week's goal (7 day dots), Best days (weekday average, 12 weeks), Achievements (10 badges with progress: streaks, hours watched, finished, goal days), Storage by folder (tap opens the folder), Video quality split.
- All numbers come from local data (daily, history, positions, media); single emerald hue. Verified on web with seeded data, no console errors. Not tested on a phone.

### Patch 43 - Card views, ZIP videos, stuck-video fallback
- Library view cycles Grid / List / Cards (big 16:9 cards: gradient title, duration, size, resolution, NEW / Watched / HD badges, progress bar, play button). Folders: Cards (2x2 thumbnail mosaic), Grid, List; setting `library.folderView`.
- Videos inside a ZIP (Home > From ZIP): reads only the central directory (File.slice, ZIP64 ok), lists video/audio entries, extracts the chosen ones into the library folder `ZIP/<name>` (stored = zero-copy slice, deflate = DecompressionStream). Not supported: password ZIPs, other compression methods, WebViews without DecompressionStream. Verified on web with stored and deflated test ZIPs.
- Videos that never start in the web engine (e.g. screen recordings 720x1600 without audio) or fail with decode/format error: new 6 s stall watchdog + error hook open them in the native Media3 player automatically (phone-scanned files only). NOT verifiable here: needs the real file on a phone.

### Patch 44 - Open with HCC Player (files from other apps)
- Manifest (CI step): MainActivity gets a VIEW intent-filter for video/* and audio/* (content: and file: schemes), so HCC Player appears in "Open with" of file managers, WhatsApp, browsers.
- MainActivity captures the intent (also `onNewIntent` when the app is already open); plugin `takeOpenIntent()` hands it to JS once; `lib/openWith.ts` plays it in the native Media3 player (title = display name). Not added to the library, no resume position.
- Limits: needs the native player in the build (CI fallback build without it shows a message); a content:// grant from the other app lasts only while the app is alive.
- Manifest edit checked on a mock manifest; Java parse-checked; NOT tested on a phone (needs CI + a real "Open with").

### Patch 45 - View mode in header + cards for grouped lists
- Cause of "Cards view does nothing": with Group by name/folder (the default) the Library shows `GroupList`, which ignored the view setting; cards only applied inside an opened group or ungrouped lists.
- GroupList now supports Grid (2 columns), List and Cards (big 16:9). 
- Header: the single cycling icon is replaced by a visible Grid / List / Cards switch (aria "View mode"), always showing the active mode.
- Verified on web (grouped list in all 3 modes, no console errors).

### Patch 46 - Global search
- New screen `/search` (Home tile "Search"): one box over file names, folders, playlists, collections, bookmarks/doubts/chapters and notes. All words must match; results grouped; bookmarks and notes open the video at their timestamp. Private-folder files are excluded. The typed text is kept when you go back (useKept).
- Verified on web with seeded data (3 groups found, bookmark opens the player at `#/play`), no console errors.

### Patch 47 - Premium design pass + open in another app
- Home: hero "Continue watching" card first (large picture, time left, progress), goal card, then quick actions as gradient icon chips; rails with larger cards, 2-line titles, "See all" pills, hidden scrollbars.
- Global: glass bottom navigation with active pill, bolder headers, page transition animation, reusable `.card`, `.glass`, `.skeleton`, reduced-motion support.
- "Open in another app" button in the selection bar (one phone-scanned file): chooser with VLC, MX Player etc. (native `openExternal`, ACTION_VIEW with read grant). Java parse-checked; not tested on a phone.
- Verified Home on web at 412 px with seeded data, no console errors.

### Patch 48 - Design pass 2
- Playlists are cards with a 2x2 thumbnail cover, item count, total time and a one-tap Play button.
- Settings and every list `Row` with an icon now use the gradient icon chip; empty screens use a larger icon circle; the library shows shimmer skeleton cards while it loads.
- Verified on web (Playlists, Settings screenshots), no console errors.

### Patch 49 - One player: native Media3 for everything it can reach
- New setting `playback.engine` (default `native`; options native / auto / web) under Settings > Decoder > "Video player engine". With `native`, every phone-scanned video and network link (not HLS/DASH) opens in the Media3 screen.
- Native player gained: playlist (the whole list or group is sent, so next / previous and auto-next work), per-item resume position and watched state saved back for every item played, title follows the current item, Sleep timer chip (15/30/60 min). Audio/subtitle/speed menus come from the Media3 controller.
- Not in the native player: notes, bookmarks, A-B repeat, custom subtitle styling, learning tools, external subtitle files. Picker-added files (inside web storage) still use the web player. HLS/DASH links, audio files and bookmark/note jumps use the web player.
- Java parse-checked, tsc and build pass. NOT tested on a phone (needs CI + device).

### Patch 50: Decoder screen made honest and native-aware
- Engine row now checks the real native player (NativePlayerActivity) instead of the old HccMedia3 ping.
- Manual HW/SW decoder is real: `decoder` extra -> HccRenderersFactory (custom MediaCodecSelector, other kind kept as fallback). The factory file is removed in the CI fallback build.
- New plugin method `decoderSupport` (MediaCodecList): per-codec Yes/HW/SW table for AC-3, E-AC-3, DTS, TrueHD, HEVC, AV1, Dolby Vision on the actual phone.
- Platform features: PiP, audio tracks, multi-window, external player are Yes on Android with the native player. Cast, DLNA/UPnP and Media Session stay No with reasons (not built).
- Not verified on a phone; Java parse-checked only.

### Patch 51: Cast, DLNA, Media Session
- New `HccDlna.java` (framework only): SSDP discovery, UPnP AVTransport (SetAVTransportURI/Play/Pause/Stop/Seek), temporary LAN HTTP server with Range for local files. Native player chip "TV".
- Chip "Cast": opens Android's own screen-cast settings (mirroring). Not Cast SDK.
- Framework MediaSession in the native player: lock-screen / notification / Bluetooth controls.
- Manifest (CI): ACCESS_WIFI_STATE, CHANGE_WIFI_MULTICAST_STATE, usesCleartextTraffic (needed for http:// TVs and streams).
- Still not built: Google Cast SDK sender. DLNA depends on the TV's codec support. None of this is tested on real hardware.

### Patch 52: YouTube links
- New screen `/youtube` (Home tile "YouTube", and the Network screen redirects YouTube links there): paste or "Paste & play"; parses watch, youtu.be, shorts, live, embed, playlist links and t= start time; recent links list.
- Plays through YouTube's official embedded player (youtube-nocookie iframe). No stream extraction or download (against YouTube's terms), so no offline, background audio, HCC gestures/notes/subtitles. Videos with embedding disabled show YouTube's error; "Open in YouTube" is the fallback.
- Android WebView iframe playback is not verified on a phone.

### Patch 53: Photos section
- New screen `/images` (Home tile "Photos"): own Dexie table `images` (DB version 3; videos/audio untouched). Native `scanImages` (MediaStore.Images, optional READ_MEDIA_IMAGES permission asked only when the Photos screen scans), photo thumbnails via `/_hcc_thumb_/i/{id}`, full photo via `/_hcc_media_/image/{id}`.
- Filters (with counts): Favorites, Camera, Screenshots, Downloads, Today/Week/Month, Large 5 MB+, Full HD+, 12 MP+, Portrait/Landscape/Square, PNG/GIF/WebP; search; 4 sorts; Grid/List/Cards switch in the header; Photos/Albums tabs.
- Selection (long-press or select-all): photos AND albums. Actions: Favorite, Info, Move (Pictures/DCIM/Download), Rename, Open with, Hide album, Trash (system dialog). Viewer: swipe/arrows, double-tap zoom, info, favorite, open with, trash.
- Web preview has no gallery access, so the section shows an explanation there; web-tested with seeded rows only. Native photo scan/move/trash not verified on a phone.

### Patch 54: Photo grouping and selection, video group selection
- Photos: "Group by" (Folder, Date, Resolution, File size, Format, Orientation, Favorites) like the video library; group cards have a visible select tick and long-press; header Select button toggles tap-to-select; selection bar has Select all, Favorite, Info, Move, Rename, Open with, Hide album, Trash. Albums tab replaced by Group > Folder.
- Video library: groups (Group by Folder / Name / etc.) can now be selected (tick on each card, or long-press); whole group's files are selected, then Info, Move, Add to Collection, Playlist, Delete work as for single files. Folders screen: pointer-cancel fix.

### Patch 55: Phone checklist in Self-test
- Settings > Self-test now has a 20-item Phone checklist (Pass/Fail per item, saved on the phone) and the Copy report button includes build number plus the checklist, so one paste shows what works on the real device. Copy report works even before "Run checks".

### Patch 56: Native player: A-B repeat, bookmarks, external subtitles
- NativePlayerActivity: chips "A-B" (200 ms loop check), "Marks" (add bookmark; lists existing bookmarks/chapters/doubts of the playing video, tap to seek), "Sub+" (ACTION_OPEN_DOCUMENT, persistent permission, SRT/VTT/ASS via Media3 SubtitleConfiguration, replaceMediaItem keeps position).
- Intent extras marksIn/subsIn/marks/subs; playNative saves new bookmarks into db.bookmarks and remembers chosen subtitle URIs per video in localStorage.
- Not in the native player: notes, custom subtitle style, quiz/learning tools. Java parse-checked only; not run on a phone.

### Patch 57: CI fix, native Java files were never committed
- CI log showed "package HccDlna does not exist": `.gitignore` had `android`, which also ignored `native/android/`, so NEW Java files (HccDlna.java, HccRenderersFactory.java) were never added by `git add -A`; the build with native failed and CI silently built without the native player.
- `.gitignore` now ignores only the root `/android` (generated by CI) and `keystore.b64`.

### Patch 58: Photos in Global Search
- Global search now has a Photos group (thumbnail strip + "Open N matching photos" which opens the Photos screen with the search text applied).

### Patch 59: fixes from the first real-phone Self-test
- Rename and native thumbnail probe failed ("id required"): `PluginCall.getLong()` returns null for small JS integers on this Capacitor version. New `idOf(call)` reads the number directly in thumb, openExternal and renameMedia.
- Native player: a decode/format error now opens a dialog with the error code and a hint (software decoder / Open with).
- Self-test: "no fingerprint hardware" is shown as n/a instead of FAIL.
- Open: MKV/HEVC failure on the test phone (error code needed), "web player controls not working" (details needed).

### Patch 60: native seek bar, web-engine diagnosis
- Native player: own large seek bar (time, slider, duration) above the system gesture area; Media3's thin bar (disabled for files that report "not seekable", e.g. MKV without cues, and hard to hit at the screen edge) is hidden. Seeking uses player.seekTo, which also works for unseekable MKV (slower).
- Web engine failing for every device video: cause not yet known. Self-test has "Test: web engine on a device video" (status of the first bytes served by the app, <video> error code, readyState, size, time moved). The "does not start here" screen now shows the same numbers in brackets.

### Patch 61: Photo viewer: pinch zoom, pan, slideshow
- Pinch to zoom (1x to 6x), drag to pan when zoomed, double-tap 2.5x, swipe for next/previous at 1x, slideshow button (3 s per photo, loops). Web-tested with mouse (double-tap, pan, swipe, slideshow); two-finger pinch not tested on a phone.

### Patch 62: Backup covers photos and YouTube
- Backup file now also holds favourite photos (matched by album + name + size, since MediaStore ids change after reinstall), hidden photo albums and the YouTube recent list. Restore re-applies favourites after the next photo scan. Not tested on a phone; native subtitle URIs are deliberately not backed up (their file permission is lost on reinstall).

### Patch 63: First-run welcome guide
- Home shows a "Welcome to HCC Player" card only while the library is empty and it has not been closed: Scan my videos and music (real permission + scan), Photos, YouTube link, Self-test. Closing or using any button hides it for good. Web-tested.

### Patch 64: Background audio notification buttons
- Notification now has Previous / Play-Pause / Next (MediaStyle). Buttons go service -> plugin event `bgAction` -> player (prev/toggle/next). Pausing keeps the notification (swipeable) instead of removing it; close/ended removes it. Java parse-checked and web build only; needs a phone check (Android 13+ needs notification permission).

### Patch 65: Native player uses the app's subtitle style
- Subtitle colour, background + opacity, outline, size and bottom position from Settings > Subtitles are passed to NativePlayerActivity (`subStyle`) and applied to Media3's SubtitleView (embedded styles off so the choice wins). Font family is not applied (Media3 uses the system font). Java parse-checked only; if it fails to compile, CI falls back (check log for "Built with the native Media3 player").

### Patch 66: Share (photos and videos)
- New plugin method `shareMedia` (ACTION_SEND / SEND_MULTIPLE, up to 50 files, one kind at a time) opens the Android share sheet. Buttons: Photos selection bar, Photo viewer, Library selection bar. Hidden on web and for non-device files. Java parse-checked only; this is in the core app (no CI fallback), so check the CI log for "error:".

### Patch 67: Photo viewer rotate (view only)
- Rotate button in the photo viewer turns the picture 90 degrees on screen; resets when changing photo. It does NOT change the file (saving rotation into the JPEG is not implemented). Build/tsc only, not browser-tested.

### Patch 68: Report refreshed
- Implemented, Android requirements, Supported formats, Unsupported, Testing and Remaining sections rewritten to match phases 48-67. No code changed.

### Patch 69: Better phone tests
- Self-test: "web engine on 12 device videos" tests a mix of every extension plus biggest/smallest and prints one line per file (OK/BAD, extension, size, HTTP status, error code, ready state, time), then replays one good file through the Web Audio path the app uses (FX line) to see if that path is what breaks. Checklist is now 32 items (new key hcc.checklist2, old stale marks cleared): added items for phases 56-67.

### Patch 70: Photos in Collections
- Photos selection bar has a Collection button (same picker as videos). A Collection shows a Photos grid (tap opens the photo in the Photos screen via search, X removes it) and counts photos in its header. Photos are stored in the collection by key; nothing moves on the phone. Web-tested with 40 seeded photos: add 3, list, open, remove, zero console errors. Play all / Shuffle still use videos only.

### Patch 71: Photo duplicates
- New "Duplicates" filter in Photos: photos with the same file size and the same pixel size (2+). A banner shows how many sets, and "Select extra copies" selects everything except the oldest photo of each set so it can be trashed (Android shows its own confirmation). Look-alike by size/pixels, not by content, so two different photos can match rarely; always check before trashing. Web-tested with 7 seeded photos (2 sets, 3 extras selected, a same-size different-pixels photo excluded), zero console errors.

### Patch 72: One-tap Self-test
- Self-test has a green "Run ALL tests (one tap)" button: runs every check and every active test that needs no touch (background service, immersive, thumbnails, playback pipeline, web engine on 12 videos), skips the biometric prompt, builds the report, copies it to the clipboard and shows it in a box with a Copy button. The 32-item checklist still needs manual Pass/Fail (it covers things only a person can judge). Web-tested: report built (57 lines) and clipboard filled, zero console errors.

### Patch 73: Self-test wording
- From the user's build-59 report: "Biometric", "Codec: MPEG-TS" and "Web: Media Session" showed FAIL although they are expected on this phone (no fingerprint set up, WebView limits). They now show n/a with the reason. The settings-flags row also prints engine and decoder.

### Patch 74: Why the web player failed (from the build-60 phone report)
- Phone report: web engine plays MP4 (4 of 4 OK, also through the Web Audio path) but MKV (100 MB and 3.5 GB: never starts), TS (error 4) and an audio-only WebM (no picture) do not. That is the WebView's format limit, not a bug in the player. The report also showed the saved setting `engine web`, so MKV/TS went to the web engine. Fix: one-time migration on Android (flag hcc.engine.mig1) sets engine to native and nativeFallback on, with a toast; Self-test now fails loudly if the engine is not native. Not confirmed on the phone yet.

### Patch 75: Web-player features in the native player
- New second chip row in the native player: Frame back / Frame forward (pauses, exact seek, about one frame time from the video's fps), Loop (off / one / all), Mute, Audio FX (equalizer bands, bass boost, volume boost via android.media.audiofx on the player's audio session; not remembered between videos), Info (resolution, fps, bitrate, codec, audio format, length).
- Horizontal swipe on the picture seeks (up to 2 minutes per full-width swipe, applied when the finger lifts); double-tap step now follows Settings > seek step.
- Speeds now 0.25x to 4x; defaults from Settings: playback speed, aspect (fit / crop / stretch), loop.
- Skip intro: uses the intro timestamps set in the app (button "Skip intro" while inside the intro; automatic when Settings > auto skip intro is on).
- Still only in the web player (not in native): notes, doubts, quiz, formulas, learning analytics, audio delay, subtitle delay, timeline thumbnails, custom gesture mapping and sensitivity, per-video speed, saved A-B, outro skip. Java parse-checked only; all inside NativePlayerActivity so a compile error makes CI fall back to the web player (check log for "Built with the native Media3 player").

### Patch 76: Study tools and gestures in the native player
- "Marks" chip is now "Study": add Bookmark / Note / Doubt / Formula at the current time (typed in a dialog, video pauses while typing); lists this video's bookmarks, chapters, doubts, notes and formulas (tap to jump; formulas open as text). New notes, doubts and formulas are saved into the app database when the player closes (db.notes, bookmarks kind doubt, db.formulas).
- Pop quizzes: questions from the web Study tools appear at their timestamp (when Settings > Educational mode > pop quizzes is on): pause, choose an option, see right/wrong and the explanation, attempt saved (db.attempts).
- Per-video speed: each video keeps its own speed (saved to db.perVideo when Settings > per-video is on). A-B loop is remembered per video (localStorage hcc.nab.<key>) and restored.
- Outro skip: "Skip outro" button when the outro start is set; auto-skips to the next video when auto skip is on.
- Seek preview: dragging the seek bar shows a small picture of that moment (device files only; if the phone cannot read frames from a file the preview is simply not shown).
- Gestures follow Settings: enabled, sensitivity, left/right vertical action (brightness / volume / none), horizontal swipe on/off, double-tap side and centre (play/pause).
- Learning time: forward progress of each video in a native session is added to learning watched time, the daily goal and lecture completion.
- Not built in native: audio delay and subtitle delay (Media3 has no simple API for either; the web player has them), notes as PDF, Ask-AI/transcript, teacher comments, revision playlist editing, timeline picture preview for network streams. Java parse-checked only; all inside NativePlayerActivity so a compile error makes CI fall back to the web player (check the log).

### Patch 77: Compile fix
- CI error: "variable ss is already defined in method openNative" in HccMediaStorePlugin (my new extras reused the name of an existing local). Renamed the new locals (seekStepV, speedDefV, autoSkipV, studyArr). Because this is core app code, the fallback build failed too; the whole build was red.

### Patch 78: Subtitle delay in the native player
- CI for Patches 73-77 confirmed green with "Built with the native Media3 player."
- New "Sub delay" chip: -1 s / -0.1 s / +0.1 s / +1 s, Apply / Reset (limit 30 s). The external .srt/.vtt files added with Sub+ (or saved for the video) are rewritten into the app cache with shifted times and reloaded at the same position. The delay is saved per video (db.perVideo.subDelay, the same field the web player uses) and re-applied next time. Limits: embedded subtitles and .ass/.ssa files cannot be shifted. Audio delay is still not available in native (no safe Media3 API). Java parse-checked; real compile is in CI.

### Patch 79: Background audio in the native player
- With Settings > Background audio ON, the native player no longer pauses when the screen turns off or you leave the app: audio keeps playing through the foreground media service, with a notification (Previous / Play-Pause / Next) that controls the native player (service calls NativePlayerActivity.handleBgAction by reflection, so the fallback build still compiles). Tapping the notification returns to the player. The service stops when the player closes. With the setting OFF the old behaviour (pause on leave, Picture-in-Picture on Home) is unchanged. Not tested on a phone; Android 13+ needs the notification permission for the notification to be visible (playback itself works without it).

### Patch 80: Checklist and report refresh
- Self-test checklist is now 43 items (key hcc.checklist3, so old marks reset) with the phase 75-79 native features, Photos duplicates / collections and skip intro/outro. REPORT summary sections updated for phases 68-79. No app logic changed.

### Patch 81: Vault and Hidden folders
- Problem: hidden folders vanished and could not be found again; the old Private folder worked per file, not per folder.
- Hidden folders: Folders screen now has a "Hidden folders (N)" box at the top. Each hidden folder shows its file count with Open (shows its files), Unhide and Vault buttons. Opening a folder directly (`/videos?f=...`) works even if it is hidden. The hide message tells where to find them. Hidden folders are still only hidden in Videos/Folders; the box says so.
- Vault (the Private folder, now premium and per folder): Home tile "Vault" (route /private). PIN gate (same PIN as app lock). Tabs Videos / Audio / Photos with counts. Folder cards (list or grid) with file count and size; tap opens the folder (Play all, select, Move out, Delete, Move folder out). "Add folders to Vault" sheet lists every video folder, audio folder and photo album with counts and checkboxes; one tap moves whole folders. Photos tab opens the Vault photo viewer (`/images?vault=1`, all Photos tools work there, "Move out" instead of "Vault"). Folders screen and Library selection bars have a Vault button too (needs a PIN to exist; no unlock needed to add).
- Gone from outside the Vault: Library, Folders, Home (Continue watching, Recent, Favorites), Search, Playlists, Collections, Photos and photo Collections. Resume points and play history of moved files are flagged private so they vanish too; moving out brings resume points back (history stays private).
- The Vault auto-locks on leaving the screen (not when playing a Vault video or opening Vault photos), when the app goes to the background, and with the Lock button.
- Honest limits: on Android, device files are NOT moved or deleted; they stay visible to the Gallery and file apps (the app only hides them inside itself). Files picked on the web are copied into app storage. Nothing is encrypted on disk; no screenshot blocking claimed. Real hiding from other apps would need the files to be moved into the app's private folder (not done).
- DB: one optional field `vault` on photos (no schema/version change). Web-tested: hide, Hidden folders box, Open/Unhide/Vault, PIN create, add folders and albums, Vault folder open, Vault photos, outside lists empty, auto-lock, move out. No native changes in this patch.

### Patch 82: The Vault now has the full library
- Request: everything that works in the normal library should also work inside the Vault. Folder cards in the Vault now open the real Library screen in Vault mode (`/videos?vault=1` and `/audio?vault=1`, optionally `&f=<folder>`), so search, sort, Group by, grid/list/cards, Play all, Shuffle, select (All, Smart select), Info, Favorite, Rename, Share, Open in another app and Remove from library all work there. A button "Open all Vault videos / audio" opens the whole Vault list.
- Vault-only differences: the selection bar has "Out" (move out of the Vault) instead of Move to Vault / Hide folder / Move to folder / Delete from phone; no Add files / Scan device buttons; no Collections and no "Save as playlist" (Collections and Playlists skip Vault files by design).
- Locking: opening a Vault address while locked sends you to the PIN screen. The Vault locks when you leave it, including when only the "?vault=1" part of the address goes away (this was a bug: going from /videos?vault=1 to /videos kept it unlocked). Playing a Vault video and coming back stays unlocked.
- Web-tested: open all, search, group open (keeps vault=1), selection bar buttons, Out, folder route, play and back, locked direct address redirects to the PIN screen, outside lists still empty. No native changes.

### Patch 83: Two Vault passwords, two separate sections
- The Vault now has two sections. The main PIN opens section 1. An optional second PIN opens section 2, which is completely separate: files in one section never show in the other, and nothing on screen tells that another section exists (the PIN screen, the Vault screen and its counts look identical). Whichever PIN is typed decides the section; a wrong PIN opens nothing.
- Setting it up: open the Vault with the main PIN, "Vault passwords" > "Add a second password" (the second PIN must differ from the main one; the main PIN cannot be changed to equal it either). The "Vault passwords" box only appears in section 1, never in section 2. "Remove second password" moves everything from section 2 into section 1, so nothing is lost; removing the main PIN in Settings does the same.
- The second PIN opens only the Vault: not app lock, not protected Settings. Fingerprint/face unlock (if on) opens section 1.
- Moving files in from anywhere else (Library, Folders, Hidden folders box, Photos): if the Vault is not open, a small PIN box asks, and the PIN you type decides which section the files go to. Inside the Vault they go to the open section. Cancel = nothing moves.
- Data: `private` on media, resume points and history is now 0 (normal), 1 or 2 (section); photos `vault` is 0/1/2. Indexes unchanged, so no DB version change. Vault history only lists files of the open section. Second PIN hash is stored like the main one (salted PBKDF2) and is left out of backups like the main one.
- Web-tested: create PIN, second PIN (same-as-main refused), lock, each PIN opens only its section, wrong PIN, outside "move to Vault" with PIN box, remove second password merges. No native changes.

### Patch 84: The Vault really removes files from the Gallery (Android)
- Request: once a file goes into the Vault it must also disappear from outside (Gallery, file apps), not only inside this app.
- How it works on Android 11+: (1) the file is copied into the app's private storage (`files/vault/`) and the byte count is checked; (2) the database row becomes `source: 'vault'` (same key, plays through `/_hcc_media_/vault/<file>`, thumbnails through `/_hcc_thumb_/v/<file>`); (3) Android shows ONE system dialog "Allow to delete N files?" (`MediaStore.createDeleteRequest`). After Allow, the originals are gone from the Gallery and every other app. Files that cannot be copied stay where they were.
- "Also remove from Gallery" switch (default ON) in the Add-to-Vault sheet. OFF = copy and hide only inside the app; the originals stay.
- If you tap "Don't allow": the files stay hidden in the app, and the Vault shows an amber banner "N file(s) are still visible in the Gallery". Tap it to ask Android again.
- Out of the Vault: the file is inserted back into the Gallery (MediaStore) in its old folder (fallback `Movies|Music|Pictures/HCC Restored`) and gets a new Android id; every record (resume point, history, bookmarks, notes, playlists, collections, subtitles, per-video settings) follows the new key. If the original is still there (delete was declined) only the app copy is dropped.
- Checks before moving: a confirm box that explains the consequences, and free space must be at least the files plus 200 MB. A progress banner ("Keep the app open until this finishes") shows the copy.
- Photos work the same way. Vault photos can also be deleted for good from the Vault.
- Scans (device scan, photo scan) skip Vault rows, so a Vault file never comes back into the lists.
- Web and downloads: files that are not Android device files (web picks, downloads, links) still use the soft flag; nothing on the phone is copied or deleted for them.
- New native file: `HccVaultPlugin.java` (copyIn / deleteOriginals / copyOut / remove / free space). `MainActivity` registers it by reflection and forwards the delete dialog result (request code 7320). `MediaWebViewClient` serves vault files with Range support. CI builds without the plugin if it fails to compile and then prints "vault-storage: NOT INCLUDED" (the app then falls back to the soft hiding).
- Honest limits: NOT tested on a real phone by me (Java is only parse-checked; the app-side logic was tested against a mocked plugin). Needs Android 11+ (older versions keep soft hiding). Vault files are not encrypted, not part of backups, and are erased when the app is uninstalled or its data is cleared. Share, Open in another app, and rename/move on the device are disabled for Vault files. Cast/DLNA with Vault files is untested.
- Fixed while testing: after a successful delete the Vault still listed the files as "visible in the Gallery"; the flag is now cleared.
- Tests (web, mocked native plugin): move 3 videos (one deliberately failing stays outside), confirm text, copy then delete call order, "Don't allow" banner and retry, Out restores with a new key and folder, photos copy/delete, outside photo list shrinks. Regression: vault3 and vault4 tests pass.

### Patch 85: Audio delay in the native player (-2 s to +2 s)
- New chip "Audio delay" in the native player (next to "Sub delay"). Buttons -0.5 s, -50 ms, +50 ms, +0.5 s, Apply / Reset / Cancel. Plus = sound later than the picture, minus = sound earlier (the web engine can only do plus). Range -2000 to +2000 ms.
- How: an optional audio sink (`HccDelaySink`, wrapped around Media3's audio sink by `HccDelayRenderersFactory`) moves the timestamp of every audio buffer by the delay. The player clock follows the audio, so the picture shifts against the sound. No Media3 setting exists for this, so it is a timestamp offset, not an official feature.
- Taking over a new delay: Apply sets it and does one seek to the same spot (the sink only changes the offset on a flush). After an automatic move to the next video in a queue, a tiny seek on the spot is done if that video has a different delay.
- Remembered per video: the value is saved with the other per-video settings (`perVideo.audioDelay`) and passed back to the native player next time. The web engine ignores negative values (clamped to 0).
- Optional by design: the three new files (`HccAudioDelay.java` always builds; `HccDelaySink.java` and `HccDelayRenderersFactory.java` are optional). If they fail to compile, CI drops only those two and prints "audio-delay: NOT INCLUDED"; the chip then says it is not available in this build. The native player itself stays.
- Honest limits: NOT tested on a phone and not compiled by me (Java only parse-checked; the Media3 signatures were checked against the published API docs, not the 1.3.1 sources). While a delay is on, the picture position shifts by the delay after each seek (plus: the first moments after a seek show picture from the delay ahead; minus: the picture waits briefly). At 2x speed the delay counts in video time, so it is halved in real time. Passthrough outputs (Dolby/DTS to a receiver) are untested.
- New checks in Self-test > Phone checklist: native Audio delay, Vault real removal from the Gallery, Vault Out back into the Gallery.

### Patch 86: Vault "Storage check" and upgrade of files hidden the old way
- Problem reported after Patch 84: files go into the Vault but the originals are not deleted from the phone's storage. The CI log of that build had no compile error, so the cause could not be found from the code alone; this patch makes the cause visible and covers the likely gaps.
- Vault > "Vault storage" > "Storage check": shows whether real storage is active (Android version, free space) or why not (web version, Android older than 11, or the plugin is missing in this build, with the plugin's own error text), the state of the "Also remove from Gallery" switch, how many files are hidden only inside the app, how many wait for Android's delete dialog, and the last 25 steps of the last moves (copied, asked Android, Android answered). Copy and Clear log buttons.
- Files hidden by Patch 81-83 (or while real storage was off) stay "hidden only inside the app" with the original in the Gallery. They had no way to be upgraded. A banner in the Vault now says how many there are and moves them into real storage (copy, then Android's delete dialog) with one tap. Shown only when real storage is active and "Also remove from Gallery" is on.
- Messages are honest about what happened: when real storage is off the message now says "hidden inside the app only. The originals are still in the Gallery: <reason>"; when the switch is off it says the originals were kept; when Android finds nothing to delete it says so instead of "Removed from the Gallery".
- Web-tested with a mocked native plugin: plugin present (upgrade of an old hidden file, normal add, Storage check text and log) and plugin missing (soft path, reason shown). Earlier Vault tests (vault3, vault4, vault5) still pass. Not tested on a phone.

### Patch 87: Vault "Add files" (single files) and an honest "Pick" button
- Found from the user's Storage check (engine ready, switch ON, nothing logged, one old file hidden only in the app): the Vault's "Files" button opens the file picker and COPIES the chosen file into app storage. The original stays on the phone, because an app cannot delete a file that it only got through the file picker. That is why files "went into the Vault" but never left the main storage.
- New "Add files" button (shown when real Vault storage is active): a list of the phone's videos and audio files (search by name or folder, tick single files, up to 200 shown at a time) that goes through the same copy + Android delete dialog as "Add folders to Vault".
- The old button is now called "Pick" (when real storage is active) and its message says plainly that the original file stays where it was.
- Web-tested with a mocked native plugin: both buttons present, list excludes files already in the Vault, search, move one file (copy then delete request). Not tested on a phone.

### Patch 88: CI no longer drops the native player because of a network problem
- The P87 build failed with "Download problem on attempt 1, 2, 3" twice and no code error: the GitHub runner could not download dependencies. The old script then treated that like a code error and retried WITHOUT the native player (which would have produced an APK with no native player if that second try had downloaded fine).
- Now: 4 download attempts with growing waits (20, 40, 60 s). If the build still fails only because of downloads, the job stops with a clear message and drops nothing; re-running the workflow is the fix. Optional parts (Vault plugin, audio delay) and the native player are dropped only for real compile errors.
- No app code changed.

### Patch 89: Vault no longer depends on Android's answer to know the original is gone
- Found from the user's Storage check after P87: the Vault copied the file, asked Android to delete the original, then waited for an answer that never came (Waiting: 1, no "Android answered"), although no dialog appeared and the original file really was gone from the phone. So the deletion worked, but the app did not learn about it.
- New native call `vaultCheck`: which of the originals still exist in the Gallery (by MediaStore id), plus the state of the last delete request ("request sent at HH:MM:SS", "Android answered OK/refused at ...", or "answered but no call was waiting"). Shown as "Last Android delete request" in the Storage check.
- The delete step now races two things: Android's answer, and a check every 1.5 s (up to 90 s) whether the originals are gone. Whichever comes first decides: answer OK or originals gone = removed; answer refused = "Don't allow"; neither in 90 s = "Android did not answer" with the amber retry banner.
- When the Vault opens, files still marked "original still in the Gallery" are checked once; those whose original is gone stop being counted (this clears a stale "Waiting: 1" like the user's).
- Web-tested with a mocked plugin: Android never answers but the original disappears (detected in about 1.5 s, "Removed from the Gallery", flag cleared), and the on-open check (one cleared, one kept). Earlier Vault tests still pass. Not tested on a phone. I could not find out from the code why Android showed no dialog; the new "Last Android delete request" line will show what Android reports.

### Patch 90: Encrypted Vault in a hidden folder that survives uninstall (phase 1 of 3: storage, keys, playback)
- Asked for: Vault content must stay on the phone after the app is deleted and come back after reinstalling. Chosen by the user: encrypted storage with the PIN, plus Export/Import. Split in three phases: P90 (this one) = encrypted storage + keys + playback, P91 = restore screen after reinstall, P92 = Export/Import.
- Where: `/storage/emulated/0/.HCC_Vault/` (with `.nomedia`). Android keeps files in shared storage when an app is uninstalled. The app needs "All files access" (new permission MANAGE_EXTERNAL_STORAGE, added by CI, Android 11+). The Vault has a "Safe storage" card that opens Android's permission page; without it the older plain, uninstall-losing storage is used and the app says so.
- Format: each file is `vXXXXXXXXXXXXXXXX.hcv` (random name, so the real name is not visible): 32-byte header + AES-256-CTR data (random access, so seeking works). Its details (name, folder, duration, size ...) are in an encrypted sidecar `.hcm` for the restore phase.
- Keys: one random 256-bit key per Vault section, stored in `keys.json` (backup `keys.bak`) wrapped with AES-GCM under a key made from that section's PIN (PBKDF2-HmacSHA256, 150000 rounds). The GCM tag also tells a wrong PIN. Keys are unwrapped only in memory while the Vault is open and are wiped when the Vault locks (a video playing in the native player keeps them until it closes). The main PIN cannot read section-2 files.
- PIN changes: Change PIN asks for the current PIN and re-wraps the key before saving the new one (refused if it fails). Changing the second password does the same. Removing the second password asks for it and moves its key into section 1's key ring, so those files open with the main PIN. Removing the whole PIN is refused while encrypted files exist.
- A first PIN created on a phone that already has an encrypted Vault must be the same PIN that locked it (otherwise refused with a message).
- Fingerprint/face is no longer offered on the Vault PIN screen once Safe storage is in use (the key needs the typed PIN). App lock and settings still accept it.
- New native files (all optional, found by reflection, own CI fallback): HccVaultCrypto (no Capacitor/Media3), HccVaultSafePlugin (separate plugin "HccVaultSafe", so the older Vault plugin and the player are not at risk), HccVaultServe (decrypted bytes + Range for the web player, photo thumbnails), HccVaultDataSource + HccVaultDataFactory (Media3 reader for `hccvault://file`, wrapped around the player's normal sources). NativePlayerActivity: wraps the data source factory by reflection, holds a key lease while open, refuses TV casting of encrypted videos (the TV would get scrambled data). MediaWebViewClient and MainActivity: reflection hooks only.
- CI: MANAGE_EXTERNAL_STORAGE added; compile errors in the Safe storage files drop only those files ("safe-storage: NOT INCLUDED"), errors only in the Media3 reader drop only the reader ("safe-storage-player: NOT INCLUDED"), the native player stays.
- Older plain Vault files: a row "Encrypt N older file(s)" in the Safe storage card moves them into the encrypted folder.
- Tested: the crypto class was compiled and run on a normal JVM (5 MB file; 300 random range reads including block edges; wrong PIN; PIN change; section 2 and key ring; lock while a player is open; delete; keys.bak fallback; "reinstall" = same keys.json + same PIN restores): all pass. The plugin, data source and serve classes pass a semantic compile check against Android 23 stubs plus hand-written Capacitor/Media3 stubs (only API 29/30 names are unresolved there, as expected). App logic was web-tested against a mocked plugin in 3 modes (permission denied, earlier keys on the phone, everything granted): encrypted add, key open/close, wrong key, Out, older-file encryption, change/remove second password, change PIN, refused Remove PIN. Earlier Vault tests still pass.
- NOT tested on a phone: actual playback of `.hcv` files in the WebView and in ExoPlayer, the All files access page, real PBKDF2/GCM on Android, the CI build with the new Java. Known limits: no seek-preview thumbnails and no TV cast for encrypted videos in the native player; AVI/WMV still unsupported; a 4-digit PIN is weak against someone who copies the folder (use 6 to 8 digits); a forgotten PIN means the files can never be opened; renaming or favouriting an encrypted file does not update its sidecar yet (P91); photos larger than 64 MB get no thumbnail; Android 10 and older do not get Safe storage.

### Patch 91: Restore the Vault after uninstall and reinstall (phase 2 of 3)
- Asked for: after deleting the app and installing it again, the Vault content must come back into the Vault. Uses the encrypted folder from P90.
- Restore screen: on the locked Vault screen there is a link "Reinstalled the app? Restore your earlier Vault". If the encrypted folder already holds files and the Vault is empty it becomes a prominent button "Restore your earlier Vault (N encrypted file(s) found)". The sheet asks to allow All files access (Android's page), then the OLD main PIN, and the second password only if you had one.
- What it does: the PIN unwraps the key from `keys.json` (a wrong PIN is refused by the GCM tag); the app PIN (and second password) is set to the same values so the Vault opens normally; the encrypted folder is scanned for files the app does not know yet; each file gets its row back (name, folder, duration, size, favourite, hidden, photo or video) from its encrypted sidecar; the Vault then opens. The same scan also runs by itself whenever the Vault opens, so files added to the folder later are picked up.
- Sections: the main PIN restores section 1. Section-2 files are restored only when the second password is typed in the same sheet. A second password typed in the main PIN box gets a clear message instead of opening section 2. The restore is refused if the app already has a different PIN and Vault files.
- Files without a readable sidecar (for example a sidecar lost or an interrupted write) are restored as "Restored <id>.<ext>" in a folder "Restored", so nothing is lost; the file itself plays normally.
- Sidecar upkeep: renaming, favouriting, hiding or moving an encrypted file now rewrites its encrypted sidecar (after 1.5 s, one write per file for several quick edits). Play counts and last-played time do not trigger writes. This closes the P90 limit "renaming does not update the sidecar".
- Native: HccVaultCrypto got `sectionOf(kid)` (which section a key id belongs to, 0 if its key is not open); HccVaultSafePlugin got `safeScan({known})` (lists encrypted files that are not known yet, with kind, extension, plain size, section and decrypted sidecar; files whose key is not open are only counted).
- Tested: JVM crypto test (sectionOf and the earlier suite) all pass; Java parse check 0 errors and the Android-23 stub compile shows only the expected API 29/30 names; web test with a mocked plugin: link without access, allow access, found files, wrong PIN, second password typed as main PIN, restore of a video with details, a photo with a vault thumbnail, a file without details, section-2 file not restored with the main PIN only and restored with both PINs, normal Vault opening afterwards; sidecar sync test on the dev server (3 quick edits give one write with the latest name and favourite, no url in the sidecar, plain old rows and play counts give no writes). Not tested on a phone.
- NOT restored (kept only in the app's own database, which uninstall erases): playback positions, history, notes, bookmarks, playlists. Restore needs All files access and the same PIN; a forgotten PIN means the files stay locked forever. Other limits from P90 still apply. Export/Import comes in P92.

### Patch 92: Export / Import backup of the encrypted Vault (phase 3 of 3)
- Asked for (with P90 and P91): the user chose "both": encrypted Vault kept on the phone after uninstall (P90, P91) AND an Export/Import button (this patch). It covers a new phone, a wiped phone, or keeping a copy on an SD card / USB drive / cloud-synced folder.
- Export: Vault > Safe storage card > "Export backup to a folder". Android's folder picker opens; the app creates `HCC_Vault_Backup_<date>_<time>` inside the folder you picked and copies into it the encrypted files (`.hcv`), their encrypted details (`.hcm`), the key file (`keys.json`, `keys.bak`) and, last, `backup.json` (a small list: how many files, which Vault). Nothing is decrypted or re-encrypted. The copy is checked by size; a file that fails is removed and the result says "NOT complete". The backup opens only with the PIN(s) the Vault had at export time. Android does not allow the top of the storage or the Download folder in the picker: pick a normal folder.
- Import: Vault > "Import backup from a folder" (also in the "Restore earlier Vault" sheet, so a fresh install on a new phone can use it before any PIN exists). Pick the backup folder or the folder around it (the newest `HCC_Vault_Backup_...` inside is used). Rules, in order: (1) backup without a readable key file: refused. (2) This phone has no key file: the backup's key file is installed, files are copied; the Vault locks and you restore with the PIN you had when exporting (the P91 restore screen). (3) Same Vault (the key file carries a random Vault id; new in P92, added to an older key file on first export or import): only missing files are copied, your current key file and PIN stay; files that need a key this phone does not have (backup newer than this Vault) are counted and left out. (4) A different Vault and this phone has encrypted files: refused ("take your current encrypted files out first"), nothing changes, because two Vaults both start their key ids at 1 and would be read with the wrong key. (5) A different Vault but no encrypted files here: the old (useless) key file is replaced. Every file's header is checked (must be a Vault file whose key id is known) and written as `.part`, then renamed, so an interrupted import leaves no broken file. Free space is checked first (plus 100 MB spare). Same-name files of the same size are skipped, so importing twice copies nothing twice; details files are replaced only when the backup's copy is newer.
- After a same-Vault import the Vault list is refreshed with the P91 scan, so new files appear at once.
- Native: new optional plugin `HccVaultBackup` (HccVaultBackupPlugin.java: folder picker through ACTION_OPEN_DOCUMENT_TREE and DocumentsContract, no new dependency), registered by reflection in MainActivity. It is its own file so that a compile problem there cannot take encrypted storage with it: CI drops only it ("vault-backup: NOT INCLUDED") and the app then shows "Backup is not in this app build" instead of buttons; dropping Safe storage also drops it. HccVaultCrypto got: `vaultId`/`ensureVaultId` (id inside keys.json, created with new key files), `kidsIn`, `vaultIdIn`, `localKids`, `kidOfHeader`, `installKeys` (wipes keys held in memory, writes `.part` files then renames). The Storage check shows "backup part yes/no".
- Tested: JVM crypto test (id kept by PIN change, id added to an old key file once, key ids, header check, new-phone simulation: empty folder, install keys, copy file and details, the backup PIN opens them and an old PIN does not, no leftover `.part`) all pass; Java parse check 0 errors; semantic compile against Android 23 stubs: no errors in the new file (only the known API 29/30 names elsewhere); web test with a mocked plugin: rows shown, cancel gives no message, success/failed export messages, all four import refusals, same-Vault import then list refresh, new-keys import locks the Vault and the restore sheet takes the PIN (wrong PIN refused, right PIN opens), restore sheet import on a phone without keys, and the build without the backup part shows an honest notice instead of buttons; earlier Vault tests still pass.
- NOT tested on a phone: the real folder picker, writing into SD card / USB / cloud providers, reading a backup made on another phone, big files. The folder-picker part of the plugin cannot run on a normal computer. Known limits: the backup holds only encrypted Vault files (older plain Vault files, playback positions, history, notes, bookmarks, playlists are not in it); someone who gets the backup can try PINs offline, so use a 6 to 8 digit PIN; a forgotten PIN means the backup cannot be opened either; some cloud providers do not report file sizes (then only the byte count is checked); progress is shown per file, not per byte.


### Patch 93: Vault home screen redesign (clean dashboard, settings in their own screen)
- Asked for: a very clean Vault home screen, every setting in a separate place, and a good-looking 2-column card layout.
- New file `screens/Vault.tsx` (the Vault moved out of `Tools.tsx`; `RestoreBox` moved with it, unchanged). The Vault still lives on the single route `/private`, with `?t=` choosing the view, so it still locks only when you leave it: `/private` home, `?t=video|audio|photo` folders, `?t=history`, `?t=settings`.
- Home screen: header with a Lock button; a hero card (Your Vault / Second section, "Encrypted with AES-256 · kept after uninstall" or "Hidden inside this app", and three boxes: Files, Size, Protection); amber strips only when something needs attention (originals waiting for Android's delete dialog, soft-hidden originals, closed key, older files not encrypted); a full-width "Add to Vault" button; and six 2-column cards: Videos, Audio, Photos (with up to 3 thumbnails), History, Backup, Settings. Each card shows a big count and a short line ("2 folders · 481 MB", or "Empty").
- Backup card: opens a sheet with "Export backup to a folder" and "Import backup from a folder" (same actions as P92). When Safe storage is off or the backup part is not in the build, the card is dimmed and the sheet says why instead of showing dead buttons.
- Folder screens: one card grid (2 columns) or list, an "Open all Vault videos/audio/photos" button for search, sort and grouping, and "Out" per folder (same confirm dialogs as before).
- Vault settings screen: Passwords (main PIN pointer, second password add/change/remove), Safe storage (turn on, status, open key, encrypt older files, pointer to Backup), Gallery ("Also remove from Gallery"), Checks (Storage check), and a plain-words "About the Vault" text.
- No change to encryption, storage, restore or backup logic. Only the screens changed.
- Tested (web, mocked native plugins): all earlier Vault tests (add, Out, second password, soft-hidden upgrade, silent delete detection, encrypted add and migration, restore after reinstall, Export/Import and the no-backup build) were adapted to the new layout and pass; `tsc` clean; `npm run build` ok; screenshots of home, folders, photos, history, settings, backup and add sheets checked at 412x840.
- NOT tested on a phone: the new layout on real screens, and everything listed as untested in Patch 90 to 92.

### Patch 94: Playback position, history, bookmarks and notes come back after a reinstall
- Asked for: "Next" after P93. This is suggestion 1 of P93: after uninstall and reinstall the Vault files came back, but "Continue watching", history, bookmarks and notes did not.
- What is saved now, per encrypted video / audio file, inside its encrypted details file (`.hcm`, same key and same AES-CTR as before, so no new file and no native change): resume position and completed flag, up to 30 play times, bookmarks (kind, label, text, time), notes, per-video settings (speed, aspect, delays, zoom, rotation; the subtitle choice is dropped because it points at a table that is not restored), intro-skip times, watch time, play count and last played. Not included: downloaded subtitle cues, attachments, quizzes, formulas, playlists, collections (they stay only in the app's own database, which uninstall erases).
- When it is written: 30 s after the first change (not after every 5 s position save), right before the Vault key is locked (leaving the Vault, app to background; the lock waits for this write, at most 3 s), when the Vault is opened (changes made while it was locked), after a rename/favourite (the rename write now carries the details too, it would have wiped them otherwise), when a file is added or older files are encrypted, and before an Export backup. Files with unsaved details are listed in localStorage (`hcc.vstate.dirty`), so a closed app or a locked Vault does not lose the list. A section whose key is closed keeps its files pending.
- Size cap: 40 KB of details per file; the oldest bookmarks and notes are dropped first, the position is always kept.
- Restore: `restoreFromSafe` reads the `state` part and writes the rows back under the new key (`vault:<kind>:<id>`), private = the file's section. Restored rows do not mark themselves as changed. The toast says how many files got their details back. Export backup carries these details too (`.hcm` files are copied), as of the last save.
- No native (Java) change in this patch: the CI result of P92/P93 for the native parts stays the same.
- Tested (web, mocked native plugins, 23 new checks in a dev-server test): restore brings back position, plays, bookmarks (kind, text), notes (timed and general), per-video settings, intro skip, watch time, play count; the first change writes nothing immediately; flush writes position, 3 bookmarks, 3 notes, 3 plays and keeps name, folder, favourite; no URLs or list keys in the details; rename keeps the details; leaving the Vault writes first and locks second; changes while locked wait and are written when the Vault opens; 300 bookmarks of 1 KB are trimmed under 40 KB and keep the position; wipe the whole app database, open the Vault, everything is back, a second restore pass makes no duplicates. All P90 to P93 tests pass unchanged (vault3 to vault12, self test, tsc, build).
- NOT tested on a phone: any of it. Known limits: "Clear resume positions" (clear all) does not rewrite the details, so an old position can come back after a reinstall; if the app is uninstalled within about 30 s of the last change while the key is closed, that change is not in the file; the native player's position is saved when it closes, so it reaches the file at the next Vault opening.
- Not done on purpose: auto-lock delay and a PIN-length nudge. A delay would loosen the immediate lock and cannot be tested without a phone; the 6 to 8 digit advice stays in the Vault settings text.

### Patch 95: Search in the Vault, folder rename and sort, two privacy fixes
- Asked for: "Next" after P94 (the proposed next step: search and sort inside the Vault, folder rename). Search, sort and grouping already existed in the full Vault lists (`/videos?vault=1`, `/audio?vault=1`); what was missing is added here.
- New screen `screens/VaultSearch.tsx` (`/private?t=search`, Search button on the Vault home): one box over the videos, audio and photos of the open section (name and folder words, any order) and over the text of their notes and bookmarks (tap: play from that time). Chips All / Videos / Audio / Photos; sort Name / Newest / Biggest / Longest; at most 100 rows per group (the count says so). The typed words are not stored on the phone. The other password section is never searched.
- Folder cards: "Rename" button (name only; `/ \ : * ? " < > |`, "." and ".." refused; a same-name folder is shown as one, with a warning). Nothing moves on the phone; the new folder name goes into the encrypted details, so it survives a reinstall. Files that are only hidden inside the app keep their phone folder name. "Out" creates the folder with the new name, or uses "HCC Restored" when Android refuses it. Sort chips Name / Size / Files.
- Rename / favourite changes are now also kept in the "not yet written" list, so locking within 1.5 s cannot lose them (photos included).
- Privacy fix (bug since the Vault and mini player exist): a Vault video kept playing in the mini player after the Vault was left or locked, and could be opened full screen from there without the PIN. It now stops when you leave the Vault for another screen or tap Lock. The player's own sub-screens (Info, Queue, Gesture settings) keep it.
- Privacy fix: after a crash or a killed app, the "Resume" offer could open a Vault video without the PIN. Vault files are no longer offered.
- Fixed from P93: the Backup card said "Needs Safe storage" when the backup part was missing from the build; it now says "Not in this build".
- No native (Java) change.
- Tested (web, mocked native plugins): 34 new checks (search by name, folder words, note, bookmark; section isolation; back keeps the words; chips, photo viewer; rename validation, row and encrypted details, photos, rename then immediate leave; mini player closed by leaving and by Lock; no Resume offer for a Vault file, still offered for an ordinary one). All P90 to P94 tests pass; `tsc` clean; build ok; screenshots at 412x840.
- NOT tested on a phone. Still open: a Vault video that is playing full screen when the app goes to the background is not closed (the key is wiped; behaviour unchanged). The native Android player was not changed.

### Patch 96: Pictures for encrypted Vault videos, PIN cover after background
- Asked for: "Next" after P95.
- Correction to an earlier statement: encrypted videos were not all plain cards. The web engine already took a scene from formats it can decode (MP4 etc.) and saved it **unencrypted** in the app database. MKV / HEVC had no picture.
- Android now makes the picture from the decrypted bytes in memory (new `HccVaultFrame.java`, served by `HccVaultServe.thumb`, only while that section's key is open). Nothing is written to the phone. At most two are asked for at a time.
- Encrypted video pictures are no longer saved in the app database. A copy saved by an older version is deleted the first time Android makes the new picture for that card; if Android cannot, the old one is kept and shown.
- Vault video folders show the first video's scene; Vault search rows show video pictures.
- Privacy gap left open in P95 is closed (web player): after the app was in the background, a full-screen Vault file is paused and covered until the PIN of its section is typed (the other section's PIN closes it and opens that section). A mini player is closed. "Close video" closes it.
- Video info / Queue / Gesture settings opened from a Vault video no longer lock the Vault while that video is loaded.
- PIN pad fits a sideways (landscape) screen.
- Behaviour changes: Vault audio and video now pause when the screen goes off; picking a subtitle file from the player asks the PIN again.
- Native change: `HccVaultServe.java` edited, new `HccVaultFrame.java`. CI drops only the new file if it fails to compile (`vault-video-thumbs: NOT INCLUDED`); the app then uses the web scene, in memory.
- Tested: Java decrypt-and-read source on the JVM with Android stand-ins (13 checks); compile of the three Vault files against the android-23 API jar (the one newer call stubbed); web with mocked native plugins: 28 new checks; earlier Vault tests rerun with no failures; TypeScript and build clean.
- NOT tested on a phone. To check there: MKV / HEVC pictures, screen off and back, picture-in-picture with a Vault video. The native Android player screen is not covered by this PIN cover.

### Patch 97: Vault backup reminder
- Asked for: "Next" after P96 (the proposed next step).
- Vault home: a "Back up your Vault" card when encrypted files of the open section have no backup and the last complete export is older than the chosen period (or there is none). "Back up now" opens the Backup sheet; "Later" keeps it quiet for one period, per section.
- Vault settings: Backup reminder Off / 7 days (default) / 30 days.
- Backup tile shows "N files not backed up" or "Backed up <date>"; the Backup sheet shows the last backup time.
- Recorded only after an export in which every file was copied: the time and the random names of the encrypted files. Kept in this app's storage, so after a reinstall (or after importing a backup) it starts as "no backup recorded". The app cannot know if the backup folder was later deleted or moved.
- Counts files only. Playback positions, notes or folder names changed after an export do not bring the card back.
- It is a card inside the Vault, not a phone notification.
- No native (Java) change.
- Tested (web, mocked native plugins): 17 new checks; earlier Vault tests rerun with no failures; TypeScript and build clean. NOT tested on a phone.

### Patch 98: Fingerprint unlock for the encrypted Vault
- Asked for: "Next" after P97 (the option proposed earlier).
- Vault settings > Fingerprint > "Unlock with fingerprint". Off by default. Opens the MAIN section only; a second password is always typed.
- How: one AES key is made in the phone's secure hardware (Android Keystore) that can only be used right after a strong fingerprint check. It seals a copy of the main section's key; the sealed copy is kept in the app's no-backup folder. The key never reaches the web part of the app.
- Anyone whose fingerprint is saved on the phone can then open the main Vault.
- Turns itself off: a new fingerprint added on the phone, PIN changed or removed, second password removed (turn it on again if wanted), or the Vault's keys changed.
- After the "Lock" or "Close video" button the sheet does not open by itself; use the "Use fingerprint" button.
- Needs Android 11+ and a fingerprint (or face) Android rates as strong. Most face unlocks are not. Not part of backups; after a reinstall, type the PIN and switch it on again.
- Also fixed: a lock that was still writing playback details could wipe a key opened a moment later. Unlocking now waits for it.
- Native: new HccVaultBioPlugin.java; HccVaultCrypto.java gained key export / import. CI drops only the fingerprint part (vault-fingerprint) if that file fails to compile.
- Tested: web with mocked native plugins (28 new checks), Java logic with stand-in Android / Keystore classes (24 checks), TypeScript and build clean, earlier Vault tests rerun. NOT tested on a phone; the real Keystore and fingerprint sheet have not run.

### Patch 99: Share for videos, audio, photos and folders
- Asked for: share option like Quick Share, WhatsApp, Telegram and others; P98 to be built together with it.
- Android: opens the system share sheet. Which apps appear (Quick Share, WhatsApp, Telegram, Bluetooth ...) depends on the phone; the app does not pick one.
- Share buttons: folder cards / grid / list and folder selection, inside a folder ("Share folder"), long-press selection of videos and audio, grouped lists, collections, video player (top bar and More), audio player, video information, photo viewer, photo selection, albums.
- A folder is sent as its files (the folder itself does not travel). Up to 100 files per share; larger sets are offered in parts. Some apps accept fewer.
- Files kept only inside the app (added files, downloads) are first copied to the app cache (up to 1 GB at once, progress + Cancel); copies are removed after 6 hours.
- Stream links are shared as text. Links with login / private headers are not shared.
- Vault files are not shared: take them out of the Vault first.
- Not there: a Share button inside the native Android player screen (MKV etc.); share those from the list.
- Also: the bottom selection bars had lost their bottom padding (icons on the screen edge); fixed.
- Native: new HccSharePlugin.java (CI drops only `share` if it fails to compile; older builds can then share one kind of phone file, up to 50); update file paths gained cache/share.
- Tested: web with mocked native plugins (32 checks), Java compile check with stand-in classes and a file-name test, earlier Vault tests rerun. NOT tested on a phone: the real share sheet has not run.


## Patch 100: Share inside the native (MKV) player, top buttons reachable in portrait
- **Share button** in the native player's second button row (first place). Pauses the video, then opens Android's share sheet: a phone video is sent as a file, a plain web stream as its link.
- **No button** for Vault videos, private videos and streams that need sign-in details. The app passes one yes / no mark per queue entry (`shareOk`); the native side also refuses anything that is not a MediaStore or http(s) address.
- Opening the share sheet does not start picture-in-picture.
- **Top row:** in portrait the buttons did not all fit (by the sizes in the code) and the last ones would be cut off; the row now scrolls sideways. In landscape it looks as before.
- Changed: `NativePlayerActivity.java`, `HccMediaStorePlugin.java` (one extra), `lib/share.ts`, `lib/nativePlay.ts`, `lib/mediastore.ts` (type), `screens/SelfTest.tsx`. No new dependencies, no database changes.
- Tested: type check and web build; share rules in Java (12 cases) and in the web app with a mocked native plugin; the new Java compiled against Android classes with stand-ins for Media3. **Not tested on a phone**, and the full native player could not be compiled here (no Media3 libraries).

## Patch 101: Share from inside the Vault
- **Where:** the selection bar in Vault videos and audio, the selection bar in Vault photos, and the Vault photo viewer. Outside the Vault nothing changed: hidden files are never shared.
- **Warning first:** the app you choose gets a readable copy and can keep it; the Vault cannot take it back. Cancel there does nothing at all. The files stay in the Vault.
- **Temporary copy:** Vault files are decrypted into the app's private cache (`cache/share/private/`), shared through the app's FileProvider, and removed after 30 minutes and at the next app start. While the app is not running nothing can remove them: they stay until the next start (other apps cannot read that folder on their own).
- **Safety stops:** if the Vault locks while the copy is made, nothing is sent; Cancel stops the copy; if one file fails, nothing is sent and the finished copies are removed. Only files of the open password's section.
- **Limits:** 20 files and 2 GB per share; free space of at least the file size plus 200 MB.
- **Not included:** no Share button in the Vault video player or the native player for Vault videos.
- Changed: `HccSharePlugin.java` (the Vault code is reached by reflection, so the plugin still builds alone), `lib/share.ts`, `ui/ShareHost.tsx`, `screens/Library.tsx`, `screens/Images.tsx`, `screens/SelfTest.tsx`. No new dependencies, no database changes.
- Tested: type check and web build; Java test against the real Vault encryption code with Android stand-ins (16 checks: exact copy, locked, cancel, clean-up); app screens with a mocked phone layer (18 checks) and a section-isolation check (3); earlier Vault and share tests. **Not tested on a phone.**

## Patch 102: "Move to Vault" everywhere and a folder browser for adding files
- **Move to Vault:** a ⋮ button on videos, songs, photos, folders and albums opens a small menu with Move to Vault, Share, Open and Select. It is on the Library, Folders, Photos, Home, Search and Collections screens. There is also a Move to Vault button in the selection bar, the photo viewer, the web video player (More) and the audio player. The PIN is asked, then the usual warning, and the files leave the normal screens.
- **Adding from inside the Vault:** "Add files" > "Browse folders and files" opens a full screen: folder list, then the files in a folder. Search, type filter (All, Videos, Audio, Photos), age filter (24 h, 7 days, 30 days), sort by name, date, size or length, list or grid, preview before picking, tick whole folders or single files, Select all, total size. The screen closes after a move. "Pick with the file manager" is still there.
- **Also fixed:** one Back press now closes only the newest open layer; the PIN sheet shows above the photo viewer; the selection bar now fully covers the bottom navigation icons; playlists and the queue no longer list hidden files outside the Vault.
- **Not included:** no Move to Vault in the native (Media3) player, which opens formats such as MKV; use the lists. Moving a folder moves the media shown in it; other files stay and an empty folder can remain on the phone. Photos of an album move from the Photos screen or the Vault browser. Picking videos and photos together shows two warnings and two Android delete boxes. A preview only works for formats the web view can play.
- Changed: new `lib/toVault.ts`, `ui/ItemMenu.tsx`, `ui/VaultPicker.tsx`; `lib/router.ts`, `ui/ui.tsx`, `ui/MediaViews.tsx`, `ui/PlayerScreen.tsx`, `ui/PlayerSheets.tsx`, `VideoPlayerApp.tsx` and the screens `Browse`, `Library`, `Images`, `Home`, `GlobalSearch`, `Collections`, `AudioPlayer`, `Vault`, `SelfTest`. No Java or Android changes, no new dependencies, no database changes.
- Tested: type check and web build; app screens in a phone-sized browser with a mocked phone layer (move menu, folder browser, Back steps, selection bar, player and audio buttons) and the earlier Vault and share tests. Two older test scripts stop at a step that also stops on Patch 101. **Not tested on a phone.**

## Patch 103: "Move to Vault" in the native player, and pinned folders
- **Native player (MKV, TS and others):** the second button row has Move to Vault. It moves the video that is on screen. The player closes, the app asks the Vault PIN and shows the usual warning, then the file moves; its resume position goes with it. Cancel at the PIN or warning leaves the file where it was (the player stays closed). The button is not shown for Vault or private videos, for files opened from another app, or when the administrator turned the Vault off.
- **Pinned folders:** "Pin folder to top" in a folder's menu on the Folders screen, or the pin button inside a folder of the Vault file browser. Pinned folders come first in both places with any sort order, show a pin mark, and can be unpinned the same way. The Videos screen's folder grouping does not use pins.
- Changed: `NativePlayerActivity.java`, `HccMediaStorePlugin.java` (one extra in, one result out), new `lib/pins.ts`, `lib/toVault.ts`, `lib/nativePlay.ts`, `lib/mediastore.ts` (type), `settings.ts` (`library.pinnedFolders`), `screens/Browse.tsx`, `ui/VaultPicker.tsx`, `ui/PlayerScreen.tsx`, `screens/SelfTest.tsx`. No new dependencies, no database changes.
- Tested: type check and web build; app screens with a mocked phone layer (33 checks: native player result, both web-player hand-overs, pins) and the earlier Vault and share tests. The Java was compiled against Android classes; no new errors apart from the missing Media3 libraries, which could not be added here. **Not tested on a phone.**

## Patch 104: subtitle files next to a video load by themselves
- **What:** on the phone, `Lecture.srt`, `Lecture.vtt`, `.ass` or `.ssa` beside `Lecture.mp4`, or in a `Subs` / `Subtitles` folder next to it, are picked up. Language and flag words are allowed after the name (`Lecture.hi.srt`, `Lecture_english_forced.srt`); other names such as `Lecture 2.srt` are not. At most six files per video, 3 MB each.
- **Both players:** the web player copies them into the video's subtitle list (once per file name, so a later edit of the file is not re-read there) and shows the preferred language. The native player gets the files themselves, after any subtitle chosen earlier with Sub+.
- **Needs:** "All files access" on Android 11 and newer (the same permission Safe storage uses). Settings > Subtitles has a switch (on by default) and a row that opens the Android page. With "Show subtitles by default" off, files are listed in the web player but not sent to the native player.
- **Only** videos found by the phone scan; not files opened from another app, links, or Vault videos. A subtitle file left on the phone stays there when its video moves to the Vault.
- Changed: new `HccSubFinder.java`, `HccMediaStorePlugin.java` (`findSubtitles`), new `lib/autoSubs.ts`, `lib/subs.ts` (three-letter language codes, flag words), `lib/nativePlay.ts`, `lib/mediastore.ts`, `engine/player.ts`, `settings.ts` (`subtitle.autoDetect`), `screens/Settings.tsx`, `screens/SelfTest.tsx`. No new dependencies, no database changes.
- Tested: type check and web build; Java test of the file matching with real files (26 checks); app screens with a mocked phone layer (18 checks) and earlier tests. The new plugin method was compiled against stand-ins only. **Not tested on a phone.**

## Patch 105: keyboard and earbud buttons, pause on unplug, double Back when locked
- **Keyboard:** Space or K play/pause; ← → seek by the seek step; J / L 10 seconds; ↑ ↓ volume (the phone's volume in the app); M mute; N / P next / previous; [ ] speed; F fullscreen (web player only, the native player is always fullscreen). On the web and mini player, only Space / K work outside the player screen. Typing in a text box is not affected. A button reached with Tab is still pressed by Space. TV-style remotes keep their arrows for moving between buttons.
- **Earbuds, headsets, remotes:** play, pause, next, previous, fast-forward and rewind buttons control both players. The web player (video and music) now holds an Android media session for this, so the buttons also reach it with the screen off when "Keep playing in background" is on. A Vault file's name is not sent to that session.
- **Headphones disconnected:** playback pauses (both players, and YouTube links in the app). Settings > Playback > "Pause when headphones disconnect", on by default. A web page cannot detect this, so the setting shows as unavailable outside Android.
- **Locked screen:** one Back shows "press back again"; a second Back within 2 seconds leaves the player. Before this, the web player ignored Back while locked and the native player left on the first Back. Keys and earbud buttons keep working while the touch screen is locked.
- **Also:** opening a video in the native player now pauses music left playing in the mini player. Connecting a Bluetooth keyboard no longer restarts the native player (`keyboard|navigation` added to its `configChanges`).
- Changed: new `lib/playerKeys.ts`, `HccKeys.java`, `HccMediaKeys.java`; `NativePlayerActivity.java`, `MainActivity.java`, `HccMediaStorePlugin.java` (`mediaKeys`, unplug receiver, one extra), `engine/player.ts`, `lib/nativePip.ts`, `lib/nativePlay.ts`, `lib/mediastore.ts`, `lib/backButton.ts`, `lib/youtube.ts`, `settings.ts` (`playback.pauseOnUnplug`), `screens/Settings.tsx`, `screens/SelfTest.tsx`, `ui/PlayerScreen.tsx`, `VideoPlayerApp.tsx`, `.github/workflows/android.yml`. No new dependencies, no database changes.
- Tested: type check and web build; key and locked-Back logic of the native player on the JVM with stand-in player classes (39 checks); app screens in a phone-sized browser with a mocked phone layer (54 checks) and earlier tests. The Media3 calls were not compiled here. **Not tested on a phone:** real earbuds, unplugging, a Bluetooth keyboard and the YouTube pause.
