package in.hcc.premiumvideoplayer;

import android.view.KeyEvent;

/** Which player command a hardware button stands for. No state, so it can be checked outside a phone. */
final class HccKeys {
    private HccKeys() {}

    /** Media buttons of earbuds, headsets, remotes and keyboards. */
    static String media(int code) {
        switch (code) {
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
                return "toggle";
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                return "play";
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
            case KeyEvent.KEYCODE_MEDIA_STOP:
                return "pause";
            case KeyEvent.KEYCODE_MEDIA_NEXT:
                return "next";
            case KeyEvent.KEYCODE_MEDIA_PREVIOUS:
                return "prev";
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                return "forward";
            case KeyEvent.KEYCODE_MEDIA_REWIND:
                return "rewind";
            default:
                return null;
        }
    }

    /** Extra keys of a real typing keyboard. TV / phone remotes are left alone so their arrows still move between buttons. */
    static String keyboard(int code) {
        switch (code) {
            case KeyEvent.KEYCODE_SPACE:
            case KeyEvent.KEYCODE_K:
                return "toggle";
            case KeyEvent.KEYCODE_DPAD_LEFT:
                return "rewind";
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                return "forward";
            case KeyEvent.KEYCODE_J:
                return "back10";
            case KeyEvent.KEYCODE_L:
                return "forward10";
            case KeyEvent.KEYCODE_DPAD_UP:
                return "volUp";
            case KeyEvent.KEYCODE_DPAD_DOWN:
                return "volDown";
            case KeyEvent.KEYCODE_M:
                return "mute";
            case KeyEvent.KEYCODE_N:
                return "next";
            case KeyEvent.KEYCODE_P:
                return "prev";
            case KeyEvent.KEYCODE_LEFT_BRACKET:
                return "slower";
            case KeyEvent.KEYCODE_RIGHT_BRACKET:
                return "faster";
            default:
                return null;
        }
    }

    static String command(int code, boolean typingKeyboard) {
        String c = media(code);
        if (c == null && typingKeyboard) c = keyboard(code);
        return c;
    }

    /** Commands that keep working while the key is held down. */
    static boolean repeats(String c) {
        return "forward".equals(c) || "rewind".equals(c) || "forward10".equals(c) || "back10".equals(c) || "volUp".equals(c) || "volDown".equals(c);
    }
}
