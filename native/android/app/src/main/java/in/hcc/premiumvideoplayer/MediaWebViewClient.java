package in.hcc.premiumvideoplayer;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.MediaStore;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * Serves /_hcc_media_/{video|audio}/{id} from MediaStore with real HTTP Range support, so the HTML5 player can seek
 * in large local files. Only numeric MediaStore ids are accepted and the app's own media permission still applies.
 */
public class MediaWebViewClient extends BridgeWebViewClient {
    private static final String PREFIX = "/_hcc_media_/";
    private static final String THUMB = "/_hcc_thumb_/";
    private final Bridge bridge;

    public MediaWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String path = request.getUrl().getPath();
        if (path != null && path.startsWith(PREFIX)) {
            WebResourceResponse r = serve(request, path.substring(PREFIX.length()));
            if (r != null) return r;
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(), new java.io.ByteArrayInputStream(new byte[0]));
        }
        if (path != null && path.startsWith(THUMB)) {
            WebResourceResponse r = thumb(path.substring(THUMB.length()));
            if (r != null) return r;
            return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found", new HashMap<String, String>(), new java.io.ByteArrayInputStream(new byte[0]));
        }
        return super.shouldInterceptRequest(view, request);
    }

    /** /_hcc_thumb_/{videoId}: a small JPEG scene of the video. Served straight to <img>, so no bridge, no database, no JS work. */
    private WebResourceResponse thumb(String rest) {
        try {
            if (rest.startsWith("v/")) return vaultThumb(Uri.decode(rest.substring(2)));
            boolean img = rest.startsWith("i/");
            if (img) rest = rest.substring(2);
            if (!rest.matches("[0-9]{1,18}")) return null;
            long id = Long.parseLong(rest);
            Uri uri = ContentUris.withAppendedId(img ? MediaStore.Images.Media.EXTERNAL_CONTENT_URI : MediaStore.Video.Media.EXTERNAL_CONTENT_URI, id);
            android.content.Context ctx = bridge.getContext();
            android.graphics.Bitmap bmp = null;
            if (img) {
                try {
                    if (android.os.Build.VERSION.SDK_INT >= 29) {
                        bmp = ctx.getContentResolver().loadThumbnail(uri, new android.util.Size(480, 480), null);
                    }
                } catch (Exception ignored) {
                    bmp = null;
                }
                if (bmp == null) bmp = decodeSmall(ctx, uri, 480);
                if (bmp == null) return null;
                java.io.ByteArrayOutputStream ib = new java.io.ByteArrayOutputStream();
                bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, ib);
                Map<String, String> ih = new HashMap<String, String>();
                ih.put("Cache-Control", "max-age=604800");
                ih.put("Access-Control-Allow-Origin", "*");
                return new WebResourceResponse("image/jpeg", null, 200, "OK", ih, new java.io.ByteArrayInputStream(ib.toByteArray()));
            }
            try {
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    bmp = ctx.getContentResolver().loadThumbnail(uri, new android.util.Size(720, 720), null);
                } else {
                    bmp = MediaStore.Video.Thumbnails.getThumbnail(ctx.getContentResolver(), id, MediaStore.Video.Thumbnails.MINI_KIND, null);
                }
            } catch (Exception ignored) {
                bmp = null; // no system thumbnail: take a frame ourselves
            }
            if (bmp == null) bmp = HccMediaStorePlugin.frameAtStatic(ctx, uri, 720);
            if (bmp == null) return null;
            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
            bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 88, bos);
            Map<String, String> h = new HashMap<String, String>();
            h.put("Cache-Control", "max-age=604800");
            h.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse("image/jpeg", null, 200, "OK", h, new java.io.ByteArrayInputStream(bos.toByteArray()));
        } catch (Exception e) {
            return null;
        }
    }

    /** /_hcc_thumb_/v/{fileName}: small picture of a photo that lives in the Vault folder. */
    private WebResourceResponse vaultThumb(String fn) {
        try {
            if (!fn.matches("[A-Za-z0-9._-]{1,200}") || fn.startsWith(".")) return null;
            if (fn.endsWith(".hcv")) return encrypted("thumb", fn, null);
            java.io.File vf = new java.io.File(new java.io.File(bridge.getContext().getFilesDir(), "vault"), fn);
            if (!vf.isFile()) return null;
            android.graphics.Bitmap bmp = decodeSmall(bridge.getContext(), Uri.fromFile(vf), 480);
            if (bmp == null) return null;
            java.io.ByteArrayOutputStream vb = new java.io.ByteArrayOutputStream();
            bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, vb);
            Map<String, String> vh = new HashMap<String, String>();
            vh.put("Cache-Control", "max-age=604800");
            vh.put("Access-Control-Allow-Origin", "*");
            return new WebResourceResponse("image/jpeg", null, 200, "OK", vh, new java.io.ByteArrayInputStream(vb.toByteArray()));
        } catch (Exception e) {
            return null;
        }
    }

    /** Encrypted Vault files (".hcv"): HccVaultServe is optional and found by name, so a build without it simply answers "not found". */
    private WebResourceResponse encrypted(String what, String fn, String range) {
        try {
            Class<?> c = Class.forName("in.hcc.premiumvideoplayer.HccVaultServe");
            if ("thumb".equals(what)) {
                return (WebResourceResponse) c.getMethod("thumb", android.content.Context.class, String.class).invoke(null, bridge.getContext(), fn);
            }
            return (WebResourceResponse) c.getMethod("serve", android.content.Context.class, String.class, String.class).invoke(null, bridge.getContext(), fn, range);
        } catch (Throwable t) {
            return null;
        }
    }

    private static android.graphics.Bitmap decodeSmall(android.content.Context ctx, Uri uri, int max) {
        try {
            android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            InputStream a = ctx.getContentResolver().openInputStream(uri);
            android.graphics.BitmapFactory.decodeStream(a, null, o);
            if (a != null) a.close();
            int s = 1;
            while (o.outWidth / (s * 2) >= max && o.outHeight / (s * 2) >= max) s *= 2;
            o = new android.graphics.BitmapFactory.Options();
            o.inSampleSize = s;
            InputStream b = ctx.getContentResolver().openInputStream(uri);
            android.graphics.Bitmap bm = android.graphics.BitmapFactory.decodeStream(b, null, o);
            if (b != null) b.close();
            return bm;
        } catch (Exception e) {
            return null;
        }
    }

    private WebResourceResponse serve(WebResourceRequest request, String rest) {
        try {
            String[] p = rest.split("/");
            if (p.length != 2) return null;
            Uri uri;
            String mime = null;
            if (p[0].equals("vault")) {
                // a file inside the app's private Vault folder: plain file name only, nothing else is reachable
                String fn = Uri.decode(p[1]);
                if (!fn.matches("[A-Za-z0-9._-]{1,200}") || fn.startsWith(".")) return null;
                if (fn.endsWith(".hcv")) return encrypted("serve", fn, request.getRequestHeaders().get("Range"));
                java.io.File vf = new java.io.File(new java.io.File(bridge.getContext().getFilesDir(), "vault"), fn);
                if (!vf.isFile()) return null;
                uri = Uri.fromFile(vf);
                String ext = fn.contains(".") ? fn.substring(fn.lastIndexOf('.') + 1).toLowerCase() : "";
                mime = android.webkit.MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (mime == null) mime = fn.startsWith("audio-") ? "audio/mpeg" : fn.startsWith("image-") ? "image/jpeg" : "video/mp4";
            } else {
                if (!p[1].matches("[0-9]{1,18}")) return null;
                Uri base;
                if (p[0].equals("video")) base = MediaStore.Video.Media.EXTERNAL_CONTENT_URI;
                else if (p[0].equals("audio")) base = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI;
                else if (p[0].equals("image")) base = MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
                else return null;
                uri = ContentUris.withAppendedId(base, Long.parseLong(p[1]));
            }
            ContentResolver cr = bridge.getContext().getContentResolver();
            ParcelFileDescriptor pfd = cr.openFileDescriptor(uri, "r");
            if (pfd == null) return null;
            long total = pfd.getStatSize();
            if (mime == null) mime = cr.getType(uri);
            if (mime == null) mime = p[0].equals("video") ? "video/mp4" : p[0].equals("image") ? "image/jpeg" : "audio/mpeg";

            long start = 0;
            long end = total - 1;
            boolean partial = false;
            String range = request.getRequestHeaders().get("Range");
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
                }
            }
            if (start > end || start >= total) {
                pfd.close();
                Map<String, String> h = new HashMap<>();
                h.put("Content-Range", "bytes */" + total);
                return new WebResourceResponse(mime, null, 416, "Range Not Satisfiable", h, new java.io.ByteArrayInputStream(new byte[0]));
            }
            long length = end - start + 1;

            FileInputStream fis = new FileInputStream(pfd.getFileDescriptor());
            fis.getChannel().position(start);
            InputStream body = new BoundedStream(fis, pfd, length);

            Map<String, String> headers = new HashMap<>();
            headers.put("Accept-Ranges", "bytes");
            headers.put("Content-Length", String.valueOf(length));
            headers.put("Cache-Control", "no-store");
            if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
            return new WebResourceResponse(mime, null, partial ? 206 : 200, partial ? "Partial Content" : "OK", headers, body);
        } catch (Exception e) {
            return null;
        }
    }

    /** Reads at most `remaining` bytes and closes the file descriptor when done. */
    private static class BoundedStream extends InputStream {
        private final FileInputStream in;
        private final ParcelFileDescriptor pfd;
        private long remaining;

        BoundedStream(FileInputStream in, ParcelFileDescriptor pfd, long remaining) {
            this.in = in;
            this.pfd = pfd;
            this.remaining = remaining;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int b = in.read();
            if (b >= 0) remaining--;
            return b;
        }

        @Override
        public int read(byte[] buf, int off, int len) throws IOException {
            if (remaining <= 0) return -1;
            int n = in.read(buf, off, (int) Math.min(len, remaining));
            if (n > 0) remaining -= n;
            return n;
        }

        @Override
        public int available() {
            return (int) Math.min(remaining, Integer.MAX_VALUE);
        }

        @Override
        public void close() throws IOException {
            try {
                in.close();
            } finally {
                pfd.close();
            }
        }
    }
}
