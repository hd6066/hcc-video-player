package in.hcc.premiumvideoplayer;

/**
 * Shared state for the optional native audio delay. No Media3 types here, so this file always compiles.
 * NativePlayerActivity writes it; HccDelaySink (optional file) reads it.
 */
public final class HccAudioDelay {
    private HccAudioDelay() {}

    /** Set by the sink when it is built. Stays false when the optional sink classes were left out of the build. */
    public static volatile boolean installed = false;
    /** Wanted delay in ms: plus = sound later than the picture, minus = sound earlier. Takes effect at the next flush / discontinuity. */
    public static volatile int pendingMs = 0;
    /** Delay the sink is using right now. */
    public static volatile int activeMs = 0;

    public static void set(int ms) {
        pendingMs = Math.max(-2000, Math.min(2000, ms));
    }

    public static void reset() {
        installed = false;
        pendingMs = 0;
        activeMs = 0;
    }
}
