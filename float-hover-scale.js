/* ==========================================================================
   右侧悬浮圆钮 · hover 渐变放大（2026-12-04 站长指令）
   --------------------------------------------------------------------------
   背景：
     顶栏归位（header-float-migrate.js）已撤销——四枚圆钮搬进顶栏观感拥挤，
     回到右侧悬浮原位，TOP 回到右下做「返回顶部」窗口。站长看过实图后要求：
       「默认小号，鼠标放上去就大号，渐变的那种。我说的是整个按钮，渐变式，
         判定方式为鼠标是否放上去。」
     即：四枚圆钮默认缩小显示，鼠标悬停时**整个按钮**平滑放大回原尺寸，
     过渡由 CSS :hover 判定（不是定时器、不是点击切换），TOP 仍在右下。

   实现纪律（守住项目红线）：
     1) 只注入一段 <style>，不动任何源脚本、不动压缩 bundle
        assets/index-YthXZ9eP.js、不改按钮的文字 / href / 事件。
     2) transform-origin 收在按钮自身中心，hover 放大时以自身为轴，不位移、
        不把相邻圆钮顶开（transform 不占布局流）。
     3) scale 只作用于「按钮视觉本体」，用 ID 选择器保证特异性盖过源脚本的
        transition；源脚本已有的 :hover 背景渐变 / translateY 保留叠加。
     4) 断点：只在桌面端（>640px）生效；窄屏按钮由 fab-dock.js 收编成右侧
        dock 宽条，本补丁完全不介入，避免把 dock 条目缩放得错位。
     5) 尊重 prefers-reduced-motion：系统要求减动效时不缩放，按钮维持原样。
     6) 幂等：重复执行不重复注入 <style>。

   为什么不用 JS：判定条件就是「鼠标是否放上去」，CSS :hover 是原生实现，
   没有定时器轮询、没有 mouseenter 监听器，键盘 :focus-visible 也复用同一
   放大效果（可访问性），性能与可靠性都优于 JS 方案。
   ========================================================================== */
(function () {
  'use strict';

  var STYLE_ID = 'sxg-float-hover-scale-style';
  var MARK = 'data-sxg-float-hover-scale';
  /* 四枚右侧悬浮圆钮：提醒 / 视频 / 友情链接 / TOP。
     导航串 #sxg-nav 是折叠胶囊（点开面板），不参与缩放。 */
  var IDS = [
    'sxg-remind-btn',
    'sxg-video-btn',
    'sxg-bottom-btn',
    'sxg-top-btn'
  ];
  var SMALL = 0.78; // 默认小号：缩到原尺寸的 78%
  var BIG = 1;      // hover 大号：回到原尺寸（源脚本定义的 46/44px）

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    var sel = IDS.map(function (id) { return '#' + id; }).join(',');
    var hov = IDS.map(function (id) { return '#' + id + ':hover'; }).join(',');
    var foc = IDS.map(function (id) { return '#' + id + ':focus-visible'; }).join(',');
    st.textContent = [
      '@media (min-width:641px){',
      '  ' + sel + '{',
      '    transform:scale(' + SMALL + ')!important;',
      '    transform-origin:center center!important;',
      '    transition:transform .26s cubic-bezier(.22,.9,.3,1.2),',
      '      background-color .2s ease,color .2s ease,border-color .2s ease,',
      '      box-shadow .2s ease,opacity .2s ease,visibility .2s ease!important;',
      '  }',
      '  ' + hov + ',',
      '  ' + foc + '{',
      '    transform:scale(' + BIG + ')!important;',
      '  }',
      '}',
      /* 减动效：不缩放、不过渡，按钮维持源脚本原尺寸 */
      '@media (min-width:641px) and (prefers-reduced-motion:reduce){',
      '  ' + sel + '{transform:none!important;transition:none!important}',
      '  ' + hov + ',',
      '  ' + foc + '{transform:none!important}',
      '}'
    ].join('');
    document.head.appendChild(st);
  }

  function mark() {
    try {
      document.documentElement.setAttribute(MARK, 'ready');
    } catch (e) {}
  }

  function boot() {
    try { ensureStyle(); } catch (e) {}
    mark();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
  /* 按钮由各源脚本在 DOMContentLoaded 里创建；样式按 ID 命中，脚本执行顺序
     不影响样式生效。这里仅兜底标记（幂等）。 */
  window.setTimeout(boot, 500);

  window.SXGFloatHoverScale = { boot: boot, ensureStyle: ensureStyle, IDS: IDS, SMALL: SMALL, BIG: BIG };
})();
