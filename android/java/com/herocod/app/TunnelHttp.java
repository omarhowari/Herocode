package com.herocod.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLParameters;
import javax.net.ssl.SSLSocket;

/* اتصال HTTPS يتجاوز فشل DNS المحلي عبر DNS-over-HTTPS + وكيل محلي للـ WebView */
final class TunnelHttp {
    private static final long IP_TTL_MS = 5 * 60 * 1000L;
    private static final Map<String, String> IP_CACHE = new ConcurrentHashMap<>();
    private static final Map<String, Long> IP_TIME = new ConcurrentHashMap<>();
    private static volatile SSLContext sslCtx;

    static final class Response {
        final int status;
        final String body;

        Response(int status, String body) {
            this.status = status;
            this.body = body == null ? "" : body;
        }
    }

    private TunnelHttp() {}

    private static SSLContext sslContext() throws Exception {
        SSLContext ctx = sslCtx;
        if (ctx == null) {
            synchronized (TunnelHttp.class) {
                ctx = sslCtx;
                if (ctx == null) {
                    ctx = SSLContext.getInstance("TLS");
                    ctx.init(null, null, null);
                    sslCtx = ctx;
                }
            }
        }
        return ctx;
    }

    private static void invalidate(String host) {
        IP_CACHE.remove(host);
        IP_TIME.remove(host);
    }

    private static String resolveIp(String host, boolean force) throws IOException {
        long now = System.currentTimeMillis();
        if (!force) {
            String cached = IP_CACHE.get(host);
            Long at = IP_TIME.get(host);
            if (cached != null && at != null && now - at < IP_TTL_MS) return cached;
        }
        String ip = "";
        try {
            InetAddress[] all = InetAddress.getAllByName(host);
            InetAddress chosen = null;
            for (InetAddress a : all) {
                if (a instanceof Inet4Address) {
                    chosen = a;
                    break;
                }
            }
            if (chosen == null && all.length > 0) chosen = all[0];
            if (chosen != null) ip = chosen.getHostAddress();
        } catch (Exception ignored) {
            /* نجرّب DNS-over-HTTPS */
        }
        if (ip.isEmpty()) ip = dohResolve(host);
        if (ip.isEmpty()) {
            throw new UnknownHostException(
                    "Unable to resolve host \"" + host + "\": No address associated with hostname");
        }
        IP_CACHE.put(host, ip);
        IP_TIME.put(host, now);
        return ip;
    }

    private static String dohResolve(String host) {
        String q;
        try {
            q = URLEncoder.encode(host, "UTF-8");
        } catch (Exception e) {
            q = host;
        }
        String[][] endpoints = {
            {"cloudflare-dns.com", "1.1.1.1", "/dns-query?name=" + q + "&type=A"},
            {"dns.google", "8.8.8.8", "/resolve?name=" + q + "&type=A"}
        };
        for (String[] ep : endpoints) {
            try {
                Map<String, String> headers = new HashMap<>();
                headers.put("Accept", "application/dns-json");
                headers.put("User-Agent", "HeroCodeApp/1.0");
                Response r = exchange(ep[0], ep[1], 443, "GET", ep[2], headers, null, 5000);
                if (r.status != 200) continue;
                JSONObject j = new JSONObject(r.body);
                JSONArray ans = j.optJSONArray("Answer");
                if (ans == null) continue;
                for (int i = 0; i < ans.length(); i++) {
                    JSONObject a = ans.optJSONObject(i);
                    if (a == null || a.optInt("type", 0) != 1) continue;
                    String data = a.optString("data", "");
                    if (data.matches("(\\d{1,3}\\.){3}\\d{1,3}")) return data;
                }
            } catch (Exception ignored) {
                /* نجرّب المزوّد التالي */
            }
        }
        return "";
    }

    static Response request(
            String baseUrl,
            String method,
            String path,
            Map<String, String> headers,
            byte[] body,
            int timeoutMs)
            throws IOException {
        URI uri;
        try {
            uri = new URI(baseUrl);
        } catch (Exception e) {
            throw new IOException("Invalid URL");
        }
        String host = uri.getHost();
        if (host == null || host.isEmpty()) throw new IOException("Invalid host");
        int port = uri.getPort() > 0 ? uri.getPort() : 443;
        String p = path == null || path.isEmpty() ? "/" : path;
        if (!p.startsWith("/")) p = "/" + p;
        IOException last = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                String ip = resolveIp(host, attempt > 0);
                return exchange(host, ip, port, method, p, headers, body, timeoutMs);
            } catch (IOException e) {
                last = e;
                invalidate(host);
            } catch (Exception e) {
                last = new IOException(e.getMessage() == null ? e.toString() : e.getMessage());
                invalidate(host);
            }
        }
        throw last == null ? new IOException("request failed") : last;
    }

    private static Response exchange(
            String host,
            String ip,
            int port,
            String method,
            String path,
            Map<String, String> headers,
            byte[] body,
            int timeoutMs)
            throws Exception {
        Socket raw = new Socket();
        SSLSocket ssl = null;
        try {
            raw.connect(new InetSocketAddress(ip, port), timeoutMs);
            raw.setSoTimeout(timeoutMs);
            ssl = (SSLSocket) sslContext().getSocketFactory().createSocket(raw, host, port, true);
            SSLParameters sp = ssl.getSSLParameters();
            sp.setEndpointIdentificationAlgorithm("HTTPS");
            ssl.setSSLParameters(sp);
            ssl.startHandshake();
            OutputStream out = ssl.getOutputStream();
            StringBuilder req = new StringBuilder();
            req.append(method).append(' ').append(path).append(" HTTP/1.1\r\n");
            req.append("Host: ").append(host).append("\r\n");
            req.append("Connection: close\r\n");
            req.append("Accept-Encoding: identity\r\n");
            if (headers != null) {
                for (Map.Entry<String, String> e : headers.entrySet()) {
                    String k = e.getKey();
                    if (k == null) continue;
                    String kl = k.toLowerCase(Locale.ROOT);
                    if (kl.equals("host")
                            || kl.equals("connection")
                            || kl.equals("accept-encoding")
                            || kl.equals("content-length")) {
                        continue;
                    }
                    req.append(k).append(": ").append(e.getValue() == null ? "" : e.getValue()).append("\r\n");
                }
            }
            if (body != null) req.append("Content-Length: ").append(body.length).append("\r\n");
            req.append("\r\n");
            out.write(req.toString().getBytes(StandardCharsets.ISO_8859_1));
            if (body != null && body.length > 0) out.write(body);
            out.flush();
            return readResponse(ssl.getInputStream());
        } finally {
            if (ssl != null) {
                try {
                    ssl.close();
                } catch (Exception ignored) {
                    /* تجاهل */
                }
            } else {
                try {
                    raw.close();
                } catch (Exception ignored) {
                    /* تجاهل */
                }
            }
        }
    }

    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream hb = new ByteArrayOutputStream();
        int state = 0;
        int c;
        while ((c = in.read()) != -1) {
            hb.write(c);
            if (state == 0 && c == '\r') state = 1;
            else if (state == 1 && c == '\n') state = 2;
            else if (state == 2 && c == '\r') state = 3;
            else if (state == 3 && c == '\n') break;
            else state = c == '\r' ? 1 : 0;
            if (hb.size() > 131072) break;
        }
        return new String(hb.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private static String readLine(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int c = -1;
        while ((c = in.read()) != -1) {
            if (c == '\r') continue;
            if (c == '\n') break;
            b.write(c);
            if (b.size() > 16384) break;
        }
        if (c == -1 && b.size() == 0) return null;
        return new String(b.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private static void readChunked(InputStream in, ByteArrayOutputStream out) throws IOException {
        while (true) {
            String line = readLine(in);
            if (line == null) break;
            int semi = line.indexOf(';');
            if (semi >= 0) line = line.substring(0, semi);
            line = line.trim();
            if (line.isEmpty()) continue;
            int size;
            try {
                size = Integer.parseInt(line, 16);
            } catch (Exception e) {
                break;
            }
            if (size <= 0) {
                readLine(in);
                break;
            }
            byte[] buf = new byte[Math.min(size, 8192)];
            int remaining = size;
            while (remaining > 0) {
                int n = in.read(buf, 0, Math.min(buf.length, remaining));
                if (n < 0) break;
                out.write(buf, 0, n);
                remaining -= n;
            }
            readLine(in);
        }
    }

    private static void copyLimited(InputStream in, ByteArrayOutputStream out, long length) throws IOException {
        byte[] buf = new byte[8192];
        long remaining = length;
        while (remaining > 0) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, remaining));
            if (n < 0) break;
            out.write(buf, 0, n);
            remaining -= n;
        }
    }

    private static Response readResponse(InputStream in) throws IOException {
        BufferedInputStream bin = new BufferedInputStream(in);
        String head = readHead(bin);
        String[] lines = head.split("\r\n");
        int status = 0;
        if (lines.length > 0) {
            String[] parts = lines[0].split(" ");
            if (parts.length >= 2) {
                try {
                    status = Integer.parseInt(parts[1]);
                } catch (Exception ignored) {
                    /* تجاهل */
                }
            }
        }
        Map<String, String> rh = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
            String line = lines[i];
            int idx = line.indexOf(':');
            if (idx <= 0) continue;
            rh.put(line.substring(0, idx).trim().toLowerCase(Locale.ROOT), line.substring(idx + 1).trim());
        }
        ByteArrayOutputStream body = new ByteArrayOutputStream();
        String te = rh.get("transfer-encoding");
        if (te != null && te.toLowerCase(Locale.ROOT).contains("chunked")) {
            readChunked(bin, body);
        } else {
            String cl = rh.get("content-length");
            if (cl != null) {
                long n = 0;
                try {
                    n = Long.parseLong(cl);
                } catch (Exception ignored) {
                    n = -1;
                }
                if (n >= 0) copyLimited(bin, body, n);
                else {
                    byte[] buf = new byte[8192];
                    int r;
                    while ((r = bin.read(buf)) != -1) body.write(buf, 0, r);
                }
            } else {
                byte[] buf = new byte[8192];
                int r;
                while ((r = bin.read(buf)) != -1) body.write(buf, 0, r);
            }
        }
        byte[] data = body.toByteArray();
        String enc = rh.get("content-encoding");
        if (enc != null && data.length > 0) {
            try {
                InputStream dec = null;
                if (enc.toLowerCase(Locale.ROOT).contains("gzip")) {
                    dec = new GZIPInputStream(new ByteArrayInputStream(data));
                } else if (enc.toLowerCase(Locale.ROOT).contains("deflate")) {
                    dec = new InflaterInputStream(new ByteArrayInputStream(data));
                }
                if (dec != null) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = dec.read(buf)) != -1) out.write(buf, 0, n);
                    dec.close();
                    data = out.toByteArray();
                }
            } catch (Exception ignored) {
                /* نعيد البيانات كما هي */
            }
        }
        return new Response(status, new String(data, StandardCharsets.UTF_8));
    }

    /* وكيل عكسي محلي: WebView يتحدث مع 127.0.0.1 والاتصال الخارجي يمر عبر IP محوّل من DoH */
    static void proxyConnection(Socket client, String upstreamHost) {
        SSLSocket ssl = null;
        try {
            client.setSoTimeout(30000);
            InputStream cin = new BufferedInputStream(client.getInputStream());
            OutputStream cout = client.getOutputStream();
            String head = readHead(cin);
            if (head.isEmpty()) return;
            String[] lines = head.split("\r\n");
            if (lines.length == 0) return;
            String[] first = lines[0].split(" ");
            if (first.length < 3) return;
            String method = first[0];
            String path = first[1];
            if (path.startsWith("http://") || path.startsWith("https://")) {
                try {
                    URI u = new URI(path);
                    path = u.getRawPath() == null || u.getRawPath().isEmpty() ? "/" : u.getRawPath();
                    if (u.getRawQuery() != null) path += "?" + u.getRawQuery();
                } catch (Exception ignored) {
                    /* تجاهل */
                }
            }
            int contentLength = 0;
            List<String> passHeaders = new ArrayList<>();
            for (int i = 1; i < lines.length; i++) {
                String line = lines[i];
                int idx = line.indexOf(':');
                if (idx <= 0) continue;
                String k = line.substring(0, idx).trim();
                String v = line.substring(idx + 1).trim();
                String kl = k.toLowerCase(Locale.ROOT);
                if (kl.equals("content-length")) {
                    try {
                        contentLength = Integer.parseInt(v);
                    } catch (Exception ignored) {
                        contentLength = 0;
                    }
                    continue;
                }
                if (kl.equals("host")
                        || kl.equals("connection")
                        || kl.equals("proxy-connection")
                        || kl.equals("accept-encoding")
                        || kl.equals("upgrade")
                        || kl.equals("keep-alive")) {
                    continue;
                }
                passHeaders.add(k + ": " + v);
            }
            if (contentLength < 0) contentLength = 0;
            if (contentLength > 20 * 1024 * 1024) contentLength = 0;
            byte[] reqBody = new byte[contentLength];
            int read = 0;
            while (read < contentLength) {
                int n = cin.read(reqBody, read, contentLength - read);
                if (n < 0) break;
                read += n;
            }

            IOException last = null;
            for (int attempt = 0; attempt < 2; attempt++) {
                ssl = null;
                try {
                    String ip = resolveIp(upstreamHost, attempt > 0);
                    Socket raw = new Socket();
                    raw.connect(new InetSocketAddress(ip, 443), 15000);
                    raw.setSoTimeout(30000);
                    ssl = (SSLSocket) sslContext().getSocketFactory().createSocket(raw, upstreamHost, 443, true);
                    SSLParameters sp = ssl.getSSLParameters();
                    sp.setEndpointIdentificationAlgorithm("HTTPS");
                    ssl.setSSLParameters(sp);
                    ssl.startHandshake();
                    OutputStream uout = ssl.getOutputStream();
                    StringBuilder req = new StringBuilder();
                    req.append(method).append(' ').append(path).append(" HTTP/1.1\r\n");
                    req.append("Host: ").append(upstreamHost).append("\r\n");
                    req.append("Connection: close\r\n");
                    req.append("Accept-Encoding: identity\r\n");
                    for (String h : passHeaders) req.append(h).append("\r\n");
                    if (contentLength > 0
                            || "POST".equalsIgnoreCase(method)
                            || "PUT".equalsIgnoreCase(method)
                            || "PATCH".equalsIgnoreCase(method)) {
                        req.append("Content-Length: ").append(read).append("\r\n");
                    }
                    req.append("\r\n");
                    uout.write(req.toString().getBytes(StandardCharsets.ISO_8859_1));
                    if (read > 0) uout.write(reqBody, 0, read);
                    uout.flush();

                    InputStream uin = new BufferedInputStream(ssl.getInputStream());
                    String respHead = readHead(uin);
                    if (respHead.isEmpty()) throw new IOException("empty upstream response");
                    String[] rlines = respHead.split("\r\n");
                    StringBuilder outHead = new StringBuilder();
                    long respLength = -1;
                    boolean chunked = false;
                    for (int i = 0; i < rlines.length; i++) {
                        String line = rlines[i];
                        if (i == 0) {
                            outHead.append(line).append("\r\n");
                            continue;
                        }
                        if (line.isEmpty()) continue;
                        int idx = line.indexOf(':');
                        if (idx <= 0) continue;
                        String k = line.substring(0, idx).trim();
                        String v = line.substring(idx + 1).trim();
                        String kl = k.toLowerCase(Locale.ROOT);
                        if (kl.equals("connection") || kl.equals("keep-alive") || kl.equals("proxy-connection")) {
                            continue;
                        }
                        if (kl.equals("content-length")) {
                            try {
                                respLength = Long.parseLong(v);
                            } catch (Exception ignored) {
                                respLength = -1;
                            }
                        }
                        if (kl.equals("transfer-encoding")
                                && v.toLowerCase(Locale.ROOT).contains("chunked")) {
                            chunked = true;
                        }
                        outHead.append(line).append("\r\n");
                    }
                    outHead.append("Connection: close\r\n\r\n");
                    cout.write(outHead.toString().getBytes(StandardCharsets.ISO_8859_1));
                    cout.flush();
                    byte[] buf = new byte[16384];
                    if (chunked || respLength < 0) {
                        int n;
                        while ((n = uin.read(buf)) != -1) {
                            cout.write(buf, 0, n);
                            cout.flush();
                        }
                    } else {
                        long remaining = respLength;
                        while (remaining > 0) {
                            int n = uin.read(buf, 0, (int) Math.min(buf.length, remaining));
                            if (n < 0) break;
                            cout.write(buf, 0, n);
                            cout.flush();
                            remaining -= n;
                        }
                    }
                    cout.flush();
                    return;
                } catch (IOException e) {
                    last = e;
                    invalidate(upstreamHost);
                } catch (Exception e) {
                    last = new IOException(e.getMessage() == null ? e.toString() : e.getMessage());
                    invalidate(upstreamHost);
                } finally {
                    if (ssl != null) {
                        try {
                            ssl.close();
                        } catch (Exception ignored) {
                            /* تجاهل */
                        }
                    }
                }
            }
            if (last != null) {
                String msg =
                        "HTTP/1.1 502 Bad Gateway\r\n"
                                + "Content-Type: text/plain; charset=utf-8\r\n"
                                + "Cache-Control: no-store\r\n"
                                + "Connection: close\r\n"
                                + "Content-Length: 0\r\n\r\n";
                cout.write(msg.getBytes(StandardCharsets.US_ASCII));
                cout.flush();
            }
        } catch (Exception ignored) {
            /* تجاهل أخطاء اتصال العميل */
        } finally {
            if (ssl != null) {
                try {
                    ssl.close();
                } catch (Exception ignored) {
                    /* تجاهل */
                }
            }
            try {
                client.close();
            } catch (Exception ignored) {
                /* تجاهل */
            }
        }
    }
}
