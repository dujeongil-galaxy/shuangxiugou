package com.sxg.notes;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;
import java.util.Locale;

/**
 * JJGO · Android 专用壳。
 *
 * 站长 2026-12-12 最终口径（覆盖此前所有加固方案）：
 *   只做四件事 —— 禁止截图、禁止模拟器、禁止开发者开关、全屏半透明水印。
 *   其余一切拦截（root/hook/Frida/Xposed/投屏/窗口覆盖/截屏回调/强杀进程/无障碍隐身）
 *   一律不做。此前"银行级加固"把真机搞到反复闪退，本版全部拆除。
 *
 *   截图防护只靠 FLAG_SECURE：系统层拦截，截屏/录屏/最近任务缩略图全是黑屏，
 *   这才是真正拦得住、又不会闪退的做法（不注册回调、不杀进程）。
 *   水印在内置 H5 assets 里实现，Java 层只负责把页面加载出来。
 */
public class MainActivity extends Activity {

    private WebView webView;
    private String pendingSat = "";
    private static final String OAUTH_URL =
            "https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/auth/github?state=app";
    // 申请页「加分项（可选）」自测页，唯一放行的外链前缀。
    private static final String OPTIONAL_LINK =
            "https://dujeongil-galaxy.github.io/internet-addiction-camps/am-i-a-good-parent/";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installCrashLogger();

        // ① 禁止截图：系统层 FLAG_SECURE。唯一需要的截图防护。
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);

        // ②③ 禁止模拟器 / 开发者开关：命中就显示原因后停留，不强杀、不闪退。
        String deny = detectDeniedEnvironment();
        if (deny != null) {
            showDeniedScreen(deny);
            return;
        }

        webView = new WebView(this);
        // 状态栏避让：Android 15+ 强制 edge-to-edge，内容会顶到屏幕最上被状态栏盖住。
        // 给 WebView 加顶部 padding = 状态栏高度，背景色与内置页一致，观感连贯。
        // 这只是布局，不碰截图/模拟器/开发者开关任何拦截逻辑。
        webView.setBackgroundColor(0xFFEEF7F2);
        webView.setPadding(0, statusBarHeight(), 0, 0);
        setContentView(webView);
        configureWebView(webView);
        collectAuthFromIntent(getIntent());
        webView.loadUrl("file:///android_asset/notes.html");
    }

    /** 只查两项：模拟器 + 开发者开关/USB 调试。其余一概不查。 */
    private String detectDeniedEnvironment() {
        String model = safeLower(Build.MODEL);
        String product = safeLower(Build.PRODUCT);
        String brand = safeLower(Build.BRAND);
        String manufacturer = safeLower(Build.MANUFACTURER);
        String fingerprint = safeLower(Build.FINGERPRINT);
        String hardware = safeLower(Build.HARDWARE);
        String device = safeLower(Build.DEVICE);
        String joined = model + " " + product + " " + brand + " "
                + manufacturer + " " + fingerprint + " " + hardware + " " + device;
        String[] emuTokens = {
                "sdk", "emulator", "genymotion", "vbox", "virtualbox", "nox",
                "ldplayer", "mumu", "bluestacks", "google_sdk", "sdk_google",
                "android sdk built for", "goldfish", "ranchu", "cutf_cvm", "droid4x"
        };
        for (String token : emuTokens) {
            if (joined.contains(token)) return "检测到模拟器环境，本应用拒绝运行。";
        }
        String[] abis = Build.SUPPORTED_ABIS;
        if (abis != null) {
            for (String abi : abis) {
                if (abi != null && safeLower(abi).contains("x86")) {
                    return "检测到模拟器环境，本应用拒绝运行。";
                }
            }
        }
        try {
            if ("1".equals(systemProperty("ro.kernel.qemu"))
                    || new File("/dev/socket/qemud").exists()
                    || new File("/dev/qemu_pipe").exists()) {
                return "检测到模拟器环境，本应用拒绝运行。";
            }
        } catch (Throwable ignored) { }

        try {
            if (Settings.Global.getInt(getContentResolver(),
                    Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
                    || Settings.Global.getInt(getContentResolver(),
                    Settings.Global.ADB_ENABLED, 0) == 1) {
                return "检测到开发者选项或 USB 调试已开启，本应用拒绝运行。";
            }
        } catch (Throwable ignored) { }

        return null;
    }

    /** 读系统状态栏高度，避开 Android 15+ edge-to-edge 的状态栏遮挡。 */
    private int statusBarHeight() {
        int id = getResources().getIdentifier("status_bar_height", "dimen", "android");
        return id > 0 ? getResources().getDimensionPixelSize(id) : 0;
    }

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

    /** 拒绝页：纯原生，onCreate 阶段调用也不崩（不弹 Dialog）。 */
    private void showDeniedScreen(String reason) {
        ScrollView scroll = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(48, 72, 48, 72);

        TextView title = new TextView(this);
        title.setText("环境不支持 · JJGO");
        title.setTextSize(21);
        title.setTextColor(0xFFB3271F);
        box.addView(title);

        TextView body = new TextView(this);
        body.setText(reason);
        body.setTextSize(17);
        body.setTextColor(0xFF991B1B);
        body.setPadding(0, 28, 0, 24);
        box.addView(body);

        TextView diag = new TextView(this);
        diag.setText("机型 " + Build.MODEL + " / Android " + Build.VERSION.RELEASE
                + " (API " + Build.VERSION.SDK_INT + ")\nABI "
                + TextUtils.join(",", Build.SUPPORTED_ABIS));
        diag.setTextSize(13);
        diag.setTextColor(0xFF374151);
        box.addView(diag);

        Button quit = new Button(this);
        quit.setText("退出");
        quit.setOnClickListener(v -> finish());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = 40;
        quit.setLayoutParams(lp);
        box.addView(quit);

        scroll.addView(box);
        setContentView(scroll);
    }

    private void configureWebView(WebView wv) {
        WebSettings s = wv.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(true);
        s.setDomStorageEnabled(true);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setSupportZoom(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSavePassword(false);

        wv.addJavascriptInterface(new SxgBridge(), "SxgBridge");
        wv.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                // 站内 assets 自己加载；外链只放行申请页「加分项」那一个自测页，
                // 用系统浏览器打开。其余外链一律拦掉，不扩大面。
                if (url != null && url.startsWith(OPTIONAL_LINK)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Throwable ignored) { }
                    return true;
                }
                return !url.startsWith("file:///android_asset/");
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                injectSatToPage();
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        collectAuthFromIntent(intent);
        injectSatToPage();
    }

    private void collectAuthFromIntent(Intent intent) {
        if (intent == null || intent.getData() == null) return;
        Uri data = intent.getData();
        if (!"sxgnotes".equalsIgnoreCase(data.getScheme())) return;
        String sat = data.getQueryParameter("sat");
        if (!TextUtils.isEmpty(sat)) pendingSat = sat;
    }

    private void injectSatToPage() {
        if (webView == null || TextUtils.isEmpty(pendingSat)) return;
        final String safe = pendingSat.replace("\\", "\\\\").replace("'", "\\'");
        webView.evaluateJavascript(
                "window.__SXG_SAT__='" + safe + "';"
                        + "if(window.onSxgAuth)window.onSxgAuth(window.__SXG_SAT__);", null);
    }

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

    /** 未捕获异常写文件，仅供排障；不影响任何功能。 */
    private void installCrashLogger() {
        Thread.UncaughtExceptionHandler parent = Thread.getDefaultUncaughtExceptionHandler();
        Thread.UncaughtExceptionHandler prev = parent;
        Thread.setDefaultUncaughtExceptionHandler((t, e) -> {
            try {
                java.io.File dir = getExternalFilesDir("crash");
                if (dir != null) {
                    if (!dir.exists()) dir.mkdirs();
                    java.io.File f = new java.io.File(dir, "crash-" + System.currentTimeMillis() + ".txt");
                    java.io.PrintWriter pw = new java.io.PrintWriter(f, "UTF-8");
                    pw.println("JJGO crash " + new java.util.Date());
                    pw.println("model=" + Build.MODEL + " api=" + Build.VERSION.SDK_INT);
                    e.printStackTrace(pw);
                    pw.close();
                }
            } catch (Throwable ignored) { }
            if (prev != null) prev.uncaughtException(t, e);
            else Runtime.getRuntime().halt(1);
        });
    }
}
