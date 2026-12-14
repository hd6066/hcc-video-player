package in.hcc.premiumvideoplayer;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.net.Uri;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.view.WindowManager;
import android.widget.Toast;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.VideoSize;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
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

    /* ---- same extras as the web player: fit mode, speed, rotation, lock, PiP, swipe volume/brightness, double-tap seek ---- */
    private FrameLayout root;
    private LinearLayout bar;
    private TextView hud;
    private TextView unlockBtn;
    private TextView fitChip;
    private TextView speedChip;
    private TextView rotChip;
    private int fitMode = 0;
    private int rotMode = 0;
    private int spIdx = 2;
    private boolean locked = false;
    private boolean swiped = false;
    private final float[] speeds = {0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f, 3f};
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable hideHud = new Runnable() {
        @Override
        public void run() {
            if (hud != null) hud.setVisibility(View.GONE);
        }
    };

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    private TextView chip(String text, View.OnClickListener l) {
        TextView t = new TextView(this);
        t.setText(text);
        t.setTextColor(Color.WHITE);
        t.setTextSize(13f);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(12), dp(7), dp(12), dp(7));
        GradientDrawable g = new GradientDrawable();
        g.setColor(0x99000000);
        g.setCornerRadius(dp(18));
        t.setBackground(g);
        t.setOnClickListener(l);
        return t;
    }

    private void buildOverlay(String title) {
        bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        cp.setMargins(dp(4), 0, dp(4), 0);

        TextView back = chip("\u2190", v -> finishWithResult());
        bar.addView(back, cp);
        TextView name = new TextView(this);
        name.setText(title != null ? title : "");
        name.setTextColor(Color.WHITE);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        name.setTextSize(14f);
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        np.setMargins(dp(8), 0, dp(8), 0);
        bar.addView(name, np);

        fitChip = chip("Fit", v -> {
            fitMode = (fitMode + 1) % 3;
            int mode = fitMode == 0 ? AspectRatioFrameLayout.RESIZE_MODE_FIT : fitMode == 1 ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM : AspectRatioFrameLayout.RESIZE_MODE_FILL;
            view.setResizeMode(mode);
            fitChip.setText(fitMode == 0 ? "Fit" : fitMode == 1 ? "Crop" : "Stretch");
        });
        bar.addView(fitChip, cp);
        speedChip = chip("1x", v -> {
            spIdx = (spIdx + 1) % speeds.length;
            if (player != null) player.setPlaybackParameters(new PlaybackParameters(speeds[spIdx]));
            speedChip.setText(speeds[spIdx] + "x");
        });
        bar.addView(speedChip, cp);
        rotChip = chip("Auto", v -> {
            rotMode = (rotMode + 1) % 4;
            int[] o = {ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED, ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE, ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT, ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR};
            setRequestedOrientation(o[rotMode]);
            rotChip.setText(rotMode == 0 ? "Auto" : rotMode == 1 ? "Land" : rotMode == 2 ? "Port" : "Sensor");
            if (rotMode == 0 && player != null) {
                VideoSize vs = player.getVideoSize();
                if (vs.width > 0 && vs.height > 0) setRequestedOrientation(vs.width >= vs.height ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
            }
        });
        bar.addView(rotChip, cp);
        if (Build.VERSION.SDK_INT >= 26) bar.addView(chip("PiP", v -> enterPip()), cp);
        bar.addView(chip("Lock", v -> setLocked(true)), cp);

        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        bp.setMargins(dp(8), dp(8), dp(8), 0);
        root.addView(bar, bp);

        hud = new TextView(this);
        hud.setTextColor(Color.WHITE);
        hud.setTextSize(18f);
        hud.setPadding(dp(18), dp(10), dp(18), dp(10));
        GradientDrawable hg = new GradientDrawable();
        hg.setColor(0xCC000000);
        hg.setCornerRadius(dp(14));
        hud.setBackground(hg);
        hud.setVisibility(View.GONE);
        root.addView(hud, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER));

        unlockBtn = chip("\uD83D\uDD12  Tap to unlock", v -> setLocked(false));
        unlockBtn.setVisibility(View.GONE);
        FrameLayout.LayoutParams up = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        up.setMargins(0, 0, 0, dp(28));
        root.addView(unlockBtn, up);

        view.setControllerVisibilityListener((PlayerView.ControllerVisibilityListener) vis -> {
            if (!locked) bar.setVisibility(vis == View.VISIBLE ? View.VISIBLE : View.GONE);
        });

        final GestureDetector gd = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (locked || player == null) return false;
                boolean right = e.getX() > view.getWidth() / 2f;
                long to = player.getCurrentPosition() + (right ? 10000L : -10000L);
                player.seekTo(Math.max(0L, to));
                showHud(right ? "\u00BB 10 s" : "10 s \u00AB");
                swiped = true;
                return true;
            }

            @Override
            public boolean onScroll(MotionEvent a, MotionEvent b, float dx, float dy) {
                if (locked || a == null || b == null) return false;
                if (Math.abs(dy) < Math.abs(dx)) return false;
                boolean right = a.getX() > view.getWidth() / 2f;
                float frac = dy / Math.max(1f, view.getHeight() * 0.8f);
                if (right) changeVolume(frac); else changeBrightness(frac);
                swiped = true;
                return true;
            }
        });
        view.setOnTouchListener((v, ev) -> {
            gd.onTouchEvent(ev);
            if (ev.getAction() == MotionEvent.ACTION_UP || ev.getAction() == MotionEvent.ACTION_CANCEL) {
                if (swiped) {
                    swiped = false;
                    return true; // a swipe must not also toggle the controls
                }
            }
            return locked; // locked: swallow everything
        });
    }

    private void setLocked(boolean on) {
        locked = on;
        view.setUseController(!on);
        bar.setVisibility(on ? View.GONE : View.VISIBLE);
        unlockBtn.setVisibility(on ? View.VISIBLE : View.GONE);
        if (!on) view.showController();
    }

    private void showHud(String text) {
        hud.setText(text);
        hud.setVisibility(View.VISIBLE);
        ui.removeCallbacks(hideHud);
        ui.postDelayed(hideHud, 700);
    }

    private void changeVolume(float frac) {
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) return;
        int max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC);
        volAcc += frac * max * 1.2f;
        int step = (int) volAcc;
        if (step != 0) {
            volAcc -= step;
            int now = Math.max(0, Math.min(max, am.getStreamVolume(AudioManager.STREAM_MUSIC) + step));
            am.setStreamVolume(AudioManager.STREAM_MUSIC, now, 0);
        }
        showHud("Volume " + Math.round(100f * am.getStreamVolume(AudioManager.STREAM_MUSIC) / max) + "%");
    }

    private float volAcc = 0f;
    private float bright = -1f;

    private void changeBrightness(float frac) {
        if (bright < 0f) {
            bright = getWindow().getAttributes().screenBrightness;
            if (bright < 0f) bright = 0.5f;
        }
        bright = Math.max(0.02f, Math.min(1f, bright + frac));
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        lp.screenBrightness = bright;
        getWindow().setAttributes(lp);
        showHud("Brightness " + Math.round(bright * 100f) + "%");
    }

    private void enterPip() {
        if (Build.VERSION.SDK_INT < 26 || player == null) return;
        try {
            VideoSize vs = player.getVideoSize();
            int w = Math.max(1, vs.width), h = Math.max(1, vs.height);
            double r = Math.max(0.5, Math.min(2.3, (double) w / h));
            enterPictureInPictureMode(new android.app.PictureInPictureParams.Builder()
                .setAspectRatio(new android.util.Rational((int) Math.round(r * 1000), 1000)).build());
        } catch (Exception e) {
            Toast.makeText(this, "Picture-in-Picture is not available", Toast.LENGTH_SHORT).show();
        }
    }

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        view = new PlayerView(this);
        view.setShowSubtitleButton(true);
        view.setKeepScreenOn(true);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);
        hideBars();
        buildOverlay(getIntent().getStringExtra("title"));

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
                if (s.width > 0 && s.height > 0 && rotMode == 0) {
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
        if (player != null && player.isPlaying() && !locked) enterPip();
    }

    @Override
    public void onPictureInPictureModeChanged(boolean inPip, android.content.res.Configuration cfg) {
        super.onPictureInPictureModeChanged(inPip, cfg);
        inPipMode = inPip;
        if (view != null) view.setUseController(!inPip && !locked);
        if (bar != null) bar.setVisibility(inPip ? View.GONE : View.VISIBLE);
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
