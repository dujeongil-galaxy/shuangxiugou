/* 网易云音乐黑胶会员邀请 · 底部通栏长条（2026-12-15 站长截图「做成长条」后改版）
   --------------------------------------------------------------------------
   为什么独立成一个脚本、不塞进公益广告位 / 蚂蚁阿福位：
     · 公益广告位（black-card-adslot.js）定位是「真实双休标杆品牌免费展示」，
       这是商业邀请返利，性质不符，且那里有 130+ 条断言钉死，改动面最大；
     · 蚂蚁阿福位（liangpei-ad.js）是「限时推广 + 点击只弹菜单不跳转」，
       与这里「点击真跳领取链接」的交互相反，混进去会打架；
     · 独立脚本 = 独立 DOM + 独立 CSS + 独立缓存号，替换/下线只动一个文件，
       不碰现有任何广告位的断言。

   过期机制（站长原话）：月卡链接每月 1 日 0 点自动失效——
     · 超过时间「不给链接、用户也看不见链接」：过期后不把 link / copyText
       写进 DOM，页面上既没有可点 href，也没有短链与口令码文本；
     · 「点击按钮直接提示已过期，等待站长替换」：过期态保留一个按钮，
       点击弹内联提示（不用 alert，避免阻塞与测试挂起）。

   下次换活动：只改下面 CONFIG 里的 brand/title/subtitle/copyText/link/
   expireAt/expiredTip，再把 index.html 里本脚本的 ?v=N 加 1。 */
(function () {
  'use strict';

  /* ============ 站长替换区：活动信息的唯一真相源 ============ */
  var CONFIG = {
    brand: '网易云音乐',
    title: '送你网易云音乐 1 月黑胶会员卡',
    subtitle: '领取享 20+ 会员权益',
    // 口令全文（含短链与口令码）：未过期时可复制、可见；过期后整段不进 DOM。
    copyText: 'http:/$Ijymye36b453a4$【復淛整段文案并咑閞「网易云音乐」，领免费会员】 黑胶邀请官 只***7 送你网易云音乐1月黑胶会员卡，领取享20+会员权益。https://163cn.tv/bow90dEk',
    // 领取短链：未过期时作为真 <a href target=_blank> 出现；过期后不渲染。
    link: 'https://163cn.tv/bow90dEk',
    // 截止时间：北京时间 2027-02-01 00:00:00（+0800）。
    // 用带时区的绝对时间，不受访客本地时区 / 系统时间格式影响。
    expireAt: '2027-02-01T00:00:00+08:00',
    // 过期后点击按钮的内联提示。
    expiredTip: '活动已过期，等待站长替换'
  };

  var DEADLINE = Date.parse(CONFIG.expireAt);
  var STYLE_ID = 'sxg-netease-vip-banner-style';
  var ROOT_ID = 'sxg-netease-vip-banner';
  var LIFT_VAR = '--sxg-vip-banner-lift';
  var banner = null;   // 当前横幅节点（重渲染时替换）
  var toastTimer = null;
  var lastLift = null; // 防 MutationObserver 自激：值没变就不再写 style

  /* 手机端 BGM 悬浮球（#sxg-bgm-btn）固定左下角，旧版 bottom 写死 78px，
     长条横幅上线后正好压在横幅左半边（站长 2026-12-15 截图）。
     这里按横幅真实顶边发布「离视口底部的距离 + 10px 呼吸位」，
     BGM 用 max(78px, var(--sxg-vip-banner-lift)) 自动上移；
     横幅关闭、过期重画、窗口缩放都会重算，不留死像素。 */
  function syncLift() {
    var lift = 0;
    var el = document.getElementById(ROOT_ID);
    if (el && el.getBoundingClientRect) {
      var rect = el.getBoundingClientRect();
      if (rect.height > 0 && rect.top < window.innerHeight && rect.bottom > 0) {
        lift = Math.max(0, Math.round(window.innerHeight - rect.top + 10));
      }
    }
    var px = lift + 'px';
    if (px !== lastLift) {
      lastLift = px;
      document.documentElement.style.setProperty(LIFT_VAR, px);
    }
  }

  /* 过期判定：时间是唯一判据，不依赖任何缓存或 localStorage——
     跨过 0 点后即使页面一直开着，定时器也会触发重渲染（见 init）。 */
  function isExpired() {
    return DEADLINE > 0 && Date.now() >= DEADLINE;
  }

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent =
      /* 2026-12-15 站长截图「这个做成长条不行吗？」：由 420px 小卡片改为
         与顶部政策条同宽（1100px）的底部通栏长条，文字在左、按钮在右。 */
      '#' + ROOT_ID + '{position:fixed;left:50%;transform:translateX(-50%);' +
        'bottom:calc(var(--sxg-bar-h,0px) + 8px);z-index:99960;' +
        'box-sizing:border-box;width:min(1100px,calc(100vw - 32px));' +
        'display:flex;align-items:center;gap:16px;' +
        'background:linear-gradient(90deg,#1f2937,#111827);color:#fff;' +
        'border:1px solid rgba(255,255,255,.12);border-radius:12px;' +
        'box-shadow:0 10px 30px rgba(0,0,0,.28);padding:10px 48px 10px 18px;' +
        'font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;' +
        'animation:nvb-in .3s ease}' +
      '@keyframes nvb-in{from{opacity:0;transform:translate(-50%,14px)}to{opacity:1;transform:translate(-50%,0)}}' +
      /* 2027-01-02 站长指令「浮层收敛」：默认折叠成小药丸标签，点击展开完整长条。
         展开态（去掉 .nvb-folded）就是上面 §96j 钉死的 1100px 底部通栏长条，形态不变。 */
      '#' + ROOT_ID + '.nvb-folded{width:auto;max-width:min(520px,calc(100vw - 32px));' +
        'padding:7px 12px 7px 16px;border-radius:999px;gap:8px;cursor:pointer}' +
      '#' + ROOT_ID + '.nvb-folded .nvb-sub,#' + ROOT_ID + '.nvb-folded .nvb-actions{display:none}' +
      '#' + ROOT_ID + '.nvb-folded .nvb-title{font-size:13px}' +
      '#' + ROOT_ID + ' .nvb-toggle{flex:0 0 auto;box-sizing:border-box;display:inline-flex;' +
        'align-items:center;justify-content:center;min-height:30px;padding:0 12px;' +
        'border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;' +
        'border:1px solid rgba(255,255,255,.22);background:rgba(255,255,255,.12);color:#fff;' +
        'font-family:inherit;transition:filter .15s}' +
      '#' + ROOT_ID + ' .nvb-toggle:hover{filter:brightness(1.12)}' +
      '#' + ROOT_ID + ' .nvb-copy{flex:1 1 auto;min-width:0;display:flex;align-items:center;' +
        'gap:10px;flex-wrap:wrap}' +
      '#' + ROOT_ID + ' .nvb-brand{flex:0 0 auto;display:inline-block;font-size:11px;font-weight:700;' +
        'letter-spacing:.04em;color:#fca5a5;border:1px solid rgba(252,165,165,.4);' +
        'border-radius:999px;padding:1px 8px}' +
      '#' + ROOT_ID + ' .nvb-title{font-size:14px;font-weight:800;line-height:1.4}' +
      '#' + ROOT_ID + ' .nvb-sub{font-size:12px;color:#cbd5e1;line-height:1.4}' +
      '#' + ROOT_ID + ' .nvb-actions{flex:0 0 auto;display:flex;gap:8px;margin-top:0}' +
      '@media (max-width:760px){' +
        '#' + ROOT_ID + '{width:calc(100vw - 20px);bottom:calc(var(--sxg-bar-h,0px) + 6px);' +
          'padding:9px 40px 9px 12px;gap:8px}' +
        '#' + ROOT_ID + ' .nvb-copy{gap:4px}' +
        '#' + ROOT_ID + ' .nvb-title{font-size:13px}' +
        '#' + ROOT_ID + ' .nvb-btn{min-height:30px;padding:0 10px;font-size:11px}' +
      '}' +
      '#' + ROOT_ID + ' .nvb-btn{box-sizing:border-box;display:inline-flex;align-items:center;' +
        'justify-content:center;min-height:32px;padding:0 13px;border-radius:8px;' +
        'font-size:12px;font-weight:700;text-decoration:none;cursor:pointer;border:0;' +
        'font-family:inherit;transition:filter .15s}' +
      '#' + ROOT_ID + ' .nvb-btn:hover{filter:brightness(1.12)}' +
      '#' + ROOT_ID + ' .nvb-btn--main{background:#ef4444;color:#fff}' +
      '#' + ROOT_ID + ' .nvb-btn--ghost{background:rgba(255,255,255,.12);color:#fff;' +
        'border:1px solid rgba(255,255,255,.22)}' +
      '#' + ROOT_ID + ' .nvb-btn--expired{background:#4b5563;color:#e5e7eb}' +
      '#' + ROOT_ID + ' .nvb-close{position:absolute;top:8px;right:10px;width:24px;height:24px;' +
        'border:0;background:transparent;color:#cbd5e1;font-size:18px;line-height:1;cursor:pointer}' +
      '#' + ROOT_ID + ' .nvb-close:hover{color:#fff}' +
      '.nvb-toast{position:fixed;left:50%;top:24px;transform:translateX(-50%);z-index:100020;' +
        'box-sizing:border-box;max-width:86vw;background:#111827;color:#fff;' +
        'border:1px solid rgba(255,255,255,.14);border-radius:10px;' +
        'box-shadow:0 8px 24px rgba(0,0,0,.3);padding:11px 16px;' +
        'font-size:13px;font-weight:700;text-align:center;' +
        'font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}';
    (document.head || document.documentElement).appendChild(st);
  }

  function showToast(msg) {
    var old = document.getElementById('nvb-toast');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var t = document.createElement('div');
    t.id = 'nvb-toast';
    t.className = 'nvb-toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (t.parentNode) t.parentNode.removeChild(t);
    }, 2600);
    // Node/jsdom 测试脚手架里别让 toast 定时器挂住进程（浏览器无 unref，天然无副作用）。
    if (toastTimer && typeof toastTimer.unref === 'function') toastTimer.unref();
  }

  // 复制口令：优先 clipboard API，失败退回 execCommand（在点击手势栈内同步执行）。
  function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          showToast('口令已复制，打开网易云音乐即可领取');
        }, function () {
          fallbackCopy(text);
        });
        return;
      }
    } catch (e) { /* 落到 execCommand */ }
    fallbackCopy(text);
  }

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('口令已复制，打开网易云音乐即可领取');
    } catch (e) {
      showToast('复制失败，请长按选择口令文本');
    }
  }

  function build() {
    var root = document.createElement('div');
    root.id = ROOT_ID;
    // 2027-01-02 站长指令：进站默认折叠，只露小药丸；点药丸或切换钮展开成长条。
    root.classList.add('nvb-folded');
    // 搜索引擎摘要排除：口令/推广文本密集，别被 Bing/Google 挑去当摘要（同公益广告位教训）。
    root.setAttribute('data-nosnippet', '');
    root.setAttribute('aria-label', '网易云音乐会员领取横幅');

    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'nvb-close';
    close.setAttribute('aria-label', '关闭横幅');
    close.textContent = '\u00d7';
    close.addEventListener('click', function () {
      if (root.parentNode) root.parentNode.removeChild(root);
      syncLift(); // 横幅关掉后 BGM 立刻回到 78px 基准位
    });
    root.appendChild(close);

    // 长条布局：文字三件套先装进左侧弹性区，按钮组再装进右侧固定区。
    var copyWrap = document.createElement('div');
    copyWrap.className = 'nvb-copy';
    root.appendChild(copyWrap);

    var brand = document.createElement('div');
    brand.className = 'nvb-brand';
    brand.textContent = CONFIG.brand;
    copyWrap.appendChild(brand);

    var title = document.createElement('div');
    title.className = 'nvb-title';
    title.textContent = CONFIG.title;
    copyWrap.appendChild(title);

    var sub = document.createElement('div');
    sub.className = 'nvb-sub';
    sub.textContent = CONFIG.subtitle;
    copyWrap.appendChild(sub);

    // 折叠/展开切换钮：折叠态只露「展开 ▴」，展开后变「收起 ▾」。
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'nvb-toggle';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', '展开或收起横幅');
    toggle.textContent = '展开 \u25b4';
    function setFolded(fold) {
      root.classList.toggle('nvb-folded', fold);
      toggle.textContent = fold ? '展开 \u25b4' : '收起 \u25be';
      toggle.setAttribute('aria-expanded', fold ? 'false' : 'true');
      syncLift(); // 折叠/展开改变横幅几何，BGM 与右列立即跟随
    }
    toggle.addEventListener('click', function (e) {
      e.stopPropagation();
      setFolded(!root.classList.contains('nvb-folded'));
    });
    root.appendChild(toggle);
    // 折叠态点整条药丸也能展开（× 关闭不受影响）。
    root.addEventListener('click', function (e) {
      if (root.classList.contains('nvb-folded') && e.target !== close && !close.contains(e.target)) setFolded(false);
    });

    var actions = document.createElement('div');
    actions.className = 'nvb-actions';
    root.appendChild(actions);

    if (isExpired()) {
      // 过期态：不写 link、不写 copyText —— 页面上既没有链接也没有口令码。
      sub.textContent = CONFIG.expiredTip;
      var expiredBtn = document.createElement('button');
      expiredBtn.type = 'button';
      expiredBtn.className = 'nvb-btn nvb-btn--expired';
      expiredBtn.textContent = '活动已结束';
      expiredBtn.addEventListener('click', function () {
        showToast(CONFIG.expiredTip);
      });
      actions.appendChild(expiredBtn);
    } else {
      // 未过期态：领取按钮是真 <a href target=_blank>，点击新标签页打开领取短链。
      var main = document.createElement('a');
      main.className = 'nvb-btn nvb-btn--main';
      main.href = CONFIG.link;
      main.target = '_blank';
      main.rel = 'noopener noreferrer';
      main.textContent = '领取会员';
      main.setAttribute('aria-label', '在新标签页打开网易云音乐会员领取链接');
      actions.appendChild(main);

      var copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'nvb-btn nvb-btn--ghost';
      copy.textContent = '复制口令';
      copy.addEventListener('click', function () {
        copyText(CONFIG.copyText);
      });
      actions.appendChild(copy);
    }

    return root;
  }

  function render() {
    var old = document.getElementById(ROOT_ID);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    banner = build();
    document.body.appendChild(banner);
    syncLift();
  }

  function init() {
    if (!document.body) return;
    injectStyle();
    render();
    // 字体/文案晚到会改变横幅高度，下一帧再校一次；rAF 在 Node 测试里降级为 setTimeout。
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncLift);
    else {
      var rafTimer = setTimeout(syncLift, 0);
      if (rafTimer && typeof rafTimer.unref === 'function') rafTimer.unref();
    }
    window.addEventListener('resize', syncLift);
    window.addEventListener('load', syncLift);

    /* liangpei-ad.js 晚于本脚本写 --sxg-bar-h，横幅会被整条上移；
       只靠 render/load 时算一次会拿到旧位置（本机 CDP 实测 BGM 仍压住横幅）。
       监听根元素 style 变化即可跟随广告占位，lastLift 去重防自激。 */
    if (typeof MutationObserver === 'function') {
      var liftObserver = new MutationObserver(syncLift);
      liftObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
    }

    // 页面一直开着跨过 0 点：每分钟校一次，到期自动重渲染成过期态
    //（链接/口令从 DOM 撤掉）。分钟级足够，且不会用超长 setTimeout 挂住测试进程。
    var checkTimer = setInterval(function () {
      if (isExpired() && banner && document.getElementById(ROOT_ID) === banner) {
        // 只在仍处于未过期渲染态时才需要重画；用领取按钮是否存在判定。
        if (banner.querySelector('.nvb-btn--main')) render();
      }
    }, 60000);
    // Node/jsdom 里 unref，避免测试脚手架因这个常驻轮询无法退出。
    if (checkTimer && typeof checkTimer.unref === 'function') checkTimer.unref();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
