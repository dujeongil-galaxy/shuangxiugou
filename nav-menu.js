/* ==========================================================================
   右下角悬浮导航菜单（PC 常显 / 手机折叠成一个主按钮）
   --------------------------------------------------------------------------
   需求（2026-11-02 站长）：
     1) 「超链接不放顶部」——顶部公告栏不再挂导航链接（同类项目导航 / 成功案例），
        只留「68 家企业 179 条证据」那一个页内锚点（当天下午站长要求恢复）；
     2) PC 版在右下角做常显悬浮菜单；
     3) 手机版做 iOS 那种：只露一个主按钮，点开才加载其余按钮。

   设计取舍：
   - 只收导航项（证据链公示 / 同类项目导航 / 成功案例 / 手气不错），既有五个悬浮按钮
     （视频 / TOP / ⤓ / AI / 提醒）保持原样，不并进来。
     ⚠️ 2026-11-25 事故：AI 把站长说的「导航栏也同步更新」听成「加进本悬浮导航」，
     擅自加了「那一车人」项；站长原意是**成功案例页面内部的导航/目录树**（那处本就
     随 data-toc 自动同步了），不是首页右下角这个菜单。已撤销，规则写进 README：
     本菜单的项只能由站长明确逐项授权，AI 不得自行解释「导航栏」外扩。
   - 2026-11-14 站长：「好像忘了站长随笔这个按钮，算了，弹窗还是就 2 个按钮吧，
     站长随笔现在放入导航栏。也就是 pc 的右下，手机端的那个二级菜单……双端统一
     改名『手气不错』，我说的是按钮本身的文字，不是叫你去修改 notes.html」。
     即：弹窗不加第三枚按钮，随笔入口挂到本菜单（PC 右下横向 dock / 手机二级
     菜单共用同一个 ITEMS，天然两端同名），按钮文字统一「手气不错」，跳转目标
     仍是 ./notes.html；notes.html 的标题、锁屏与加密正文一个字都不改。
   - 手机端另挂一条**不可点**的版本号：公告栏不再写版本号（2026-11-02 第五轮
     站长要求版本号移出公告栏、收进三横菜单（2026-11-02 第五轮），
     版本号统一由本菜单承载。它不是导航、不是链接，用 <div> + pointer-events:none；
     文本运行时读 DOM 里的 #site-version，不另存哈希。
   - **PC 端没有三横按钮**，所以答案不是"再造一个汉堡"：PC 的菜单本身就是右下角
     常显的横向 pill 串，版本号挂在串尾当独立徽标（8px 间隙 + 自己一圈圆角），
     既满足"进菜单"，也不用为一个版本号改变桌面端交互。
   - PC 端 dock 放在最底部一行的右侧、避开右侧悬浮按钮列（right:72px 让开 16+44 的
     按钮列），横向 pill 常显；<640px 折叠成圆形主按钮。
   - 手机端主按钮放**左下**：右侧从 bottom 48 到 272 已经排满五个按钮，再往那
     一列塞第六个会把按钮阵拉到屏幕中部。左下与右侧「视频」钮对称，视觉不挤。
   - 条目 DOM 在初始化时两端都建（2026-11-27 起）：手机端取消折叠后由
     fab-dock.js 把这些一级条目提升到右侧常显列，必须先有节点可提升；
     面板自身的开合仍由 is-open 控制，不再承担「创建时机」。
   - 样式自带 <style>、sxg- 前缀、幂等（已存在直接 return），与 top-button.js
     等同族脚本一致；不使用 Tailwind 类（打包 CSS 里没有未用到的类）。

   与既有悬浮组的关系：
   - z-index 9000，与右侧按钮同层，低于良配吸底条（9990）；
   - 底距统一 calc(var(--sxg-bar-h) + Npx)：条高由 liangpei-ad.js 实测发布，
     条在（<1440px）时自动让开，条关掉时归 0 不留空洞。
   ========================================================================== */
(function () {
  'use strict';

  var ROOT_ID = 'sxg-nav';
  var FAB_ID = 'sxg-nav-fab';
  var PANEL_ID = 'sxg-nav-panel';
  var STYLE_ID = 'sxg-nav-style';

  // 菜单项：只放「导航」，不放假按钮。
  // 「证据链公示」是页内锚点：公告栏在手机上默认折叠成一行，不想点「展开」
  // 的人也能从这儿一步跳到证据链区块（2026-11-02 站长：折叠后跳转要有去处）。
  var ITEMS = [
    { id: 'sxg-nav-evidence', label: '证据链公示', href: '#evidence-board' },
    { id: 'sxg-nav-projects', label: '同类项目导航', href: './projects.html' },
    { id: 'sxg-nav-stories', label: '成功案例', href: './success-stories.html' },
    // 站长随笔入口（2026-11-14）：弹窗保持两枚按钮，这里补一个导航出口。
    // 按钮文字叫「手气不错」，链接仍指向加密随笔页 notes.html；双端同源。
    { id: 'sxg-nav-notes', label: '手气不错', href: './notes.html' }
    // QQ 浏览器专题「不进」导航（2026-11-19 站长纠正）：拦截跳专题页就够了，
    // 普通访客不应有直达入口；专题页也不 backlink 站点其它页，只有搜索引擎来路。
  ];

  function buildStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var css = [
      '#sxg-nav{position:fixed;right:72px;bottom:calc(var(--sxg-bar-h, 0px) + 12px + env(safe-area-inset-bottom, 0px));',
      '  z-index:9000;font:600 13px/1 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      '  -webkit-tap-highlight-color:transparent;}',

      /* ≥1440px 良配广告是右上卡片（不吸底），底距不该再让位。
         坑（2026-11-02 实测）：--sxg-bar-h 在桌面也照发（实测 279px，是那张
         卡片的高度），不覆盖的话 dock 会被顶到页面中部。
         同日已把源头改掉（liangpei-ad.js 在 ≥1440px 写 0），这条留着当兜底：
         万一以后变量语义再变，dock 至少不会被顶飞。 */
      '@media (min-width:1440px){#sxg-nav{bottom:12px}}',

      /* 主按钮：手机端才出现 */
      '#sxg-nav-fab{display:none;position:relative;width:46px;height:46px;padding:0;border:none;border-radius:50%;',
      '  background:#0F766E;color:#fff;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.22);',
      '  align-items:center;justify-content:center;transition:background-color .18s,transform .18s;}',
      '#sxg-nav-fab:active{transform:translateY(1px)}',
      '#sxg-nav-fab:focus-visible{outline:2px solid #0F766E;outline-offset:2px}',
      '#sxg-nav-fab svg{display:block}',

      /* 面板：PC 常显（横向 pill 串），手机默认收起 */
      '#sxg-nav-panel{display:flex;flex-direction:row;align-items:center;}',
      '.sxg-nav-item{display:block;padding:9px 13px;background:#fff;color:#0F766E;text-decoration:none;',
      '  border:1px solid #d1d5db;border-right:none;white-space:nowrap;',
      '  transition:background-color .16s,color .16s;}',
      '.sxg-nav-item:first-child{border-radius:19px 0 0 19px}',
      /* 右端收口用 a:last-of-type，不能再用 :last-child ——
         版本号项是 <div>，桌面靠 display:none 藏着，但它仍是 last-child：
         圆角会画到那个看不见的节点上，第三个导航项变成直角收尾
         （2026-11-02 真渲染截图里一眼可见）。 */
      'a.sxg-nav-item:last-of-type{border-right:1px solid #d1d5db;border-radius:0 19px 19px 0}',
      '.sxg-nav-item:hover{background:#0F766E;color:#fff}',
      '.sxg-nav-item:focus-visible{outline:2px solid #0F766E;outline-offset:2px}',

      /* 版本号项（2026-11-02 第五轮）：公告栏里那一行彻底撤掉，改成两端都挂菜单。
         PC 端没有三横按钮，它是常显的横向 pill 串 —— 版本号挂在串尾当**独立徽标**：
         margin-left:8px 断开、自己一圈 19px 圆角。不改 a:last-of-type 的收口圆角，
         因为"导航串"和"版本徽标"本来就是两块东西，连成一条反而像第四个可点的项。
         不是链接，所以用 <div> 且 pointer-events:none —— 顺手把 :hover 一并废掉，
         不靠再写一条 hover 覆盖去追。 */
      '.sxg-nav-ver{margin-left:8px;border-radius:19px;pointer-events:none;cursor:default;',
      '  background:#f3f4f6;color:#6b7280;font-weight:600;}',

      /* 手机：折叠成一个主按钮，面板浮在按钮上方 */
      '@media (max-width:640px){',
      '  #sxg-nav{right:auto;left:14px;bottom:calc(var(--sxg-bar-h, 0px) + 48px + env(safe-area-inset-bottom, 0px));}',
      '  #sxg-nav-fab{display:flex}',
      '  #sxg-nav-panel{display:none;position:absolute;left:0;bottom:calc(100% + 10px);',
      '    flex-direction:column;align-items:stretch;gap:8px;}',
      '  #sxg-nav.is-open #sxg-nav-panel{display:flex}',
      '  .sxg-nav-item{border:1px solid #d1d5db;border-radius:14px;padding:11px 14px;',
      '    box-shadow:0 4px 14px rgba(0,0,0,.14);}',
      '  .sxg-nav-item:first-child,.sxg-nav-item:last-child,a.sxg-nav-item:last-of-type{border-radius:14px;border-right:1px solid #d1d5db}',
      /* 版本号项在手机上跟其余条目一样是竖排的一块，圆角与间距对齐 14px/8px
         （基础规则里的 19px 圆角 + margin-left 是为 PC 横向串尾设计的） */
      '  #sxg-nav .sxg-nav-ver{margin-left:0;border-radius:14px;}',
      '}',

      /* 暗色适配：随笔页一类有 prefers-color-scheme: dark 的页面 */
      '@media (prefers-color-scheme: dark){',
      '  .sxg-nav-item{background:#1f2937;color:#5eead4;border-color:#374151}',
      '  .sxg-nav-item:hover{background:#0F766E;color:#fff}',
      '  .sxg-nav-ver{background:#111827;color:#9ca3af;border-color:#374151}',
      '}'
    ].join('');
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
  }

  var root, fab, panel;
  var built = false;
  var isOpen = false;

  function isMobile() {
    return window.matchMedia && window.matchMedia('(max-width:640px)').matches;
  }

  // 版本号：运行时从 DOM 里那个唯一真相源节点读，**不在这里另存一份哈希**。
  // 存一份的后果是 sync-version.mjs 只改 index.html，菜单里的会永远停在旧值，
  // 而且没有任何断言会发现（两份数据没有比对源）。
  // 2026-11-02 第五轮：真相源从 `#site-notice .notice-ver` 搬到页面级隐藏节点
  // `#site-version`（公告栏不许再写版本号）。旧选择器保留作回退 —— 旧缓存 HTML
  // 与 notes.html 之类仍可能是老结构，回退总比"读不到就整条不显示"温和。
  function noticeVersion() {
    var el = document.querySelector('#site-version .notice-ver')
      || document.querySelector('#site-notice .notice-ver');
    if (!el) return '';
    return (el.textContent || '').replace(/\s+/g, ' ').trim();
  }

  // 条目 DOM 按需创建：手机端第一次点开才建，PC 端常显所以直接建。
  function ensureItems() {
    if (built || !panel) return;
    built = true;
    ITEMS.forEach(function (it) {
      var a = document.createElement('a');
      a.className = 'sxg-nav-item';
      // 2026-11-27 站长：手机端取消折叠导航，四项展开成 dock 一级按钮。
      // 这里给每项一个稳定 id，供 fab-dock.js 收编时用；PC 端不受影响。
      if (it.id) a.id = it.id;
      a.href = it.href;
      a.textContent = it.label;
      panel.appendChild(a);
    });
    // 版本号（两端都建、两端都显示）：不能只在手机端建 —— 桌面宽屏加载
    // 时 built 已经置 true，之后把窗口拖窄到 <640px 就不会再补建，
    // 手机上永远少这一条（2026-11-02 首版实测正是这个坑，截图只剩 3 项）。
    // 读不到就干脆不加 —— 别留一个「最近更新日期」空壳（notes.html 之类
    // 没挂版本号节点的页面也会加载本脚本）。
    var ver = noticeVersion();
    if (ver) {
      var box = document.createElement('div');
      box.className = 'sxg-nav-item sxg-nav-ver';
      // 2026-11-27 站长：版本号从折叠面板里出来，手机端单独垫在 dock 最底。
      box.id = 'sxg-nav-ver';
      box.textContent = ver;
      panel.appendChild(box);
    }
  }

  function setOpen(next) {
    if (!fab) return;
    if (next) ensureItems();
    isOpen = !!next;
    root.classList.toggle('is-open', isOpen);
    fab.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    fab.setAttribute('aria-label', isOpen ? '收起站点导航' : '展开站点导航');
  }

  function build() {
    if (document.getElementById(ROOT_ID)) return;

    buildStyle();

    root = document.createElement('div');
    root.id = ROOT_ID;

    fab = document.createElement('button');
    fab.id = FAB_ID;
    fab.type = 'button';
    fab.setAttribute('aria-label', '展开站点导航');
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', PANEL_ID);
    // 三横线图标（内联 SVG，不依赖字体/图标库）
    fab.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">'
      + '<path d="M3 5.5h14M3 10h14M3 14.5h14" stroke="currentColor" stroke-width="2" '
      + 'stroke-linecap="round" fill="none"/></svg>';

    panel = document.createElement('div');
    panel.id = PANEL_ID;

    root.appendChild(panel);
    root.appendChild(fab);
    document.body.appendChild(root);

    fab.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(!isOpen);
    });

    // 点条目后收起（只手机态）：点「证据链公示」会滚到页面深处的区块，
    // 面板若还浮在左下就正好压在刚滚到的内容上。桌面 dock 常显，无所谓。
    panel.addEventListener('click', function (e) {
      var t = e.target;
      while (t && t !== panel) {
        if (t.tagName === 'A') {
          if (isMobile()) setOpen(false);
          return;
        }
        t = t.parentNode;
      }
    });

    // 点空白处 / 按 Esc 收起（只管手机态的展开）
    document.addEventListener('click', function (e) {
      if (!isOpen) return;
      if (root.contains(e.target)) return;
      setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (!isOpen) return;
      if (e.key === 'Escape' || e.key === 'Esc') {
        setOpen(false);
        if (fab) fab.focus();
      }
    });

    /* 2026-11-18 站长指令：上下滚动后再点导航，面板落在错位覆盖层上。
       滚动页面时自动收起手机端展开的面板——面板内部滚动（max-height +
       overflow-y）不算页面滚动，不收起。capture 才能先于页面滚动手势。 */
    window.addEventListener('scroll', function (e) {
      if (!isOpen) return;
      if (!isMobile()) return;
      if (e && e.target && e.target.id === PANEL_ID) return;
      setOpen(false);
    }, true);

    // 跨断点：从手机拖宽到桌面时，面板要常显，条目也得补建
    var mq = window.matchMedia && window.matchMedia('(max-width:640px)');
    var onBp = function () {
      if (!isMobile()) {
        ensureItems();
        if (isOpen) setOpen(false); // 桌面常显，无所谓「展开态」
      }
    };
    if (mq) {
      if (mq.addEventListener) mq.addEventListener('change', onBp);
      else if (mq.addListener) mq.addListener(onBp);
    }

    // 2026-11-27 站长：手机端取消折叠导航，四项 + 版本号展开成 dock 一级按钮。
    // 展开由 fab-dock.js 负责，但条目必须先建好（原来手机端要点开才建）。
    // 两端都建，PC 端行为不变（panel 常显），手机端 fab 由 CSS 隐藏。
    ensureItems();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
})();
