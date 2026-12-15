package in.hcc.premiumvideoplayer;

import android.app.PictureInPictureParams;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.util.Rational;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(HccMediaStorePlugin.class);
        super.onCreate(savedInstanceState);
        getBridge().setWebViewClient(new MediaWebViewClient(getBridge()));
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
