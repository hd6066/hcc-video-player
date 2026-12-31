package in.hcc.premiumvideoplayer;

import android.content.Context;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Handler;
import android.os.Looper;

/**
 * Media session of the web player (video and music). Android sends Bluetooth earbud and headset buttons to a media session,
 * not to a web page. The native player has its own session in NativePlayerActivity. Call on the main thread.
 */
final class HccMediaKeys {
    private HccMediaKeys() {}

    private static MediaSession session;

    static boolean active() {
        return session != null;
    }

    static void update(Context ctx, String title, boolean playing) {
        try {
            if (session == null) {
                session = new MediaSession(ctx.getApplicationContext(), "HCCWeb");
                session.setFlags(MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS);
                session.setCallback(new MediaSession.Callback() {
                    @Override public void onPlay() { HccMediaStorePlugin.dispatchBgAction("play"); }
                    @Override public void onPause() { HccMediaStorePlugin.dispatchBgAction("pause"); }
                    @Override public void onStop() { HccMediaStorePlugin.dispatchBgAction("pause"); }
                    @Override public void onSkipToNext() { HccMediaStorePlugin.dispatchBgAction("next"); }
                    @Override public void onSkipToPrevious() { HccMediaStorePlugin.dispatchBgAction("prev"); }
                    @Override public void onFastForward() { HccMediaStorePlugin.dispatchBgAction("forward"); }
                    @Override public void onRewind() { HccMediaStorePlugin.dispatchBgAction("rewind"); }
                }, new Handler(Looper.getMainLooper()));
                session.setActive(true);
            }
            long acts = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP
                | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_FAST_FORWARD | PlaybackState.ACTION_REWIND;
            session.setPlaybackState(new PlaybackState.Builder().setActions(acts)
                .setState(playing ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, PlaybackState.PLAYBACK_POSITION_UNKNOWN, playing ? 1f : 0f).build());
            session.setMetadata(new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title).build());
        } catch (Exception ignored) {
            release(); // buttons are an extra: playback must go on without them
        }
    }

    static void release() {
        if (session == null) return;
        try {
            session.setActive(false);
            session.release();
        } catch (Exception ignored) {
            // already gone
        }
        session = null;
    }
}
