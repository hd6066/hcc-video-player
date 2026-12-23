package in.hcc.premiumvideoplayer;

import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.ForwardingAudioSink;
import java.nio.ByteBuffer;

/**
 * Audio delay for the native player. Every audio buffer is handed to the real sink with its timestamp moved by the delay.
 * The player clock follows the audio, so the picture is then shown that much earlier (plus) or later (minus) than the sound.
 * A new delay is taken over at the next flush (a seek), reset or discontinuity, never in the middle of a buffer.
 * Optional file: if it fails to compile the CI build drops it and the player runs without audio delay.
 */
public final class HccDelaySink extends ForwardingAudioSink {
    public HccDelaySink(AudioSink sink) {
        super(sink);
        HccAudioDelay.activeMs = HccAudioDelay.pendingMs;
        HccAudioDelay.installed = true;
    }

    private static void latch() {
        HccAudioDelay.activeMs = HccAudioDelay.pendingMs;
    }

    @Override
    public boolean handleBuffer(ByteBuffer buffer, long presentationTimeUs, int encodedAccessUnitCount) {
        try {
            return super.handleBuffer(buffer, presentationTimeUs + HccAudioDelay.activeMs * 1000L, encodedAccessUnitCount);
        } catch (Exception e) {
            // the interface declares checked exceptions that the caller (the audio renderer) handles by their real type
            throw HccDelaySink.<RuntimeException>sneaky(e);
        }
    }

    @Override
    public void flush() {
        latch();
        super.flush();
    }

    @Override
    public void reset() {
        latch();
        super.reset();
    }

    @Override
    public void handleDiscontinuity() {
        latch();
        super.handleDiscontinuity();
    }

    @SuppressWarnings("unchecked")
    private static <T extends Throwable> RuntimeException sneaky(Throwable t) throws T {
        throw (T) t;
    }
}
