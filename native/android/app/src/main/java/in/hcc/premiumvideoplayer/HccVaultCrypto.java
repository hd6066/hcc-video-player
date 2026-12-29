package in.hcc.premiumvideoplayer;

import android.os.Build;
import android.os.Environment;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.nio.charset.Charset;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import javax.crypto.BadPaddingException;
import javax.crypto.Cipher;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Encrypted Vault storage in /storage/emulated/0/.HCC_Vault (survives uninstall; needs "All files access").
 *
 * File: 32-byte header + AES-256-CTR data. Header: "HCV1", version, key id, kind, ext length, 16-byte IV, 8 bytes of extension.
 * Keys: every Vault section has one random 256-bit key. It is stored in keys.json wrapped (AES-GCM) with a key derived from that
 * section's PIN (PBKDF2-HmacSHA256). The unwrapped keys exist only in memory while the Vault is open.
 * A file's metadata (name, folder, duration ...) is kept in an encrypted sidecar "<file>.hcm" so a reinstall can rebuild the Vault.
 * This class has no Capacitor or Media3 dependency; everything else that touches the Vault goes through it.
 */
public final class HccVaultCrypto {
    public static final int HEADER = 32;
    public static final String EXT = ".hcv";
    public static final String META = ".hcm";
    static final int KDF_ITER = 150000;
    private static final Charset UTF8 = Charset.forName("UTF-8");
    private static final SecureRandom RND = new SecureRandom();
    private static final Object LOCK = new Object();
    private static final Map<Integer, byte[]> KEYS = new HashMap<Integer, byte[]>();
    private static final int[] WRITE_KID = new int[3];
    private static final Map<Integer, Integer> KID_SECTION = new HashMap<Integer, Integer>();
    private static int players = 0;
    private static boolean lockPending = false;

    private HccVaultCrypto() {
    }

    /* ---------------- location and permission ---------------- */

    /** "All files access" (Android 11+). Without it the encrypted folder cannot be reached. */
    public static boolean hasAccess() {
        try {
            return Build.VERSION.SDK_INT >= 30 && Environment.isExternalStorageManager();
        } catch (Throwable t) {
            return false;
        }
    }

    public static File root() {
        return new File(Environment.getExternalStorageDirectory(), ".HCC_Vault");
    }

    public static File ensureRoot() throws IOException {
        File r = root();
        if (!r.isDirectory() && !r.mkdirs() && !r.isDirectory()) throw new IOException("Could not create " + r.getAbsolutePath());
        File nm = new File(r, ".nomedia");
        if (!nm.exists()) {
            try {
                nm.createNewFile();
            } catch (IOException ignored) {
                // the folder still works; the Gallery may just index it
            }
        }
        return r;
    }

    public static boolean validName(String f) {
        return f != null && f.matches("[A-Za-z0-9._-]{1,200}") && !f.startsWith(".");
    }

    public static boolean isEnc(String f) {
        return f != null && f.endsWith(EXT);
    }

    public static File fileFor(String name) {
        return new File(root(), name);
    }

    public static File metaFor(File data) {
        String n = data.getName();
        if (n.endsWith(EXT)) n = n.substring(0, n.length() - EXT.length());
        return new File(data.getParentFile(), n + META);
    }

    /** A random file name: it says nothing about the content. */
    public static String newName() {
        byte[] b = new byte[8];
        RND.nextBytes(b);
        StringBuilder s = new StringBuilder("v");
        for (int i = 0; i < b.length; i++) s.append(String.format("%02x", b[i] & 0xff));
        return s.append(EXT).toString();
    }

    public static int fileCount() {
        try {
            String[] l = root().list();
            int n = 0;
            if (l != null) for (int i = 0; i < l.length; i++) if (l[i].endsWith(EXT)) n++;
            return n;
        } catch (Throwable t) {
            return 0;
        }
    }

    public static boolean hasKeys() {
        try {
            return new File(root(), "keys.json").isFile() || new File(root(), "keys.bak").isFile();
        } catch (Throwable t) {
            return false;
        }
    }

    public static long freeSpace() {
        try {
            return Environment.getExternalStorageDirectory().getUsableSpace();
        } catch (Throwable t) {
            return 0;
        }
    }

    /* ---------------- small helpers ---------------- */

    private static String b64(byte[] b) {
        return Base64.encodeToString(b, Base64.NO_WRAP);
    }

    private static byte[] unb64(String s) {
        return Base64.decode(s, Base64.NO_WRAP);
    }

    private static void wipe(byte[] b) {
        if (b != null) Arrays.fill(b, (byte) 0);
    }

    private static byte[] kdf(String pin, byte[] salt, int iter) throws GeneralSecurityException {
        SecretKeyFactory f = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256");
        return f.generateSecret(new PBEKeySpec(pin.toCharArray(), salt, iter, 256)).getEncoded();
    }

    private static byte[] gcmSeal(byte[] key, byte[] iv, byte[] plain) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        return c.doFinal(plain);
    }

    private static byte[] gcmOpen(byte[] key, byte[] iv, byte[] sealed) throws GeneralSecurityException {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        return c.doFinal(sealed);
    }

    private static byte[] readAllBytes(File f, long max) throws IOException {
        if (f.length() > max) throw new IOException("File too large");
        FileInputStream in = new FileInputStream(f);
        try {
            ByteArrayOutputStream o = new ByteArrayOutputStream((int) Math.max(16, f.length()));
            byte[] buf = new byte[16384];
            int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            return o.toByteArray();
        } finally {
            in.close();
        }
    }

    /* ---------------- key file ---------------- */

    private static JSONObject readKeys() throws Exception {
        File f = new File(root(), "keys.json");
        if (!f.isFile()) {
            File b = new File(root(), "keys.bak");
            if (!b.isFile()) return null;
            f = b;
        }
        return new JSONObject(new String(readAllBytes(f, 1024 * 1024), UTF8));
    }

    private static void writeKeys(JSONObject j) throws IOException {
        File r = ensureRoot();
        File tmp = new File(r, "keys.tmp");
        FileOutputStream out = new FileOutputStream(tmp);
        try {
            out.write(j.toString().getBytes(UTF8));
            out.flush();
            out.getFD().sync();
        } finally {
            out.close();
        }
        File cur = new File(r, "keys.json");
        File bak = new File(r, "keys.bak");
        if (cur.isFile()) {
            if (bak.exists()) bak.delete();
            cur.renameTo(bak);
        }
        if (!tmp.renameTo(cur)) throw new IOException("Could not save the Vault key file");
    }

    private static int nextKid(JSONObject j) {
        int max = 0;
        JSONObject slots = j.optJSONObject("slots");
        if (slots != null) {
            for (int s = 1; s <= 2; s++) {
                JSONObject o = slots.optJSONObject(String.valueOf(s));
                if (o != null) max = Math.max(max, o.optInt("kid", 0));
            }
        }
        JSONArray ring = j.optJSONArray("ring");
        if (ring != null) for (int i = 0; i < ring.length(); i++) max = Math.max(max, ring.optJSONObject(i).optInt("kid", 0));
        return max + 1;
    }

    private static void loadRing(JSONObject j, byte[] k1) throws Exception {
        JSONArray ring = j.optJSONArray("ring");
        if (ring == null) return;
        for (int i = 0; i < ring.length(); i++) {
            JSONObject e = ring.getJSONObject(i);
            try {
                KEYS.put(e.getInt("kid"), gcmOpen(k1, unb64(e.getString("iv")), unb64(e.getString("wrap"))));
                KID_SECTION.put(e.getInt("kid"), 1);
            } catch (BadPaddingException bad) {
                // a damaged ring entry: the files of that key stay locked, everything else opens
            }
        }
    }

    /* ---------------- unlock / lock ---------------- */

    /**
     * Opens one section with its PIN. Returns "ok", "created" (first time: a new random key was made and wrapped), "badpin"
     * or "nokeys" (create == false and this section has no key yet).
     */
    public static String unlock(int section, String pin, boolean create) throws Exception {
        if (section < 1 || section > 2 || pin == null || pin.isEmpty()) return "badpin";
        synchronized (LOCK) {
            ensureRoot();
            JSONObject j = readKeys();
            if (j == null) {
                if (!create) return "nokeys";
                j = new JSONObject();
                j.put("v", 1);
                j.put("vid", newVaultId());
                j.put("slots", new JSONObject());
            }
            JSONObject slots = j.optJSONObject("slots");
            if (slots == null) {
                slots = new JSONObject();
                j.put("slots", slots);
            }
            JSONObject s = slots.optJSONObject(String.valueOf(section));
            lockPending = false;
            if (s == null) {
                if (!create) return "nokeys";
                int kid = nextKid(j);
                byte[] k = new byte[32];
                RND.nextBytes(k);
                byte[] salt = new byte[16];
                RND.nextBytes(salt);
                byte[] iv = new byte[12];
                RND.nextBytes(iv);
                byte[] kek = kdf(pin, salt, KDF_ITER);
                JSONObject n = new JSONObject();
                n.put("kid", kid);
                n.put("salt", b64(salt));
                n.put("it", KDF_ITER);
                n.put("iv", b64(iv));
                n.put("wrap", b64(gcmSeal(kek, iv, k)));
                wipe(kek);
                slots.put(String.valueOf(section), n);
                writeKeys(j);
                KEYS.put(kid, k);
                KID_SECTION.put(kid, section);
                WRITE_KID[section] = kid;
                return "created";
            }
            byte[] kek = kdf(pin, unb64(s.getString("salt")), s.optInt("it", KDF_ITER));
            byte[] k;
            try {
                k = gcmOpen(kek, unb64(s.getString("iv")), unb64(s.getString("wrap")));
            } catch (BadPaddingException bad) {
                return "badpin";
            } finally {
                wipe(kek);
            }
            int kid = s.getInt("kid");
            KEYS.put(kid, k);
            KID_SECTION.put(kid, section);
            WRITE_KID[section] = kid;
            if (section == 1) loadRing(j, k);
            return "ok";
        }
    }

    /** Tries the PIN against every section that has a key. Returns the section (1 or 2), 0 for a wrong PIN, -1 when there are no keys at all. */
    public static int unlockAny(String pin) throws Exception {
        boolean any = false;
        for (int s = 1; s <= 2; s++) {
            String r = unlock(s, pin, false);
            if ("ok".equals(r)) return s;
            if (!"nokeys".equals(r)) any = true;
        }
        return any ? 0 : -1;
    }

    /** Forgets every key in memory. While the native player is open the wipe waits until it closes. Returns true when done now. */
    public static boolean lock() {
        synchronized (LOCK) {
            if (players > 0) {
                lockPending = true;
                return false;
            }
            wipeAll();
            return true;
        }
    }

    private static void wipeAll() {
        for (byte[] k : KEYS.values()) wipe(k);
        KEYS.clear();
        KID_SECTION.clear();
        WRITE_KID[1] = 0;
        WRITE_KID[2] = 0;
        lockPending = false;
    }

    /** The native player calls these (by reflection) so keys stay while a video plays. */
    public static void retain() {
        synchronized (LOCK) {
            players++;
        }
    }

    public static void release() {
        synchronized (LOCK) {
            if (players > 0) players--;
            if (players == 0 && lockPending) wipeAll();
        }
    }

    public static boolean unlocked(int section) {
        synchronized (LOCK) {
            return section >= 1 && section <= 2 && WRITE_KID[section] != 0 && KEYS.containsKey(WRITE_KID[section]);
        }
    }

    public static int writeKid(int section) {
        synchronized (LOCK) {
            return section >= 1 && section <= 2 ? WRITE_KID[section] : 0;
        }
    }

    /** Which Vault section a key belongs to (1 or 2), 0 when that key is not open. */
    public static int sectionOf(int kid) {
        synchronized (LOCK) {
            Integer v = KID_SECTION.get(kid);
            return v == null || !KEYS.containsKey(kid) ? 0 : v.intValue();
        }
    }

    static byte[] keyFor(int kid) {
        synchronized (LOCK) {
            byte[] k = KEYS.get(kid);
            return k == null ? null : k.clone();
        }
    }

    /** Re-locks a section's key with a new PIN. Returns "ok", "badpin" or "nokeys". */
    public static String rewrap(int section, String oldPin, String newPin) throws Exception {
        if (section < 1 || section > 2 || newPin == null || newPin.isEmpty()) return "badpin";
        synchronized (LOCK) {
            JSONObject j = readKeys();
            if (j == null) return "nokeys";
            JSONObject slots = j.optJSONObject("slots");
            JSONObject s = slots == null ? null : slots.optJSONObject(String.valueOf(section));
            if (s == null) return "nokeys";
            byte[] kek = kdf(oldPin == null ? "" : oldPin, unb64(s.getString("salt")), s.optInt("it", KDF_ITER));
            byte[] k;
            try {
                k = gcmOpen(kek, unb64(s.getString("iv")), unb64(s.getString("wrap")));
            } catch (BadPaddingException bad) {
                return "badpin";
            } finally {
                wipe(kek);
            }
            byte[] salt = new byte[16];
            RND.nextBytes(salt);
            byte[] iv = new byte[12];
            RND.nextBytes(iv);
            byte[] nk = kdf(newPin, salt, KDF_ITER);
            s.put("salt", b64(salt));
            s.put("it", KDF_ITER);
            s.put("iv", b64(iv));
            s.put("wrap", b64(gcmSeal(nk, iv, k)));
            wipe(nk);
            wipe(k);
            writeKeys(j);
            return "ok";
        }
    }

    /**
     * Second password removed: its key moves into section 1's key ring (wrapped with section 1's key), so those files open with the main PIN.
     * Section 1 must be open. Returns "ok", "nokeys" (the second section never had a key), "badpin" or "locked".
     */
    public static String merge2(String pin2) throws Exception {
        synchronized (LOCK) {
            JSONObject j = readKeys();
            if (j == null) return "nokeys";
            JSONObject slots = j.optJSONObject("slots");
            JSONObject s2 = slots == null ? null : slots.optJSONObject("2");
            if (s2 == null) return "nokeys";
            byte[] k1 = KEYS.get(WRITE_KID[1]);
            if (WRITE_KID[1] == 0 || k1 == null) return "locked";
            byte[] kek = kdf(pin2 == null ? "" : pin2, unb64(s2.getString("salt")), s2.optInt("it", KDF_ITER));
            byte[] k2;
            try {
                k2 = gcmOpen(kek, unb64(s2.getString("iv")), unb64(s2.getString("wrap")));
            } catch (BadPaddingException bad) {
                return "badpin";
            } finally {
                wipe(kek);
            }
            byte[] iv = new byte[12];
            RND.nextBytes(iv);
            JSONArray ring = j.optJSONArray("ring");
            if (ring == null) {
                ring = new JSONArray();
                j.put("ring", ring);
            }
            JSONObject e = new JSONObject();
            e.put("kid", s2.getInt("kid"));
            e.put("iv", b64(iv));
            e.put("wrap", b64(gcmSeal(k1, iv, k2)));
            ring.put(e);
            slots.remove("2");
            writeKeys(j);
            KEYS.put(s2.getInt("kid"), k2);
            KID_SECTION.put(s2.getInt("kid"), 1);
            WRITE_KID[2] = 0;
            return "ok";
        }
    }

    /** Deletes the key file when no encrypted file is left. Returns "ok", "hasfiles" or "nokeys". */
    public static String reset() {
        synchronized (LOCK) {
            if (fileCount() > 0) return "hasfiles";
            File a = new File(root(), "keys.json");
            File b = new File(root(), "keys.bak");
            boolean had = a.exists() || b.exists();
            a.delete();
            b.delete();
            wipeAll();
            return had ? "ok" : "nokeys";
        }
    }

    /* ---------------- fingerprint unlock support (HccVaultBioPlugin) ---------------- */

    /**
     * The open keys of section 1, packed so the caller can seal them with a Keystore key. Null when section 1 is not open.
     * The caller wipes the returned bytes. Section 2 is never exported.
     */
    static byte[] exportKeys() {
        synchronized (LOCK) {
            if (WRITE_KID[1] == 0 || !KEYS.containsKey(WRITE_KID[1])) return null;
            String vid = ensureVaultId();
            if (vid.isEmpty()) return null;
            int n = 0;
            for (Integer kid : KEYS.keySet()) if (Integer.valueOf(1).equals(KID_SECTION.get(kid))) n++;
            byte[] v = vid.getBytes(UTF8);
            java.nio.ByteBuffer b = java.nio.ByteBuffer.allocate(1 + v.length + 8 + n * 36);
            b.put((byte) v.length).put(v).putInt(WRITE_KID[1]).putInt(n);
            for (Map.Entry<Integer, byte[]> e : KEYS.entrySet()) {
                if (!Integer.valueOf(1).equals(KID_SECTION.get(e.getKey()))) continue;
                b.putInt(e.getKey().intValue()).put(e.getValue(), 0, 32);
            }
            return b.array();
        }
    }

    /**
     * Opens section 1 with keys packed by exportKeys(). "stale" when the key file is no longer the one they were packed from
     * (other Vault, key reset, second section merged in since): the PIN is needed again.
     */
    static String importKeys(byte[] packed) {
        synchronized (LOCK) {
            Map<Integer, byte[]> got = new HashMap<Integer, byte[]>();
            try {
                java.nio.ByteBuffer b = java.nio.ByteBuffer.wrap(packed);
                byte[] v = new byte[b.get() & 0xff];
                b.get(v);
                int write = b.getInt();
                int n = b.getInt();
                if (n < 1 || n > 1000) return "stale";
                for (int i = 0; i < n; i++) {
                    int kid = b.getInt();
                    byte[] k = new byte[32];
                    b.get(k);
                    got.put(kid, k);
                }
                JSONObject j = readKeys();
                if (j == null || !new String(v, UTF8).equals(j.optString("vid", ""))) return "stale";
                JSONObject slots = j.optJSONObject("slots");
                JSONObject s = slots == null ? null : slots.optJSONObject("1");
                if (s == null || s.getInt("kid") != write || !got.containsKey(write)) return "stale";
                JSONArray ring = j.optJSONArray("ring");
                if (ring != null) for (int i = 0; i < ring.length(); i++) {
                    if (!got.containsKey(ring.getJSONObject(i).getInt("kid"))) return "stale";
                }
                for (Map.Entry<Integer, byte[]> e : got.entrySet()) {
                    KEYS.put(e.getKey(), e.getValue().clone());
                    KID_SECTION.put(e.getKey(), 1);
                }
                WRITE_KID[1] = write;
                lockPending = false;
                return "ok";
            } catch (Exception e) {
                return "stale";
            } finally {
                for (byte[] k : got.values()) wipe(k);
            }
        }
    }

    /* ---------------- backup support: which Vault a key file belongs to, which key ids it covers ---------------- */

    private static String newVaultId() {
        byte[] b = new byte[16];
        RND.nextBytes(b);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < b.length; i++) sb.append(String.format("%02x", b[i] & 0xff));
        return sb.toString();
    }

    /** The random id of this phone's Vault key set ("" when there is no key file or it has no id yet). */
    public static String vaultId() {
        synchronized (LOCK) {
            try {
                JSONObject j = readKeys();
                return j == null ? "" : j.optString("vid", "");
            } catch (Exception e) {
                return "";
            }
        }
    }

    /** Gives an older key file (made before backups existed) an id. Returns the id, or "" when there is no key file. */
    public static String ensureVaultId() {
        synchronized (LOCK) {
            try {
                JSONObject j = readKeys();
                if (j == null) return "";
                String v = j.optString("vid", "");
                if (v.isEmpty()) {
                    v = newVaultId();
                    j.put("vid", v);
                    writeKeys(j);
                }
                return v;
            } catch (Exception e) {
                return "";
            }
        }
    }

    /** Key ids that a key file (given as its bytes) can open: both sections and the key ring. Null when it cannot be read. */
    public static Set<Integer> kidsIn(byte[] keysJson) {
        try {
            JSONObject j = new JSONObject(new String(keysJson, UTF8));
            Set<Integer> out = new HashSet<Integer>();
            JSONObject slots = j.optJSONObject("slots");
            if (slots != null) {
                for (int s = 1; s <= 2; s++) {
                    JSONObject o = slots.optJSONObject(String.valueOf(s));
                    if (o != null) out.add(Integer.valueOf(o.getInt("kid")));
                }
            }
            JSONArray ring = j.optJSONArray("ring");
            if (ring != null) for (int i = 0; i < ring.length(); i++) out.add(Integer.valueOf(ring.getJSONObject(i).getInt("kid")));
            return out;
        } catch (Exception e) {
            return null;
        }
    }

    /** The Vault id stored inside a key file given as bytes ("" if none or unreadable). */
    public static String vaultIdIn(byte[] keysJson) {
        try {
            return new JSONObject(new String(keysJson, UTF8)).optString("vid", "");
        } catch (Exception e) {
            return "";
        }
    }

    /** This phone's own key ids (read from its key file). Empty when there is no key file. */
    public static Set<Integer> localKids() {
        synchronized (LOCK) {
            try {
                File f = new File(root(), "keys.json");
                if (!f.isFile()) f = new File(root(), "keys.bak");
                if (!f.isFile()) return new HashSet<Integer>();
                Set<Integer> k = kidsIn(readAllBytes(f, 1024 * 1024));
                return k == null ? new HashSet<Integer>() : k;
            } catch (Exception e) {
                return new HashSet<Integer>();
            }
        }
    }

    /** Key id from the first bytes of an encrypted file, or -1 when they are not a Vault file header. */
    public static int kidOfHeader(byte[] h, int n) {
        if (h == null || n < HEADER) return -1;
        if (h[0] != 'H' || h[1] != 'C' || h[2] != 'V' || h[3] != '1') return -1;
        return h[5] & 0xff;
    }

    /**
     * Replaces this phone's key file with the given one (from a backup). Only for a phone with no encrypted files.
     * The old keys are wiped from memory first. Writes keys.bak as well when given.
     */
    public static void installKeys(byte[] json, byte[] bak) throws IOException {
        synchronized (LOCK) {
            wipeAll();
            File r = ensureRoot();
            File tj = new File(r, "keys.json.part");
            File tb = new File(r, "keys.bak.part");
            writeBytes(tj, json);
            if (bak != null) writeBytes(tb, bak);
            File a = new File(r, "keys.json");
            File b = new File(r, "keys.bak");
            if (a.exists()) a.delete();
            if (b.exists()) b.delete();
            if (!tj.renameTo(a)) throw new IOException("Could not save the key file");
            if (bak != null && !tb.renameTo(b)) {
                tb.delete();
            }
        }
    }

    private static void writeBytes(File f, byte[] data) throws IOException {
        FileOutputStream out = new FileOutputStream(f);
        try {
            out.write(data);
            out.flush();
            out.getFD().sync();
        } finally {
            out.close();
        }
    }

    /* ---------------- files ---------------- */

    public static final class Info {
        public int kid;
        public int kind;
        public String ext;
        public byte[] iv;
    }

    public static Info readInfo(File f) throws IOException {
        FileInputStream in = new FileInputStream(f);
        try {
            byte[] h = new byte[HEADER];
            int got = 0;
            while (got < HEADER) {
                int n = in.read(h, got, HEADER - got);
                if (n < 0) throw new IOException("Not a Vault file");
                got += n;
            }
            if (h[0] != 'H' || h[1] != 'C' || h[2] != 'V' || h[3] != '1') throw new IOException("Not a Vault file");
            Info i = new Info();
            i.kid = h[5] & 0xff;
            i.kind = h[6] & 0xff;
            int el = Math.min(8, h[7] & 0xff);
            i.ext = new String(h, 24, el, UTF8);
            i.iv = Arrays.copyOfRange(h, 8, 24);
            return i;
        } finally {
            in.close();
        }
    }

    public static long plainLength(File f) {
        return Math.max(0, f.length() - HEADER);
    }

    private static byte[] makeHeader(int kid, int kind, String ext, byte[] iv) {
        byte[] h = new byte[HEADER];
        h[0] = 'H';
        h[1] = 'C';
        h[2] = 'V';
        h[3] = '1';
        h[4] = 1;
        h[5] = (byte) kid;
        h[6] = (byte) kind;
        byte[] e = (ext == null ? "" : ext).getBytes(UTF8);
        int el = Math.min(8, e.length);
        h[7] = (byte) el;
        System.arraycopy(iv, 0, h, 8, 16);
        System.arraycopy(e, 0, h, 24, el);
        return h;
    }

    /** Adds `blocks` to the 128-bit big-endian counter. */
    private static void addBlocks(byte[] ctr, long blocks) {
        int carry = 0;
        for (int i = 15; i >= 0; i--) {
            int v = (ctr[i] & 0xff) + (int) (blocks & 0xff) + carry;
            ctr[i] = (byte) v;
            carry = v >>> 8;
            blocks >>>= 8;
        }
    }

    static Cipher ctrAt(byte[] key, byte[] iv, long offset) throws GeneralSecurityException {
        byte[] ctr = iv.clone();
        addBlocks(ctr, offset / 16);
        Cipher c = Cipher.getInstance("AES/CTR/NoPadding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(ctr));
        int skip = (int) (offset % 16);
        if (skip > 0) c.update(new byte[skip]);
        return c;
    }

    public static String cleanExt(String name) {
        if (name == null) return "";
        int d = name.lastIndexOf('.');
        if (d < 0 || d == name.length() - 1) return "";
        String e = name.substring(d + 1).toLowerCase(java.util.Locale.US).replaceAll("[^a-z0-9]", "");
        return e.length() > 8 ? e.substring(0, 8) : e;
    }

    public static int kindCode(String kind) {
        return "audio".equals(kind) ? 1 : "image".equals(kind) ? 2 : 0;
    }

    /** Encrypts everything from `in` into `dst` (written to dst + ".part" first, then renamed). Returns the plain byte count. */
    public static long encryptStream(InputStream in, File dst, int kid, int kind, String ext) throws Exception {
        byte[] key = keyFor(kid);
        if (key == null) throw new IOException("The Vault is locked");
        byte[] iv = new byte[16];
        RND.nextBytes(iv);
        Cipher c = Cipher.getInstance("AES/CTR/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
        wipe(key);
        File part = new File(dst.getParentFile(), dst.getName() + ".part");
        FileOutputStream out = null;
        long total = 0;
        boolean ok = false;
        try {
            out = new FileOutputStream(part);
            out.write(makeHeader(kid, kind, ext, iv));
            byte[] buf = new byte[256 * 1024];
            byte[] enc = new byte[buf.length];
            int n;
            while ((n = in.read(buf)) > 0) {
                int m = c.update(buf, 0, n, enc, 0);
                out.write(enc, 0, m);
                total += n;
            }
            out.flush();
            out.getFD().sync();
            out.close();
            out = null;
            if (!part.renameTo(dst)) throw new IOException("Could not finish the encrypted file");
            ok = true;
            return total;
        } finally {
            if (out != null) {
                try {
                    out.close();
                } catch (IOException ignored) {
                    // already failing
                }
            }
            if (!ok) part.delete();
        }
    }

    /** Opens plain bytes [offset, offset + length) of an encrypted file. length < 0 means "to the end". */
    public static InputStream open(File f, long offset, long length) throws Exception {
        Info info = readInfo(f);
        byte[] key = keyFor(info.kid);
        if (key == null) throw new IOException("The Vault is locked");
        long total = plainLength(f);
        if (offset < 0 || offset > total) throw new IOException("Position out of range");
        long len = length < 0 || offset + length > total ? total - offset : length;
        RandomAccessFile raf = new RandomAccessFile(f, "r");
        try {
            raf.seek(HEADER + offset);
            Cipher c = ctrAt(key, info.iv, offset);
            wipe(key);
            return new DecStream(raf, c, len);
        } catch (Exception e) {
            raf.close();
            throw e;
        }
    }

    /** Whole decrypted file in memory (small files such as photos only). */
    public static byte[] readPlain(File f, long max) throws Exception {
        if (plainLength(f) > max) throw new IOException("File too large");
        InputStream in = open(f, 0, -1);
        try {
            ByteArrayOutputStream o = new ByteArrayOutputStream((int) Math.max(16, plainLength(f)));
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
            return o.toByteArray();
        } finally {
            in.close();
        }
    }

    private static final class DecStream extends InputStream {
        private final RandomAccessFile raf;
        private final Cipher cipher;
        private final byte[] tmp = new byte[64 * 1024];
        private long remaining;

        DecStream(RandomAccessFile raf, Cipher cipher, long remaining) {
            this.raf = raf;
            this.cipher = cipher;
            this.remaining = remaining;
        }

        @Override
        public int read() throws IOException {
            byte[] one = new byte[1];
            int n = read(one, 0, 1);
            return n < 0 ? -1 : one[0] & 0xff;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (len == 0) return 0;
            if (remaining <= 0) return -1;
            int want = (int) Math.min(Math.min((long) len, remaining), (long) tmp.length);
            int r = raf.read(tmp, 0, want);
            if (r <= 0) return -1;
            try {
                cipher.update(tmp, 0, r, b, off);
            } catch (GeneralSecurityException e) {
                throw new IOException("Could not decrypt: " + e.getMessage());
            }
            remaining -= r;
            return r;
        }

        @Override
        public int available() {
            return (int) Math.min(remaining, (long) Integer.MAX_VALUE);
        }

        @Override
        public void close() throws IOException {
            raf.close();
        }
    }

    /* ---------------- sidecar (encrypted metadata) ---------------- */

    /** Writes the encrypted metadata sidecar of a data file, with the same key as the data file. */
    public static void writeMeta(File data, String json) throws Exception {
        Info info = readInfo(data);
        byte[] key = keyFor(info.kid);
        if (key == null) throw new IOException("The Vault is locked");
        byte[] iv = new byte[16];
        RND.nextBytes(iv);
        Cipher c = Cipher.getInstance("AES/CTR/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
        wipe(key);
        byte[] enc = c.doFinal(json.getBytes(UTF8));
        File dst = metaFor(data);
        File part = new File(dst.getParentFile(), dst.getName() + ".part");
        FileOutputStream out = new FileOutputStream(part);
        try {
            out.write(makeHeader(info.kid, 9, "hcm", iv));
            out.write(enc);
            out.flush();
            out.getFD().sync();
        } finally {
            out.close();
        }
        if (dst.exists()) dst.delete();
        if (!part.renameTo(dst)) {
            part.delete();
            throw new IOException("Could not save the metadata");
        }
    }

    /** The decrypted metadata of a data file, or null when there is none or its key is not open. */
    public static String readMeta(File data) {
        try {
            File m = metaFor(data);
            if (!m.isFile()) return null;
            return new String(readPlain(m, 4 * 1024 * 1024), UTF8);
        } catch (Throwable t) {
            return null;
        }
    }

    /** Deletes a data file and its sidecar. */
    public static boolean removeFile(String name) {
        if (!validName(name) || !isEnc(name)) return false;
        File d = fileFor(name);
        File m = metaFor(d);
        boolean ok = !d.exists() || d.delete();
        if (m.exists()) m.delete();
        new File(d.getParentFile(), d.getName() + ".part").delete();
        return ok;
    }
}
