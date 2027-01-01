/* ==========================================================================
   首页「热点提醒」弹窗（2026-12-16 站长交办；2027-01-01 版本切换改造）
   --------------------------------------------------------------------------
   背景：2026 年 12 月，一款叫「苹果糖」的冬季网红甜品走红，多家连锁茶饮品牌
   跟风上架；网友围观后厨直播后集中表达对店员的心疼（高温熬糖、烫伤、备货拉长、
   售后扣钱），相关话题冲上热搜。本站借这起公开讨论，登记一条面向消费者的提醒。

   2027-01-01 站长指令：
     · 默认篇（最新文章）全文替换为华为终端 C→D 人工降级统一正文，单一真相源在
       d-grade-unified-note.js（与首页华为卡备注、问界卡备注同源）；
     · 当前这篇苹果糖提醒保留为「上一篇文章」，不删稿；
     · 在弹窗右上角 × 左侧（站长红线标注位）加一枚版本切换按钮：
       默认篇显示「查看上一篇文章」，点开旧篇后同一位置改为「查看最新文章」；
       每次打开弹窗都从最新篇开始，不做本地记忆。

   站规口径（沿用 BYD 公益提醒 / 各红框补丁的既定纪律）：
     · 只陈述公开报道可核查的事实 + 店员自述，附可点原文链接，事实以原文为准；
     · 不作违法违规认定，不对劳动关系 / 工伤责任作法律定性；
     · 当事人 / 门店匿名处理：正文不写具体店名、不写店员身份姓名（脱敏偏好）；
     · 剧情演绎类短视频（片尾标注「剧情需要、仅供娱乐」）只作内部判据，不写进
       访客可见正文，也不挂播放链接；
     · 根节点挂 data-nosnippet，避免 Bing / Google 把弹窗文案摘成站点搜索摘要；
     · 显隐记忆用 sessionStorage（刷新保留、关标签页清空），绝不写 localStorage。

   层级：z-index 100005 —— 高于旧公益弹窗 .dyp（100000），低于分享弹窗
   （100010）与 toast（100020），避免分享面板被本弹窗盖住。

   弹出口径：同一标签页会话内只弹一次；首次进入延迟 1.2s 自动弹出；
   × / 点遮罩 / Esc 均可关闭（不设 8 秒锁定、不强制勾选——那套是旧公益长文专用）。
   ========================================================================== */
(function () {
  'use strict';

  /* ── 单一真相源：验收期间改这里即可，不必动构建逻辑 ───────────────────── */
  var CONFIG = {
    tag: '热点提醒',
    title: '华为终端 D 级：站长人工介入说明',
    prevTitle: '一颗苹果糖的热闹，不该让后厨的人先扛',
    // 分享文案：点「我要分享此提醒」时临时写进 og:description，开完即还原。
    shareText:
      '双休购·站长人工定档：华为终端原评级 C 级（AI 原判）→ 站长人工介入，强制降为 D 级；具体判据与审查记录见站内人工干预记录。',
    prevShareText:
      '双休购·热点提醒《一颗苹果糖的热闹，不该让后厨的人先扛》：网红甜品背后，' +
      '额外工作量、烫伤风险和售后扣钱，是否对应了相应的人手、培训与报酬。',
    sessionKey: 'sxg_applecandy_shown',
    delayMs: 1200
  };

  var BTN_NEXT = '查看上一篇文章';
  var BTN_PREV = '查看最新文章';

  // 来源链接（上一篇文章：公开报道转载镜像；正文已注明原始出品媒体）。
  var SOURCES = [
    {
      label: '北京日报客户端锐评《“我看见你了”，也很甜》',
      href: 'http://m.toutiao.com/group/7719534692604625471/'
    },
    {
      label: '综合报道（中国青年报 / 极目新闻 / 大象新闻 / 北京日报 / 红星新闻）：《“网友喊话下架苹果糖”，冲上热搜》',
      href: 'http://m.toutiao.com/group/7719497653758755343/'
    }
  ];

  // 上一篇文章正文（苹果糖热点提醒，留档供「查看上一篇文章」回看）
  var LEGACY_ARTICLE_HTML = [
    '<p>最近一款叫「苹果糖」的冬季甜品走红，多家连锁茶饮品牌跟风上架。' +
      '这一次网友刷屏的重点不是它好不好吃，而是——做这杯甜品的人。</p>',

    '<ul class="sxg-ac__points">' +
      '<li>这杯甜品要在门店现场开火熬糖：糖浆需熬到约 155℃ 才能裹上苹果，' +
      '要一直盯守、快速裹糖，火候和湿度稍有差池，糖壳就容易变软发黏。' +
      '据媒体 12 月 14 日对郑州门店的实地探访，门店工作人员称确有同事手部被烫伤，' +
      '医药费由门店支付。</li>' +
      '<li>有店员自述备货时间被拉长、学做新品的过程很崩溃；后厨直播画面里，' +
      '店员围着熬糖锅手忙脚乱。讨论集中在三件事：额外的工作量、烫伤风险、' +
      '外卖途中糖化后的售后扣钱——这些是否对应了相应的人手、培训和报酬。</li>' +
      '<li>媒体评论指出，消费者的目光正从货架伸向后厨：用工方式、培训投入、' +
      '劳动保障都在被审视；上新速度不该跑赢对人的基本照顾。</li>' +
    '</ul>',

    '<p class="sxg-ac__stance">我们不反对品牌出新品。只是想提醒一句：一款产品如果要靠店员加班、' +
      '烫伤、自己扛售后才做得出来，那它热闹流量背后的成本，算得是否公平，' +
      '值得下单之前先想一想。</p>'
  ].join('');

  var SOURCES_HTML = SOURCES.map(function (s) {
    return '<li><a href="' + s.href + '" target="_blank" rel="noopener noreferrer">' +
      s.label + '</a></li>';
  }).join('');

  var LEGACY_DISCLAIMER_HTML =
    '<p class="sxg-ac__disclaimer"><strong>备注：本站不认定任何品牌存在违法违规，' +
    '也不对劳动关系、工伤责任作法律定性；烫伤、工作量等表述均来自公开报道与店员自述，' +
    '事实以原文为准。门店与当事人信息已做匿名处理。</strong></p>';

  var LEGACY_SIGN_HTML =
    '<p class="sxg-ac__sign">双休购 · 热点提醒<br>2026 年 12 月 16 日</p>';
  var LATEST_SIGN_HTML =
    '<p class="sxg-ac__sign">双休购 · 站长人工定档<br>2027 年 1 月 1 日</p>';

  function latestArticleHtml() {
    return window.SXG_D_GRADE_UNIFIED
      ? window.SXG_D_GRADE_UNIFIED.html
      : '<p>原评级：C级（AI原判）→ 站长人工介入，强制降为D级。该档位不由AI自动判定，属于站长依据人工审查作出的独立结论。</p>';
  }

  /* ── 样式（自包含注入，类名前缀 sxg-ac-，不碰旧 .dyp 规则）────────────── */
  var CSS = [
    '.sxg-ac{position:fixed;inset:0;z-index:100005;display:none;pointer-events:none;' +
      'font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}',
    '.sxg-ac.is-open{display:block}',
    '.sxg-ac *,.sxg-ac *::before,.sxg-ac *::after{box-sizing:border-box}',
    '.sxg-ac__mask{position:absolute;inset:0;background:rgba(24,20,16,.22);' +
      'pointer-events:auto;animation:sxg-ac-fade .22s ease}',
    '@keyframes sxg-ac-fade{from{opacity:0}to{opacity:1}}',
    '.sxg-ac__panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);' +
      'width:min(92vw,420px);max-width:100vw;max-height:86vh;overflow-y:auto;' +
      'padding:26px 24px 20px;border-radius:16px;background:#fffaf5;' +
      'box-shadow:0 24px 70px rgba(0,0,0,.28);pointer-events:auto;' +
      'animation:sxg-ac-pop .26s cubic-bezier(.2,.9,.3,1.1)}',
    '@keyframes sxg-ac-pop{from{opacity:0;transform:translate(-50%,-46%) scale(.96)}' +
      'to{opacity:1;transform:translate(-50%,-50%) scale(1)}}',
    '.sxg-ac__x{position:absolute;top:10px;right:max(10px,env(safe-area-inset-right,0px));' +
      'width:32px;height:32px;padding:0;border:0;border-radius:999px;background:rgba(42,38,32,.06);' +
      'color:#7d7367;font-size:20px;line-height:1;cursor:pointer;transition:background .15s,color .15s}',
    '.sxg-ac__x:hover{background:rgba(42,38,32,.12);color:#2a2620}',
    // 站长红线标注位：× 左侧的版本切换药丸按钮（沿用 dyp-version-toggle 同款配色）
    '.sxg-ac__prev{position:absolute;top:10px;right:calc(max(10px,env(safe-area-inset-right,0px)) + 40px);' +
      'height:32px;padding:0 12px;border:1px solid #b9d7c9;border-radius:999px;' +
      'background:#eef7f1;color:#2e8b6f;font-size:12px;font-weight:700;' +
      'line-height:30px;white-space:nowrap;cursor:pointer;' +
      'transition:background .15s,color .15s,border-color .15s}',
    '.sxg-ac__prev:hover{background:#dcefe4;border-color:#93c6b1;color:#226b54}',
    '.sxg-ac__prev:active{transform:scale(.97)}',
    '.sxg-ac__tag{display:inline-flex;align-items:center;width:fit-content;max-width:100%;' +
      'margin-bottom:12px;padding:4px 12px;border-radius:999px;background:#d9eee5;color:#2e8b6f;' +
      'font-size:12px;font-weight:700;line-height:1.5}',
    '.sxg-ac__title{margin:0 34px 10px 0;font-size:19px;font-weight:800;line-height:1.45;color:#2a2620}',
    '.sxg-ac__panel p{margin:0 0 12px;font-size:13.5px;line-height:1.8;color:#4a443c}',
    '.sxg-ac__panel p strong{color:#991b1b;font-weight:800}',
    '.sxg-ac__points{margin:0 0 14px;padding:0;list-style:none}',
    '.sxg-ac__points li{position:relative;padding:7px 0 7px 22px;border-bottom:1px dashed #e8dfd3;' +
      'font-size:13.5px;line-height:1.65;color:#4a443c}',
    '.sxg-ac__points li:last-child{border-bottom:0}',
    '.sxg-ac__points li::before{content:"";position:absolute;left:4px;top:15px;width:6px;height:6px;' +
      'border-radius:999px;background:#3dad8a}',
    '.sxg-ac__stance{background:#f1f5f9;border-left:3px solid #2e8b6f;border-radius:8px;padding:10px 12px}',
    '.sxg-ac__sources{margin:14px 0;padding:0;list-style:none}',
    '.sxg-ac__sources li{margin:6px 0;font-size:12.5px;line-height:1.6}',
    '.sxg-ac__sources a{color:#2e8b6f;text-decoration:none;word-break:break-all}',
    '.sxg-ac__sources a:hover{text-decoration:underline}',
    '.sxg-ac__disclaimer{margin-top:12px;padding:10px 12px;background:#fef3c7;border:1px solid #fbbf24;' +
      'border-radius:8px;color:#92400e;font-size:12px;line-height:1.7}',
    '.sxg-ac__sign{margin-top:14px;text-align:center;font-size:12px;color:#9c9388}',
    '.sxg-ac__acts{display:flex;gap:8px;margin-top:16px}',
    '.sxg-ac__share{flex:1;min-height:42px;border:0;border-radius:12px;background:#2e8b6f;color:#fff;' +
      'font-size:14px;font-weight:700;cursor:pointer;transition:background .15s}',
    '.sxg-ac__share:hover{background:#257359}',
    '@media (max-width:420px){.sxg-ac__panel{padding:22px 18px 16px}.sxg-ac__title{font-size:17px}' +
      '.sxg-ac__prev{height:30px;line-height:28px;padding:0 9px;font-size:11px}}'
  ].join('');

  var box = null;
  var currentVersion = 'new'; // 每次打开弹窗都从最新篇开始，不做持久化记忆

  function injectStyle() {
    if (document.getElementById('sxg-ac-style')) return;
    var s = document.createElement('style');
    s.id = 'sxg-ac-style';
    s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }

  function render() {
    if (!box) return;
    var isNew = currentVersion === 'new';
    var titleEl = box.querySelector('.sxg-ac__title');
    var bodyEl = box.querySelector('.sxg-ac__body');
    var sourcesEl = box.querySelector('.sxg-ac__sources');
    var extraEl = box.querySelector('.sxg-ac__extra');
    var signEl = box.querySelector('.sxg-ac__sign');
    var toggleBtn = box.querySelector('.sxg-ac__prev');

    titleEl.textContent = isNew ? CONFIG.title : CONFIG.prevTitle;
    bodyEl.innerHTML = isNew ? latestArticleHtml() : LEGACY_ARTICLE_HTML;
    sourcesEl.innerHTML = isNew ? '' : SOURCES_HTML;
    sourcesEl.style.display = isNew ? 'none' : '';
    extraEl.innerHTML = isNew ? '' : LEGACY_DISCLAIMER_HTML;
    signEl.innerHTML = isNew ? LATEST_SIGN_HTML : LEGACY_SIGN_HTML;
    toggleBtn.textContent = isNew ? BTN_NEXT : BTN_PREV;
    toggleBtn.setAttribute('title', isNew ? CONFIG.prevTitle : CONFIG.title);
    toggleBtn.setAttribute('aria-label', isNew ? BTN_NEXT + '：' + CONFIG.prevTitle : BTN_PREV + '：' + CONFIG.title);
  }

  function build() {
    box = document.createElement('div');
    box.className = 'sxg-ac';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'false');
    box.setAttribute('aria-labelledby', 'sxg-ac-title');
    // 必应 / Google 摘要排除：属性必须在 appendChild 之前挂上（PITFALLS §63/92）。
    box.setAttribute('data-nosnippet', '');

    box.innerHTML =
      '<div class="sxg-ac__mask"></div>' +
      '<div class="sxg-ac__panel">' +
        '<button class="sxg-ac__prev" type="button">' + BTN_NEXT + '</button>' +
        '<button class="sxg-ac__x" type="button" aria-label="关闭">&times;</button>' +
        '<div class="sxg-ac__tag">' + CONFIG.tag + '</div>' +
        '<h3 class="sxg-ac__title" id="sxg-ac-title"></h3>' +
        '<div class="sxg-ac__body"></div>' +
        '<ul class="sxg-ac__sources"></ul>' +
        '<div class="sxg-ac__extra"></div>' +
        '<div class="sxg-ac__sign"></div>' +
        '<div class="sxg-ac__acts">' +
          '<button type="button" class="sxg-ac__share">我要分享此提醒</button>' +
        '</div>' +
      '</div>';

    box.querySelector('.sxg-ac__x').onclick = close;
    box.querySelector('.sxg-ac__mask').onclick = close;
    box.querySelector('.sxg-ac__share').addEventListener('click', onShare);
    box.querySelector('.sxg-ac__prev').addEventListener('click', function () {
      currentVersion = currentVersion === 'new' ? 'old' : 'new';
      render();
      var panel = box.querySelector('.sxg-ac__panel');
      if (panel) panel.scrollTop = 0;
    });

    document.body.appendChild(box);
    render();
  }

  function onShare() {
    if (!window.SXGShare || !window.SXGShare.open) return;
    var od = document.querySelector('meta[property="og:description"]');
    var prev = od ? od.getAttribute('content') : '';
    var text = currentVersion === 'new' ? CONFIG.shareText : CONFIG.prevShareText;
    if (od) od.setAttribute('content', text);
    try { window.SXGShare.open(); } finally {
      if (od) od.setAttribute('content', prev);
    }
  }

  function open() {
    if (!box) build();
    currentVersion = 'new';
    render();
    box.classList.add('is-open');
    markSessionShown();
  }

  function close() {
    if (box) box.classList.remove('is-open');
  }

  function onKey(e) {
    if (e.key === 'Escape') close();
  }
  document.addEventListener('keydown', onKey);

  /* sessionStorage：刷新保留、关标签页清空；只在真正弹出后记标记。 */
  function sessionAlreadyShown() {
    try { return sessionStorage.getItem(CONFIG.sessionKey) === '1'; } catch (e) { return false; }
  }
  function markSessionShown() {
    try { sessionStorage.setItem(CONFIG.sessionKey, '1'); } catch (e) {}
  }

  function init() {
    if (sessionAlreadyShown()) return;
    setTimeout(open, CONFIG.delayMs);
  }

  injectStyle();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* ── 自测导出 ── */
  window.SXGAppleCandyNotice = {
    BTN_NEXT: BTN_NEXT,
    BTN_PREV: BTN_PREV,
    CONFIG: CONFIG,
    getVersion: function () { return currentVersion; },
    render: render,
    open: open,
    close: close
  };
})();
