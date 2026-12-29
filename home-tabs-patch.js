/**
 * 首页页签预留补丁（home-tabs-patch.js）
 *
 * 2026-12-26 站长要求：在现有「企业真假双休档案」页签同一行改成三个页签：
 *   【企业档案】（原档案区，保持可点击、默认选中，数字角标随收录总数同步，现为 197）
 *   【双休岗位】【好物推荐】（灰色置灰、disabled、不可点击，悬停提示「即将上线」）
 * 两枚灰置按钮只预留入口位置：不挂链接、不做假页面、不占位跳转。
 *
 * 2026-12-29 站长指令：两枚灰置按钮文案加注上线季度，明确预期：
 *   【双休岗位 · 2027 Q1上线】【好物推荐 · 2027 Q2上线】
 *   仍为灰色 disabled、不可点击、不挂链接；企业档案与 197 角标一字不动。
 *
 * 为什么不改压缩 bundle：
 * 跟项目里其他 -patch.js 一样，运行时在 React 渲染后的 DOM 上改文案并追加按钮，
 * 不动 assets/index-YthXZ9eP.js，评级数据、证据链、公告与其他功能零改动。
 *
 * 2026-12-27 站长指令：三枚页签图标整体换成本站成套图标，不再沿用上游指南针图标。
 *   企业档案＝建筑、双休岗位＝公文包、好物推荐＝购物车（三枚 SVG 由站长提供）。
 *   统一 24×24 viewBox / stroke-width 2 / round 端点 / currentColor / 16px 显示 / gap-2，
 *   主按钮图标取 text-emerald-600，灰置按钮继承 text-slate-400 + opacity-60 自动变灰。
 *   只换图标，不动页签文字、数量、197 角标与 disabled 禁用逻辑。
 *
 * 幂等 + MutationObserver 兜底：React 重渲染可能重置页签文案或替换整行，
 * 每次先把「企业真假双休档案」校正为「企业档案」、把指南针换回本站图标，
 * 再检查灰置按钮是否已存在。
 * 灰置按钮包一层 span[title] 是为了让 disabled 按钮在浏览器里悬停也能显示「即将上线」
 *（disabled 原生 button 不接收指针事件，title 放在父 span 上才稳定弹出）。
 */
(function () {
  var MAIN_LABEL = '企业档案';
  var OLD_LABEL = '企业真假双休档案';
  var MARK = 'data-home-tabs-patch';
  var ICON_MARK = MARK + '-icon';
  var TIP = '即将上线';
  var GRAY_CLASS = 'flex items-center gap-2 py-2 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-black transition bg-slate-100 text-slate-400 border-2 border-slate-200 cursor-not-allowed opacity-60 whitespace-nowrap shrink-0';
  var TABS = [
    { label: '双休岗位 · 2027 Q1上线', title: TIP, icon: 'jobs' },
    { label: '好物推荐 · 2027 Q2上线', title: TIP, icon: 'goods' }
  ];
  // 三枚成套图标：与本站原 lucide 图标完全同规格（24×24 / stroke 2 / round / currentColor）
  var ICONS = {
    company: '<path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-6h6v6"/><path d="M9 10h.01M15 10h.01M12 7h.01"/>',
    jobs: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><path d="M2 13h20"/>',
    goods: '<path d="M6 7h15l-1.5 9h-12z"/><path d="M6 7L5 3H2"/><circle cx="9" cy="20" r="1.6"/><circle cx="18" cy="20" r="1.6"/>'
  };

  function makeIcon(key, extraClass) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svg.setAttribute('width', '24');
    svg.setAttribute('height', '24');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('class', 'lucide w-4 h-4 shrink-0' + (extraClass ? ' ' + extraClass : ''));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute(ICON_MARK, key);
    svg.innerHTML = ICONS[key];
    return svg;
  }

  function syncMainIcon(main) {
    if (main.querySelector('svg[' + ICON_MARK + '="company"]')) return;
    var icon = makeIcon('company', 'text-emerald-600');
    var old = main.querySelector('svg');
    if (old && old.parentNode) old.parentNode.replaceChild(icon, old);
    else main.insertBefore(icon, main.firstChild);
  }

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
    // 把上游指南针换成企业档案建筑图标；React 重渲染挂回指南针也能自愈
    syncMainIcon(main);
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
      // 灰置图标用 currentColor，继承 text-slate-400 + opacity-60 同步变灰
      btn.appendChild(makeIcon(TABS[k].icon));
      var label = document.createElement('span');
      label.textContent = TABS[k].label;
      btn.appendChild(label);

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
