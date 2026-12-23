package in.hcc.premiumvideoplayer;

import android.content.Context;
import android.os.Handler;
import androidx.media3.exoplayer.Renderer;
import androidx.media3.exoplayer.audio.AudioRendererEventListener;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.mediacodec.MediaCodecSelector;
import java.util.ArrayList;

/** Same as HccRenderersFactory, plus the audio delay sink. Optional: NativePlayerActivity looks it up by name and falls back to the plain factory. */
public class HccDelayRenderersFactory extends HccRenderersFactory {
    public HccDelayRenderersFactory(Context c, String pref) {
        super(c, pref);
    }

    @Override
    protected void buildAudioRenderers(Context context, int extensionRendererMode, MediaCodecSelector mediaCodecSelector, boolean enableDecoderFallback,
                                       AudioSink audioSink, Handler eventHandler, AudioRendererEventListener eventListener, ArrayList<Renderer> out) {
        AudioSink use = audioSink == null ? null : new HccDelaySink(audioSink);
        super.buildAudioRenderers(context, extensionRendererMode, mediaCodecSelector, enableDecoderFallback, use, eventHandler, eventListener, out);
    }
}
