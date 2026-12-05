/* ==========================================================================
   公益广告位「备选海报图」切换开关（2026-12-05 本地对比用，未推送）
   --------------------------------------------------------------------------
   2026-12-05 站长认可重设计后的版式，但对海报图本身不满意，要求先出
   两个方向的备选稿供对比。本脚本不碰 black-card-adslot.js 的 DOM / 链接 /
   弹窗 / 轮播，只在 <picture> 里把 <source srcset> 与 <img src> 换成
   备选图，**默认 A 版完全不动**：
     ?adArt=2 → B 版「现代插画质感」
     ?adArt=3 → C 版「统一视觉语言」
   文案、角标、CTA、链接全部沿用原图，一个字不改。
   ========================================================================== */
(function () {
  'use strict';

  var hits = window.location.search.match(/[?&]adArt=([23])(?:&|$)/);
  var version = hits ? hits[1] : '';
  if (version !== '2' && version !== '3') return;

  var prefix = version === '2' ? 'b' : 'c';
  var MAP = {
    'ad-luxiyi.svg': 'ad-art-' + prefix + '-luxiyi.svg',
    'ad-luxiyi-mobile.svg': 'ad-art-' + prefix + '-luxiyi-mobile.svg',
    'ad-pangdonglai.svg': 'ad-art-' + prefix + '-pdl.svg',
    'ad-pangdonglai-mobile.svg': 'ad-art-' + prefix + '-pdl-mobile.svg',
    'ad-starbucks.svg': 'ad-art-' + prefix + '-sbx.svg',
    'ad-starbucks-mobile.svg': 'ad-art-' + prefix + '-sbx-mobile.svg',
    'ad-recruit.svg': 'ad-art-' + prefix + '-recruit.svg',
    'ad-recruit-mobile.svg': 'ad-art-' + prefix + '-recruit-mobile.svg'
  };

  function mapped(url) {
    if (typeof url !== 'string') return '';
    var name = url.split('?')[0].split('/').pop();
    return MAP[name] || '';
  }

  function apply(root) {
    var scope = root && root.querySelectorAll ? root : document;
    var wraps = scope.querySelectorAll('.sxg-adslot__art-wrap');
    for (var i = 0; i < wraps.length; i++) {
      var pic = wraps[i].querySelector('picture');
      if (!pic) continue;
      var img = pic.querySelector('img');
      var source = pic.querySelector('source');
      if (img) {
        var next = mapped(img.getAttribute('src'));
        if (next) img.setAttribute('src', './assets/' + next + '?v=1');
      }
      if (source) {
        var nextMobile = mapped(source.getAttribute('srcset'));
        if (nextMobile) source.setAttribute('srcset', './assets/' + nextMobile + '?v=1');
      }
      wraps[i].setAttribute('data-adart', version);
    }
  }

  apply(document);
  document.addEventListener('DOMContentLoaded', function () { apply(document); });
  window.addEventListener('load', function () { apply(document); });

  if (window.MutationObserver) {
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var nodes = records[i].addedNodes;
        for (var j = 0; j < nodes.length; j++) {
          if (nodes[j] && nodes[j].nodeType === 1) apply(nodes[j]);
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  window.SXGAdArtSwitch = { version: version, map: MAP, apply: apply };
})();
