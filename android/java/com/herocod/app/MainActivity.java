package com.herocod.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.os.Bundle;
import android.text.InputType;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.Toast;

public class MainActivity extends Activity {
    private static final String PREFS = "hero";
    private static final String KEY_URL = "server_url";
    private static final int BG = Color.parseColor("#071412");

    private WebView web;
    private SharedPreferences prefs;
    private boolean errorShown = false;
    private boolean dialogOpen = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(BG);
        getWindow().setNavigationBarColor(BG);
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        setContentView(root);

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
                        String base = prefs.getString(KEY_URL, "");
                        if (base != null && !base.isEmpty() && url.startsWith(base)) {
                            return false;
                        }
                        return true;
                    }

                    @Override
                    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                        if (request.isForMainFrame() && !errorShown && !dialogOpen) {
                            errorShown = true;
                            Toast.makeText(MainActivity.this, "تعذّر الاتصال بالكمبيوتر", Toast.LENGTH_LONG).show();
                            showServerDialog(prefs.getString(KEY_URL, ""), true);
                        }
                    }
                });

        String saved = prefs.getString(KEY_URL, "");
        if (saved == null || saved.isEmpty()) {
            showServerDialog("", false);
        } else {
            loadServer(saved);
        }
    }

    private void loadServer(String base) {
        errorShown = false;
        web.loadUrl(base + "/m");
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
        int pad = (int) (20 * getResources().getDisplayMetrics().density);
        FrameLayout box = new FrameLayout(this);
        box.setPadding(pad, pad / 2, pad, 0);
        box.addView(input);
        new AlertDialog.Builder(this)
                .setTitle(isError ? "تعذّر الاتصال — رابط الكمبيوتر" : "رابط الكمبيوتر")
                .setMessage("انسخ الرابط من Hero Code على الكمبيوتر:\nالإعدادات ← الهاتف (التحكم عن بُعد)")
                .setView(box)
                .setCancelable(false)
                .setPositiveButton(
                        "اتصال",
                        (d, w) -> {
                            dialogOpen = false;
                            String url = normalizeUrl(input.getText().toString());
                            if (!url.isEmpty()) {
                                prefs.edit().putString(KEY_URL, url).apply();
                                loadServer(url);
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
        public String getServerUrl() {
            return prefs.getString(KEY_URL, "");
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
