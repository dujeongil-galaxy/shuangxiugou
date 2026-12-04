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
     2026-12-04 站长追加：左下角绿色 AI 对话按钮（#sxg-ai-fab）并进同一竖列，
     位置固定在最上面（提醒按钮之上）；颜色是唯一例外，默认 / hover / 暗色
     一律锁死 #0F766E，不跟随其他按钮的 hover 变色与暗色换肤。TOP 仍留列底。
     窄屏依旧交 fab-dock 收编。
     同日复核：站长环境开了系统「减少动态效果」，旧兜底把 transform 一并关掉，
     结果 hover 只剩源脚本的颜色变化、尺寸纹丝不动——判为 bug。减动效现在只
     取消过渡动画，尺寸放大照常生效（瞬时到位），hover 必须真变大是硬需求。
     站长再追加：提醒 / 视频 / 友情链接三枚「鼠标放上去不要改变颜色，保持白色底框」——
     源脚本 hover 会从白底绿字翻成渐变绿底白字，这里连同 hover / 键盘聚焦 / 暗色
     模式一起锁死白底绿字绿框；尺寸放大照旧，AI 仍是固定绿色的唯一例外。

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
     5) 尊重 prefers-reduced-motion：系统要求减动效时只取消过渡动画，
        缩放本身保留——hover 变大是功能不是装饰，不能跟着动画一起被关掉。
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

  /* 6 组顶层节点：AI 对话（站长指定必须在提醒之上）/ 提醒 / 视频 / 友情链接 /
     导航串（含 4 项 + 版本号）/ TOP。GUESTS（Login / 匿名邮箱）本就在顶栏
     或由各自脚本安置，不在此列。数组顺序即竖列从上到下的顺序。 */
  var IDS = [
    'sxg-ai-fab',
    'sxg-remind-btn',
    'sxg-video-btn',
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
    var aiSel = S + ' > #sxg-ai-fab';
    var kidsArr = [
      aiSel,
      S + ' > #sxg-remind-btn',
      S + ' > #sxg-video-btn',
      S + ' > #sxg-bottom-btn',
      S + ' > #sxg-top-btn',
      S + ' > #sxg-nav'
    ];
    var kids = kidsArr.join(',');
    /* 颜色不随 hover / 暗色改动的按钮：AI（固定绿）+ 提醒 / 视频 / 友情链接（固定白底）。
       其余的 TOP 与导航项照旧用 hover 变色与暗色换肤。 */
    var whiteArr = [
      S + ' > #sxg-remind-btn',
      S + ' > #sxg-video-btn',
      S + ' > #sxg-bottom-btn'
    ];
    var whiteSel = whiteArr.join(',');
    var whiteHoverAll = [whiteSel, whiteSel + ':hover', whiteSel + ':focus-visible'].join(',');
    /* 暗色换肤名单剔除所有固定色按钮，否则夜间模式会把它们染成深底青字 */
    var kidsNoAi = kidsArr.filter(function (s) {
      return s !== aiSel && whiteArr.indexOf(s) < 0;
    }).join(',');
    var aiAll = [aiSel, aiSel + ':hover', aiSel + ':focus-visible'].join(',');
    var sizeTargets = [
      aiSel,
      S + ' > #sxg-remind-btn',
      S + ' > #sxg-video-btn',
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

      /* AI 按钮颜色唯一例外：默认 / hover / 键盘聚焦都锁死原绿色，
         盖掉源 ai-link.js 与其它按钮共用的 hover 变色、暗色换肤 */
      '  ' + aiAll + '{background:#0F766E!important;color:#fff!important;',
      '    border-color:#0F766E!important;',
      '    box-shadow:0 4px 14px rgba(15,118,110,.35)!important}',

      /* 提醒 / 视频 / 友情链接：hover / 聚焦 / 暗色一律白底绿字绿框，
         盖掉三份源脚本「hover 翻渐变绿底白字」的规则；只动配色，尺寸放大照旧 */
      '  ' + whiteHoverAll + '{background:#fff!important;color:#0F766E!important;',
      '    border-color:#0F766E!important;',
      '    box-shadow:0 6px 18px rgba(15,118,110,.22)!important}',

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

      /* 暗色适配：与站内其他按钮同族，但 AI 不在名单里（颜色固定） */
      '  @media (prefers-color-scheme:dark){',
      '    ' + kidsNoAi + '{background:#1e2429!important;color:#5eead4!important;',
      '      border-color:#3aa68c!important}',
      '    ' + S + ' .sxg-nav-ver{background:#111827!important;color:#9ca3af!important}',
      '    ' + aiAll + '{background:#0F766E!important;color:#fff!important;',
      '      border-color:#0F766E!important}',
      '    ' + whiteHoverAll + '{background:#fff!important;color:#0F766E!important;',
      '      border-color:#0F766E!important}',
      '  }',
      '}',

      /* 减动效：只取消过渡动画，尺寸放大照常生效（瞬时到位）。
         旧版在这里写 transform:none，系统开了减少动态效果就只剩 hover 颜色
         变化、按钮纹丝不动——功能被当成动画一起关了，站长复核判红。 */
      '@media (min-width:641px) and (prefers-reduced-motion:reduce){',
      '  ' + allSel + '{transition:none!important}',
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
