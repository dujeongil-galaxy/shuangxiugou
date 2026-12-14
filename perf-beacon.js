/* ==========================================================================
   双休购 · 被动测速信标（2026-12-14）
   --------------------------------------------------------------------------
   目的：不再依赖人工描述「快不快」，由页面自己上报客观耗时，站长在 Cloudflare
         后台看聚合数据（Logs 实时可查；加 Analytics Engine 绑定后自带图表）。

   隐私边界（与站内「隐私承诺」一致，改这个文件的人请守住）：
     · 只发送「数字」：TTFB / DCL / load / LCP / 图片数量与分位耗时 / 是否冷启动
     · 页面标识只保留粗分类（index / brand / other），不带完整 URL、不带查询串
     · 不采集 IP、User-Agent、设备信息、Cookie、localStorage、任何标识符
     · 线路归属由 CF 边缘自己算（colo / country），本脚本不传任何来源信息
   ========================================================================== */
(function () {
  'use strict';

  // 全局单例：脚本被重复注入也只跑一份、只发一次
  if (window.__sxgPerbeacon) return;
  window.__sxgPerbeacon = true;

  var ENDPOINT = 'https://shuangxiugou-ai-worker.ovpj01-hk.workers.dev/api/perf';
  var SETTLE_MS = 1200;   // load 之后再等一会儿，让懒加载图片的计时条目落齐
  var SLOW_IMG_MS = 2000; // 单张图超过这个秒数算「慢图」

  // 只分类，不暴露具体访问了哪家企业（brand 页数量大，分类后仍够定位问题）
  function pageKind() {
    var p = location.pathname || '';
    if (/\/brand\//i.test(p)) return 'brand';
    if (/^\/?(index\.html?)?$/i.test(p)) return 'index';
    return 'other';
  }

  var lcpValue = 0;
  try {
    if ('PerformanceObserver' in window) {
      var po = new PerformanceObserver(function (list) {
        var es = list.getEntries();
        if (es.length) lcpValue = Math.round(es[es.length - 1].startTime);
      });
      po.observe({ type: 'largest-contentful-paint', buffered: true });
    }
  } catch (e) { /* 老浏览器没有 LCP，留 0 即可 */ }

  function percentile(sorted, p) {
    if (!sorted.length) return 0;
    var i = Math.floor(sorted.length * p);
    if (i >= sorted.length) i = sorted.length - 1;
    return sorted[i];
  }

  function collect() {
    var out = { page: pageKind(), ttfb: 0, dcl: 0, load: 0, lcp: 0,
                imgN: 0, imgMed: 0, imgP95: 0, imgSlow: 0, cold: 0 };
    try {
      var n = (performance.getEntriesByType('navigation') || [])[0];
      if (n) {
        out.ttfb = Math.max(0, Math.round(n.responseStart - n.startTime));
        out.dcl = Math.max(0, Math.round(n.domContentLoadedEventEnd - n.startTime));
        out.load = Math.max(0, Math.round(n.loadEventEnd - n.startTime));
      }
      out.lcp = lcpValue || 0;

      var res = performance.getEntriesByType('resource') || [];
      var times = [];
      for (var i = 0; i < res.length; i++) {
        var r = res[i];
        var isImg = r.initiatorType === 'img' || /\.(png|jpe?g|webp|gif|svg|avif)(\?|#|$)/i.test(r.name || '');
        if (!isImg) continue;
        var dur = r.responseEnd - (r.startTime || 0);
        if (dur > 0) times.push(Math.round(dur));
      }
      times.sort(function (a, b) { return a - b; });
      out.imgN = times.length;
      out.imgMed = percentile(times, 0.5);
      out.imgP95 = percentile(times, 0.95);
      for (var k = 0; k < times.length; k++) { if (times[k] > SLOW_IMG_MS) out.imgSlow++; }

      // cold=1 表示这次加载时 Service Worker 还没接管（访客首次进站）——
      // 这一类样本天然偏慢，统计时要和热样本分开看，否则会误判 CDN 没生效。
      out.cold = (navigator.serviceWorker && navigator.serviceWorker.controller) ? 0 : 1;
    } catch (e) { /* 计时 API 异常时不上报，避免脏数据 */ }
    return out;
  }

  var sent = false;
  function send() {
    if (sent) return;
    sent = true;
    var d = collect();
    // 全 0 的样本没有分析价值（多为计时被拦或极早期离开），直接丢弃
    if (!d.ttfb && !d.load && !d.lcp && !d.imgN) return;
    var body = JSON.stringify(d);
    try {
      if (navigator.sendBeacon) {
        var ok = navigator.sendBeacon(ENDPOINT, new Blob([body], { type: 'application/json' }));
        if (ok) return;
      }
    } catch (e) { /* 落到 fetch 分支 */ }
    try {
      fetch(ENDPOINT, {
        method: 'POST',
        body: body,
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      }).catch(function () { /* 网络失败就放弃，不重试不打扰 */ });
    } catch (e) { /* 无视 */ }
  }

  function schedule() {
    if (document.readyState === 'complete') setTimeout(send, SETTLE_MS);
    else window.addEventListener('load', function () { setTimeout(send, SETTLE_MS); });
    // 用户没等够 SETTLE_MS 就离开时，pagehide 兜一次（send 内部保证只发一份）
    window.addEventListener('pagehide', send);
  }

  // 空闲时再跑，绝不和首屏渲染抢主线程
  if ('requestIdleCallback' in window) requestIdleCallback(schedule, { timeout: 4000 });
  else setTimeout(schedule, 1500);
})();
