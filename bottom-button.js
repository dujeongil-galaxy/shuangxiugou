/* ==========================================================================
   首页悬浮「滑到底部」按钮（全新 UI）
   --------------------------------------------------------------------------
   需求（2026-10-25 站长）：首页右下角新增一个按钮，一键滑动到网页底部。
   改版（2026-11-29 站长）：显示从 ↓ 箭头图标改成文字「友情链接」——
   页面底部即友情链接区，按钮语义更直白；**功能不变**（仍是一键滑到页底，
   近底部自动隐藏、幂等、避让等实现纪律全部保留）。

   原图标用的是 Unicode 字符「⤓」，偏简陋。2026-10-25 曾重做为内联 SVG，
   2026-11-29 按站长指令改为文字标签，滑到页底即落在友情链接卡片上。
   - 文字按钮观感：胶囊形（不再是正圆）、圆润描边、悬停渐变填充 + 轻微上浮、
     按压回弹、聚焦光圈；
   - 默认白底青描边青字，悬停翻转成青渐变底白字，和「回到顶部」按钮同族但更精致。

   实现约束（照抄 top-button.js 的既有纪律，见 AGENTS.md / PITFALLS.md）：
   - 不用 Tailwind 类，样式自带 <style>，选择器用 sxg- 前缀避免冲突；
   - 幂等：已存在 #sxg-bottom-btn 直接返回，防止重复注入；
   - 与良配吸底广告（liangpei-ad.css）避让：与 TOP 按钮同一套规则；
   - 与 TOP 按钮（#sxg-top-btn）避让：本按钮排在 TOP 下方，
     小屏时 TOP 因吸底广告抬到 96px，本按钮跟随加一档间距；
   - 近底部自动隐藏：已在底部时按钮无意义，opacity 0 + 不可点，
     滚回上方再恢复；prefers-reduced-motion 时不过渡、不位移。
   - 暗色适配：深色下用深色胶囊底 + 青字，悬停翻转成青底白字。
   ========================================================================== */
(function () {
  'use strict';

  var BTN_ID = 'sxg-bottom-btn';
  var STYLE_ID = 'sxg-bottom-btn-style';

  /* 2026-11-29 站长指令：按钮显示改成文字「友情链接」。
     底部就是友链区，点它滑过去即到；功能与箭头版完全一致。 */
  var BTN_LABEL = '友情链接';

  function build() {
    if (document.getElementById(BTN_ID)) return;

    if (!document.getElementById(STYLE_ID)) {
      var style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent =
        '#' + BTN_ID + '{' +
          'position:fixed;right:14px;' +
          'bottom:calc(var(--sxg-bar-h, 0px) + 154px + env(safe-area-inset-bottom, 0px));' +
          'width:auto;height:46px;padding:0 15px;border-radius:23px;' +
          'display:flex;align-items:center;justify-content:center;' +
          'font-size:13px;font-weight:700;letter-spacing:1px;line-height:1;' +
          'background:#ffffff;color:#0F766E;border:1.5px solid #0F766E;' +
          'cursor:pointer;' +
          'box-shadow:0 6px 18px rgba(15,118,110,.22);z-index:9000;' +
          '-webkit-tap-highlight-color:transparent;' +
          'transition:background .2s ease,color .2s ease,border-color .2s ease,' +
            'box-shadow .2s ease,transform .2s ease,opacity .2s ease,visibility .2s ease;' +
        '}' +
        /* 悬停：青绿渐变填充 + 白图标 + 轻微上浮，呼应「回到顶部」的同族风格但更精致 */
        '#' + BTN_ID + ':hover{' +
          'background:linear-gradient(135deg,#0F766E,#0d9488);' +
          'color:#fff;border-color:#0d9488;' +
          'box-shadow:0 10px 24px rgba(13,148,136,.36);' +
          'transform:translateY(-2px)' +
        '}' +
        '#' + BTN_ID + ':active{transform:translateY(0) scale(.94)}' +
        '#' + BTN_ID + ':focus-visible{outline:2px solid #0F766E;outline-offset:3px}' +
        /* 近底部隐藏：滑到底后按钮失去意义，淡出 + 禁点，滚回上方再恢复 */
        '#' + BTN_ID + '.sxg-at-bottom{opacity:0;visibility:hidden;pointer-events:none}' +
        /* 2026-11-01：同 top-button.js，给新增的「视频」钮腾位（88→56）。 */
        '@media (min-width:1440px){' +
          '#' + BTN_ID + '{right:16px;bottom:56px}' +
        '}' +
        '@media (max-width:1439px) and (min-width:768px){' +
          '#' + BTN_ID + '{right:18px}' +
        '}' +
        '@media (prefers-color-scheme:dark){' +
          '#' + BTN_ID + '{background:#1e2429;color:#5eead4;border-color:#3aa68c;' +
            'box-shadow:0 6px 18px rgba(0,0,0,.5)}' +
          '#' + BTN_ID + ':hover{background:linear-gradient(135deg,#0F766E,#0d9488);' +
            'color:#fff;border-color:#0d9488}' +
        '}' +
        '@media (prefers-reduced-motion:reduce){' +
          '#' + BTN_ID + '{transition:opacity .2s ease,visibility .2s ease;transform:none!important}' +
        '}';
      document.head.appendChild(style);
    }

    var btn = document.createElement('button');
    btn.id = BTN_ID;
    btn.type = 'button';
    btn.setAttribute('aria-label', '友情链接');
    btn.title = '友情链接';
    btn.textContent = BTN_LABEL;
    btn.addEventListener('click', function () {
      var reduce = window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      /* 2026-11-29 站长指令：按钮显示「友情链接」，滚动就要精准定位到友链区
         （friend-links-footer.js 注入的 #friend-links 卡片），不是笼统滑到页底。
         友链卡由 React 渲染后异步注入——点击时还没注入就回落到页底
         （友链卡挂在页脚，页底也差不多是它）。 */
      requestAnimationFrame(function () {
        var anchor = document.getElementById('friend-links');
        if (anchor && anchor.scrollIntoView) {
          anchor.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
        } else {
          var target = document.documentElement.scrollHeight - window.innerHeight;
          try {
            window.scrollTo({ top: target, behavior: reduce ? 'auto' : 'smooth' });
          } catch (e) {
            window.scrollTo(0, target);
          }
        }
      });
    });
    document.body.appendChild(btn);

    /* 近底部隐藏判定：视口底边进入页面末尾 160px 范围内即视为「到底了」。
       监听 scroll + resize；rAF 节流避免滚动时高频触发。 */
    var ticking = false;
    // 监听 body 变化：首页品牌卡片是 JS 动态插入的，插入后页面变高，
    // 需要重新评估「是否到底」以免按钮被误藏。
    var mo = ('MutationObserver' in window) ? new MutationObserver(onScroll) : null;
    function update() {
      // 评估期间断开自身观察，避免按钮 class 变化触发回环
      if (mo) mo.disconnect();
      ticking = false;
      var remain = document.documentElement.scrollHeight -
        (window.scrollY + window.innerHeight);
      if (remain < 160) {
        btn.classList.add('sxg-at-bottom');
      } else {
        btn.classList.remove('sxg-at-bottom');
      }
      // 下一帧重新观察
      window.requestAnimationFrame(function () {
        if (mo) mo.observe(document.body, { childList: true, subtree: true });
      });
    }
    function onScroll() {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    window.addEventListener('load', onScroll);
    /* 关键修复：首屏长内容 / 动态卡片可能尚未撑开，若此刻同步判定会误把
       按钮当成「已在底部」而隐藏，且之后没有 scroll/resize 事件来纠正。
       改在首帧绘制后、load 完成后再评估，并监听 body 变化兜底。 */
    window.requestAnimationFrame(update);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', build);
  } else {
    build();
  }
})();
