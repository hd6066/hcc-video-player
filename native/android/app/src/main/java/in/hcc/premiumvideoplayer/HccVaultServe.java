package in.hcc.premiumvideoplayer;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.webkit.MimeTypeMap;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Hands decrypted Vault bytes to the app's WebView (video / audio / photo elements and photo thumbnails).
 * MediaWebViewClient calls this by reflection, so a build without this file still works (encrypted files then simply do not open).
 */
public final class HccVaultServe {
    private HccVaultServe() {
    }

    private static String mimeFor(String ext, int kind) {
        String m = null;
        if (ext != null && !ext.isEmpty()) m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (m == null) m = kind == 1 ? "audio/mpeg" : kind == 2 ? "image/jpeg" : "video/mp4";
        return m;
    }

    private static WebResourceResponse empty(int code, String text, Map<String, String> h) {
        return new WebResourceResponse("text/plain", "utf-8", code, text, h, new ByteArrayInputStream(new byte[0]));
    }

    /** Whole file or one byte range (the browser seeks with Range requests). Returns null when the file is missing or its key is not open. */
    public static WebResourceResponse serve(Context ctx, String fn, String range) {
        try {
            if (!HccVaultCrypto.validName(fn) || !HccVaultCrypto.isEnc(fn)) return null;
            File f = HccVaultCrypto.fileFor(fn);
            if (!f.isFile()) return null;
            HccVaultCrypto.Info info = HccVaultCrypto.readInfo(f);
            if (HccVaultCrypto.keyFor(info.kid) == null) return null;
            String mime = mimeFor(info.ext, info.kind);
            long total = HccVaultCrypto.plainLength(f);
            long start = 0;
            long end = total - 1;
            boolean partial = false;
            if (range != null && range.startsWith("bytes=")) {
                String[] r = range.substring(6).split(",")[0].trim().split("-", -1);
                try {
                    if (r[0].isEmpty()) {
                        long n = Long.parseLong(r[1]);
                        start = Math.max(0, total - n);
                    } else {
                        start = Long.parseLong(r[0]);
                        if (r.length > 1 && !r[1].isEmpty()) end = Math.min(Long.parseLong(r[1]), total - 1);
                    }
                    partial = true;
                } catch (NumberFormatException ignored) {
                    start = 0;
                    end = total - 1;
                    partial = false;
                }
            }
            if (total == 0 || start > end || start >= total) {
                Map<String, String> h = new HashMap<String, String>();
                h.put("Content-Range", "bytes */" + total);
                return empty(416, "Range Not Satisfiable", h);
            }
            long length = end - start + 1;
            InputStream body = HccVaultCrypto.open(f, start, length);
            Map<String, String> headers = new HashMap<String, String>();
            headers.put("Accept-Ranges", "bytes");
            headers.put("Content-Length", String.valueOf(length));
            headers.put("Cache-Control", "no-store");
            if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
            return new WebResourceResponse(mime, null, partial ? 206 : 200, partial ? "Partial Content" : "OK", headers, body);
        } catch (Throwable t) {
            return null;
        }
    }

    /** A scene from an encrypted video. HccVaultFrame is optional and found by name: a build without it answers "not found". */
    private static WebResourceResponse frame(File f) {
        try {
            Class<?> c = Class.forName("in.hcc.premiumvideoplayer.HccVaultFrame");
            byte[] jpeg = (byte[]) c.getMethod("jpeg", File.class).invoke(null, f);
            if (jpeg == null) return null;
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "no-store");
            h.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new ByteArrayInputStream(jpeg));
        } catch (Throwable t) {
            return null;
        }
    }

    /** A small JPEG of an encrypted photo (the decrypted picture is only held in memory while it is shrunk), or a scene of an encrypted video. */
    public static WebResourceResponse thumb(Context ctx, String fn) {
        try {
            if (!HccVaultCrypto.validName(fn) || !HccVaultCrypto.isEnc(fn)) return null;
            File f = HccVaultCrypto.fileFor(fn);
            if (!f.isFile()) return null;
            HccVaultCrypto.Info info = HccVaultCrypto.readInfo(f);
            if (info.kind == 0) return HccVaultCrypto.keyFor(info.kid) == null ? null : frame(f); // never while the Vault is locked
            if (info.kind != 2) return null;
            byte[] data = HccVaultCrypto.readPlain(f, 64L * 1024L * 1024L);
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, o);
            int s = 1;
            while (o.outWidth / (s * 2) >= 480 && o.outHeight / (s * 2) >= 480) s *= 2;
            BitmapFactory.Options d = new BitmapFactory.Options();
            d.inSampleSize = s;
            Bitmap bmp = BitmapFactory.decodeByteArray(data, 0, data.length, d);
            if (bmp == null) return null;
            ByteArrayOutputStream jb = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 82, jb);
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "max-age=604800");
            h.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new ByteArrayInputStream(jb.toByteArray()));
        } catch (Throwable t) {
            return null;
        }
    }
}
