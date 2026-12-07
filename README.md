# HCC Premium Video Player (Hariom App module)

React + TypeScript + Vite + Tailwind + Dexie + Capacitor. Standalone module, mountable inside the Hariom App:

```tsx
import { HccVideoPlayerModule, setHccBridge } from './modules/video-player';
<HccVideoPlayerModule routerBase="" />
```

## Run
```
npm install --legacy-peer-deps
npm run dev      # dev server
npm run build    # tsc + vite build
```

## Android (Capacitor)
```
npm run build && npx cap add android && npx cap sync android
```
Native Media3 engine is NOT included. See docs/ANDROID_NATIVE.md.

## Docs
- docs/REPORT.md - implementation report (what works, what does not)
- docs/ANDROID_NATIVE.md - native plugin contract
- docs/SUPABASE.md - AI edge function setup

## Honesty note
Tested only in headless Chrome (web). Nothing here has been run on a real Android device.
