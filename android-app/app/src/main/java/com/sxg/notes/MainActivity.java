package com.sxg.notes;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Debug;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.Display;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Locale;

/**
 * JJGO · Android 专用壳（银行级防截屏）
 *
 * 设计目标（2026-12-12 站长口径）：
 *  1) FLAG_SECURE —— 系统层禁止截屏/录屏/最近任务预览，这是网页永远做不到的，
 *     指关节、三指下滑、电源+音量键、通知栏截屏全部在系统层失效。
 *  2) 银行 APP 叠加层：API 34+ 截屏发生即回调 → 内存销毁 + 强制退出；投屏/录屏
 *     虚拟屏出现即销毁；root/Magisk/Xposed/Frida 钩子、ADB/开发者选项、窗口覆盖
 *     一律拒绝进入。让「截屏拿到的永远是黑屏，截到了也立刻没内容」。
 *     无障碍不再一刀切拒绝（会误伤用户去广告服务），改为正文 WebView 对无障碍
 *     节点树隐身——读不到文字但人眼正常阅读。
 *  3) 模拟器 / 鸿蒙 / 华为 / 荣耀一律拒绝（站长明确「锁死」「讨厌华为」），
 *     在原有 QEMU 特征上补 ABI、goldfish/ranchu 硬件、已知模拟器包名检测。
 *  4) 内置加密随笔（PAYLOAD 由构建脚本注入 assets），纯授权解锁、不输密码；
 *     明文只存在于进程内存，任何落盘/截图/录屏路径都被堵死。
 */
public class MainActivity extends Activity {

    private WebView webView;
    private String pendingSat = "";
    /** 已触发安全销毁：后续任何恢复路径都不得再显示正文。 */
    private boolean lockedDown = false;
    /** 环境检测不通过：走友好拒绝并正常退出，绝不走截屏强杀。
     *  否则用户用文件管理器装 APK 时开着的 USB 调试/开发者选项会被当成攻击，
     *  一启动就被 killProcess，表现为「点开立刻闪退回桌面」。 */
    private boolean deniedByEnvironment = false;
    private DisplayManager displayManager;
    /** 冷启动时已存在的显示器 ID 基线：只对「后来新增」的投屏/虚拟屏销毁，
     *  避免部分国产 ROM 自带的多余 display 一开机就误杀。 */
    private final java.util.Set<Integer> knownDisplayIds = new java.util.HashSet<>();
    private static final String OAUTH_URL =
            "https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/auth/github?state=app";

    /** root / Magisk 常见二进制路径。 */
    private static final String[] ROOT_BINARIES = {
            "/system/app/Superuser.apk", "/system/bin/su", "/system/xbin/su",
            "/sbin/su", "/sbin/magisk", "/system/bin/magisk",
            "/data/local/xbin/su", "/data/local/bin/su", "/data/local/su",
            "/data/local/tmp/frida-server", "/data/local/tmp/frida-gadget"
    };
    /** 钩子 / 提权类 APP 包名。 */
    private static final String[] HOOK_PACKAGES = {
            "com.topjohnwu.magisk", "de.robv.android.xposed.installer",
            "com.noshufou.android.su", "eu.chainfire.supersu",
            "com.koushikdutta.superuser", "com.thirdparty.superuser"
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // 全局崩溃日志兜底：任何未捕获异常都写到外部 files 目录，避免「一点开就没、
        // 看不到原因」。FLAG_SECURE 只拦截屏，不拦应用自己写日志文件。
        installCrashLogger();

        // ① 系统层禁截屏：必须在任何内容显示之前设置。
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);

        // ② 锁死环境：root/hook/调试/投屏/模拟器/鸿蒙，一个命中就拒绝。
        //    无障碍服务不在拒绝之列（改用正文隐身，见 configureWebView）。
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

        // ③ 银行级运行期守卫：截屏即销毁、投屏即销毁、窗口覆盖即销毁。
        installRuntimeGuards();
    }

    /** 银行 APP 常用的运行期守卫：拦不住系统截屏动作，但能保证「截到即销毁」。 */
    private void installRuntimeGuards() {
        // API 34+：系统截屏发生时回调，立刻抹掉内存正文并强杀进程。
        // 真实签名是 Activity.registerScreenCaptureCallback(Executor, callback)。
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            registerScreenCaptureCallback(
                    Runnable::run,
                    () -> secureWipe("检测到系统截屏，内容已立即销毁"));
        } else {
            // API 33 及以下没有系统截屏回调，尽力监听部分 ROM 的截屏广播兜底。
            // 动态注册，仅本进程前台有效；FLAG_SECURE 仍是主防线（截屏必黑屏）。
            try {
                IntentFilter f = new IntentFilter();
                f.addAction("android.intent.action.SCREEN_CAPTURE");
                f.addAction("android.intent.action.SCREENSHOT");
                f.addAction("com.android.systemui.screen.capture");
                registerReceiver(screenShotReceiver, f);
                screenShotReceiverRegistered = true;
            } catch (Throwable ignored) { }
        }
        // 投屏 / 录屏常伴随虚拟显示器或 presentation display，出现即销毁。
        displayManager = (DisplayManager) getSystemService(Context.DISPLAY_SERVICE);
        if (displayManager != null) {
            displayManager.registerDisplayListener(displayListener, null);
        }
    }

    /** 只对「后来新增」的外接屏 / 虚拟屏（投屏、录屏、云手机镜像）销毁。
     *  冷启动已存在的 display 只记为基线不动：部分国产 ROM 开机就带多余虚拟屏，
     *  原来那种「只要不是默认屏就杀」会让正常手机一点开就闪退。 */
    private void checkExternalDisplay() {
        if (lockedDown || displayManager == null) return;
        Display[] displays = displayManager.getDisplays();
        if (displays == null) return;
        boolean firstPass = knownDisplayIds.isEmpty();
        for (Display d : displays) {
            if (d == null) continue;
            int id = d.getDisplayId();
            if (firstPass) {
                knownDisplayIds.add(id);
                continue;
            }
            boolean added = knownDisplayIds.add(id);
            if (added && (id != Display.DEFAULT_DISPLAY
                    || (d.getFlags() & Display.FLAG_PRESENTATION) != 0)) {
                runOnUiThread(() -> secureWipe("检测到投屏或录屏，内容已立即销毁"));
                return;
            }
        }
    }

    /** 截屏 / 投屏命中后的统一处理：清空内存态、卸载正文、立刻强杀进程，不留缓冲窗口。 */
    private void secureWipe(String message) {
        if (lockedDown) return;
        lockedDown = true;
        pendingSat = "";
        if (webView != null) {
            webView.stopLoading();
            webView.clearCache(true);
            webView.clearHistory();
            webView.setVisibility(android.view.View.GONE);
            webView.loadUrl("about:blank");
        }
        // 不留「等你点退出」的缓冲窗口：命中即杀进程，内存里的明文随进程一起消失。
        // finish + killProcess + System.exit 三重保险，任何一条生效都足以杜绝回读。
        try { finish(); } catch (Throwable ignored) { }
        try { android.os.Process.killProcess(android.os.Process.myPid()); } catch (Throwable ignored) { }
        System.exit(0);
    }

    /** 任意触摸都查「窗口被覆盖」标记：其他 APP 悬浮窗盖上来也算风险。 */
    @Override
    public boolean dispatchTouchEvent(MotionEvent ev) {
        if (!lockedDown && (ev.getFlags() & MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0) {
            secureWipe("检测到其他窗口覆盖本应用");
            return true;
        }
        return super.dispatchTouchEvent(ev);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        collectAuthFromIntent(intent);
        if (webView != null && !lockedDown) injectSatToPage();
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
        String manufacturer = safeLower(Build.MANUFACTURER);
        String brand = safeLower(Build.BRAND);
        if (manufacturer.contains("huawei") || manufacturer.contains("honor")
                || brand.contains("huawei") || brand.contains("honor")
                || systemPropertyContains("harmony") || systemPropertyContains("ohos")) {
            return "本应用不支持在鸿蒙 / 华为 / 荣耀设备上运行。";
        }

        // ---- 模拟器特征（机型 + QEMU 属性 + /dev 管道 + ABI + 已知包名）----
        String model = safeLower(Build.MODEL);
        String product = safeLower(Build.PRODUCT);
        String fingerprint = safeLower(Build.FINGERPRINT);
        String hardware = safeLower(Build.HARDWARE);
        String device = safeLower(Build.DEVICE);
        String[] emuTokens = {
            "sdk", "emulator", "genymotion", "vbox", "virtualbox", "nox",
            "ldplayer", "mumu", "bluestacks", "meimu", "google_sdk",
            "sdk_google", "android sdk built for", "dream2lte",
            "goldfish", "ranchu", "cutf_cvm", "droid4x", "andy"
        };
        String joined = model + " " + product + " " + fingerprint + " " + hardware + " " + device;
        for (String token : emuTokens) {
            if (joined.contains(token)) return EMU_DENY;
        }
        if ("1".equals(systemProperty("ro.kernel.qemu"))
                || new File("/dev/socket/qemud").exists()
                || new File("/dev/qemu_pipe").exists()
                || new File("/dev/android_adb").exists()
                || "1".equals(systemProperty("ro.kernel.qemu.gles"))) {
            return EMU_DENY;
        }
        // 真机几乎全是 arm；x86 / x86_64 ABI 是模拟器与云手机的强特征。
        String[] abis = Build.SUPPORTED_ABIS;
        if (abis != null) {
            for (String abi : abis) {
                if (abi != null && safeLower(abi).contains("x86")) return EMU_DENY;
            }
        }
        for (String pkg : new String[]{
                "com.genymotion.superuser", "com.bluestacks.app", "com.ldplayer.ime"}) {
            if (packageInstalled(pkg)) return EMU_DENY;
        }

        // ---- 银行级：root / Magisk / Xposed / Frida / 无障碍 / 调试 ----
        for (String path : ROOT_BINARIES) {
            if (new File(path).exists()) return HOOK_DENY;
        }
        for (String pkg : HOOK_PACKAGES) {
            if (packageInstalled(pkg)) return HOOK_DENY;
        }
        try {
            Class.forName("de.robv.android.xposed.XposedBridge");
            return HOOK_DENY;
        } catch (Throwable ignored) { }
        if (fridaPortOpen()) return HOOK_DENY;

        try {
            if (Settings.Global.getInt(getContentResolver(), Settings.Global.ADB_ENABLED, 0) == 1
                    || Settings.Global.getInt(getContentResolver(),
                    Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1) {
                return "检测到 USB 调试或开发者选项，本应用拒绝运行。";
            }
        } catch (Throwable ignored) { }
        if (Debug.isDebuggerConnected()) return "检测到调试器，本应用拒绝运行。";

        // 无障碍服务不再一刀切拦截：用户在系统里开的「去广告」服务走的也是这条
        // 通道，拦它等于把正常功能一起焊死。改在 configureWebView 里对正文 WebView
        // 设 IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS——把正文从无障碍节点树
        // 摘出去，任何服务遍历不到文字，但人眼阅读完全不受影响，也不碰系统里别的
        // 服务（去广告跳别家开屏广告照常）。截屏/录屏那条路仍由 FLAG_SECURE 堵死。

        return null;
    }

    private static final String EMU_DENY = "检测到模拟器环境，本应用拒绝运行。";
    private static final String HOOK_DENY = "检测到 root / 调试 / 注入环境，本应用拒绝运行。";

    private boolean packageInstalled(String pkg) {
        try {
            getPackageManager().getPackageInfo(pkg, PackageManager.GET_META_DATA);
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

    /** Frida 默认端口 27042 开着即认为被动态插桩。 */
    private boolean fridaPortOpen() {
        Socket s = new Socket();
        try {
            s.connect(new InetSocketAddress("127.0.0.1", 27042), 150);
            return true;
        } catch (Throwable t) {
            return false;
        } finally {
            try { s.close(); } catch (Throwable ignored) { }
        }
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

        // 正文对无障碍节点树隐身（A 方案，替代原来的一刀切拒绝）：
        // 读屏/自动点击/去广告等服务遍历 AccessibilityNodeInfo 时拿不到正文文字，
        // 但屏幕渲染与触摸照常——用户正常看得见、滑得动。配合 FLAG_SECURE
        // 让「节点树读不到 + 截屏截不到」两条通道同时封死，且不影响用户系统里
        // 的去广告服务在其它 APP 里跳开屏广告。
        wv.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);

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
                if (!lockedDown) injectSatToPage();
            }
        });
    }

    private void showDenied(String reason) {
        // 环境不合规则「展示原因 + 等用户看完自己退出」，不走 secureWipe 强杀。
        // 强杀只留给真正的截屏/投屏命中，否则用户根本看不到被拒原因。
        // 特别注意：绝不能在 onCreate 里 AlertDialog.show()——窗口 token 尚未 attach，
        // 会抛 BadTokenException 直接闪退，上一版就是这么「看起来没变化」的。
        deniedByEnvironment = true;
        lockedDown = true;
        showDeniedScreen(reason);
    }

    /** 纯原生拒绝页：不用 WebView、不用 Dialog，onCreate 阶段调用也不崩。
     *  把机型/系统/ABI 一起显示，方便站长一眼定位是哪条环境规则命中。 */
    private void showDeniedScreen(String reason) {
        android.widget.ScrollView scroll = new android.widget.ScrollView(this);
        android.widget.LinearLayout box = new android.widget.LinearLayout(this);
        box.setOrientation(android.widget.LinearLayout.VERTICAL);
        box.setPadding(48, 72, 48, 72);

        android.widget.TextView title = new android.widget.TextView(this);
        title.setText("环境不支持 · JJGO");
        title.setTextSize(21);
        title.setTextColor(0xFFB3271F);
        box.addView(title);

        android.widget.TextView body = new android.widget.TextView(this);
        body.setText(reason);
        body.setTextSize(17);
        body.setTextColor(0xFF991B1B);
        body.setPadding(0, 28, 0, 24);
        box.addView(body);

        android.widget.TextView diag = new android.widget.TextView(this);
        diag.setText(diagnosticText());
        diag.setTextSize(13);
        diag.setTextColor(0xFF374151);
        box.addView(diag);

        android.widget.Button quit = new android.widget.Button(this);
        quit.setText("退出");
        quit.setOnClickListener(v -> finish());
        android.widget.LinearLayout.LayoutParams lp =
                new android.widget.LinearLayout.LayoutParams(
                        android.widget.LinearLayout.LayoutParams.WRAP_CONTENT,
                        android.widget.LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = 40;
        quit.setLayoutParams(lp);
        box.addView(quit);

        scroll.addView(box);
        setContentView(scroll);
    }

    /** 诊断信息：贴给用户即可判断是哪条规则命中（真机开着 USB 调试最常见）。 */
    private String diagnosticText() {
        StringBuilder sb = new StringBuilder();
        sb.append("—— 环境诊断（发给站长排障）——\n");
        sb.append("厂商/品牌：").append(Build.MANUFACTURER).append(" / ").append(Build.BRAND).append("\n");
        sb.append("型号：").append(Build.MODEL).append(" / ").append(Build.PRODUCT).append("\n");
        sb.append("系统：Android ").append(Build.VERSION.RELEASE)
                .append(" (API ").append(Build.VERSION.SDK_INT).append(")\n");
        sb.append("ABI：").append(TextUtils.join(",", Build.SUPPORTED_ABIS)).append("\n");
        try {
            sb.append("USB调试：").append(Settings.Global.getInt(getContentResolver(),
                    Settings.Global.ADB_ENABLED, 0)).append("\n");
            sb.append("开发者选项：").append(Settings.Global.getInt(getContentResolver(),
                    Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0)).append("\n");
        } catch (Throwable ignored) { }
        return sb.toString();
    }

    /** 未捕获异常写日志到 getExternalFilesDir，避免崩溃无声无息。 */
    private void installCrashLogger() {
        final Thread.UncaughtExceptionHandler prev =
                Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, ex) -> {
            try {
                java.io.File dir = getExternalFilesDir("crash");
                if (dir != null) {
                    if (!dir.exists()) dir.mkdirs();
                    java.io.File log = new java.io.File(dir,
                            "crash-" + System.currentTimeMillis() + ".txt");
                    java.io.PrintWriter pw = new java.io.PrintWriter(log, "UTF-8");
                    pw.println(diagnosticText());
                    ex.printStackTrace(pw);
                    pw.close();
                }
            } catch (Throwable ignored) { }
            if (prev != null) prev.uncaughtException(thread, ex);
            else Runtime.getRuntime().halt(1);
        });
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
    }

    @Override
    protected void onPause() {
        super.onPause();
        // 切后台立刻遮蔽最近任务缩略图（FLAG_SECURE 已覆盖，这里再兜一层）
        if (webView != null) webView.setVisibility(android.view.View.GONE);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // 银行级：回到前台先复查环境（后台可能被装了无障碍/开了调试/接了投屏），
        // 再复查投屏，锁定后绝不恢复正文。
        if (lockedDown || deniedByEnvironment) return;
        String deny = detectDeniedEnvironment();
        if (deny != null) {
            // 注意：这里必须是 showDenied（提示原因后正常退出），不能是 secureWipe。
            // 前者是「环境不支持」，后者是「截屏命中」的语义；把环境拒绝也强杀，
            // 用户只会看到闪退动画，连自己被哪条规则拦了都不知道。
            showDenied(deny);
            return;
        }
        checkExternalDisplay();
        if (webView != null && !lockedDown) webView.setVisibility(android.view.View.VISIBLE);
    }

    @Override
    protected void onDestroy() {
        if (displayManager != null) {
            try { displayManager.unregisterDisplayListener(displayListener); } catch (Throwable ignored) { }
        }
        if (screenShotReceiverRegistered) {
            try { unregisterReceiver(screenShotReceiver); } catch (Throwable ignored) { }
            screenShotReceiverRegistered = false;
        }
        pendingSat = "";
        super.onDestroy();
    }

    /** 保存引用以便 onDestroy 注销（与 installRuntimeGuards 内注册的是同一对象）。 */
    private final DisplayManager.DisplayListener displayListener =
            new DisplayManager.DisplayListener() {
                @Override public void onDisplayAdded(int displayId) { checkExternalDisplay(); }
                @Override public void onDisplayRemoved(int displayId) { checkExternalDisplay(); }
                @Override public void onDisplayChanged(int displayId) { checkExternalDisplay(); }
            };

    /** API 34 以下没有系统截屏回调，尽力监听部分 ROM 的截屏广播作为兜底。 */
    private final BroadcastReceiver screenShotReceiver = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            if (!lockedDown) secureWipe("检测到系统截屏，内容已立即销毁");
        }
    };
    private boolean screenShotReceiverRegistered = false;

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
