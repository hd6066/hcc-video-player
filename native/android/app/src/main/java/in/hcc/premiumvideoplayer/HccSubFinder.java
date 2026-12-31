package in.hcc.premiumvideoplayer;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Which files are the subtitle files of a video. Plain Java (no Android classes), so it can be tested on its own. */
final class HccSubFinder {
    static final long MAX_BYTES = 3L * 1024 * 1024;
    static final int MAX_FILES = 6;

    /** Words allowed after the video's name: "Lecture.hi.srt", "Lecture_english_forced.srt". Anything else is another file. */
    private static final Set<String> TAGS = new HashSet<>(Arrays.asList(
        "en", "eng", "english", "hi", "hin", "hindi", "ur", "urd", "urdu", "bn", "ben", "bengali", "ta", "tam", "tamil",
        "te", "tel", "telugu", "mr", "mar", "marathi", "gu", "guj", "gujarati", "pa", "pan", "punjabi", "kn", "kan", "kannada",
        "ml", "mal", "malayalam", "es", "spa", "spanish", "fr", "fre", "fra", "french", "de", "ger", "deu", "german",
        "ar", "ara", "arabic", "ru", "rus", "russian", "ja", "jpn", "japanese", "ko", "kor", "korean", "zh", "chi", "zho", "chinese",
        "forced", "sdh", "cc", "sub", "subs", "subtitle", "subtitles", "us", "gb", "in"));

    private static String lower(String s) {
        return s == null ? "" : s.toLowerCase(Locale.ROOT);
    }

    private static String stem(String name) {
        int dot = name.lastIndexOf('.');
        return dot > 0 ? name.substring(0, dot) : name;
    }

    static boolean isSubtitleName(String name) {
        String n = lower(name);
        return n.endsWith(".srt") || n.endsWith(".vtt") || n.endsWith(".ass") || n.endsWith(".ssa");
    }

    /** 0 = not this video's subtitle, 1 = exactly the same name, 2 = same name followed by language / flag words. */
    static int match(String videoName, String subName) {
        if (!isSubtitleName(subName)) return 0;
        String full = lower(videoName), base = stem(full), s = stem(lower(subName));
        if (s.equals(base) || s.equals(full)) return 1;
        for (String prefix : new String[]{full, base}) {
            if (prefix.isEmpty() || s.length() <= prefix.length() || !s.startsWith(prefix)) continue;
            String rest = s.substring(prefix.length());
            if (" ._-[(".indexOf(rest.charAt(0)) < 0) continue;
            int words = 0;
            boolean known = true;
            for (String w : rest.split("[ ._\\-\\[\\]()]+")) {
                if (w.isEmpty()) continue;
                words++;
                if (!TAGS.contains(w)) known = false;
            }
            if (known && words >= 1 && words <= 3) return 2;
        }
        return 0;
    }

    private static File[] list(File dir, Map<String, File[]> cache) {
        String k = dir.getPath();
        File[] f = cache.get(k);
        if (f == null) {
            f = dir.listFiles();
            if (f == null) f = new File[0]; // no access, or not a folder
            cache.put(k, f);
        }
        return f;
    }

    private static void collect(String video, File[] files, Map<File, Integer> rank, List<File> out) {
        for (File f : files) {
            int m = match(video, f.getName());
            if (m > 0 && f.isFile() && f.length() > 0 && f.length() <= MAX_BYTES) {
                rank.put(f, m);
                out.add(f);
            }
        }
    }

    /** Subtitle files beside the video and in a "Subs" / "Subtitles" folder next to it, best match first. */
    static List<File> find(File video, Map<String, File[]> cache) {
        List<File> out = new ArrayList<>();
        File dir = video.getParentFile();
        if (dir == null) return out;
        final Map<File, Integer> rank = new java.util.HashMap<>();
        File[] files = list(dir, cache);
        collect(video.getName(), files, rank, out);
        for (File d : files) {
            String n = lower(d.getName());
            if ((n.equals("subs") || n.equals("subtitles")) && d.isDirectory()) collect(video.getName(), list(d, cache), rank, out);
        }
        Collections.sort(out, new Comparator<File>() {
            @Override
            public int compare(File a, File b) {
                int c = rank.get(a) - rank.get(b);
                return c != 0 ? c : lower(a.getName()).compareTo(lower(b.getName()));
            }
        });
        return out.size() > MAX_FILES ? new ArrayList<>(out.subList(0, MAX_FILES)) : out;
    }
}
