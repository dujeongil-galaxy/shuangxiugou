/* ==========================================================================
   顶栏归位：右侧悬浮圆钮 + 底部导航胶囊 → 顶栏按钮区（2026-12-04 站长指令）
   --------------------------------------------------------------------------
   站长看图反馈：
     · 「这一圈按钮能像参考图那样扔上去吗？」——右侧提醒 / 视频 / 友情链接
       三枚圆钮，加底部「证据链公示 / 同类项目导航 / 成功案例 / 手气不错 /
       当前版本号 / TOP」胶囊串，桌面端全部搬到顶栏，与原有 6 枚并排。
     · 「按钮有点多，往左边拉一下？居左」——顶栏按钮区改为居左横排、
       自动换行，不再 justify-between 把按钮顶到最右（logo 后 immediate 跟随）。

   实现纪律（守住项目红线）：
     1) 只搬 DOM 节点、只注入一段补丁 <style>；**不改压缩 bundle**
        assets/index-YthXZ9eP.js，也不改 9 个源脚本里各自的 position:fixed。
        源脚本的 <style> 用 #id 选择器（特异性 1-0-0），本补丁统一用
        `header div[data-hdr-acts] > #id`（特异性 1-1-1 + 1-0-0）盖掉，
        并把旧按钮的 fixed/right/bottom/z-index 清成 static/auto。
     2) 幂等：迁移前记录每个节点的原始父节点 + 索引（homes），切回窄屏时
        原样还回；重复 sweep 不重复搬、不重复记 home。
     3) 断点双向：>640px 归位到顶栏；<=640px 完全不介入，仍由 fab-dock.js
        收编进 #sxg-fab-dock（手机端按钮全部丢右边的既定口径不变）。
        resize 跨断点时两个方向都还原，反复切换不乱序、不丢节点。
     4) 只处理确认存在的节点；顶栏还没被 React 渲染出来时重试，不抛错。
     5) 不改任何按钮的文字 / href / 事件监听（点击行为原样保留）。

   为什么不让源脚本直接生成在 header 里：
     这 9 枚按钮分属 remind-button.js / featured-douyin.js / bottom-button.js /
     top-button.js / nav-menu.js 五个独立文件，都 appendChild 到 body 且各自
     写死 fixed 栈位（bottom +96/154/... px）。逐个改文件要重算所有栈位、
     全站缓存号连锁 bump；用补丁层搬 DOM + 覆盖样式，改动收敛在一个新文件。
   ========================================================================== */
(function () {
  'use strict';

  var MQ = '(max-width: 640px)';
  var ACTS_SEL = 'header div[data-hdr-acts]';
  var STYLE_ID = 'sxg-header-float-migrate-style';
  var MARK = 'data-sxg-hdr-migrated';
  var BOOT_ID = 'data-sxg-hdr-float-migrated'; // 顶栏标记：供观测/验收判定归位是否生效

  /* 5 组顶层节点（导航串整组搬，里面 4 项 + 版本号随容器一起走）。
     GUESTS（Login / 匿名邮箱 / 分享）本就在顶栏，不在此列。 */
  var IDS = [
    'sxg-remind-btn',   // 提醒
    'sxg-video-btn',    // 视频
    'sxg-bottom-btn',   // 友情链接
    'sxg-top-btn',      // TOP
    'sxg-nav'           // 导航胶囊串（含 4 项 + 版本号）
  ];

  /* {el, parent, index}：只记一次，供窄屏还原 */
  var homes = [];

  function isNarrow() {
    if (window.matchMedia) return window.matchMedia(MQ).matches;
    return window.innerWidth <= 640;
  }

  function actsBox() {
    return document.querySelector(ACTS_SEL);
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

  /* 归位：把 5 组节点搬进顶栏按钮区。返回已归位节点数，0 表示 node 还没建好 */
  function moveIn(box) {
    var done = 0;
    for (var i = 0; i < IDS.length; i++) {
      var el = document.getElementById(IDS[i]);
      if (!el) continue;
      remember(el);
      if (el.parentNode !== box) box.appendChild(el);
      el.setAttribute(MARK, '1');
      done++;
    }
    document.documentElement.setAttribute(BOOT_ID, done === IDS.length ? 'ready' : 'partial');
    return done;
  }

  /* 还原：ids 对应节点回 body（挂 body 是它们源脚本的既定落点），
     按原索引插回，避免断点来回切把按钮顺序打乱。 */
  function moveOut() {
    homes.sort(function (a, b) { return a.index - b.index; });
    for (var i = 0; i < homes.length; i++) {
      var h = homes[i];
      if (!h.el || !h.el.parentNode) continue;
      /* 窄屏时 fab-dock 可能已把节点收编进容器：交给 fab-dock 管，
         本脚本只处理仍在顶栏里的节点，避免两边抢同一个节点。 */
      if (h.el.parentNode.id === 'sxg-fab-dock') {
        h.el.removeAttribute(MARK);
        continue;
      }
      if (h.el.parentNode !== document.body) {
        var ref = document.body.children[h.index] || null;
        if (ref === h.el) ref = h.el.nextSibling;
        document.body.insertBefore(h.el, ref);
      }
      h.el.removeAttribute(MARK);
    }
    document.documentElement.setAttribute(BOOT_ID, 'idle');
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      /* 顶栏整行：logo 后按钮区占满剩余宽度，居左 + 自动换行；
         高度自适应，按钮多时不挤成竖条。只在 >640px 生效，
         窄屏原 mobile-fixes.css 的换行/居左规则原样保留。 */
      '@media (min-width:641px){',
      '  header > div[class*="h-16"]{height:auto!important;min-height:64px;',
      '    flex-wrap:wrap!important;row-gap:6px;padding-top:8px;padding-bottom:8px}',
      '  ' + ACTS_SEL + '{flex:1 1 auto!important;justify-content:flex-start!important;',
      '    flex-wrap:wrap!important;align-items:center!important;gap:6px!important;width:auto!important}',

      /* 五组节点：清掉各自源脚本写死的 fixed / right / bottom / z-index，
         回到文档流，统一成顶栏胶囊的尺寸与基线。
         注意 bottom-button 的「近底部隐藏」类在顶栏里必须强制可见。 */
      '  ' + ACTS_SEL + ' > #sxg-remind-btn,',
      '  ' + ACTS_SEL + ' > #sxg-video-btn,',
      '  ' + ACTS_SEL + ' > #sxg-bottom-btn,',
      '  ' + ACTS_SEL + ' > #sxg-top-btn,',
      '  ' + ACTS_SEL + ' > #sxg-nav{',
      '    position:relative!important;right:auto!important;bottom:auto!important;',
      '    left:auto!important;top:auto!important;z-index:auto!important;',
      '    flex:0 0 auto!important}',
      '  ' + ACTS_SEL + ' > #sxg-bottom-btn.sxg-at-bottom{',
      '    opacity:1!important;visibility:visible!important;pointer-events:auto!important}',

      /* 圆钮还原成与顶栏一致的胶囊：等高 32px、内边距收敛、去掉悬浮阴影 */
      '  ' + ACTS_SEL + ' > #sxg-remind-btn,',
      '  ' + ACTS_SEL + ' > #sxg-video-btn,',
      '  ' + ACTS_SEL + ' > #sxg-bottom-btn{',
      '    height:32px!important;min-height:32px!important;min-width:0!important;',
      '    width:auto!important;padding:0 11px!important;border-radius:9px!important;',
      '    box-shadow:none!important;transform:none!important;',
      '    font-size:12px!important;letter-spacing:0!important}',
      '  ' + ACTS_SEL + ' > #sxg-remind-btn:hover,',
      '  ' + ACTS_SEL + ' > #sxg-video-btn:hover,',
      '  ' + ACTS_SEL + ' > #sxg-bottom-btn:hover{transform:none!important}',

      /* TOP 保持 32×32 圆角方块，文字不换行 */
      '  ' + ACTS_SEL + ' > #sxg-top-btn{',
      '    width:40px!important;height:32px!important;line-height:30px!important;',
      '    padding:0!important;border-radius:9px!important;box-shadow:none!important;',
      '    font-size:12px!important;white-space:nowrap!important}',

      /* 导航串：容器不再 fixed，面板恢复横向 flex；
         各胶囊去掉首尾圆角拼接、改成独立小胶囊（按钮多时可读）。 */
      '  ' + ACTS_SEL + ' > #sxg-nav{font-size:12px!important}',
      '  ' + ACTS_SEL + ' > #sxg-nav > #sxg-nav-panel{',
      '    display:flex!important;flex-direction:row!important;flex-wrap:wrap!important;',
      '    gap:6px!important;position:static!important}',
      '  ' + ACTS_SEL + ' > #sxg-nav .sxg-nav-item{',
      '    display:inline-flex!important;align-items:center!important;',
      '    height:32px!important;padding:0 10px!important;border:1px solid #d1d5db!important;',
      '    border-radius:9px!important;font-size:12px!important;white-space:nowrap!important;',
      '    background:#fff!important;color:#0F766E!important}',
      '  ' + ACTS_SEL + ' > #sxg-nav .sxg-nav-item:first-child,',
      '  ' + ACTS_SEL + ' > #sxg-nav a.sxg-nav-item:last-of-type{',
      '    border-radius:9px!important;border-right:1px solid #d1d5db!important}',
      '  ' + ACTS_SEL + ' > #sxg-nav .sxg-nav-ver{',
      '    margin-left:0!important;background:#f3f4f6!important;color:#6b7280!important;',
      '    border-radius:9px!important;pointer-events:none!important;cursor:default!important;',
      '    opacity:1!important;visibility:visible!important}',

      /* 暗色适配：深色下保持深色底 + 青字，与站内其他按钮同族 */
      '  @media (prefers-color-scheme:dark){',
      '    ' + ACTS_SEL + ' > #sxg-remind-btn,',
      '    ' + ACTS_SEL + ' > #sxg-video-btn,',
      '    ' + ACTS_SEL + ' > #sxg-bottom-btn,',
      '    ' + ACTS_SEL + ' > #sxg-top-btn,',
      '    ' + ACTS_SEL + ' > #sxg-nav .sxg-nav-item{',
      '      background:#1e2429!important;color:#5eead4!important;border-color:#3aa68c!important;',
      '      box-shadow:none!important}',
      '    ' + ACTS_SEL + ' > #sxg-nav .sxg-nav-ver{background:#111827!important;color:#9ca3af!important}',
      '  }',
      '}'
    ].join('');
    document.head.appendChild(st);
  }

  function sweep() {
    try {
      var box = actsBox();
      if (!box) return; // 顶栏还没渲染，下一轮再试
      if (!isNarrow()) {
        ensureStyle();
        moveIn(box);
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
  /* 顶栏 React 渲染 + 5 组按钮各自 DOMContentLoaded 建立，分批重试兜底 */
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

  window.SXGHeaderFloatMigrate = { sweep: sweep, homes: homes, IDS: IDS, MQ: MQ };
})();
