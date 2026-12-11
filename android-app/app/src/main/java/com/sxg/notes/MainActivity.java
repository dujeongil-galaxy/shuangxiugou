package com.sxg.notes;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.res.Configuration;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.TextUtils;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.util.Locale;

/**
 * 双休购随笔 · Android 专用壳
 *
 * 设计目标（2026-12-11 站长口径）：
 *  1) FLAG_SECURE —— 系统层禁止截屏/录屏/最近任务预览。指关节、三指下滑、
 *     电源+音量键、通知栏截屏全部失效，这是网页侧永远做不到的。
 *  2) 模拟器与鸿蒙一律拒绝进入（站长明确「鸿蒙锁死」）。
 *  3) 内置加密随笔（PAYLOAD 由构建脚本从仓库 notes.html 注入 assets），
 *     保留密码输入流程，离线可读、不暴露网络端点。
 *  4) WebView 侧再叠一层禁选中/禁长按/禁缩放，与网页 shield 双保险。
 */
public class MainActivity extends Activity {

    private WebView webView;
    private String pendingSat = "";
    private static final String OAUTH_URL =
            "https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/auth/github?state=app";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // ① 系统层禁截屏：必须在任何内容显示之前设置。
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);

        // ② 锁死环境：模拟器 / 鸿蒙直接拒绝，不加载任何正文。
        String deny = detectDeniedEnvironment();
        if (deny != null) {
            showDenied(deny);
            return;
        }

        webView = new WebView(this);
        setContentView(webView);
        configureWebView(webView);
        // 冷启动也是从 OAuth 深链接回来时，先收下 sat 再加载页面。
        collectAuthFromIntent(getIntent());
        webView.loadUrl("file:///android_asset/notes.html");
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        collectAuthFromIntent(intent);
        if (webView != null) injectSatToPage();
    }

    /** 从 sxgnotes://auth?... 深链接里取 sat，不外泄、不写磁盘。 */
    private void collectAuthFromIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (!"sxgnotes".equalsIgnoreCase(data.getScheme())) return;
        String sat = data.getQueryParameter("sat");
        if (!TextUtils.isEmpty(sat)) pendingSat = sat;
    }

    /** 把 sat 通过 JS 注入内置页内存（不落 localStorage，避免明文 token 落盘）。 */
    private void injectSatToPage() {
        if (webView == null || TextUtils.isEmpty(pendingSat)) return;
        final String safe = pendingSat.replace("\\", "\\\\").replace("'", "\\'");
        webView.evaluateJavascript(
                "window.__SXG_SAT__='" + safe + "';"
                        + "if(window.onSxgAuth)window.onSxgAuth(window.__SXG_SAT__);", null);
    }

    /** JS bridge：页面点「GitHub 登录」时打开系统浏览器走 OAuth。 */
    public class SxgBridge {
        @JavascriptInterface
        public void openLogin() {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(OAUTH_URL));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        }
        @JavascriptInterface
        public String takeSat() {
            String s = pendingSat;
            pendingSat = "";
            return s == null ? "" : s;
        }
    }

    /** 返回拒绝原因；返回 null 表示环境允许。 */
    private String detectDeniedEnvironment() {
        // ---- 鸿蒙 / 华为 / 荣耀：站长明确拒绝 ----
        // HarmonyOS 的 Build.MANUFACTURER 常为 HUAWEI/HONOR，
        // 部分版本还会暴露 OHOS/HarmonyOS 的系统属性。
        String manufacturer = safeLower(Build.MANUFACTURER);
        String brand = safeLower(Build.BRAND);
        if (manufacturer.contains("huawei") || manufacturer.contains("honor")
                || brand.contains("huawei") || brand.contains("honor")
                || systemPropertyContains("harmony") || systemPropertyContains("ohos")) {
            return "本应用不支持在鸿蒙 / 华为 / 荣耀设备上运行。";
        }

        // ---- 模拟器特征 ----
        String model = safeLower(Build.MODEL);
        String product = safeLower(Build.PRODUCT);
        String fingerprint = safeLower(Build.FINGERPRINT);
        String hardware = safeLower(Build.HARDWARE);
        String device = safeLower(Build.DEVICE);
        String[] emuTokens = {
            "sdk", "emulator", "genymotion", "vbox", "virtualbox", "nox",
            "ldplayer", "mumu", "bluestacks", "meimu", "google_sdk",
            "sdk_google", "android sdk built for", "dream2lte"
        };
        String joined = model + " " + product + " " + fingerprint + " " + hardware + " " + device;
        for (String token : emuTokens) {
            if (joined.contains(token)) {
                return "检测到模拟器环境，本应用拒绝运行。";
            }
        }
        // 经典模拟器特征：QEMU 属性 + /dev 下的 qemu 管道
        if ("1".equals(systemProperty("ro.kernel.qemu"))
                || new File("/dev/socket/qemud").exists()
                || new File("/dev/qemu_pipe").exists()) {
            return "检测到模拟器环境，本应用拒绝运行。";
        }
        return null;
    }

    private void configureWebView(WebView wv) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);              // 解密必需
        s.setAllowFileAccess(true);                // 读内置 assets
        s.setAllowContentAccess(false);
        s.setDomStorageEnabled(true);              // shield 会话水印用 sessionStorage
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSavePassword(false);
        s.setSaveFormData(false);

        // JS bridge：内置页用它打开系统浏览器 OAuth、取回回调 sat。
        wv.addJavascriptInterface(new SxgBridge(), "SxgBridge");

        // 禁长按选中与文本选择
        wv.setOnLongClickListener(v -> true);
        wv.setLongClickable(false);
        wv.setHapticFeedbackEnabled(false);

        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                // 只允许 file://assets 内部跳转，外链一律不加载（OAuth 走系统浏览器）
                return !url.startsWith("file:///android_asset/");
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                injectSatToPage();
            }
        });
    }

    private void showDenied(String reason) {
        TextViewCompat(getApplicationContext(), reason);
    }

    /** 用纯原生 TextView 显示拒绝原因，避免任何 WebView 加载。 */
    private void TextViewCompat(Context ctx, String reason) {
        android.widget.TextView tv = new android.widget.TextView(ctx);
        tv.setText(reason);
        tv.setTextSize(18);
        tv.setPadding(48, 96, 48, 48);
        tv.setTextColor(0xFFB3271F);
        setContentView(tv);
        new AlertDialog.Builder(this)
                .setTitle("环境不支持")
                .setMessage(reason)
                .setPositiveButton("退出", (d, w) -> finish())
                .setCancelable(false)
                .show();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // 切后台立刻遮蔽最近任务缩略图（FLAG_SECURE 已覆盖，这里再兜一层）
        if (webView != null) {
            webView.setVisibility(android.view.View.GONE);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.setVisibility(android.view.View.VISIBLE);
        }
    }

    // ---- 工具方法 ----
    private static String safeLower(String v) {
        return TextUtils.isEmpty(v) ? "" : v.toLowerCase(Locale.US);
    }

    private static String systemProperty(String key) {
        try {
            Class<?> c = Class.forName("android.os.SystemProperties");
            return (String) c.getMethod("get", String.class).invoke(null, key);
        } catch (Throwable t) {
            return "";
        }
    }

    private static boolean systemPropertyContains(String token) {
        String[] keys = {"ro.build.os", "ro.build.version.os", "persist.sys.osname",
                         "ro.config.hw_.android", "hwsc._ver", "ro.build.display.id"};
        for (String k : keys) {
            String v = systemProperty(k);
            if (v != null && v.toLowerCase(Locale.US).contains(token)) return true;
        }
        return false;
    }
}
