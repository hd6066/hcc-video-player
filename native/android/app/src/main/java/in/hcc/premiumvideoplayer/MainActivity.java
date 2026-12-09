package in.hcc.premiumvideoplayer;

import android.app.PictureInPictureParams;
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
                enterPictureInPictureMode(HccMediaStorePlugin.pipParams());
            } catch (Exception ignored) {
                // PiP not allowed right now
            }
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        HccMediaStorePlugin.dispatchPip(isInPictureInPictureMode);
    }
}
