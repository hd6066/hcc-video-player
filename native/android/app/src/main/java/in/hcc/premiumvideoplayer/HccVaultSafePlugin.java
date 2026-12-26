package in.hcc.premiumvideoplayer;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import org.json.JSONObject;

/**
 * "Safe storage": the encrypted Vault in /storage/emulated/0/.HCC_Vault (survives uninstall). Optional and separate from HccVaultPlugin,
 * so a problem in this file can never take the older Vault code or the native player with it. MainActivity registers it by reflection.
 */
@CapacitorPlugin(name = "HccVaultSafe")
public class HccVaultSafePlugin extends Plugin {
    private static volatile boolean busy = false;

    private static Uri baseFor(String kind) {
        if ("audio".equals(kind)) return MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
        if ("image".equals(kind)) return MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
        return MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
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

    private static boolean classThere(String n) {
        try {
            Class.forName(n);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    private static void reject(PluginCall call, String m) {
        call.reject(m);
    }

    /* ---------- permission and status ---------- */

    @PluginMethod
    public void vaultAccess(PluginCall call) {
        JSObject o = new JSObject();
        boolean g = HccVaultCrypto.hasAccess();
        o.put("granted", g);
        o.put("sdk", Build.VERSION.SDK_INT);
        o.put("root", HccVaultCrypto.root().getAbsolutePath());
        o.put("hasKeys", g && HccVaultCrypto.hasKeys());
        o.put("files", g ? HccVaultCrypto.fileCount() : 0);
        o.put("free", g ? HccVaultCrypto.freeSpace() : 0);
        o.put("player", classThere("in.hcc.premiumvideoplayer.HccVaultDataFactory"));
        o.put("serve", classThere("in.hcc.premiumvideoplayer.HccVaultServe"));
        o.put("unlocked1", HccVaultCrypto.unlocked(1));
        o.put("unlocked2", HccVaultCrypto.unlocked(2));
        call.resolve(o);
    }

    /** Opens Android's "All files access" page for this app. */
    @PluginMethod
    public void vaultRequestAccess(PluginCall call) {
        if (Build.VERSION.SDK_INT < 30) {
            reject(call, "All files access needs Android 11 or newer.");
            return;
        }
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + getContext().getPackageName()));
            getActivity().startActivity(i);
        } catch (Exception e) {
            try {
                getActivity().startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
            } catch (Exception e2) {
                reject(call, "Could not open the All files access page: " + e2.getMessage());
                return;
            }
        }
        JSObject o = new JSObject();
        o.put("opened", true);
        call.resolve(o);
    }

    /* ---------- keys ---------- */

    @PluginMethod
    public void vaultUnlock(PluginCall call) {
        try {
            if (!HccVaultCrypto.hasAccess()) {
                reject(call, "All files access is not allowed for this app.");
                return;
            }
            String pin = call.getString("pin");
            Integer section = call.getInt("section");
            Boolean create = call.getBoolean("create", true);
            JSObject o = new JSObject();
            if (section == null) {
                int r = HccVaultCrypto.unlockAny(pin == null ? "" : pin);
                o.put("ok", r > 0);
                o.put("section", Math.max(r, 0));
                o.put("reason", r > 0 ? "ok" : r == 0 ? "badpin" : "nokeys");
            } else {
                String r = HccVaultCrypto.unlock(section.intValue(), pin == null ? "" : pin, create == null || create.booleanValue());
                o.put("ok", "ok".equals(r) || "created".equals(r));
                o.put("created", "created".equals(r));
                o.put("section", section.intValue());
                o.put("reason", r);
            }
            call.resolve(o);
        } catch (Exception e) {
            reject(call, "Could not open the Vault key: " + e.getMessage());
        }
    }

    @PluginMethod
    public void vaultLock(PluginCall call) {
        boolean done = HccVaultCrypto.lock();
        JSObject o = new JSObject();
        o.put("ok", true);
        o.put("pending", !done);
        call.resolve(o);
    }

    @PluginMethod
    public void vaultRewrap(PluginCall call) {
        try {
            if (!HccVaultCrypto.hasAccess()) {
                reject(call, "All files access is not allowed for this app.");
                return;
            }
            Integer section = call.getInt("section");
            String r = HccVaultCrypto.rewrap(section == null ? 1 : section.intValue(), call.getString("oldPin"), call.getString("newPin"));
            JSObject o = new JSObject();
            o.put("ok", "ok".equals(r));
            o.put("reason", r);
            call.resolve(o);
        } catch (Exception e) {
            reject(call, "Could not change the Vault key: " + e.getMessage());
        }
    }

    @PluginMethod
    public void vaultMerge2(PluginCall call) {
        try {
            if (!HccVaultCrypto.hasAccess()) {
                reject(call, "All files access is not allowed for this app.");
                return;
            }
            String r = HccVaultCrypto.merge2(call.getString("pin2"));
            JSObject o = new JSObject();
            o.put("ok", "ok".equals(r));
            o.put("reason", r);
            call.resolve(o);
        } catch (Exception e) {
            reject(call, "Could not merge the second section: " + e.getMessage());
        }
    }

    @PluginMethod
    public void vaultReset(PluginCall call) {
        String r = HccVaultCrypto.hasAccess() ? HccVaultCrypto.reset() : "noaccess";
        JSObject o = new JSObject();
        o.put("ok", "ok".equals(r));
        o.put("reason", r);
        call.resolve(o);
    }

    /* ---------- copy device files in (encrypting them) ---------- */

    @PluginMethod
    public void safeCopyIn(final PluginCall call) {
        final JSArray arr = call.getArray("items");
        final Integer sec = call.getInt("section");
        if (arr == null || arr.length() == 0 || sec == null) {
            reject(call, "items and section required");
            return;
        }
        if (busy) {
            reject(call, "Another Vault job is still running.");
            return;
        }
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    copyIn(call, arr, sec.intValue());
                } catch (Throwable t) {
                    reject(call, "Could not copy into the Vault: " + t.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private void copyIn(PluginCall call, JSArray arr, int section) throws Exception {
        if (!HccVaultCrypto.hasAccess()) {
            reject(call, "All files access is not allowed for this app.");
            return;
        }
        if (!HccVaultCrypto.unlocked(section)) {
            reject(call, "The Vault is locked. Open it with your PIN first.");
            return;
        }
        File root = HccVaultCrypto.ensureRoot();
        ContentResolver cr = getContext().getContentResolver();
        long need = 0;
        for (int i = 0; i < arr.length(); i++) need += arr.getJSONObject(i).optLong("size", 0);
        if (HccVaultCrypto.freeSpace() < need + 200L * 1024L * 1024L) {
            reject(call, "Not enough free space on the phone: about " + (need / 1048576L) + " MB are needed plus 200 MB spare.");
            return;
        }
        int kid = HccVaultCrypto.writeKid(section);
        JSArray done = new JSArray();
        JSArray failed = new JSArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject it = arr.getJSONObject(i);
            String kind = it.optString("kind", "video");
            long id = it.getLong("id");
            String key = it.optString("key", "");
            String name = it.optString("name", "file");
            String meta = it.optString("meta", "");
            JSObject prog = new JSObject();
            prog.put("done", i);
            prog.put("total", arr.length());
            prog.put("name", name);
            notifyListeners("vaultProgress", prog);
            Uri src = ContentUris.withAppendedId(baseFor(kind), id);
            File dst = new File(root, HccVaultCrypto.newName());
            long n = encryptUri(cr, src, dst, kid, HccVaultCrypto.kindCode(kind), HccVaultCrypto.cleanExt(name));
            if (n < 0) {
                dst.delete();
                failed.put(key);
                continue;
            }
            boolean metaOk = false;
            if (!meta.isEmpty()) {
                try {
                    HccVaultCrypto.writeMeta(dst, meta);
                    metaOk = true;
                } catch (Exception ignored) {
                    metaOk = false;
                }
            }
            JSObject r = new JSObject();
            r.put("key", key);
            r.put("file", dst.getName());
            r.put("size", n);
            r.put("meta", metaOk);
            done.put(r);
        }
        JSObject out = new JSObject();
        out.put("items", done);
        out.put("failed", failed);
        call.resolve(out);
    }

    /** Reads the MediaStore file, encrypts it into dst and checks the byte count. Returns the size or -1. */
    private static long encryptUri(ContentResolver cr, Uri src, File dst, int kid, int kind, String ext) {
        ParcelFileDescriptor pfd = null;
        FileInputStream in = null;
        try {
            pfd = cr.openFileDescriptor(src, "r");
            if (pfd == null) return -1;
            long total = pfd.getStatSize();
            in = new FileInputStream(pfd.getFileDescriptor());
            long n = HccVaultCrypto.encryptStream(in, dst, kid, kind, ext);
            if (total >= 0 && n != total) return -1;
            return n;
        } catch (Exception e) {
            return -1;
        } finally {
            closeQuiet(in);
            closeQuiet(pfd);
        }
    }

    /* ---------- move older plain Vault files (app-private folder) into the encrypted folder ---------- */

    @PluginMethod
    public void safeMigrate(final PluginCall call) {
        final JSArray arr = call.getArray("items");
        final Integer sec = call.getInt("section");
        if (arr == null || arr.length() == 0 || sec == null) {
            reject(call, "items and section required");
            return;
        }
        if (busy) {
            reject(call, "Another Vault job is still running.");
            return;
        }
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    migrate(call, arr, sec.intValue());
                } catch (Throwable t) {
                    reject(call, "Could not encrypt the older files: " + t.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private void migrate(PluginCall call, JSArray arr, int section) throws Exception {
        if (!HccVaultCrypto.hasAccess() || !HccVaultCrypto.unlocked(section)) {
            reject(call, "Safe storage is not ready: allow All files access and open the Vault with your PIN.");
            return;
        }
        File root = HccVaultCrypto.ensureRoot();
        File old = new File(getContext().getFilesDir(), "vault");
        int kid = HccVaultCrypto.writeKid(section);
        JSArray done = new JSArray();
        JSArray failed = new JSArray();
        for (int i = 0; i < arr.length(); i++) {
            JSONObject it = arr.getJSONObject(i);
            String key = it.optString("key", "");
            String file = it.optString("file", "");
            String kind = it.optString("kind", "video");
            String name = it.optString("name", file);
            String meta = it.optString("meta", "");
            JSObject prog = new JSObject();
            prog.put("done", i);
            prog.put("total", arr.length());
            prog.put("name", name);
            notifyListeners("vaultProgress", prog);
            if (!HccVaultCrypto.validName(file) || HccVaultCrypto.isEnc(file)) {
                failed.put(key);
                continue;
            }
            File src = new File(old, file);
            if (!src.isFile()) {
                failed.put(key);
                continue;
            }
            File dst = new File(root, HccVaultCrypto.newName());
            FileInputStream in = null;
            long n = -1;
            try {
                in = new FileInputStream(src);
                n = HccVaultCrypto.encryptStream(in, dst, kid, HccVaultCrypto.kindCode(kind), HccVaultCrypto.cleanExt(name));
            } catch (Exception e) {
                n = -1;
            } finally {
                closeQuiet(in);
            }
            if (n != src.length()) {
                dst.delete();
                failed.put(key);
                continue;
            }
            if (!meta.isEmpty()) {
                try {
                    HccVaultCrypto.writeMeta(dst, meta);
                } catch (Exception ignored) {
                    // the file itself is safe; only the restore details are missing
                }
            }
            src.delete();
            JSObject r = new JSObject();
            r.put("key", key);
            r.put("file", dst.getName());
            r.put("size", n);
            done.put(r);
        }
        JSObject out = new JSObject();
        out.put("items", done);
        out.put("failed", failed);
        call.resolve(out);
    }

    /* ---------- take files out (decrypting them back into the Gallery) ---------- */

    @PluginMethod
    public void safeCopyOut(final PluginCall call) {
        final JSArray arr = call.getArray("items");
        if (arr == null || arr.length() == 0) {
            reject(call, "items required");
            return;
        }
        if (busy) {
            reject(call, "Another Vault job is still running.");
            return;
        }
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    copyOut(call, arr);
                } catch (Throwable t) {
                    reject(call, "Could not move out of the Vault: " + t.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private void copyOut(PluginCall call, JSArray arr) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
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
            if (!HccVaultCrypto.validName(file) || !HccVaultCrypto.isEnc(file) || !HccVaultCrypto.fileFor(file).isFile()) {
                failed.put(key);
                continue;
            }
            File src = HccVaultCrypto.fileFor(file);
            JSObject r = new JSObject();
            r.put("key", key);
            // the original is still in the Gallery: just drop the encrypted copy
            if (origId > 0 && exists(cr, ContentUris.withAppendedId(baseFor(kind), origId))) {
                HccVaultCrypto.removeFile(file);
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
            HccVaultCrypto.removeFile(file);
            r.put("newId", ContentUris.parseId(created));
            r.put("folder", used);
            done.put(r);
        }
        JSObject out = new JSObject();
        out.put("items", done);
        out.put("failed", failed);
        call.resolve(out);
    }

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
            in = HccVaultCrypto.open(src, 0, -1);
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

    /* ---------- delete for good / update the sidecar ---------- */

    @PluginMethod
    public void safeRemove(PluginCall call) {
        try {
            JSArray arr = call.getArray("files");
            int n = 0;
            if (arr != null && HccVaultCrypto.hasAccess()) {
                for (int i = 0; i < arr.length(); i++) {
                    if (HccVaultCrypto.removeFile(arr.getString(i))) n++;
                }
            }
            JSObject o = new JSObject();
            o.put("removed", n);
            call.resolve(o);
        } catch (Exception e) {
            reject(call, "Could not delete: " + e.getMessage());
        }
    }

    /**
     * Lists encrypted files that are not in the app's list yet (after a reinstall), with their decrypted details.
     * Only files whose key is open are described; the others are only counted in "closed".
     */
    @PluginMethod
    public void safeScan(PluginCall call) {
        try {
            if (!HccVaultCrypto.hasAccess()) {
                reject(call, "All files access is not allowed for this app.");
                return;
            }
            java.util.HashSet<String> known = new java.util.HashSet<String>();
            JSArray kn = call.getArray("known");
            if (kn != null) for (int i = 0; i < kn.length(); i++) known.add(kn.getString(i));
            String[] names = HccVaultCrypto.root().list();
            JSArray items = new JSArray();
            int closed = 0;
            int total = 0;
            if (names != null) {
                java.util.Arrays.sort(names);
                for (int i = 0; i < names.length && items.length() < 2000; i++) {
                    String n = names[i];
                    if (!HccVaultCrypto.isEnc(n) || !HccVaultCrypto.validName(n)) continue;
                    total++;
                    if (known.contains(n)) continue;
                    File f = HccVaultCrypto.fileFor(n);
                    HccVaultCrypto.Info info;
                    try {
                        info = HccVaultCrypto.readInfo(f);
                    } catch (Exception e) {
                        continue;
                    }
                    int sec = HccVaultCrypto.sectionOf(info.kid);
                    if (sec == 0) {
                        closed++;
                        continue;
                    }
                    JSObject o = new JSObject();
                    o.put("file", n);
                    o.put("kind", info.kind);
                    o.put("ext", info.ext);
                    o.put("size", HccVaultCrypto.plainLength(f));
                    o.put("section", sec);
                    String meta = HccVaultCrypto.readMeta(f);
                    o.put("meta", meta == null ? "" : meta);
                    items.put(o);
                }
            }
            JSObject out = new JSObject();
            out.put("items", items);
            out.put("closed", closed);
            out.put("total", total);
            call.resolve(out);
        } catch (Exception e) {
            reject(call, "Could not look through the encrypted folder: " + e.getMessage());
        }
    }

    /** Rewrites the encrypted details of one file (rename, favourite ...). Needs that file's key to be open. */
    @PluginMethod
    public void safeMeta(PluginCall call) {
        try {
            String file = call.getString("file");
            String meta = call.getString("meta");
            if (!HccVaultCrypto.validName(file) || !HccVaultCrypto.isEnc(file) || meta == null) {
                reject(call, "file and meta required");
                return;
            }
            File f = HccVaultCrypto.fileFor(file);
            if (!f.isFile()) {
                reject(call, "No such Vault file");
                return;
            }
            HccVaultCrypto.writeMeta(f, meta);
            JSObject o = new JSObject();
            o.put("ok", true);
            call.resolve(o);
        } catch (Exception e) {
            reject(call, "Could not save the details: " + e.getMessage());
        }
    }
}
