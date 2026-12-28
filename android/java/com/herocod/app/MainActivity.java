package com.herocod.app;

import android.accounts.AccountManager;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.Settings;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String PREFS = "hero";
    private static final String KEY_URL = "server_url";
    private static final String KEY_ID_TOKEN = "google_id_token";
    private static final String KEY_EMAIL = "google_email";
    private static final String KEY_SESSION_TOKEN = "session_token";
    private static final String KEY_SESSION_USER = "session_user";
    private static final int BG = Color.parseColor("#071412");
    private static final String AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
    private static final String TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
    private static final String RELAY_BASE = "https://ntfy.sh";
    private static final int REQ_CHOOSE_ACCOUNT = 4107;
    private static final int REQ_SCAN_QR = 4108;
    private static final int REQ_PICK_FILES = 4109;
    private static final String KEY_UPDATE_DOWNLOAD_ID = "update_download_id";
    private static final String KEY_UPDATE_DOWNLOAD_VERSION = "update_download_version";
    private static final String KEY_UPDATE_APK_VERSION = "update_apk_version";
    private static final String UPDATE_API = "https://api.github.com/repos/omarhowari/Herocode/releases/latest";
    private static final String UPDATE_APK_FALLBACK =
            "https://github.com/omarhowari/Herocode/releases/latest/download/HeroCode-Mobile.apk";
    private static final long UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000L;

    private WebView web;
    private SharedPreferences prefs;
    private FrameLayout root;
    private LinearLayout loginView;
    private TextView loginError;
    private TextView loginCancel;
    private Button loginBtn;
    private ProgressBar loginProgress;
    private boolean loginFromWeb = false;
    private boolean errorShown = false;
    private boolean dialogOpen = false;
    private boolean autoRecovering = false;
    private volatile boolean bridgeDiscovering = false;
    private ServerSocket localProxy;
    private int localProxyPort = 0;
    private volatile String proxyTunnelBase = "";
    private volatile String proxyBase = "";
    private boolean updateChecking = false;
    private long lastUpdateCheckAt = 0;
    private long updateDownloadId = -1;
    private String pendingUpdateVersion = "";
    private String pendingUpdateUrl = "";
    private String dismissedUpdateVersion = "";
    private AlertDialog updateDialog;
    private BroadcastReceiver downloadReceiver;
    private boolean pendingInstallAfterPermission = false;
    private ValueCallback<Uri[]> filePathCallback;
    private final Runnable updateTick =
            new Runnable() {
                @Override
                public void run() {
                    checkForUpdate(false);
                    if (web != null) web.postDelayed(this, UPDATE_CHECK_INTERVAL_MS);
                }
            };

    private ServerSocket loopback;
    private int loopbackPort = 0;
    private String pendingState = "";
    private String pendingVerifier = "";
    private String pendingRedirect = "";
    private final Object authLock = new Object();

    private float dp(float v) {
        return v * getResources().getDisplayMetrics().density;
    }

    private boolean googleConfigured() {
        return !AuthConfig.GOOGLE_CLIENT_ID.isEmpty() && !AuthConfig.GOOGLE_CLIENT_SECRET.isEmpty();
    }

    private boolean hasGoogleSession() {
        String token = prefs.getString(KEY_ID_TOKEN, "");
        String sess = prefs.getString(KEY_SESSION_TOKEN, "");
        return (token != null && !token.isEmpty()) || (sess != null && !sess.isEmpty());
    }

    private String storedEmail() {
        String email = prefs.getString(KEY_EMAIL, "");
        email = email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
        if (email.isEmpty()) {
            String user = prefs.getString(KEY_SESSION_USER, "");
            if (user != null && user.contains("@")) email = user.trim().toLowerCase(Locale.ROOT);
        }
        return email;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        root.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);

        web = new WebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        loginView = buildLoginView();
        loginView.setVisibility(View.GONE);
        root.addView(loginView, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        setContentView(root);
        applyEdgeToEdgeInsets();

        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setLoadWithOverviewMode(true);
        ws.setUseWideViewPort(true);
        ws.setAllowFileAccess(false);
        ws.setAllowContentAccess(false);
        ws.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        ws.setUserAgentString(ws.getUserAgentString() + " HeroCodeApp/1.0");
        web.addJavascriptInterface(new Bridge(), "HeroApp");

        web.setWebViewClient(
                new WebViewClient() {
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                        String url = request.getUrl().toString();
                        if (url.startsWith("about:blank")) return false;
                        String proxy = proxyBase;
                        if (proxy != null && !proxy.isEmpty() && (url.equals(proxy) || url.startsWith(proxy + "/"))) {
                            return false;
                        }
                        if (url.startsWith("http://127.0.0.1:") || url.startsWith("http://localhost:")) {
                            return false;
                        }
                        String base = prefs.getString(KEY_URL, "");
                        if (base != null && !base.isEmpty() && url.startsWith(base)) {
                            return false;
                        }
                        return true;
                    }

                    @Override
                    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                        handleMainFrameError(request);
                    }

                    @Override
                    public void onReceivedHttpError(
                            WebView view,
                            WebResourceRequest request,
                            WebResourceResponse errorResponse) {
                        if (errorResponse == null || errorResponse.getStatusCode() < 500) return;
                        handleMainFrameError(request);
                    }
                });

        web.setWebChromeClient(
                new WebChromeClient() {
                    @Override
                    public boolean onShowFileChooser(
                            WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                        if (filePathCallback != null) {
                            try {
                                filePathCallback.onReceiveValue(null);
                            } catch (Exception ignored) {
                                /* تجاهل */
                            }
                        }
                        filePathCallback = callback;
                        Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                        intent.addCategory(Intent.CATEGORY_OPENABLE);
                        intent.setType("*/*");
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        try {
                            startActivityForResult(Intent.createChooser(intent, "اختر ملفات"), REQ_PICK_FILES);
                        } catch (Exception e) {
                            if (filePathCallback != null) {
                                try {
                                    filePathCallback.onReceiveValue(null);
                                } catch (Exception ignored) {
                                    /* تجاهل */
                                }
                                filePathCallback = null;
                            }
                            Toast.makeText(MainActivity.this, "تعذّر فتح منتقي الملفات", Toast.LENGTH_SHORT).show();
                            return false;
                        }
                        return true;
                    }
                });

        if (!googleConfigured()) {
            enterApp();
        } else if (hasGoogleSession()) {
            enterApp();
        } else {
            showLogin("", false);
        }
        handlePairIntent(getIntent());

        registerDownloadReceiver();
        checkForUpdate(false);
        if (web != null) web.postDelayed(updateTick, UPDATE_CHECK_INTERVAL_MS);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handlePairIntent(intent);
    }

    private void applyEdgeToEdgeInsets() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return;
        getWindow().setDecorFitsSystemWindows(false);
        root.setOnApplyWindowInsetsListener(
                (v, insets) -> {
                    android.graphics.Insets bars =
                            insets.getInsets(android.view.WindowInsets.Type.systemBars());
                    android.graphics.Insets ime =
                            insets.getInsets(android.view.WindowInsets.Type.ime());
                    int bottom = Math.max(bars.bottom, ime.bottom);
                    if (v.getPaddingLeft() != bars.left
                            || v.getPaddingTop() != bars.top
                            || v.getPaddingRight() != bars.right
                            || v.getPaddingBottom() != bottom) {
                        v.setPadding(bars.left, bars.top, bars.right, bottom);
                    }
                    return android.view.WindowInsets.CONSUMED;
                });
        root.requestApplyInsets();
    }

    private void handlePairIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (data.getScheme() == null || !"herocod".equalsIgnoreCase(data.getScheme())) return;
        String text = data.toString();
        if (!text.startsWith("herocod://pair")) return;
        showLogin("", false);
        handleQrText(text);
    }

    private void openQrScanner() {
        loginError.setVisibility(View.GONE);
        try {
            startActivityForResult(new Intent(this, QrScanActivity.class), REQ_SCAN_QR);
        } catch (Exception e) {
            Toast.makeText(this, "تعذّر فتح الكاميرا", Toast.LENGTH_LONG).show();
        }
    }

    private String[] parsePairQr(String raw) {
        String text = raw == null ? "" : raw.trim();
        if (text.isEmpty()) return null;
        String base = "";
        String code = "";
        try {
            Uri u = Uri.parse(text);
            if ("herocod".equalsIgnoreCase(String.valueOf(u.getScheme()))
                    && "pair".equalsIgnoreCase(String.valueOf(u.getHost()))) {
                base = normalizeUrl(u.getQueryParameter("url"));
                code = u.getQueryParameter("code");
            } else {
                String scheme = u.getScheme();
                String host = u.getHost();
                String path = u.getPath();
                if (scheme == null || host == null || path == null) return null;
                if (!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme)) {
                    return null;
                }
                String baseUrl =
                        scheme
                                + "://"
                                + host
                                + (u.getPort() > 0 ? ":" + u.getPort() : "");
                String prefix = "/pair/";
                if (!path.startsWith(prefix)) return null;
                code = path.substring(prefix.length());
                while (code.endsWith("/")) code = code.substring(0, code.length() - 1);
                base = normalizeUrl(baseUrl);
            }
        } catch (Exception e) {
            return null;
        }
        code = code == null ? "" : code.trim().toLowerCase(Locale.ROOT);
        if (!code.matches("^[a-f0-9]{32}$")) return null;
        if (base.isEmpty()) return null;
        Uri bu = Uri.parse(base);
        String host = bu.getHost();
        if (host == null) return null;
        boolean allowed =
                host.matches("^[a-z0-9-]+\\.trycloudflare\\.com$")
                        || "127.0.0.1".equals(host)
                        || "localhost".equals(host);
        if (!allowed) return null;
        return new String[] { base, code };
    }

    private void handleQrText(String text) {
        String[] pair = parsePairQr(text);
        if (pair == null) {
            finishLoginError("رمز QR غير صالح — امسح الرمز الظاهر في إعدادات Hero Code على الكمبيوتر");
            return;
        }
        pairWithDesktop(pair[0], pair[1]);
    }

    private void pairWithDesktop(final String base, final String code) {
        setLoginBusy("جارٍ الربط بالكمبيوتر…");
        new Thread(
                        () -> {
                            try {
                                JSONObject body = new JSONObject();
                                body.put("code", code);
                                Map<String, String> headers = new HashMap<>();
                                headers.put("Content-Type", "application/json; charset=utf-8");
                                headers.put("User-Agent", "HeroCodeApp/1.0");
                                TunnelHttp.Response r =
                                        TunnelHttp.request(
                                                normalizeUrl(base),
                                                "POST",
                                                "/api/pair/claim",
                                                headers,
                                                body.toString().getBytes(StandardCharsets.UTF_8),
                                                20000);
                                if (r.status != 200) {
                                    String msg = "";
                                    try {
                                        JSONObject j = new JSONObject(r.body);
                                        msg = j.optString("error", "");
                                    } catch (Exception ignored) {
                                        /* تجاهل */
                                    }
                                    if (msg.isEmpty()) {
                                        msg = "تعذّر الربط بالكمبيوتر (رمز " + r.status + ")";
                                    }
                                    throw new Exception(msg);
                                }
                                JSONObject j = new JSONObject(r.body);
                                String token = j.optString("token", "");
                                if (token.isEmpty()) throw new Exception("رد غير صالح من الكمبيوتر");
                                String email =
                                        j.optString("email", "").trim().toLowerCase(Locale.ROOT);
                                String user =
                                        j.optString(
                                                "displayName",
                                                j.optString("username", email));
                                SharedPreferences.Editor ed =
                                        prefs.edit()
                                                .putString(KEY_URL, normalizeUrl(base))
                                                .putString(KEY_SESSION_TOKEN, token)
                                                .putString(KEY_SESSION_USER, user)
                                                .remove(KEY_ID_TOKEN);
                                if (!email.isEmpty()) ed.putString(KEY_EMAIL, email);
                                ed.apply();
                                runOnUiThread(
                                        () -> {
                                            if (isFinishing() || isDestroyed()) return;
                                            Toast.makeText(
                                                            MainActivity.this,
                                                            "تم ربط الهاتف بالكمبيوتر بنجاح",
                                                            Toast.LENGTH_SHORT)
                                                    .show();
                                            finishLoginSuccess();
                                        });
                            } catch (Exception ex) {
                                String m = ex.getMessage();
                                final String msg =
                                        m != null && !m.isEmpty()
                                                ? m
                                                : "تعذّر الربط بالكمبيوتر — تأكد من الاتصال بالإنترنت";
                                runOnUiThread(
                                        () -> {
                                            if (isFinishing() || isDestroyed()) return;
                                            finishLoginError(msg);
                                        });
                            }
                        },
                        "hero-qr-pair")
                .start();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pendingInstallAfterPermission) {
            pendingInstallAfterPermission = false;
            if (Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls()) {
                installDownloadedUpdate();
            }
        }
        resumeUpdateDownload();
        checkForUpdate(false);
        maybeShowPendingUpdate();
    }

    private String appVersion() {
        try {
            return String.valueOf(getPackageManager().getPackageInfo(getPackageName(), 0).versionName);
        } catch (Exception e) {
            return "";
        }
    }

    private static int[] parseVersion(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (s.startsWith("v") || s.startsWith("V")) s = s.substring(1);
        int dash = s.indexOf('-');
        if (dash >= 0) s = s.substring(0, dash);
        String[] parts = s.split("\\.");
        int[] out = new int[Math.max(3, parts.length)];
        for (int i = 0; i < parts.length; i++) {
            try {
                out[i] = Integer.parseInt(parts[i].replaceAll("[^0-9].*$", ""));
            } catch (Exception e) {
                out[i] = 0;
            }
        }
        return out;
    }

    private static boolean isNewerVersion(String latest, String current) {
        int[] a = parseVersion(latest);
        int[] b = parseVersion(current);
        int n = Math.max(a.length, b.length);
        for (int i = 0; i < n; i++) {
            int x = i < a.length ? a[i] : 0;
            int y = i < b.length ? b[i] : 0;
            if (x != y) return x > y;
        }
        return false;
    }

    private static boolean isValidUpdateUrl(String url) {
        if (url == null) return false;
        return url.startsWith("https://github.com/omarhowari/Herocode/releases/download/")
                || url.startsWith("https://github.com/omarhowari/Herocode/releases/latest/download/");
    }

    private void checkForUpdate(boolean force) {
        long now = System.currentTimeMillis();
        if (!force && now - lastUpdateCheckAt < UPDATE_CHECK_INTERVAL_MS) {
            maybeShowPendingUpdate();
            return;
        }
        if (updateChecking) return;
        updateChecking = true;
        lastUpdateCheckAt = now;
        final String current = appVersion();
        new Thread(
                        () -> {
                            String latest = "";
                            String apkUrl = "";
                            HttpURLConnection conn = null;
                            try {
                                conn = (HttpURLConnection) new URL(UPDATE_API).openConnection();
                                conn.setConnectTimeout(7000);
                                conn.setReadTimeout(8000);
                                conn.setRequestMethod("GET");
                                conn.setRequestProperty("Accept", "application/vnd.github+json");
                                conn.setRequestProperty("User-Agent", "HeroCodeApp/" + current);
                                if (conn.getResponseCode() == 200) {
                                    String text = readAll(conn.getInputStream());
                                    JSONObject rel = new JSONObject(text == null ? "{}" : text);
                                    String tag = rel.optString("tag_name", "");
                                    latest =
                                            tag.startsWith("v") || tag.startsWith("V")
                                                    ? tag.substring(1)
                                                    : tag;
                                    JSONArray assets = rel.optJSONArray("assets");
                                    if (assets != null) {
                                        for (int pass = 0; pass < 2 && apkUrl.isEmpty(); pass++) {
                                            for (int i = 0; i < assets.length(); i++) {
                                                JSONObject a = assets.optJSONObject(i);
                                                if (a == null) continue;
                                                String name = a.optString("name", "");
                                                String u = a.optString("browser_download_url", "");
                                                if (!isValidUpdateUrl(u)) continue;
                                                boolean match =
                                                        pass == 0
                                                                ? "HeroCode-Mobile.apk".equals(name)
                                                                : name.startsWith("HeroCode-Mobile")
                                                                        && name.endsWith(".apk");
                                                if (match) {
                                                    apkUrl = u;
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }
                            } catch (Exception ignored) {
                                /* فحص التحديث اختياري */
                            } finally {
                                if (conn != null) conn.disconnect();
                            }
                            updateChecking = false;
                            if (!latest.isEmpty()
                                    && !apkUrl.isEmpty()
                                    && isNewerVersion(latest, current)) {
                                pendingUpdateVersion = latest;
                                pendingUpdateUrl = apkUrl;
                                runOnUiThread(() -> maybeShowPendingUpdate());
                            }
                        },
                        "hero-update-check")
                .start();
    }

    private boolean updateApkReady(String version) {
        if (version == null || !version.equals(prefs.getString(KEY_UPDATE_APK_VERSION, ""))) {
            return false;
        }
        File f = UpdateProvider.apkFile(this);
        return f.exists() && f.length() > 0;
    }

    private void maybeShowPendingUpdate() {
        if (isFinishing() || isDestroyed()) return;
        if (pendingUpdateVersion.isEmpty() || pendingUpdateUrl.isEmpty()) return;
        if (pendingUpdateVersion.equals(dismissedUpdateVersion)) return;
        if (updateDialog != null && updateDialog.isShowing()) return;
        showUpdateDialog(pendingUpdateVersion, pendingUpdateUrl);
    }

    private void showUpdateDialog(final String version, final String apkUrl) {
        if (isFinishing() || isDestroyed()) return;
        if (updateDialog != null && updateDialog.isShowing()) return;
        final boolean ready = updateApkReady(version);
        AlertDialog.Builder b =
                new AlertDialog.Builder(this)
                        .setTitle(
                                ready
                                        ? "تحديث جاهز للتثبيت"
                                        : "يوجد تحديث جديد لـ Hero Code")
                        .setMessage(
                                ready
                                        ? "تم تنزيل التحديث v"
                                                + version
                                                + " وهو جاهز للتثبيت الآن."
                                        : "يتوفر إصدار جديد v"
                                                + version
                                                + " (إصدارك الحالي v"
                                                + appVersion()
                                                + ").\nهل تريد تنزيل التحديث وتثبيته الآن؟")
                        .setCancelable(true)
                        .setNegativeButton(
                                "لاحقاً",
                                (d, w) -> {
                                    dismissedUpdateVersion = version;
                                });
        if (ready) {
            b.setPositiveButton("تثبيت الآن", (d, w) -> installDownloadedUpdate());
        } else {
            b.setPositiveButton("تنزيل التحديث", (d, w) -> startUpdateDownload(version, apkUrl));
        }
        updateDialog = b.show();
    }

    private void startUpdateDownload(final String version, final String apkUrl) {
        try {
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm == null) throw new Exception("download manager unavailable");
            File old = UpdateProvider.apkFile(this);
            if (old.exists()) old.delete();
            prefs.edit().remove(KEY_UPDATE_APK_VERSION).remove(KEY_UPDATE_DOWNLOAD_ID).apply();
            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(apkUrl));
            req.setTitle("Hero Code v" + version);
            req.setDescription("جارٍ تنزيل تحديث Hero Code");
            req.setMimeType("application/vnd.android.package-archive");
            req.setNotificationVisibility(
                    DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            req.setAllowedOverMetered(true);
            req.setAllowedOverRoaming(true);
            req.setDestinationInExternalFilesDir(
                    this, Environment.DIRECTORY_DOWNLOADS, UpdateProvider.APK_NAME);
            updateDownloadId = dm.enqueue(req);
            prefs.edit()
                    .putLong(KEY_UPDATE_DOWNLOAD_ID, updateDownloadId)
                    .putString(KEY_UPDATE_DOWNLOAD_VERSION, version)
                    .apply();
            Toast.makeText(
                            this,
                            "بدأ تنزيل التحديث v" + version + " في الخلفية…",
                            Toast.LENGTH_LONG)
                    .show();
        } catch (Exception e) {
            openUpdateInBrowser(version, apkUrl);
        }
    }

    private void openUpdateInBrowser(String version, String apkUrl) {
        String target = apkUrl;
        if (target == null || target.isEmpty()) target = UPDATE_APK_FALLBACK;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(target));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            Toast.makeText(this, "تعذّر فتح رابط التحديث", Toast.LENGTH_LONG).show();
        }
    }

    private void registerDownloadReceiver() {
        downloadReceiver =
                new BroadcastReceiver() {
                    @Override
                    public void onReceive(Context context, Intent intent) {
                        if (intent == null
                                || !DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) {
                            return;
                        }
                        long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
                        if (id > 0) onUpdateDownloadFinished(id);
                    }
                };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(downloadReceiver, filter, Context.RECEIVER_EXPORTED);
        } else {
            registerReceiver(downloadReceiver, filter);
        }
    }

    private void resumeUpdateDownload() {
        long id = prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L);
        if (id <= 0) return;
        DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        int status = -1;
        if (dm != null) {
            Cursor c = dm.query(new DownloadManager.Query().setFilterById(id));
            if (c != null) {
                try {
                    if (c.moveToFirst()) {
                        status = c.getInt(c.getColumnIndex(DownloadManager.COLUMN_STATUS));
                    }
                } finally {
                    c.close();
                }
            }
        }
        if (status == DownloadManager.STATUS_SUCCESSFUL || status == DownloadManager.STATUS_FAILED) {
            onUpdateDownloadFinished(id);
        }
    }

    private void onUpdateDownloadFinished(final long id) {
        long stored = prefs.getLong(KEY_UPDATE_DOWNLOAD_ID, -1L);
        if (stored <= 0 || id != stored) return;
        final String version = prefs.getString(KEY_UPDATE_DOWNLOAD_VERSION, "");
        final String url = pendingUpdateUrl;
        prefs.edit().remove(KEY_UPDATE_DOWNLOAD_ID).apply();
        updateDownloadId = -1;
        int status = -1;
        DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        if (dm != null) {
            Cursor c = dm.query(new DownloadManager.Query().setFilterById(id));
            if (c != null) {
                try {
                    if (c.moveToFirst()) {
                        status = c.getInt(c.getColumnIndex(DownloadManager.COLUMN_STATUS));
                    }
                } finally {
                    c.close();
                }
            }
        }
        final int st = status;
        runOnUiThread(
                () -> {
                    if (isFinishing() || isDestroyed()) return;
                    File f = UpdateProvider.apkFile(MainActivity.this);
                    if (st == DownloadManager.STATUS_SUCCESSFUL && f.exists() && f.length() > 0) {
                        prefs.edit().putString(KEY_UPDATE_APK_VERSION, version).apply();
                        updateDialog =
                                new AlertDialog.Builder(MainActivity.this)
                                        .setTitle("تم تنزيل التحديث")
                                        .setMessage(
                                                "تم تنزيل Hero Code v"
                                                        + version
                                                        + " بنجاح. اضغط «تثبيت الآن» لإكمال التحديث.")
                                        .setPositiveButton(
                                                "تثبيت الآن", (d, w) -> installDownloadedUpdate())
                                        .setNegativeButton("لاحقاً", null)
                                        .show();
                    } else if (st == DownloadManager.STATUS_FAILED) {
                        updateDialog =
                                new AlertDialog.Builder(MainActivity.this)
                                        .setTitle("تعذّر تنزيل التحديث")
                                        .setMessage(
                                                "لم يكتمل تنزيل التحديث. هل تريد فتح الرابط في المتصفح؟")
                                        .setPositiveButton(
                                                "فتح في المتصفح",
                                                (d, w) -> openUpdateInBrowser(version, url))
                                        .setNegativeButton("إلغاء", null)
                                        .show();
                    }
                });
    }

    private void installDownloadedUpdate() {
        File f = UpdateProvider.apkFile(this);
        if (!f.exists() || f.length() <= 0) {
            prefs.edit().remove(KEY_UPDATE_APK_VERSION).apply();
            Toast.makeText(this, "ملف التحديث غير موجود — أعد المحاولة", Toast.LENGTH_LONG).show();
            return;
        }
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            updateDialog =
                    new AlertDialog.Builder(this)
                            .setTitle("السماح بتثبيت التحديث")
                            .setMessage(
                                    "سيُطلب منك السماح لتطبيق Hero Code بتثبيت التطبيقات. فعّل الخيار ثم ارجع واضغط «تثبيت الآن».")
                            .setPositiveButton(
                                    "فتح الإعدادات",
                                    (d, w) -> {
                                        pendingInstallAfterPermission = true;
                                        try {
                                            startActivity(
                                                    new Intent(
                                                            Settings
                                                                    .ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                                            Uri.parse(
                                                                    "package:"
                                                                            + getPackageName())));
                                        } catch (Exception ignored) {
                                            /* تجاهل */
                                        }
                                    })
                            .setNegativeButton("إلغاء", null)
                            .show();
            return;
        }
        try {
            Uri apkUri =
                    new Uri.Builder()
                            .scheme("content")
                            .authority(UpdateProvider.AUTHORITY)
                            .appendPath("update.apk")
                            .build();
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(apkUri, "application/vnd.android.package-archive");
            i.addFlags(
                    Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            openUpdateInBrowser("", pendingUpdateUrl);
        }
    }

    private LinearLayout buildLoginView() {
        LinearLayout v = new LinearLayout(this);
        v.setOrientation(LinearLayout.VERTICAL);
        v.setGravity(Gravity.CENTER);
        v.setBackgroundColor(BG);
        v.setPadding((int) dp(28), (int) dp(36), (int) dp(28), (int) dp(28));
        v.setClickable(true);

        TextView title = new TextView(this);
        title.setText("Hero Code");
        title.setTextColor(Color.parseColor("#35b06a"));
        title.setTextSize(32);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        title.setGravity(Gravity.CENTER);
        v.addView(title);

        TextView sub = new TextView(this);
        sub.setText("وكيل البرمجة على كمبيوترك — من هاتفك");
        sub.setTextColor(Color.parseColor("#a2b7ae"));
        sub.setTextSize(15);
        sub.setGravity(Gravity.CENTER);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(6);
        v.addView(sub, lp);

        TextView heading = new TextView(this);
        heading.setText("اربط هاتفك بالكمبيوتر");
        heading.setTextColor(Color.parseColor("#e9efe9"));
        heading.setTextSize(18);
        heading.setTypeface(Typeface.DEFAULT_BOLD);
        heading.setGravity(Gravity.CENTER);
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(34);
        v.addView(heading, lp);

        TextView note = new TextView(this);
        note.setText("افتح Hero Code على الكمبيوتر ← الإعدادات ← الهاتف، ثم امسح رمز QR هنا.\nيتزامن الهاتف تلقائياً مع الحساب والمحادثات المربوطة على الكمبيوتر.");
        note.setTextColor(Color.parseColor("#a2b7ae"));
        note.setTextSize(14);
        note.setGravity(Gravity.CENTER);
        note.setLineSpacing(dp(4), 1f);
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(10);
        v.addView(note, lp);

        Button qrBtn = new Button(this);
        qrBtn.setText("ربط بالباركود (QR)");
        qrBtn.setAllCaps(false);
        qrBtn.setTextColor(Color.parseColor("#06110e"));
        qrBtn.setTextSize(16);
        qrBtn.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable qbg = new GradientDrawable();
        qbg.setColor(Color.parseColor("#35b06a"));
        qbg.setCornerRadius(dp(12));
        qrBtn.setBackground(qbg);
        qrBtn.setPadding((int) dp(16), (int) dp(14), (int) dp(16), (int) dp(14));
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(26);
        v.addView(qrBtn, lp);
        qrBtn.setOnClickListener(view -> openQrScanner());

        TextView orText = new TextView(this);
        orText.setText("أو");
        orText.setTextColor(Color.parseColor("#a2b7ae"));
        orText.setTextSize(13);
        orText.setGravity(Gravity.CENTER);
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(14);
        v.addView(orText, lp);

        loginBtn = new Button(this);
        loginBtn.setText("تسجيل الدخول بحساب Google");
        loginBtn.setAllCaps(false);
        loginBtn.setTextColor(Color.parseColor("#1f1f1f"));
        loginBtn.setTextSize(16);
        loginBtn.setTypeface(Typeface.DEFAULT_BOLD);
        GradientDrawable gbg = new GradientDrawable();
        gbg.setColor(Color.WHITE);
        gbg.setCornerRadius(dp(12));
        loginBtn.setBackground(gbg);
        loginBtn.setPadding((int) dp(16), (int) dp(14), (int) dp(16), (int) dp(14));
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(10);
        v.addView(loginBtn, lp);
        loginBtn.setOnClickListener(view -> chooseGoogleAccount());

        loginProgress = new ProgressBar(this);
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(14);
        lp.gravity = Gravity.CENTER;
        loginProgress.setVisibility(View.GONE);
        v.addView(loginProgress, lp);

        loginError = new TextView(this);
        loginError.setTextColor(Color.parseColor("#ffb4a8"));
        loginError.setTextSize(14);
        loginError.setGravity(Gravity.CENTER);
        loginError.setVisibility(View.GONE);
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(14);
        v.addView(loginError, lp);

        TextView manualEmail = new TextView(this);
        manualEmail.setText("إدخال البريد الإلكتروني يدوياً");
        manualEmail.setTextColor(Color.parseColor("#35b06a"));
        manualEmail.setTextSize(14);
        manualEmail.setGravity(Gravity.CENTER);
        manualEmail.setPadding((int) dp(12), (int) dp(12), (int) dp(12), (int) dp(12));
        manualEmail.setOnClickListener(view -> askEmailFallback());
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(4);
        v.addView(manualEmail, lp);

        loginCancel = new TextView(this);
        loginCancel.setText("رجوع");
        loginCancel.setTextColor(Color.parseColor("#a2b7ae"));
        loginCancel.setTextSize(15);
        loginCancel.setGravity(Gravity.CENTER);
        loginCancel.setPadding((int) dp(12), (int) dp(14), (int) dp(12), (int) dp(14));
        loginCancel.setVisibility(View.GONE);
        loginCancel.setOnClickListener(view -> hideLoginToWeb());
        lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = (int) dp(8);
        v.addView(loginCancel, lp);

        return v;
    }

    private void showLogin(String msg, boolean fromWeb) {
        loginFromWeb = fromWeb;
        web.setVisibility(View.GONE);
        loginView.setVisibility(View.VISIBLE);
        loginProgress.setVisibility(View.GONE);
        loginBtn.setEnabled(true);
        loginBtn.setText("تسجيل الدخول بحساب Google");
        if (msg != null && !msg.isEmpty()) {
            loginError.setText(msg);
            loginError.setVisibility(View.VISIBLE);
        } else {
            loginError.setVisibility(View.GONE);
        }
        loginCancel.setVisibility(fromWeb ? View.VISIBLE : View.GONE);
    }

    private void setLoginBusy(String btnText) {
        loginError.setVisibility(View.GONE);
        loginBtn.setEnabled(false);
        loginBtn.setText(btnText);
        loginProgress.setVisibility(View.VISIBLE);
    }

    private void hideLoginToWeb() {
        loginView.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        loginFromWeb = false;
    }

    private void enterApp() {
        loginView.setVisibility(View.GONE);
        web.setVisibility(View.VISIBLE);
        loginFromWeb = false;
        errorShown = false;
        autoRecovering = false;
        String saved = prefs.getString(KEY_URL, "");
        if (saved == null || saved.isEmpty()) {
            String email = storedEmail();
            if (googleConfigured() && !email.isEmpty()) {
                autoDiscoverAndLoad(email, false);
                return;
            }
            showServerDialog("", false);
        } else {
            loadServer(saved);
        }
    }

    private void finishLoginSuccess() {
        loginProgress.setVisibility(View.GONE);
        loginBtn.setEnabled(true);
        loginBtn.setText("تسجيل الدخول بحساب Google");
        loginError.setVisibility(View.GONE);
        enterApp();
    }

    private void finishLoginError(String msg) {
        loginProgress.setVisibility(View.GONE);
        loginBtn.setEnabled(true);
        loginBtn.setText("تسجيل الدخول بحساب Google");
        loginError.setText(msg == null ? "" : msg);
        loginError.setVisibility(View.VISIBLE);
    }

    private static String base64Url(byte[] data) {
        return Base64.encodeToString(data, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
    }

    private static String hex(byte[] data) {
        StringBuilder sb = new StringBuilder();
        for (byte b : data) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private void chooseGoogleAccount() {
        if (!googleConfigured()) {
            finishLoginError("تسجيل الدخول بحساب Google غير مفعّل في هذا الإصدار");
            return;
        }
        loginError.setVisibility(View.GONE);
        try {
            Intent intent =
                    AccountManager.newChooseAccountIntent(
                            null, null, new String[] { "com.google" }, null, null, null, null);
            startActivityForResult(intent, REQ_CHOOSE_ACCOUNT);
        } catch (Exception e) {
            askEmailFallback();
        }
    }

    private void askEmailFallback() {
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        input.setHint("example@gmail.com");
        String saved = prefs.getString(KEY_EMAIL, "");
        if (saved != null && !saved.isEmpty()) input.setText(saved);
        input.setSingleLine(true);
        int pad = (int) dp(20);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(input);
        new AlertDialog.Builder(this)
                .setTitle("بريد حساب Google")
                .setMessage("اكتب بريد حساب Google نفسه المسجّل على الكمبيوتر:")
                .setView(box)
                .setPositiveButton(
                        "متابعة",
                        (d, w) -> {
                            String email = input.getText().toString().trim().toLowerCase(Locale.ROOT);
                            if (email.isEmpty() || !email.contains("@") || email.length() > 254) {
                                finishLoginError("أدخل بريد Google بشكل صحيح");
                                return;
                            }
                            prefs.edit().putString(KEY_EMAIL, email).apply();
                            startGoogleLoginForEmail(email);
                        })
                .setNegativeButton("إلغاء", null)
                .show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK_FILES) {
            ValueCallback<Uri[]> cb = filePathCallback;
            filePathCallback = null;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    ClipData clip = data.getClipData();
                    int count = clip.getItemCount();
                    if (count > 0) {
                        List<Uri> uris = new ArrayList<>();
                        for (int i = 0; i < count; i++) {
                            Uri u = clip.getItemAt(i).getUri();
                            if (u != null) uris.add(u);
                        }
                        if (!uris.isEmpty()) results = uris.toArray(new Uri[0]);
                    }
                } else if (data.getData() != null) {
                    results = new Uri[] {data.getData()};
                }
            }
            if (cb != null) cb.onReceiveValue(results);
            return;
        }
        if (requestCode == REQ_SCAN_QR) {
            if (resultCode == RESULT_OK && data != null) {
                String text = data.getStringExtra(QrScanActivity.EXTRA_RESULT);
                if (text != null && !text.trim().isEmpty()) handleQrText(text);
            }
            return;
        }
        if (requestCode != REQ_CHOOSE_ACCOUNT) return;
        if (resultCode != RESULT_OK || data == null) return;
        String email = data.getStringExtra(AccountManager.KEY_ACCOUNT_NAME);
        email = email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
        if (email.isEmpty()) {
            askEmailFallback();
            return;
        }
        prefs.edit().putString(KEY_EMAIL, email).apply();
        startGoogleLoginForEmail(email);
    }

    private void startGoogleLoginForEmail(final String email) {
        if (!googleConfigured()) {
            finishLoginError("تسجيل الدخول بحساب Google غير مفعّل في هذا الإصدار");
            return;
        }
        setLoginBusy("جارٍ إيجاد الكمبيوتر…");
        new Thread(
                        () -> {
                            String found = discoverDesktopUrl(email, 25000);
                            if (found.isEmpty()) {
                                String saved = prefs.getString(KEY_URL, "");
                                if (saved != null && !saved.isEmpty() && pingDesktop(saved)) {
                                    found = normalizeUrl(saved);
                                }
                            }
                            final String url = found;
                            runOnUiThread(
                                    () -> {
                                        if (isFinishing() || isDestroyed()) return;
                                        if (url == null || url.isEmpty()) {
                                            finishLoginError(
                                                    "ما لقينا كمبيوتر Hero Code مربوطاً بحساب "
                                                            + email
                                                            + "\nتأكد أنك مسجّل الدخول بنفس حساب Google على الكمبيوتر وأن التطبيق مفتوح ومتصل بالإنترنت.");
                                            return;
                                        }
                                        prefs.edit().putString(KEY_URL, url).apply();
                                        launchGoogleAuth(email);
                                    });
                        },
                        "hero-discover-login")
                .start();
    }

    private void launchGoogleAuth(String email) {
        if (!googleConfigured()) {
            finishLoginError("تسجيل الدخول بحساب Google غير مفعّل في هذا الإصدار");
            return;
        }
        try {
            int port = ensureLoopback();
            byte[] random = new byte[32];
            new SecureRandom().nextBytes(random);
            String verifier = base64Url(random);
            String challenge =
                    base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
            byte[] stateBytes = new byte[16];
            new SecureRandom().nextBytes(stateBytes);
            String state = hex(stateBytes);
            String redirect = "http://127.0.0.1:" + port + "/callback";
            synchronized (authLock) {
                pendingState = state;
                pendingVerifier = verifier;
                pendingRedirect = redirect;
            }
            Uri.Builder b = Uri.parse(AUTH_ENDPOINT).buildUpon();
            b.appendQueryParameter("client_id", AuthConfig.GOOGLE_CLIENT_ID);
            b.appendQueryParameter("redirect_uri", redirect);
            b.appendQueryParameter("response_type", "code");
            b.appendQueryParameter("scope", "openid email profile");
            b.appendQueryParameter("code_challenge", challenge);
            b.appendQueryParameter("code_challenge_method", "S256");
            b.appendQueryParameter("state", state);
            b.appendQueryParameter("prompt", "select_account");
            if (email != null && !email.isEmpty()) b.appendQueryParameter("login_hint", email);
            loginError.setVisibility(View.GONE);
            loginBtn.setEnabled(false);
            loginBtn.setText("جارٍ تسجيل الدخول…");
            loginProgress.setVisibility(View.VISIBLE);
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(b.build().toString()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (Exception e) {
            synchronized (authLock) {
                pendingState = "";
            }
            finishLoginError("تعذّر فتح متصفح Google — تأكد من وجود متصفح على الهاتف");
        }
    }

    private synchronized int ensureLoopback() throws Exception {
        if (loopback != null && !loopback.isClosed()) return loopbackPort;
        ServerSocket ss = new ServerSocket(0, 20, InetAddress.getByName("127.0.0.1"));
        loopback = ss;
        loopbackPort = ss.getLocalPort();
        Thread t = new Thread(() -> {
            while (true) {
                try {
                    Socket s = ss.accept();
                    handleLoopback(s);
                } catch (Exception e) {
                    if (ss.isClosed()) break;
                }
            }
        }, "hero-loopback");
        t.setDaemon(true);
        t.start();
        return loopbackPort;
    }

    private void handleLoopback(Socket socket) {
        try {
            socket.setSoTimeout(10000);
            BufferedReader in = new BufferedReader(new InputStreamReader(socket.getInputStream(), StandardCharsets.UTF_8));
            String line = in.readLine();
            if (line == null) {
                socket.close();
                return;
            }
            for (int i = 0; i < 40; i++) {
                String h = in.readLine();
                if (h == null || h.isEmpty()) break;
            }
            String target = "";
            String[] parts = line.split(" ");
            if (parts.length >= 2) target = parts[1];
            Uri uri = Uri.parse("http://127.0.0.1" + target);
            if (!"/callback".equals(uri.getPath())) {
                respondHtml(socket, 404, "غير موجود", "هذه الصفحة خاصة بتسجيل الدخول.");
                return;
            }
            String state = uri.getQueryParameter("state");
            String error = uri.getQueryParameter("error");
            String code = uri.getQueryParameter("code");
            String expected;
            String redirect;
            String verifier;
            synchronized (authLock) {
                expected = pendingState;
                redirect = pendingRedirect;
                verifier = pendingVerifier;
                pendingState = "";
            }
            if (expected.isEmpty() || state == null || !expected.equals(state)) {
                respondHtml(socket, 400, "طلب غير صالح", "انتهت صلاحية تسجيل الدخول. ارجع إلى تطبيق Hero Code وحاول مجدداً.");
                return;
            }
            if (error != null && !error.isEmpty()) {
                String msg = "access_denied".equals(error) ? "تم إلغاء تسجيل الدخول" : ("تعذّر تسجيل الدخول: " + error);
                respondHtml(socket, 200, "لم يكتمل تسجيل الدخول", "يمكنك إغلاق هذه الصفحة والعودة إلى تطبيق Hero Code.");
                runOnUiThread(() -> finishLoginError(msg));
                return;
            }
            if (code == null || code.isEmpty()) {
                respondHtml(socket, 400, "طلب غير مكتمل", "لم يصل رمز التفويض من Google. حاول مجدداً من التطبيق.");
                runOnUiThread(() -> finishLoginError("لم يصل رمز التفويض من Google"));
                return;
            }
            try {
                String base = prefs.getString(KEY_URL, "");
                String usedIdToken = "";
                String usedEmail = "";
                String sessionToken = "";
                String sessionUser = "";
                String desktopErr = null;
                if (base != null && !base.isEmpty()) {
                    try {
                        JSONObject acc = exchangeViaDesktop(base, code, redirect, verifier);
                        usedIdToken = acc.optString("idToken", "");
                        usedEmail = acc.optString("email", "");
                        sessionToken = acc.optString("token", "");
                        sessionUser = acc.optString("displayName", acc.optString("username", ""));
                    } catch (Exception ex) {
                        desktopErr = ex.getMessage();
                        if (ex instanceof DesktopAuthException) {
                            throw ex;
                        }
                    }
                }
                if (usedIdToken.isEmpty() && sessionToken.isEmpty()) {
                    try {
                        String[] tokens = exchangeGoogleCode(code, redirect, verifier);
                        usedIdToken = tokens[0];
                        usedEmail = tokens[1];
                    } catch (Exception directEx) {
                        if (desktopErr != null && !desktopErr.isEmpty()) throw new Exception(desktopErr);
                        throw directEx;
                    }
                }
                if (usedEmail == null || usedEmail.isEmpty()) usedEmail = storedEmail();
                usedEmail = usedEmail.trim().toLowerCase(Locale.ROOT);
                SharedPreferences.Editor ed = prefs.edit().putString(KEY_ID_TOKEN, usedIdToken).putString(KEY_EMAIL, usedEmail);
                if (!sessionToken.isEmpty()) {
                    ed.putString(KEY_SESSION_TOKEN, sessionToken).putString(KEY_SESSION_USER, sessionUser);
                }
                ed.apply();
                respondHtml(socket, 200, "تم تسجيل الدخول بنجاح", "تم تسجيل الدخول بحساب " + usedEmail + " — ارجع الآن إلى تطبيق Hero Code.");
                runOnUiThread(this::finishLoginSuccess);
            } catch (Exception ex) {
                String msg = ex.getMessage() != null ? ex.getMessage() : "تعذّر إكمال تسجيل الدخول مع Google";
                respondHtml(socket, 200, "تعذّر إكمال تسجيل الدخول", msg);
                runOnUiThread(() -> finishLoginError(msg));
            }
        } catch (Exception e) {
            /* تجاهل */
        } finally {
            try {
                socket.close();
            } catch (Exception ignored) {
                /* تجاهل */
            }
        }
    }

    private static String readAll(InputStream is) throws Exception {
        if (is == null) return "";
        BufferedReader r = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = r.readLine()) != null) sb.append(line);
        r.close();
        return sb.toString();
    }

    private static class DesktopAuthException extends Exception {
        DesktopAuthException(String message) {
            super(message);
        }
    }

    private JSONObject exchangeViaDesktop(String base, String code, String redirect, String verifier) throws Exception {
        String url = normalizeUrl(base) + "/api/google/code";
        JSONObject body = new JSONObject();
        body.put("code", code);
        body.put("redirectUri", redirect);
        body.put("codeVerifier", verifier);
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Type", "application/json; charset=utf-8");
        headers.put("User-Agent", "HeroCodeApp/1.0");
        TunnelHttp.Response r =
                TunnelHttp.request(
                        normalizeUrl(base),
                        "POST",
                        "/api/google/code",
                        headers,
                        body.toString().getBytes(StandardCharsets.UTF_8),
                        35000);
        JSONObject j = new JSONObject(r.body == null || r.body.isEmpty() ? "{}" : r.body);
        String token = j.optString("token", "");
        if (r.status >= 400 || token.isEmpty()) {
            String err = j.optString("error", "");
            String msg = err.isEmpty() ? "تعذّر إكمال تسجيل الدخول عبر الكمبيوتر" : err;
            if (r.status >= 400 && r.status < 500) throw new DesktopAuthException(msg);
            throw new Exception(msg);
        }
        return j;
    }

    private String[] exchangeGoogleCode(String code, String redirect, String verifier) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(TOKEN_ENDPOINT).openConnection();
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(20000);
        conn.setRequestMethod("POST");
        conn.setDoOutput(true);
        conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded; charset=utf-8");
        String form =
                "code=" + URLEncoder.encode(code, "UTF-8")
                        + "&client_id=" + URLEncoder.encode(AuthConfig.GOOGLE_CLIENT_ID, "UTF-8")
                        + "&client_secret=" + URLEncoder.encode(AuthConfig.GOOGLE_CLIENT_SECRET, "UTF-8")
                        + "&redirect_uri=" + URLEncoder.encode(redirect, "UTF-8")
                        + "&grant_type=authorization_code"
                        + "&code_verifier=" + URLEncoder.encode(verifier, "UTF-8");
        OutputStream os = conn.getOutputStream();
        os.write(form.getBytes(StandardCharsets.UTF_8));
        os.close();
        int status = conn.getResponseCode();
        InputStream is = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
        String body = readAll(is);
        conn.disconnect();
        JSONObject j = new JSONObject(body == null || body.isEmpty() ? "{}" : body);
        String idToken = j.optString("id_token", "");
        if (status >= 400 || idToken.isEmpty()) {
            String desc = j.optString("error_description", "");
            if (desc.isEmpty()) desc = j.optString("error", "");
            if (desc.isEmpty()) desc = "رفض خادم Google الطلب";
            throw new Exception(desc);
        }
        String[] seg = idToken.split("\\.");
        if (seg.length < 2) throw new Exception("رمز الحساب غير صالح");
        byte[] decoded = Base64.decode(seg[1], Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
        JSONObject claims = new JSONObject(new String(decoded, StandardCharsets.UTF_8));
        String email = claims.optString("email", "");
        boolean verified = claims.optBoolean("email_verified", false) || "true".equals(claims.optString("email_verified", ""));
        String aud = claims.optString("aud", "");
        if (email.isEmpty() || !verified) throw new Exception("حساب Google غير موثّق");
        if (!aud.isEmpty() && !aud.equals(AuthConfig.GOOGLE_CLIENT_ID)) throw new Exception("رمز Google لا يطابق التطبيق");
        return new String[] { idToken, email };
    }

    private static String esc(String s) {
        return String.valueOf(s == null ? "" : s)
                .replace("&", "&amp;")
                .replace("<", "&lt;")
                .replace(">", "&gt;")
                .replace("\"", "&quot;")
                .replace("'", "&#39;");
    }

    private void respondHtml(Socket socket, int status, String title, String message) {
        try {
            String html =
                    "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\">"
                            + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>"
                            + esc(title)
                            + "</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#071412;color:#e9efe9;font-family:Tahoma,'Segoe UI',sans-serif}"
                            + ".card{max-width:380px;margin:20px;padding:30px 24px;border-radius:16px;background:#0a1a17;border:1px solid #1e3a32;text-align:center}"
                            + "h1{font-size:20px;margin:0 0 10px;color:#35b06a}p{font-size:15px;line-height:1.7;color:#a2b7ae;margin:0}</style></head>"
                            + "<body><div class=\"card\"><h1>"
                            + esc(title)
                            + "</h1><p>"
                            + esc(message)
                            + "</p></div></body></html>";
            byte[] body = html.getBytes(StandardCharsets.UTF_8);
            String reason = status == 200 ? "OK" : (status == 404 ? "Not Found" : "Bad Request");
            String headers =
                    "HTTP/1.1 " + status + " " + reason + "\r\n"
                            + "Content-Type: text/html; charset=utf-8\r\n"
                            + "Content-Length: " + body.length + "\r\n"
                            + "Cache-Control: no-store\r\n"
                            + "Connection: close\r\n\r\n";
            OutputStream out = socket.getOutputStream();
            out.write(headers.getBytes(StandardCharsets.US_ASCII));
            out.write(body);
            out.flush();
        } catch (Exception ignored) {
            /* تجاهل */
        }
    }

    private static String topicForEmail(String email) {
        String e = email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
        if (e.isEmpty()) return "";
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(("herocode-link-v1|" + e).getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (byte b : d) sb.append(String.format("%02x", b));
            return "herocode-" + sb.substring(0, 40);
        } catch (Exception ex) {
            return "";
        }
    }

    private static String readAllLines(InputStream is) throws Exception {
        if (is == null) return "";
        BufferedReader r = new BufferedReader(new InputStreamReader(is, StandardCharsets.UTF_8));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = r.readLine()) != null) sb.append(line).append('\n');
        r.close();
        return sb.toString();
    }

    private String fetchLatestRelayUrl(String topic) {
        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("User-Agent", "HeroCodeApp/1.0");
            TunnelHttp.Response r =
                    TunnelHttp.request(
                            "https://ntfy.sh",
                            "GET",
                            "/" + topic + "/json?poll=1&since=all",
                            headers,
                            null,
                            12000);
            if (r.status != 200) return "";
            String text = r.body == null ? "" : r.body;
            String best = "";
            long bestTs = -1;
            for (String line : text.split("\\r?\\n")) {
                if (line.trim().isEmpty()) continue;
                JSONObject ev;
                try {
                    ev = new JSONObject(line);
                } catch (Exception ignored) {
                    continue;
                }
                String event = ev.optString("event", "message");
                if (!event.isEmpty() && !"message".equals(event)) continue;
                String msg = ev.optString("message", "");
                if (msg.isEmpty()) continue;
                JSONObject body;
                try {
                    body = new JSONObject(msg);
                } catch (Exception ignored) {
                    continue;
                }
                if (!"hero-code".equals(body.optString("app", ""))) continue;
                String url = normalizeUrl(body.optString("url", ""));
                if (!url.matches("https://[a-z0-9-]+\\.trycloudflare\\.com")) continue;
                long ts = body.optLong("ts", ev.optLong("time", 0) * 1000L);
                if (ts >= bestTs) {
                    bestTs = ts;
                    best = url;
                }
            }
            return best;
        } catch (Exception e) {
            return "";
        }
    }

    private boolean pingDesktop(String base) {
        try {
            Map<String, String> headers = new HashMap<>();
            headers.put("User-Agent", "HeroCodeApp/1.0");
            TunnelHttp.Response r =
                    TunnelHttp.request(normalizeUrl(base), "GET", "/api/ping", headers, null, 6000);
            if (r.status != 200) return false;
            String text = r.body;
            if (text == null || text.isEmpty()) return false;
            JSONObject j = new JSONObject(text);
            return "hero-code".equals(j.optString("app", "")) && j.optBoolean("ok", false);
        } catch (Exception e) {
            return false;
        }
    }

    private String discoverDesktopUrl(String email, long timeoutMs) {
        String topic = topicForEmail(email);
        if (topic.isEmpty()) return "";
        long deadline = System.currentTimeMillis() + Math.max(3000, timeoutMs);
        while (true) {
            String url = fetchLatestRelayUrl(topic);
            if (!url.isEmpty() && pingDesktop(url)) return url;
            long left = deadline - System.currentTimeMillis();
            if (left <= 400) break;
            try {
                Thread.sleep(Math.min(2500, left));
            } catch (InterruptedException ie) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return "";
    }

    private void autoDiscoverAndLoad(final String email, final boolean fromError) {
        if (autoRecovering) return;
        autoRecovering = true;
        loginFromWeb = false;
        web.setVisibility(View.GONE);
        loginView.setVisibility(View.VISIBLE);
        loginCancel.setVisibility(View.GONE);
        setLoginBusy("جارٍ الاتصال بالكمبيوتر…");
        new Thread(
                        () -> {
                            final String found = discoverDesktopUrl(email, fromError ? 18000 : 22000);
                            runOnUiThread(
                                    () -> {
                                        autoRecovering = false;
                                        if (isFinishing() || isDestroyed()) return;
                                        if (found != null && !found.isEmpty()) {
                                            prefs.edit().putString(KEY_URL, found).apply();
                                            loginProgress.setVisibility(View.GONE);
                                            loginBtn.setEnabled(true);
                                            loginBtn.setText("تسجيل الدخول بحساب Google");
                                            loginView.setVisibility(View.GONE);
                                            web.setVisibility(View.VISIBLE);
                                            errorShown = false;
                                            loadServer(found);
                                        } else if (fromError) {
                                            loginProgress.setVisibility(View.GONE);
                                            loginBtn.setEnabled(true);
                                            loginBtn.setText("تسجيل الدخول بحساب Google");
                                            loginError.setVisibility(View.GONE);
                                            showServerDialog(prefs.getString(KEY_URL, ""), true);
                                        } else {
                                            finishLoginError(
                                                    "تعذّر الاتصال بالكمبيوتر — تأكد أن Hero Code مفتوح على الكمبيوتر ومتصل بالإنترنت.");
                                        }
                                    });
                        },
                        "hero-discover-recover")
                .start();
    }

    private void evalDiscoverCallback(String url) {
        if (web == null || isFinishing()) return;
        try {
            web.evaluateJavascript(
                    "(function(){try{if(window.__heroDiscoverCb)window.__heroDiscoverCb("
                            + JSONObject.quote(url == null ? "" : url)
                            + ");}catch(e){}})()",
                    null);
        } catch (Exception ignored) {
            /* تجاهل */
        }
    }

    private void handleMainFrameError(WebResourceRequest request) {
        if (request == null || !request.isForMainFrame() || errorShown || dialogOpen || autoRecovering) {
            return;
        }
        errorShown = true;
        String email = storedEmail();
        if (googleConfigured() && !email.isEmpty()) {
            autoDiscoverAndLoad(email, true);
            return;
        }
        Toast.makeText(MainActivity.this, "تعذّر الاتصال بالكمبيوتر", Toast.LENGTH_LONG).show();
        showServerDialog(prefs.getString(KEY_URL, ""), true);
    }

    private synchronized String ensureLocalProxy(String tunnelBase) {
        String base = normalizeUrl(tunnelBase);
        if (base.isEmpty()) return "";
        proxyTunnelBase = base;
        if (localProxy != null && !localProxy.isClosed() && localProxyPort > 0) {
            proxyBase = "http://127.0.0.1:" + localProxyPort;
            return proxyBase;
        }
        try {
            final ServerSocket ss = new ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"));
            localProxy = ss;
            localProxyPort = ss.getLocalPort();
            proxyBase = "http://127.0.0.1:" + localProxyPort;
            Thread t =
                    new Thread(
                            () -> {
                                while (true) {
                                    try {
                                        final Socket s = ss.accept();
                                        new Thread(
                                                        () -> {
                                                            String baseNow = proxyTunnelBase;
                                                            String host = "";
                                                            try {
                                                                host = Uri.parse(baseNow).getHost();
                                                            } catch (Exception ignored) {
                                                                /* تجاهل */
                                                            }
                                                            if (host == null || host.isEmpty()) {
                                                                try {
                                                                    s.close();
                                                                } catch (Exception ignored) {
                                                                    /* تجاهل */
                                                                }
                                                                return;
                                                            }
                                                            TunnelHttp.proxyConnection(s, host);
                                                        },
                                                        "hero-proxy-conn")
                                                .start();
                                    } catch (Exception e) {
                                        if (ss.isClosed()) break;
                                    }
                                }
                            },
                            "hero-local-proxy");
            t.setDaemon(true);
            t.start();
            return proxyBase;
        } catch (Exception e) {
            proxyBase = base;
            return "";
        }
    }

    private void loadServer(String base) {
        errorShown = false;
        String clean = normalizeUrl(base);
        if (clean.isEmpty()) return;
        String proxy = ensureLocalProxy(clean);
        web.loadUrl((proxy != null && !proxy.isEmpty() ? proxy : clean) + "/m");
    }

    private String normalizeUrl(String raw) {
        String u = raw == null ? "" : raw.trim();
        if (u.isEmpty()) {
            return "";
        }
        if (!u.startsWith("http://") && !u.startsWith("https://")) {
            u = "https://" + u;
        }
        while (u.endsWith("/")) {
            u = u.substring(0, u.length() - 1);
        }
        if (u.endsWith("/m")) {
            u = u.substring(0, u.length() - 2);
        }
        return u;
    }

    private void showServerDialog(String prefill, boolean isError) {
        if (isFinishing() || dialogOpen) {
            return;
        }
        dialogOpen = true;
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setHint("https://xxxx.trycloudflare.com");
        input.setText(prefill == null ? "" : prefill);
        input.setSingleLine(true);
        int pad = (int) dp(20);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(input);
        new AlertDialog.Builder(this)
                .setTitle(isError ? "تعذّر الاتصال — رابط الكمبيوتر" : "ربط الكمبيوتر")
                .setMessage("يعمل الربط تلقائياً عند تسجيل الدخول بنفس حساب Google على الجهازين.\nإذا لم يتصل تلقائياً تأكد أن Hero Code مفتوح على الكمبيوتر، أو الصق الرابط من:\nالإعدادات ← الهاتف (التحكم عن بُعد)")
                .setView(box)
                .setCancelable(false)
                .setPositiveButton(
                        "اتصال",
                        (d, w) -> {
                            dialogOpen = false;
                            String url = normalizeUrl(input.getText().toString());
                            if (!url.isEmpty()) {
                                prefs.edit().putString(KEY_URL, url).apply();
                                if (googleConfigured() && !hasGoogleSession()) showLogin("", false);
                                else loadServer(url);
                            }
                        })
                .setNegativeButton(
                        "إلغاء",
                        (d, w) -> {
                            dialogOpen = false;
                            if (prefs.getString(KEY_URL, "").isEmpty()) {
                                finish();
                            }
                        })
                .show();
    }

    private class Bridge {
        @JavascriptInterface
        public void changeServer() {
            runOnUiThread(() -> showServerDialog(prefs.getString(KEY_URL, ""), false));
        }

        @JavascriptInterface
        public void discoverServer() {
            if (bridgeDiscovering) {
                runOnUiThread(() -> evalDiscoverCallback(""));
                return;
            }
            final String email = storedEmail();
            if (email.isEmpty()) {
                runOnUiThread(() -> evalDiscoverCallback(""));
                return;
            }
            bridgeDiscovering = true;
            new Thread(
                            () -> {
                                String found = discoverDesktopUrl(email, 9000);
                                bridgeDiscovering = false;
                                final String out;
                                if (found != null && !found.isEmpty()) {
                                    prefs.edit().putString(KEY_URL, found).apply();
                                    String proxy = ensureLocalProxy(found);
                                    out = proxy == null || proxy.isEmpty() ? found : proxy;
                                } else {
                                    out = "";
                                }
                                runOnUiThread(() -> evalDiscoverCallback(out));
                            },
                            "hero-bridge-discover")
                    .start();
        }

        @JavascriptInterface
        public String getServerUrl() {
            return prefs.getString(KEY_URL, "");
        }

        @JavascriptInterface
        public String getAppVersion() {
            return appVersion();
        }

        @JavascriptInterface
        public boolean isGoogleConfigured() {
            return googleConfigured();
        }

        @JavascriptInterface
        public String getGoogleIdToken() {
            return prefs.getString(KEY_ID_TOKEN, "");
        }

        @JavascriptInterface
        public String getSession() {
            String token = prefs.getString(KEY_SESSION_TOKEN, "");
            if (token == null || token.isEmpty()) return "";
            try {
                JSONObject o = new JSONObject();
                o.put("token", token);
                o.put("username", prefs.getString(KEY_SESSION_USER, ""));
                return o.toString();
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void setSession(String token, String username) {
            String t = token == null ? "" : token;
            String u = username == null ? "" : username;
            prefs.edit().putString(KEY_SESSION_TOKEN, t).putString(KEY_SESSION_USER, u).apply();
        }

        @JavascriptInterface
        public void clearSession() {
            prefs.edit().remove(KEY_SESSION_TOKEN).remove(KEY_SESSION_USER).apply();
        }

        @JavascriptInterface
        public void signInWithGoogle() {
            runOnUiThread(() -> showLogin("", true));
        }

        @JavascriptInterface
        public void logout() {
            prefs.edit()
                    .remove(KEY_ID_TOKEN)
                    .remove(KEY_EMAIL)
                    .remove(KEY_SESSION_TOKEN)
                    .remove(KEY_SESSION_USER)
                    .apply();
            runOnUiThread(
                    () -> {
                        web.loadUrl("about:blank");
                        showLogin("", false);
                    });
        }
    }

    @Override
    public void onBackPressed() {
        if (loginView.getVisibility() == View.VISIBLE) {
            if (loginFromWeb) {
                hideLoginToWeb();
            } else {
                super.onBackPressed();
            }
            return;
        }
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        try {
            if (loopback != null) loopback.close();
        } catch (Exception ignored) {
            /* تجاهل */
        }
        loopback = null;
        try {
            if (localProxy != null) localProxy.close();
        } catch (Exception ignored) {
            /* تجاهل */
        }
        localProxy = null;
        localProxyPort = 0;
        proxyBase = "";
        if (web != null) {
            web.removeCallbacks(updateTick);
        }
        if (downloadReceiver != null) {
            try {
                unregisterReceiver(downloadReceiver);
            } catch (Exception ignored) {
                /* تجاهل */
            }
            downloadReceiver = null;
        }
        if (updateDialog != null) {
            try {
                updateDialog.dismiss();
            } catch (Exception ignored) {
                /* تجاهل */
            }
            updateDialog = null;
        }
        if (filePathCallback != null) {
            try {
                filePathCallback.onReceiveValue(null);
            } catch (Exception ignored) {
                /* تجاهل */
            }
            filePathCallback = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
