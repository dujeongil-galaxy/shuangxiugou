/**
 * 首页页签预留补丁（home-tabs-patch.js）
 *
 * 2026-12-26 站长要求：在现有「企业真假双休档案 196」页签同一行改成三个页签：
 *   【企业档案】（原档案区，保持可点击、默认选中，196 数字保留）
 *   【双休岗位】【好物推荐】（灰色置灰、disabled、不可点击，悬停提示「即将上线」）
 * 两枚灰置按钮只预留入口位置：不挂链接、不做假页面、不占位跳转。
 *
 * 为什么不改压缩 bundle：
 * 跟项目里其他 -patch.js 一样，运行时在 React 渲染后的 DOM 上改文案并追加按钮，
 * 不动 assets/index-YthXZ9eP.js，评级数据、证据链、公告与其他功能零改动。
 *
 * 幂等 + MutationObserver 兜底：React 重渲染可能重置页签文案或替换整行，
 * 每次先把「企业真假双休档案」校正为「企业档案」，再检查灰置按钮是否已存在。
 * 灰置按钮包一层 span[title] 是为了让 disabled 按钮在浏览器里悬停也能显示「即将上线」
 *（disabled 原生 button 不接收指针事件，title 放在父 span 上才稳定弹出）。
 */
(function () {
  var MAIN_LABEL = '企业档案';
  var OLD_LABEL = '企业真假双休档案';
  var MARK = 'data-home-tabs-patch';
  var TIP = '即将上线';
  var GRAY_CLASS = 'flex items-center gap-2 py-2 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-black transition bg-slate-100 text-slate-400 border-2 border-slate-200 cursor-not-allowed opacity-60 whitespace-nowrap shrink-0';
  var TABS = [
    { label: '双休岗位', title: TIP },
    { label: '好物推荐', title: TIP }
  ];

  function findMainTab() {
    if (!document || !document.querySelectorAll) return null;
    var all = document.querySelectorAll('button');
    for (var i = 0; i < all.length; i++) {
      var b = all[i];
      if (b.hasAttribute('disabled')) continue;
      var t = (b.textContent || '').trim();
      if (t.indexOf(OLD_LABEL) !== -1 || (b.getAttribute(MARK) === 'main' && t.indexOf(MAIN_LABEL) !== -1)) {
        return b;
      }
    }
    return null;
  }

  function patch() {
    var main = findMainTab();
    if (!main) return;
    var row = main.parentElement;
    if (!row) return;

    // 每次都校正文案：React 重渲染把原句挂回来时也能自愈
    var spans = main.querySelectorAll('span');
    for (var j = 0; j < spans.length; j++) {
      if ((spans[j].textContent || '').trim() === OLD_LABEL) {
        spans[j].textContent = MAIN_LABEL;
        break;
      }
    }
    main.setAttribute(MARK, 'main');
    // 手机端三按钮同排：禁止按钮被 flex 压缩导致文字折行（不改配色/圆角/字重）
    main.style.whiteSpace = 'nowrap';
    main.style.flexShrink = '0';

    // 已插过灰置按钮就不重复插
    if (row.querySelector('[' + MARK + '="wrap"]')) return;

    for (var k = 0; k < TABS.length; k++) {
      var wrap = document.createElement('span');
      wrap.setAttribute(MARK, 'wrap');
      wrap.setAttribute('title', TABS[k].title);
      wrap.style.cssText = 'display:inline-flex;';

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = GRAY_CLASS;
      btn.setAttribute('disabled', '');
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('title', TABS[k].title);
      btn.setAttribute(MARK, 'gray');
      btn.textContent = TABS[k].label;

      wrap.appendChild(btn);
      row.appendChild(wrap);
    }
  }

  patch();
  var observer = new MutationObserver(function () { patch(); });
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  } else {
    document.addEventListener('DOMContentLoaded', function () {
      patch();
      observer.observe(document.body, { childList: true, subtree: true });
    });
  }
})();
