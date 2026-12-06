/* ==========================================================================
   header-logo-patch.js —— 顶栏 LOGO 换成 sxgo 购物袋图标（2026-12-07）
   --------------------------------------------------------------------------
   站长指令（2026-12-07）：「改一下LOGO」——给出新版绿色发光 sxgo 购物袋图标，
   对照截图是旧版「休」字方块 + 「双休购 · ShuangxiuGo」字标。

   实现纪律：
     1) 顶栏由压缩 bundle 的 React 渲染 —— 绝不改 bundle，只在渲染后用 DOM
        补丁替换图标方块；站点名字标保留，避免读者认不出是哪一站。
     2) 图标存 assets/sxg-logo.png（从站长给的截图精确裁出，201×201）。
     3) 幂等：打 data-sxg-logo-patch 标记；React 重渲染掉标记后由
        MutationObserver + 定时兜底重新贴上。
     4) 图片加载失败时恢复原来的「休」字方块，不留空白图标框。
   ========================================================================== */
(function () {
  'use strict';

  var MARK = 'data-sxg-logo-patch';
  var STYLE_ID = 'sxg-logo-patch-style';
  var IMG = './assets/sxg-logo.png?v=1';
  var OLD_CHAR = '休';

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '[' + MARK + ']{padding:0!important;overflow:hidden!important;',
      '  background:transparent!important;box-shadow:none!important;',
      '  border-radius:11px!important}',
      '[' + MARK + '] img{display:block;width:100%;height:100%;object-fit:cover;',
      '  border-radius:11px}'
    ].join('');
    document.head.appendChild(st);
  }

  /* 定位顶栏图标方块：bundle 渲染的 .w-10.h-10.rounded-xl，内容是「休」。
     用「类名 + 文字」双条件，单靠类名误伤其它 40px 圆角块的风险太大。 */
  function findMark() {
    var hs = document.querySelectorAll('header .w-10.h-10.rounded-xl');
    for (var i = 0; i < hs.length; i++) {
      var el = hs[i];
      if (!(el.textContent || '').trim()) continue;
      if ((el.textContent || '').trim() === OLD_CHAR) return el;
      if (el.getAttribute(MARK)) return el;
    }
    return null;
  }

  function patch() {
    var el = findMark();
    if (!el || el.getAttribute(MARK)) return false;
    ensureStyle();
    var oldChar = (el.textContent || '').trim();
    var img = document.createElement('img');
    img.src = IMG;
    img.alt = '双休购 logo';
    img.setAttribute('data-sxg-logo-img', '1');
    img.onerror = function () {
      if (img.parentNode) img.parentNode.removeChild(img);
      el.removeAttribute(MARK);
      el.textContent = oldChar;
    };
    el.textContent = '';
    el.appendChild(img);
    el.setAttribute(MARK, '1');
    return true;
  }

  function boot() {
    patch();
    var tries = 0;
    var obs = new MutationObserver(function () {
      patch();
      if (++tries > 80) obs.disconnect();
    });
    try { obs.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
    setTimeout(patch, 500);
    setTimeout(patch, 1500);
  }

  window.SXGHeaderLogoPatch = { patch: patch, findMark: findMark, IMG: IMG, MARK: MARK };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
