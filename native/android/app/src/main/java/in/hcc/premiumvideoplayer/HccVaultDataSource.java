package in.hcc.premiumvideoplayer;

import android.net.Uri;
import androidx.media3.common.C;
import androidx.media3.datasource.BaseDataSource;
import androidx.media3.datasource.DataSpec;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;

/** Media3 data source for hccvault://FILE: reads an encrypted Vault file and hands the player the decrypted bytes (random access). */
public final class HccVaultDataSource extends BaseDataSource {
    private InputStream stream;
    private Uri uri;
    private long remaining;
    private boolean opened;

    public HccVaultDataSource() {
        super(false);
    }

    @Override
    public long open(DataSpec spec) throws IOException {
        uri = spec.uri;
        transferInitializing(spec);
        try {
            String name = spec.uri.getHost();
            if (name == null || name.isEmpty()) name = spec.uri.getLastPathSegment();
            if (!HccVaultCrypto.validName(name) || !HccVaultCrypto.isEnc(name)) throw new IOException("Bad Vault file name");
            File f = HccVaultCrypto.fileFor(name);
            long total = HccVaultCrypto.plainLength(f);
            if (spec.position > total) throw new IOException("Position out of range");
            long want = spec.length == C.LENGTH_UNSET ? total - spec.position : Math.min(spec.length, total - spec.position);
            stream = HccVaultCrypto.open(f, spec.position, want);
            remaining = want;
            opened = true;
            transferStarted(spec);
            return want;
        } catch (IOException e) {
            throw e;
        } catch (Exception e) {
            throw new IOException(String.valueOf(e.getMessage()), e);
        }
    }

    @Override
    public int read(byte[] buffer, int offset, int length) throws IOException {
        if (length == 0) return 0;
        if (remaining <= 0) return C.RESULT_END_OF_INPUT;
        int n = stream.read(buffer, offset, (int) Math.min(remaining, (long) length));
        if (n < 0) return C.RESULT_END_OF_INPUT;
        remaining -= n;
        bytesTransferred(n);
        return n;
    }

    @Override
    public Uri getUri() {
        return uri;
    }

    @Override
    public void close() throws IOException {
        uri = null;
        try {
            if (stream != null) stream.close();
        } finally {
            stream = null;
            if (opened) {
                opened = false;
                transferEnded();
            }
        }
    }
}
