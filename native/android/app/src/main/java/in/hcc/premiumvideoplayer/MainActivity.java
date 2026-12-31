package in.hcc.premiumvideoplayer;

import android.app.PictureInPictureParams;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.os.Bundle;
import android.util.Rational;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HccMediaStorePlugin.class);
        try {
            // optional Vault storage plugin: looked up by name so a build without that file still works
            registerPlugin(Class.forName("in.hcc.premiumvideoplayer.HccVaultPlugin").asSubclass(com.getcapacitor.Plugin.class));
        } catch (Throwable ignored) {
            // not part of this build
        }
        try {
            // optional encrypted "Safe storage" plugin (separate from the plugin above)
            registerPlugin(Class.forName("in.hcc.premiumvideoplayer.HccVaultSafePlugin").asSubclass(com.getcapacitor.Plugin.class));
        } catch (Throwable ignored) {
            // not part of this build
        }
        try {
            // optional backup (export / import) of the encrypted Vault
            registerPlugin(Class.forName("in.hcc.premiumvideoplayer.HccVaultBackupPlugin").asSubclass(com.getcapacitor.Plugin.class));
        } catch (Throwable ignored) {
            // not part of this build
        }
        try {
            // optional fingerprint unlock of the encrypted Vault
            registerPlugin(Class.forName("in.hcc.premiumvideoplayer.HccVaultBioPlugin").asSubclass(com.getcapacitor.Plugin.class));
        } catch (Throwable ignored) {
            // not part of this build
        }
        try {
            // optional share sheet (Quick Share, WhatsApp, Telegram ...)
            registerPlugin(Class.forName("in.hcc.premiumvideoplayer.HccSharePlugin").asSubclass(com.getcapacitor.Plugin.class));
        } catch (Throwable ignored) {
            // not part of this build
        }
        super.onCreate(savedInstanceState);
        getBridge().setWebViewClient(new MediaWebViewClient(getBridge()));
        captureViewIntent(getIntent());
    }

    /* ---------- "Open with HCC Player" from file managers, WhatsApp, browsers ... ---------- */
    static String viewUri, viewName, viewMime;

    private void captureViewIntent(Intent in) {
        if (in == null || !Intent.ACTION_VIEW.equals(in.getAction()) || in.getData() == null) return;
        Uri u = in.getData();
        viewUri = u.toString();
        viewMime = in.getType();
        viewName = null;
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) viewName = c.getString(0);
        } catch (Exception ignored) {
            // some providers refuse the query
        }
        if (viewName == null && u.getLastPathSegment() != null) viewName = u.getLastPathSegment();
        setIntent(new Intent(Intent.ACTION_MAIN)); // do not re-open after a rotation / recreate
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        captureViewIntent(intent);
        if (viewUri != null && getBridge() != null) {
            try {
                getBridge().triggerWindowJSEvent("hccopenintent", "{}");
            } catch (Exception ignored) {
                // web layer not ready: JS asks again at start
            }
        }
    }

    /** Earbud / headset / keyboard media buttons while the app is on screen: give them to the web player. */
    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent e) {
        String cmd = HccKeys.media(e.getKeyCode());
        if (cmd != null && HccMediaKeys.active()) {
            if (e.getAction() == android.view.KeyEvent.ACTION_DOWN && (e.getRepeatCount() == 0 || HccKeys.repeats(cmd))) HccMediaStorePlugin.dispatchBgAction(cmd);
            return true;
        }
        return super.dispatchKeyEvent(e);
    }

    /** Home / recents pressed while a video plays: go to Picture-in-Picture if the user enabled it. */
    @Override
    public void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (HccMediaStorePlugin.autoPip && Build.VERSION.SDK_INT >= 26) {
            try {
                if (!isInPictureInPictureMode()) enterPictureInPictureMode(HccMediaStorePlugin.pipParams(this));
            } catch (Exception ignored) {
                // PiP not allowed right now
            }
        }
    }

    /** Result of the system "move to Trash" dialog (public: widening access is always allowed when overriding). */
    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == HccMediaStorePlugin.REQ_TRASH) HccMediaStorePlugin.onTrashResult(resultCode);
        if (requestCode == HccMediaStorePlugin.REQ_MOVE) HccMediaStorePlugin.onMoveResult(this, resultCode);
        if (requestCode == HccMediaStorePlugin.REQ_RENAME) HccMediaStorePlugin.onRenameResult(this, resultCode);
        if (requestCode == 7320) {
            try {
                Class.forName("in.hcc.premiumvideoplayer.HccVaultPlugin").getMethod("onDeleteResult", int.class).invoke(null, resultCode);
            } catch (Throwable ignored) {
                // Vault plugin not in this build
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        HccMediaStorePlugin.dispatchPip(isInPictureInPictureMode);
        if (isInPictureInPictureMode) {
            if (pipReceiver == null) {
                pipReceiver = new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context c, Intent i) {
                        String a = i.getStringExtra("a");
                        if (a != null) HccMediaStorePlugin.dispatchPipAction(a);
                    }
                };
                IntentFilter f = new IntentFilter(HccMediaStorePlugin.PIP_ACTION);
                if (Build.VERSION.SDK_INT >= 33) registerReceiver(pipReceiver, f, Context.RECEIVER_NOT_EXPORTED);
                else registerReceiver(pipReceiver, f);
            }
        } else {
            dropPipReceiver();
        }
    }

    private BroadcastReceiver pipReceiver;

    private void dropPipReceiver() {
        if (pipReceiver != null) {
            try { unregisterReceiver(pipReceiver); } catch (Exception ignored) { /* already gone */ }
            pipReceiver = null;
        }
    }

    /** Android asks apps to free memory (low-end phones, many apps open): tell the web layer so it drops thumbnail caches. */
    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_RUNNING_LOW && getBridge() != null) {
            try {
                getBridge().triggerWindowJSEvent("hcclowmemory", "{\"level\":" + level + "}");
            } catch (Exception ignored) {
                // web layer not ready
            }
        }
    }

    @Override
    public void onDestroy() {
        dropPipReceiver();
        super.onDestroy();
    }
}
