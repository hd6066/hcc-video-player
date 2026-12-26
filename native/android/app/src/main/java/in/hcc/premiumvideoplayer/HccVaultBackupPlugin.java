package in.hcc.premiumvideoplayer;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.json.JSONObject;

/**
 * Backup of the encrypted Vault: Export copies the encrypted folder (files, details, key file; nothing is decrypted) into a folder the
 * person picks with Android's folder picker; Import copies a backup folder back. Optional and separate from HccVaultSafePlugin, so a
 * problem here can never take encrypted storage with it. MainActivity registers it by reflection.
 */
@CapacitorPlugin(name = "HccVaultBackup")
public class HccVaultBackupPlugin extends Plugin {
    private static volatile boolean busy = false;

    private static void closeQuiet(Closeable c) {
        if (c == null) return;
        try {
            c.close();
        } catch (Exception ignored) {
            // nothing to do
        }
    }

    private static void reject(PluginCall call, String m) {
        call.reject(m);
    }

    private static final String BACKUP_PREFIX = "HCC_Vault_Backup_";
    private static final long SPARE = 100L * 1024L * 1024L;

    private static Intent folderPicker() {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_PREFIX_URI_PERMISSION);
        return i;
    }

    /** One entry of a folder listed through the folder picker. */
    private static final class Doc {
        String id;
        String name;
        String mime;
        long size;
        long mtime;

        boolean isDir() {
            return DocumentsContract.Document.MIME_TYPE_DIR.equals(mime);
        }
    }

    private static List<Doc> listDocs(ContentResolver cr, Uri tree, String parentId) {
        List<Doc> out = new ArrayList<Doc>();
        Uri kids = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parentId);
        Cursor c = null;
        try {
            c = cr.query(kids, new String[]{
                DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                DocumentsContract.Document.COLUMN_MIME_TYPE,
                DocumentsContract.Document.COLUMN_SIZE,
                DocumentsContract.Document.COLUMN_LAST_MODIFIED}, null, null, null);
            while (c != null && c.moveToNext()) {
                Doc d = new Doc();
                d.id = c.getString(0);
                d.name = c.getString(1);
                d.mime = c.getString(2);
                d.size = c.isNull(3) ? -1L : c.getLong(3);
                d.mtime = c.isNull(4) ? 0L : c.getLong(4);
                if (d.id != null && d.name != null) out.add(d);
            }
        } catch (Exception ignored) {
            // an unreadable folder just looks empty
        } finally {
            if (c != null) c.close();
        }
        return out;
    }

    private static Doc findDoc(List<Doc> l, String name) {
        for (int i = 0; i < l.size(); i++) if (name.equals(l.get(i).name)) return l.get(i);
        return null;
    }

    private static boolean looksLikeBackup(List<Doc> l) {
        for (int i = 0; i < l.size(); i++) {
            Doc d = l.get(i);
            if (d.isDir()) continue;
            if ("keys.json".equals(d.name) || "keys.bak".equals(d.name) || "backup.json".equals(d.name) || d.name.endsWith(HccVaultCrypto.EXT)) return true;
        }
        return false;
    }

    private static int readFully(InputStream in, byte[] b) throws IOException {
        int got = 0;
        while (got < b.length) {
            int n = in.read(b, got, b.length - got);
            if (n < 0) break;
            got += n;
        }
        return got;
    }

    private static byte[] readDocBytes(ContentResolver cr, Uri u, int max) {
        InputStream in = null;
        try {
            in = cr.openInputStream(u);
            if (in == null) return null;
            java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int r;
            while ((r = in.read(buf)) > 0) {
                bo.write(buf, 0, r);
                if (bo.size() > max) return null;
            }
            return bo.toByteArray();
        } catch (Exception e) {
            return null;
        } finally {
            closeQuiet(in);
        }
    }

    private static long docSize(ContentResolver cr, Uri doc) {
        Cursor c = null;
        try {
            c = cr.query(doc, new String[]{DocumentsContract.Document.COLUMN_SIZE}, null, null, null);
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception ignored) {
            // size unknown
        } finally {
            if (c != null) c.close();
        }
        return -1L;
    }

    private static void deleteDocQuiet(ContentResolver cr, Uri doc) {
        if (doc == null) return;
        try {
            DocumentsContract.deleteDocument(cr, doc);
        } catch (Exception ignored) {
            // nothing more to do
        }
    }

    /** Copies one local file into a folder of the picker. Returns false (and removes the half-written copy) on any problem. */
    private static boolean copyToDoc(ContentResolver cr, Uri dir, File f) {
        Uri doc = null;
        InputStream in = null;
        OutputStream out = null;
        boolean ok = false;
        try {
            String n = f.getName();
            String mime = n.endsWith(".json") ? "application/json" : "application/octet-stream";
            doc = DocumentsContract.createDocument(cr, dir, mime, n);
            if (doc == null) return false;
            in = new FileInputStream(f);
            out = cr.openOutputStream(doc, "w");
            if (out == null) return false;
            byte[] buf = new byte[256 * 1024];
            long sum = 0;
            int r;
            while ((r = in.read(buf)) > 0) {
                out.write(buf, 0, r);
                sum += r;
            }
            out.flush();
            out.close();
            out = null;
            if (sum != f.length()) return false;
            long seen = docSize(cr, doc);
            if (seen >= 0 && seen != sum) return false;
            ok = true;
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            closeQuiet(in);
            closeQuiet(out);
            if (!ok) deleteDocQuiet(cr, doc);
        }
    }

    private static boolean writeTextDoc(ContentResolver cr, Uri dir, String name, String text) {
        Uri doc = null;
        OutputStream out = null;
        boolean ok = false;
        try {
            doc = DocumentsContract.createDocument(cr, dir, "application/json", name);
            if (doc == null) return false;
            out = cr.openOutputStream(doc, "w");
            if (out == null) return false;
            out.write(text.getBytes("UTF-8"));
            out.flush();
            out.close();
            out = null;
            ok = true;
            return true;
        } catch (Exception e) {
            return false;
        } finally {
            closeQuiet(out);
            if (!ok) deleteDocQuiet(cr, doc);
        }
    }

    @PluginMethod
    public void safeExport(PluginCall call) {
        if (!HccVaultCrypto.hasAccess()) {
            reject(call, "All files access is not allowed for this app.");
            return;
        }
        if (busy) {
            reject(call, "Another Vault job is still running.");
            return;
        }
        if (HccVaultCrypto.fileCount() == 0 || !HccVaultCrypto.hasKeys()) {
            reject(call, "There are no encrypted Vault files to back up.");
            return;
        }
        try {
            startActivityForResult(call, folderPicker(), "exportPicked");
        } catch (Exception e) {
            reject(call, "Could not open the folder picker: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void exportPicked(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent d = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || d == null || d.getData() == null) {
            JSObject o = new JSObject();
            o.put("cancelled", true);
            call.resolve(o);
            return;
        }
        final Uri tree = d.getData();
        if (busy) {
            reject(call, "Another Vault job is still running.");
            return;
        }
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    doExport(call, tree);
                } catch (Throwable t) {
                    reject(call, "Could not write the backup: " + t.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private void doExport(PluginCall call, Uri tree) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        HccVaultCrypto.ensureVaultId();
        File[] all = HccVaultCrypto.root().listFiles();
        if (all == null) {
            reject(call, "Could not read the encrypted Vault folder.");
            return;
        }
        List<File> keys = new ArrayList<File>();
        List<File> data = new ArrayList<File>();
        List<File> metas = new ArrayList<File>();
        for (int i = 0; i < all.length; i++) {
            File f = all[i];
            String n = f.getName();
            if (!f.isFile()) continue;
            if ("keys.json".equals(n) || "keys.bak".equals(n)) keys.add(f);
            else if (HccVaultCrypto.validName(n) && HccVaultCrypto.isEnc(n)) data.add(f);
            else if (HccVaultCrypto.validName(n) && n.endsWith(HccVaultCrypto.META)) metas.add(f);
        }
        if (data.isEmpty() || keys.isEmpty()) {
            reject(call, "There are no encrypted Vault files to back up.");
            return;
        }
        List<File> order = new ArrayList<File>();
        order.addAll(keys);
        order.addAll(data);
        order.addAll(metas);
        Uri parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree));
        String folder = BACKUP_PREFIX + new SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(new Date());
        Uri dir = DocumentsContract.createDocument(cr, parent, DocumentsContract.Document.MIME_TYPE_DIR, folder);
        if (dir == null) {
            reject(call, "Could not create a folder in the place you picked. Pick another folder (Android does not allow the top of the storage or the Download folder).");
            return;
        }
        long bytes = 0;
        int copiedData = 0;
        int failed = 0;
        for (int i = 0; i < order.size(); i++) {
            File f = order.get(i);
            JSObject prog = new JSObject();
            prog.put("done", i);
            prog.put("total", order.size());
            prog.put("name", "backup");
            notifyListeners("vaultProgress", prog);
            if (copyToDoc(cr, dir, f)) {
                bytes += f.length();
                if (HccVaultCrypto.isEnc(f.getName())) copiedData++;
            } else {
                failed++;
            }
        }
        JSONObject man = new JSONObject();
        man.put("app", "HCC Premium Video Player");
        man.put("format", 1);
        man.put("files", data.size());
        man.put("copied", copiedData);
        man.put("failed", failed);
        man.put("vid", HccVaultCrypto.vaultId());
        man.put("time", System.currentTimeMillis());
        if (failed == 0) writeTextDoc(cr, dir, "backup.json", man.toString());
        JSObject out = new JSObject();
        out.put("ok", failed == 0);
        out.put("folder", folder);
        out.put("where", DocumentsContract.getTreeDocumentId(tree));
        out.put("files", data.size());
        out.put("copied", copiedData);
        out.put("failed", failed);
        out.put("bytes", bytes);
        call.resolve(out);
    }

    @PluginMethod
    public void safeImport(PluginCall call) {
        if (!HccVaultCrypto.hasAccess()) {
            reject(call, "All files access is not allowed for this app.");
            return;
        }
        if (busy) {
            reject(call, "Another Vault job is still running.");
            return;
        }
        try {
            startActivityForResult(call, folderPicker(), "importPicked");
        } catch (Exception e) {
            reject(call, "Could not open the folder picker: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void importPicked(final PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent d = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || d == null || d.getData() == null) {
            JSObject o = new JSObject();
            o.put("cancelled", true);
            call.resolve(o);
            return;
        }
        final Uri tree = d.getData();
        if (busy) {
            reject(call, "Another Vault job is still running.");
            return;
        }
        busy = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    doImport(call, tree);
                } catch (Throwable t) {
                    reject(call, "Could not read the backup: " + t.getMessage());
                } finally {
                    busy = false;
                }
            }
        }).start();
    }

    private static void refuse(PluginCall call, String reason) {
        JSObject o = new JSObject();
        o.put("ok", false);
        o.put("reason", reason);
        call.resolve(o);
    }

    private void doImport(PluginCall call, Uri tree) throws Exception {
        ContentResolver cr = getContext().getContentResolver();
        String rootId = DocumentsContract.getTreeDocumentId(tree);
        List<Doc> items = listDocs(cr, tree, rootId);
        String picked = "";
        if (!looksLikeBackup(items)) {
            Doc best = null;
            for (int i = 0; i < items.size(); i++) {
                Doc d = items.get(i);
                if (d.isDir() && d.name.startsWith(BACKUP_PREFIX) && (best == null || d.name.compareTo(best.name) > 0)) best = d;
            }
            if (best == null) {
                refuse(call, "nobackup");
                return;
            }
            items = listDocs(cr, tree, best.id);
            picked = best.name;
            if (!looksLikeBackup(items)) {
                refuse(call, "nobackup");
                return;
            }
        }
        Doc kj = findDoc(items, "keys.json");
        Doc kb = findDoc(items, "keys.bak");
        byte[] bkeys = kj != null ? readDocBytes(cr, DocumentsContract.buildDocumentUriUsingTree(tree, kj.id), 1024 * 1024) : null;
        byte[] bbak = kb != null ? readDocBytes(cr, DocumentsContract.buildDocumentUriUsingTree(tree, kb.id), 1024 * 1024) : null;
        byte[] usable = bkeys != null && HccVaultCrypto.kidsIn(bkeys) != null ? bkeys : (bbak != null && HccVaultCrypto.kidsIn(bbak) != null ? bbak : null);
        if (usable == null) {
            refuse(call, "nokeys");
            return;
        }
        if (usable != bkeys) {
            bkeys = usable;
        }
        Set<Integer> bkids = HccVaultCrypto.kidsIn(bkeys);
        boolean localKeys = HccVaultCrypto.hasKeys();
        int localFiles = HccVaultCrypto.fileCount();
        boolean importKeys;
        boolean same = false;
        Set<Integer> known;
        if (!localKeys) {
            importKeys = true;
            known = bkids;
        } else {
            String lvid = HccVaultCrypto.ensureVaultId();
            String bvid = HccVaultCrypto.vaultIdIn(bkeys);
            same = !bvid.isEmpty() && bvid.equals(lvid);
            if (same) {
                importKeys = false;
                known = HccVaultCrypto.localKids();
            } else if (localFiles == 0) {
                importKeys = true;
                known = bkids;
            } else {
                refuse(call, "othervault");
                return;
            }
        }
        File root = HccVaultCrypto.ensureRoot();
        long need = 0;
        int total = 0;
        for (int i = 0; i < items.size(); i++) {
            Doc d = items.get(i);
            if (d.isDir() || !HccVaultCrypto.validName(d.name)) continue;
            boolean enc = HccVaultCrypto.isEnc(d.name);
            if (enc || d.name.endsWith(HccVaultCrypto.META)) total++;
            if (enc && !new File(root, d.name).isFile() && d.size > 0) need += d.size;
        }
        if (HccVaultCrypto.freeSpace() < need + SPARE) {
            JSObject o = new JSObject();
            o.put("ok", false);
            o.put("reason", "space");
            o.put("needMb", need / 1048576L);
            call.resolve(o);
            return;
        }
        if (importKeys) {
            HccVaultCrypto.installKeys(bkeys, bbak != null && bbak != bkeys && HccVaultCrypto.kidsIn(bbak) != null ? bbak : null);
        }
        int copied = 0;
        int already = 0;
        int conflicts = 0;
        int needKeys = 0;
        int failed = 0;
        long bytes = 0;
        int step = 0;
        for (int i = 0; i < items.size(); i++) {
            Doc d = items.get(i);
            if (d.isDir() || !HccVaultCrypto.validName(d.name) || !HccVaultCrypto.isEnc(d.name)) continue;
            JSObject prog = new JSObject();
            prog.put("done", step++);
            prog.put("total", total);
            prog.put("name", "backup");
            notifyListeners("vaultProgress", prog);
            File dst = new File(root, d.name);
            if (dst.isFile()) {
                if (d.size < 0 || dst.length() == d.size) already++;
                else conflicts++;
                continue;
            }
            int r = copyDocIn(cr, DocumentsContract.buildDocumentUriUsingTree(tree, d.id), dst, d.size, known);
            if (r == 0) {
                copied++;
                bytes += dst.length();
            } else if (r == 2) {
                needKeys++;
            } else {
                failed++;
            }
        }
        for (int i = 0; i < items.size(); i++) {
            Doc d = items.get(i);
            if (d.isDir() || !HccVaultCrypto.validName(d.name) || !d.name.endsWith(HccVaultCrypto.META)) continue;
            JSObject prog = new JSObject();
            prog.put("done", step++);
            prog.put("total", total);
            prog.put("name", "backup");
            notifyListeners("vaultProgress", prog);
            String stem = d.name.substring(0, d.name.length() - HccVaultCrypto.META.length());
            if (!new File(root, stem + HccVaultCrypto.EXT).isFile()) continue;
            File dst = new File(root, d.name);
            if (dst.isFile() && d.mtime <= dst.lastModified()) continue;
            copyDocIn(cr, DocumentsContract.buildDocumentUriUsingTree(tree, d.id), dst, d.size, known);
        }
        JSObject out = new JSObject();
        out.put("ok", true);
        out.put("picked", picked);
        out.put("copied", copied);
        out.put("already", already);
        out.put("conflicts", conflicts);
        out.put("needKeys", needKeys);
        out.put("failed", failed);
        out.put("bytes", bytes);
        out.put("keysInstalled", importKeys);
        out.put("sameVault", same);
        out.put("complete", findDoc(items, "backup.json") != null);
        call.resolve(out);
    }

    /** Copies one backup file into the encrypted folder. 0 = done, 1 = failed, 2 = its key is not in the key set, 3 = not a Vault file. */
    private static int copyDocIn(ContentResolver cr, Uri src, File dst, long expected, Set<Integer> known) {
        File part = new File(dst.getParentFile(), dst.getName() + ".part");
        InputStream in = null;
        FileOutputStream out = null;
        boolean ok = false;
        try {
            in = cr.openInputStream(src);
            if (in == null) return 1;
            byte[] head = new byte[HccVaultCrypto.HEADER];
            int got = readFully(in, head);
            int kid = HccVaultCrypto.kidOfHeader(head, got);
            if (kid < 0) return 3;
            if (known != null && !known.contains(Integer.valueOf(kid))) return 2;
            out = new FileOutputStream(part);
            out.write(head, 0, got);
            long sum = got;
            byte[] buf = new byte[256 * 1024];
            int r;
            while ((r = in.read(buf)) > 0) {
                out.write(buf, 0, r);
                sum += r;
            }
            out.flush();
            out.getFD().sync();
            out.close();
            out = null;
            if (expected >= 0 && sum != expected) return 1;
            if (!part.renameTo(dst)) return 1;
            ok = true;
            return 0;
        } catch (Exception e) {
            return 1;
        } finally {
            closeQuiet(in);
            closeQuiet(out);
            if (!ok) part.delete();
        }
    }
}
