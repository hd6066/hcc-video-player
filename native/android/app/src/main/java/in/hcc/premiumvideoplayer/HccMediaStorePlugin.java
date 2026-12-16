package in.hcc.premiumvideoplayer;

import android.Manifest;
import android.content.ContentResolver;
import android.app.PictureInPictureParams;
import android.app.PendingIntent;
import java.util.ArrayList;
import java.util.List;
import android.content.ContentUris;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;
import android.util.Rational;
import androidx.activity.result.ActivityResult;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import android.view.Window;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.util.Size;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.ByteArrayOutputStream;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.File;
import java.security.MessageDigest;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import androidx.core.content.FileProvider;

/** Lists the device's videos and music from MediaStore (only after the user grants the media permission). */
@CapacitorPlugin(
    name = "HccMediaStore",
    permissions = {
        @Permission(alias = "video", strings = { Manifest.permission.READ_MEDIA_VIDEO }),
        @Permission(alias = "audio", strings = { Manifest.permission.READ_MEDIA_AUDIO }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class HccMediaStorePlugin extends Plugin {

    private String[] aliases() {
        return Build.VERSION.SDK_INT >= 33 ? new String[] { "video", "audio" } : new String[] { "storage" };
    }

    private boolean granted() {
        for (String a : aliases()) {
            if (getPermissionState(a) != PermissionState.GRANTED) return false;
        }
        return true;
    }

    /* ---------- Picture-in-Picture and background playback ---------- */
    static boolean autoPip = false;
    static int pipW = 16;
    static int pipH = 9;
    private static HccMediaStorePlugin inst;

    @Override
    public void load() {
        inst = this;
    }

    static boolean pipPlaying = true;
    static final String PIP_ACTION = "in.hcc.premiumvideoplayer.PIP_ACTION";

    private static android.app.RemoteAction pipAction(android.content.Context c, int icon, String title, String name, int req) {
        Intent i = new Intent(PIP_ACTION).setPackage(c.getPackageName()).putExtra("a", name);
        android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(c, req, i, android.app.PendingIntent.FLAG_IMMUTABLE | android.app.PendingIntent.FLAG_UPDATE_CURRENT);
        return new android.app.RemoteAction(android.graphics.drawable.Icon.createWithResource(c, icon), title, title, pi);
    }

    static PictureInPictureParams pipParams(android.content.Context c) {
        double r = (double) pipW / (double) Math.max(1, pipH);
        r = Math.max(0.5, Math.min(2.3, r));
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(new Rational((int) Math.round(r * 1000), 1000));
        java.util.ArrayList<android.app.RemoteAction> a = new java.util.ArrayList<>();
        a.add(pipAction(c, android.R.drawable.ic_media_rew, "Back 10 seconds", "rew", 1));
        a.add(pipAction(c, pipPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, pipPlaying ? "Pause" : "Play", "toggle", 2));
        a.add(pipAction(c, android.R.drawable.ic_media_ff, "Forward 10 seconds", "ff", 3));
        b.setActions(a);
        if (Build.VERSION.SDK_INT >= 31) b.setAutoEnterEnabled(autoPip);
        return b.build();
    }

    static void dispatchPipAction(String name) {
        if (inst != null) {
            JSObject o = new JSObject();
            o.put("action", name);
            inst.notifyListeners("pipAction", o);
        }
    }

    static void dispatchPip(boolean active) {
        if (inst != null) {
            JSObject o = new JSObject();
            o.put("active", active);
            inst.notifyListeners("pip", o);
        }
    }

    // ---- In-app update: download the release APK, then hand it to the system installer ----
    private File updateFile() {
        File dir = new File(getContext().getCacheDir(), "update");
        dir.mkdirs();
        return new File(dir, "hcc-update.apk");
    }

    @PluginMethod
    public void canInstallApk(PluginCall call) {
        JSObject o = new JSObject();
        o.put("ok", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(o);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    @PluginMethod
    public void downloadApk(final PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Invalid URL"); return; }
        final HccMediaStorePlugin self = this;
        new Thread(new Runnable() {
            @Override
            public void run() {
                HttpURLConnection c = null;
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    c.setInstanceFollowRedirects(true);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(30000);
                    int code = c.getResponseCode();
                    if (code != 200) { call.reject("Download failed: HTTP " + code); return; }
                    long total = c.getContentLengthLong();
                    File tmp = new File(updateFile().getPath() + ".part");
                    InputStream in = c.getInputStream();
                    FileOutputStream out = new FileOutputStream(tmp);
                    byte[] buf = new byte[65536];
                    long done = 0, last = 0;
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        done += n;
                        long now = System.currentTimeMillis();
                        if (now - last > 300) {
                            last = now;
                            JSObject o = new JSObject();
                            o.put("done", done);
                            o.put("total", total);
                            self.notifyListeners("updateProgress", o);
                        }
                    }
                    out.close();
                    in.close();
                    File dst = updateFile();
                    if (dst.exists()) dst.delete();
                    if (!tmp.renameTo(dst)) { call.reject("Could not save the APK"); return; }
                    JSObject r = new JSObject();
                    r.put("size", dst.length());
                    call.resolve(r);
                } catch (Exception e) {
                    call.reject("Download failed: " + e.getMessage());
                } finally {
                    if (c != null) c.disconnect();
                }
            }
        }).start();
    }

    // SHA-256 of the first signing certificate of a package (installed, or an APK file when path != null).
    @SuppressWarnings("deprecation")
    private String certSha(String path) {
        try {
            android.content.pm.PackageManager pm = getContext().getPackageManager();
            int flags = Build.VERSION.SDK_INT >= 28 ? android.content.pm.PackageManager.GET_SIGNING_CERTIFICATES : android.content.pm.PackageManager.GET_SIGNATURES;
            android.content.pm.PackageInfo pi = path == null ? pm.getPackageInfo(getContext().getPackageName(), flags) : pm.getPackageArchiveInfo(path, flags);
            if (pi == null) return "";
            android.content.pm.Signature[] sigs = null;
            if (Build.VERSION.SDK_INT >= 28) {
                android.content.pm.SigningInfo si = pi.signingInfo;
                if (si != null) sigs = si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
            } else {
                sigs = pi.signatures;
            }
            if (sigs == null || sigs.length == 0) return "";
            byte[] d = MessageDigest.getInstance("SHA-256").digest(sigs[0].toByteArray());
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < d.length; i++) {
                if (i > 0) sb.append(':');
                sb.append(String.format("%02X", d[i]));
            }
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** Compares the signing key of the installed app with the downloaded update (if any). */
    @PluginMethod
    public void apkSignatureCheck(PluginCall call) {
        String installed = certSha(null);
        File f = updateFile();
        String apk = f.exists() ? certSha(f.getAbsolutePath()) : "";
        JSObject o = new JSObject();
        o.put("installed", installed);
        o.put("apk", apk);
        o.put("same", !installed.isEmpty() && !apk.isEmpty() && installed.equals(apk));
        o.put("known", !installed.isEmpty() && !apk.isEmpty());
        call.resolve(o);
    }

    @PluginMethod
    public void installApk(PluginCall call) {
        File f = updateFile();
        if (!f.exists()) { call.reject("No downloaded update found"); return; }
        try {
            Uri u = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".hccupdate", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(u, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not start the installer: " + e.getMessage());
        }
    }

    // ---- System volume and screen brightness (used by the player gestures and sliders) ----
    private android.media.AudioManager audio() {
        return (android.media.AudioManager) getContext().getSystemService(android.content.Context.AUDIO_SERVICE);
    }

    @PluginMethod
    public void getVolume(PluginCall call) {
        android.media.AudioManager am = audio();
        int max = Math.max(1, am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC));
        JSObject o = new JSObject();
        o.put("value", (double) am.getStreamVolume(android.media.AudioManager.STREAM_MUSIC) / max);
        call.resolve(o);
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        double v = Math.max(0.0, Math.min(1.0, call.getDouble("value", 0.5)));
        android.media.AudioManager am = audio();
        int max = am.getStreamMaxVolume(android.media.AudioManager.STREAM_MUSIC);
        am.setStreamVolume(android.media.AudioManager.STREAM_MUSIC, (int) Math.round(v * max), 0);
        call.resolve();
    }

    @PluginMethod
    public void getBrightness(PluginCall call) {
        float b = getActivity().getWindow().getAttributes().screenBrightness;
        if (b < 0) {
            try {
                b = android.provider.Settings.System.getInt(getContext().getContentResolver(), android.provider.Settings.System.SCREEN_BRIGHTNESS) / 255f;
            } catch (Exception e) {
                b = 0.5f;
            }
        }
        JSObject o = new JSObject();
        o.put("value", (double) b);
        call.resolve(o);
    }

    @PluginMethod
    public void setBrightness(PluginCall call) {
        final double d = call.getDouble("value", -1.0);
        final float v = d < 0 ? WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE : (float) Math.max(0.02, Math.min(1.0, d));
        getActivity().runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Window w = getActivity().getWindow();
                WindowManager.LayoutParams lp = w.getAttributes();
                lp.screenBrightness = v;
                w.setAttributes(lp);
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void biometricAvailable(PluginCall call) {
        int r = BiometricManager.from(getContext()).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK);
        JSObject o = new JSObject();
        o.put("ok", r == BiometricManager.BIOMETRIC_SUCCESS);
        call.resolve(o);
    }

    @PluginMethod
    public void biometricAuth(final PluginCall call) {
        final FragmentActivity act = (FragmentActivity) getActivity();
        final String title = call.getString("title", "Unlock");
        act.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    BiometricPrompt prompt = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            call.resolve();
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence errString) {
                            call.reject(String.valueOf(errString));
                        }
                    });
                    BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setNegativeButtonText("Use PIN")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                        .build();
                    prompt.authenticate(info);
                } catch (Exception e) {
                    call.reject("Biometric prompt failed: " + e.getMessage());
                }
            }
        });
    }

    /** Open a device file in another player app (chooser). */
    @PluginMethod
    public void openExternal(PluginCall call) {
        try {
            Long id = call.getLong("id");
            boolean audio = "audio".equals(call.getString("kind", "video"));
            if (id == null) { call.reject("id required"); return; }
            Uri base = audio ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
            Uri u = ContentUris.withAppendedId(base, id);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(u, audio ? "audio/*" : "video/*");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent ch = Intent.createChooser(i, "Open with");
            ch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(ch);
            call.resolve();
        } catch (Exception e) {
            call.reject("No app could open this file: " + e.getMessage());
        }
    }

    /** Returns (once) the file another app asked us to open. */
    @PluginMethod
    public void takeOpenIntent(PluginCall call) {
        JSObject o = new JSObject();
        if (MainActivity.viewUri != null) {
            o.put("uri", MainActivity.viewUri);
            o.put("name", MainActivity.viewName == null ? "Video" : MainActivity.viewName);
            o.put("mime", MainActivity.viewMime == null ? "" : MainActivity.viewMime);
            MainActivity.viewUri = null;
        }
        call.resolve(o);
    }

    /* ---------- Native Media3 player (optional part of the build; located by name so the app still compiles without it) ---------- */
    @PluginMethod
    public void nativePlayerAvailable(PluginCall call) {
        JSObject o = new JSObject();
        boolean ok = true;
        try {
            Class.forName("in.hcc.premiumvideoplayer.NativePlayerActivity");
        } catch (Throwable t) {
            ok = false;
        }
        o.put("ok", ok);
        call.resolve(o);
    }

    @PluginMethod
    public void openNative(PluginCall call) {
        try {
            Class<?> c = Class.forName("in.hcc.premiumvideoplayer.NativePlayerActivity");
            Intent i = new Intent(getContext(), c);
            i.putExtra("uri", call.getString("uri", ""));
            i.putExtra("title", call.getString("title", ""));
            Double st = call.getDouble("startMs", 0.0);
            i.putExtra("startMs", st == null ? 0L : st.longValue());
            JSObject h = call.getObject("headers");
            i.putExtra("headers", h == null ? "" : h.toString());
            startActivityForResult(call, i, "nativeResult");
        } catch (ClassNotFoundException e) {
            call.reject("The native player is not included in this build.");
        } catch (Exception e) {
            call.reject("Could not open the native player: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void nativeResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject o = new JSObject();
        Intent d = result.getData();
        if (d != null) {
            o.put("positionMs", d.getLongExtra("positionMs", 0L));
            o.put("durationMs", d.getLongExtra("durationMs", 0L));
            o.put("ended", d.getBooleanExtra("ended", false));
            o.put("error", d.getStringExtra("error") == null ? "" : d.getStringExtra("error"));
        }
        call.resolve(o);
    }

    /* ---------- Move device files to the system Trash (Android 11+, with the system permission dialog) ---------- */
    static final int REQ_TRASH = 7311;
    private static PluginCall pendingTrash;

    static void onTrashResult(int resultCode) {
        PluginCall c = pendingTrash;
        pendingTrash = null;
        if (c == null) return;
        JSObject o = new JSObject();
        o.put("ok", resultCode == android.app.Activity.RESULT_OK);
        c.resolve(o);
    }

    @PluginMethod
    public void trashMedia(PluginCall call) {
        if (Build.VERSION.SDK_INT < 30) {
            call.reject("Moving device files to Trash needs Android 11 or newer.");
            return;
        }
        try {
            JSArray arr = call.getArray("items");
            List<Uri> uris = new ArrayList<Uri>();
            for (int i = 0; i < arr.length(); i++) {
                org.json.JSONObject o = arr.getJSONObject(i);
                Uri base = "audio".equals(o.optString("kind")) ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                uris.add(ContentUris.withAppendedId(base, o.getLong("id")));
            }
            if (uris.isEmpty()) {
                call.reject("Nothing to move.");
                return;
            }
            PendingIntent pi = MediaStore.createTrashRequest(getContext().getContentResolver(), uris, true);
            pendingTrash = call;
            getActivity().startIntentSenderForResult(pi.getIntentSender(), REQ_TRASH, null, 0, 0, 0);
        } catch (Exception e) {
            pendingTrash = null;
            call.reject("Could not ask Android to move the files: " + e.getMessage());
        }
    }

    /* ---------- Rename the real file (MediaStore DISPLAY_NAME). Android 11+: system write-permission dialog first. ---------- */
    static final int REQ_RENAME = 7312;
    private static PluginCall pendingRename;
    private static Uri renameUri;
    private static String renameTo;

    private static boolean doRename(android.content.Context c) {
        try {
            android.content.ContentValues v = new android.content.ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, renameTo);
            return c.getContentResolver().update(renameUri, v, null, null) > 0;
        } catch (Exception e) {
            return false;
        }
    }

    static void onRenameResult(android.content.Context c, int resultCode) {
        PluginCall call = pendingRename;
        pendingRename = null;
        if (call == null) return;
        if (resultCode != android.app.Activity.RESULT_OK) {
            call.reject("Rename was not allowed.");
            return;
        }
        if (doRename(c)) {
            JSObject o = new JSObject();
            o.put("ok", true);
            o.put("name", renameTo);
            call.resolve(o);
        } else {
            call.reject("Android refused to rename this file.");
        }
    }

    @PluginMethod
    public void renameMedia(PluginCall call) {
        try {
            Long id = call.getLong("id");
            String name = call.getString("name", "");
            if (id == null || name == null) {
                call.reject("id and name required");
                return;
            }
            name = name.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
            if (name.isEmpty() || name.startsWith(".")) {
                call.reject("Invalid file name.");
                return;
            }
            Uri base = "audio".equals(call.getString("kind", "video")) ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
            renameUri = ContentUris.withAppendedId(base, id);
            renameTo = name;
            if (Build.VERSION.SDK_INT >= 30) {
                List<Uri> uris = new ArrayList<Uri>();
                uris.add(renameUri);
                PendingIntent pi = MediaStore.createWriteRequest(getContext().getContentResolver(), uris);
                pendingRename = call;
                getActivity().startIntentSenderForResult(pi.getIntentSender(), REQ_RENAME, null, 0, 0, 0);
            } else if (doRename(getContext())) {
                JSObject o = new JSObject();
                o.put("ok", true);
                o.put("name", name);
                call.resolve(o);
            } else {
                call.reject("This Android version only lets the app that created a file rename it.");
            }
        } catch (Exception e) {
            pendingRename = null;
            call.reject("Could not rename: " + e.getMessage());
        }
    }

    /* ---------- Move real files to another folder (MediaStore RELATIVE_PATH, Android 10+). Android 11+: system permission dialog. ---------- */
    static final int REQ_MOVE = 7313;
    private static PluginCall pendingMove;
    private static List<Uri> moveUris;
    private static String moveTo;

    private static int doMove(android.content.Context c) {
        int n = 0;
        for (Uri u : moveUris) {
            try {
                android.content.ContentValues v = new android.content.ContentValues();
                v.put(MediaStore.MediaColumns.RELATIVE_PATH, moveTo);
                if (c.getContentResolver().update(u, v, null, null) > 0) n++;
            } catch (Exception ignored) {
                // this file could not be moved
            }
        }
        return n;
    }

    static void onMoveResult(android.content.Context c, int resultCode) {
        PluginCall call = pendingMove;
        pendingMove = null;
        if (call == null) return;
        if (resultCode != android.app.Activity.RESULT_OK) {
            call.reject("Move was not allowed.");
            return;
        }
        JSObject o = new JSObject();
        o.put("moved", doMove(c));
        call.resolve(o);
    }

    @PluginMethod
    public void moveMedia(PluginCall call) {
        try {
            if (Build.VERSION.SDK_INT < 29) {
                call.reject("Moving files needs Android 10 or newer.");
                return;
            }
            String to = call.getString("to", "");
            JSArray arr = call.getArray("items");
            if (to == null || arr == null || arr.length() == 0) {
                call.reject("items and destination required");
                return;
            }
            to = to.replace('\\', '/').trim();
            while (to.startsWith("/")) to = to.substring(1);
            if (!to.endsWith("/")) to = to + "/";
            if (to.contains("..") || to.contains("//") || !to.matches("[^:*?\"<>|]+")) {
                call.reject("Invalid folder name.");
                return;
            }
            boolean audio = false;
            List<Uri> uris = new ArrayList<Uri>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.getJSONObject(i);
                boolean a = "audio".equals(it.optString("kind", "video"));
                audio = a;
                Uri base = a ? MediaStore.Audio.Media.EXTERNAL_CONTENT_URI : MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                uris.add(ContentUris.withAppendedId(base, it.getLong("id")));
            }
            String[] roots = audio ? new String[]{"Music/", "Download/", "Podcasts/", "Audiobooks/"} : new String[]{"Movies/", "DCIM/", "Download/"};
            boolean ok = false;
            for (String r : roots) if (to.startsWith(r)) ok = true;
            if (!ok) {
                call.reject("Android only allows " + (audio ? "Music, Download, Podcasts or Audiobooks" : "Movies, DCIM or Download") + " for these files.");
                return;
            }
            moveUris = uris;
            moveTo = to;
            if (Build.VERSION.SDK_INT >= 30) {
                PendingIntent pi = MediaStore.createWriteRequest(getContext().getContentResolver(), uris);
                pendingMove = call;
                getActivity().startIntentSenderForResult(pi.getIntentSender(), REQ_MOVE, null, 0, 0, 0);
            } else {
                int n = doMove(getContext());
                if (n == 0) {
                    call.reject("Android refused to move these files (they belong to another app).");
                } else {
                    JSObject o = new JSObject();
                    o.put("moved", n);
                    call.resolve(o);
                }
            }
        } catch (Exception e) {
            pendingMove = null;
            call.reject("Could not move: " + e.getMessage());
        }
    }

    @PluginMethod
    public void immersive(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        final android.app.Activity act = getActivity();
        act.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    Window w = act.getWindow();
                    if (Build.VERSION.SDK_INT >= 28) {
                        w.getAttributes().layoutInDisplayCutoutMode = on
                            ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                            : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_DEFAULT;
                    }
                    WindowCompat.setDecorFitsSystemWindows(w, !on);
                    WindowInsetsControllerCompat c = new WindowInsetsControllerCompat(w, w.getDecorView());
                    if (on) {
                        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                        c.hide(WindowInsetsCompat.Type.systemBars());
                    } else {
                        c.show(WindowInsetsCompat.Type.systemBars());
                    }
                } catch (Exception ignored) {
                    // fall back to the JS status-bar plugin
                }
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void pipSupported(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ok", Build.VERSION.SDK_INT >= 26 && getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE));
        call.resolve(r);
    }

    @PluginMethod
    public void setAutoPip(PluginCall call) {
        autoPip = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        pipW = call.getInt("w", 16);
        pipH = call.getInt("h", 9);
        pipPlaying = Boolean.TRUE.equals(call.getBoolean("playing", true));
        if (Build.VERSION.SDK_INT >= 26 && getActivity() != null) {
            getActivity().runOnUiThread(() -> {
                try { getActivity().setPictureInPictureParams(pipParams(getActivity())); } catch (Exception ignored) { /* not allowed right now */ }
            });
        }
        call.resolve();
    }

    @PluginMethod
    public void enterPip(PluginCall call) {
        if (Build.VERSION.SDK_INT < 26) {
            call.reject("Picture-in-Picture needs Android 8 or newer");
            return;
        }
        pipW = call.getInt("w", 16);
        pipH = call.getInt("h", 9);
        try {
            boolean ok = getActivity().enterPictureInPictureMode(pipParams(getActivity()));
            if (ok) call.resolve();
            else call.reject("Android refused Picture-in-Picture");
        } catch (Exception e) {
            call.reject("Picture-in-Picture failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void startBackground(PluginCall call) {
        try {
            Intent i = new Intent(getContext(), HccPlaybackService.class);
            i.putExtra("title", call.getString("title", "Playing"));
            if (Build.VERSION.SDK_INT >= 26) getContext().startForegroundService(i);
            else getContext().startService(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not start background playback: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopBackground(PluginCall call) {
        getContext().stopService(new Intent(getContext(), HccPlaybackService.class));
        call.resolve();
    }

    @PluginMethod
    public void ping(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ok", true);
        call.resolve(r);
    }

    @PluginMethod
    public void permissionState(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", granted());
        call.resolve(r);
    }

    @PluginMethod
    public void requestAccess(PluginCall call) {
        if (granted()) {
            permissionState(call);
            return;
        }
        requestPermissionForAliases(aliases(), call, "accessCallback");
    }

    @PermissionCallback
    private void accessCallback(PluginCall call) {
        permissionState(call);
    }

    @PluginMethod
    public void scan(PluginCall call) {
        if (!granted()) {
            call.reject("Media permission not granted");
            return;
        }
        try {
            JSArray items = new JSArray();
            ContentResolver cr = getContext().getContentResolver();
            queryVideo(cr, items);
            queryAudio(cr, items);
            JSObject r = new JSObject();
            r.put("items", items);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Scan failed: " + e.getMessage());
        }
    }

    private static String folderOf(Cursor c, int relIdx, int dataIdx) {
        String f = "";
        if (relIdx >= 0 && !c.isNull(relIdx)) {
            f = c.getString(relIdx);
        } else if (dataIdx >= 0 && !c.isNull(dataIdx)) {
            String d = c.getString(dataIdx);
            int i = d.lastIndexOf('/');
            f = i > 0 ? d.substring(0, i) : d;
            int s = f.indexOf("/0/");
            if (s >= 0) f = f.substring(s + 3);
        }
        while (f.endsWith("/")) f = f.substring(0, f.length() - 1);
        return f;
    }

    @SuppressWarnings("deprecation")
    private void queryVideo(ContentResolver cr, JSArray out) throws JSONException {
        String rel = Build.VERSION.SDK_INT >= 29 ? MediaStore.MediaColumns.RELATIVE_PATH : MediaStore.MediaColumns.DATA;
        String[] proj = {
            MediaStore.Video.Media._ID, MediaStore.Video.Media.DISPLAY_NAME, MediaStore.Video.Media.SIZE,
            MediaStore.Video.Media.DURATION, MediaStore.Video.Media.WIDTH, MediaStore.Video.Media.HEIGHT,
            MediaStore.Video.Media.DATE_MODIFIED, MediaStore.Video.Media.DATE_ADDED, MediaStore.Video.Media.MIME_TYPE, rel
        };
        try (Cursor c = cr.query(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, proj, null, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                JSObject o = new JSObject();
                o.put("id", c.getLong(0));
                o.put("kind", "video");
                o.put("name", c.getString(1));
                o.put("size", c.getLong(2));
                o.put("duration", c.getLong(3));
                o.put("width", c.getInt(4));
                o.put("height", c.getInt(5));
                o.put("modified", c.getLong(6) * 1000L);
                o.put("added", c.getLong(7) * 1000L);
                o.put("mime", c.isNull(8) ? "video/mp4" : c.getString(8));
                o.put("folder", folderOf(c, 9, 9));
                out.put(o);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void queryAudio(ContentResolver cr, JSArray out) throws JSONException {
        String rel = Build.VERSION.SDK_INT >= 29 ? MediaStore.MediaColumns.RELATIVE_PATH : MediaStore.MediaColumns.DATA;
        String[] proj = {
            MediaStore.Audio.Media._ID, MediaStore.Audio.Media.DISPLAY_NAME, MediaStore.Audio.Media.SIZE,
            MediaStore.Audio.Media.DURATION, MediaStore.Audio.Media.DATE_MODIFIED, MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.MIME_TYPE, rel
        };
        String sel = MediaStore.Audio.Media.IS_RINGTONE + "=0 AND " + MediaStore.Audio.Media.IS_NOTIFICATION + "=0 AND "
            + MediaStore.Audio.Media.IS_ALARM + "=0";
        try (Cursor c = cr.query(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, proj, sel, null, null)) {
            if (c == null) return;
            while (c.moveToNext()) {
                JSObject o = new JSObject();
                o.put("id", c.getLong(0));
                o.put("kind", "audio");
                o.put("name", c.getString(1));
                o.put("size", c.getLong(2));
                o.put("duration", c.getLong(3));
                o.put("width", 0);
                o.put("height", 0);
                o.put("modified", c.getLong(4) * 1000L);
                o.put("added", c.getLong(5) * 1000L);
                o.put("mime", c.isNull(6) ? "audio/mpeg" : c.getString(6));
                o.put("folder", folderOf(c, 7, 7));
                out.put(o);
            }
        }
    }

    /** Fallback thumbnail: a frame at ~10% of the video (skips black intros), scaled to the card size. */
    private Bitmap frameAt(Uri uri, int size) {
        return frameAtStatic(getContext(), uri, size);
    }

    static Bitmap frameAtStatic(android.content.Context ctx, Uri uri, int size) {
        android.media.MediaMetadataRetriever mmr = new android.media.MediaMetadataRetriever();
        try {
            mmr.setDataSource(ctx, uri);
            String d = mmr.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION);
            long durMs = d == null ? 0L : Long.parseLong(d);
            long atUs = Math.max(0L, durMs * 100L); // 10% of the duration, in microseconds
            Bitmap f = mmr.getFrameAtTime(atUs, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            if (f == null) f = mmr.getFrameAtTime(-1);
            if (f == null) return null;
            int w = size;
            int h = Math.max(1, Math.round(f.getHeight() * (w / (float) f.getWidth())));
            return Bitmap.createScaledBitmap(f, w, h, true);
        } catch (Exception e) {
            return null;
        } finally {
            try { mmr.release(); } catch (Exception ignored) { /* nothing to release */ }
        }
    }

    @SuppressWarnings("deprecation")
    @PluginMethod
    public void thumb(PluginCall call) {
        if (!granted()) {
            call.reject("Media permission not granted");
            return;
        }
        Long id = call.getLong("id");
        int size = call.getInt("size", 320);
        if (id == null) {
            call.reject("id required");
            return;
        }
        Bitmap bmp = null;
        Uri uri = ContentUris.withAppendedId(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id);
        try {
            ContentResolver cr = getContext().getContentResolver();
            if (Build.VERSION.SDK_INT >= 29) {
                bmp = cr.loadThumbnail(uri, new Size(size, size * 9 / 16), null);
            } else {
                bmp = MediaStore.Video.Thumbnails.getThumbnail(cr, id, MediaStore.Video.Thumbnails.MINI_KIND, null);
            }
        } catch (Exception ignored) {
            bmp = null; // system thumbnail missing: decode a frame ourselves below
        }
        if (bmp == null) bmp = frameAt(uri, size);
        try {
            JSObject r = new JSObject();
            if (bmp == null) {
                r.put("data", "");
            } else {
                ByteArrayOutputStream bos = new ByteArrayOutputStream();
                bmp.compress(Bitmap.CompressFormat.JPEG, 72, bos);
                r.put("data", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
            }
            call.resolve(r);
        } catch (Exception e) {
            JSObject r = new JSObject();
            r.put("data", "");
            call.resolve(r);
        }
    }
}
