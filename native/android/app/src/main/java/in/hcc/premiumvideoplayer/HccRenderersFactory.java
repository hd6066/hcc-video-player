package in.hcc.premiumvideoplayer;

import android.content.Context;
import android.os.Handler;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.mediacodec.MediaCodecInfo;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import androidx.media3.exoplayer.mediacodec.MediaCodecUtil;
import androidx.media3.exoplayer.video.VideoRendererEventListener;
import java.util.ArrayList;
import java.util.List;

/** Manual hardware / software video decoder choice for the native player. Part of the optional native-player build. */
public class HccRenderersFactory extends DefaultRenderersFactory {
    private final String pref;

    public HccRenderersFactory(Context c, String pref) {
        super(c);
        this.pref = pref == null ? "auto" : pref;
        setEnableDecoderFallback(true);
    }

    @Override
    protected void buildVideoRenderers(Context context, int extensionRendererMode, MediaCodecSelector selector, boolean enableDecoderFallback,
                                       Handler eventHandler, VideoRendererEventListener eventListener, long allowedVideoJoiningTimeMs, ArrayList<Renderer> out) {
        MediaCodecSelector chosen = selector;
        if ("hw".equals(pref) || "sw".equals(pref)) {
            final boolean hw = "hw".equals(pref);
            chosen = (mimeType, secure, tunneling) -> {
                List<MediaCodecInfo> all = MediaCodecUtil.getDecoderInfos(mimeType, secure, tunneling);
                List<MediaCodecInfo> first = new ArrayList<>();
                List<MediaCodecInfo> rest = new ArrayList<>();
                for (MediaCodecInfo i : all) {
                    boolean match = hw ? i.hardwareAccelerated : i.softwareOnly;
                    if (match) first.add(i);
                    else rest.add(i);
                }
                first.addAll(rest); // the other kind stays as a fallback so the file still plays
                return first;
            };
        }
        super.buildVideoRenderers(context, extensionRendererMode, chosen, enableDecoderFallback, eventHandler, eventListener, allowedVideoJoiningTimeMs, out);
    }
}
