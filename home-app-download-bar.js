/**
 * 首页 App 下载横条补丁（home-app-download-bar.js）
 *
 * 2026-12-30 站长指令：首页三 tab 下方、搜索框上方插入一条 App 下载横条：
 *   文案「手机查企业更方便，下载双休购企业数据App（仅限Android，鸿蒙未经过测试）」
 *   两个按钮「百度网盘下载」「夸克网盘下载」，新窗口打开；
 *   下方一左一右两张扫码卡（左百度、右夸克），与 notes.html .apk-dl__qr 同款。
 *   不挤顶部按钮、不改其他 UI。
 *
 * 2026-12-30 站长追加（手机端压缩）：max-width:767px 隐藏扫码卡、文案完整换行不截断、
 *   两枚按钮等宽并排且名称与完整提取码上下两行清晰显示、压低内外边距，
 *   确保三 tab 下搜索框在手机首屏可见；≥768px 桌面端保持左右双卡扫码布局完全不变。
 *   2026-12-30 站长再修断行位置：文案在「（仅限」处劈开括号说明，拆成 COPY_MAIN +
 *   COPY_NOTE 两段，手机端 .sxg-apk-copy-note 设 inline-block + nowrap，让整段括号
 *   说明作为整体换行（不会从「（仅限」后拆开），文案全文与桌面端显示均不变。
 *   2026-12-30 站长要求：下载区文字（文案 + 桌面扫码卡文字）换楷体加粗，按钮字体不改。
 *
 * 二维码资产（均 ECC H、1024px 满幅、96px 缩略图 jsQR 解码自检通过）：
 *   assets/qr-baidu-v1000.png —— 参照站长给的夸克分享弹窗二维码样式：黑白码 + 中心白色圆角方块 +
 *     百度网盘真实彩色云朵 Logo（取自本机百度网盘程序图标 assets/logo/baidu-netdisk-mark.png）。
 *   assets/qr-quark-v1000.png —— 同款样式 + 站长截图原版夸克云朵 Logo（assets/logo/quark-share-mark.png）。
 *
 * 铁律：绝不改压缩 bundle（assets/index-YthXZ9eP.js）；与 home-tabs-patch.js 同款
 * 运行时 DOM 补丁 + 幂等 + MutationObserver 自愈，React 重渲染后也能挂回原位。
 */
(function () {
  'use strict';
  var BAR_ID = 'sxg-app-download-bar';
  var COPY_MAIN = '手机查企业更方便，下载双休购企业数据App';
  var COPY_NOTE = '（仅限Android，鸿蒙未经过测试）';
  var COPY = COPY_MAIN + COPY_NOTE;
  var BAIDU_URL = 'https://pan.baidu.com/s/122sY_cV0IPNhnXmk_bgNhw';
  var QUARK_URL = 'https://pan.quark.cn/s/2b28e5c93b11';
  var LINKS = [
    { name: '百度网盘下载', href: BAIDU_URL, code: '6q78', qr: './assets/qr-baidu-v1000.png',
      alt: '百度网盘扫码下载 双休购企业数据App（提取码 6q78）', qrLabel: '百度网盘扫码' },
    { name: '夸克网盘下载', href: QUARK_URL, code: 'B87q', qr: './assets/qr-quark-v1000.png',
      alt: '夸克网盘扫码下载 双休购企业数据App（提取码 B87q）', qrLabel: '夸克网盘扫码' }
  ];
  var STYLE_ID = 'sxg-app-download-bar-style';
  // 首页 Tailwind 是预编译产物，未包含补丁新用的若干工具类，故自带作用域 CSS，
  // 配色/圆角/字号沿用首页卡片（白底 rounded-2xl border-slate-200 shadow-sm + emerald-600）。
  var CSS = [
    '#sxg-app-download-bar{max-width:1152px;margin:0 auto;padding:16px 16px 0;box-sizing:border-box;font-family:inherit}',
    '#sxg-app-download-bar *{box-sizing:border-box}',
    '#sxg-app-download-bar .sxg-apk-card{background:#fff;padding:16px;border:1px solid #e2e8f0;border-radius:16px;box-shadow:0 1px 2px rgba(15,23,42,.05);display:flex;flex-direction:column;gap:12px}',
    '#sxg-app-download-bar .sxg-apk-main{display:flex;flex-direction:column;gap:8px;min-width:0}',
    '@media(min-width:768px){#sxg-app-download-bar .sxg-apk-main{flex-direction:row;align-items:center;justify-content:space-between;gap:12px}}',
    '#sxg-app-download-bar .sxg-apk-copy{font-size:13px;font-weight:600;color:#334155;line-height:1.6}',
    '@media(min-width:640px){#sxg-app-download-bar .sxg-apk-copy{font-size:14px}}',
    '#sxg-app-download-bar .sxg-apk-btns{display:flex;flex-wrap:wrap;gap:8px;flex-shrink:0}',
    '#sxg-app-download-bar .sxg-apk-btn{display:inline-flex;align-items:center;justify-content:center;gap:4px;padding:8px 12px;border-radius:12px;font-size:12px;font-weight:700;color:#fff;background:#059669;text-decoration:none;white-space:nowrap;transition:background .15s}',
    '#sxg-app-download-bar .sxg-apk-btn:hover{background:#047857;color:#fff}',
    '@media(min-width:640px){#sxg-app-download-bar .sxg-apk-btn{font-size:14px}}',
    '#sxg-app-download-bar .sxg-apk-code{font-size:10px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;opacity:.9;margin-left:4px}',
    /* 一左一右两张扫码卡，与 notes.html .apk-dl__qr 同款：左百度、右夸克（桌面端） */
    '#sxg-app-download-bar .sxg-apk-qrs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
    /* 2026-12-30 改版：手机端隐藏二维码卡，文案完整换行不截断，
       两按钮等宽并排且名称与完整提取码上下两行显示（12px / 10px 清晰可读）。
       横条随全宽 body 自然铺满，不再写死 100vw；≥768px 桌面端双卡扫码不动。 */
    '@media(max-width:767px){'
      + '#sxg-app-download-bar{padding:8px 12px 0}'
      + '#sxg-app-download-bar .sxg-apk-card{padding:10px;gap:8px;border-radius:12px}'
      + '#sxg-app-download-bar .sxg-apk-main{gap:8px}'
      + '#sxg-app-download-bar .sxg-apk-copy{display:block;width:100%;min-width:0;font-size:12px;line-height:1.45;white-space:normal;overflow:visible;text-overflow:clip}'
      + '#sxg-app-download-bar .sxg-apk-copy-note{display:inline-block;white-space:nowrap}'
      + '#sxg-app-download-bar .sxg-apk-btns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;width:100%;flex-wrap:nowrap}'
      + '#sxg-app-download-bar .sxg-apk-btn{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;width:100%;min-width:0;padding:7px 4px;font-size:12px;border-radius:10px}'
      + '#sxg-app-download-bar .sxg-apk-btn-name{font-size:12px;line-height:1.25}'
      + '#sxg-app-download-bar .sxg-apk-code{font-size:10px;line-height:1.25;margin-left:0;opacity:.95}'
      + '#sxg-app-download-bar .sxg-apk-qrs{display:none}'
      + '}',
    '#sxg-app-download-bar .sxg-apk-qr{display:flex;align-items:center;gap:10px;padding:8px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc;color:#0f172a;min-width:0}',
    '#sxg-app-download-bar .sxg-apk-qr img{width:96px;height:96px;flex:none;border-radius:4px;background:#fff;display:block}',
    '#sxg-app-download-bar .sxg-apk-qr-text{display:flex;flex-direction:column;gap:6px;min-width:0}',
    '#sxg-app-download-bar .sxg-apk-qr-label{font-size:13px;font-weight:700;color:#0f172a}',
    '#sxg-app-download-bar .sxg-apk-qr-code{font-size:12px;color:#475569;white-space:nowrap}',
    /* 2026-12-30 站长：下载区文案与扫码卡文字换楷体加粗；按钮字体保持原样不改 */
    '#sxg-app-download-bar .sxg-apk-copy,#sxg-app-download-bar .sxg-apk-qr-text{font-family:"KaiTi","STKaiti","楷体",serif;font-weight:700}'
  ].join('\n');
  var BTN_CLASS = 'sxg-apk-btn inline-flex items-center justify-center px-3 py-2 rounded-xl text-xs sm:text-sm font-bold '
    + 'bg-emerald-600 text-white hover:bg-emerald-700 transition whitespace-nowrap shrink-0';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function findMain() {
    if (!document || !document.querySelectorAll) return null;
    var mains = document.querySelectorAll('main');
    for (var i = 0; i < mains.length; i++) {
      if (/消费前，先了解这个品牌是否双休/.test(mains[i].textContent || '')) return mains[i];
      if (mains[i].querySelector('input[placeholder*="消费前"]')) return mains[i];
    }
    return mains.length === 1 ? mains[0] : null;
  }

  function buildBar() {
    var bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'max-w-6xl mx-auto px-4 pt-4';
    bar.setAttribute('data-sxg-app-download-bar', '1');
    var card = document.createElement('div');
    card.className = 'sxg-apk-card bg-white p-4 rounded-2xl border border-slate-200 shadow-sm';
    card.innerHTML =
      '<div class="sxg-apk-main">' +
          '<span class="sxg-apk-copy" title="' + esc(COPY) + '">' + esc(COPY_MAIN)
            + '<span class="sxg-apk-copy-note">' + esc(COPY_NOTE) + '</span></span>' +
          '<div class="sxg-apk-btns">' +
            '<a class="' + BTN_CLASS + '" href="' + esc(BAIDU_URL) + '" target="_blank" rel="noopener noreferrer"'
              + ' data-app-dl="baidu"><span class="sxg-apk-btn-name">百度网盘下载</span> <span class="sxg-apk-code">提取码 6q78</span></a>' +
            '<a class="' + BTN_CLASS + '" href="' + esc(QUARK_URL) + '" target="_blank" rel="noopener noreferrer"'
              + ' data-app-dl="quark"><span class="sxg-apk-btn-name">夸克网盘下载</span> <span class="sxg-apk-code">提取码 B87q</span></a>' +
          '</div>' +
        '</div>' +
        '<div class="sxg-apk-qrs" data-app-dl-qrs>' +
          LINKS.map(function (it, idx) {
            return '<div class="sxg-apk-qr" data-qr-card="' + (idx === 0 ? 'baidu' : 'quark') + '">' +
              '<img src="' + it.qr + '" alt="' + esc(it.alt) + '" width="96" height="96"'
                + ' data-qr="' + (idx === 0 ? 'baidu' : 'quark') + '">' +
              '<div class="sxg-apk-qr-text">' +
                '<b class="sxg-apk-qr-label">' + esc(it.qrLabel) + '</b>' +
                '<span class="sxg-apk-qr-code">提取码 <span>' + esc(it.code) + '</span></span>' +
              '</div>' +
            '</div>';
          }).join('') +
        '</div>';
    bar.appendChild(card);
    return bar;
  }

  function injectStyle() {
    if (!document || !document.getElementById) return;
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function patch() {
    if (!document || !document.getElementById) return;
    injectStyle();
    var main = findMain();
    if (!main || !main.parentNode) return;
    var bar = document.getElementById(BAR_ID);
    if (!bar) {
      bar = buildBar();
      main.parentNode.insertBefore(bar, main);
      return;
    }
    // React 重渲染挪动 <main> 时自愈：始终紧贴在 <main> 之前（即三 tab 下方、搜索框上方）
    if (bar.nextSibling !== main) main.parentNode.insertBefore(bar, main);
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
