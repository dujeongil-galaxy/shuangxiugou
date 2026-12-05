/* ==========================================================================
   公益广告位「海报图」版本切换（2026-12-05 站长拍板 C 方案为默认）
   --------------------------------------------------------------------------
   2026-12-05 站长对比 A/B/C 三套海报后确认：统一使用 C 方案「统一视觉语言」。
   本脚本不碰 black-card-adslot.js 的 DOM / 链接 / 弹窗 / 轮播，只在 <picture>
   里把 <source srcset> 与 <img src> 换成对应图，**默认走 C**：
     无参数 / ?adArt=3 → C 版「统一视觉语言」（默认，四张同一版式）
     ?adArt=2         → B 版「现代插画质感」（保留对比）
     ?adArt=1         → A 版原图（现网上那套，保留回退）
   文案、角标、CTA、链接全部沿用原图，一个字不改。
   ========================================================================== */
(function () {
  'use strict';

  var hits = window.location.search.match(/[?&]adArt=([123])(?:&|$)/);
  var version = hits ? hits[1] : '3';
  if (version !== '1' && version !== '2' && version !== '3') return;

  var prefix = version === '3' ? 'c' : (version === '2' ? 'b' : '');
  var MAP = {};
  if (prefix) {
    MAP = {
      'ad-luxiyi.svg': 'ad-art-' + prefix + '-luxiyi.svg',
      'ad-luxiyi-mobile.svg': 'ad-art-' + prefix + '-luxiyi-mobile.svg',
      'ad-pangdonglai.svg': 'ad-art-' + prefix + '-pdl.svg',
      'ad-pangdonglai-mobile.svg': 'ad-art-' + prefix + '-pdl-mobile.svg',
      'ad-starbucks.svg': 'ad-art-' + prefix + '-sbx.svg',
      'ad-starbucks-mobile.svg': 'ad-art-' + prefix + '-sbx-mobile.svg',
      'ad-recruit.svg': 'ad-art-' + prefix + '-recruit.svg',
      'ad-recruit-mobile.svg': 'ad-art-' + prefix + '-recruit-mobile.svg'
    };
  }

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
        if (next) img.setAttribute('src', './assets/' + next + '?v=3');
      }
      if (source) {
        var nextMobile = mapped(source.getAttribute('srcset'));
        if (nextMobile) source.setAttribute('srcset', './assets/' + nextMobile + '?v=3');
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
