package in.hcc.premiumvideoplayer;

import android.app.Activity;
import android.content.ClipData;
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
import androidx.media3.common.MimeTypes;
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
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.List;
import org.json.JSONArray;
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

    /* ---- playlist: every item keeps its own position so resume works for each ---- */
    private long[] qPos = new long[0];
    private long[] qDur = new long[0];
    private boolean[] qDone = new boolean[0];
    private TextView titleView;
    private TextView sleepChip;
    private int sleepIdx = 0;
    private final int[] sleepMin = {0, 15, 30, 60};
    private final Runnable sleepRun = new Runnable() {
        @Override
        public void run() {
            if (player != null) player.pause();
            Toast.makeText(NativePlayerActivity.this, "Sleep timer: paused", Toast.LENGTH_LONG).show();
            sleepIdx = 0;
            if (sleepChip != null) sleepChip.setText("Sleep");
        }
    };
    private final Runnable poll = new Runnable() {
        @Override
        public void run() {
            recordPosition();
            ui.postDelayed(this, 1000);
        }
    };

    private void recordPosition() {
        if (player == null) return;
        int i = player.getCurrentMediaItemIndex();
        if (i < 0 || i >= qPos.length) return;
        long d = player.getDuration();
        qPos[i] = player.getCurrentPosition();
        if (d > 0) qDur[i] = d;
    }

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
    private int spIdx = 3;
    private boolean locked = false;
    private boolean swiped = false;
    private final float[] speeds = {0.25f, 0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f, 3f, 4f};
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
        titleView = name;
        name.setText(title != null ? title : "");
        name.setTextColor(Color.WHITE);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        name.setTextSize(14f);
        name.setMaxWidth(dp(140)); // only matters while the row scrolls; on a wide screen the title takes the free space
        LinearLayout.LayoutParams np = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        np.setMargins(dp(8), 0, dp(8), 0);
        bar.addView(name, np);

        bar.addView(chip("TV", v -> castToTv()), cp);
        bar.addView(chip("Cast", v -> {
            try {
                startActivity(new Intent(android.provider.Settings.ACTION_CAST_SETTINGS));
            } catch (Exception e) {
                Toast.makeText(this, "Screen cast settings not found on this phone", Toast.LENGTH_SHORT).show();
            }
        }), cp);
        fitChip = chip("Fit", v -> applyFit((fitMode + 1) % 3));
        bar.addView(fitChip, cp);
        speedChip = chip("1x", v -> {
            spIdx = (spIdx + 1) % speeds.length;
            if (player != null) {
                player.setPlaybackParameters(new PlaybackParameters(speeds[spIdx]));
                int ci = player.getCurrentMediaItemIndex();
                speedByIdx.put(ci, speeds[spIdx]);
                speedChanged.add(ci);
            }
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
        sleepChip = chip("Sleep", v -> {
            sleepIdx = (sleepIdx + 1) % sleepMin.length;
            ui.removeCallbacks(sleepRun);
            if (sleepMin[sleepIdx] > 0) {
                ui.postDelayed(sleepRun, sleepMin[sleepIdx] * 60_000L);
                sleepChip.setText(sleepMin[sleepIdx] + "m");
                showHud("Sleep in " + sleepMin[sleepIdx] + " min");
            } else {
                sleepChip.setText("Sleep");
                showHud("Sleep timer off");
            }
        });
        bar.addView(sleepChip, cp);
        abChip = chip("A-B", v -> abStep());
        bar.addView(abChip, cp);
        bar.addView(chip("Study", v -> showMarks()), cp);
        bar.addView(chip("Sub+", v -> pickSubtitle()), cp);
        if (Build.VERSION.SDK_INT >= 26) bar.addView(chip("PiP", v -> enterPip()), cp);
        bar.addView(chip("Lock", v -> setLocked(true)), cp);

        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        bp.setMargins(dp(8), dp(8), dp(8), 0);
        // every button stays reachable on a narrow (portrait) screen: the row scrolls instead of cutting them off
        android.widget.HorizontalScrollView top = new android.widget.HorizontalScrollView(this);
        top.setFillViewport(true);
        top.setHorizontalScrollBarEnabled(false);
        top.addView(bar, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        root.addView(top, bp);
        buildSecondBar(cp);
        buildSeekRow();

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
            if (seekRow != null) seekRow.setVisibility(bar.getVisibility());
            if (bar2 != null) bar2.setVisibility(bar.getVisibility());
        });

        final GestureDetector gd = new GestureDetector(this, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDoubleTap(MotionEvent e) {
                if (locked || player == null || !gEnabled) return false;
                float fx = e.getX() / Math.max(1f, view.getWidth());
                if (fx > 0.4f && fx < 0.6f && "playpause".equals(gTapCenter)) {
                    if (player.isPlaying()) player.pause(); else player.play();
                    swiped = true;
                    return true;
                }
                if ("none".equals(gTapSide)) return false;
                boolean right = e.getX() > view.getWidth() / 2f;
                long to = player.getCurrentPosition() + (right ? seekStepMs : -seekStepMs);
                player.seekTo(Math.max(0L, to));
                showHud(right ? "\u00BB " + (seekStepMs / 1000) + " s" : (seekStepMs / 1000) + " s \u00AB");
                swiped = true;
                return true;
            }

            @Override
            public boolean onScroll(MotionEvent a, MotionEvent b, float dx, float dy) {
                if (locked || a == null || b == null || player == null || !gEnabled) return false;
                float tx = b.getX() - a.getX(), ty = b.getY() - a.getY();
                if (!"none".equals(gHoriz) && (hSeek || Math.abs(tx) > dp(28) && Math.abs(tx) > Math.abs(ty) * 1.5f)) {
                    // horizontal swipe: drag to seek (applied when the finger lifts)
                    if (!hSeek) {
                        hSeek = true;
                        hBase = player.getCurrentPosition();
                    }
                    long dur = player.getDuration() > 0 ? player.getDuration() : 0L;
                    long span = dur > 0 ? Math.min(dur, 120000L) : 120000L;
                    long t = hBase + (long) (tx / Math.max(1f, view.getWidth()) * span);
                    hTarget = Math.max(0L, dur > 0 ? Math.min(dur, t) : t);
                    long diff = (hTarget - hBase) / 1000L;
                    showHud(fmtTime(hTarget) + "  (" + (diff >= 0 ? "+" : "") + diff + " s)");
                    swiped = true;
                    return true;
                }
                if (Math.abs(dy) < Math.abs(dx)) return false;
                boolean right = a.getX() > view.getWidth() / 2f;
                float frac = dy / Math.max(1f, view.getHeight() * 0.8f) * gSens;
                String act = right ? gRight : gLeft;
                if ("volume".equals(act)) changeVolume(frac);
                else if ("brightness".equals(act)) changeBrightness(frac);
                else return false;
                swiped = true;
                return true;
            }
        });
        view.setOnTouchListener((v, ev) -> {
            gd.onTouchEvent(ev);
            if (ev.getAction() == MotionEvent.ACTION_UP || ev.getAction() == MotionEvent.ACTION_CANCEL) {
                if (hSeek) {
                    if (ev.getAction() == MotionEvent.ACTION_UP && player != null && hTarget >= 0) player.seekTo(hTarget);
                    hSeek = false;
                    hTarget = -1L;
                }
                if (swiped) {
                    swiped = false;
                    return true; // a swipe must not also toggle the controls
                }
            }
            return locked; // locked: swallow everything
        });
    }


    /* ---- extra features that the web player also has ---- */
    private android.widget.HorizontalScrollView bar2;
    private TextView loopChip;
    private TextView muteChip;
    private TextView skipBtn;
    private TextView shareChip;
    private String shareOk = ""; // one '1' / '0' per queue entry, decided by the app (Vault and private videos are '0')
    private TextView vaultChip;
    private String vaultOk = ""; // one '1' / '0' per queue entry: may this video be moved into the Vault from here
    private int vaultAsk = -1;   // entry the user asked to move; the app asks the PIN and moves it after this screen closes
    private int loopMode = 0;
    private boolean muted = false;
    private boolean hSeek = false;
    private long hBase = 0L;
    private long hTarget = -1L;
    private int seekStepMs = 10000;
    private boolean autoSkip = false;
    private int autoSkipDone = -1;
    private int autoOutroDone = -1;
    private int skipMode = 0;
    private JSONArray skipsIn = new JSONArray();
    private android.media.audiofx.Equalizer eq;
    private android.media.audiofx.BassBoost bass;
    private android.media.audiofx.LoudnessEnhancer boost;

    private String fmtTime(long ms) {
        long s = Math.max(0L, ms / 1000L);
        long h = s / 3600L;
        long m = (s % 3600L) / 60L;
        long sec = s % 60L;
        return h > 0 ? String.format(java.util.Locale.US, "%d:%02d:%02d", h, m, sec) : String.format(java.util.Locale.US, "%d:%02d", m, sec);
    }

    private void applyFit(int mode) {
        fitMode = mode;
        int rm = mode == 0 ? AspectRatioFrameLayout.RESIZE_MODE_FIT : mode == 1 ? AspectRatioFrameLayout.RESIZE_MODE_ZOOM : AspectRatioFrameLayout.RESIZE_MODE_FILL;
        view.setResizeMode(rm);
        fitChip.setText(mode == 0 ? "Fit" : mode == 1 ? "Crop" : "Stretch");
    }

    private void buildSecondBar(LinearLayout.LayoutParams cp) {
        bar2 = new android.widget.HorizontalScrollView(this);
        bar2.setHorizontalScrollBarEnabled(false);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        shareChip = chip("Share", v -> shareCurrent());
        shareChip.setVisibility(View.GONE); // shown by onItemChanged() for videos that may leave the app
        row.addView(shareChip, cp);
        vaultChip = chip("Move to Vault", v -> askVault());
        vaultChip.setVisibility(View.GONE); // shown by onItemChanged()
        row.addView(vaultChip, cp);
        row.addView(chip("\u25C0 Frame", v -> stepFrame(-1)), cp);
        row.addView(chip("Frame \u25B6", v -> stepFrame(1)), cp);
        loopChip = chip("Loop: off", v -> {
            loopMode = (loopMode + 1) % 3;
            applyLoop();
            showHud(loopMode == 0 ? "Loop off" : loopMode == 1 ? "Repeat this video" : "Repeat the playlist");
        });
        row.addView(loopChip, cp);
        muteChip = chip("Mute", v -> {
            muted = !muted;
            if (player != null) player.setVolume(muted ? 0f : 1f);
            muteChip.setText(muted ? "Unmute" : "Mute");
        });
        row.addView(muteChip, cp);
        row.addView(chip("Sub delay", v -> showSubDelay()), cp);
        row.addView(chip("Audio delay", v -> showAudioDelay()), cp);
        row.addView(chip("Audio FX", v -> showAudioFx()), cp);
        row.addView(chip("Info", v -> showInfo()), cp);
        bar2.addView(row);
        FrameLayout.LayoutParams p2 = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        p2.setMargins(dp(8), dp(56), dp(8), 0);
        root.addView(bar2, p2);

        skipBtn = chip("Skip intro \u00BB", v -> {
            if (player == null) return;
            if (skipMode == 1) {
                if (player.hasNextMediaItem()) player.seekToNextMediaItem(); else player.seekTo(Math.max(0L, player.getDuration() - 300L));
            } else {
                JSONObject c = skipFor(player.getCurrentMediaItemIndex());
                if (c != null) player.seekTo((long) (c.optDouble("e", 0) * 1000));
            }
            skipBtn.setVisibility(View.GONE);
        });
        skipBtn.setVisibility(View.GONE);
        FrameLayout.LayoutParams sk = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.END);
        sk.setMargins(0, 0, dp(18), dp(110));
        root.addView(skipBtn, sk);
    }

    private void applyLoop() {
        if (player == null) return;
        player.setRepeatMode(loopMode == 0 ? Player.REPEAT_MODE_OFF : loopMode == 1 ? Player.REPEAT_MODE_ONE : Player.REPEAT_MODE_ALL);
        loopChip.setText(loopMode == 0 ? "Loop: off" : loopMode == 1 ? "Loop: one" : "Loop: all");
    }

    /** Defaults from the app settings: speed, aspect, loop. */
    private void applyDefaults(Intent in) {
        try {
            double sd = in.getDoubleExtra("speedDef", 1.0);
            int best = 3;
            float bd = 99f;
            for (int k = 0; k < speeds.length; k++) {
                float d = Math.abs(speeds[k] - (float) sd);
                if (d < bd) {
                    bd = d;
                    best = k;
                }
            }
            spIdx = best;
            defSpIdx = best;
            if (player != null && Math.abs(speeds[spIdx] - 1f) > 0.001f) player.setPlaybackParameters(new PlaybackParameters(speeds[spIdx]));
            speedChip.setText(speeds[spIdx] + "x");
            String asp = in.getStringExtra("aspect");
            if ("fill".equals(asp) || "zoom".equals(asp) || "crop".equals(asp)) applyFit(1);
            else if ("stretch".equals(asp)) applyFit(2);
            String lp = in.getStringExtra("loop");
            loopMode = "one".equals(lp) ? 1 : "all".equals(lp) ? 2 : 0;
            applyLoop();
        } catch (Exception ignored) {
            // keep built-in defaults
        }
    }

    /** One frame forward / back (about one frame time; exact seeking is switched on). */
    private void stepFrame(int dir) {
        if (player == null) return;
        player.pause();
        player.setSeekParameters(androidx.media3.exoplayer.SeekParameters.EXACT);
        androidx.media3.common.Format f = player.getVideoFormat();
        float fps = f != null && f.frameRate > 0f ? f.frameRate : 30f;
        long step = Math.max(1L, Math.round(1000f / fps));
        player.seekTo(Math.max(0L, player.getCurrentPosition() + dir * step));
        showHud(dir > 0 ? "Next frame" : "Previous frame");
    }

    /** "file" for a phone file, "link" for a plain web stream, null when this queue entry must not be shared. */
    private String shareKind(int i) {
        if (player == null || i < 0 || i >= player.getMediaItemCount()) return null;
        MediaItem m = player.getMediaItemAt(i);
        if (m.localConfiguration == null) return null;
        Uri u = m.localConfiguration.uri;
        return shareRule(shareOk, i, u.getScheme(), u.getAuthority());
    }

    static String shareRule(String ok, int i, String scheme, String authority) {
        if (ok == null || i < 0 || i >= ok.length() || ok.charAt(i) != '1' || scheme == null) return null;
        String s = scheme.toLowerCase(java.util.Locale.US);
        if (s.equals("content") && "media".equals(authority)) return "file";
        if (s.equals("http") || s.equals("https")) return "link";
        return null;
    }

    /** Android's share sheet (Quick Share, WhatsApp, Telegram ...) for the video on screen. */
    private void shareCurrent() {
        if (player == null) return;
        String kind = shareKind(player.getCurrentMediaItemIndex());
        MediaItem cur = player.getCurrentMediaItem();
        if (kind == null || cur == null || cur.localConfiguration == null) return;
        Uri u = cur.localConfiguration.uri;
        Intent send = new Intent(Intent.ACTION_SEND);
        if (kind.equals("file")) {
            String type = null;
            try {
                type = getContentResolver().getType(u);
            } catch (Exception ignored) {
                // generic video type below
            }
            send.setType(type != null ? type : "video/*");
            send.putExtra(Intent.EXTRA_STREAM, u);
            send.setClipData(ClipData.newRawUri("", u));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } else {
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_TEXT, u.toString());
        }
        // pause first, and do not count the share sheet as "leaving": no picture-in-picture over it
        player.pause();
        try {
            Intent chooser = Intent.createChooser(send, "Share");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NO_USER_ACTION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(chooser);
        } catch (Exception e) {
            Toast.makeText(this, "Could not open the share list", Toast.LENGTH_SHORT).show();
        }
    }

    static boolean mayVault(String ok, int i) {
        return ok != null && i >= 0 && i < ok.length() && ok.charAt(i) == '1';
    }

    /** Closes the player (saving the position as usual) and hands the choice back to the app. */
    private void askVault() {
        if (player == null) return;
        int i = player.getCurrentMediaItemIndex();
        if (!mayVault(vaultOk, i)) return;
        vaultAsk = i;
        player.pause();
        finishWithResult();
    }

    private void showInfo() {
        if (player == null) return;
        StringBuilder sb = new StringBuilder();
        androidx.media3.common.Format v = player.getVideoFormat();
        androidx.media3.common.Format a = player.getAudioFormat();
        if (v != null) {
            sb.append("Video: ").append(v.width).append("x").append(v.height);
            if (v.frameRate > 0f) sb.append("  ").append(Math.round(v.frameRate)).append(" fps");
            if (v.bitrate > 0) sb.append("\nBitrate: ").append(v.bitrate / 1000).append(" kbps");
            if (v.sampleMimeType != null) sb.append("\nType: ").append(v.sampleMimeType);
            if (v.codecs != null) sb.append("\nCodec: ").append(v.codecs);
        } else {
            sb.append("No video track");
        }
        if (a != null) {
            sb.append("\n\nAudio: ");
            if (a.sampleMimeType != null) sb.append(a.sampleMimeType);
            if (a.channelCount > 0) sb.append("  ").append(a.channelCount).append(" ch");
            if (a.sampleRate > 0) sb.append("  ").append(a.sampleRate).append(" Hz");
            if (a.bitrate > 0) sb.append("  ").append(a.bitrate / 1000).append(" kbps");
        }
        long d = player.getDuration();
        if (d > 0) sb.append("\n\nLength: ").append(fmtTime(d));
        sb.append("\nPosition: ").append(fmtTime(player.getCurrentPosition()));
        try {
            new android.app.AlertDialog.Builder(this).setTitle("Video information").setMessage(sb.toString()).setPositiveButton("OK", null).show();
        } catch (Exception ignored) {
            // activity closing
        }
    }

    /** Equalizer, bass boost and loudness boost on this player's audio session (same idea as the web player's Audio menu). */
    private void showAudioFx() {
        if (player == null) return;
        try {
            int sid = player.getAudioSessionId();
            if (eq == null) {
                eq = new android.media.audiofx.Equalizer(0, sid);
                eq.setEnabled(true);
            }
            try {
                if (bass == null) {
                    bass = new android.media.audiofx.BassBoost(0, sid);
                    bass.setEnabled(true);
                }
            } catch (Exception ignored) {
                bass = null;
            }
            try {
                if (boost == null) {
                    boost = new android.media.audiofx.LoudnessEnhancer(sid);
                    boost.setEnabled(true);
                }
            } catch (Exception ignored) {
                boost = null;
            }
        } catch (Exception e) {
            Toast.makeText(this, "Audio effects are not available on this phone for this video", Toast.LENGTH_LONG).show();
            return;
        }
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(20), dp(8), dp(20), dp(8));
        final short[] range = eq.getBandLevelRange();
        for (short b = 0; b < eq.getNumberOfBands(); b++) {
            final short band = b;
            TextView t = new TextView(this);
            t.setText((eq.getCenterFreq(b) / 1000) + " Hz");
            col.addView(t);
            android.widget.SeekBar sb = new android.widget.SeekBar(this);
            sb.setMax(range[1] - range[0]);
            sb.setProgress(eq.getBandLevel(b) - range[0]);
            sb.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
                @Override
                public void onProgressChanged(android.widget.SeekBar s, int p, boolean user) {
                    if (user) eq.setBandLevel(band, (short) (p + range[0]));
                }

                @Override
                public void onStartTrackingTouch(android.widget.SeekBar s) {
                }

                @Override
                public void onStopTrackingTouch(android.widget.SeekBar s) {
                }
            });
            col.addView(sb);
        }
        if (bass != null && bass.getStrengthSupported()) {
            TextView t = new TextView(this);
            t.setText("Bass boost");
            col.addView(t);
            android.widget.SeekBar sb = new android.widget.SeekBar(this);
            sb.setMax(1000);
            sb.setProgress(bass.getRoundedStrength());
            sb.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
                @Override
                public void onProgressChanged(android.widget.SeekBar s, int p, boolean user) {
                    if (user) bass.setStrength((short) p);
                }

                @Override
                public void onStartTrackingTouch(android.widget.SeekBar s) {
                }

                @Override
                public void onStopTrackingTouch(android.widget.SeekBar s) {
                }
            });
            col.addView(sb);
        }
        if (boost != null) {
            TextView t = new TextView(this);
            t.setText("Volume boost (louder than the system maximum, use with care)");
            col.addView(t);
            android.widget.SeekBar sb = new android.widget.SeekBar(this);
            sb.setMax(1500);
            sb.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
                @Override
                public void onProgressChanged(android.widget.SeekBar s, int p, boolean user) {
                    if (user) boost.setTargetGain(p);
                }

                @Override
                public void onStartTrackingTouch(android.widget.SeekBar s) {
                }

                @Override
                public void onStopTrackingTouch(android.widget.SeekBar s) {
                }
            });
            col.addView(sb);
        }
        android.widget.ScrollView sv = new android.widget.ScrollView(this);
        sv.addView(col);
        try {
            new android.app.AlertDialog.Builder(this).setTitle("Equalizer and audio effects").setView(sv).setPositiveButton("Done", null).show();
        } catch (Exception ignored) {
            // activity closing
        }
    }

    private JSONObject skipFor(int idx) {
        for (int k = 0; k < skipsIn.length(); k++) {
            JSONObject o = skipsIn.optJSONObject(k);
            if (o != null && o.optInt("i", -1) == idx) return o;
        }
        return null;
    }

    /** Intro skip with the timestamps set in the app (button, or automatic when the setting is on). */
    private final Runnable skipTick = new Runnable() {
        @Override
        public void run() {
            try {
                if (player != null) checkQuiz();
                if (player != null && skipBtn != null && skipsIn.length() > 0) {
                    int idx = player.getCurrentMediaItemIndex();
                    JSONObject c = skipFor(idx);
                    boolean inside = false;
                    boolean outro = false;
                    if (c != null) {
                        long pos = player.getCurrentPosition();
                        double s = c.optDouble("s", -1);
                        double e = c.optDouble("e", -1);
                        inside = s >= 0 && e > s && pos >= s * 1000 && pos < e * 1000 - 500;
                        if (inside && autoSkip && autoSkipDone != idx) {
                            autoSkipDone = idx;
                            player.seekTo((long) (e * 1000));
                            showHud("Intro skipped");
                            inside = false;
                        }
                        double o = c.optDouble("o", -1);
                        if (!inside && o >= 0 && pos >= o * 1000 && player.getDuration() > 0 && pos < player.getDuration() - 500) {
                            outro = true;
                            if (autoSkip && autoOutroDone != idx) {
                                autoOutroDone = idx;
                                if (player.hasNextMediaItem()) {
                                    player.seekToNextMediaItem();
                                    showHud("Outro skipped");
                                    outro = false;
                                }
                            }
                        }
                    }
                    inside = inside || outro;
                    skipMode = outro ? 1 : 0;
                    skipBtn.setText(outro ? "Skip outro \u00BB" : "Skip intro \u00BB");
                    skipBtn.setVisibility(inside && !locked && !inPipMode ? View.VISIBLE : View.GONE);
                }
            } catch (Exception ignored) {
                // keep ticking
            }
            ui.postDelayed(this, 500);
        }
    };

    private void setLocked(boolean on) {
        locked = on;
        view.setUseController(!on);
        bar.setVisibility(on ? View.GONE : View.VISIBLE);
        if (seekRow != null) seekRow.setVisibility(bar.getVisibility());
        if (bar2 != null) bar2.setVisibility(bar.getVisibility());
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


    /** Subtitle look from the app settings (size, colours, outline, position). */
    private void applySubStyle(String json) {
        try {
            if (json == null || json.isEmpty() || view.getSubtitleView() == null) return;
            org.json.JSONObject o = new org.json.JSONObject(json);
            int fg = android.graphics.Color.parseColor(o.optString("color", "#FFFFFF"));
            int bgc = android.graphics.Color.parseColor(o.optString("bg", "#000000"));
            int alpha = (int) Math.round(255 * o.optDouble("bgOpacity", 0.5));
            int bg = (bgc & 0x00FFFFFF) | (Math.max(0, Math.min(255, alpha)) << 24);
            boolean outline = o.optBoolean("outline", true);
            int oc = android.graphics.Color.parseColor(o.optString("outlineColor", "#000000"));
            androidx.media3.ui.CaptionStyleCompat st = new androidx.media3.ui.CaptionStyleCompat(
                fg, bg, android.graphics.Color.TRANSPARENT,
                outline ? androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_OUTLINE : androidx.media3.ui.CaptionStyleCompat.EDGE_TYPE_NONE,
                oc, null);
            androidx.media3.ui.SubtitleView sv = view.getSubtitleView();
            sv.setApplyEmbeddedStyles(false);
            sv.setApplyEmbeddedFontSizes(false);
            sv.setStyle(st);
            // web size is in px (default 22); map to a fraction of the player height
            float frac = (float) (o.optDouble("size", 22) / 22.0 * 0.0533);
            sv.setFractionalTextSize(Math.max(0.03f, Math.min(0.12f, frac)));
            float bottom = (float) (o.optDouble("bottom", 12) / 100.0);
            sv.setBottomPaddingFraction(Math.max(0.02f, Math.min(0.4f, bottom)));
        } catch (Exception e) {
            // bad style: keep Media3 defaults
        }
    }

    /* ---- A-B repeat, bookmarks and external subtitles (same ideas as the web player) ---- */
    private TextView abChip;
    private int abState = 0;
    private long abA = 0;
    private long abB = 0;
    private final ArrayList<String> marksOut = new ArrayList<>();
    private final ArrayList<String> subsOut = new ArrayList<>();
    private JSONArray marksIn = new JSONArray();
    private JSONArray subsIn = new JSONArray();
    private static final int REQ_SUB = 7401;

    /* ---- own big seek bar: Media3's thin bar sits in the system gesture area and is disabled for files that report "not seekable" ---- */
    private LinearLayout seekRow;
    private android.widget.SeekBar seekBar;
    private TextView seekPos;
    private TextView seekDur;
    private boolean dragging = false;

    private void buildSeekRow() {
        seekRow = new LinearLayout(this);
        seekRow.setOrientation(LinearLayout.HORIZONTAL);
        seekRow.setGravity(Gravity.CENTER_VERTICAL);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.argb(150, 0, 0, 0));
        bg.setCornerRadius(dp(24));
        seekRow.setBackground(bg);
        seekRow.setPadding(dp(14), dp(4), dp(14), dp(4));
        seekPos = new TextView(this);
        seekPos.setTextColor(Color.WHITE);
        seekPos.setTextSize(12);
        seekPos.setText("0:00");
        seekDur = new TextView(this);
        seekDur.setTextColor(Color.WHITE);
        seekDur.setTextSize(12);
        seekDur.setText("0:00");
        seekBar = new android.widget.SeekBar(this);
        seekBar.setMax(1000);
        seekBar.setPadding(dp(14), dp(10), dp(14), dp(10));
        seekBar.setOnSeekBarChangeListener(new android.widget.SeekBar.OnSeekBarChangeListener() {
            @Override
            public void onProgressChanged(android.widget.SeekBar sb, int progress, boolean fromUser) {
                if (fromUser && player != null && player.getDuration() > 0) {
                    seekPos.setText(clock(player.getDuration() * progress / 1000L));
                    showPreview(player.getDuration() * progress / 1000L);
                }
            }

            @Override
            public void onStartTrackingTouch(android.widget.SeekBar sb) {
                dragging = true;
            }

            @Override
            public void onStopTrackingTouch(android.widget.SeekBar sb) {
                dragging = false;
                hidePreview();
                if (player != null && player.getDuration() > 0) player.seekTo(player.getDuration() * sb.getProgress() / 1000L);
            }
        });
        seekRow.addView(seekPos);
        seekRow.addView(seekBar, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        seekRow.addView(seekDur);
        FrameLayout.LayoutParams sp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM);
        sp.setMargins(dp(12), 0, dp(12), dp(44));
        root.addView(seekRow, sp);
        try {
            // hide Media3's own thin bar and its time texts so there are not two
            for (String n : new String[]{"exo_progress", "exo_position", "exo_duration"}) {
                int id = getResources().getIdentifier(n, "id", getPackageName());
                View v = id != 0 ? view.findViewById(id) : null;
                if (v != null) v.setVisibility(View.GONE);
            }
        } catch (Exception ignored) {
            // keep both bars if the ids are not found
        }
        ui.post(seekTick);
    }

    private final Runnable seekTick = new Runnable() {
        @Override
        public void run() {
            if (player != null && seekBar != null && !dragging) {
                long d = player.getDuration();
                if (d > 0) {
                    seekBar.setProgress((int) (player.getCurrentPosition() * 1000L / d));
                    seekPos.setText(clock(player.getCurrentPosition()));
                    seekDur.setText(clock(d));
                }
            }
            ui.postDelayed(this, 250);
        }
    };

    private final Runnable abTick = new Runnable() {
        @Override
        public void run() {
            if (player != null && abState == 2 && player.getCurrentPosition() >= abB) player.seekTo(abA);
            ui.postDelayed(this, 200);
        }
    };

    private void abStep() {
        if (player == null) return;
        if (abState == 0) {
            abA = player.getCurrentPosition();
            abState = 1;
            abChip.setText("A…");
            showHud("A set. Tap again for B");
        } else if (abState == 1) {
            long b = player.getCurrentPosition();
            if (b <= abA + 500) {
                showHud("B must be after A");
                return;
            }
            abB = b;
            abState = 2;
            abChip.setText("A-B on");
            showHud("Repeating this part");
        } else {
            abState = 0;
            abChip.setText("A-B");
            showHud("A-B repeat off");
        }
    }

    private static String clock(long ms) {
        long s = Math.max(0, ms) / 1000;
        return s >= 3600 ? String.format("%d:%02d:%02d", s / 3600, (s / 60) % 60, s % 60) : String.format("%d:%02d", s / 60, s % 60);
    }


    /* ================= study tools: notes, doubts, formulas, quizzes, per-video speed, A-B memory, preview ================= */
    private JSONObject studyIn = new JSONObject();
    private final ArrayList<String> studyOut = new ArrayList<>();
    private final java.util.HashMap<Integer, Float> speedByIdx = new java.util.HashMap<>();
    private final java.util.HashSet<Integer> speedChanged = new java.util.HashSet<>();
    private final java.util.HashMap<Integer, long[]> abByIdx = new java.util.HashMap<>();
    private final java.util.HashSet<Integer> abTouched = new java.util.HashSet<>();
    private final java.util.HashSet<Long> quizDone = new java.util.HashSet<>();
    private JSONArray notesArr = new JSONArray();
    private JSONArray formulasArr = new JSONArray();
    private boolean popQuiz = false;
    private boolean quizOpen = false;
    private int curIdx = 0;
    private int defSpIdx = 3;
    private boolean gEnabled = true;
    private float gSens = 1f;
    private String gLeft = "brightness";
    private String gRight = "volume";
    private String gHoriz = "seek";
    private String gTapSide = "seek";
    private String gTapCenter = "playpause";

    private interface TextCb {
        void on(String text);
    }

    private void loadStudy() {
        try {
            JSONObject g = studyIn.optJSONObject("gest");
            if (g != null) {
                gEnabled = g.optBoolean("enabled", true);
                gSens = (float) Math.max(0.3, Math.min(3.0, g.optDouble("sensitivity", 1.0)));
                gLeft = g.optString("leftVertical", "brightness");
                gRight = g.optString("rightVertical", "volume");
                gHoriz = g.optString("horizontal", "seek");
                gTapSide = g.optString("doubleTapSide", "seek");
                gTapCenter = g.optString("doubleTapCenter", "playpause");
            }
            popQuiz = studyIn.optBoolean("popQuiz", false);
            JSONArray n = studyIn.optJSONArray("notes");
            if (n != null) notesArr = n;
            JSONArray f = studyIn.optJSONArray("formulas");
            if (f != null) formulasArr = f;
            JSONArray sp = studyIn.optJSONArray("speed");
            if (sp != null) {
                for (int k = 0; k < sp.length(); k++) {
                    JSONObject o = sp.optJSONObject(k);
                    if (o != null) speedByIdx.put(o.optInt("i", 0), (float) o.optDouble("v", 1.0));
                }
            }
            JSONArray sdl = studyIn.optJSONArray("subDelay");
            if (sdl != null) {
                for (int k = 0; k < sdl.length(); k++) {
                    JSONObject o = sdl.optJSONObject(k);
                    if (o != null) subDelayByIdx.put(o.optInt("i", 0), o.optLong("v", 0L));
                }
            }
            JSONArray adl = studyIn.optJSONArray("audioDelay");
            if (adl != null) {
                for (int k = 0; k < adl.length(); k++) {
                    JSONObject o = adl.optJSONObject(k);
                    if (o != null) audioDelayByIdx.put(o.optInt("i", 0), o.optInt("v", 0));
                }
            }
            JSONArray ab = studyIn.optJSONArray("ab");
            if (ab != null) {
                for (int k = 0; k < ab.length(); k++) {
                    JSONObject o = ab.optJSONObject(k);
                    if (o != null) abByIdx.put(o.optInt("i", 0), new long[]{o.optLong("a", 0L), o.optLong("b", 0L)});
                }
            }
        } catch (Exception ignored) {
            // keep defaults
        }
    }

    /** Called when the current video changes: restores this video's own speed and A-B loop. */
    private void onItemChanged() {
        if (player == null) return;
        saveItemState(curIdx);
        int idx = player.getCurrentMediaItemIndex();
        curIdx = idx;
        if (shareChip != null) shareChip.setVisibility(shareKind(idx) != null ? View.VISIBLE : View.GONE);
        if (vaultChip != null) vaultChip.setVisibility(mayVault(vaultOk, idx) ? View.VISIBLE : View.GONE);
        Float sv = speedByIdx.get(idx);
        float target = sv != null ? sv.floatValue() : speeds[defSpIdx];
        int best = defSpIdx;
        float bd = 99f;
        for (int k = 0; k < speeds.length; k++) {
            float d = Math.abs(speeds[k] - target);
            if (d < bd) {
                bd = d;
                best = k;
            }
        }
        spIdx = best;
        player.setPlaybackParameters(new PlaybackParameters(speeds[spIdx]));
        if (speedChip != null) speedChip.setText(speeds[spIdx] + "x");
        long[] ab = abByIdx.get(idx);
        if (ab != null && ab[1] > ab[0]) {
            abA = ab[0];
            abB = ab[1];
            abState = 2;
            if (abChip != null) abChip.setText("A-B on");
        } else {
            abState = 0;
            if (abChip != null) abChip.setText("A-B");
        }
        autoSkipDone = -1;
        autoOutroDone = -1;
        closePreview();
        Long sdv = subDelayByIdx.get(idx);
        if (sdv != null && sdv.longValue() != 0L && !subShifted.contains(idx)) applySubDelay(idx, sdv.longValue());
        Integer adv = audioDelayByIdx.get(idx);
        HccAudioDelay.set(adv == null ? 0 : adv.intValue());
        // a different delay is taken over by the sink at the next flush: after an automatic move to the next video, do one tiny seek on the spot
        if (HccAudioDelay.installed && HccAudioDelay.pendingMs != HccAudioDelay.activeMs && player.getPlaybackState() != Player.STATE_IDLE) player.seekTo(player.getCurrentPosition());
    }

    private void saveItemState(int idx) {
        if (abState == 2) {
            abByIdx.put(idx, new long[]{abA, abB});
            abTouched.add(idx);
        } else if (abByIdx.containsKey(idx)) {
            abByIdx.remove(idx);
            abTouched.add(idx);
        }
    }

    private void flushStudy() {
        try {
            for (Integer i : speedChanged) {
                Float v = speedByIdx.get(i);
                if (v == null) continue;
                JSONObject o = new JSONObject();
                o.put("k", "speed");
                o.put("i", i.intValue());
                o.put("v", v.doubleValue());
                studyOut.add(o.toString());
            }
            for (Integer i : subDelayTouched) {
                Long v = subDelayByIdx.get(i);
                JSONObject o = new JSONObject();
                o.put("k", "subdelay");
                o.put("i", i.intValue());
                o.put("v", v == null ? 0L : v.longValue());
                studyOut.add(o.toString());
            }
            for (Integer i : audioDelayTouched) {
                Integer v = audioDelayByIdx.get(i);
                JSONObject o = new JSONObject();
                o.put("k", "audiodelay");
                o.put("i", i.intValue());
                o.put("v", v == null ? 0 : v.intValue());
                studyOut.add(o.toString());
            }
            for (Integer i : abTouched) {
                long[] ab = abByIdx.get(i);
                JSONObject o = new JSONObject();
                o.put("k", "ab");
                o.put("i", i.intValue());
                o.put("a", ab != null ? ab[0] : -1L);
                o.put("b", ab != null ? ab[1] : -1L);
                studyOut.add(o.toString());
            }
        } catch (Exception ignored) {
            // nothing to flush
        }
    }

    private void askText(String title, String hint, boolean multi, final TextCb cb) {
        final android.widget.EditText et = new android.widget.EditText(this);
        et.setHint(hint);
        if (multi) {
            et.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_MULTI_LINE | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
            et.setMinLines(3);
        } else {
            et.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_FLAG_CAP_SENTENCES);
        }
        final boolean was = player != null && player.isPlaying();
        if (was) player.pause();
        try {
            android.app.AlertDialog d = new android.app.AlertDialog.Builder(this).setTitle(title).setView(et)
                .setPositiveButton("Save", (dlg, w) -> {
                    String t = et.getText().toString().trim();
                    if (t.length() > 0) cb.on(t);
                })
                .setNegativeButton("Cancel", null).create();
            d.setOnDismissListener(x -> {
                if (was && player != null) player.play();
            });
            d.show();
        } catch (Exception ignored) {
            // activity closing
        }
    }

    private void addStudy(String kind, long ms, String text) {
        try {
            int idx = player.getCurrentMediaItemIndex();
            JSONObject o = new JSONObject();
            o.put("k", kind);
            o.put("i", idx);
            o.put("t", ms / 1000L);
            o.put("text", text);
            studyOut.add(o.toString());
            if ("note".equals(kind)) {
                JSONObject n = new JSONObject();
                n.put("i", idx);
                n.put("t", ms / 1000L);
                n.put("text", text);
                notesArr.put(n);
            } else {
                JSONObject m = new JSONObject();
                m.put("i", idx);
                m.put("t", ms / 1000L);
                m.put("l", "Doubt: " + text);
                marksIn.put(m);
            }
            showHud((("note".equals(kind)) ? "Note" : "Doubt") + " saved at " + clock(ms));
        } catch (Exception ignored) {
            // could not store
        }
    }

    private void showMarks() {
        if (player == null) return;
        final int idx = player.getCurrentMediaItemIndex();
        final long now = player.getCurrentPosition();
        final ArrayList<String> labels = new ArrayList<>();
        final ArrayList<Runnable> acts = new ArrayList<>();
        labels.add("+ Bookmark here (" + clock(now) + ")");
        acts.add(() -> {
            marksOut.add(idx + "|" + now);
            showHud("Bookmark saved at " + clock(now));
        });
        labels.add("+ Note here");
        acts.add(() -> askText("Note at " + clock(now), "Type your note", true, t -> addStudy("note", now, t)));
        labels.add("+ Doubt here (ask the teacher)");
        acts.add(() -> askText("Doubt at " + clock(now), "Type your doubt", true, t -> addStudy("doubt", now, t)));
        labels.add("+ Formula (title and text)");
        acts.add(() -> askText("Formula title", "e.g. Quadratic formula", false, title ->
            askText("Formula", "e.g. x = (-b \u00B1 \u221A(b\u00B2-4ac)) / 2a", true, body -> {
                try {
                    JSONObject o = new JSONObject();
                    o.put("k", "formula");
                    o.put("i", idx);
                    o.put("title", title);
                    o.put("body", body);
                    studyOut.add(o.toString());
                    JSONObject f = new JSONObject();
                    f.put("i", idx);
                    f.put("title", title);
                    f.put("body", body);
                    formulasArr.put(f);
                    showHud("Formula saved");
                } catch (Exception ignored) {
                    // not stored
                }
            })));
        for (int k = 0; k < marksIn.length(); k++) {
            JSONObject o = marksIn.optJSONObject(k);
            if (o != null && o.optInt("i", 0) == idx) {
                final long t = o.optLong("t", 0L) * 1000L;
                labels.add(clock(t) + "  " + o.optString("l", ""));
                acts.add(() -> player.seekTo(t));
            }
        }
        for (String m : marksOut) {
            String[] p = m.split("\\|", 2);
            if (p.length == 2 && p[0].equals(String.valueOf(idx))) {
                final long t = Long.parseLong(p[1]);
                labels.add(clock(t) + "  Bookmark (new)");
                acts.add(() -> player.seekTo(t));
            }
        }
        for (int k = 0; k < notesArr.length(); k++) {
            final JSONObject o = notesArr.optJSONObject(k);
            if (o != null && o.optInt("i", 0) == idx) {
                final long t = o.optLong("t", -1L) * 1000L;
                labels.add((t >= 0 ? clock(t) + "  " : "") + "Note: " + o.optString("text", ""));
                acts.add(() -> {
                    if (t >= 0) player.seekTo(t);
                });
            }
        }
        for (int k = 0; k < formulasArr.length(); k++) {
            final JSONObject o = formulasArr.optJSONObject(k);
            if (o != null && (o.optInt("i", -1) == idx || o.optInt("i", -1) < 0)) {
                labels.add("\u2211 " + o.optString("title", "Formula"));
                acts.add(() -> new android.app.AlertDialog.Builder(this).setTitle(o.optString("title", "Formula")).setMessage(o.optString("body", "")).setPositiveButton("OK", null).show());
            }
        }
        new android.app.AlertDialog.Builder(this).setTitle("Study: bookmarks, notes, doubts, formulas").setItems(labels.toArray(new String[0]), (dlg, which) -> {
            if (player != null && which >= 0 && which < acts.size()) acts.get(which).run();
        }).setNegativeButton("Close", null).show();
    }

    /** Pop quiz at its timestamp (the questions made in the web player's Study tools). */
    private void checkQuiz() {
        if (!popQuiz || quizOpen || player == null || !player.isPlaying()) return;
        JSONArray qa = studyIn.optJSONArray("quiz");
        if (qa == null) return;
        int idx = player.getCurrentMediaItemIndex();
        long pos = player.getCurrentPosition();
        for (int k = 0; k < qa.length(); k++) {
            JSONObject q = qa.optJSONObject(k);
            if (q == null || q.optInt("i", -1) != idx) continue;
            long t = (long) (q.optDouble("t", 0) * 1000);
            long id = q.optLong("id", -1L);
            if (!quizDone.contains(id) && pos >= t && pos < t + 2500) {
                quizDone.add(id);
                showQuiz(q, idx);
                return;
            }
        }
    }

    private void showQuiz(final JSONObject q, final int idx) {
        JSONArray op = q.optJSONArray("options");
        if (op == null || op.length() < 2) return;
        final String[] opts = new String[op.length()];
        for (int k = 0; k < opts.length; k++) opts[k] = op.optString(k, "");
        final int ans = q.optInt("answer", 0);
        quizOpen = true;
        player.pause();
        try {
            android.app.AlertDialog d = new android.app.AlertDialog.Builder(this).setTitle(q.optString("question", "Quiz")).setCancelable(false)
                .setItems(opts, (dlg, which) -> {
                    try {
                        JSONObject o = new JSONObject();
                        o.put("k", "attempt");
                        o.put("i", idx);
                        o.put("quizId", q.optLong("id", -1L));
                        o.put("choice", which);
                        o.put("correct", which == ans ? 1 : 0);
                        studyOut.add(o.toString());
                    } catch (Exception ignored) {
                        // not stored
                    }
                    String ex = q.optString("explain", "");
                    new android.app.AlertDialog.Builder(this).setTitle(which == ans ? "Correct" : "Not correct")
                        .setMessage((which == ans ? "" : "Right answer: " + opts[Math.max(0, Math.min(opts.length - 1, ans))] + "\n\n") + ex)
                        .setPositiveButton("Continue", null).setOnDismissListener(x -> {
                            quizOpen = false;
                            if (player != null) player.play();
                        }).show();
                })
                .setNegativeButton("Skip", (dlg, w) -> {
                    quizOpen = false;
                    if (player != null) player.play();
                }).create();
            d.show();
        } catch (Exception e) {
            quizOpen = false;
            if (player != null) player.play();
        }
    }

    /* ---- picture preview while dragging the seek bar (local files only) ---- */
    private android.widget.ImageView previewImg;
    private android.media.MediaMetadataRetriever mmr;
    private Uri mmrUri;
    private boolean mmrFailed = false;
    private int previewSeq = 0;
    private final java.util.concurrent.ExecutorService previewPool = java.util.concurrent.Executors.newSingleThreadExecutor();

    private void closePreview() {
        previewSeq++;
        mmrUri = null;
        mmrFailed = false;
        final android.media.MediaMetadataRetriever old = mmr;
        mmr = null;
        if (old != null) {
            previewPool.execute(() -> {
                try {
                    old.release();
                } catch (Exception ignored) {
                    // already released
                }
            });
        }
        hidePreview();
    }

    private void hidePreview() {
        if (previewImg != null) previewImg.setVisibility(View.GONE);
    }

    private void showPreview(final long ms) {
        if (player == null || mmrFailed) return;
        MediaItem cur = player.getCurrentMediaItem();
        if (cur == null || cur.localConfiguration == null) return;
        final Uri u = cur.localConfiguration.uri;
        String sch = u.getScheme();
        if (sch == null || !(sch.equals("content") || sch.equals("file"))) return;
        if (previewImg == null) {
            previewImg = new android.widget.ImageView(this);
            previewImg.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
            GradientDrawable pb = new GradientDrawable();
            pb.setColor(0xFF000000);
            pb.setStroke(dp(2), Color.WHITE);
            pb.setCornerRadius(dp(8));
            previewImg.setBackground(pb);
            FrameLayout.LayoutParams pp = new FrameLayout.LayoutParams(dp(160), dp(90), Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
            pp.setMargins(0, 0, 0, dp(110));
            previewImg.setVisibility(View.GONE);
            root.addView(previewImg, pp);
        }
        final int seq = ++previewSeq;
        previewPool.execute(() -> {
            try {
                if (mmr == null || !u.equals(mmrUri)) {
                    if (mmr != null) mmr.release();
                    mmr = new android.media.MediaMetadataRetriever();
                    mmr.setDataSource(this, u);
                    mmrUri = u;
                }
                android.graphics.Bitmap bm = mmr.getFrameAtTime(ms * 1000L, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                if (bm == null) return;
                int w = 320;
                int h = Math.max(1, bm.getHeight() * w / Math.max(1, bm.getWidth()));
                final android.graphics.Bitmap sm = android.graphics.Bitmap.createScaledBitmap(bm, w, h, true);
                ui.post(() -> {
                    if (seq == previewSeq && dragging && previewImg != null) {
                        previewImg.setImageBitmap(sm);
                        previewImg.setVisibility(View.VISIBLE);
                    }
                });
            } catch (Exception e) {
                mmrFailed = true;
            }
        });
    }
    private void pickSubtitle() {
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("*/*");
            i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/x-subrip", "text/vtt", "text/plain", "text/x-ssa", "application/octet-stream"});
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
            startActivityForResult(i, REQ_SUB);
        } catch (Exception e) {
            Toast.makeText(this, "No file picker found", Toast.LENGTH_SHORT).show();
        }
    }


    /* ---- subtitle delay: external .srt/.vtt files are rewritten with shifted times (embedded subtitles cannot be shifted) ---- */
    private final java.util.HashMap<Integer, Long> subDelayByIdx = new java.util.HashMap<>();
    private final java.util.HashSet<Integer> subDelayTouched = new java.util.HashSet<>();
    private final java.util.HashMap<Integer, Integer> audioDelayByIdx = new java.util.HashMap<>();
    private final java.util.HashSet<Integer> audioDelayTouched = new java.util.HashSet<>();
    private final java.util.HashSet<Integer> subShifted = new java.util.HashSet<>();

    private static String shiftLine(String line, long delta) {
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(?:(\\d{1,2}):)?(\\d{2}):(\\d{2})([.,])(\\d{3})").matcher(line);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            long h = m.group(1) == null ? 0L : Long.parseLong(m.group(1));
            long ms = ((h * 60L + Long.parseLong(m.group(2))) * 60L + Long.parseLong(m.group(3))) * 1000L + Long.parseLong(m.group(5)) + delta;
            if (ms < 0L) ms = 0L;
            String rep = String.format(java.util.Locale.US, "%02d:%02d:%02d%s%03d", ms / 3600000L, (ms / 60000L) % 60L, (ms / 1000L) % 60L, m.group(4), ms % 1000L);
            m.appendReplacement(sb, java.util.regex.Matcher.quoteReplacement(rep));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    /** Sources for this video: subtitles loaded from the app's saved list or added in this session. */
    private ArrayList<String[]> subSources(int idx) {
        ArrayList<String[]> out = new ArrayList<>();
        for (int k = 0; k < subsIn.length(); k++) {
            JSONObject o = subsIn.optJSONObject(k);
            if (o != null && o.optInt("i", -1) == idx) out.add(new String[]{o.optString("uri", ""), o.optString("name", "")});
        }
        for (String m : subsOut) {
            String[] p = m.split("\\|", 3);
            if (p.length == 3 && p[0].equals(String.valueOf(idx))) out.add(new String[]{p[1], p[2]});
        }
        return out;
    }

    /** Rebuilds this video's external subtitles shifted by delayMs. Returns false when there is nothing that can be shifted. */
    private boolean applySubDelay(int idx, long delayMs) {
        if (player == null) return false;
        ArrayList<String[]> src = subSources(idx);
        if (src.isEmpty()) return false;
        MediaItem cur = player.getMediaItemAt(idx);
        List<MediaItem.SubtitleConfiguration> subs = new ArrayList<>();
        int n = 0;
        for (String[] sr : src) {
            String name = sr[1] == null ? "" : sr[1];
            String low = name.toLowerCase();
            try {
                if (!(low.endsWith(".srt") || low.endsWith(".vtt") || low.isEmpty())) {
                    subs.add(subConfig(Uri.parse(sr[0]), name));
                    continue;
                }
                StringBuilder out = new StringBuilder();
                try (java.io.BufferedReader br = new java.io.BufferedReader(new java.io.InputStreamReader(getContentResolver().openInputStream(Uri.parse(sr[0])), "UTF-8"))) {
                    String ln;
                    while ((ln = br.readLine()) != null) {
                        out.append(ln.contains("-->") ? shiftLine(ln, delayMs) : ln).append('\n');
                    }
                }
                java.io.File f = new java.io.File(getCacheDir(), "hccsub_" + idx + "_" + (n++) + (low.endsWith(".vtt") ? ".vtt" : ".srt"));
                try (java.io.FileOutputStream fo = new java.io.FileOutputStream(f)) {
                    fo.write(out.toString().getBytes("UTF-8"));
                }
                subs.add(subConfig(Uri.fromFile(f), name.isEmpty() ? "subtitle.srt" : name));
            } catch (Exception e) {
                subs.add(subConfig(Uri.parse(sr[0]), name));
            }
        }
        long pos = player.getCurrentPosition();
        boolean cursor = idx == player.getCurrentMediaItemIndex();
        subShifted.add(idx);
        player.replaceMediaItem(idx, cur.buildUpon().setSubtitleConfigurations(subs).build());
        if (cursor) player.seekTo(idx, pos);
        return true;
    }

    private void showSubDelay() {
        if (player == null) return;
        final int idx = player.getCurrentMediaItemIndex();
        if (subSources(idx).isEmpty()) {
            Toast.makeText(this, "Add an .srt or .vtt file with Sub+ first. Subtitles inside the video file cannot be shifted.", Toast.LENGTH_LONG).show();
            return;
        }
        Long cv = subDelayByIdx.get(idx);
        final long[] cur = {cv == null ? 0L : cv.longValue()};
        final TextView label = new TextView(this);
        label.setTextSize(20);
        label.setGravity(Gravity.CENTER);
        label.setPadding(0, dp(12), 0, dp(12));
        final Runnable show = () -> label.setText((cur[0] > 0 ? "+" : "") + String.format(java.util.Locale.US, "%.1f", cur[0] / 1000.0) + " s");
        show.run();
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        final long[] steps = {-1000L, -100L, 100L, 1000L};
        final String[] names = {"-1 s", "-0.1 s", "+0.1 s", "+1 s"};
        for (int k = 0; k < 4; k++) {
            final long st = steps[k];
            android.widget.Button b = new android.widget.Button(this);
            b.setText(names[k]);
            b.setOnClickListener(v -> {
                cur[0] = Math.max(-30000L, Math.min(30000L, cur[0] + st));
                show.run();
            });
            row.addView(b);
        }
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(16), dp(8), dp(16), dp(8));
        col.addView(label);
        col.addView(row);
        TextView hint = new TextView(this);
        hint.setText("Plus = subtitles appear later. Applied when you tap Apply.");
        col.addView(hint);
        try {
            new android.app.AlertDialog.Builder(this).setTitle("Subtitle delay").setView(col)
                .setPositiveButton("Apply", (dlg, w) -> {
                    subDelayByIdx.put(idx, cur[0]);
                    subDelayTouched.add(idx);
                    if (applySubDelay(idx, cur[0])) showHud("Subtitle delay " + (cur[0] > 0 ? "+" : "") + String.format(java.util.Locale.US, "%.1f", cur[0] / 1000.0) + " s");
                })
                .setNeutralButton("Reset", (dlg, w) -> {
                    subDelayByIdx.put(idx, 0L);
                    subDelayTouched.add(idx);
                    applySubDelay(idx, 0L);
                    showHud("Subtitle delay reset");
                })
                .setNegativeButton("Cancel", null).show();
        } catch (Exception ignored) {
            // activity closing
        }
    }

    private static String fmtMs(int ms) {
        return (ms > 0 ? "+" : "") + ms + " ms";
    }

    /** Audio delay: moves the sound against the picture, -2 s to +2 s, remembered per video. */
    private void showAudioDelay() {
        if (player == null) return;
        if (!HccAudioDelay.installed) {
            Toast.makeText(this, "Audio delay is not available in this build of the app.", Toast.LENGTH_LONG).show();
            return;
        }
        final int idx = player.getCurrentMediaItemIndex();
        Integer cv = audioDelayByIdx.get(idx);
        final int[] cur = {cv == null ? 0 : cv.intValue()};
        final TextView label = new TextView(this);
        label.setTextSize(20);
        label.setGravity(Gravity.CENTER);
        label.setPadding(0, dp(12), 0, dp(12));
        final Runnable show = () -> label.setText(fmtMs(cur[0]));
        show.run();
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        final int[] steps = {-500, -50, 50, 500};
        final String[] names = {"-0.5 s", "-50 ms", "+50 ms", "+0.5 s"};
        for (int k = 0; k < 4; k++) {
            final int st = steps[k];
            android.widget.Button b = new android.widget.Button(this);
            b.setText(names[k]);
            b.setOnClickListener(v -> {
                cur[0] = Math.max(-2000, Math.min(2000, cur[0] + st));
                show.run();
            });
            row.addView(b);
        }
        LinearLayout col = new LinearLayout(this);
        col.setOrientation(LinearLayout.VERTICAL);
        col.setPadding(dp(16), dp(8), dp(16), dp(8));
        col.addView(label);
        col.addView(row);
        TextView hint = new TextView(this);
        hint.setText("Plus = sound later than the picture. Minus = sound earlier. Applied when you tap Apply; the video jumps back to the same spot once to re-sync. Experimental.");
        col.addView(hint);
        try {
            new android.app.AlertDialog.Builder(this).setTitle("Audio delay").setView(col)
                .setPositiveButton("Apply", (dlg, w) -> applyAudioDelay(idx, cur[0]))
                .setNeutralButton("Reset", (dlg, w) -> applyAudioDelay(idx, 0))
                .setNegativeButton("Cancel", null).show();
        } catch (Exception ignored) {
            // activity closing
        }
    }

    private void applyAudioDelay(int idx, int ms) {
        if (player == null) return;
        audioDelayByIdx.put(idx, ms);
        audioDelayTouched.add(idx);
        if (player.getCurrentMediaItemIndex() != idx) return;
        HccAudioDelay.set(ms);
        player.seekTo(player.getCurrentPosition());
        showHud(ms == 0 ? "Audio delay reset" : "Audio delay " + fmtMs(ms));
    }

    private static String subMime(String name) {
        String n = name == null ? "" : name.toLowerCase();
        if (n.endsWith(".vtt")) return MimeTypes.TEXT_VTT;
        if (n.endsWith(".ass") || n.endsWith(".ssa")) return MimeTypes.TEXT_SSA;
        return MimeTypes.APPLICATION_SUBRIP;
    }

    private static MediaItem.SubtitleConfiguration subConfig(Uri u, String name) {
        return new MediaItem.SubtitleConfiguration.Builder(u).setMimeType(subMime(name)).setLabel(name == null || name.isEmpty() ? "External" : name)
            .setSelectionFlags(androidx.media3.common.C.SELECTION_FLAG_DEFAULT).build();
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != REQ_SUB || res != RESULT_OK || data == null || data.getData() == null || player == null) return;
        try {
            Uri u = data.getData();
            try {
                getContentResolver().takePersistableUriPermission(u, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Exception ignored) {
                // not persistable: works for this session only
            }
            String name = "subtitle";
            try (android.database.Cursor c = getContentResolver().query(u, new String[]{android.provider.OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                if (c != null && c.moveToFirst()) name = c.getString(0);
            } catch (Exception ignored) {
                // keep default name
            }
            int idx = player.getCurrentMediaItemIndex();
            long pos = player.getCurrentPosition();
            MediaItem cur = player.getCurrentMediaItem();
            if (cur == null) return;
            List<MediaItem.SubtitleConfiguration> subs = new ArrayList<>(cur.localConfiguration != null ? cur.localConfiguration.subtitleConfigurations : new ArrayList<MediaItem.SubtitleConfiguration>());
            subs.add(subConfig(u, name));
            player.replaceMediaItem(idx, cur.buildUpon().setSubtitleConfigurations(subs).build());
            player.seekTo(idx, pos);
            subsOut.add(idx + "|" + u + "|" + name);
            showHud("Subtitle added: " + name);
        } catch (Exception e) {
            Toast.makeText(this, "Could not load that subtitle", Toast.LENGTH_SHORT).show();
        }
    }

    private List<MediaItem.SubtitleConfiguration> savedSubs(int index) {
        List<MediaItem.SubtitleConfiguration> out = new ArrayList<>();
        for (int k = 0; k < subsIn.length(); k++) {
            JSONObject o = subsIn.optJSONObject(k);
            if (o != null && o.optInt("i", -1) == index) {
                try {
                    out.add(subConfig(Uri.parse(o.getString("uri")), o.optString("name", "")));
                } catch (Exception ignored) {
                    // skip a broken entry
                }
            }
        }
        return out;
    }

    private HccDlna.Dev tvDev;
    private android.media.session.MediaSession msession;

    /** Finds DLNA / UPnP TVs on the Wi-Fi and sends the current video to the chosen one. */
    private void castToTv() {
        if (player == null) return;
        final String uriS = player.getCurrentMediaItem() != null && player.getCurrentMediaItem().localConfiguration != null ? player.getCurrentMediaItem().localConfiguration.uri.toString() : null;
        if (uriS == null) return;
        if (uriS.startsWith("hccvault:")) {
            Toast.makeText(this, "Encrypted Vault videos are not cast to a TV: they are decrypted only inside this app.", Toast.LENGTH_LONG).show();
            return;
        }
        final String title = player.getMediaMetadata().title != null ? player.getMediaMetadata().title.toString() : "Video";
        final long pos = player.getCurrentPosition();
        Toast.makeText(this, "Searching for TVs on Wi-Fi...", Toast.LENGTH_SHORT).show();
        new Thread(() -> {
            final java.util.List<HccDlna.Dev> devs = HccDlna.discover(this);
            ui.post(() -> {
                if (isFinishing()) return;
                if (devs.isEmpty()) {
                    Toast.makeText(this, "No DLNA TV found. Phone and TV must be on the same Wi-Fi and the TV's DLNA / media renderer must be on.", Toast.LENGTH_LONG).show();
                    return;
                }
                String[] names = new String[devs.size()];
                for (int i = 0; i < names.length; i++) names[i] = devs.get(i).name;
                new android.app.AlertDialog.Builder(this).setTitle("Play on TV").setItems(names, (dlg, which) -> {
                    final HccDlna.Dev d = devs.get(which);
                    new Thread(() -> {
                        try {
                            HccDlna.play(this, d, Uri.parse(uriS), title, pos);
                            tvDev = d;
                            ui.post(() -> {
                                if (player != null) player.pause();
                                Toast.makeText(this, "Playing on " + d.name + ". Keep this screen open; press TV again to pick another TV.", Toast.LENGTH_LONG).show();
                            });
                        } catch (Exception e) {
                            ui.post(() -> Toast.makeText(this, "TV could not play it: " + e.getMessage() + " (many TVs cannot play MKV/HEVC over DLNA)", Toast.LENGTH_LONG).show());
                        }
                    }).start();
                }).setNegativeButton("Cancel", null).show();
            });
        }).start();
    }

    /** Lock-screen / notification / Bluetooth-headset controls through the framework MediaSession. */
    private void startSession() {
        try {
            msession = new android.media.session.MediaSession(this, "HCC");
            msession.setCallback(new android.media.session.MediaSession.Callback() {
                @Override public void onPlay() { if (player != null) player.play(); }
                @Override public void onPause() { if (player != null) player.pause(); }
                @Override public void onSkipToNext() { if (player != null) player.seekToNextMediaItem(); }
                @Override public void onSkipToPrevious() { if (player != null) runKey("prev"); }
                @Override public void onFastForward() { runKey("forward"); }
                @Override public void onRewind() { runKey("rewind"); }
                @Override public void onStop() { if (player != null) player.pause(); }
                @Override public void onSeekTo(long p) { if (player != null) player.seekTo(p); }
            });
            msession.setActive(true);
            ui.post(sessionTick);
        } catch (Exception ignored) {
            msession = null;
        }
    }

    private final Runnable sessionTick = new Runnable() {
        @Override
        public void run() {
            if (msession == null || player == null) return;
            try {
                boolean pl = player.isPlaying();
                long acts = android.media.session.PlaybackState.ACTION_PLAY | android.media.session.PlaybackState.ACTION_PAUSE | android.media.session.PlaybackState.ACTION_PLAY_PAUSE
                    | android.media.session.PlaybackState.ACTION_SEEK_TO | android.media.session.PlaybackState.ACTION_SKIP_TO_NEXT | android.media.session.PlaybackState.ACTION_SKIP_TO_PREVIOUS
                    | android.media.session.PlaybackState.ACTION_FAST_FORWARD | android.media.session.PlaybackState.ACTION_REWIND | android.media.session.PlaybackState.ACTION_STOP;
                msession.setPlaybackState(new android.media.session.PlaybackState.Builder().setActions(acts)
                    .setState(pl ? android.media.session.PlaybackState.STATE_PLAYING : android.media.session.PlaybackState.STATE_PAUSED, player.getCurrentPosition(), pl ? player.getPlaybackParameters().speed : 0f).build());
                CharSequence t = player.getMediaMetadata().title;
                msession.setMetadata(new android.media.MediaMetadata.Builder()
                    .putString(android.media.MediaMetadata.METADATA_KEY_TITLE, t != null ? t.toString() : "Video")
                    .putLong(android.media.MediaMetadata.METADATA_KEY_DURATION, Math.max(0, player.getDuration())).build());
            } catch (Exception ignored) {
                // session is cosmetic
            }
            ui.postDelayed(this, 1000);
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        live = this;
        bgAudio = getIntent().getBooleanExtra("bgAudio", false);
        shareOk = getIntent().getStringExtra("shareOk");
        if (shareOk == null) shareOk = "";
        vaultOk = getIntent().getStringExtra("vaultOk");
        if (vaultOk == null) vaultOk = "";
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
        androidx.media3.datasource.DataSource.Factory ds = new DefaultDataSource.Factory(this, http);
        try {
            // optional: hccvault:// files of the encrypted Vault are decrypted on the fly; absent or broken -> normal sources only
            ds = (androidx.media3.datasource.DataSource.Factory) Class.forName("in.hcc.premiumvideoplayer.HccVaultDataFactory")
                .getConstructor(androidx.media3.datasource.DataSource.Factory.class).newInstance(ds);
        } catch (Throwable t) {
            // not part of this build
        }
        vaultLease(true);
        HccAudioDelay.reset();
        androidx.media3.exoplayer.RenderersFactory rf;
        try {
            // optional audio-delay factory; absent or broken -> the plain factory (the Audio delay chip then says it is not available)
            rf = (androidx.media3.exoplayer.RenderersFactory) Class.forName("in.hcc.premiumvideoplayer.HccDelayRenderersFactory")
                .getConstructor(android.content.Context.class, String.class).newInstance(this, in.getStringExtra("decoder"));
        } catch (Throwable t) {
            rf = new HccRenderersFactory(this, in.getStringExtra("decoder"));
        }
        player = new ExoPlayer.Builder(this, rf)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(ds))
            .setHandleAudioBecomingNoisy(getIntent().getBooleanExtra("pauseOnUnplug", true))
            .build();
        view.setPlayer(player);
        applySubStyle(in.getStringExtra("subStyle"));
        startSession();
        player.addListener(new Player.Listener() {
            @Override
            public void onVideoSizeChanged(VideoSize s) {
                if (s.width > 0 && s.height > 0 && rotMode == 0) {
                    setRequestedOrientation(s.width >= s.height ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE : ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                }
            }

            @Override
            public void onIsPlayingChanged(boolean playing) {
                updateBgService(playing);
            }

            @Override
            public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
                if (reason == Player.PLAY_WHEN_READY_CHANGE_REASON_AUDIO_BECOMING_NOISY) showHud("Headphones disconnected: paused");
            }

            @Override
            public void onMediaItemTransition(MediaItem mi, int reason) {
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    int prev = player.getCurrentMediaItemIndex() - 1;
                    if (prev >= 0 && prev < qDone.length) qDone[prev] = true;
                }
                if (mi != null && titleView != null) titleView.setText(mi.mediaMetadata.title);
                onItemChanged();
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (state == Player.STATE_ENDED) {
                    ended = true;
                    int last = player.getCurrentMediaItemIndex();
                    if (last >= 0 && last < qDone.length) qDone[last] = true;
                }
            }

            @Override
            public void onPlayerError(PlaybackException e) {
                error = e.getErrorCodeName() + (e.getMessage() != null ? ": " + e.getMessage() : "");
                Toast.makeText(NativePlayerActivity.this, "Cannot play this file (" + e.getErrorCodeName() + ")", Toast.LENGTH_LONG).show();
                try {
                    String tip = e.getErrorCodeName().contains("DECODER") || e.getErrorCodeName().contains("DECODING")
                        ? "\n\nThis phone's video decoder could not handle the file (often HEVC / 10-bit / high resolution). Try Settings > Decoder > Decoder preference = Software, or play it with another app (Open with)."
                        : e.getErrorCodeName().contains("IO") || e.getErrorCodeName().contains("NETWORK") ? "\n\nThe file or network could not be read." : "";
                    new android.app.AlertDialog.Builder(NativePlayerActivity.this).setTitle("Cannot play this file")
                        .setMessage(e.getErrorCodeName() + (e.getMessage() != null ? "\n" + e.getMessage() : "") + tip)
                        .setPositiveButton("OK", null).show();
                } catch (Exception ignored) {
                    // activity already closing
                }
            }
        });
        try {
            String mi = in.getStringExtra("marksIn");
            if (mi != null && mi.length() > 2) marksIn = new JSONArray(mi);
            String si = in.getStringExtra("subsIn");
            if (si != null && si.length() > 2) subsIn = new JSONArray(si);
            String ki = in.getStringExtra("skipsIn");
            if (ki != null && ki.length() > 2) skipsIn = new JSONArray(ki);
        } catch (Exception ignored) {
            // bad extras: continue without bookmarks / saved subtitles
        }
        ui.post(abTick);
        try {
            String st = in.getStringExtra("studyIn");
            if (st != null && st.length() > 2) studyIn = new JSONObject(st);
        } catch (Exception ignored) {
            // bad study data: continue without it
        }
        loadStudy();
        seekStepMs = Math.max(1, in.getIntExtra("seekStep", 10)) * 1000;
        autoSkip = in.getBooleanExtra("autoSkip", false);
        applyDefaults(in);
        ui.post(skipTick);
        List<MediaItem> items = new ArrayList<>();
        String[] qu = in.getStringArrayExtra("qUris");
        String[] qt = in.getStringArrayExtra("qTitles");
        long[] qs = in.getLongArrayExtra("qStarts");
        int index = in.getIntExtra("qIndex", 0);
        if (qu != null && qu.length > 0) {
            for (int k = 0; k < qu.length; k++) {
                items.add(new MediaItem.Builder()
                    .setUri(Uri.parse(qu[k]))
                    .setMediaMetadata(new MediaMetadata.Builder().setTitle(qt != null && k < qt.length ? qt[k] : "").build())
                    .setSubtitleConfigurations(savedSubs(k))
                    .build());
            }
            if (index < 0 || index >= items.size()) index = 0;
            if (qs != null && index < qs.length) startMs = qs[index];
        } else {
            items.add(new MediaItem.Builder()
                .setUri(Uri.parse(uri))
                .setMediaMetadata(new MediaMetadata.Builder().setTitle(title != null ? title : "").build())
                .setSubtitleConfigurations(savedSubs(0))
                .build());
            index = 0;
        }
        qPos = new long[items.size()];
        qDur = new long[items.size()];
        qDone = new boolean[items.size()];
        if (qs != null) {
            for (int k = 0; k < qs.length && k < qPos.length; k++) qPos[k] = qs[k];
        }
        player.setMediaItems(items, index, startMs > 0 ? startMs : 0L);
        curIdx = index;
        titleView.setText(items.get(index).mediaMetadata.title);
        onItemChanged();
        ui.post(poll);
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
        ui.removeCallbacks(poll);
        ui.removeCallbacks(sleepRun);
        ui.removeCallbacks(sessionTick);
        ui.removeCallbacks(abTick);
        ui.removeCallbacks(skipTick);
        ui.removeCallbacks(seekTick);
        if (tvDev != null) HccDlna.stop(tvDev);
        if (msession != null) {
            msession.release();
            msession = null;
        }
        recordPosition();
        Intent r = new Intent();
        r.putExtra("qPos", qPos);
        r.putExtra("qDur", qDur);
        r.putExtra("qDone", qDone);
        r.putExtra("qIndex", player != null ? player.getCurrentMediaItemIndex() : 0);
        saveItemState(curIdx);
        flushStudy();
        r.putExtra("study", studyOut.toArray(new String[0]));
        r.putExtra("marks", marksOut.toArray(new String[0]));
        r.putExtra("subs", subsOut.toArray(new String[0]));
        if (player != null) {
            r.putExtra("positionMs", player.getCurrentPosition());
            r.putExtra("durationMs", player.getDuration());
        }
        r.putExtra("ended", ended);
        r.putExtra("error", error);
        if (vaultAsk >= 0) r.putExtra("vaultIndex", vaultAsk);
        setResult(RESULT_OK, r);
        finish();
    }

    private long lockBackAt = 0L;

    @Override
    public void onBackPressed() {
        // screen controls locked: one accidental Back does nothing, two in a row leave the player
        if (locked && android.os.SystemClock.elapsedRealtime() - lockBackAt >= 2000L) {
            lockBackAt = android.os.SystemClock.elapsedRealtime();
            showHud("Screen is locked. Press back again to leave");
            return;
        }
        finishWithResult();
    }

    /** Keyboard, earbud, headset and remote buttons. They work while the touch screen is locked too. */
    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent e) {
        if (player != null && !inPipMode && !finishing && !(getCurrentFocus() instanceof android.widget.EditText)) {
            android.view.InputDevice d = e.getDevice();
            boolean typing = d != null && d.getKeyboardType() == android.view.InputDevice.KEYBOARD_TYPE_ALPHABETIC;
            String cmd = e.isCtrlPressed() || e.isAltPressed() || e.isMetaPressed() ? null : HccKeys.command(e.getKeyCode(), typing);
            if (cmd != null) {
                if (e.getAction() == android.view.KeyEvent.ACTION_DOWN && (e.getRepeatCount() == 0 || HccKeys.repeats(cmd))) runKey(cmd);
                return true; // the key release is taken too, so a highlighted button is not pressed as well
            }
        }
        return super.dispatchKeyEvent(e);
    }

    private void runKey(String cmd) {
        if (player == null) return;
        if ("toggle".equals(cmd)) setPlaying(!(player.getPlayWhenReady() && player.getPlaybackState() != Player.STATE_ENDED));
        else if ("play".equals(cmd)) setPlaying(true);
        else if ("pause".equals(cmd)) setPlaying(false);
        else if ("next".equals(cmd)) {
            if (player.hasNextMediaItem()) player.seekToNextMediaItem(); else showHud("End of queue");
        } else if ("prev".equals(cmd)) {
            if (player.getCurrentPosition() > 3000 || !player.hasPreviousMediaItem()) player.seekTo(0L); else player.seekToPreviousMediaItem();
        } else if ("forward".equals(cmd)) keySeek(seekStepMs);
        else if ("rewind".equals(cmd)) keySeek(-seekStepMs);
        else if ("forward10".equals(cmd)) keySeek(10000L);
        else if ("back10".equals(cmd)) keySeek(-10000L);
        else if ("volUp".equals(cmd)) keyVolume(AudioManager.ADJUST_RAISE);
        else if ("volDown".equals(cmd)) keyVolume(AudioManager.ADJUST_LOWER);
        else if ("mute".equals(cmd)) {
            if (muteChip != null) {
                muteChip.performClick();
                showHud(muted ? "Muted" : "Sound on");
            }
        } else if ("faster".equals(cmd)) keySpeed(1);
        else if ("slower".equals(cmd)) keySpeed(-1);
    }

    private void setPlaying(boolean on) {
        if (on) {
            if (player.getPlaybackState() == Player.STATE_ENDED) player.seekTo(0L);
            player.play();
        } else {
            player.pause();
        }
        showHud(on ? "Play" : "Paused");
    }

    private void keySeek(long by) {
        long to = Math.max(0L, player.getCurrentPosition() + by);
        if (player.getDuration() > 0) to = Math.min(player.getDuration(), to);
        player.seekTo(to);
        showHud(by > 0 ? "\u00BB " + (by / 1000) + " s" : (-by / 1000) + " s \u00AB");
    }

    private void keyVolume(int direction) {
        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
        if (am == null) return;
        am.adjustStreamVolume(AudioManager.STREAM_MUSIC, direction, 0);
        int max = Math.max(1, am.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
        showHud("Volume " + Math.round(100f * am.getStreamVolume(AudioManager.STREAM_MUSIC) / max) + "%");
    }

    private void keySpeed(int dir) {
        spIdx = Math.max(0, Math.min(speeds.length - 1, spIdx + dir));
        player.setPlaybackParameters(new PlaybackParameters(speeds[spIdx]));
        int ci = player.getCurrentMediaItemIndex();
        speedByIdx.put(ci, speeds[spIdx]);
        speedChanged.add(ci);
        if (speedChip != null) speedChip.setText(speeds[spIdx] + "x");
        showHud(speeds[spIdx] + "x");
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
        if (seekRow != null && bar != null) seekRow.setVisibility(bar.getVisibility());
        if (bar2 != null && bar != null) bar2.setVisibility(bar.getVisibility());
    }

    private boolean inPipMode = false;

    @Override
    protected void onStop() {
        super.onStop();
        // in PiP the activity is stopped on some devices while the window is still visible: keep playing
        if (player != null && !inPipMode && !isInPictureInPictureMode() && !(bgAudio && player.isPlaying())) player.pause();
    }

    /* ---- background audio: keeps playing with the screen off / after leaving, with notification buttons ---- */
    private static NativePlayerActivity live;
    private boolean bgAudio = false;
    private boolean bgStarted = false;

    private void updateBgService(boolean playing) {
        if (!bgAudio || player == null) return;
        try {
            Intent i = new Intent(this, HccPlaybackService.class);
            MediaItem cur = player.getCurrentMediaItem();
            i.putExtra("title", cur != null && cur.mediaMetadata.title != null ? cur.mediaMetadata.title.toString() : "Playing");
            i.putExtra("playing", playing);
            i.putExtra("target", "in.hcc.premiumvideoplayer.NativePlayerActivity");
            if (android.os.Build.VERSION.SDK_INT >= 26) startForegroundService(i); else startService(i);
            bgStarted = true;
        } catch (Exception ignored) {
            // background audio is optional
        }
    }

    /** Called by the notification buttons (through the service, by reflection so the build still works without this class). */
    public static boolean handleBgAction(final String a) {
        final NativePlayerActivity me = live;
        if (me == null || me.player == null) return false;
        me.ui.post(() -> {
            if (me.player == null) return;
            if ("toggle".equals(a)) {
                if (me.player.isPlaying()) me.player.pause(); else me.player.play();
            } else if ("next".equals(a)) {
                if (me.player.hasNextMediaItem()) me.player.seekToNextMediaItem();
            } else if ("prev".equals(a)) {
                if (me.player.getCurrentPosition() > 3000 || !me.player.hasPreviousMediaItem()) me.player.seekTo(0L); else me.player.seekToPreviousMediaItem();
            }
        });
        return true;
    }

    private boolean vaultLeased = false;

    /** Keeps the encrypted Vault's keys in memory while this player is open (the Vault itself may lock meanwhile; it then wipes them on close). */
    private void vaultLease(boolean on) {
        if (on == vaultLeased) return;
        try {
            Class.forName("in.hcc.premiumvideoplayer.HccVaultCrypto").getMethod(on ? "retain" : "release").invoke(null);
            vaultLeased = on;
        } catch (Throwable t) {
            // no encrypted Vault in this build
        }
    }

    @Override
    protected void onDestroy() {
        vaultLease(false);
        if (live == this) live = null;
        if (bgStarted) {
            try {
                stopService(new Intent(this, HccPlaybackService.class));
            } catch (Exception ignored) {
                // service already stopped
            }
        }
        if (!finishing) finishWithResult();
        closePreview();
        try {
            if (eq != null) eq.release();
            if (bass != null) bass.release();
            if (boost != null) boost.release();
        } catch (Exception ignored) {
            // effects already gone
        }
        if (player != null) {
            player.release();
            player = null;
        }
        super.onDestroy();
    }
}
