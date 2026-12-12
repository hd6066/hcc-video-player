# Native Android engine (not built)

The web build plays what the WebView supports (MP4/H.264, WebM, HLS via hls.js, DASH via dash.js). MKV/AVI/TS reliability, HW/SW decoder choice, DTS/AC3, ASS styling, MediaStore scan, guaranteed background audio need a native engine.

Contract (see `src/modules/video-player/lib/native.ts`): Capacitor plugin named `HccMedia3`, must implement `ping()` (the app probes it to detect availability) plus the open/play/pause/seek/rate/track methods declared in native.ts. Suggested implementation: AndroidX Media3 ExoPlayer + MediaSessionService (foreground service for background audio) + MediaStore query for library scan.
Until it is installed the Decoder screen shows "Not installed" and dependent controls are disabled with an explanation.

## Device media scan (implemented, untested on a device)
`native/android/` holds a small Capacitor plugin (`HccMediaStore`) and a WebView client. The CI workflow copies it into the generated `android/` project and adds the media permissions. It lists videos/music from MediaStore, makes thumbnails natively, and serves `/_hcc_media_/{video|audio}/{id}` with HTTP Range so seeking works. The Media3/ExoPlayer engine is still not included.

## Picture-in-Picture and background playback (Phase 6)
CI adds to AndroidManifest.xml: FOREGROUND_SERVICE, FOREGROUND_SERVICE_MEDIA_PLAYBACK, POST_NOTIFICATIONS, supportsPictureInPicture on the activity, and the HccPlaybackService declaration. Plugin methods: pipSupported, enterPip, setAutoPip, startBackground, stopBackground; event "pip".

## Native Media3 player (Phase 11)
NativePlayerActivity.java uses androidx.media3 exoplayer and ui 1.3.1 (added to app/build.gradle by CI). The plugin locates it by class name (nativePlayerAvailable, openNative), so the app still compiles when CI removes it after a failed first build. The build log of the failed attempt is printed in the "Build debug APK" step: look for the warning "Build with the native Media3 player FAILED".
