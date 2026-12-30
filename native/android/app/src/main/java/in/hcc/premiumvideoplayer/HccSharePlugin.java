package in.hcc.premiumvideoplayer;

import android.content.ClipData;
import android.content.ContentUris;
import android.content.Intent;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.InvocationTargetException;
import java.util.ArrayList;
import java.util.UUID;
import org.json.JSONObject;

/**
 * Android's share sheet (Quick Share, WhatsApp, Telegram, Bluetooth, e-mail ...) for library files and stream links.
 * Phone files are shared by their MediaStore address. Files that exist only inside the app are first written to
 * cache/share/ (removed after 6 hours) and offered through the app's FileProvider.
 * Vault files are decrypted into cache/share/private/, and only when the person asks: those copies are removed after
 * 30 minutes and at the next app start. The Vault code is reached by reflection, so this plugin builds without it.
 */
@CapacitorPlugin(name = "HccShare")
public class HccSharePlugin extends Plugin {

    private static final int MAX_ITEMS = 100;
    private static final long KEEP_MS = 6L * 60 * 60 * 1000;
    private static final String ID = "[0-9a-f-]{36}";
    private static final String PRIVATE = "private"; // readable copies of Vault files
    private static final long PRIVATE_KEEP_MS = 30L * 60 * 1000;
    private static final long FREE_MARGIN = 200L * 1024 * 1024;
    private static final String VAULT_CRYPTO = "in.hcc.premiumvideoplayer.HccVaultCrypto";
    private volatile boolean stopCopy = false;

    private File root() {
        return new File(getContext().getCacheDir(), "share");
    }

    private File privateRoot() {
        return new File(root(), PRIVATE);
    }

    @Override
    public void load() {
        delete(privateRoot()); // a new start of the app: no readable Vault copy is kept
        cleanOld();
    }

    private void cleanOld() {
        clean(root(), KEEP_MS);
        clean(privateRoot(), PRIVATE_KEEP_MS);
    }

    private static void clean(File base, long keepMs) {
        File[] dirs = base.listFiles();
        if (dirs == null) return;
        long limit = System.currentTimeMillis() - keepMs;
        for (File d : dirs) if (d.lastModified() < limit && !d.getName().equals(PRIVATE)) delete(d);
    }

    /** A new, empty folder for one file. Vault copies go to their own place with their own short lifetime. */
    private File newFolder(boolean vault) {
        final File dir = new File(vault ? privateRoot() : root(), UUID.randomUUID().toString());
        if (!dir.mkdirs()) return null;
        if (vault) new Handler(Looper.getMainLooper()).postDelayed(() -> delete(dir), PRIVATE_KEEP_MS);
        return dir;
    }

    private static void delete(File f) {
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) delete(k);
        f.delete();
    }

    /** A file name the receiving app will see: no path characters, at most 200 bytes (Hindi letters take 3 each), extension kept. */
    static String safeName(String name) {
        String s = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (s.isEmpty() || s.equals(".") || s.equals("..")) return "file";
        try {
            while (s.getBytes("UTF-8").length > 200) {
                int dot = s.lastIndexOf('.');
                int end = dot > 0 ? dot : s.length();
                int cut = s.offsetByCodePoints(end, -1);
                s = s.substring(0, cut) + s.substring(end);
            }
        } catch (java.io.UnsupportedEncodingException e) {
            return "file";
        }
        return s;
    }

    /** One piece of an app-only file. The first piece (empty id) starts a new folder, later pieces append to it. */
    @PluginMethod
    public void shareStage(PluginCall call) {
        try {
            String id = call.getString("id", "");
            boolean vault = Boolean.TRUE.equals(call.getBoolean("vault", false));
            if (id.isEmpty()) {
                cleanOld();
                File dir = newFolder(vault);
                if (dir == null) {
                    call.reject("Could not prepare the file (is the storage full?)");
                    return;
                }
                id = dir.getName();
            } else if (!id.matches(ID)) {
                call.reject("Bad id");
                return;
            }
            File f = new File(new File(vault ? privateRoot() : root(), id), safeName(call.getString("name", "file")));
            try (FileOutputStream out = new FileOutputStream(f, true)) {
                out.write(Base64.decode(call.getString("data", ""), Base64.DEFAULT));
            }
            JSObject r = new JSObject();
            r.put("id", id);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Could not prepare the file: " + e.getMessage());
        }
    }

    private static String why(Throwable t) {
        Throwable c = t instanceof InvocationTargetException && t.getCause() != null ? t.getCause() : t;
        return c.getMessage() != null ? c.getMessage() : c.getClass().getSimpleName();
    }

    /** Makes a readable copy of one Vault file for sharing. Encrypted files need the Vault to be open (the key is in memory). */
    @PluginMethod
    public void shareStageVault(final PluginCall call) {
        final String file = call.getString("file", "");
        final String name = call.getString("name", "file");
        if (!file.matches("[A-Za-z0-9._-]{1,200}") || file.startsWith(".")) {
            call.reject("Bad file name");
            return;
        }
        stopCopy = false;
        // its own thread: a large video takes a while, and shareCancel must still get through
        new Thread(() -> stageVault(call, file, name)).start();
    }

    private void stageVault(PluginCall call, String file, String name) {
        File dir = null;
        InputStream in = null;
        try {
            File src;
            long size;
            if (file.endsWith(".hcv")) {
                Class<?> vault = Class.forName(VAULT_CRYPTO);
                src = (File) vault.getMethod("fileFor", String.class).invoke(null, file);
                if (!src.isFile()) throw new IOException("The file is missing from the Vault");
                size = (Long) vault.getMethod("plainLength", File.class).invoke(null, src);
                in = (InputStream) vault.getMethod("open", File.class, long.class, long.class).invoke(null, src, 0L, -1L);
            } else {
                src = new File(new File(getContext().getFilesDir(), "vault"), file);
                if (!src.isFile()) throw new IOException("The file is missing from the Vault");
                size = src.length();
                in = new FileInputStream(src);
            }
            cleanOld();
            if (getContext().getCacheDir().getUsableSpace() < size + FREE_MARGIN) throw new IOException("Not enough free space to prepare this file");
            dir = newFolder(true);
            if (dir == null) throw new IOException("Could not prepare the file");
            long done = 0;
            long told = 0;
            try (FileOutputStream out = new FileOutputStream(new File(dir, safeName(name)))) {
                byte[] buf = new byte[256 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    if (stopCopy) throw new IOException("Cancelled");
                    out.write(buf, 0, n);
                    done += n;
                    if (done - told >= 4L * 1024 * 1024) {
                        told = done;
                        JSObject p = new JSObject();
                        p.put("done", done);
                        p.put("total", size);
                        notifyListeners("shareProgress", p);
                    }
                }
            }
            if (done != size) throw new IOException("The file could not be read completely");
            JSObject r = new JSObject();
            r.put("id", dir.getName());
            call.resolve(r);
        } catch (Throwable t) {
            if (dir != null) delete(dir);
            call.reject("Could not prepare the file: " + why(t));
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (IOException ignored) {
                    // nothing left to do
                }
            }
        }
    }

    @PluginMethod
    public void shareCancel(PluginCall call) {
        stopCopy = true;
        call.resolve();
    }

    /** Removes readable Vault copies that will not be shared after all (cancelled, or the Vault locked meanwhile). */
    @PluginMethod
    public void shareDrop(PluginCall call) {
        try {
            JSArray ids = call.getArray("ids");
            for (int n = 0; ids != null && n < ids.length(); n++) {
                String id = ids.getString(n);
                if (id.matches(ID)) delete(new File(privateRoot(), id));
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not remove the temporary copy");
        }
    }

    private static Uri baseFor(String kind) {
        if ("audio".equals(kind)) return MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        if ("image".equals(kind)) return MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        return MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
    }

    @PluginMethod
    public void shareSend(PluginCall call) {
        try {
            JSArray items = call.getArray("items");
            if (items == null || items.length() == 0) {
                call.reject("Nothing to share");
                return;
            }
            ArrayList<Uri> uris = new ArrayList<>();
            for (int n = 0; n < items.length() && n < MAX_ITEMS; n++) {
                JSONObject o = items.getJSONObject(n);
                String staged = o.optString("staged", "");
                if (!staged.isEmpty()) {
                    if (!staged.matches(ID)) continue;
                    File[] f = new File(o.optBoolean("vault", false) ? privateRoot() : root(), staged).listFiles();
                    if (f != null && f.length > 0) uris.add(FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".hccupdate", f[0]));
                } else {
                    long id = o.optLong("id", -1);
                    if (id >= 0) uris.add(ContentUris.withAppendedId(baseFor(o.optString("kind", "video")), id));
                }
            }
            if (uris.isEmpty()) {
                call.reject("The files could not be opened for sharing");
                return;
            }
            Intent i = new Intent(uris.size() == 1 ? Intent.ACTION_SEND : Intent.ACTION_SEND_MULTIPLE);
            if (uris.size() == 1) i.putExtra(Intent.EXTRA_STREAM, uris.get(0));
            else i.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            i.setType(call.getString("mime", "*/*"));
            // the read permission travels with the clip data, for every file
            ClipData clip = ClipData.newRawUri("", uris.get(0));
            for (int n = 1; n < uris.size(); n++) clip.addItem(new ClipData.Item(uris.get(n)));
            i.setClipData(clip);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            open(i, call.getString("title", "Share"));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not share: " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareText(PluginCall call) {
        try {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, call.getString("text", ""));
            open(i, call.getString("title", "Share"));
            call.resolve();
        } catch (Exception e) {
            call.reject("Could not share: " + e.getMessage());
        }
    }

    private void open(Intent send, String title) {
        Intent chooser = Intent.createChooser(send, title);
        // NO_USER_ACTION: opening the share sheet must not push a playing video into picture-in-picture
        chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        getContext().startActivity(chooser);
    }
}
