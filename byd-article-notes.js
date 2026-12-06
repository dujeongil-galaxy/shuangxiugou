/* ==========================================================================
   比亚迪卡片「公益提醒文章」备注栏（byd-article-notes.js）
   --------------------------------------------------------------------------
   站长 2026-12-07 指令：首页「公益提醒」弹窗里的两篇文章——《车开回来才 81 天，
   动力就没了：先保命，再取证》与《别让“三电终身质保”，变成我们为“安全感”买单》
   ——**全部挪到比亚迪卡片备注栏**；以后不再弹窗。

   为什么单独写脚本：BYD 是内置卡，数据在压缩 bundle
   （assets/index-YthXZ9eP.js）里，按仓库铁律**不能改 bundle**；本脚本在渲染后的
   DOM 上给 BYD 卡插备注框，与 byd-expose-patch.js / luckin-note-patch.js 同构：
   幂等标记 + rAF 合帧 + MutationObserver 兜底 React 重渲染。

   正文来源：两篇文章的全文仍以 douyin-prompt.js 的 ARTICLE_HTML / LEGACY_HTML
   为单一真相源（弹窗脚本本体保留、仅关闭自动弹出，便于以后回退），本文件不复制
   第二份正文。读取 window.SXG_PUBLIC_NOTICE_ARTICLES（由 douyin-prompt.js 暴露），
   拿不到就整块不插——绝不在卡片里写「加载失败」之类的占位噪音。

   版式：备注栏里做成两枚可折叠 <details>，标题即文章名，默认收起，
   点开才铺开正文；沿用 .dyp__article 那套文章排版类（douyin-prompt.css 已加载），
   但作用域限定在本框内（.byd-article-note），不污染卡片其它区域。
   ========================================================================== */
(function () {
  'use strict';

  var TITLE = '公益提醒 · 两篇文章（原首页弹窗内容，2026-12-07 移入）';
  var LABEL_1 = '① 车开回来才 81 天，动力就没了：先保命，再取证';
  var LABEL_2 = '② 别让“三电终身质保”，变成我们为“安全感”买单';
  var HINT = '点标题展开全文；原文链接与免责声明都在文内。';

  var BOX_STYLE = 'margin:6px 0 0;padding:10px 12px;border:1px solid #bbf7d0;' +
    'border-left:4px solid #16a34a;border-radius:10px;background:#f0fdf4;' +
    'color:#166534;font-size:12.5px;line-height:1.75';
  var TITLE_STYLE = 'font-weight:800;font-size:13px;color:#15803d;margin:0 0 4px';
  var HINT_STYLE = 'margin:3px 0 6px;color:#4b8b62';

  // 文章排版样式限定在本框内：把 douyin-prompt.css 里 .dyp__article 下的
  // 关键规则用作用域副本搬过来，避免弹窗 CSS 改版时备注栏正文失去排版。
  function injectStyle() {
    if (document.getElementById('byd-article-note-style')) return;
    var st = document.createElement('style');
    st.id = 'byd-article-note-style';
    st.textContent =
      '.byd-article-note .dyp__article{max-height:none;overflow:visible;padding:0;' +
      'background:transparent;border:0;font-size:12.5px;line-height:1.8;color:#166534}' +
      '.byd-article-note .dyp__article .dyp__h1{font-size:15px;line-height:1.5;margin:0 0 10px}' +
      '.byd-article-note .dyp__article h2{font-size:13.5px;margin:14px 0 6px}' +
      '.byd-article-note .dyp__article p{margin:6px 0}' +
      '.byd-article-note .dyp__article strong{font-weight:700;color:#14532d}' +
      '.byd-article-note .dyp__article a{color:#15803d;text-decoration:underline;word-break:break-all}' +
      '.byd-article-note .dyp__article ol{margin:6px 0;padding-left:22px}' +
      '.byd-article-note .dyp__article ol li{margin:4px 0}' +
      '.byd-article-note .dyp__article .dyp__sign{color:#4b8b62;font-size:12px}' +
      '.byd-article-note .dyp__article .dyp__note{background:#eef7f1;' +
      'border-left:3px solid #16a34a;padding:8px 10px;margin:10px 0 0}' +
      '.byd-article-note .dyp__article .dyp__note--call strong{color:#2e8b6f}' +
      '.byd-article-note details{margin:6px 0 0}' +
      '.byd-article-note summary{cursor:pointer;font-weight:700;color:#15803d;' +
      'padding:4px 0;list-style:positive}' +
      '.byd-article-note summary:focus-visible{outline:2px solid #16a34a;outline-offset:2px}';
    document.head.appendChild(st);
  }

  function isCardRoot(el) {
    return !!(el && el.classList && el.classList.contains('bg-white')
      && el.classList.contains('rounded-2xl') && el.classList.contains('border'));
  }

  function findBydCard() {
    var hs = document.querySelectorAll('h2, h3');
    for (var i = 0; i < hs.length; i++) {
      var t = (hs[i].textContent || '').trim();
      if (!/^BYD\s*\(比亚迪\)/.test(t)) continue;
      var cur = hs[i].parentElement;
      for (var d = 0; cur && d < 8 && cur !== document.body; d++) {
        if (isCardRoot(cur)) return cur;
        cur = cur.parentElement;
      }
    }
    return null;
  }

  function makeFold(label, html) {
    var det = document.createElement('details');
    var sum = document.createElement('summary');
    sum.textContent = label;
    det.appendChild(sum);
    var art = document.createElement('div');
    art.className = 'dyp__article';
    // 正文是本站自己写死的两篇文章 HTML（不含用户输入），innerHTML 无 XSS 风险。
    art.innerHTML = html || '';
    det.appendChild(art);
    return det;
  }

  function buildBox(articles) {
    var box = document.createElement('div');
    box.setAttribute('data-byd-article-note', '1');
    box.setAttribute('style', BOX_STYLE);
    box.setAttribute('data-nosnippet', ''); // Bing 摘要排除：长文不进搜索摘要

    var head = document.createElement('div');
    head.setAttribute('style', TITLE_STYLE);
    head.textContent = TITLE;
    box.appendChild(head);

    var hint = document.createElement('p');
    hint.setAttribute('style', HINT_STYLE);
    hint.textContent = HINT;
    box.appendChild(hint);

    box.appendChild(makeFold(LABEL_1, articles.current));
    box.appendChild(makeFold(LABEL_2, articles.legacy));
    return box;
  }

  function patchCard(card) {
    if (card.querySelector('[data-byd-article-note]')) return true; // 幂等
    var articles = window.SXG_PUBLIC_NOTICE_ARTICLES;
    if (!articles || !articles.current || !articles.legacy) return false; // 正文没到，整块不插
    try {
      injectStyle();
      var inner = card.querySelector('div.p-5.space-y-3\\.5');
      var host = inner || card;
      host.appendChild(buildBox(articles));
      return true;
    } catch (e) {
      console.error('[双休购] 比亚迪公益提醒文章备注栏插入失败：', e);
      return false;
    }
  }

  function patchOnce() {
    var card = findBydCard();
    if (!card) return;
    try { patchCard(card); } catch (e) {
      console.error('[双休购] 比亚迪公益提醒文章备注栏补丁执行失败：', e);
    }
  }

  var scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(function () {
      scheduled = false;
      patchOnce();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedule);
  } else {
    schedule();
  }
  try {
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  } catch (e) {
    console.error('[双休购] 比亚迪公益提醒文章备注栏监听失败：', e);
  }
})();
