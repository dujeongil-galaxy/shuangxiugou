/* ==========================================================================
   mobile-fab-ball.js —— 手机端悬浮球（iPhone AssistiveTouch 式：点球才弹菜单）
   --------------------------------------------------------------------------
   2026-12-04 站长指令：手机端参考 iPhone 悬浮球，默认只显示一颗球，点一下
   才弹出菜单，菜单由助手设计。先本地预览，不推送。

   实现纪律（守住项目红线）：
     1) 只建一颗球 + 一层遮罩 + 注入一段 <style>；不改 fab-dock.js 的收编/
        还原逻辑、不改 mobile-fixes.css 的 order、不动压缩 bundle。
     2) 菜单本体直接复用 #sxg-fab-dock 里现成的按钮——href、点击行为、事件
        一个不改；本补丁只控制它的显隐、把它排成卡片、点项后自动收起。
     3) 只在 ≤640px 生效；切回桌面移除球与遮罩，dock 由 fab-dock.js 还原，
        再交给 float-stack-scale.js 搬进右侧竖列。
     4) 收起态用 visibility + opacity（不用 display:none），保留 fab-dock.js
        的 --sxg-dock-h / --sxg-dock-top 计算不受影响。
     5) 四种收起方式：再点球 / 点遮罩 / 点菜单项 / Esc；幂等可重入。
     6) 2026-12-04 站长追加：顶部 / 到底从菜单移除，折叠态球体上下各一颗独立圆钮
        （↑ 顶部在上、↓ 到底在下），点击触发原生按钮 click() 沿用滚动逻辑；展开时隐藏。
   ========================================================================== */
(function () {
  'use strict';

  var MQ = '(max-width: 640px)';
  var STYLE_ID = 'sxg-fab-ball-style';
  var BALL_ID = 'sxg-fab-ball';
  var VEIL_ID = 'sxg-fab-veil';
  var DOCK_ID = 'sxg-fab-dock';
  /* 2026-12-04 站长追加：顶部 / 到底从展开菜单里移除，改成折叠态球体上下各一颗
     独立小圆钮（↑ 顶部在上、↓ 到底在下）。代理钮点击时触发原生按钮的 click()，
     滚动行为完全沿用源脚本，不改 top-button.js / bottom-button.js。 */
  var TOP_PROXY_ID = 'sxg-fab-top-proxy';
  var BOTTOM_PROXY_ID = 'sxg-fab-bottom-proxy';
  /* 2026-12-11 站长指出：手机展开菜单里没有「友情链接」这个具名入口。
     原「到底」钮确实能跳 #friend-links，但 2026-12-04 改版后只以球下方的
     「↓」小圆钮出现，菜单里找不到名字。这里补一枚**菜单专用**入口：
     复用原生 sxg-bottom-btn 的 click()，滚动/近底部隐藏逻辑一行都不动；
     原生钮仍按旧规则留在菜单外（不回潮），桌面端本项彻底隐藏。 */
  var FRIEND_ITEM_ID = 'sxg-fab-friendlinks';
  var OPEN_ATTR = 'data-sxg-fab-ball';
  var STATE = 'open';

  /* 菜单项：有稳定 id 的入口按此顺序排；提交/Star/打赏/分享由 header-to-dock.js
     与 share-entry.js 收编进 dock（bundle 生成、无稳定 id），靠下面的
     `> *:not(#sxg-nav)` 通配自动纳入并排在后面，功能入口一个不丢。
     2026-12-04 站长指令：顶部 / 到底两项从菜单移除，改到折叠态球体上下各放一颗
     独立小圆钮（见 TOP_PROXY_ID / BOTTOM_PROXY_ID），故这两枚不在菜单清单内。
     2026-12-11 站长指令补回「友情链接」具名入口：用菜单专用节点
     （FRIEND_ITEM_ID）承接，不是把原生到底钮塞回菜单；点击仍走原生逻辑。
     版本号不可点、垫在最底。 */
  var ITEMS = [
    'sxg-ai-fab',
    'sxg-remind-btn',
    'sxg-video-btn',
    'sxg-nav-evidence',
    'sxg-nav-projects',
    'sxg-nav-stories',
    'sxg-nav-notes',
    'sxg-fab-friendlinks',
    'login-github-btn',
    'sxg-anon-mail-btn',
    'sxg-share-entry-btn'
  ];
  /* 通配纳入菜单的入口里必须排除这两枚：它们在 dock 内会被 `> *:not(#sxg-nav)`
     的规则排成菜单行，需显式 display:none 才能让菜单里彻底不出现。 */
  var MOVED_OUT = ['sxg-top-btn', 'sxg-bottom-btn'];
  var VER = 'sxg-nav-ver';

  function isNarrow() {
    if (window.matchMedia) return window.matchMedia(MQ).matches;
    return window.innerWidth <= 640;
  }
  function isOpen() {
    return document.documentElement.getAttribute(OPEN_ATTR) === STATE;
  }
  /* DOM 层硬兜底：原生顶部 / 到底钮打 hidden 属性。即便别的脚本晚一步把它们
     塞回 dock、或某条样式把 display 翻成 flex，hidden 语义仍在；CSS 的
     `display:none!important` 与这里形成双保险。桌面 removeUi() 会清掉 hidden，
     交回 fab-dock / float-stack 正常使用。 */
  function markMovedOut(on) {
    MOVED_OUT.forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      if (on) el.setAttribute('hidden', '');
      else el.removeAttribute('hidden');
    });
  }
  function setOpen(open) {
    if (open && !isNarrow()) return;
    document.documentElement.setAttribute(OPEN_ATTR, open ? STATE : 'closed');
    var ball = document.getElementById(BALL_ID);
    if (ball) ball.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '@media (max-width:640px){',
      /* 收起态：整列隐藏，只留球 + 上下两颗代理钮。
         2026-12-04 站长复核：截图里折叠态仍露出整条原生 dock（顶部/证据链/…/AI），
         单靠 opacity+visibility 不够稳——visibility 会被子元素 visible 翻上来，
         状态属性晚一拍写实也会漏。这里加 display:none 硬兜底；展开态再显式恢复
         flex，确保任何来源的 display 覆盖都压不过。 */
      '  html[' + OPEN_ATTR + '="closed"] #' + DOCK_ID + '{display:none!important}',
      '  #' + DOCK_ID + '{opacity:0!important;visibility:hidden!important;',
      '    transform:translateY(0) scale(.86)!important;',
      '    transform-origin:right bottom!important;pointer-events:none!important;',
      '    transition:opacity .22s ease,visibility .22s ease,',
      '      transform .24s cubic-bezier(.22,.9,.3,1.2)!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + '{',
      '    display:flex!important;opacity:1!important;visibility:visible!important;',
      '    pointer-events:auto!important;transform:none!important}',
      /* 顶部 / 到底已移出菜单：手机端任何状态都彻底不显示，
         从根上杜绝「残留代码」再次从 dock 里冒出来（DOM 层另有 hidden 属性兜底）。 */
      '  #' + DOCK_ID + ' > #sxg-top-btn,',
      '  #' + DOCK_ID + ' > #sxg-bottom-btn{display:none!important}',
      /* dock 本体被广告避让脚本打标后，展开态同样要压过它的 !important */
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > *{visibility:visible!important}',

      /* 悬浮球：右侧偏下，半透明磨砂白 + 绿边，中心九点阵；展开变 ×。
         2026-12-04 顶部/到底移到球的上下两颗独立小钮；站长复核球底离下方
         到底钮仅 10px 太挤，球再从 70px 上移到 84px，把下方净空放到 24px；
         三钮右侧对齐、成一竖列。 */
      '  #' + BALL_ID + '{position:fixed!important;right:14px!important;',
      '    top:auto!important;left:auto!important;',
      '    bottom:calc(var(--sxg-bar-h,0px) + 84px + env(safe-area-inset-bottom,0px))!important;',
      '    width:52px!important;height:52px!important;border-radius:50%!important;',
      '    border:1.5px solid rgba(15,118,110,.55)!important;',
      '    background:rgba(255,255,255,.86)!important;',
      '    -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);',
      '    box-shadow:0 6px 22px rgba(15,23,42,.24)!important;',
      '    z-index:9500!important;padding:0!important;',
      '    display:flex!important;align-items:center!important;justify-content:center!important;',
      /* 同遮罩：球也不能被广告位避让脚本隐藏（用户主动入口优先） */
      '    visibility:visible!important;pointer-events:auto!important}',
      '  #' + BALL_ID + '::before{content:"";width:20px;height:20px;',
      '    background:radial-gradient(circle,#0F766E 1.8px,transparent 2.2px) 0 0/7px 7px;',
      '    opacity:.85}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + BALL_ID + '::before{',
      '    content:"×";background:none;width:auto;height:auto;',
      '    font:700 30px/1 system-ui;color:#0F766E;opacity:1}',

      /* 顶部 / 到底代理钮：折叠态球体上下各一颗圆钮，与球同款磨砂白 + 绿边；
         展开菜单时隐藏（菜单会从球上方弹出盖住它们的位置）。箭头用 textContent。 */
      '  #' + TOP_PROXY_ID + ',#' + BOTTOM_PROXY_ID + '{position:fixed!important;right:16px!important;',
      '    top:auto!important;left:auto!important;',
      '    width:40px!important;height:40px!important;border-radius:50%!important;',
      '    border:1.5px solid rgba(15,118,110,.55)!important;',
      '    background:rgba(255,255,255,.86)!important;',
      '    -webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);',
      '    box-shadow:0 4px 14px rgba(15,23,42,.2)!important;',
      '    z-index:9500!important;padding:0!important;',
      '    display:flex!important;align-items:center!important;justify-content:center!important;',
      '    color:#0F766E!important;font:700 18px/1 system-ui!important;',
      /* 广告位避让同球：主动入口不被误伤 */
      '    visibility:visible!important;pointer-events:auto!important}',
      '  #' + TOP_PROXY_ID + '{bottom:calc(var(--sxg-bar-h,0px) + 148px + env(safe-area-inset-bottom,0px))!important}',
      '  #' + BOTTOM_PROXY_ID + '{bottom:calc(var(--sxg-bar-h,0px) + 20px + env(safe-area-inset-bottom,0px))!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + TOP_PROXY_ID + ',',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + BOTTOM_PROXY_ID + '{display:none!important}',

      /* 遮罩：展开时盖住页面，点它收起 */
      '  #' + VEIL_ID + '{position:fixed;inset:0;z-index:9400;',
      '    background:rgba(15,23,42,.30);opacity:0;visibility:hidden;',
      '    transition:opacity .22s ease,visibility .22s ease}',
      /* 展开态两条必须 !important：black-card-adslot.js 会给所有 fixed 浮层打
         data-sxg-adslot-avoid，广告位附近时以 !important 强制 visibility:hidden /
         pointer-events:none。悬浮球是用户主动点开的菜单窗口，不能被广告避让误伤。 */
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + VEIL_ID + '{',
      '    opacity:1!important;visibility:visible!important;pointer-events:auto!important}',

      /* 展开菜单：把 dock 变成右侧白色圆角卡片，从球上方弹出 */
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + '{',
      /* 菜单必须盖在遮罩（9400）之上，否则整个遮罩挡在菜单前面：点菜单项=点遮罩
         收起、滚轮事件被遮罩接走滚不动。这是真浏览器 elementFromPoint 抓出来的坑。 */
      '    z-index:9600!important;',
      '    right:12px!important;top:auto!important;',
      /* 菜单底 164px = 球顶(84+52) + 28px 净空。球为避开下方到底钮再抬 14px，
         菜单底同步 +14px，保持不压住变 × 的球；顶部留白仍是 132px。 */
      '    bottom:calc(var(--sxg-bar-h,0px) + 164px + env(safe-area-inset-bottom,0px))!important;',
      /* 2026-12-05 站长指令：菜单文案统一 PC 端完整版（「提交数据 / 申诉」等），
         比旧缩写长，菜单 158→186px、行 142→170px，仍留右侧 12px 不压球。 */
      '    width:186px!important;max-height:calc(100dvh - 296px)!important;',
      '    overflow-y:auto!important;overflow-x:hidden!important;',
      '    padding:8px!important;gap:1px!important;',
      '    background:rgba(255,255,255,.98)!important;',
      '    border:1px solid rgba(15,118,110,.18)!important;',
      '    border-radius:18px!important;',
      '    box-shadow:0 16px 44px rgba(15,23,42,.26)!important}',
      /* 菜单行：左侧圆点 + 中文标签，去掉原 68px 宽条的边框与阴影 */
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > *:not(#sxg-nav){',
      '    width:170px!important;min-width:170px!important;max-width:170px!important;',
      '    height:38px!important;min-height:38px!important;',
      '    padding:0 12px!important;gap:10px!important;',
      '    border:0!important;border-radius:11px!important;',
      '    background:transparent!important;color:#0F766E!important;',
      '    box-shadow:none!important;justify-content:flex-start!important;',
      '    font-size:0!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > *:not(#sxg-nav)::before{',
      '    content:""!important;display:inline-block!important;',
      '    width:7px!important;height:7px!important;border-radius:50%!important;',
      '    background:#0F766E!important;flex:none!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > *:not(#sxg-nav)::after{',
      '    font:600 13px/1.2 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif!important;',
      '    color:#0F766E!important;text-align:left!important}',
      /* 顶部 / 到底已移出菜单，改成折叠态球体上下两颗独立小钮；菜单里必须彻底不显示 */
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-top-btn,',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-bottom-btn{display:none!important}',
      /* 菜单顺序（从上到下），去掉顶部 / 到底后重新连号；
         2026-12-11 在「手气不错」之后插入「友情链接」，后面三项顺延一位。 */
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-ai-fab{order:1!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-remind-btn{order:2!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-video-btn{order:3!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-nav-evidence{order:4!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-nav-projects{order:5!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-nav-stories{order:6!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-nav-notes{order:7!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #' + FRIEND_ITEM_ID + '{order:8!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #login-github-btn{order:9!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-anon-mail-btn{order:10!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #sxg-share-entry-btn{order:11!important}',
      /* 版本号：灰底小字垫底、不可点 */
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #' + VER + '{',
      '    order:999!important;height:auto!important;min-height:34px!important;',
      '    padding:6px 12px!important;color:#6b7280!important;',
      '    font-size:11px!important;line-height:1.4!important;white-space:normal!important}',
      '  html[' + OPEN_ATTR + '="' + STATE + '"] #' + DOCK_ID + ' > #' + VER + '::before{content:none!important}',
      '}',
      /* 桌面：球 / 遮罩 / 两颗代理钮 + 菜单专用友链项彻底消失，dock 交回 fab-dock + 竖列补丁 */
      '@media (min-width:641px){',
      '  #' + BALL_ID + ',#' + VEIL_ID + ',#' + TOP_PROXY_ID + ',#' + BOTTOM_PROXY_ID + ',#' + FRIEND_ITEM_ID + '{display:none!important}',
      '}'
    ].join('');
    document.head.appendChild(st);
  }

  function ensureUi() {
    if (!isNarrow() || !document.body) return;
    ensureStyle();
    if (!document.getElementById(BALL_ID)) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = BALL_ID;
      b.setAttribute('aria-label', '打开快捷菜单');
      b.setAttribute('aria-expanded', 'false');
      b.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        setOpen(!isOpen());
      });
      document.body.appendChild(b);
    }
    if (!document.getElementById(VEIL_ID)) {
      var v = document.createElement('div');
      v.id = VEIL_ID;
      v.addEventListener('click', function () { setOpen(false); });
      document.body.appendChild(v);
    }
    /* 顶部 / 到底代理钮：点击触发原生 sxg-top-btn / sxg-bottom-btn 的 click()，
       滚动行为完全沿用源脚本（不改 top-button.js / bottom-button.js），并 stopPropagation
       避免被 document 的「点菜单项收起」逻辑误判。 */
    if (!document.getElementById(TOP_PROXY_ID)) {
      var tp = document.createElement('button');
      tp.type = 'button';
      tp.id = TOP_PROXY_ID;
      tp.textContent = '↑';
      tp.setAttribute('aria-label', '回到顶部');
      tp.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var native = document.getElementById('sxg-top-btn');
        if (native) native.click();
      });
      document.body.appendChild(tp);
    }
    if (!document.getElementById(BOTTOM_PROXY_ID)) {
      var bp = document.createElement('button');
      bp.type = 'button';
      bp.id = BOTTOM_PROXY_ID;
      bp.textContent = '↓';
      bp.setAttribute('aria-label', '滑到底部');
      bp.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var native = document.getElementById('sxg-bottom-btn');
        if (native) native.click();
      });
      document.body.appendChild(bp);
    }
    placeFriendItem();
    bindOnce();
  }

  /* 2026-12-11：菜单专用「友情链接」入口。
     - 不把原生 #sxg-bottom-btn 塞回菜单（2026-12-04 定规仍是菜单外两颗代理钮）；
     - 点击触发原生按钮 click()，滚动到 #friend-links 的逻辑只有一份；
     - fab-dock.js 可能比本脚本晚建 #sxg-fab-dock，sweep() 每次都重挂一次，
       节点本身幂等创建，不重复绑事件。 */
  function placeFriendItem() {
    if (!isNarrow()) return;
    var item = document.getElementById(FRIEND_ITEM_ID);
    if (!item) {
      item = document.createElement('button');
      item.type = 'button';
      item.id = FRIEND_ITEM_ID;
      item.setAttribute('data-sxg-dock-label', '友情链接');
      item.setAttribute('aria-label', '友情链接');
      item.addEventListener('click', function (ev) {
        ev.preventDefault();
        var native = document.getElementById('sxg-bottom-btn');
        if (native) native.click();
      });
    }
    var dock = document.getElementById(DOCK_ID);
    var host = dock || document.body;
    if (item.parentNode !== host) host.appendChild(item);
  }

  var bound = false;
  function bindOnce() {
    if (bound) return;
    bound = true;
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' || ev.keyCode === 27) setOpen(false);
    });
    /* 点任意菜单项后自动收起（留一帧让按钮自己的 click 先执行） */
    document.addEventListener('click', function (ev) {
      if (!isOpen() || !ev.target) return;
      var t = ev.target;
      while (t && t !== document.body) {
        if (t.id === BALL_ID || t.id === VEIL_ID) return;
        if (t.parentNode && t.parentNode.id === DOCK_ID && t.id !== VER) {
          window.setTimeout(function () { setOpen(false); }, 120);
          return;
        }
        t = t.parentNode;
      }
    }, false);
  }

  function removeUi() {
    setOpen(false);
    document.documentElement.removeAttribute(OPEN_ATTR);
    markMovedOut(false);
    var b = document.getElementById(BALL_ID);
    if (b && b.parentNode) b.parentNode.removeChild(b);
    var v = document.getElementById(VEIL_ID);
    if (v && v.parentNode) v.parentNode.removeChild(v);
    var tp = document.getElementById(TOP_PROXY_ID);
    if (tp && tp.parentNode) tp.parentNode.removeChild(tp);
    var bp = document.getElementById(BOTTOM_PROXY_ID);
    if (bp && bp.parentNode) bp.parentNode.removeChild(bp);
    var fi = document.getElementById(FRIEND_ITEM_ID);
    if (fi && fi.parentNode) fi.parentNode.removeChild(fi);
  }

  function sweep() {
    if (isNarrow()) {
      ensureUi();
      /* fab-dock.js 可能晚一步建容器；每次 sweep 都把友链项挂到最新 dock */
      placeFriendItem();
      /* 初始也要写实 closed，别让状态属性缺席（jsdom / 真浏览器都读得到默认收起） */
      if (!isOpen() && document.documentElement.getAttribute(OPEN_ATTR) !== 'closed') {
        document.documentElement.setAttribute(OPEN_ATTR, 'closed');
      }
      markMovedOut(true);
    } else {
      removeUi();
    }
  }

  window.addEventListener('resize', sweep);
  window.addEventListener('orientationchange', sweep);
  if (window.matchMedia) {
    var mq = window.matchMedia(MQ);
    if (mq.addEventListener) mq.addEventListener('change', sweep);
    else if (mq.addListener) mq.addListener(sweep);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', sweep);
  } else {
    sweep();
  }
  window.setTimeout(sweep, 500);
  window.setTimeout(sweep, 1200);
  if (window.MutationObserver) {
    var tries = 0;
    var obs = new MutationObserver(function () {
      sweep();
      if (++tries > 60) obs.disconnect();
    });
    try { obs.observe(document.body, { childList: true, subtree: true }); } catch (e) {}
  }

  window.SXGMobileFabBall = {
    sweep: sweep, isNarrow: isNarrow, isOpen: isOpen, setOpen: setOpen,
    ITEMS: ITEMS, MOVED_OUT: MOVED_OUT, VER: VER, BALL_ID: BALL_ID, VEIL_ID: VEIL_ID,
    TOP_PROXY_ID: TOP_PROXY_ID, BOTTOM_PROXY_ID: BOTTOM_PROXY_ID,
    FRIEND_ITEM_ID: FRIEND_ITEM_ID,
    STYLE_ID: STYLE_ID, OPEN_ATTR: OPEN_ATTR, STATE: STATE
  };
})();
