package in.hcc.premiumvideoplayer;

import android.net.Uri;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.datasource.TransferListener;
import java.io.IOException;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Wraps the player's normal data source factory: hccvault:// goes to the Vault reader, everything else to the normal one. */
public final class HccVaultDataFactory implements DataSource.Factory {
    private final DataSource.Factory base;

    public HccVaultDataFactory(DataSource.Factory base) {
        this.base = base;
    }

    @Override
    public DataSource createDataSource() {
        return new Switch(base.createDataSource());
    }

    private static final class Switch implements DataSource {
        private final DataSource inner;
        private final HccVaultDataSource vault = new HccVaultDataSource();
        private DataSource cur;

        Switch(DataSource inner) {
            this.inner = inner;
        }

        @Override
        public void addTransferListener(TransferListener listener) {
            inner.addTransferListener(listener);
            vault.addTransferListener(listener);
        }

        @Override
        public long open(DataSpec spec) throws IOException {
            cur = "hccvault".equals(spec.uri.getScheme()) ? vault : inner;
            return cur.open(spec);
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            return cur.read(buffer, offset, length);
        }

        @Override
        public Uri getUri() {
            return cur == null ? null : cur.getUri();
        }

        @Override
        public Map<String, List<String>> getResponseHeaders() {
            return cur == null ? Collections.<String, List<String>>emptyMap() : cur.getResponseHeaders();
        }

        @Override
        public void close() throws IOException {
            DataSource c = cur;
            cur = null;
            if (c != null) c.close();
        }
    }
}
