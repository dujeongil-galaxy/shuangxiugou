/* notes-mobile-guard.js — 随笔页移动端硬拦截（2026-12-11 站长口径）
 *
 * 背景：站长决定随笔改为 Android APP 专用（FLAG_SECURE 才能真正禁止截屏）。
 * 网页版只允许 PC 桌面浏览器访问；手机 / 平板 / 鸿蒙设备一律拒绝，
 * 提示改用 Android APP。APP 内置版由 build-android-assets.mjs 生成，
 * 会注入 window.__SXG_NATIVE_APP__=true —— 本脚本见到该标记立即放行，
 * 所以 APP 内的 WebView 不受影响。
 *
 * 判据（只认 UA 标识串，不发任何网络请求）：
 *   - 鸿蒙 / 华为 / 荣耀：HarmonyOS / OpenHarmony / Ark / ArkTS / HUAWEI / Honor
 *   - 移动端：Android / iPhone / iPad / iPod / Mobile / Windows Phone / BlackBerry
 *   - PC 桌面（含 Mac / Windows / Linux 桌面）放行
 *   - APP 内嵌标记 __SXG_NATIVE_APP__ 放行
 *
 * 同步 <head> 引入（无 defer/async）：命中即在正文解析前给 <html> 打标 +
 * 注入样式隐藏正文，杜绝「先闪现再拦」。
 */
(function () {
  'use strict';
  try {
    // APP 内置版放行
    if (window.__SXG_NATIVE_APP__ === true) return;

    var ua = navigator.userAgent || '';
    var mobileRe = /Android|iPhone|iPad|iPod|Mobile|Windows Phone|IEMobile|BlackBerry|Opera Mini/i;
    var harmonyRe = /HarmonyOS|OpenHarmony|ArkTS|\bArk\b|HUAWEI|Honor/i;
    var isDenied = mobileRe.test(ua) || harmonyRe.test(ua);
    if (!isDenied) return;

    var root = document.documentElement;
    if (root.getAttribute('data-sxg-mobile-deny')) return;
    root.setAttribute('data-sxg-mobile-deny', '1');

    var css = document.createElement('style');
    css.setAttribute('data-sxg-mobile-deny', 'css');
    css.textContent = [
      'html[data-sxg-mobile-deny],html[data-sxg-mobile-deny] body{overflow:hidden!important;background:#eef7f2!important}',
      'html[data-sxg-mobile-deny] body > *{display:none!important}'
    ].join('');
    (document.head || root).appendChild(css);

    function mount() {
      if (document.getElementById('sxg-mobile-deny')) return;
      var box = document.createElement('div');
      box.id = 'sxg-mobile-deny';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;'
        + 'align-items:center;justify-content:center;padding:2rem;box-sizing:border-box;'
        + 'background:#eef7f2;color:#134e4a;font-family:system-ui,sans-serif;line-height:1.7';
      var card = document.createElement('div');
      card.style.cssText = 'max-width:32rem;background:#fff;border:1px solid #c7e8e0;'
        + 'border-radius:12px;padding:1.6rem 1.4rem;box-shadow:0 8px 30px rgba(15,118,110,.12)';
      var h = document.createElement('h2');
      h.textContent = '请使用 Android APP 阅读';
      h.style.cssText = 'margin:0 0 .8rem;font-size:1.15rem;color:#0f766e';
      var p = document.createElement('p');
      p.textContent = '这篇随笔只在 Android APP 内提供，APP 使用系统级防护禁止截屏与录屏。'
        + '手机 / 平板 / 鸿蒙设备的网页版已关闭；如需在电脑上阅读，请用桌面版 Chrome / Edge / Firefox。';
      p.style.cssText = 'margin:.4rem 0 0;font-size:.95rem;color:#4b5563';
      card.appendChild(h);
      card.appendChild(p);
      box.appendChild(card);
      (document.body || root).appendChild(box);
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mount, { once: true });
    } else {
      mount();
    }
  } catch (e) {
    /* 任何异常静默放行，绝不拖垮锁屏页本身 */
  }
})();
