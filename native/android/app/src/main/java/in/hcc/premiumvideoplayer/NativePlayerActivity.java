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
        titleView = name;
        name.setText(title != null ? title : "");
        name.setTextColor(Color.WHITE);
        name.setSingleLine(true);
        name.setEllipsize(android.text.TextUtils.TruncateAt.END);
        name.setTextSize(14f);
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
        bar.addView(chip("Marks", v -> showMarks()), cp);
        bar.addView(chip("Sub+", v -> pickSubtitle()), cp);
        if (Build.VERSION.SDK_INT >= 26) bar.addView(chip("PiP", v -> enterPip()), cp);
        bar.addView(chip("Lock", v -> setLocked(true)), cp);

        FrameLayout.LayoutParams bp = new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        bp.setMargins(dp(8), dp(8), dp(8), 0);
        root.addView(bar, bp);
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
        if (seekRow != null) seekRow.setVisibility(bar.getVisibility());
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
                if (fromUser && player != null && player.getDuration() > 0) seekPos.setText(clock(player.getDuration() * progress / 1000L));
            }

            @Override
            public void onStartTrackingTouch(android.widget.SeekBar sb) {
                dragging = true;
            }

            @Override
            public void onStopTrackingTouch(android.widget.SeekBar sb) {
                dragging = false;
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

    private void showMarks() {
        if (player == null) return;
        final int idx = player.getCurrentMediaItemIndex();
        final ArrayList<String> labels = new ArrayList<>();
        final ArrayList<Long> times = new ArrayList<>();
        labels.add("+ Add bookmark here (" + clock(player.getCurrentPosition()) + ")");
        times.add(-1L);
        for (int k = 0; k < marksIn.length(); k++) {
            JSONObject o = marksIn.optJSONObject(k);
            if (o != null && o.optInt("i", 0) == idx) {
                labels.add(clock(o.optLong("t", 0L) * 1000L) + "  " + o.optString("l", ""));
                times.add(o.optLong("t", 0L) * 1000L);
            }
        }
        for (String m : marksOut) {
            String[] p = m.split("\\|", 2);
            if (p.length == 2 && p[0].equals(String.valueOf(idx))) {
                labels.add(clock(Long.parseLong(p[1])) + "  Bookmark (new)");
                times.add(Long.parseLong(p[1]));
            }
        }
        new android.app.AlertDialog.Builder(this).setTitle("Bookmarks, chapters and doubts").setItems(labels.toArray(new String[0]), (dlg, which) -> {
            if (player == null) return;
            if (which == 0) {
                marksOut.add(idx + "|" + player.getCurrentPosition());
                showHud("Bookmark saved at " + clock(player.getCurrentPosition()));
            } else {
                player.seekTo(times.get(which));
            }
        }).setNegativeButton("Close", null).show();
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
                @Override public void onSkipToPrevious() { if (player != null) player.seekToPreviousMediaItem(); }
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
                    | android.media.session.PlaybackState.ACTION_SEEK_TO | android.media.session.PlaybackState.ACTION_SKIP_TO_NEXT | android.media.session.PlaybackState.ACTION_SKIP_TO_PREVIOUS;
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
        player = new ExoPlayer.Builder(this, new HccRenderersFactory(this, in.getStringExtra("decoder")))
            .setMediaSourceFactory(new DefaultMediaSourceFactory(ds))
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
            public void onMediaItemTransition(MediaItem mi, int reason) {
                if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO) {
                    int prev = player.getCurrentMediaItemIndex() - 1;
                    if (prev >= 0 && prev < qDone.length) qDone[prev] = true;
                }
                if (mi != null && titleView != null) titleView.setText(mi.mediaMetadata.title);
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
        } catch (Exception ignored) {
            // bad extras: continue without bookmarks / saved subtitles
        }
        ui.post(abTick);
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
        titleView.setText(items.get(index).mediaMetadata.title);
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
        r.putExtra("marks", marksOut.toArray(new String[0]));
        r.putExtra("subs", subsOut.toArray(new String[0]));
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
        if (seekRow != null && bar != null) seekRow.setVisibility(bar.getVisibility());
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
