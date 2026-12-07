/* ==========================================================================
   favorite-site.js —— 右侧悬浮列「收藏本站」入口 + 二选一弹窗（2026-12-07）
   --------------------------------------------------------------------------
   站长指令（2026-12-07）：
     「去新增一个收藏本站，点击之后先弹窗，给两种选择，第一是浏览器收藏，
       第二是创建桌面快捷方式。」

   实现纪律（守住项目红线）：
     1) 只新增本文件 + 在 index.html 挂一个 defer script；绝不改压缩 bundle。
     2) 按钮只建一枚、弹窗只建一个、样式只注入一次（幂等，重复执行无副作用）。
     3) 按钮本身不写死 bottom / right —— 交给 float-stack-scale.js 收进右侧
        竖列（桌面）与 fab-dock.js 收进 dock（窄屏），避免回到逐点魔数年代。
     4) 浏览器不允许 JS 直接把站点写进书签栏，所以「浏览器收藏」给的是
        可操作步骤 + 一键复制网址，不谎称已经替用户收藏成功。
     5) 「创建桌面快捷方式」不生成 .url 文件——Edge/Chrome 会把它强制
        改名为 .download，且手机上根本没「桌面文件夹」这回事。改为按
        平台给可操作步骤：PC 按 Ctrl + S；iOS Safari 走「分享 → 添加到
        主屏幕」；安卓浏览器走「菜单 → 添加到主屏幕」。鸿蒙不单独适配。
   ========================================================================== */
(function () {
  'use strict';

  var BTN_ID = 'sxg-favorite-btn';
  var MODAL_ID = 'sxg-favorite-modal';
  var STYLE_ID = 'sxg-favorite-style';
  var SITE_URL = 'https://dujeongil-galaxy.github.io/shuangxiugou/';
  var SITE_NAME = '双休购 · ShuangxiuGo';

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      /* 按钮基础样式：竖列补丁 / dock 会盖掉尺寸与配色，这里只管可点击的形 */
      '#' + BTN_ID + '{display:inline-flex;align-items:center;justify-content:center;',
      '  height:40px;padding:0 15px;border:1.5px solid #F59E0B;border-radius:20px;',
      '  background:#fff;color:#B45309;font:600 13px/1 system-ui,-apple-system,',
      '  "PingFang SC","Microsoft YaHei",sans-serif;white-space:nowrap;cursor:pointer;',
      '  -webkit-tap-highlight-color:transparent}',
      '#' + BTN_ID + ':focus-visible{outline:2px solid #F59E0B;outline-offset:2px}',
      /* 弹窗 */
      '#' + MODAL_ID + '{position:fixed;inset:0;z-index:12000;display:none;',
      '  align-items:center;justify-content:center;padding:18px;',
      '  background:rgba(15,23,42,.55);font:15px/1.6 system-ui,-apple-system,',
      '  "PingFang SC","Microsoft YaHei",sans-serif}',
      '#' + MODAL_ID + '.is-open{display:flex}',
      '#' + MODAL_ID + ' .sxf-card{position:relative;width:min(420px,100%);',
      '  background:#fff;color:#111827;border-radius:18px;padding:24px 22px 20px;',
      '  box-shadow:0 20px 60px rgba(0,0,0,.28)}',
      '#' + MODAL_ID + ' .sxf-close{position:absolute;top:10px;right:12px;',
      '  width:30px;height:30px;border:none;border-radius:50%;background:#f3f4f6;',
      '  color:#4b5563;font-size:18px;line-height:30px;cursor:pointer}',
      '#' + MODAL_ID + ' .sxf-title{margin:0 36px 6px 0;font-size:19px;font-weight:800;color:#0F766E}',
      '#' + MODAL_ID + ' .sxf-sub{margin:0 0 16px;color:#6b7280;font-size:13px}',
      '#' + MODAL_ID + ' .sxf-choice{display:block;width:100%;text-align:left;',
      '  margin:0 0 10px;padding:12px 14px;border:1.5px solid #d1d5db;',
      '  border-radius:12px;background:#f9fafb;color:#111827;cursor:pointer;',
      '  transition:border-color .16s,background-color .16s}',
      '#' + MODAL_ID + ' .sxf-choice:hover,#' + MODAL_ID + ' .sxf-choice:focus-visible{',
      '  border-color:#10B981;background:#ecfdf5;outline:none}',
      '#' + MODAL_ID + ' .sxf-choice b{display:block;font-size:15px;margin-bottom:2px}',
      '#' + MODAL_ID + ' .sxf-choice span{display:block;color:#6b7280;font-size:12px}',
      '#' + MODAL_ID + ' .sxf-result{margin:8px 0 0;padding:12px 14px;',
      '  border-radius:12px;background:#ecfdf5;color:#065f46;font-size:13px;',
      '  word-break:break-all}',
      '#' + MODAL_ID + ' .sxf-copy{margin-top:12px;padding:8px 14px;border:none;',
      '  border-radius:10px;background:#0F766E;color:#fff;font-weight:700;cursor:pointer}',
      '@media (prefers-color-scheme:dark){',
      '  #' + MODAL_ID + ' .sxf-card{background:#1f2937;color:#e5e7eb}',
      '  #' + MODAL_ID + ' .sxf-title{color:#5eead4}',
      '  #' + MODAL_ID + ' .sxf-choice{background:#111827;color:#e5e7eb;border-color:#374151}',
      '  #' + MODAL_ID + ' .sxf-choice span{color:#9ca3af}',
      '  #' + MODAL_ID + ' .sxf-sub{color:#9ca3af}',
      '}'
    ].join('');
    document.head.appendChild(st);
  }

  function ensureButton() {
    if (document.getElementById(BTN_ID)) return;
    ensureStyle();
    var b = document.createElement('button');
    b.id = BTN_ID;
    b.type = 'button';
    b.textContent = '收藏本站';
    b.setAttribute('aria-label', '收藏本站（浏览器书签或桌面快捷方式）');
    b.setAttribute('data-sxg-favorite-btn', '1');
    b.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      open();
    });
    document.body.appendChild(b);
  }

  function ensureModal() {
    var m = document.getElementById(MODAL_ID);
    if (m) return m;
    ensureStyle();
    m = document.createElement('div');
    m.id = MODAL_ID;
    m.setAttribute('role', 'dialog');
    m.setAttribute('aria-modal', 'true');
    m.setAttribute('aria-label', '收藏本站');
    m.innerHTML = ''
      + '<div class="sxf-card">'
      + '<button type="button" class="sxf-close" data-sxg-favorite-close aria-label="关闭">×</button>'
      + '<h2 class="sxf-title">收藏本站</h2>'
      + '<p class="sxf-sub">选择一种方式，随时回来查双休评级</p>'
      + '<button type="button" class="sxf-choice" data-sxg-favorite-choice="browser">'
      + '<b>浏览器收藏</b><span>把本站加入书签栏，下次从浏览器直接打开</span></button>'
      + '<button type="button" class="sxf-choice" data-sxg-favorite-choice="shortcut">'
      + '<b>创建桌面快捷方式</b><span>手机加到主屏幕，电脑按 Ctrl+S 存到桌面</span></button>'
      + '<div class="sxf-result" hidden></div>'
      + '</div>';
    document.body.appendChild(m);

    m.addEventListener('click', function (e) {
      var t = e.target;
      if (t === m || (t && t.getAttribute && t.getAttribute('data-sxg-favorite-close') !== null)) {
        close();
        return;
      }
      var choice = t && t.closest ? t.closest('[data-sxg-favorite-choice]') : null;
      if (choice) {
        var which = choice.getAttribute('data-sxg-favorite-choice');
        if (which === 'browser') showBrowser();
        else if (which === 'shortcut') makeShortcut();
      }
    });
    return m;
  }

  function showResult(text) {
    var m = document.getElementById(MODAL_ID);
    if (!m) return;
    var box = m.querySelector('.sxf-result');
    if (!box) return;
    box.textContent = text;
    box.hidden = false;
  }

  function showBrowser() {
    /* 浏览器不开放「写书签」API，不能谎称已收藏；给可操作的步骤 + 复制网址。 */
    var isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');
    var keys = isMac ? '⌘ + D' : 'Ctrl + D';
    showResult('请用浏览器收藏本页：按 ' + keys + '，或点浏览器菜单里的「收藏 / 书签」。本站地址：' + SITE_URL);
    var m = document.getElementById(MODAL_ID);
    if (!m || m.querySelector('.sxf-copy')) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'sxf-copy';
    btn.textContent = '复制网址';
    btn.setAttribute('data-sxg-favorite-copy', '1');
    btn.addEventListener('click', function () {
      var done = function () { showResult('网址已复制：' + SITE_URL + '（粘贴到浏览器地址栏即可打开）'); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(SITE_URL).then(done, function () { showResult('复制失败，请手动复制：' + SITE_URL); });
      } else {
        showResult('请手动复制网址：' + SITE_URL);
      }
    });
    m.querySelector('.sxf-card').appendChild(btn);
  }

  /* 站长 2026-12-07 拍板：不生成 .url 文件。
     ① Edge/Chrome 会把 .url 下载强制改名 .download（实测变成
        「双休购 shuangxiugo .download」），体验差；
     ② 手机端根本没有「桌面文件夹」，.url 在 iOS/安卓上打不开。
     所以改成按平台给出**可照做的步骤**：PC 用 Ctrl+S 存网页到桌面；
     iOS Safari「分享 → 添加到主屏幕」；安卓「菜单 → 添加到主屏幕」。
     鸿蒙不单独适配（走通用提示）。 */
  function makeShortcut() {
    var ua = navigator.userAgent || '';
    var isIOS = /iPad|iPhone|iPod/.test(ua)
      || (/Macintosh/.test(ua) && 'ontouchend' in document);
    var isAndroid = /Android/.test(ua);
    var isMac = /Macintosh|Mac OS X/.test(ua) && !isIOS;

    if (isIOS) {
      showResult('iPhone/iPad：用 Safari 打开本站 → 点底部「分享」按钮 → 选「添加到主屏幕」'
        + ' → 右上角「添加」。回到主屏幕就有图标了。本站地址：' + SITE_URL);
      return;
    }
    if (isAndroid) {
      showResult('安卓：用浏览器打开本站 → 点右上角「⋮」菜单 → 选「添加到主屏幕」'
        + '（有的浏览器叫「添加到桌面」）。回到桌面就有图标了。本站地址：' + SITE_URL);
      return;
    }
    /* PC（含鸿蒙桌面 UA）：存网页到桌面即可，不依赖任何下载文件。 */
    showResult('电脑：在本页按 ' + (isMac ? '⌘ + S' : 'Ctrl + S')
      + ' → 保存位置选「桌面」→ 保存。桌面上就会出现本站网页，双击即可打开。'
      + '本站地址：' + SITE_URL);
  }

  function open() {
    ensureModal();
    var m = document.getElementById(MODAL_ID);
    if (!m) return;
    /* 每次打开都回到二选一首页，不残留上一次的操作结果。 */
    var result = m.querySelector('.sxf-result');
    if (result) { result.textContent = ''; result.hidden = true; }
    var copy = m.querySelector('.sxf-copy');
    if (copy && copy.parentNode) copy.parentNode.removeChild(copy);
    m.classList.add('is-open');
  }

  function close() {
    var m = document.getElementById(MODAL_ID);
    if (m) m.classList.remove('is-open');
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' || e.keyCode === 27) close();
  });

  window.SXGFavoriteSite = {
    open: open, close: close, ensureButton: ensureButton,
    SITE_URL: SITE_URL, BTN_ID: BTN_ID, MODAL_ID: MODAL_ID
  };

  function boot() {
    ensureButton();
    ensureModal();
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
