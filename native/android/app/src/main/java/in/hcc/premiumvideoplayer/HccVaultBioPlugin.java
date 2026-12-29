package in.hcc.premiumvideoplayer;

import android.content.Context;
import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.DataInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.security.KeyStore;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Fingerprint unlock for the main section of the encrypted Vault. Optional: MainActivity registers it by reflection and CI can
 * drop it without touching the rest of the Vault.
 *
 * The open keys of section 1 are sealed (AES-GCM) with a key inside the Android Keystore that can only be used after a strong
 * fingerprint check (the check unlocks the cipher itself, it is not a yes/no answer), and that Android destroys when a new
 * fingerprint is enrolled. The sealed copy stays in this app's no-backup folder: it is gone after uninstall and is in no export.
 */
@CapacitorPlugin(name = "HccVaultBio")
public class HccVaultBioPlugin extends Plugin {
    private static final String ALIAS = "hcc_vault_bio";
    private static final String STORE = "AndroidKeyStore";

    private interface Use {
        void run(Cipher cipher) throws Exception;
    }

    private File blob() {
        return new File(getContext().getNoBackupFilesDir(), "vault_bio.bin");
    }

    private static boolean supported(Context c) {
        try {
            return Build.VERSION.SDK_INT >= 30
                && BiometricManager.from(c).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS;
        } catch (Throwable t) {
            return false;
        }
    }

    private static KeyStore store() throws Exception {
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        return ks;
    }

    private void forget() {
        blob().delete();
        try {
            KeyStore ks = store();
            if (ks.containsAlias(ALIAS)) ks.deleteEntry(ALIAS);
        } catch (Exception ignored) {
            // without the sealed copy a left-over key opens nothing
        }
    }

    private boolean isOn() {
        try {
            return blob().isFile() && store().containsAlias(ALIAS);
        } catch (Exception e) {
            return false;
        }
    }

    private static void answer(PluginCall call, boolean ok, String reason) {
        JSObject o = new JSObject();
        o.put("ok", ok);
        o.put("reason", reason);
        call.resolve(o);
    }

    @PluginMethod
    public void bioStatus(PluginCall call) {
        JSObject o = new JSObject();
        o.put("supported", supported(getContext()));
        o.put("on", isOn());
        call.resolve(o);
    }

    @PluginMethod
    public void bioDisable(PluginCall call) {
        forget();
        answer(call, true, "off");
    }

    /** Turn on: section 1 must be open (PIN typed). */
    @PluginMethod
    public void bioEnable(PluginCall call) {
        if (!supported(getContext())) {
            answer(call, false, "unsupported");
            return;
        }
        final byte[] keys = HccVaultCrypto.exportKeys();
        if (keys == null) {
            answer(call, false, "locked");
            return;
        }
        try {
            forget();
            KeyGenParameterSpec.Builder b = new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .setUserAuthenticationRequired(true)
                .setInvalidatedByBiometricEnrollment(true);
            if (Build.VERSION.SDK_INT >= 30) b.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG);
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
            kg.init(b.build());
            SecretKey key = kg.generateKey();
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key);
            ask(call, "Turn on fingerprint unlock", c, new Use() {
                @Override
                public void run(Cipher cipher) throws Exception {
                    try {
                        byte[] sealed = cipher.doFinal(keys);
                        byte[] iv = cipher.getIV();
                        FileOutputStream out = new FileOutputStream(blob());
                        try {
                            out.write(iv.length);
                            out.write(iv);
                            out.write(sealed);
                        } finally {
                            out.close();
                        }
                    } finally {
                        Arrays.fill(keys, (byte) 0);
                    }
                }
            }, keys);
        } catch (Exception e) {
            Arrays.fill(keys, (byte) 0);
            forget();
            answer(call, false, "failed: " + e.getMessage());
        }
    }

    /** Open section 1 with the fingerprint. reason: ok, off, changed (fingerprints changed), stale (Vault keys changed), cancel. */
    @PluginMethod
    public void bioUnlock(PluginCall call) {
        if (!HccVaultCrypto.hasAccess()) {
            answer(call, false, "noaccess");
            return;
        }
        if (!supported(getContext()) || !isOn()) {
            answer(call, false, "off");
            return;
        }
        final byte[] iv;
        final byte[] sealed;
        try {
            File f = blob();
            if (f.length() > 65536) throw new IOException("too large");
            DataInputStream in = new DataInputStream(new FileInputStream(f));
            try {
                iv = new byte[in.readUnsignedByte()];
                in.readFully(iv);
                sealed = new byte[(int) f.length() - 1 - iv.length];
                in.readFully(sealed);
            } finally {
                in.close();
            }
        } catch (Exception e) {
            forget();
            answer(call, false, "changed");
            return;
        }
        try {
            SecretKey key = (SecretKey) store().getKey(ALIAS, null);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
            ask(call, "Unlock the Vault", c, new Use() {
                @Override
                public void run(Cipher cipher) throws Exception {
                    byte[] keys = cipher.doFinal(sealed);
                    String r;
                    try {
                        r = HccVaultCrypto.importKeys(keys);
                    } finally {
                        Arrays.fill(keys, (byte) 0);
                    }
                    if (!"ok".equals(r)) throw new IllegalStateException(r);
                }
            }, null);
        } catch (Exception e) {
            // a new fingerprint was enrolled (the key is destroyed for good), or the key is gone
            forget();
            answer(call, false, "changed");
        }
    }

    /** Shows the fingerprint sheet; `use` runs with the unlocked cipher. `wipe` is cleared when the sheet is dismissed. */
    private void ask(final PluginCall call, final String title, final Cipher cipher, final Use use, final byte[] wipe) {
        final FragmentActivity act = (FragmentActivity) getActivity();
        act.runOnUiThread(new Runnable() {
            @Override
            public void run() {
                try {
                    BiometricPrompt prompt = new BiometricPrompt(act, ContextCompat.getMainExecutor(act), new BiometricPrompt.AuthenticationCallback() {
                        @Override
                        public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                            try {
                                use.run(result.getCryptoObject().getCipher());
                                answer(call, true, "ok");
                            } catch (IllegalStateException stale) {
                                forget();
                                answer(call, false, "stale");
                            } catch (Exception e) {
                                forget();
                                answer(call, false, "failed: " + e.getMessage());
                            }
                        }

                        @Override
                        public void onAuthenticationError(int errorCode, CharSequence errString) {
                            if (wipe != null) {
                                Arrays.fill(wipe, (byte) 0);
                                forget();
                            }
                            answer(call, false, "cancel");
                        }
                    });
                    BiometricPrompt.PromptInfo info = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(title)
                        .setNegativeButtonText("Use PIN")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                        .build();
                    prompt.authenticate(info, new BiometricPrompt.CryptoObject(cipher));
                } catch (Exception e) {
                    if (wipe != null) {
                        Arrays.fill(wipe, (byte) 0);
                        forget();
                    }
                    answer(call, false, "failed: " + e.getMessage());
                }
            }
        });
    }
}
