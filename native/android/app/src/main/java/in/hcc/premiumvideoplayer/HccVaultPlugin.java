package in.hcc.premiumvideoplayer;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

/**
 * Vault storage. Moves a device file into the app's private folder (files/vault, invisible to the Gallery and to other apps)
 * and back. Three separate steps so nothing is lost if one of them is refused or interrupted:
 * 1) vaultCopyIn copies and verifies the bytes, 2) vaultDeleteOriginals asks Android (system dialog) to delete the originals,
 * 3) vaultCopyOut puts the file back into the Gallery when it leaves the Vault.
 * This class is optional: MainActivity registers it by reflection, so a build without this file still works.
 */
@CapacitorPlugin(name = "HccVault")
public class HccVaultPlugin extends Plugin {
    public static final int REQ_DELETE = 7320;
    private static PluginCall pendingDelete;
    private static volatile boolean busy = false;
    /** What happened to the last system delete request; shown in the Vault's Storage check. */
    private static volatile String lastDelete = "no request yet";

    private static String now() {
        return new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(new java.util.Date());
    }

    static File vaultDir(android.content.Context c) {
        File d = new File(c.getFilesDir(), "vault");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private static Uri baseFor(String kind) {
        if ("audio".equals(kind)) return MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        if ("image".equals(kind)) return MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        return MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
    }

    /** Letters, digits, dot, dash and underscore only, so the name can never point outside the vault folder. */
    private static String safeName(String name) {
        String n = name == null ? "file" : name.replaceAll("[^A-Za-z0-9._-]", "_");
        if (n.length() > 120) n = n.substring(n.length() - 120);
        return n;
    }

    private static boolean validFile(String f) {
        return f != null && f.matches("[A-Za-z0-9._-]{1,200}") && !f.startsWith(".");
    }

    private static void closeQuiet(Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Exception ignored) {
            // nothing to do
        }
    }

    private static boolean exists(ContentResolver cr, Uri u) {
        Cursor c = null;
        try {
            c = cr.query(u, new String[]{MediaStore.MediaColumns._ID}, null, null, null);
            return c != null && c.moveToFirst();
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.close();
        }
    }

    @PluginMethod
    public void vaultFree(PluginCall call) {
        JSObject o = new JSObject();
        o.put("free", vaultDir(getContext()).getUsableSpace());
        o.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(o);
    }

    /* ---------- 1) copy device files into the vault folder ---------- */
    @PluginMethod
    public void vaultCopyIn(final PluginCall call) {
        final JSArray arr = call.getArray("items");
        if (arr == null || arr.length() == 0) {
            call.reject("items required");
            return;
        }
        if (busy) {
            call.reject("Another Vault job is still running.");
            return;
        }
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    copyIn(call, arr);
                } catch (Throwable t) {
                    call.reject("Could not copy into the Vault: " + t.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private void copyIn(PluginCall call, JSArray arr) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        File dir = vaultDir(getContext());
        long need = 0;
        for (int i = 0; i < arr.length(); i++) need += arr.getJSONObject(i).optLong("size", 0);
        if (dir.getUsableSpace() < need + 200L * 1024L * 1024L) {
            call.reject("Not enough free space on the phone: about " + (need / 1048576L) + " MB are needed plus 200 MB spare.");
            return;
        }
        JSArray done = new JSArray();
        JSArray failed = new JSArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject it = arr.getJSONObject(i);
            String kind = it.optString("kind", "video");
            long id = it.getLong("id");
            String key = it.optString("key", "");
            String name = it.optString("name", "file");
            JSObject prog = new JSObject();
            prog.put("done", i);
            prog.put("total", arr.length());
            prog.put("name", name);
            notifyListeners("vaultProgress", prog);
            Uri src = ContentUris.withAppendedId(baseFor(kind), id);
            File dst = new File(dir, kind + "-" + id + "-" + safeName(name));
            long n = copyUri(cr, src, dst);
            if (n < 0) {
                dst.delete();
                failed.put(key);
                continue;
            }
            JSObject r = new JSObject();
            r.put("key", key);
            r.put("file", dst.getName());
            r.put("path", dst.getAbsolutePath());
            r.put("size", n);
            done.put(r);
        }
        JSObject out = new JSObject();
        out.put("items", done);
        out.put("failed", failed);
        call.resolve(out);
    }

    /** Copies the whole file and checks the byte count against the source. Returns the size, or -1 on any problem. */
    private static long copyUri(ContentResolver cr, Uri src, File dst) {
        ParcelFileDescriptor pfd = null;
        FileInputStream in = null;
        FileOutputStream out = null;
        try {
            pfd = cr.openFileDescriptor(src, "r");
            if (pfd == null) return -1;
            long total = pfd.getStatSize();
            in = new FileInputStream(pfd.getFileDescriptor());
            out = new FileOutputStream(dst);
            byte[] buf = new byte[256 * 1024];
            long n = 0;
            int r;
            while ((r = in.read(buf)) > 0) {
                out.write(buf, 0, r);
                n += r;
            }
            out.flush();
            out.getFD().sync();
            if (total >= 0 && n != total) return -1;
            return n;
        } catch (Exception e) {
            return -1;
        } finally {
            closeQuiet(in);
            closeQuiet(out);
            closeQuiet(pfd);
        }
    }

    /* ---------- 2) ask Android to delete the originals (system dialog, Android 11+) ---------- */
    @PluginMethod
    public void vaultDeleteOriginals(PluginCall call) {
        if (Build.VERSION.SDK_INT < 30) {
            call.reject("Removing files from the Gallery needs Android 11 or newer.");
            return;
        }
        try {
            JSArray arr = call.getArray("items");
            ContentResolver cr = getContext().getContentResolver();
            List<Uri> uris = new ArrayList<Uri>();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject it = arr.getJSONObject(i);
                Uri u = ContentUris.withAppendedId(baseFor(it.optString("kind", "video")), it.getLong("id"));
                if (exists(cr, u)) uris.add(u);
            }
            if (uris.isEmpty()) {
                JSObject o = new JSObject();
                o.put("ok", true);
                o.put("already", true);
                call.resolve(o);
                return;
            }
            PendingIntent pi = MediaStore.createDeleteRequest(cr, uris);
            pendingDelete = call;
            lastDelete = "request for " + uris.size() + " file(s) sent to Android at " + now();
            getActivity().startIntentSenderForResult(pi.getIntentSender(), REQ_DELETE, null, 0, 0, 0);
        } catch (Exception e) {
            pendingDelete = null;
            call.reject("Could not ask Android to remove the originals: " + e.getMessage());
        }
    }

    /** Called (by reflection) from MainActivity.onActivityResult. */
    public static void onDeleteResult(int resultCode) {
        PluginCall c = pendingDelete;
        pendingDelete = null;
        lastDelete = "Android answered " + (resultCode == Activity.RESULT_OK ? "OK" : "refused/cancelled (code " + resultCode + ")") + " at " + now() + (c == null ? " but no call was waiting (the page was reloaded?)" : "");
        if (c == null) return;
        JSObject o = new JSObject();
        o.put("ok", resultCode == Activity.RESULT_OK);
        c.resolve(o);
    }

    /** Which of these originals are still in the Gallery (by MediaStore id), plus the state of the last delete request. */
    @PluginMethod
    public void vaultCheck(PluginCall call) {
        try {
            JSArray arr = call.getArray("items");
            ContentResolver cr = getContext().getContentResolver();
            JSArray exist = new JSArray();
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject it = arr.getJSONObject(i);
                    Uri u = ContentUris.withAppendedId(baseFor(it.optString("kind", "video")), it.getLong("id"));
                    if (exists(cr, u)) exist.put(it.getLong("id"));
                }
            }
            JSObject o = new JSObject();
            o.put("exist", exist);
            o.put("stage", lastDelete);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("Could not check the originals: " + e.getMessage());
        }
    }

    /* ---------- 3) put files back into the Gallery ---------- */
    @PluginMethod
    public void vaultCopyOut(final PluginCall call) {
        final JSArray arr = call.getArray("items");
        if (arr == null || arr.length() == 0) {
            call.reject("items required");
            return;
        }
        if (busy) {
            call.reject("Another Vault job is still running.");
            return;
        }
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    copyOut(call, arr);
                } catch (Throwable t) {
                    call.reject("Could not move out of the Vault: " + t.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private void copyOut(PluginCall call, JSArray arr) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        File dir = vaultDir(getContext());
        JSArray done = new JSArray();
        JSArray failed = new JSArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject it = arr.getJSONObject(i);
            String kind = it.optString("kind", "video");
            String key = it.optString("key", "");
            String file = it.optString("file", "");
            String name = it.optString("name", "file");
            String mime = it.optString("mime", "");
            String rel = it.optString("rel", "");
            long origId = it.optLong("origId", 0);
            JSObject prog = new JSObject();
            prog.put("done", i);
            prog.put("total", arr.length());
            prog.put("name", name);
            notifyListeners("vaultProgress", prog);
            if (!validFile(file)) {
                failed.put(key);
                continue;
            }
            File src = new File(dir, file);
            if (!src.isFile()) {
                failed.put(key);
                continue;
            }
            JSObject r = new JSObject();
            r.put("key", key);
            // the original is still in the Gallery (its deletion was refused or never asked): just drop the vault copy
            if (origId > 0 && exists(cr, ContentUris.withAppendedId(baseFor(kind), origId))) {
                src.delete();
                r.put("newId", origId);
                r.put("folder", rel);
                done.put(r);
                continue;
            }
            String used = rel;
            Uri created = insertInto(cr, kind, name, mime, used, src);
            if (created == null) {
                used = "audio".equals(kind) ? "Music/HCC Restored" : "image".equals(kind) ? "Pictures/HCC Restored" : "Movies/HCC Restored";
                created = insertInto(cr, kind, name, mime, used, src);
            }
            if (created == null) {
                failed.put(key);
                continue;
            }
            src.delete();
            r.put("newId", ContentUris.parseId(created));
            r.put("folder", used);
            done.put(r);
        }
        JSObject out = new JSObject();
        out.put("items", done);
        out.put("failed", failed);
        call.resolve(out);
    }

    /** Creates a new Gallery entry in the given folder (Android 10+: RELATIVE_PATH) and copies the vault file into it. */
    private static Uri insertInto(ContentResolver cr, String kind, String name, String mime, String rel, File src) {
        Uri u = null;
        InputStream in = null;
        OutputStream out = null;
        try {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            if (mime != null && !mime.isEmpty()) v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
            if (Build.VERSION.SDK_INT >= 29) {
                String r = rel == null ? "" : rel.trim();
                if (!r.isEmpty() && !r.endsWith("/")) r = r + "/";
                if (!r.isEmpty()) v.put(MediaStore.MediaColumns.RELATIVE_PATH, r);
                v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            }
            u = cr.insert(baseFor(kind), v);
            if (u == null) return null;
            out = cr.openOutputStream(u);
            if (out == null) {
                cr.delete(u, null, null);
                return null;
            }
            in = new FileInputStream(src);
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            out.flush();
            closeQuiet(out);
            out = null;
            if (Build.VERSION.SDK_INT >= 29) {
                ContentValues d = new ContentValues();
                d.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(u, d, null, null);
            }
            return u;
        } catch (Exception e) {
            closeQuiet(out);
            out = null;
            if (u != null) {
                try {
                    cr.delete(u, null, null);
                } catch (Exception ignored) {
                    // entry already gone
                }
            }
            return null;
        } finally {
            closeQuiet(in);
            closeQuiet(out);
        }
    }

    /* ---------- delete vault files for good ---------- */
    @PluginMethod
    public void vaultRemove(PluginCall call) {
        try {
            JSArray arr = call.getArray("files");
            File dir = vaultDir(getContext());
            int n = 0;
            if (arr != null) {
                for (int i = 0; i < arr.length(); i++) {
                    String f = arr.getString(i);
                    if (validFile(f) && new File(dir, f).delete()) n++;
                }
            }
            JSObject o = new JSObject();
            o.put("removed", n);
            call.resolve(o);
        } catch (Exception e) {
            call.reject("Could not delete: " + e.getMessage());
        }
    }
}
