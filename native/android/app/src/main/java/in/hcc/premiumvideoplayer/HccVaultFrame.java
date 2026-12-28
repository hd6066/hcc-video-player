package in.hcc.premiumvideoplayer;

import android.graphics.Bitmap;
import android.media.MediaDataSource;
import android.media.MediaMetadataRetriever;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * One JPEG scene from an encrypted Vault video, for its card in the Vault.
 * Android reads the video through a source that decrypts in memory; neither the decrypted bytes nor the picture are written to the phone.
 * HccVaultServe calls this by name and only after it has checked that the file's key is open, so a build without this file still works.
 */
public final class HccVaultFrame {
    private HccVaultFrame() {
    }

    private static final int WIDTH = 420;
    private static final int KEEP = 60;

    /** The pictures made last, kept in memory only (about 2 MB at most). */
    private static final LinkedHashMap<String, byte[]> CACHE = new LinkedHashMap<String, byte[]>(16, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, byte[]> eldest) {
            return size() > KEEP;
        }
    };

    /** One frame at a time: a full-size video frame can need tens of megabytes. Returns null when Android cannot read the video. */
    public static synchronized byte[] jpeg(File f) {
        String id = f.getName() + ":" + f.length() + ":" + f.lastModified();
        byte[] have = CACHE.get(id);
        if (have != null) return have;
        Source source = null;
        MediaMetadataRetriever r = null;
        try {
            source = new Source(f);
            r = new MediaMetadataRetriever();
            r.setDataSource(source);
            long ms = 0;
            try {
                ms = Long.parseLong(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION));
            } catch (Exception ignored) {
                ms = 0;
            }
            // about 10 % in (1 to 30 seconds), so a black intro is skipped
            long atUs = Math.max(1000L, Math.min(30000L, ms / 10)) * 1000L;
            Bitmap frame = r.getFrameAtTime(atUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
            if (frame == null) frame = r.getFrameAtTime();
            if (frame == null || frame.getWidth() <= 0) return null;
            if (frame.getWidth() > WIDTH) {
                int h = Math.max(1, Math.round(frame.getHeight() * (WIDTH / (float) frame.getWidth())));
                frame = Bitmap.createScaledBitmap(frame, WIDTH, h, true);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            frame.compress(Bitmap.CompressFormat.JPEG, 82, out);
            byte[] jpeg = out.toByteArray();
            CACHE.put(id, jpeg);
            return jpeg;
        } catch (Throwable t) {
            return null;
        } finally {
            if (r != null) {
                try {
                    r.release();
                } catch (Throwable ignored) {
                    // nothing to do
                }
            }
            if (source != null) source.close();
        }
    }

    /** Decrypting random access to one Vault file, read in blocks because Android asks for many small pieces. */
    private static final class Source extends MediaDataSource {
        private final File file;
        private final long size;
        private final byte[] block = new byte[256 * 1024];
        private long blockAt = -1;
        private int blockLen = 0;

        Source(File file) {
            this.file = file;
            this.size = HccVaultCrypto.plainLength(file);
        }

        @Override
        public long getSize() {
            return size;
        }

        @Override
        public synchronized int readAt(long position, byte[] buffer, int offset, int count) throws IOException {
            if (count == 0) return 0;
            if (position < 0 || position >= size) return -1;
            int done = 0;
            while (done < count && position + done < size) {
                long p = position + done;
                if (blockAt < 0 || p < blockAt || p >= blockAt + blockLen) fill(p);
                if (blockLen <= 0) break;
                int from = (int) (p - blockAt);
                int n = Math.min(count - done, blockLen - from);
                System.arraycopy(block, from, buffer, offset + done, n);
                done += n;
            }
            return done == 0 ? -1 : done;
        }

        private void fill(long at) throws IOException {
            blockAt = -1;
            blockLen = 0;
            InputStream in = null;
            try {
                int want = (int) Math.min(block.length, size - at);
                in = HccVaultCrypto.open(file, at, want);
                int got = 0;
                while (got < want) {
                    int n = in.read(block, got, want - got);
                    if (n < 0) break;
                    got += n;
                }
                blockAt = at;
                blockLen = got;
            } catch (IOException e) {
                throw e;
            } catch (Exception e) {
                throw new IOException(e.getMessage());
            } finally {
                if (in != null) in.close();
            }
        }

        @Override
        public synchronized void close() {
            blockAt = -1;
            blockLen = 0;
            java.util.Arrays.fill(block, (byte) 0);
        }
    }
}
