# Native Android engine (not built)

The web build plays what the WebView supports (MP4/H.264, WebM, HLS via hls.js, DASH via dash.js). MKV/AVI/TS reliability, HW/SW decoder choice, DTS/AC3, ASS styling, MediaStore scan, guaranteed background audio need a native engine.

Contract (see `src/modules/video-player/lib/native.ts`): Capacitor plugin named `HccMedia3`, must implement `ping()` (the app probes it to detect availability) plus the open/play/pause/seek/rate/track methods declared in native.ts. Suggested implementation: AndroidX Media3 ExoPlayer + MediaSessionService (foreground service for background audio) + MediaStore query for library scan.
Until it is installed the Decoder screen shows "Not installed" and dependent controls are disabled with an explanation.
