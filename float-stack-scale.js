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
     位置固定在最上面（提醒按钮之上）；颜色是唯一例外——默认 / hover / 暗色
     一律锁死同一亮绿，不跟随其他按钮的 hover 变色与暗色换肤。TOP 仍留列底。
     窄屏依旧交 fab-dock 收编。
     同日复核：站长环境开了系统「减少动态效果」，旧兜底把 transform 一并关掉，
     结果 hover 只剩源脚本的颜色变化、尺寸纹丝不动——判为 bug。减动效现在只
     取消过渡动画，尺寸放大照常生效（瞬时到位），hover 必须真变大是硬需求。
     同日站长追加配色：每颗按钮一个色，从上到下走「绿 → 蓝 → 紫」，色差拉开、
     一律用 500 亮色阶不用深色；AI 仍是固定色的唯一例外，只把深青绿换成亮绿
     当渐变起点，固定不变色的语义不动。hover / 键盘聚焦 / 暗色只放大不变色。

   2026-12-30 站长重排右侧竖列按钮顺序（与手机端完全同口径）；
  2027-01-01 站长追加「华为做过的恶」（huawei-report.js 创建，红 #EF4444）：
     AI → 劳动维权 → 评级政策 → 证据链公示 → 成功案例 → 视频 → 同类项目导航 →
     给用户的一封信 → 手气不错 → 收藏本站 → 友情链接 → 华为做过的恶 → TOP（版本号仍垫最末）。
     为让四项导航穿插进顺序，把它们从 #sxg-nav-panel 提升到竖列一级；
     样式、尺寸、缩放、配色与点击行为全部沿用原 .sxg-nav-item 规则不变。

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

  /* 14 组顶层节点（2026-12-30 站长重排 + 2027-01-01 站长追加「华为做过的恶」）：
     AI / 劳动维权 / 评级政策 / 证据链公示 / 成功案例 / 视频 / 同类项目导航 /
     给用户的一封信 / 手气不错 / 收藏本站 / 友情链接 / 华为做过的恶 / TOP / 最近更新日期。
     原先包在 #sxg-nav 面板里的四项导航（证据链公示 / 同类项目导航 / 成功案例 /
     手气不错）与版本号提升为竖列一级节点，才能与手机 dock 按同一顺序穿插；
     外观、尺寸、配色、缩放与点击行为全部沿用原有 .sxg-nav-item 规则，一个字不改。
     数组顺序即竖列从上到下的顺序；版本号不是按钮、两端都垫最末。
     GUESTS（Login / 匿名邮箱）本就在顶栏或由各自脚本安置，不在此列。 */
  var IDS = [
    'sxg-ai-fab',
    'sxg-labor-rights-btn',
    'sxg-rating-policy-btn',
    'sxg-nav-evidence',
    'sxg-nav-stories',
    'sxg-video-btn',
    'sxg-nav-projects',
    'sxg-remind-btn',
    'sxg-nav-notes',
    'sxg-favorite-btn',
    'sxg-bottom-btn',
    'sxg-huawei-btn',
    'sxg-top-btn',
    'sxg-nav-ver'
  ];

  var BASE = 1.06;  // 默认稍大（源脚本原尺寸 46/44px 基础上放大 6%）
  var HOVER = 1.22; // 悬停再放大（整个按钮一起放大到 122%）

  /* 竖列渐变配色（2026-12-04 站长二次指令）：站长嫌原 emerald→teal→green
     同色系「别扭」，改走「绿 → 蓝 → 紫」三色族、色差拉开，一律 500 亮色阶、
     不用深色（白字都清晰）。AI 仍是固定色例外：亮绿当渐变起点，不随 hover /
     暗色变。版本号非按钮，保持灰。 */
  var RAINBOW = [
    '#10B981', // 0 AI          固定亮绿 emerald-500（例外，不随 hover/暗色变）
    '#22C55E', // 1 提醒        green-500 绿
    '#14B8A6', // 2 视频        teal-500 青绿
    '#06B6D4', // 3 友情链接    cyan-500 青
    '#3B82F6', // 4 证据链公示  blue-500 蓝
    '#6366F1', // 5 同类项目导航 indigo-500 靛蓝
    '#8B5CF6', // 6 成功案例    violet-500 紫
    '#A855F7', // 7 手气不错    purple-500 亮紫
    '#D946EF', // 8 TOP         fuchsia-500 品红收尾
    '#F59E0B', // 9 收藏本站    amber-500 琥珀（2026-12-07，与紫族区分）
    '#34D399', // 10 劳动维权   emerald-400 亮绿（2026-12-20，追加末尾保持 0-9 索引不变）
    '#0EA5E9', // 11 评级政策   sky-500 亮天蓝（2026-12-24，追加末尾保持 0-10 索引不变）
    '#EF4444'  // 12 华为做过的恶 red-500 亮红（2027-01-01 站长指令，愤怒控责用红色，色板此前无红）
  ];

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

  /* 归位：把清单中的节点按 IDS 顺序搬进右侧竖列容器。返回已归位数，0 表示节点还没建好。 */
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
      /* 版本号原本在导航面板里，不能一律还给 body；其余顶层节点原 parent 就是 body。
         按 remember() 记下的 parent + index 还原，切窄屏后 fab-dock 才能再提升它。 */
      var parent = h.parent && document.documentElement.contains(h.parent) ? h.parent : document.body;
      var ref = parent.children[h.index] || null;
      if (ref === h.el) ref = h.el.nextSibling;
      parent.insertBefore(h.el, ref);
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
      S + ' > #sxg-labor-rights-btn',
      S + ' > #sxg-rating-policy-btn',
      S + ' > #sxg-video-btn',
      S + ' > #sxg-bottom-btn',
      S + ' > #sxg-huawei-btn',
      S + ' > #sxg-top-btn',
      S + ' > #sxg-nav',
      S + ' > #sxg-favorite-btn'
    ];
    var kids = kidsArr.join(',');
    /* 渐变配色（2026-12-04 站长二次指令）：每颗按钮一种色，从上到下 绿→蓝→紫
       过渡、全 500 亮色阶不用深色；AI 仍是固定亮绿例外。hover / 键盘聚焦 / 暗色
       一律保持各自颜色，只放大不变色。版本号非按钮，继续用灰底。
       gradCss 放在样式表最后，盖过暗色块的深底换肤。 */
    var gradPairs = [
      [S + ' > #sxg-remind-btn', RAINBOW[1]],
      [S + ' > #sxg-labor-rights-btn', RAINBOW[10]],
      [S + ' > #sxg-rating-policy-btn', RAINBOW[11]],
      [S + ' > #sxg-video-btn', RAINBOW[2]],
      [S + ' > #sxg-bottom-btn', RAINBOW[3]],
      [S + ' #sxg-nav-evidence', RAINBOW[4]],
      [S + ' #sxg-nav-projects', RAINBOW[5]],
      [S + ' #sxg-nav-stories', RAINBOW[6]],
      [S + ' #sxg-nav-notes', RAINBOW[7]],
      [S + ' > #sxg-top-btn', RAINBOW[8]],
      [S + ' > #sxg-favorite-btn', RAINBOW[9]],
      [S + ' > #sxg-huawei-btn', RAINBOW[12]]
    ];
    var gradCss = '';
    gradPairs.forEach(function (pair) {
      var sel = pair[0], c = pair[1];
      var all = [sel, sel + ':hover', sel + ':focus-visible'].join(',');
      gradCss += '  ' + all + '{background:' + c + '!important;color:#fff!important;'
        + 'border-color:' + c + '!important;'
        + 'box-shadow:0 6px 18px ' + c + '55!important}';
    });
    /* 暗色换肤名单剔除 AI（其余按钮由末尾 gradCss 统一锁各自渐变色） */
    var kidsNoAi = kidsArr.filter(function (s) {
      return s !== aiSel;
    }).join(',');
    var aiAll = [aiSel, aiSel + ':hover', aiSel + ':focus-visible'].join(',');
    var sizeTargets = [
      aiSel,
      S + ' > #sxg-remind-btn',
      S + ' > #sxg-labor-rights-btn',
      S + ' > #sxg-rating-policy-btn',
      S + ' > #sxg-video-btn',
      S + ' > #sxg-bottom-btn',
      S + ' > #sxg-huawei-btn',
      S + ' > #sxg-top-btn',
      S + ' .sxg-nav-item',
      S + ' > #sxg-favorite-btn'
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
      '  ' + aiAll + '{background:#10B981!important;color:#fff!important;',
      '    border-color:#10B981!important;',
      '    box-shadow:0 4px 14px rgba(16,185,129,.35)!important}',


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
      '    height:40px!important;padding:0 15px!important;border:1.5px solid #10B981!important;',
      '    border-radius:20px!important;font-size:13px!important;white-space:nowrap!important;',
      '    background:#fff!important;color:#10B981!important;',
      '    box-shadow:0 6px 18px rgba(16,185,129,.22)!important}',
      '  ' + S + ' .sxg-nav-item:first-child,',
      '  ' + S + ' a.sxg-nav-item:last-of-type{border-radius:20px!important;',
      '    border-right:1.5px solid #10B981!important}',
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
      '    ' + aiAll + '{background:#10B981!important;color:#fff!important;',
      '      border-color:#10B981!important}',
      '  }',
      /* 渐变配色放最后：默认 / hover / 聚焦 / 暗色都锁各自颜色，盖掉上面暗色深底换肤 */
      '  ' + gradCss,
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
    BASE: BASE, HOVER: HOVER, RAINBOW: RAINBOW
  };
})();
