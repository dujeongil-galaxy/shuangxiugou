/* ==========================================================================
   首页右侧悬浮「视频」按钮 —— 直接跳转站内视频汇总页 video.html
   --------------------------------------------------------------------------
   2026-12-17 站长改口径：不再用弹窗列链接，改为按钮直接进 video.html。
   video.html 每条包含：抖音链接 + 文字备注 + URL 明文，失效条目留痕。
   旧版（弹窗版）历史与原因保留于此，勿重复踩坑：
   - 抖音 embed 页带 X-Frame-Options: SAMEORIGIN，纯静态站无法站内播放；
   - 不用 Tailwind 类，样式自带 <style>，选择器用 sxg- 前缀；
   - 幂等：已存在 #sxg-video-btn 直接返回；
   - 挂 body；栈位：≥1440px TOP(6)->⤓(56)->本钮(110,42)->提醒(160)->AI(210)；
     <1440px 本钮(48)->TOP(96)->⤓(154)->AI(210)->提醒(272)。
   ========================================================================== */
(function () {
  'use strict';

  var BTN_ID = 'sxg-video-btn';
  var STYLE_ID = 'sxg-video-btn-style';
  var PAGE = './video.html';

  function buildStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var s = document.createElement('style');
    s.id = STYLE_ID;
    s.textContent =
      '#' + BTN_ID + '{' +
        'position:fixed;right:14px;' +
        'bottom:calc(var(--sxg-bar-h, 0px) + 48px + env(safe-area-inset-bottom, 0px));' +
        'height:42px;min-width:46px;padding:0 10px;border-radius:21px;' +
        'display:flex;align-items:center;justify-content:center;gap:5px;' +
        'background:#ffffff;color:#0F766E;border:1.5px solid #0F766E;' +
        'font:700 13px/1 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;' +
        'letter-spacing:.04em;cursor:pointer;text-decoration:none;' +
        'box-shadow:0 6px 18px rgba(15,118,110,.22);z-index:9000;' +
        '-webkit-tap-highlight-color:transparent;' +
        'transition:background .2s ease,color .2s ease,border-color .2s ease,' +
          'box-shadow .2s ease,transform .2s ease;' +
      '}' +
      '#' + BTN_ID + '::before{' +
        'content:"";width:0;height:0;border-left:7px solid currentColor;' +
        'border-top:5px solid transparent;border-bottom:5px solid transparent;' +
      '}' +
      '#' + BTN_ID + ':hover{' +
        'background:linear-gradient(135deg,#0F766E,#0d9488);color:#fff;border-color:#0d9488;' +
        'box-shadow:0 10px 24px rgba(13,148,136,.36);transform:translateY(-2px)' +
      '}' +
      '#' + BTN_ID + ':active{transform:translateY(0) scale(.94)}' +
      '#' + BTN_ID + ':focus-visible{outline:2px solid #0F766E;outline-offset:3px}' +
      '@media (min-width:1440px){#' + BTN_ID + '{right:16px;bottom:110px}}' +
      '@media (prefers-color-scheme:dark){' +
        '#' + BTN_ID + '{background:#1e2429;color:#5eead4;border-color:#3aa68c;' +
          'box-shadow:0 6px 18px rgba(0,0,0,.42)}' +
        '#' + BTN_ID + ':hover{background:linear-gradient(135deg,#0d9488,#0F766E);' +
          'color:#fff;border-color:#0d9488}' +
      '}';
    document.head.appendChild(s);
  }

  function build() {
    if (document.getElementById(BTN_ID)) return;
    buildStyle();
    var a = document.createElement('a');
    a.id = BTN_ID;
    a.href = PAGE;
    a.setAttribute('aria-label', '站长推荐视频');
    a.title = '站长推荐 · 打工人视频';
    a.textContent = '视频';
    document.body.appendChild(a);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
})();
