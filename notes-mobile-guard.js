/* notes-mobile-guard.js — 随笔网页版总闸（2026-12-11 站长口径）
 *
 * 新规：网页端拦不住系统级截图，随笔正文改为 Android APP 专用。
 * 网页版不再提供密码框与正文，整页只显示「APP 专用、不公开下载」提示；
 * 绝不提供 APK 下载按钮或链接（站长铁律：未经当次明确同意不得公开 .apk）。
 *
 * 放行例外（只有两种）：
 *   ① APP 内置版：build-android-assets.mjs 注入 window.__SXG_NATIVE_APP__=true，
 *      本脚本见到立即 return，APP 内走密码框 + Star/MBTI 授权申请。
 *   ② 站长隐藏入口：URL 带 ?owner=SXG-OWNER-9ACD02DB90E9 时放行密码框，
 *      供站长自己在电脑上解锁读原文。key 不写进任何公开文档。
 *
 * 其余一切访问（PC / 手机 / 鸿蒙 / 微信 QQ）一律显示引导页，不发网络请求。
 * 同步 <head> 引入（无 defer/async）：命中即在正文解析前给 <html> 打标并注入
 * 样式隐藏正文，杜绝「先闪现再拦」。
 */
(function () {
  'use strict';
  try {
    // ① APP 内置版放行
    if (window.__SXG_NATIVE_APP__ === true) return;

    // ② 站长隐藏入口：URL 参数精确匹配，放行原密码框
    var OWNER_KEY = 'SXG-OWNER-9ACD02DB90E9';
    var params = new URLSearchParams(window.location.search);
    if (params.get('owner') === OWNER_KEY) return;

    // 其余访问：整页下载引导
    var root = document.documentElement;
    if (root.getAttribute('data-sxg-app-gate')) return;
    root.setAttribute('data-sxg-app-gate', '1');

    var css = document.createElement('style');
    css.setAttribute('data-sxg-app-gate', 'css');
    css.textContent = [
      'html[data-sxg-app-gate],html[data-sxg-app-gate] body{overflow:hidden!important;background:#eef7f2!important}',
      'html[data-sxg-app-gate] body > *{display:none!important}',
      '#sxg-app-gate{display:flex!important}'
    ].join('');
    (document.head || root).appendChild(css);

    function mount() {
      if (document.getElementById('sxg-app-gate')) return;
      var box = document.createElement('div');
      box.id = 'sxg-app-gate';
      box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;'
        + 'align-items:center;justify-content:center;padding:1.5rem;box-sizing:border-box;'
        + 'background:#eef7f2;color:#134e4a;font-family:system-ui,-apple-system,sans-serif;line-height:1.75';
      var card = document.createElement('div');
      card.style.cssText = 'max-width:34rem;background:#fff;border:1px solid #c7e8e0;'
        + 'border-radius:14px;padding:2rem 1.6rem;box-shadow:0 8px 30px rgba(15,118,110,.12);text-align:center';
      var badge = document.createElement('div');
      badge.textContent = 'ANDROID APP ONLY';
      badge.style.cssText = 'display:inline-block;font-size:.72rem;letter-spacing:.12em;color:#0f766e;'
        + 'border:1px solid #99d6cc;border-radius:999px;padding:.2rem .7rem;margin-bottom:1rem';
      var h = document.createElement('h1');
      h.textContent = 'JJGO · 站长随笔阅读器';
      h.style.cssText = 'margin:0 0 .9rem;font-size:1.3rem;color:#0f766e;font-weight:600';
      var p1 = document.createElement('p');
      p1.textContent = '网页端无法真正禁止截图与 OCR，这份随笔已改为 Android APP 专用。'
        + 'APP 使用系统级防护（FLAG_SECURE）禁止截屏与录屏。';
      p1.style.cssText = 'margin:.3rem 0 1rem;font-size:.95rem;color:#4b5563';
      var p2 = document.createElement('p');
      p2.textContent = '本页为 Android APP 专用，不提供网页正文，也不公开提供安装包。';
      p2.style.cssText = 'margin:.3rem 0 .6rem;font-size:.9rem;color:#6b7280';
      var p3 = document.createElement('p');
      p3.textContent = '如需阅读，请向站长索取 APP；在 APP 内用 GitHub 登录并申请授权：Star 满 7 天 + MBTI 全屏截图，审核通过即可阅读。';
      p3.style.cssText = 'margin:.3rem 0 1.4rem;font-size:.9rem;color:#6b7280';
      var note = document.createElement('p');
      note.textContent = '仅支持 Android；iOS / 鸿蒙 / 模拟器不提供。';
      note.style.cssText = 'margin:1.2rem 0 0;font-size:.8rem;color:#9ca3af';
      card.appendChild(badge);
      card.appendChild(h);
      card.appendChild(p1);
      var upd = document.createElement('p');
      upd.textContent = '进度说明：随笔正在收尾打磨，接下来休整一周，12 月 22 日起恢复开发，年内一定开放。';
      upd.style.cssText = 'margin:.2rem 0 .8rem;font-size:.88rem;color:#0f766e;font-weight:600';
      card.appendChild(upd);
      card.appendChild(p2);
      card.appendChild(p3);
      card.appendChild(note);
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
