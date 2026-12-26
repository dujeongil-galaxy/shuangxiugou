/* ua-guard.js — 浏览器分流 v24（2026-12-27 站长定稿）
 *
 * 唯一拦截对象：独立 QQ 浏览器 → 强制跳转 qq-browser-report.html 专题报道页。
 *   ① 微信 / 企业微信 → 完全放行，不拦、不提示、不跳转；
 *   ② QQ 客户端（手机 QQ / 电脑 QQ / TIM）→ 完全放行，不拦、不提示、不跳转；
 *   ③ 独立 QQ 浏览器（手机 MQQBrowser / 电脑 QQBrowser 新内核）→ 立即
 *      location.replace 到 qq-browser-report.html；已在专题页则只亮顶部说明条，
 *      避免自我循环；?ua-debug=1 也不暂停跳转（强制跳转，全站无例外）；
 *   ④ App 内嵌 WebView / 厂商浏览器横幅沿用 v17 口径（只提示不拦截）。
 *
 * v23→v24 变更：删除所有针对微信、QQ 客户端的全屏硬拦截 HTML/CSS 与死代码，
 *   不再对微信、QQ 做任何拦截；
 *   同时把 ua-guard.js 挂到本仓库全部可访问 HTML 页，确保 QQ 浏览器无论从
 *   首页还是任意子页进入都跳专题页。
 *
 * 识别方式：UA 特征 + 运行时交叉验证，全程不发网络请求。
 *   - 微信 / 企业微信：MicroMessenger（wxwork 也会带它或单独出现）
 *   - QQ 内置浏览器：  QQ/x.x.x（「QQ/数字」形态）、Tim/x.x
 *   - 独立 QQ 浏览器： MQQBrowser / QQBrowser 任意形态（排除微信与 QQ 客户端）
 *   - 反 UA 伪装：JSBridge 全局对象、Client Hints 品牌、UA 声称身份与
 *     navigator.platform / vendor / chrome 对象是否自相矛盾，可疑分 ≥3 并入 QQ 浏览器分支。
 *
 * 实现要点：
 *   1. <head> 内同步 <script> 引入（无 defer/async），解析到即执行。
 *   2. 独立 QQ 浏览器 → 位置无关地跳到仓库根下的 qq-browser-report.html。
 *   3. 微信 / QQ 客户端显式 pass，既不被拦，也不再弹厂商浏览器横幅。
 *   4. App 内嵌 → 文档流顶部一条黄色提示（sticky，无按钮、不拦内容）。
 *   5. 任何异常都静默退出，不拖垮正常浏览器。
 */
(function () {
  'use strict';
  try {
    var ua = navigator.userAgent || '';
    var doc = document;
    var root = doc.documentElement;
    var VERSION = 'v24';

    // —— 微信 / QQ 客户端标记（先判，避免把 QQ 误当成 QQ 浏览器）——
    // 手机 QQ 的内置 WebView 用的是 QQ 浏览器 X5 内核，UA 里同样带 MQQBrowser，
    // 只认「QQBrowser」字样会把 QQ 误当成 QQ 浏览器。所以先认 IM 客户端自己的标记：
    //   · 安卓 QQ：V1_AND_SQ_… / 「QQ/x.x.x」 / X5 内核的 MQQBrowser/6.2 + TBS/
    //   · 苹果 QQ：V1_IPH_SQ_… / 「QQ/x.x.x」
    //   · TIM：    Tim/
    // 这些标记只出现在客户端内嵌环境，独立 QQ 浏览器客户端不会带（手机版是
    // MQQBrowser/<新版本> + COVC，电脑版是 Core/1.xx + QQBrowser/1x）。
    // 电脑 QQ 与电脑版 QQ 浏览器同源（同为 QBCore），UA 只差内核年代：客户端长期停在
    // Core/1.53~1.86（Chromium 53~86），独立 QQ 浏览器 12/13 已是 Core/1.94 以上，
    // 故电脑端按 Core 内核版本兜底，旧内核的 QQBrowser 归到 QQ 客户端。
    // v22 口径：拦截页覆盖微信与 QQ 客户端（手机 QQ / 电脑 QQ / TIM），
    // 只有独立 QQ 浏览器跳专题页。
    // 纯函数，便于自检脚本原样抠出来做判定矩阵。
    function sxgQQClassify(ua) {
      var wechat = /MicroMessenger/i.test(ua) || /wxwork/i.test(ua);
      var inApp = /\bV1_[A-Z]+_SQ_/i.test(ua) || /\bQQ\/[\d.]+/.test(ua) || /\bTim\//.test(ua)
        || /MQQBrowser\/6\.2/i.test(ua) || /\bTBS\/[\d.]+/i.test(ua);
      var core = 0;
      var coreM = ua.match(/Core\/1\.(\d{2,3})/);
      if (coreM) core = parseInt(coreM[1], 10);
      var desktopApp = /Windows NT|Macintosh/i.test(ua) && /QQBrowser/i.test(ua)
        && core > 0 && core <= 90;
      var qqClient = inApp || desktopApp;
      // 独立 QQ 浏览器：手机版 MQQBrowser + 电脑版 QQBrowser/10.x（电脑版不带 M 前缀，须一并覆盖）
      var browser = (/MQQBrowser/i.test(ua) || /QQBrowser/i.test(ua))
        && !wechat && !qqClient;
      return { wechat: wechat, inApp: inApp, desktopApp: desktopApp, qqClient: qqClient,
        browser: browser, core: core };
    }
    var qqClass = sxgQQClassify(ua);
    var isWeChat = qqClass.wechat;
    var isQQ = qqClass.qqClient;
    var isDesktopQQApp = qqClass.desktopApp;
    var isQQBrowser = qqClass.browser;
    var coreChromium = qqClass.core;
    // 命中来源：UA 明确标识为真，反伪装可疑分兜底也算（两者都按 QQ 浏览器处理，仅诊断面板区分）
    var qqBrowserByUA = isQQBrowser;
    // 独立 QQ 浏览器判定的 UA 依据（诊断面板用）
    var qqBrowserToken = /MQQBrowser/i.test(ua) || /QQBrowser/i.test(ua);

    // —— 专题页地址推导（v18）——
    // 用本脚本自己的 src 反推仓库根，而不是拼相对路径：目录页 / index.html / brand 子目录
    // 各页的 ua-guard 引用前缀不同（./ 与 ../），靠 src 反推才能都落到同一个专题页。
    var REPORT_NAME = 'qq-browser-report.html';
    function sxgScriptBase() {
      try {
        var s = doc.currentScript;
        if (!s || !s.src) {
          var ss = doc.getElementsByTagName('script');
          for (var i = ss.length - 1; i >= 0; i--) {
            if (/ua-guard\.js(?:[?#]|$)/.test(ss[i].src || '')) { s = ss[i]; break; }
          }
        }
        var src = (s && s.src) || '';
        if (!src) {
          // 兜底：按路径推导仓库根（/shuangxiugou/），保证子目录页也不会跳到子目录里
          var path = location.pathname || '/';
          var marker = '/shuangxiugou/';
          var at = path.indexOf(marker);
          if (at >= 0) return path.slice(0, at + marker.length);
          return path.slice(0, path.lastIndexOf('/') + 1);
        }
        return src.replace(/[?#][\s\S]*$/, '').replace(/[^/]*$/, '');
      } catch (e) { return ''; }
    }
    var reportBase = sxgScriptBase();
    var onReportPage = false;
    try { onReportPage = new RegExp(REPORT_NAME.replace(/\./g, '\\.') + '$', 'i').test(location.pathname); }
    catch (ePath) { onReportPage = false; }

    // —— 浏览器特征表（v17 重建）——
    // 覆盖范围：硬核联盟（M.H.A，2014 年由华为/OPPO/vivo/金立/联想/酷派发起，后并入魅族 2016、
    //   努比亚(红魔) 2019、荣耀 2024）各厂商自带浏览器 + 传统「5+7」渠道里的 UC/夸克/360/
    //   百度/搜狗/2345 等，PC 端与安卓手机、平板同一张表（平板 UA 尾部多 `DeviceType/tablet`，
    //   厂商浏览器标识串本身不变，所以一套规则通吃三端）。
    // ⚠️ 只认「浏览器标识」，**不认机型号**：像 `XiaoMi` / `realme` / `iQOO` 这类会同时出现在
    //    装了真 Chrome 的小米/OPPO/vivo 手机 UA 里，按机型判定会把正常 Chrome 误伤成
    //    「建议换浏览器」，所以只用 MiuiBrowser / HeyTapBrowser / VivoBrowser 这类浏览器串。
    var DOMESTIC_TOKENS = [
      ['UC', /UCBrowser|UCWEB/i],
      ['夸克', /Quark/i],
      ['360 安全浏览器', /360SE|360Chrome|360EE|360browser|360Browser|360Safe|360安全|QIHU|360 Aphone/i],
      // 新版 360（13/14）UA 去掉了 QIHU/360SE，改成在 Safari/537.36 后直接续斜杠版本号。
      // 标准 Chrome 以 Safari/537.36 结束，三星/Whale 在 Safari 前带自家 token，都不会命中。
      ['360 浏览器', /Safari\/537\.36\/\d/i],
      ['搜狗', /SogouMobileBrowser|MetaSr|SE 2\.X|SogouIE/i],
      ['百度', /baidubrowser|BIDUBrowser/i],
      ['2345', /LBBROWSER|2345Explorer|2345chrome/i],
      ['傲游', /Maxthon/i],
      ['华为（硬核联盟）', /HuaweiBrowser|HMSCore|ArkWeb|OpenHarmony/i],
      ['荣耀（硬核联盟）', /HonorBrowser|HONORBrowser/i],
      ['OPPO/一加/realme（硬核联盟）', /HeyTapBrowser|OPPOBrowser|OppoBrowser/i],
      ['vivo/iQOO（硬核联盟）', /VivoBrowser/i],
      ['小米/Redmi（非联盟）', /MiuiBrowser/i],
      ['联想（硬核联盟）', /LenovoBrowser|LBBrowser|ZUI/i],
      ['魅族（硬核联盟）', /MeizuBrowser|MZBrowser/i],
      ['金立（硬核联盟）', /GioneeBrowser|GIONEE/i],
      ['酷派（硬核联盟）', /CoolpadBrowser|YulongBrowser/i],
      ['努比亚/红魔（硬核联盟）', /NubiaBrowser|RedMagic/i],
      ['支付宝', /AlipayClient/i],
      ['微博', /Weibo/i],
      ['钉钉', /DingTalk/i],
      ['抖音', /aweme/i],
      ['头条', /ToutiaoNews|NewsArticle/i],
      ['酷安', /CoolMarket/i],
      ['QQ 浏览器', /QQBrowser|MQQBrowser/i],
      ['微信', /MicroMessenger/i],
      ['企业微信', /wxwork/i]
    ];
    function sxgMatchDomestic(u) {
      var hits = [];
      for (var i = 0; i < DOMESTIC_TOKENS.length; i++) {
        if (DOMESTIC_TOKENS[i][1].test(u)) hits.push(DOMESTIC_TOKENS[i][0]);
      }
      return hits;
    }
    var domesticHits = sxgMatchDomestic(ua);
    function sxgIsDomesticBrowser(u) {
      return sxgMatchDomestic(u).length > 0;
    }

    // v16：除 QQ 浏览器外，其它国产浏览器不再单独提示（站长 2026-11-20：其他国内浏览器不管了）。
    // 唯一例外是 360 家族 —— 站里专门写了 360 公告，且这条是「能识别出来就提示」的可控判据：
    //   老版本 UA 直给 360SE / 360Chrome / QIHU；13/14 版改成 Safari/537.36/<斜杠版本号>。
    // 识别不出（新版伪装纯 Chrome 的）就交给壳指纹与公告栏，不再猜。
    var is360UA = /360SE|360Chrome|360EE|360browser|360Browser|360Safe|360安全|QIHU|360 Aphone|Safari\/537\.36\/\d/i.test(ua);

    // —— 反伪装交叉验证：UA 说自己是 iPhone/iPad/PC，但内核痕迹露馅 ——
    function sxgSpoofScore() {
      try {
        var plat = navigator.platform || '';
        var vendor = navigator.vendor || '';
        var score = 0;
        var claimsAppleMobile = /iPhone|iPad|iPod/i.test(ua) && !/Android/i.test(ua);
        var claimsDesktop = /Windows NT|Macintosh|X11|Linux x86_64/i.test(ua) && !/Android|Mobile/i.test(ua);

        // 1) 引擎注入对象：X5/QQ 浏览器内核会在 window 挂这些全局，普通浏览器没有。
        if ((claimsAppleMobile || claimsDesktop) && (
            typeof window.mqq !== 'undefined' || typeof window.MQQBrowser !== 'undefined'
            || typeof window.mqqbrowser !== 'undefined'
        )) score += 4;

        // 2) Client Hints 品牌串：Chromium 系带品牌列表，iOS Safari 没有该对象。
        if (claimsAppleMobile && navigator.userAgentData) {
          score += 3;
          try {
            var brands = navigator.userAgentData.brands || [];
            for (var bi = 0; bi < brands.length; bi++) {
              if (/QQ|X5|Tencent|MQQ/i.test(brands[bi].brand || '')) { score += 2; break; }
            }
          } catch (e) {}
        }

        // 3) 桌面 Chromium 独有的 chrome 对象：真 iOS Safari 没有 window.chrome。
        if (claimsAppleMobile && window.chrome && (window.chrome.runtime || window.chrome.loadTimes)) score += 3;

        // 4) 平台字符串与 UA 声称身份自相矛盾。
        if (claimsAppleMobile && plat && !/iPhone|iPad|iPod/i.test(plat)) score += 3;
        if (claimsDesktop && /iPhone|iPad|iPod|Linux arm|Android/i.test(plat)) score += 3;

        // 5) vendor 串：真 iPhone/iPad Safari 的 vendor 恒为 Apple Computer, Inc.
        if (claimsAppleMobile && vendor && !/Apple/i.test(vendor)) score += 2;

        return score;
      } catch (e) { return 0; /* 探测失败一律按正常浏览器放行，不误伤 */ }
    }
    var spoofScore = (isWeChat || isQQ || isQQBrowser) ? 0 : sxgSpoofScore();
    if (!isWeChat && !isQQ && !isQQBrowser && spoofScore >= 3) isQQBrowser = true;

    // —— 移动端「非标准 Chrome 运行时」指纹（v14，2026-11-20 真机实测后加）——
    // 背景：手机 360 两个版本 UA 里一个国产特征串都没有 ——
    //   普通版：`...; wv) ... Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36`（WebView 壳）
    //   极速版：`... Chrome/141.0.0.0 Mobile Safari/537.36`（纯 Chrome 形态）
    // 但同一台真机上的读数暴露了两处真 Chrome 不会出现的差异：
    //   1) navigator.userAgentData 存在、但 brands 为空 —— 真 Chrome / Edge / 三星 / Brave
    //      都会返回 Chromium + 自家品牌；只有 Android WebView 与魔改内核才是空数组。
    //      这是主判据（+3），真 Chrome 基本不可能为空。
    //   2) window.chrome 缺失（+1，只作加分，单独不足以判定，避免误伤个别真机）。
    //   3) UA 带 `; wv)` 且 `Version/4.0`（+1，标准 Android WebView 标记）。
    // 只对「Android + Mobile + UA 自称 Chrome」生效：桌面 Chrome、iOS Safari、
    // 三星 Internet / Naver Whale / Edge 都拿不到分，不会被误判。
    function sxgShellScore() {
      try {
        if (!/Android/i.test(ua) || !/Mobile/i.test(ua)) return 0;
        if (!/Chrome\/[\d.]+/.test(ua)) return 0;
        var score = 0;
        var uad = navigator.userAgentData;
        if (uad && (!uad.brands || uad.brands.length === 0)) score += 3;
        if (typeof window.chrome === 'undefined') score += 1;
        if (/;\s*wv\)/.test(ua) && /Version\/4\.0/.test(ua)) score += 1;
        return score;
      } catch (e) { return 0; }
    }
    // —— 明确已知的「独立浏览器客户端」白名单（v21，2026-11-23）——
    // 这些客户端本身也是 WebView 内核，UA 里带 `; wv)` / 壳指纹，会被误判成「App 内嵌」。
    // 悟空浏览器（字节系，字节自有品牌）UA 尾部带 `wkbrowser <版本号>`；
    // 它不是 App 壳，是用户自己在用的浏览器，必须当普通浏览器放行，不弹「别在 App 内打开」。
    var isKnownBrowserApp = /wkbrowser|wukong\s?browser|wukong\//i.test(ua);
    var shellScore = (isWeChat || isQQ || isKnownBrowserApp) ? 0 : sxgShellScore();

    // 「被装进某个 App 里打开」——标准 Android WebView 标记：`; wv)` + `Version/4.0`。
    // 微信 / QQ 内置已被前面两档接管（硬拦截），这里只覆盖剩下的 App 壳
    // （小红书、知乎、贴吧、淘宝等点开链接的情形）。360 手机版普通版也走 WebView，
    // 指纹与这些 App 壳完全同类、无法区分 —— 站长口径（2026-11-20）：这类一律只提示
    // 「别在 App 内打开」，不贴国产标签、不劝换浏览器。360 极速版等独立浏览器没有 wv
    // 标记，走下面的「非标准 Chromium 浏览器」分支。
    //
    // v16（2026-11-20 定稿：「App 内访问一定是弹提示的，但不强制拦截」）：
    //   Android 侧仍靠 `; wv)` + `Version/4.0`；
    //   iOS 的 WKWebView 不带 wv 标记，改用「带 AppleWebKit、却没有 Safari/ 尾巴，
    //   也不是 CriOS / FxiOS / EdgiOS 这些真浏览器」来认定 —— 宁可漏判不放行误伤。
    var isAndroidWebView = /Android/i.test(ua) && /Mobile/i.test(ua) &&
      /Chrome\/[\d.]+/.test(ua) && /;\s*wv\)/i.test(ua) && /Version\/4\.0/i.test(ua);
    var isIosWebView = /iPhone|iPad|iPod/i.test(ua) && !/Android/i.test(ua) &&
      /AppleWebKit/i.test(ua) && !/Safari\//i.test(ua) &&
      !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/i.test(ua);
    var isInAppWebView = !isWeChat && !isQQ && !isQQBrowser && !isKnownBrowserApp &&
      (isAndroidWebView || isIosWebView);

    // —— 强制国产提示开关（自助兜底，2026-11-20 加，v13 起可撤销）——
    // 新版 360（v13+）UA 伪装成纯 Chrome，JS 已无法区分，故给一条不靠猜身份的自助出路：
    //   ?force-domestic=1  →  localStorage 永久写入，本站所有页面显示国产提示条；
    //   ?force-domestic=0  →  同时清除 localStorage + sessionStorage，撤销标记。
    var forceDomestic = false;
    var FD_KEY = 'sxg-force-domestic';
    try {
      var fdLs = null, fdSs = null;
      try { fdLs = localStorage.getItem(FD_KEY); } catch (eLs) {}
      try { fdSs = sessionStorage.getItem(FD_KEY); } catch (eSs) {}
      if (/[?&]force-domestic=1(?:&|$)/.test(location.search)) {
        try { localStorage.setItem(FD_KEY, '1'); } catch (eSetLs) {}
        try { sessionStorage.setItem(FD_KEY, '1'); } catch (eSetSs) {}
        fdLs = '1'; fdSs = '1';
      } else if (/[?&]force-domestic=0(?:&|$)/.test(location.search)) {
        try { localStorage.removeItem(FD_KEY); } catch (eDelLs) {}
        try { sessionStorage.removeItem(FD_KEY); } catch (eDelSs) {}
        fdLs = null; fdSs = null;
      } else if (fdSs === '1' && fdLs !== '1') {
        // 旧版会话标记迁移到永久存储：上次会话点过的访客自动升级，不用再点一次
        try { localStorage.setItem(FD_KEY, '1'); } catch (eMig) {}
        fdLs = '1';
      }
      forceDomestic = fdLs === '1' || fdSs === '1';
    } catch (e) { /* 存储全禁用：本页不标记，不抛错拖垮页面 */ }

    var debugOn = /[?&]ua-debug(?:=1)?(?:&|$)/.test(location.search);

    // 最终动作（诊断面板要用）
    // v23 口径（2026-12-09）：微信 / QQ 客户端放行；独立 QQ 浏览器仍跳专题页。
    //   ① 微信 / 企业微信 / QQ 客户端（手机 QQ、电脑 QQ、TIM）→ pass（完全放行）；
    //   ② 独立 QQ 浏览器 → qq-report-redirect：立即跳 qq-browser-report.html；
    //      已经在专题页上 → qq-report-page：不跳，只亮顶部说明条；
    //   ③ App 内嵌 WebView → app-notice（一定弹提示，但不拦内容）；
    //   ④ **能检测到的其它浏览器**（UC/夸克/360/搜狗/百度/2345/傲游 + 硬核联盟各家自带浏览器
    //      + 华为·荣耀·OPPO·vivo·小米·联想·魅族·金立·酷派·努比亚）→ notice：
    //      在页头 <header> 下方加一条黄色横幅，正文整体下移，不遮挡；
    //   ⑤ 识别不出（如新版 360 把 UA 洗成标准 Chrome）→ 什么都弹不出来，靠公告栏兜底。
    var action = 'pass';
    if (isQQBrowser) action = onReportPage ? 'qq-report-page' : 'qq-report-redirect';
    // v23：微信 / QQ 客户端显式 pass —— 它们的 UA 会命中 DOMESTIC_TOKENS
    // （MicroMessenger / wxwork / QQBrowser），若不短路到 pass 会再弹一条黄色横幅，
    // 等于「取消拦截」变成「换个方式赶人」。放在 QQ 浏览器判定之后，顺序不能颠倒。
    else if (isWeChat || isQQ) action = 'pass';
    else if (isInAppWebView) action = 'app-notice';
    else if (forceDomestic || shellScore >= 3 || is360UA || domesticHits.length > 0) action = 'notice';

    // 诊断信息挂到 window，方便站长在控制台 / 远程调试直接读
    var diag = {
      version: VERSION,
      action: action,
      ua: ua,
      platform: (navigator.platform || ''),
      vendor: (navigator.vendor || ''),
      spoofScore: spoofScore,
      shellScore: shellScore,
      inAppWebView: isInAppWebView,
      androidWebView: isAndroidWebView,
      knownBrowserApp: isKnownBrowserApp,
      iosWebView: isIosWebView,
      domesticHits: domesticHits,      // v16 起仅作诊断展示，不再触发提示
      is360: is360UA,                  // 360 家族仍保留提示
      forceDomestic: forceDomestic,
      wechat: isWeChat,
      qqInApp: isQQ,
      qqDesktopApp: isDesktopQQApp,
      qqBrowser: isQQBrowser,
      qqBrowserByUA: qqBrowserByUA,
      qqBrowserToken: qqBrowserToken,
      coreChromium: coreChromium,
      onReportPage: onReportPage,
      reportTarget: reportBase + REPORT_NAME
    };
    try { window.__SXG_UA__ = diag; } catch (e) {}

    // —— 复制工具（拦截层与诊断面板共用）——
    function sxgCopyText(text) {
      return new Promise(function (resolve) {
        function legacy() {
          try {
            var ta = doc.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', 'readonly');
            ta.style.cssText = 'position:fixed;top:-999px;left:-999px;opacity:0';
            doc.body.appendChild(ta);
            var sel = doc.getSelection();
            var saved = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
            ta.select();
            var ok = false;
            try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
            doc.body.removeChild(ta);
            if (saved && sel) { sel.removeAllRanges(); sel.addRange(saved); }
            resolve(ok);
          } catch (e) { resolve(false); }
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(
            function () { resolve(true); },
            function () { legacy(); }
          );
        } else { legacy(); }
      });
    }

    // —— App 内嵌 WebView：只提示「别在 App 内打开」，仅此而已 ——
    // 站长 2026-11-20 定稿：不贴国产标签、不劝换浏览器、不给撤销或关闭入口。
    // 文案只有一句，控件一个都没有。
    function sxgShowAppNotice() {
      var css = [
        '#sxg-app-notice{position:sticky;top:0;left:0;right:0;width:100vw;max-width:100vw;margin:0;',
        '  z-index:2147483000;background:#fef3c7;color:#7f1d1d;',
        '  box-shadow:0 2px 10px rgba(120,53,15,.18);',
        '  font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
        '  font-size:12.5px;line-height:1.55;padding:8px 14px;text-align:center;box-sizing:border-box}',
        '@media (max-width:400px){#sxg-app-notice{font-size:12px;padding:7px 12px}}'
      ].join('');
      function build() {
        if (doc.getElementById('sxg-app-notice')) return;
        var style = doc.createElement('style');
        style.id = 'sxg-app-notice-style';
        style.setAttribute('data-sxg-app-notice', 'css');
        style.textContent = css;
        (doc.head || root).appendChild(style);
        var bar = doc.createElement('div');
        bar.id = 'sxg-app-notice';
        bar.setAttribute('role', 'note');
        bar.textContent = '你正在 App 内打开本页。App 内置浏览器常会限制保存、分享和数据留存，建议复制链接到系统浏览器（Safari / Chrome / Edge）打开。';
        if (doc.body) doc.body.insertBefore(bar, doc.body.firstChild);
        else root.appendChild(bar);
        try {
          var hh = Math.round(bar.getBoundingClientRect().height);
          if (hh) root.setAttribute('data-sxg-app-notice-h', String(hh));
        } catch (e) {}
      }
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', build);
      else build();
    }

    // —— 浏览器横幅：插在页头 <header> 之后（原「乌克兰声明条」那一行），走文档流 ——
    // 站长 2026-11-20 定稿：「能检测到的话，就在原本乌克兰那个位置加一条黄色横幅提示，
    // 推荐使用 xx 浏览器。网站内容整体下移，防止被这个遮挡。」
    // 所以这里和 v13 的 sticky 顶部条彻底分开：不 fixed、不 sticky、不覆盖任何内容，
    // 横幅占自己的高度，下面的正文自然被推下去。命中范围见 DOMESTIC_TOKENS（含硬核联盟成员）。
    function sxgShowBrowserNotice() {
      var css = [
        '#sxg-browser-notice{width:100%;max-width:1100px;margin:0 auto;background:#fffbeb;color:#7f1d1d;',
        '  border-top:2px solid #f59e0b;border-bottom:1px solid #f59e0b;text-align:center;font-weight:700;',
        '  font-size:13px;line-height:1.6;padding:8px 16px;box-sizing:border-box;',
        '  font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
        '#sxg-browser-notice a{color:#991b1b;text-decoration:underline;font-weight:700}',
        '#sxg-browser-notice a:focus-visible{outline:2px solid #92400e;outline-offset:2px}',
        '#sxg-browser-notice .sxg-revoke{display:inline-block;margin:2px 0 0;font-size:11.5px;',
        '  font-weight:400;color:#92400e;text-decoration:none;border-bottom:1px dashed #b45309;opacity:.9}',
        '@media (max-width:640px){#sxg-browser-notice{font-size:12px;padding:7px 14px;line-height:1.6;text-align:left}}'
      ].join('');

      // 横幅里报出「具体是哪一家的浏览器」，识别不出具体品牌时用兜底说法
      function brandLabel() {
        // 表里的括号只是给维护者看的（硬核联盟归属、非联盟备注），不往用户面前放
        if (domesticHits.length) return domesticHits[0].replace(/（[^）]*）/g, '');
        if (is360UA) return '360 浏览器';
        if (shellScore >= 3) return '非标准 Chromium 内核浏览器（如 360 极速版一类）';
        return '当前浏览器';
      }

      function buildNotice() {
        if (doc.getElementById('sxg-browser-notice')) return;
        var style = doc.getElementById('sxg-browser-notice-style');
        if (!style) {
          style = doc.createElement('style');
          style.id = 'sxg-browser-notice-style';
          style.setAttribute('data-sxg-browser-notice', 'css');
          style.textContent = css;
          (doc.head || root).appendChild(style);
        }
        var bar = doc.createElement('div');
        bar.id = 'sxg-browser-notice';
        bar.setAttribute('role', 'note');
        // v16/v17：不提「国产」，只说浏览器本身；也不挂任何外链（原先那条 #sxg-bing-guide 是死链，已删）
        bar.appendChild(doc.createTextNode(
          '检测到你正在使用「' + brandLabel() + '」。这类浏览器可能改写页面内容、限制部分功能，页面本体为静态托管；登录、授权、申请审核和随笔解密等少量动态功能由 Cloudflare 服务端承担，无法逐一核实这些行为。建议改用 Chrome、Edge、Safari 或 Firefox 浏览本站；本站不强制拦截，继续留在这里也可以。'
        ));
        // 仅「自助声明」触发时给撤销入口：避免误点一次后永久消不掉
        if (forceDomestic && domesticHits.length === 0) {
          var wrap = doc.createElement('div');
          var revoke = doc.createElement('a');
          revoke.className = 'sxg-revoke';
          revoke.href = sxgRevokeHref();
          revoke.textContent = '已换用 Chrome / Edge 仍见此条？点此清除标记';
          wrap.appendChild(revoke);
          bar.appendChild(wrap);
        }
        // 位置：<header> 之后的那一行（原乌克兰声明条所在地）；header 还没渲染就先挂在 body 最前，
        // 等 MutationObserver 下一轮再挪到 header 后面 —— 两种情况都是文档流，都不会遮挡正文。
        var header = null;
        try { header = doc.querySelector('header'); } catch (e) {}
        if (bar.parentNode) bar.parentNode.removeChild(bar);
        // 乌克兰声明条（policy-notice.js）也在 header 后面，两个都留着时让政策条在前、本横幅紧随其后
        var policy = null;
        try { policy = doc.getElementById('sxg-policy-notice'); } catch (e) {}
        var anchor = header;
        if (header && policy && policy.parentNode === header.parentNode) anchor = policy;
        if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(bar, anchor.nextSibling);
        else if (doc.body) doc.body.insertBefore(bar, doc.body.firstChild);
        else root.appendChild(bar);
        try {
          var hh = Math.round(bar.getBoundingClientRect().height);
          if (hh) root.setAttribute('data-sxg-browser-notice-h', String(hh));
        } catch (e) {}
      }

      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', buildNotice);
      else buildNotice();
      // React 渲染 <header> 要等，与 policy-notice.js 同批重试；超时后不再折腾
      window.setTimeout(buildNotice, 300);
      window.setTimeout(buildNotice, 900);
      window.setTimeout(buildNotice, 2200);
      if (window.MutationObserver && doc.body) {
        var tries = 0;
        var obs = new MutationObserver(function () {
          buildNotice();
          if (++tries > 60) obs.disconnect();
        });
        try { obs.observe(doc.body, { childList: true, subtree: true }); } catch (e) {}
      }
    }

    // 撤销链接：去掉已有 force-domestic 参数再写 =0，保留其余查询串
    function sxgRevokeHref() {
      try {
        var u = new URL(location.href);
        u.searchParams.delete('force-domestic');
        u.searchParams.set('force-domestic', '0');
        return u.toString();
      } catch (e) {
        return location.pathname + '?force-domestic=0';
      }
    }

    // —— ?ua-debug=1 诊断面板：站长采样用，不参与正常分流判断 ——
    function sxgDrawDebug() {
      if (doc.getElementById('sxg-ua-debug')) return;
      var css = [
        '#sxg-ua-debug{position:fixed;left:8px;bottom:8px;z-index:2147483647;',
        '  max-width:min(92vw,520px);max-height:52vh;overflow:auto;',
        '  background:rgba(15,23,42,.95);color:#e2e8f0;border-radius:10px;padding:10px 12px;',
        '  font:11.5px/1.65 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;',
        '  box-shadow:0 10px 28px rgba(0,0,0,.35);white-space:pre-wrap;word-break:break-all;',
        '  text-align:left;-webkit-user-select:text;user-select:text}',
        '#sxg-ua-debug .sxg-dbg-ok{color:#86efac;font-weight:700}',
        '#sxg-ua-debug .sxg-dbg-no{color:#fca5a5;font-weight:700}',
        '#sxg-ua-debug .sxg-dbg-bar{display:flex;gap:8px;margin-top:9px}',
        '#sxg-ua-debug button{cursor:pointer;border:none;border-radius:6px;padding:5px 11px;',
        '  font:11.5px system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
        '  background:#0F766E;color:#fff}',
        '#sxg-ua-debug button.sxg-dbg-close{background:#334155}'
      ].join('');
      var text = [
        '双休购 UA 诊断 ' + VERSION,
        '动作：' + action,
        'UA：' + (ua || '(空)'),
        'platform：' + (diag.platform || '(空)'),
        'vendor：' + (diag.vendor || '(空)'),
        '反伪装分：' + spoofScore,
        '壳指纹分：' + shellScore + (shellScore >= 3 ? '（判定为非标准 Chrome 运行时）' : ''),
        'App 内嵌 WebView：' + (isInAppWebView ? '是' : '否') +
          '（Android ' + (isAndroidWebView ? '是' : '否') + ' / iOS ' + (isIosWebView ? '是' : '否') + '）',
        'uad.brands：' + (function () {
          try {
            var u = navigator.userAgentData;
            if (!u) return '不存在';
            var b = u.brands || [];
            return b.length ? b.map(function (x) { return x.brand + ' ' + x.version; }).join(' / ') : '空数组';
          } catch (e) { return '读取失败'; }
        })(),
        'window.chrome：' + (typeof window.chrome === 'undefined' ? '不存在' : '存在'),
        'UA 特征命中：' + (domesticHits.length ? domesticHits.join('、') + '（仅展示，v16 起除 360 外不据此提示）' : '无'),
        '360 家族 UA：' + (is360UA ? '是' : '否'),
        'force-domestic：' + (forceDomestic ? '是' : '否'),
        '微信/企业微信：' + (isWeChat ? '是' : '否'),
        'QQ 内置：' + (isQQ ? '是' : '否'),
        'QQ 浏览器：' + (isQQBrowser ? '是' : '否')
      ].join('\n');

      function build() {
        var style = doc.createElement('style');
        style.textContent = css;
        style.setAttribute('data-sxg-ua-debug', 'css');
        (doc.head || root).appendChild(style);

        var box = doc.createElement('div');
        box.id = 'sxg-ua-debug';
        box.setAttribute('role', 'region');
        box.setAttribute('aria-label', 'UA 诊断面板');
        box.textContent = text;

        var bar = doc.createElement('div');
        bar.className = 'sxg-dbg-bar';
        var copy = doc.createElement('button');
        copy.type = 'button';
        copy.textContent = '复制诊断信息';
        var close = doc.createElement('button');
        close.type = 'button';
        close.className = 'sxg-dbg-close';
        close.textContent = '收起';
        close.addEventListener('click', function () {
          box.textContent = '双休购 UA 诊断 ' + VERSION + '（已收起，刷新可再显示）';
          bar.parentNode && bar.parentNode.removeChild(bar);
        });
        copy.addEventListener('click', function () {
          sxgCopyText(text).then(function (ok) {
            copy.textContent = ok ? '✓ 已复制' : '复制失败，请长按选择';
          });
        });
        bar.appendChild(copy);
        bar.appendChild(close);
        box.appendChild(bar);
        (doc.body || root).appendChild(box);
      }
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', build);
      else build();
    }

    // —— 分流执行（v24：只拦独立 QQ 浏览器）——
    // 1) 独立 QQ 浏览器：立即强制跳专题页（专题页自身不跳，只给 <html> 打
    //    data-sxg-qq-browser="1"，由专题页自己的 CSS 亮出顶部说明条）。
    //    debug 模式也不暂停跳转——站长要求「无论哪个 HTML 页，全部跳转」。
    if (isQQBrowser && !isWeChat && !isQQ) {
      try { root.setAttribute('data-sxg-qq-browser', '1'); } catch (eAttr) {}
      if (!onReportPage) {
        try { location.replace(reportBase + REPORT_NAME); } catch (eJump) {}
      }
      return;
    }

    // 2) 微信 / 企业微信 / QQ 客户端（手机 QQ / 电脑 QQ / TIM）一律放行，
    //    不拦、不提示、不跳专题页。isWeChat / isQQ 判定仍保留——上游第 1) 步
    //    靠它们防止 QQ 客户端被误判成独立 QQ 浏览器而跳专题页。
    //    放行后不再弹任何提示条：它们的 UA 会命中 DOMESTIC_TOKENS，若不显式
    //    排除会再触发横幅，等于把「取消拦截」变成「换个方式赶人」。

    // 3) 其余浏览器：App 壳只提示「别在 App 内打开」；自助声明 / 非标准壳才弹提示条。
    //    微信 / QQ 客户端不进本分支，直接放行。
    if (!isWeChat && !isQQ) {
      if (isInAppWebView) sxgShowAppNotice();
      else if (forceDomestic || sxgIsDomesticBrowser(ua) || shellScore >= 3 || is360UA) sxgShowBrowserNotice();
    }
    if (debugOn) sxgDrawDebug();
    return;
  } catch (e) {
    /* 任何异常都不能把正常浏览器拖垮：静默退出 */
  }
})();
