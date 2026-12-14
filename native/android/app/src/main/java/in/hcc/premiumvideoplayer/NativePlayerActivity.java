package in.hcc.premiumvideoplayer;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.widget.Toast;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.PlayerView;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import org.json.JSONObject;

/**
 * Native Media3/ExoPlayer screen. Used for containers the WebView cannot play (MKV, TS, FLV ...).
 * Has its own controls: play/pause, seek, speed, audio track and subtitle track menus. Returns the position when closed.
 * Optional part of the build: if it fails to compile, CI removes this file and the app falls back to the web player.
 */
public class NativePlayerActivity extends Activity {
    private ExoPlayer player;
    private PlayerView view;
    private boolean ended = false;
    private String error = "";
    private boolean finishing = false;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        view = new PlayerView(this);
        view.setShowSubtitleButton(true);
        view.setKeepScreenOn(true);
        setContentView(view);
        hideBars();

        Intent in = getIntent();
        String uri = in.getStringExtra("uri");
        String title = in.getStringExtra("title");
        long startMs = in.getLongExtra("startMs", 0L);
        Map<String, String> headers = new HashMap<>();
        try {
            String hj = in.getStringExtra("headers");
            if (hj != null && hj.length() > 2) {
                JSONObject o = new JSONObject(hj);
                Iterator<String> it = o.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    headers.put(k, o.getString(k));
                }
            }
        } catch (Exception ignored) {
            // bad header JSON: play without headers
        }

        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setAllowCrossProtocolRedirects(true);
        if (!headers.isEmpty()) http.setDefaultRequestProperties(headers);
        DefaultDataSource.Factory ds = new DefaultDataSource.Factory(this, http);
        player = new ExoPlayer.Builder(this, new DefaultRenderersFactory(this).setEnableDecoderFallback(true))
            .setMediaSourceFactory(new DefaultMediaSourceFactory(ds))
            .build();
        view.setPlayer(player);
        player.addListener(new Player.Listener() {
            @Override
            public void onVideoSizeChanged(VideoSize s) {
                if (s.width > 0 && s.height > 0) {
                    setRequestedOrientation(s.width >= s.height ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                }
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED) ended = true;
            }

            @Override
            public void onPlayerError(PlaybackException e) {
                error = e.getErrorCodeName() + (e.getMessage() != null ? ": " + e.getMessage() : "");
                Toast.makeText(NativePlayerActivity.this, "Cannot play this file (" + e.getErrorCodeName() + ")", Toast.LENGTH_LONG).show();
            }
        });
        MediaItem item = new MediaItem.Builder()
            .setUri(Uri.parse(uri))
            .setMediaMetadata(new MediaMetadata.Builder().setTitle(title != null ? title : "").build())
            .build();
        player.setMediaItem(item);
        if (startMs > 0) player.seekTo(startMs);
        player.prepare();
        player.play();
    }

    private void hideBars() {
        try {
            WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
            WindowInsetsControllerCompat c = new WindowInsetsControllerCompat(getWindow(), getWindow().getDecorView());
            c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            c.hide(WindowInsetsCompat.Type.systemBars());
        } catch (Exception ignored) {
            // cosmetic only
        }
    }

    private void finishWithResult() {
        if (finishing) return;
        finishing = true;
        Intent r = new Intent();
        if (player != null) {
            r.putExtra("positionMs", player.getCurrentPosition());
            r.putExtra("durationMs", player.getDuration());
        }
        r.putExtra("ended", ended);
        r.putExtra("error", error);
        setResult(RESULT_OK, r);
        finish();
    }

    @Override
    public void onBackPressed() {
        finishWithResult();
    }

    /** Home pressed while the video plays: shrink into Picture-in-Picture instead of stopping. */
    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (Build.VERSION.SDK_INT >= 26 && player != null && player.isPlaying()) {
            try {
                androidx.media3.common.VideoSize vs = player.getVideoSize();
                int w = Math.max(1, vs.width), h = Math.max(1, vs.height);
                double r = Math.max(0.5, Math.min(2.3, (double) w / h));
                enterPictureInPictureMode(new android.app.PictureInPictureParams.Builder()
                    .setAspectRatio(new android.util.Rational((int) Math.round(r * 1000), 1000)).build());
            } catch (Exception ignored) {
                // PiP not allowed right now
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, android.content.res.Configuration cfg) {
        super.onPictureInPictureModeChanged(inPip, cfg);
        inPipMode = inPip;
        if (view != null) view.setUseController(!inPip);
    }

    private boolean inPipMode = false;

    @Override
    protected void onStop() {
        super.onStop();
        // in PiP the activity is stopped on some devices while the window is still visible: keep playing
        if (player != null && !inPipMode && !isInPictureInPictureMode()) player.pause();
    }

    @Override
    protected void onDestroy() {
        if (!finishing) finishWithResult();
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
