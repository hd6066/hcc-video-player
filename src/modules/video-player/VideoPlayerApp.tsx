import { GlobalSearch } from './screens/GlobalSearch';
import { YouTube } from './screens/YouTube';
import { Images } from './screens/Images';
import { CollectionsRoute } from './screens/Collections';
import { Component, useEffect, useState, type ReactNode } from 'react';
import { Home as HomeIcon, Film, Music2, ListVideo, Settings as Cog } from 'lucide-react';
import Home from './screens/Home';
import { Library } from './screens/Library';
import { Duplicates, Folders, PlaylistDetail, Playlists, QueueScreen } from './screens/Browse';
import { Compare, Downloads, Info, Learning, Network } from './screens/Tools';
import { Private } from './screens/Vault';
import { PipManager } from './ui/PipManager';
import Dashboard from './screens/Dashboard';
import { SettingsRouter } from './screens/Settings';
import { PlayerHost } from './ui/PlayerHost';
import { PlayerScreen } from './ui/PlayerScreen';
import { MiniBar } from './screens/AudioPlayer';
import { PinPad } from './ui/PinPad';
import { VaultCover } from './ui/VaultCover';
import { Sheet, Toasts } from './ui/ui';
import { ShareHost } from './ui/ShareHost';
import { ItemMenuHost } from './ui/ItemMenu';
import { nav, replace, useRoute } from './lib/router';
import { player, usePlayer, closeVaultPlayback } from './engine/player';
import { setBackgroundGate } from './lib/mediastore';
import { initBackButton } from './lib/backButton';
import { initPlayerKeys } from './lib/playerKeys';
import { initOpenWith } from './lib/openWith';
import { clearThumbCache } from './lib/files';
import { getSettings, patchSettings } from './settings';
import { db } from './db';
import { Capacitor } from '@capacitor/core';
import { toast } from './lib/toast';
import { canPlayNative, nativePlayerAvailable, playNative } from './lib/nativePlay';
import { useSecurity, lockPrivate, answerVaultRequest } from './lib/security';
import { useVaultJob } from './lib/vault';
import { initSidecarSync } from './lib/vaultMove';

function Splash() {
  return (
    <div className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-bg">
      <div className="relative flex h-24 w-24 items-center justify-center">
        <span className="absolute inset-0 animate-pulseRing rounded-full bg-primary/40" />
        <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-primary text-3xl font-black shadow-lg shadow-primary/30">H</div>
      </div>
      <h1 className="mt-6 animate-fadeUp text-xl font-bold tracking-wide">HCC Premium Video Player</h1>
      <p className="mt-1 text-xs text-muted">Professional · Advanced · Offline-first</p>
    </div>
  );
}

class Boundary extends Component<{ children: ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null };
  static getDerivedStateFromError(err: Error) { return { err }; }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <h2 className="text-lg font-semibold">Something went wrong</h2>
        <p className="max-w-sm text-xs text-muted">{this.state.err.message}</p>
        <button className="btn btn-primary" onClick={() => { this.setState({ err: null }); nav('/'); }}>Back to Home</button>
      </div>
    );
  }
}

const TABS = [
  { to: '/', label: 'Home', icon: HomeIcon },
  { to: '/videos', label: 'Videos', icon: Film },
  { to: '/audio', label: 'Audio', icon: Music2 },
  { to: '/playlists', label: 'Playlists', icon: ListVideo },
  { to: '/settings', label: 'More', icon: Cog },
];

function Routes() {
  const { path, parts } = useRoute();
  const head = parts[0] ?? '';
  switch (head) {
    case '': return <Home />;
    case 'videos': return <Library kind="video" title="Video library" />;
    case 'audio': return <Library kind="audio" title="Music library" />;
    case 'recent': return <Library mode="recent" title="Recently played" />;
    case 'continue': return <Library mode="continue" title="Continue watching" />;
    case 'favorites': return <Library mode="favorites" title="Favorites" />;
    case 'folders': return <Folders />;
    case 'collections': return <CollectionsRoute />;
    case 'search': return <GlobalSearch />;
    case 'youtube': return <YouTube />;
    case 'images': return <Images />;
    case 'playlists': return <Playlists />;
    case 'playlist': return <PlaylistDetail />;
    case 'queue': return <QueueScreen />;
    case 'duplicates': return <Duplicates />;
    case 'downloads': return <Downloads />;
    case 'network': return <Network />;
    case 'private': return <Private />;
    case 'info': return <Info />;
    case 'compare': return <Compare />;
    case 'dashboard': return <Dashboard />;
    case 'learning': return <Learning />;
    case 'settings': return <SettingsRouter />;
    case 'play': return <PlayerScreen />;
    default: return <Home key={path} />;
  }
}

export function VideoPlayerApp() {
  const [splash, setSplash] = useState(true);
  const { path, query: routeQuery } = useRoute();
  const inVaultView = routeQuery.get('vault') === '1';
  const st = usePlayer();
  const sec = useSecurity();
  const vjob = useVaultJob();
  const [recover, setRecover] = useState<{ key: string; t: number; queue: string[] } | null>(null);

  useEffect(() => initBackButton(), []);
  useEffect(() => initPlayerKeys(), []);
  useEffect(() => { initSidecarSync(); }, []);
  useEffect(() => initOpenWith(), []);
  // One-time: older installs kept the "HCC web player" engine, which cannot play MKV/TS in the phone's WebView. Switch to the native player once; the user can change it back in Settings > Decoder.
  useEffect(() => {
    void (async () => {
      try {
        if (!Capacitor.isNativePlatform() || localStorage.getItem('hcc.engine.mig1')) return;
        if (!(await nativePlayerAvailable())) return;
        localStorage.setItem('hcc.engine.mig1', '1');
        if (getSettings().playback.engine !== 'native') { patchSettings({ playback: { engine: 'native', nativeFallback: true } }); toast('Player engine set to Native (plays MKV, HEVC, TS). Change it in Settings > Decoder.', 5000); }
      } catch { /* ignore */ }
    })();
  }, []);
  useEffect(() => { setBackgroundGate(() => !document.hidden && !player.state.playing); }, []);

  useEffect(() => {
    // low-memory signal from Android: free what can be rebuilt (thumbnail object URLs); playback keeps running
    const f = () => { clearThumbCache(); };
    window.addEventListener('hcclowmemory', f);
    return () => window.removeEventListener('hcclowmemory', f);
  }, []);

  useEffect(() => {
    // audio plays but the WebView cannot show the picture -> hand the file to the native Media3 player automatically
    player.onNoPicture = (it) => { void (async () => {
      if (!getSettings().playback.nativeFallback || !(await nativePlayerAvailable()) || !canPlayNative(it)) return;
      toast('Opening in the native player…');
      player.close();
      await playNative(it);
    })(); };
    return () => { player.onNoPicture = null; };
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setSplash(false), 1100);
    // crash recovery: previous session did not exit cleanly while something was playing
    try {
      const s = JSON.parse(localStorage.getItem('hcc.session') ?? 'null');
      // never offered for a Vault file: resuming it would open it without the PIN
      if (s && s.clean === false && s.key) void db.media.get(s.key).then((m) => { if (!m?.private) setRecover({ key: s.key, t: s.t ?? 0, queue: s.queue ?? [s.key] }); }).catch(() => undefined);
    } catch { /* ignore */ }
    return () => clearTimeout(t);
  }, []);

  // The Vault locks as soon as you leave it (also when only the ?vault=1 part of the address goes away).
  useEffect(() => {
    if (path !== '/private' && path !== '/play' && !(inVaultView && (path === '/images' || path === '/videos' || path === '/audio'))) {
      // the player's own sub-screens keep the current file and the Vault stays open for it; anywhere else a Vault file stops
      const sub = path.startsWith('/info/') || path === '/queue' || path === '/settings/gestures';
      if (!sub) closeVaultPlayback();
      if (!(sub && player.getState().item?.private)) lockPrivate();
    }
  }, [path, inVaultView]);

  // route <-> player mode
  useEffect(() => {
    let t: number | undefined;
    if (path === '/play') {
      if (!st.key) t = window.setTimeout(() => { if (!player.getState().key) replace('/'); }, 2500); // open() is async; allow it to start
      else if (st.mode !== 'full') player.setMode('full');
    } else if (st.mode === 'full') player.setMode('mini');
    return () => clearTimeout(t);
  }, [path, st.key, st.mode]);

  if (sec.appLocked) return <PinPad mode="verify" title="App locked" onDone={() => import('./lib/security').then((m) => m.unlockApp())} />;

  const fullPlayer = path === '/play';
  const showNav = !fullPlayer;

  return (
    <div className="relative h-full overflow-hidden bg-bg">
      <PlayerHost />
      <PipManager />
      <Boundary>
        <div className={fullPlayer ? '' : 'h-full overflow-y-auto pb-24'}><Routes /></div>
      </Boundary>
      {recover && !fullPlayer && !st.key && (
        <div className="fixed inset-x-3 top-3 z-[60] flex items-center gap-3 rounded-2xl bg-surface2 p-3 text-sm shadow-xl safe-t">
          <span className="flex-1">The app closed unexpectedly. Resume where you were?</span>
          <button className="chip chip-on" onClick={() => { void player.open(recover.key, { queue: recover.queue, startAt: recover.t }); nav('/play'); setRecover(null); }}>Resume</button>
          <button className="chip" onClick={() => setRecover(null)}>Dismiss</button>
        </div>
      )}
      <VaultCover />
      {showNav && <MiniBar />}
      {showNav && (
        <nav className="safe-b glass fixed inset-x-0 bottom-0 z-50 flex border-t border-white/5">
          {TABS.map(({ to, label, icon: Icon }) => {
            const on = to === '/' ? path === '/' : path.startsWith(to);
            return (
              <button key={to} onClick={() => nav(to)} aria-current={on ? 'page' : undefined} className={`flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium transition active:scale-90 ${on ? 'text-secondary' : 'text-muted'}`}>
                <span className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${on ? 'bg-primary/25' : ''}`}><Icon size={20} strokeWidth={on ? 2.4 : 1.9} /></span>{label}
              </button>
            );
          })}
        </nav>
      )}
      <Sheet open={sec.pinRequest} onClose={() => answerVaultRequest(0)} title="Vault PIN" tall top><PinPad vault title="Enter your Vault PIN" onDone={(sc) => answerVaultRequest(sc ?? 1)} /></Sheet>
      {vjob && <div className="fixed inset-x-3 top-3 z-[120] rounded-2xl bg-surface2 p-3 text-xs shadow-xl" role="status"><div className="mb-1.5 flex justify-between gap-2"><b>{vjob.label}</b><span>{Math.min(vjob.done + 1, vjob.total)}/{vjob.total}</span></div><div className="truncate text-muted">{vjob.name || 'Starting...'}</div><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full bg-secondary" style={{ width: `${Math.round((vjob.done / Math.max(1, vjob.total)) * 100)}%` }} /></div><div className="mt-1.5 text-muted">Keep the app open until this finishes.</div></div>}
      <ItemMenuHost />
      <ShareHost />
      <Toasts />
      {splash && <Splash />}
    </div>
  );
}
