/* ==========================================================================
   双休购 · 图片懒加载（2026-12-14）
   --------------------------------------------------------------------------
   为什么需要：首页 122 个图片请求全部由主包在运行时用 createElement 生成
   （主包是压缩产物，创建点用变量调用，逐个改不现实），且 index.html 里一个
   静态 <img> 都没有。实测访客首访「图片中位 4.84s、65 张慢图」，而三条线路
   探针都只要 0.4–0.9s —— 慢在一次性并发拉 3–4MB，不在线路。

   做法：在 <body> 之后、主包执行之前加载本文件，用两条互补路径给图片打
   loading="lazy"：
     ① 钩住 HTMLImageElement 的 src / srcset 属性写入 —— 覆盖「先设 src 再插入」；
     ② MutationObserver 扫新插入节点 —— 覆盖 innerHTML 字符串注入与 setAttribute。
   浏览器对已在视口内的图片仍会立即加载，所以懒加载不会推迟首屏。

   逃生门（三选一，命中即不加 lazy）：
     · 元素已有 loading 属性（含显式 loading="eager"）
     · 元素带 data-eager
     · 元素 fetchpriority="high"
   ========================================================================== */
(function () {
  'use strict';
  if (window.__sxgImgLazy) return;
  window.__sxgImgLazy = true;

  function mark(img) {
    try {
      if (!img || img.tagName !== 'IMG') return;
      if (img.hasAttribute('loading')) return;
      if (img.hasAttribute('data-eager')) return;
      if (img.getAttribute('fetchpriority') === 'high') return;
      img.setAttribute('loading', 'lazy');
    } catch (e) { /* 属性写入失败就放弃这张，不影响页面 */ }
  }

  /* ① 拦 src / srcset 写入 */
  try {
    var proto = HTMLImageElement.prototype;
    ['src', 'srcset'].forEach(function (key) {
      var d = Object.getOwnPropertyDescriptor(proto, key);
      if (!d || !d.set) return;
      Object.defineProperty(proto, key, {
        get: d.get,
        set: function (v) { mark(this); d.set.call(this, v); },
        configurable: true,
      });
    });
  } catch (e) { }

  /* ② 扫新插入的 img（含 innerHTML 注入） */
  function scan(root) {
    try {
      if (!root || root.nodeType !== 1) return;
      if (root.tagName === 'IMG') mark(root);
      var list = root.querySelectorAll ? root.querySelectorAll('img:not([loading])') : [];
      for (var i = 0; i < list.length; i++) mark(list[i]);
    } catch (e) { }
  }

  var mo = null;
  try {
    if (typeof MutationObserver !== 'undefined') {
      mo = new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var added = records[i].addedNodes || [];
          for (var j = 0; j < added.length; j++) scan(added[j]);
        }
      });
    }
  } catch (e) { }

  function boot() {
    try { if (mo) mo.observe(document.documentElement, { childList: true, subtree: true }); } catch (e) { }
    scan(document);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
