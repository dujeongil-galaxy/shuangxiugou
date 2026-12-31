/* ==========================================================================
   双休购 · 访客侧诊断面板（2026-12-14）
   --------------------------------------------------------------------------
   为什么要有这个：让普通访客口述「卡不卡」收回来全是「秒开」这种无法比较的
   答案；而自动上报依赖 workers.dev，大陆访客根本发不出来。所以改成——
   数据在访客自己浏览器里算出来（全部走 Performance API，不需要任何上报通道），
   面板显示结构化数字，访客点一下「复制」粘给站长。

   触发：URL 带 ?diag=1 才挂载，正常访客看不到任何东西。
   隐私：纯本地计算 + 剪贴板，不发任何请求到第三方，不采集设备标识。
   ========================================================================== */
(function () {
  'use strict';

  try {
    var q = new URLSearchParams(location.search);
    if (q.get('diag') !== '1') return;                 // 没显式开诊断就完全不介入
    if (window.__sxgDiag) return;                      // 重复注入只跑一份
    window.__sxgDiag = true;

    var REPO = 'dujeongil-galaxy/shuangxiugou@main';
    var PROBE_FILE = 'sw.js';                          // 7KB 左右的小文件，三条路都拿它测，可比
    var PROBE_TIMEOUT = 4000;
    var SLOW_IMG = 2000;

    var rows = {};
    var el = null;

    /* ---------- 工具 ---------- */
    function fmtMs(n) { return n >= 1000 ? (n / 1000).toFixed(2) + 's' : Math.round(n) + 'ms'; }
    function pct(sorted, p) {
      if (!sorted.length) return 0;
      var i = Math.floor(sorted.length * p);
      if (i >= sorted.length) i = sorted.length - 1;
      return sorted[i];
    }
    function render() {
      if (!el) return;
      var body = el.querySelector('[data-role=body]');
      var order = ['文字', '图片', '音乐', '缓存', '线路', '版本'];
      var html = '';
      for (var i = 0; i < order.length; i++) {
        var k = order[i];
        if (!rows[k]) continue;
        html += '<div style="margin:0 0 6px 0"><b style="color:#0F766E">' + k + '</b> ' + rows[k] + '</div>';
      }
      body.innerHTML = html || '采集中…';
    }
    function set(k, v) { rows[k] = v; render(); }

    /* ---------- ① 文字（HTML 导航计时）---------- */
    function readNav() {
      var n = (performance.getEntriesByType('navigation') || [])[0];
      if (!n) { set('文字', '拿不到导航计时'); return; }
      var ttfb = n.responseStart - n.startTime;
      var dcl = n.domContentLoadedEventEnd - n.startTime;
      var load = n.loadEventEnd - n.startTime;
      var parts = ['TTFB ' + fmtMs(ttfb)];
      if (dcl > 0) parts.push('DCL ' + fmtMs(dcl));
      if (load > 0) parts.push('load ' + fmtMs(load));
      if (window.__sxgDiagLcp) parts.push('LCP ' + fmtMs(window.__sxgDiagLcp));
      // 导航计时是「结算后」才完整：DCL/load 没落地时宁可整项不显示，
      // 也不要显示成 0ms —— 上一版就是这么让访客报回「DCL 0ms」的。
      if (dcl <= 0) parts.push('DCL 未结算（稍后自动重读）');
      set('文字', parts.join(' · '));
    }

    /* ---------- ② 图片 ---------- */
    function readImages() {
      var res = performance.getEntriesByType('resource') || [];
      var times = [];
      var cdn = 0, origin = 0;
      for (var i = 0; i < res.length; i++) {
        var r = res[i];
        var isImg = r.initiatorType === 'img' || /\.(png|jpe?g|webp|gif|svg|avif)(\?|#|$)/i.test(r.name || '');
        if (!isImg) continue;
        if (r.responseEnd > 0) times.push(Math.max(0, Math.round(r.responseEnd - (r.startTime || 0))));
        if (/jsdelivr|jsdmirror/.test(r.name)) cdn++; else origin++;
      }
      times.sort(function (a, b) { return a - b; });
      var slow = 0;
      for (var k = 0; k < times.length; k++) if (times[k] > SLOW_IMG) slow++;
      if (!times.length) { set('图片', '本次未加载图片'); return; }
      set('图片', times.length + ' 张 · 中位 ' + fmtMs(pct(times, 0.5)) +
        ' · P95 ' + fmtMs(pct(times, 0.95)) + ' · 慢图 ' + slow + ' 张' +
        '（CDN ' + cdn + ' / 源站 ' + origin + '）');
    }

    /* ---------- ③ 音乐：实测下载吞吐，而不是问访客「响没响」---------- */
    function readAudio() {
      var a = window.__sxgBgm;
      var state = !a ? '未创建' : (a.paused ? '已暂停' : '播放中');
      var url = 'assets/feel-so-alive-bgm.mp3?dg=' + Date.now();
      var t0 = performance.now();
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, PROBE_TIMEOUT) : null;
      fetch(url, { method: 'GET', signal: ctl ? ctl.signal : undefined, credentials: 'omit' })
        .then(function (r) { return r.blob(); })
        .then(function (b) {
          if (timer) clearTimeout(timer);
          var ms = performance.now() - t0;
          var kb = b.size / 1024;
          set('音乐', state + ' · 整段 ' + Math.round(kb) + 'KB 用时 ' + fmtMs(ms) +
            '（≈' + Math.round(kb / (ms / 1000)) + 'KB/s）');
        })
        .catch(function () {
          if (timer) clearTimeout(timer);
          set('音乐', state + ' · 探针超时（>' + (PROBE_TIMEOUT / 1000) + 's）');
        });
    }

    /* ---------- ④ 缓存：区分首访与回访，否则数字没法解释 ---------- */
    function readCache() {
      var ctrl = !!(navigator.serviceWorker && navigator.serviceWorker.controller);
      set('缓存', ctrl ? 'SW 已接管（本次为回访，偏快属正常）'
        : 'SW 未接管（首次进站，偏慢属正常）');
    }

    /* ---------- ⑤ 线路：三条路各拉同一个小文件 ---------- */
    function probe(name, url, done) {
      var t0 = performance.now();
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var timer = ctl ? setTimeout(function () { ctl.abort(); }, PROBE_TIMEOUT) : null;
      var finish = function (txt) { if (timer) clearTimeout(timer); done(name, txt); };
      fetch(url, { method: 'GET', signal: ctl ? ctl.signal : undefined, credentials: 'omit', cache: 'no-store' })
        .then(function (r) {
          var ms = performance.now() - t0;
          // 非 2xx 也要报出状态码：403 是 CDN 拒绝，503 是节点故障，
          // 404 是路径写错——三者处方完全不同，只写「失败」等于没测。
          finish(r.ok ? name + ' ' + fmtMs(ms)
            : '<span style="color:#b91c1c">' + name + ' HTTP ' + r.status + '</span>');
        })
        .catch(function (err) {
          // AbortError = 我们主动掐的超时；TypeError = DNS / 连接 / TLS 层面根本没通
          var why = err && err.name === 'AbortError'
            ? '超时 ' + (PROBE_TIMEOUT / 1000) + 's'
            : (err && err.name ? err.name : '网络错误');
          finish('<span style="color:#b91c1c">' + name + ' ' + why + '</span>');
        });
    }
    function readRoutes() {
      var base = location.pathname.replace(/\/[^\/]*$/, '/');
      var list = [
        ['源站', base + PROBE_FILE + '?dg=' + Date.now()],
        ['JSDMirror', 'https://cdn.jsdmirror.com/gh/' + REPO + '/' + PROBE_FILE + '?dg=' + Date.now()],
        ['jsDelivr', 'https://cdn.jsdelivr.net/gh/' + REPO + '/' + PROBE_FILE + '?dg=' + Date.now()]
      ];
      var got = [];
      set('线路', '探测中…');
      list.forEach(function (it) {
        probe(it[0], it[1], function (n, txt) {
          got.push(txt);
          set('线路', got.join(' · ') + (got.length < list.length
          ? ' …' : ' <span style="color:#94a3b8">（单次探测，仅供参考）</span>'));
        });
      });
    }

    /* ---------- ⑥ 版本：确认访客测的是哪一版 ---------- */
    function readVersion() {
      var v = document.getElementById('site-version');
      set('版本', v ? (v.textContent || '').trim() : '未找到版本角标');
    }

    /* ---------- 面板 ---------- */
    function mount() {
      var d = document.createElement('div');
      d.style.cssText = 'position:fixed;top:64px;left:10px;z-index:2147483600;width:min(360px,calc(100vw - 20px));'
        + 'background:#fff;border:1px solid #99d6cc;border-radius:14px;padding:14px 16px;'
        + 'font:13px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1e293b;'
        + 'box-shadow:0 8px 28px rgba(0,0,0,.18)';
      d.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">'
        + '<b style="font-size:14px">网络诊断</b>'
        + '<button data-role=x style="border:none;background:#f1f5f9;color:#64748b;border-radius:8px;'
        + 'width:24px;height:24px;cursor:pointer;font-size:14px;line-height:1">×</button></div>'
        + '<div data-role="body" style="min-height:60px">采集中…</div>'
        + '<button data-role=c style="margin-top:10px;width:100%;padding:10px;background:#0F766E;color:#fff;'
        + 'border:none;border-radius:10px;font-size:14px;cursor:pointer">复制诊断结果</button>'
        + '<div style="margin-top:6px;font-size:11px;color:#94a3b8">把复制到的内容直接发给站长即可</div>';
      document.body.appendChild(d);
      el = d;

      d.querySelector('[data-role=x]').onclick = function () { d.parentNode && d.parentNode.removeChild(d); };
      d.querySelector('[data-role=c]').onclick = function () { copy(); };
      render();
    }

    /* ---------- 复制成纯文本 ---------- */
    function plain() {
      var order = ['文字', '图片', '音乐', '缓存', '线路', '版本'];
      var out = ['双休购诊断 · ' + new Date().toISOString().replace('T', ' ').slice(0, 16)];
      for (var i = 0; i < order.length; i++) {
        if (!rows[order[i]]) continue;
        out.push(order[i] + '：' + rows[order[i]].replace(/<[^>]+>/g, ''));
      }
      out.push('UA：' + navigator.userAgent.slice(0, 90));
      return out.join('\n');
    }
    function copy() {
      var txt = plain();
      var btn = el.querySelector('[data-role=c]');
      var ok = function () { btn.textContent = '已复制，粘贴发给站长'; };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(ok, function () { legacy(txt, ok); });
      } else legacy(txt, ok);
    }
    function legacy(txt, ok) {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); ok(); } catch (e) { }
      document.body.removeChild(ta);
    }

    /* ---------- LCP 观察（buffered 能拿到已经发生的那次）---------- */
    try {
      if ('PerformanceObserver' in window) {
        var po = new PerformanceObserver(function (l) {
          var e = l.getEntries();
          if (e.length) { window.__sxgDiagLcp = Math.round(e[e.length - 1].startTime); readNav(); }
        });
        po.observe({ type: 'largest-contentful-paint', buffered: true });
      }
    } catch (e) { }

    function boot() {
      if (!document.body) { setTimeout(boot, 120); return; }   // 脚本可能被排在 body 之前
      mount();
      readNav(); readCache(); readVersion(); readImages(); readAudio(); readRoutes();
      // 图片是陆续加载完的，过一会儿再补一次，让数字稳定
      setTimeout(readImages, 3000);
      // 导航计时与 LCP 都要等页面稳定才准，补读两次
      window.addEventListener('load', function () { setTimeout(readNav, 300); });
      setTimeout(readNav, 2500);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  } catch (e) { /* 诊断面板本身绝不能把页面带崩 */ }
})();
