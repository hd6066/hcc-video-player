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
import java.io.File;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.UUID;
import org.json.JSONObject;

/**
 * Android's share sheet (Quick Share, WhatsApp, Telegram, Bluetooth, e-mail ...) for library files and stream links.
 * Phone files are shared by their MediaStore address. Files that exist only inside the app are first written to
 * cache/share/ (removed after 6 hours) and offered through the app's FileProvider.
 */
@CapacitorPlugin(name = "HccShare")
public class HccSharePlugin extends Plugin {

    private static final int MAX_ITEMS = 100;
    private static final long KEEP_MS = 6L * 60 * 60 * 1000;
    private static final String ID = "[0-9a-f-]{36}";

    private File root() {
        return new File(getContext().getCacheDir(), "share");
    }

    @Override
    public void load() {
        cleanOld();
    }

    private void cleanOld() {
        File[] dirs = root().listFiles();
        if (dirs == null) return;
        long limit = System.currentTimeMillis() - KEEP_MS;
        for (File d : dirs) if (d.lastModified() < limit) delete(d);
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
            if (id.isEmpty()) {
                cleanOld();
                id = UUID.randomUUID().toString();
                if (!new File(root(), id).mkdirs()) {
                    call.reject("Could not prepare the file (is the storage full?)");
                    return;
                }
            } else if (!id.matches(ID)) {
                call.reject("Bad id");
                return;
            }
            File f = new File(new File(root(), id), safeName(call.getString("name", "file")));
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
                    File[] f = new File(root(), staged).listFiles();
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
