package in.hcc.premiumvideoplayer;

import android.content.ContentResolver;
import android.content.Context;
import android.net.Uri;
import android.net.wifi.WifiManager;
import android.webkit.MimeTypeMap;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Minimal DLNA / UPnP AVTransport controller: finds TVs on the Wi-Fi, sends them a video URL and controls Play/Pause/Stop.
 *  Local files are served over HTTP on the LAN only while a cast is active. Framework APIs only (no extra libraries). */
public class HccDlna {
    public static class Dev {
        public String name;
        public String control;
    }

    private static ServerSocket server;
    private static Uri served;
    private static String servedMime = "video/mp4";

    private static String cleanXml(String s) {
        return s == null ? "" : s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    /** Blocking (about 3 s): call from a background thread. */
    public static List<Dev> discover(Context ctx) {
        List<Dev> out = new ArrayList<>();
        WifiManager wm = (WifiManager) ctx.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        WifiManager.MulticastLock lock = null;
        DatagramSocket s = null;
        try {
            if (wm != null) {
                lock = wm.createMulticastLock("hcc-dlna");
                lock.setReferenceCounted(false);
                lock.acquire();
            }
            s = new DatagramSocket();
            s.setSoTimeout(700);
            String msg = "M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: \"ssdp:discover\"\r\nMX: 2\r\nST: urn:schemas-upnp-org:service:AVTransport:1\r\n\r\n";
            byte[] b = msg.getBytes("UTF-8");
            InetAddress g = InetAddress.getByName("239.255.255.250");
            s.send(new DatagramPacket(b, b.length, g, 1900));
            s.send(new DatagramPacket(b, b.length, g, 1900));
            List<String> seen = new ArrayList<>();
            long end = System.currentTimeMillis() + 3000;
            byte[] buf = new byte[2048];
            while (System.currentTimeMillis() < end) {
                try {
                    DatagramPacket p = new DatagramPacket(buf, buf.length);
                    s.receive(p);
                    String r = new String(p.getData(), 0, p.getLength(), "UTF-8");
                    Matcher m = Pattern.compile("(?im)^location:\\s*(\\S+)").matcher(r);
                    if (m.find() && !seen.contains(m.group(1))) {
                        seen.add(m.group(1));
                        Dev d = describe(m.group(1));
                        if (d != null) out.add(d);
                    }
                } catch (java.net.SocketTimeoutException e) {
                    // keep listening until the window ends
                }
            }
        } catch (Exception e) {
            // no Wi-Fi / blocked: empty list
        } finally {
            if (s != null) s.close();
            if (lock != null && lock.isHeld()) lock.release();
        }
        return out;
    }

    private static String http(String url, String method, String body, String soapAction) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(3000);
        c.setReadTimeout(5000);
        c.setRequestMethod(method);
        if (body != null) {
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
            if (soapAction != null) c.setRequestProperty("SOAPACTION", soapAction);
            c.getOutputStream().write(body.getBytes("UTF-8"));
        }
        InputStream in = c.getResponseCode() >= 400 ? c.getErrorStream() : c.getInputStream();
        StringBuilder sb = new StringBuilder();
        if (in != null) {
            byte[] bb = new byte[4096];
            int n;
            while ((n = in.read(bb)) > 0) sb.append(new String(bb, 0, n, "UTF-8"));
            in.close();
        }
        if (c.getResponseCode() >= 400) throw new Exception("TV answered " + c.getResponseCode());
        return sb.toString();
    }

    private static Dev describe(String location) {
        try {
            String x = http(location, "GET", null, null);
            Matcher n = Pattern.compile("<friendlyName>([^<]*)</friendlyName>").matcher(x);
            Matcher a = Pattern.compile("<serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType>.*?<controlURL>([^<]*)</controlURL>", Pattern.DOTALL).matcher(x);
            if (!a.find()) return null;
            String ctl = a.group(1);
            URL base = new URL(location);
            String abs = ctl.startsWith("http") ? ctl : new URL(base, ctl).toString();
            Dev d = new Dev();
            d.name = n.find() ? n.group(1) : base.getHost();
            d.control = abs;
            return d;
        } catch (Exception e) {
            return null;
        }
    }

    private static String soap(Dev d, String action, String args) throws Exception {
        String body = "<?xml version=\"1.0\"?><s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\"><s:Body><u:" + action
            + " xmlns:u=\"urn:schemas-upnp-org:service:AVTransport:1\"><InstanceID>0</InstanceID>" + args + "</u:" + action + "></s:Body></s:Envelope>";
        return http(d.control, "POST", body, "\"urn:schemas-upnp-org:service:AVTransport:1#" + action + "\"");
    }

    /** Blocking: call from a background thread. Throws with a readable message. */
    public static void play(Context ctx, Dev d, Uri uri, String title, long startMs) throws Exception {
        String url;
        String scheme = uri.getScheme() == null ? "" : uri.getScheme();
        String mime = "video/mp4";
        if (scheme.equals("http") || scheme.equals("https")) {
            url = uri.toString();
            String ext = MimeTypeMap.getFileExtensionFromUrl(url);
            String t = ext == null ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase());
            if (t != null) mime = t;
        } else {
            String t = ctx.getContentResolver().getType(uri);
            if (t != null) mime = t;
            url = startServer(ctx, uri, mime);
        }
        String didl = "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\">"
            + "<item id=\"1\" parentID=\"0\" restricted=\"1\"><dc:title>" + cleanXml(title) + "</dc:title><upnp:class>object.item.videoItem</upnp:class>"
            + "<res protocolInfo=\"http-get:*:" + mime + ":*\">" + cleanXml(url) + "</res></item></DIDL-Lite>";
        soap(d, "SetAVTransportURI", "<CurrentURI>" + cleanXml(url) + "</CurrentURI><CurrentURIMetaData>" + cleanXml(didl) + "</CurrentURIMetaData>");
        soap(d, "Play", "<Speed>1</Speed>");
        if (startMs > 2000) {
            try {
                Thread.sleep(1500);
                long s = startMs / 1000;
                soap(d, "Seek", "<Unit>REL_TIME</Unit><Target>" + String.format("%02d:%02d:%02d", s / 3600, (s / 60) % 60, s % 60) + "</Target>");
            } catch (Exception ignored) {
                // some TVs cannot seek right after start
            }
        }
    }

    public static void pause(Dev d) throws Exception {
        soap(d, "Pause", "");
    }

    public static void resume(Dev d) throws Exception {
        soap(d, "Play", "<Speed>1</Speed>");
    }

    public static void stop(Dev d) {
        try {
            soap(d, "Stop", "");
        } catch (Exception ignored) {
            // TV already gone
        }
        stopServer();
    }

    private static String lanIp() throws Exception {
        for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
            if (ni.isLoopback() || !ni.isUp()) continue;
            for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                if (a instanceof Inet4Address && a.isSiteLocalAddress()) return a.getHostAddress();
            }
        }
        throw new Exception("Phone is not on Wi-Fi");
    }

    private static synchronized String startServer(final Context ctx, Uri uri, String mime) throws Exception {
        stopServer();
        served = uri;
        servedMime = mime;
        final ServerSocket ss = new ServerSocket(0);
        server = ss;
        final ContentResolver cr = ctx.getContentResolver();
        Thread t = new Thread(() -> {
            while (!ss.isClosed()) {
                try {
                    final Socket c = ss.accept();
                    new Thread(() -> serve(cr, c)).start();
                } catch (Exception e) {
                    break;
                }
            }
        });
        t.setDaemon(true);
        t.start();
        return "http://" + lanIp() + ":" + ss.getLocalPort() + "/video";
    }

    private static void serve(ContentResolver cr, Socket c) {
        try {
            c.setSoTimeout(15000);
            InputStream in = c.getInputStream();
            StringBuilder sb = new StringBuilder();
            int ch;
            while ((ch = in.read()) != -1) {
                sb.append((char) ch);
                if (sb.length() > 4 && sb.substring(sb.length() - 4).equals("\r\n\r\n")) break;
                if (sb.length() > 8192) break;
            }
            String req = sb.toString();
            boolean head = req.startsWith("HEAD");
            Uri u = served;
            if (u == null) {
                c.close();
                return;
            }
            android.content.res.AssetFileDescriptor afd = cr.openAssetFileDescriptor(u, "r");
            long len = afd.getLength();
            long from = 0;
            long to = len - 1;
            Matcher m = Pattern.compile("(?im)^range:\\s*bytes=(\\d*)-(\\d*)").matcher(req);
            boolean ranged = false;
            if (m.find() && len > 0) {
                ranged = true;
                if (!m.group(1).isEmpty()) from = Long.parseLong(m.group(1));
                if (!m.group(2).isEmpty()) to = Math.min(len - 1, Long.parseLong(m.group(2)));
                if (m.group(1).isEmpty() && !m.group(2).isEmpty()) {
                    from = Math.max(0, len - Long.parseLong(m.group(2)));
                    to = len - 1;
                }
            }
            long n = to - from + 1;
            OutputStream o = c.getOutputStream();
            String h = (ranged ? "HTTP/1.1 206 Partial Content\r\nContent-Range: bytes " + from + "-" + to + "/" + len + "\r\n" : "HTTP/1.1 200 OK\r\n")
                + "Content-Type: " + servedMime + "\r\nContent-Length: " + n + "\r\nAccept-Ranges: bytes\r\ntransferMode.dlna.org: Streaming\r\nConnection: close\r\n\r\n";
            o.write(h.getBytes("UTF-8"));
            if (!head) {
                InputStream f = afd.createInputStream();
                long skipped = 0;
                while (skipped < from) {
                    long k = f.skip(from - skipped);
                    if (k <= 0) break;
                    skipped += k;
                }
                byte[] buf = new byte[65536];
                long left = n;
                while (left > 0) {
                    int r = f.read(buf, 0, (int) Math.min(buf.length, left));
                    if (r <= 0) break;
                    o.write(buf, 0, r);
                    left -= r;
                }
                f.close();
            }
            o.flush();
            afd.close();
            c.close();
        } catch (Exception e) {
            try {
                c.close();
            } catch (Exception ignored) {
                // closed
            }
        }
    }

    public static synchronized void stopServer() {
        try {
            if (server != null) server.close();
        } catch (Exception ignored) {
            // closed
        }
        server = null;
        served = null;
    }
}
