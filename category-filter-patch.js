/* ==========================================================================
   category-filter-patch.js —— 补齐 4 个品类按钮 + 品类归位后的 DOM 层过滤
   --------------------------------------------------------------------------
   为什么需要它（2026-11-28 站长：优化分类、有些未正确归类）：
   ① 筛选栏那排品类按钮是 bundle 里写死的 15 个（全部/数码外设/数码3C/户外服饰/
      个人护理/运动器材/零食饮料/汽车用品/互联网软件/家电数码/物流服务/汽车生活/
      食品饮品/互联网服务/服装饰品），**压缩 bundle 是只读硬红线**，改不了。
   ② 但真实业务里有 4 个品类站得住、且品牌成规模：家居日用（IKEA + 家具 5 家）、
      餐饮连锁（8 家）、医药健康（8 家）、金融保险（11 家）。原先它们各自叫
      「家居建材 / 餐饮连锁 / 医药健康 / 金融保险」等 12 个体系外名字 →
      品牌在筛选栏里**一个都点不到**（只出现在「全部」）。
   ③ 本轮已把数据归位：12 个体系外品类收敛为「15 个原有 + 4 个新增」，
      每个品牌都能被自己的品类筛到。本脚本负责把新增的 4 个按钮补进筛选栏，
      并给 React 渲染的**内置卡**补上按品类的 DOM 层过滤。

   为什么内置卡要自己过滤（关键）：
   React 自己的过滤是 `brands.filter(b => 品类 === 选中值 && 评级 === 选中值)`，
   选中值来自它自己那 15 个按钮的 state —— 补丁注入的按钮它不认识，所以点新按钮时
   React 仍按「全部」渲染全部内置卡。React 也不把品类渲染到卡片 DOM 上
   （卡片上没有品类标签），所以只能按**品牌名 → 品类**的映射表反查。
   映射表由 scripts/verify.mjs §47c 盯着：与 bundle 不一致即判红。

   自定义卡（114 张，index.html 里 customCardsConfig 克隆出来的那批）**不归本脚本管**：
   index.html 的 filterCustomCards() 已经按 meta.category 过滤它们，本脚本再插一脚
   会和它抢 display。自定义卡的根节点带 id（如 ant-card），内置卡没有 ——
   本脚本只处理没有 id 的那些，两套机制互不重叠。

   叠加规则（与 stat-filter.js 的评级筛选共存）：
   评级筛选用 inline style（card.style.display），本脚本用 **class + !important**。
   CSS 的 !important 胜过 inline style → 两者叠加时「该藏的藏」互不覆盖；
   本脚本清场时只摘自己那个 class，不会把评级筛选的结果抹掉。

   互斥规则：点 React 自己的品类按钮 → 本脚本立刻清场（恢复全部卡片），
   视觉上也把 React 按钮的高亮摘掉、只留自己那颗为选中态。
   ========================================================================== */
(function () {
  'use strict';

  /* 新增品类按钮：插在语义相邻的原生按钮之后 */
  var EXTRA = [
    { name: '家居日用', after: '家电数码' },
    { name: '餐饮连锁', after: '食品饮品' },
    { name: '医药健康', after: '个人护理' },
    { name: '金融保险', after: '互联网服务' }
  ];

  /* 内置卡品牌名 → 品类（与 assets/index-YthXZ9eP.js 的 category 字段一致；
     verify §47c 会逐条比对 bundle，bundle 升级后这张表必须同步重生成） */
  var BUILTIN_CAT = {
    "Patagonia (巴塔哥尼亚)": "户外服饰",
    "Logitech (罗技)": "数码外设",
    "蜂花 (Bee & Flower)": "个人护理",
    "Decathlon (迪卡侬)": "运动器材",
    "常州星宇股份 (车灯及汽车消费品)": "汽车用品",
    "Philips Automotive (飞利浦汽车生活)": "汽车用品",
    "百事食品 (乐事 Lay's / 桂格燕麦)": "零食饮料",
    "某代工烘焙食品 (虚拟对比黑榜)": "零食饮料",
    "IKEA (宜家)": "家居日用",
    "胖东来": "家居日用",
    "The North Face (北面)": "户外服饰",
    "Microsoft (微软中国)": "互联网软件",
    "SAP (思爱普中国)": "互联网软件",
    "vivo (维沃移动)": "数码3C",
    "海尔 (Haier)": "家电数码",
    "格力 (GREE)": "家电数码",
    "美的 (Midea)": "家电数码",
    "喜茶 (HEYTEA)": "食品饮品",
    "网易有道 (Youdao)": "互联网软件",
    "宏碁 (Acer)": "数码3C",
    "三星 (Samsung)": "数码3C",
    "宁德时代 (CATL)": "汽车生活",
    "肯悦咖啡 (KCOFFEE)": "食品饮品",
    "库迪咖啡 (COTTI COFFEE)": "食品饮品",
    "蜜雪冰城 (MIXUE)": "食品饮品",
    "霸王茶姬 (CHAGEE)": "食品饮品",
    "海底捞": "食品饮品",
    "盒马 (Freshippo)": "食品饮品",
    "农夫山泉": "零食饮料",
    "OSRAM (欧司朗)": "汽车用品",
    "立白 (Liby)": "个人护理",
    "顺丰速运 (SF Express)": "物流服务",
    "拼多多 (PDD)": "互联网软件",
    "康师傅 (Master Kong)": "零食饮料",
    "BYD (比亚迪)": "汽车生活",
    "长城汽车 (GWM)": "汽车生活",
    "奇瑞汽车 (CHERY)": "汽车生活",
    "Volvo (沃尔沃汽车)": "汽车生活",
    "华为终端 (Huawei)": "数码3C",
    "Apple (苹果中国)": "数码3C",
    "Sony (索尼中国)": "数码3C",
    "大疆 DJI": "数码3C",
    "瑞幸咖啡 (Luckin Coffee)": "食品饮品",
    "Starbucks (星巴克中国)": "食品饮品",
    "Tencent (腾讯)": "互联网软件",
    "米哈游 (miHoYo)": "互联网软件",
    "携程 (Ctrip)": "互联网软件",
    "Meituan (美团)": "互联网服务",
    "字节跳动 (ByteDance)": "互联网服务",
    "快手 (Kuaishou)": "互联网服务",
    "小红书 (REDnote)": "互联网服务",
    "Uniqlo (优衣库)": "服装饰品",
    "名创优品 (MINISO)": "家居日用"
  };

  var CARD_SEL = 'div.bg-white.rounded-2xl.border'; // 与 stat-filter.js 同款卡片选择器
  var OFF_CLS = 'sxg-cat-off';
  var BTN_CLS = 'text-xs px-3 py-1.5 rounded-lg font-medium transition ';
  var ON_CLS = 'bg-emerald-600 text-white shadow-sm';
  var OFF_CLS_BTN = 'bg-slate-100 hover:bg-slate-200 text-slate-600';

  var active = null;          // 当前由本补丁激活的品类（null = 未激活）
  var injected = [];          // 已注入的按钮节点

  function injectStyle() {
    if (document.getElementById('sxg-catfilter-style')) return;
    var css = '.' + OFF_CLS + '{display:none !important}';
    var st = document.createElement('style');
    st.id = 'sxg-catfilter-style';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  /* 找 React 渲染的品类按钮组：含「品类」标签、且组内有按钮的那个容器 */
  function catBar() {
    var nodes = $$('span,div');
    for (var i = 0; i < nodes.length; i++) {
      var t = (nodes[i].textContent || '').trim();
      if (t.indexOf('品类') === -1 || t.length > 20) continue;
      var box = nodes[i].parentElement;
      if (box && box.querySelector('button')) return box;
    }
    return null;
  }

  function btnByText(bar, text) {
    var btns = $$('button', bar);
    for (var i = 0; i < btns.length; i++) {
      if ((btns[i].textContent || '').trim() === text) return btns[i];
    }
    return null;
  }

  function isOn(btn) {
    return !!(btn && btn.className && btn.className.indexOf('bg-emerald') !== -1);
  }

  function setBtnState(btn, on) {
    if (!btn) return;
    var base = btn.className.replace(/\s*bg-emerald-600\s*/g, ' ').replace(/\s*text-white\s*/g, ' ')
      .replace(/\s*shadow-sm\s*/g, ' ').replace(/\s*bg-slate-100\s*/g, ' ')
      .replace(/\s*hover:bg-slate-200\s*/g, ' ').replace(/\s*text-slate-600\s*/g, ' ');
    btn.className = (base + (on ? ' ' + ON_CLS : ' ' + OFF_CLS_BTN)).replace(/\s+/g, ' ').trim();
  }

  /* 幂等注入 4 个按钮；React 重渲染可能把外来节点清掉，故每次都重建 */
  function syncButtons() {
    var bar = catBar();
    if (!bar) return;
    for (var i = 0; i < EXTRA.length; i++) {
      var spec = EXTRA[i];
      var exist = btnByText(bar, spec.name);
      if (exist && exist.getAttribute('data-sxg-extra-cat')) { injected.push(exist); continue; }
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = spec.name;
      btn.className = BTN_CLS + OFF_CLS_BTN;
      btn.setAttribute('data-sxg-extra-cat', spec.name);
      btn.addEventListener('click', onExtraClick);
      var anchor = btnByText(bar, spec.after);
      if (anchor && anchor.parentNode === bar) {
        anchor.parentNode.insertBefore(btn, anchor.nextSibling);
      } else {
        bar.appendChild(btn);
      }
      injected.push(btn);
    }
    // 高亮态跟着 active 走
    for (var j = 0; j < injected.length; j++) {
      var b = injected[j];
      if (!b || !b.parentNode) continue;
      setBtnState(b, active === (b.getAttribute('data-sxg-extra-cat') || ''));
    }
  }

  function builtinCards() {
    // 只认「品牌名在映射表里」的那些卡片：
    // ① 自定义卡根节点带 id（如 ant-card），归 index.html 的 filterCustomCards 管；
    // ② 页面里其它同款圆角白卡（筛选栏容器、证据链公示区卡片、弹窗模板）都不在
    //    映射表里 → 一律不碰，漏改映射表时 verify §47c 会先判红。
    return $$(CARD_SEL).filter(function (c) {
      if (c.id) return false;
      return BUILTIN_CAT[cardName(c)] !== undefined;
    });
  }

  function cardName(card) {
    // 站内 heading 层级修复会把 React 渲染的 h3 换成 h2（fixHeadingHierarchy），
    // 两处都认，避免只查 h3 时整张表取不到名字（静默失效）。
    var h = card.querySelector('h2') || card.querySelector('h3');
    return h ? (h.textContent || '').trim() : '';
  }

  function clearAll() {
    $$(CARD_SEL).forEach(function (c) { c.classList.remove(OFF_CLS); });
  }

  function applyFilter() {
    if (!active) { clearAll(); return; }
    builtinCards().forEach(function (card) {
      var cat = BUILTIN_CAT[cardName(card)];
      var off = (cat !== active);
      card.classList.toggle(OFF_CLS, off);
    });
  }

  function onExtraClick(e) {
    e.preventDefault();
    e.stopPropagation();
    var name = (e.currentTarget.getAttribute('data-sxg-extra-cat') || '').trim();
    active = (active === name) ? null : name;
    // 视觉互斥：React 原生按钮全部取消高亮，只留自己这一颗
    var bar = catBar();
    if (bar) {
      $$('button', bar).forEach(function (b) {
        if (b.getAttribute('data-sxg-extra-cat')) return;
        setBtnState(b, false);
      });
    }
    injected.forEach(function (b) {
      if (b && b.parentNode) {
        setBtnState(b, (b.getAttribute('data-sxg-extra-cat') || '') === active);
      }
    });
    applyFilter();
  }

  /* 点 React 自己的品类按钮 → 清场（恢复全部卡片，交回 React 自己的过滤）
     ⚠️ 清场时必须**把自己的按钮高亮也摘掉**：index.html 的 filterCustomCards
     靠扫描「className 含 bg-emerald 的按钮」判断当前品类，React 的「全部」在最前、
     本补丁注入的按钮在中间 —— 扫描是「后命中覆盖先命中」，只要本补丁的按钮还带
     高亮，自定义卡就会继续按上一个品类过滤（真渲染实测：点回「全部」后自定义卡
     仍停在旧筛选里）。故这里同步摘高亮。 */
  function onDocClick(e) {
    var t = e.target;
    while (t && t !== document.body) {
      if (t.tagName === 'BUTTON') {
        var name = (t.textContent || '').trim();
        var isExtra = false;
        for (var i = 0; i < EXTRA.length; i++) if (EXTRA[i].name === name) isExtra = true;
        if (!isExtra && name.indexOf('级') === -1 && name.indexOf('全部评级') === -1) {
          if (active) {
            active = null;
            clearAll();
            for (var j = 0; j < injected.length; j++) {
              if (injected[j] && injected[j].parentNode) setBtnState(injected[j], false);
            }
          }
        }
        break;
      }
      t = t.parentNode;
    }
  }

  function init() {
    injectStyle();
    syncButtons();
    applyFilter();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  document.addEventListener('click', onDocClick, true);

  /* React 重渲染会清掉外来节点 → 观察到品类按钮组变化就重挂 */
  if (typeof MutationObserver !== 'undefined') {
    var pending = null;
    var mo = new MutationObserver(function () {
      if (pending) clearTimeout(pending);
      pending = setTimeout(function () { init(); }, 60);
    });
    var start = function () {
      if (document.body) {
        mo.observe(document.body, { childList: true, subtree: true });
        start = function () {};
      } else {
        setTimeout(start, 100);
      }
    };
    start();
  }
})();
