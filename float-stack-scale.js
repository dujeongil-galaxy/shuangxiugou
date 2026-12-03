/* ==========================================================================
   右侧悬浮按钮 · 整合成一条竖列 + 默认稍大 / hover 再放大（2026-12-04 站长指令）
   --------------------------------------------------------------------------
   背景（迭代链）：
     先做「顶栏归位」（header-float-migrate.js）——站长看图后撤销；
     再做「四枚圆钮默认小号 hover 回原尺寸」（float-hover-scale.js）——
     站长再次看图纠正：
       · 底部那一圈横向胶囊也要一起竖过来，右侧成一整列；
       · 「不只是渐变，是按钮会放大」——要的是尺寸真的变大；
       · 「按钮稍微大点，放上去再大」——默认就比原来稍大，悬停再放更大。
     本补丁取代 float-hover-scale.js（后者停挂但文件保留可复用）。
     2026-12-04 站长追加：左下角绿色 AI 对话按钮（#sxg-ai-fab）也并进同一竖列，
     夹在视频与友情链接之间；TOP 仍留在列底。窄屏依旧交 fab-dock 收编。

   实现纪律（守住项目红线）：
     1) 只搬 DOM + 只注入一段 <style>；不改压缩 bundle、不改 5 个源脚本
        各自的 position:fixed 栈位、不改按钮文字 / href / 事件。
     2) 源脚本用 #id（特异性 1-0-0），本补丁一律用
        #sxg-float-stack > #id（特异性 2-0-0 起）盖掉 fixed / right / bottom。
     3) 尺寸变化用 transform:scale：默认 1.06（稍大）、hover 1.22（再放大），
        transform-origin:right center 让放大朝左扩、右边缘不越屏；
        scale 不占布局流，hover 放大不顶开相邻按钮。
     4) 断点：只在桌面端（>640px）生效；窄屏按钮由 fab-dock.js 收编成右侧
        dock 宽条，本补丁完全不介入；resize 跨断点双向还原、按原索引归位。
     5) 尊重 prefers-reduced-motion：系统要求减动效时不缩放、不过渡。
     6) 幂等：容器只建一次、样式只注入一次；导航串整组搬（4 项 + 版本号
        随容器一起走），近底部隐藏类在竖列里强制可见。
   ========================================================================== */
(function () {
  'use strict';

  var MQ = '(max-width: 640px)';
  var STACK_ID = 'sxg-float-stack';
  var STYLE_ID = 'sxg-float-stack-style';
  var MARK = 'data-sxg-float-stack';
  var BOOT_ID = 'data-sxg-float-stack-ready';

  /* 6 组顶层节点：提醒 / 视频 / AI 对话 / 友情链接 / 导航串（含 4 项 + 版本号）/ TOP。
     GUESTS（Login / 匿名邮箱）本就在顶栏或由各自脚本安置，不在此列。 */
  var IDS = [
    'sxg-remind-btn',
    'sxg-video-btn',
    'sxg-ai-fab',
    'sxg-bottom-btn',
    'sxg-nav',
    'sxg-top-btn'
  ];

  var BASE = 1.06;  // 默认稍大（源脚本原尺寸 46/44px 基础上放大 6%）
  var HOVER = 1.22; // 悬停再放大（整个按钮一起放大到 122%）

  var homes = [];

  function isNarrow() {
    if (window.matchMedia) return window.matchMedia(MQ).matches;
    return window.innerWidth <= 640;
  }

  function remember(el) {
    for (var i = 0; i < homes.length; i++) {
      if (homes[i].el === el) return;
    }
    homes.push({
      el: el,
      parent: el.parentNode,
      index: Array.prototype.indexOf.call(el.parentNode ? el.parentNode.children : [], el)
    });
  }

  function getStack() {
    var el = document.getElementById(STACK_ID);
    if (el) return el;
    el = document.createElement('div');
    el.id = STACK_ID;
    document.body.appendChild(el);
    return el;
  }

  /* 归位：把 6 组节点搬进右侧竖列容器。返回已归位数，0 表示节点还没建好。 */
  function moveIn() {
    var stack = getStack();
    var done = 0;
    for (var i = 0; i < IDS.length; i++) {
      var el = document.getElementById(IDS[i]);
      if (!el) continue;
      remember(el);
      if (el.parentNode !== stack) stack.appendChild(el);
      el.setAttribute(MARK, '1');
      done++;
    }
    document.documentElement.setAttribute(BOOT_ID, done === IDS.length ? 'ready' : 'partial');
    return done;
  }

  /* 还原：节点回 body，按原索引插回，避免断点来回切把顺序打乱。
     窄屏若 fab-dock 已收编则交给它，本补丁只处理仍在竖列里的节点。 */
  function moveOut() {
    homes.sort(function (a, b) { return a.index - b.index; });
    for (var i = 0; i < homes.length; i++) {
      var h = homes[i];
      if (!h.el || !h.el.parentNode) continue;
      if (h.el.parentNode.id === 'sxg-fab-dock') {
        h.el.removeAttribute(MARK);
        continue;
      }
      if (h.el.parentNode.id !== STACK_ID) continue;
      var ref = document.body.children[h.index] || null;
      if (ref === h.el) ref = h.el.nextSibling;
      document.body.insertBefore(h.el, ref);
      h.el.removeAttribute(MARK);
    }
    document.documentElement.setAttribute(BOOT_ID, 'idle');
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    var S = '#' + STACK_ID;
    var kids = [
      S + ' > #sxg-remind-btn',
      S + ' > #sxg-video-btn',
      S + ' > #sxg-ai-fab',
      S + ' > #sxg-bottom-btn',
      S + ' > #sxg-top-btn',
      S + ' > #sxg-nav'
    ].join(',');
    var sizeTargets = [
      S + ' > #sxg-remind-btn',
      S + ' > #sxg-video-btn',
      S + ' > #sxg-ai-fab',
      S + ' > #sxg-bottom-btn',
      S + ' > #sxg-top-btn',
      S + ' .sxg-nav-item'
    ];
    var hoverSel = sizeTargets.map(function (s) { return s + ':hover'; }).join(',');
    var focusSel = sizeTargets.map(function (s) { return s + ':focus-visible'; }).join(',');
    var allSel = sizeTargets.join(',');

    st.textContent = [
      '@media (min-width:641px){',
      /* 竖列容器：右侧固定，底距让开吸底条；靠右对齐、纵向等距 */
      '  ' + S + '{position:fixed;right:14px;',
      '    bottom:calc(var(--sxg-bar-h, 0px) + 14px + env(safe-area-inset-bottom, 0px));',
      '    z-index:9000;display:flex;flex-direction:column;align-items:flex-end;gap:8px}',

      /* 清掉源脚本写死的 fixed 栈位，回到竖列的文档流 */
      '  ' + kids + '{position:relative!important;right:auto!important;',
      '    bottom:auto!important;left:auto!important;top:auto!important;',
      '    z-index:auto!important;margin:0!important;flex:0 0 auto}',

      /* 默认稍大 + hover 再放大：整个按钮一起缩放，右边缘固定不越屏 */
      '  ' + allSel + '{transform:scale(' + BASE + ')!important;',
      '    transform-origin:right center!important;',
      '    transition:transform .24s cubic-bezier(.22,.9,.3,1.2),',
      '      background-color .2s ease,color .2s ease,border-color .2s ease,',
      '      box-shadow .2s ease,opacity .2s ease,visibility .2s ease!important}',
      '  ' + hoverSel + ',',
      '  ' + focusSel + '{transform:scale(' + HOVER + ')!important}',

      /* 导航串：面板从横排改竖排，项独立成胶囊（去掉首尾拼接圆角） */
      '  ' + S + ' > #sxg-nav > #sxg-nav-panel{display:flex!important;',
      '    flex-direction:column!important;align-items:flex-end!important;',
      '    gap:8px!important;position:static!important}',
      '  ' + S + ' .sxg-nav-item{display:inline-flex!important;align-items:center!important;',
      '    height:40px!important;padding:0 15px!important;border:1.5px solid #0F766E!important;',
      '    border-radius:20px!important;font-size:13px!important;white-space:nowrap!important;',
      '    background:#fff!important;color:#0F766E!important;',
      '    box-shadow:0 6px 18px rgba(15,118,110,.22)!important}',
      '  ' + S + ' .sxg-nav-item:first-child,',
      '  ' + S + ' a.sxg-nav-item:last-of-type{border-radius:20px!important;',
      '    border-right:1.5px solid #0F766E!important}',
      '  ' + S + ' .sxg-nav-ver{margin-left:0!important;background:#f3f4f6!important;',
      '    color:#6b7280!important;pointer-events:none!important;cursor:default!important}',

      /* 近底部隐藏类在竖列里强制可见（滑到底时仍可点「友情链接」） */
      '  ' + S + ' > #sxg-bottom-btn.sxg-at-bottom{opacity:1!important;',
      '    visibility:visible!important;pointer-events:auto!important}',

      /* 暗色适配：与站内其他按钮同族 */
      '  @media (prefers-color-scheme:dark){',
      '    ' + kids + '{background:#1e2429!important;color:#5eead4!important;',
      '      border-color:#3aa68c!important}',
      '    ' + S + ' .sxg-nav-ver{background:#111827!important;color:#9ca3af!important}',
      '  }',
      '}',

      /* 减动效：不缩放、不过渡，按钮维持源脚本原尺寸 */
      '@media (min-width:641px) and (prefers-reduced-motion:reduce){',
      '  ' + allSel + '{transform:none!important;transition:none!important}',
      '  ' + hoverSel + ',' + focusSel + '{transform:none!important}',
      '}'
    ].join('');
    document.head.appendChild(st);
  }

  function sweep() {
    try {
      if (!isNarrow()) {
        ensureStyle();
        moveIn();
      } else {
        moveOut();
      }
    } catch (e) { /* 补丁层不许因宿主状态异常抛错 */ }
  }

  window.addEventListener('resize', sweep);
  var mq = window.matchMedia ? window.matchMedia(MQ) : null;
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', sweep);
    else if (mq.addListener) mq.addListener(sweep);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sweep);
  } else {
    sweep();
  }
  /* 源脚本分批建节点，兜底重试；MutationObserver 覆盖 React 后插入 */
  window.setTimeout(sweep, 500);
  window.setTimeout(sweep, 1200);
  window.setTimeout(sweep, 2500);
  if (window.MutationObserver) {
    var tries = 0;
    var obs = new MutationObserver(function () {
      sweep();
      if (++tries > 80) obs.disconnect();
    });
    try { obs.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }

  window.SXGFloatStack = {
    sweep: sweep, homes: homes, IDS: IDS, STACK_ID: STACK_ID,
    BASE: BASE, HOVER: HOVER
  };
})();
