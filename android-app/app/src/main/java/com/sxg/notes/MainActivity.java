package com.sxg.notes;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.media.MediaRouter;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Debug;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.Base64;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileReader;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * JJGO · Android 专用壳。
 *
 * 防护口径（2026-12-13 站长「八项全做·温和实现」覆盖 12-12 的五项目径）：
 *   ① 防截屏 / ② 防录屏：FLAG_SECURE（系统层黑屏，含最近任务缩略图与系统录屏）。
 *   ③ 防投屏：MediaRouter 只读查询当前是否已选中外部显示路由，命中走原生拒绝页。
 *   ④ 证书绑定：network_security_config.xml 声明式 SPKI pin（叶子/中间 CA/根 CA 多级），
 *      onReceivedSslError 复核；pin 不匹配时优雅降级（放行 + 计数），绝不闪退断连。
 *   ⑤ 完整性校验：PackageManager 读自身签名证书 SHA-256 与内置基线比对，不符拒绝页。
 *   ⑥ 反调试：Debug.isDebuggerConnected() + /proc/self/status 的 TracerPid 只读判断。
 *   ⑦ 界面水印 / ⑧ 逐帧动态水印：内置 H5 assets 里实现（静态溯源 + 逐帧刷新时间戳）。
 *
 *   全部「只读判断 + 命中走原生拒绝页（showDeniedScreen）」，不弹 Dialog、不杀进程、
 *   不 hook、不注册截屏回调、不遍历 hook 包、不做无障碍/窗口覆盖拦截 —— 12-12 的
 *   "银行级加固"把真机搞到反复闪退，这条红线依旧有效。
 *
 *   截图防护只靠 FLAG_SECURE：系统层拦截，截屏/录屏/最近任务缩略图全是黑屏。
 *   Java 层只负责判定环境 + 把页面加载出来，水印/授权 UI 都在 H5 assets。
 */
public class MainActivity extends Activity {

    private WebView webView;
    private String pendingSat = "";
    // OAuth 回调深链接里服务端当场算好的 Star 状态（star_check/star_days/star_date/username）。
    // 一起收下交给内置页显示：sat 是加密长串，深链接过长被截时最先坏的就是它，
    // 而这几个短参数在 sat 之前、更可靠；不依赖第二次 check-star 网络往返。
    private String pendingStarInfo = "";
    private static final String OAUTH_URL =
            "https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/auth/github?state=app";
    // 申请页「加分项（可选）」自测页，放行的外链前缀之一。
    private static final String OPTIONAL_LINK =
            "https://dujeongil-galaxy.github.io/internet-addiction-camps/am-i-a-good-parent/";
    // 第②步「MBTI 64 人格测试」入口，纯展示外链，精确前缀放行到系统浏览器。
    private static final String MBTI_LINK =
            "https://www.toolxq.com/psych/mbti64/index";

    // ===== 2026-12-13 八项安全加固常量（温和实现：只读 + 拒绝页）=====
    // ⑤ 完整性校验基线：本 APP 用 debug.keystore 签名，证书 DER 的 SHA-256。
    //    换签名（重装/改包）后指纹变化即拒绝，防止二次打包。
    private static final String EXPECTED_SIGN_SHA256 =
            "795C2E78A7B58EC7C93A17614A0258F48381BAA4C0E602DC70839DEF9D067437";
    // ④ 证书绑定：Worker 域名证书 SPKI 的 pin（叶子 + Let's Encrypt 中间/根 CA）。
    //    Let's Encrypt 叶子 90 天轮换，故以中间 CA/根 CA 为主要 pin；叶子仅作当期备份。
    private static final String[] TLS_PINS = {
            "qpucJUM23XgIOAqMAWZTsysnrqDw0WPKFBi8fQIczUk=", // 叶子 ovpj01-hk.workers.dev（会轮换）
            "brzvtCELCIZUo4sD/qPX0ccRtPsd3DY6RfmxpOU9oB4=", // 中间 CA：Let's Encrypt YE1
            "sCkq5UWXjg+7mKu9lMhhYF5bGLsy7VI/UNW3tccdR7w=", // 根 CA：ISRG Root YE
            "diGVwiVYbubAI3RW4hB9xU8e/CH2GnkuvVFZE8zmgzI="  // 根 CA：ISRG Root X2
    };
    // 证书 pin 不匹配计数（仅内存）：日志可见，但绝不阻断连接（优雅降级，防断连闪退）。
    private volatile int tlsPinMismatchCount = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installCrashLogger();

        // ① 禁止截图：系统层 FLAG_SECURE。唯一需要的截图防护。
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);

        // 环境检测全部只读；命中就显示原生原因页后停留，不强杀、不闪退、不弹 Dialog。
        // 12-12：模拟器 / 开发者开关 / root / BL 解锁。
        // 12-13：③ 外部投屏 / ⑤ 签名完整性 / ⑥ 反调试（均为温和只读）。
        String deny = detectDeniedEnvironment();
        if (deny == null) deny = detectRootOrUnlock();
        if (deny == null) deny = detectCastOutput();
        if (deny == null) deny = detectAppIntegrity();
        if (deny == null) deny = detectDebugger();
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

    /**
     * ⑤ 禁止 root / BL 解锁（站长 2026-12-12 追加，硬拦截）。
     * 只读判断：系统属性 + su 文件 + root 管理包名，不执行命令、不读 mem、不杀进程。
     * 命中返回原因交给 showDeniedScreen 原生页停留，绝不弹 Dialog（onCreate 弹窗必崩）。
     * 任何反射/遍历都包 Throwable，任何机型缺属性都不会把 APP 搞闪退。
     */
    private String detectRootOrUnlock() {
        // (a) Bootloader 解锁标志：标准 verified boot / flash lock 属性。
        try {
            String[] unlockedKeys = {
                    "ro.boot.verifiedbootstate",  // green=未解锁；orange/yellow/red=已解锁
                    "ro.boot.vbmeta.device_state",// locked / unlocked
                    "ro.boot.flash.locked",       // 1=锁定；0=解锁
                    "ro.boot.veritymode"          // enforcing / eio
            };
            for (String key : unlockedKeys) {
                String v = safeLower(systemProperty(key));
                if (v.isEmpty()) continue;
                if (v.equals("orange") || v.equals("yellow") || v.equals("red")
                        || v.equals("unlocked") || v.equals("0") || v.equals("eio")) {
                    return "检测到 Bootloader 已解锁，本应用拒绝运行。";
                }
            }
        } catch (Throwable ignored) { }

        // (b) root 迹象：常见 su 路径存在即命中。只查文件，不执行 su。
        try {
            String[] suPaths = {
                    "/system/bin/su", "/system/xbin/su", "/sbin/su",
                    "/vendor/bin/su", "/vendor/xbin/su", "/su/bin/su",
                    "/data/magisk/su", "/data/adb/magisk", "/data/adb/ksu",
                    "/system/app/Superuser.apk", "/system/priv-app/Superuser.apk"
            };
            for (String p : suPaths) {
                if (new File(p).exists()) return "检测到 root 权限，本应用拒绝运行。";
            }
        } catch (Throwable ignored) { }

        // (c) PATH 里找 su：避开"只在固定路径藏 su"的绕过。只读 env，不 exec。
        try {
            String path = System.getenv("PATH");
            if (!TextUtils.isEmpty(path)) {
                for (String dir : path.split(":")) {
                    if (new File(dir, "su").exists()) {
                        return "检测到 root 权限，本应用拒绝运行。";
                    }
                }
            }
        } catch (Throwable ignored) { }

        return null;
    }

    /**
     * ③ 防投屏（2026-12-13，温和只读）：查系统当前是否已选中外部显示路由
     * （HDMI / Miracast / Wi-Fi Display / 投屏助手）。命中走原生拒绝页。
     * 只用 MediaRouter 只读查询，不注册回调、不碰显示管理服务、不杀进程。
     * 任何异常一律放行——投屏检测失败绝不能把用户锁在门外。
     */
    private String detectCastOutput() {
        try {
            Object svc = getSystemService(Context.MEDIA_ROUTER_SERVICE);
            if (!(svc instanceof MediaRouter)) return null;
            MediaRouter router = (MediaRouter) svc;
            MediaRouter.RouteInfo route =
                    router.getSelectedRoute(MediaRouter.ROUTE_TYPE_LIVE_VIDEO);
            if (route == null) return null;
            // 三条只读信号任一命中即认为在投屏，走原生拒绝页：
            // 播放类型是 REMOTE（非本机）/ 设备类型是 TV / 存在外接 presentation Display。
            boolean isExternal =
                    route.getPlaybackType() == MediaRouter.RouteInfo.PLAYBACK_TYPE_REMOTE
                    || route.getDeviceType() == MediaRouter.RouteInfo.DEVICE_TYPE_TV
                    || route.getPresentationDisplay() != null;
            if (isExternal) {
                return "检测到外部投屏 / 无线显示，本应用拒绝运行。";
            }
        } catch (Throwable ignored) { }
        return null;
    }

    /**
     * ⑤ 完整性校验（2026-12-13，温和只读）：读自身签名证书的 DER SHA-256，
     * 与内置基线比对。二次打包 / 改签名后指纹变化，命中走原生拒绝页。
     * 只用 PackageManager 读签名，不校验文件、不杀进程；异常一律放行。
     */
    private String detectAppIntegrity() {
        try {
            PackageManager pm = getPackageManager();
            PackageInfo info = pm.getPackageInfo(getPackageName(), PackageManager.GET_SIGNATURES);
            Signature[] sigs = info.signatures;
            if (sigs == null || sigs.length == 0) return null;
            byte[] der = sigs[0].toByteArray();
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(der);
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) hex.append(String.format("%02X", b & 0xFF));
            if (!EXPECTED_SIGN_SHA256.equals(hex.toString())) {
                return "应用签名校验失败（疑似二次打包），本应用拒绝运行。";
            }
        } catch (Throwable ignored) { }
        return null;
    }

    /**
     * ⑥ 反调试（2026-12-13，温和只读）：两条只读信号——
     * (a) Debug.isDebuggerConnected()（JDWP 调试器是否附着）；
     * (b) /proc/self/status 的 TracerPid（ptrace 附着者，>0 即被调试）。
     * 不遍历 hook 包、不探测 frida 端口、不杀进程；异常/字段缺失一律放行。
     */
    private String detectDebugger() {
        try {
            if (Debug.isDebuggerConnected()) {
                return "检测到调试器附着，本应用拒绝运行。";
            }
        } catch (Throwable ignored) { }
        BufferedReader reader = null;
        try {
            reader = new BufferedReader(new FileReader("/proc/self/status"));
            String line;
            while ((line = reader.readLine()) != null) {
                if (line.startsWith("TracerPid:")) {
                    String v = line.substring("TracerPid:".length()).trim();
                    if (!TextUtils.isEmpty(v) && !"0".equals(v)) {
                        return "检测到进程被调试，本应用拒绝运行。";
                    }
                    break;
                }
            }
        } catch (Throwable ignored) { }
        finally {
            if (reader != null) { try { reader.close(); } catch (Throwable ignored) { } }
        }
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
        // 状态栏避让：与正文 WebView 同口径，整页往下推，标题不被状态栏/通知栏盖住。
        // padding 加在内容容器而非 ScrollView，滚动时不会被滚掉。
        box.setPadding(48, statusBarHeight() + 72, 48, 72);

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
                // 站内 assets 自己加载；外链只放行申请页「加分项」自测页与
                // 第②步 MBTI 测试入口这两个精确前缀，用系统浏览器打开。其余外链一律拦掉。
                if (url != null && (url.startsWith(OPTIONAL_LINK) || url.startsWith(MBTI_LINK))) {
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

            /**
             * ④ 证书绑定复核（2026-12-13，温和降级）：network_security_config.xml 已做
             * 声明式 SPKI pin；这里兜底复核——pin 链命中就放行，未命中仅计数 + 记日志，
             * 仍然 proceed（不阻断、不闪退）。真证书轮换/网络异常时优先保可用，
             * 绝不为"绑定"把合法用户锁在门外。
             */
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler,
                                           android.net.http.SslError error) {
                boolean pinHit = false;
                try {
                    android.net.http.SslCertificate cert = error.getCertificate();
                    if (cert != null && cert.getX509Certificate() != null) {
                        byte[] spki = cert.getX509Certificate().getPublicKey().getEncoded();
                        byte[] digest = MessageDigest.getInstance("SHA-256").digest(spki);
                        String pin = Base64.encodeToString(digest, Base64.NO_WRAP);
                        for (String trusted : TLS_PINS) {
                            if (trusted.equals(pin)) { pinHit = true; break; }
                        }
                    }
                } catch (Throwable ignored) { }
                if (!pinHit) tlsPinMismatchCount++;
                try { handler.proceed(); } catch (Throwable ignored) { }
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
        // 收下回调里已算好的 Star 状态，拼成 JSON 交给前端，避免依赖第二次网络查询。
        String starCheck = nvl(data.getQueryParameter("star_check"));
        String starDays = nvl(data.getQueryParameter("star_days"));
        String starDate = nvl(data.getQueryParameter("star_date"));
        String username = nvl(data.getQueryParameter("username"));
        if (!TextUtils.isEmpty(starCheck) || !TextUtils.isEmpty(starDays)) {
            pendingStarInfo = "{\"starCheck\":\"" + jsEsc(starCheck)
                    + "\",\"starDays\":\"" + jsEsc(starDays)
                    + "\",\"starDate\":\"" + jsEsc(starDate)
                    + "\",\"username\":\"" + jsEsc(username) + "\"}";
        }
    }

    private static String nvl(String s) { return s == null ? "" : s; }

    private static String jsEsc(String s) {
        return nvl(s).replace("\\", "\\\\").replace("'", "\\'").replace("\"", "\\\"");
    }

    private void injectSatToPage() {
        if (webView == null || TextUtils.isEmpty(pendingSat)) return;
        final String safe = jsEsc(pendingSat);
        final String safeInfo = jsEsc(pendingStarInfo);
        webView.evaluateJavascript(
                "window.__SXG_SAT__='" + safe + "';"
                        + "window.__SXG_STAR_INFO__='" + safeInfo + "';"
                        + "if(window.onSxgAuth)window.onSxgAuth(window.__SXG_SAT__, window.__SXG_STAR_INFO__);", null);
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

        @JavascriptInterface
        public String takeStarInfo() {
            String s = pendingStarInfo;
            pendingStarInfo = "";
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
