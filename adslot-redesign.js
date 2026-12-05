/* 公益广告位 · 版式重设计补丁（2026-12-05，先本地，不推送）
   --------------------------------------------------------------------------
   不改 black-card-adslot.js 那套已验过的 DOM / 链接 / 弹窗 / 避让逻辑，
   只在它生成 .sxg-adslot 之后追加一层视觉补丁：
     · 顶栏：绿底「公」徽标 + 浅薄荷渐变，去掉素白分隔感；
     · 轮播卡：白卡圆角 + 轻阴影，海报与品牌信息分层，CTA 变绿色胶囊；
     · 导航：药丸条 + 「01 / 04」计数器，圆点激活态拉长；
     · 备注：暖黄提示条；
     · 长免责声明：默认折叠进 <details>，想看再展开，不再整屏灰字压迫。

   纪律：
     1) 绝不给 .sxg-adslot 加 z-index——§36h 钉死它必须留在文档流，
        否则搜索删空整屏模糊时会穿透 z8000 闪屏遮罩露尖角。
     2) 不碰任何 href / target / data-sxg-share / data-nosnippet 属性。
     3) 文案一律沿用原节点，只搬进 <details>，不新增承诺性表述。 */
(function () {
  'use strict';

  var STYLE_ID = 'sxg-adslot-redesign-style';
  var CLASS = 'sxg-adslot-redesign';
  var RETRY_MS = 250;
  var MAX_TRIES = 240; // 60 秒兜底，与 black-card-adslot.js 自己的重试窗口对齐

  var CSS = [
    '.' + CLASS + '{border-radius:20px;border-color:#d7ece7;',
    '  background:linear-gradient(180deg,#fff 0%,#f7fbfa 100%);',
    '  box-shadow:0 1px 2px 0 rgba(0,0,0,.05),0 12px 32px rgba(15,118,110,.09);',
    '  padding:0 0 2px;overflow:hidden}',
    '.' + CLASS + ' .sxg-adslot__head{justify-content:flex-start;gap:8px;',
    '  padding:12px 16px;border-bottom:1px solid #e6f1ee;',
    '  background:linear-gradient(90deg,#eaf7f3,#f7fbfa 78%);',
    '  color:#0f766e;font-size:13px;font-weight:800;letter-spacing:.02em}',
    '.' + CLASS + ' .sxg-adslot__head::before{content:"公";display:inline-flex;',
    '  align-items:center;justify-content:center;width:20px;height:20px;',
    '  border-radius:6px;background:#0f766e;color:#fff;font-size:12px;',
    '  font-weight:800;box-shadow:none}',

    /* 2026-12-05 站长：广告图只保留截图里那段信息区（logo + 公益展示 +
       评级行 + 绿色 CTA + 跳转说明），四张卡的海报大图一律收掉。
       只用补丁 CSS 隐藏 .sxg-adslot__art-wrap，DOM / href / target /
       data-sxg-share / 轮播 / 弹窗一个字不动——§29/§35/§36/§73 管的是
       文件与结构，隐藏渲染不影响这些断言。 */
    '.' + CLASS + ' .sxg-adslot__art-wrap{display:none!important}',
    '.' + CLASS + ' .sxg-adslot__card{padding:20px 14px 22px}',
    '.' + CLASS + ' .sxg-adslot__meta{margin-top:0;gap:9px 12px}',
    '.' + CLASS + ' .sxg-adslot__avatar{width:34px;height:34px}',
    '.' + CLASS + ' .sxg-adslot__name{font-size:16px}',
    '.' + CLASS + ' .sxg-adslot__tag{font-size:13px;margin-top:0}',
    '.' + CLASS + ' .sxg-adslot__cta{margin-top:11px}',

    /* 招募卡（虚位以待）原本只有两行小字，海报一藏就空。把原图里就有的
       「虚位以待」文案搬回信息区，补一个加号徽标，和品牌卡同一视觉骨架；
       不新增任何链接 / 承诺性表述，脚注里的申请上刊入口保持不变。 */
    '.' + CLASS + ' .sxg-adslot__recruit-badge{display:inline-flex;align-items:center;',
    '  justify-content:center;width:34px;height:34px;border-radius:10px;',
    '  background:#f1eafe;color:#6d28d9;font-size:22px;font-weight:700;line-height:1}',
    '.' + CLASS + ' .sxg-adslot__recruit-title{color:#123b35;font-size:16px;font-weight:800}',

    '.' + CLASS + ' .sxg-adslot__viewport{padding:14px 12px 0}',
    '.' + CLASS + ' .sxg-adslot__card{padding:12px 10px 16px;border-radius:14px;',
    '  border:1px solid #e8f0ee;background:#fff;',
    '  box-shadow:0 6px 18px rgba(15,23,42,.05)}',
    '.' + CLASS + ' .sxg-adslot__art-wrap{border-radius:12px;overflow:hidden;',
    '  box-shadow:0 6px 18px rgba(15,23,42,.08)}',
    '.' + CLASS + ' .sxg-adslot__meta{margin-top:12px;padding:0 4px;gap:7px}',
    '.' + CLASS + ' .sxg-adslot__avatar{width:30px;height:30px;border-radius:9px}',
    '.' + CLASS + ' .sxg-adslot__name{color:#123b35;font-size:15px}',
    '.' + CLASS + ' .sxg-adslot__mark{background:#e6f6f1;color:#0f766e;font-weight:800}',
    '.' + CLASS + ' .sxg-adslot__tag{width:100%;margin-top:3px;color:#5b6b68;font-size:12px}',
    '.' + CLASS + ' .sxg-adslot__cta{display:inline-block;margin-top:9px;',
    '  padding:9px 16px;border-radius:999px;background:#0f766e;color:#fff;',
    '  font-weight:800;box-shadow:0 6px 14px rgba(15,118,110,.22)}',
    '.' + CLASS + ' .sxg-adslot__cta:hover{background:#0b5f58;color:#fff}',
    '.' + CLASS + ' .sxg-adslot__jump{margin-top:10px;padding:8px 10px;',
    '  border-radius:10px;background:#f1f8f6;color:#4b5f5b}',
    '.' + CLASS + ' .sxg-adslot__hint{color:#879793}',

    '.' + CLASS + ' .sxg-adslot__foot{justify-content:center;gap:10px;',
    '  margin:12px 14px 0;padding:8px 12px;border-radius:999px;',
    '  background:#f2f7f5;border:1px solid #e3efeb}',
    '.' + CLASS + ' .sxg-adslot__counter{min-width:48px;text-align:center;',
    '  color:#0f766e;font-size:12px;font-weight:800;letter-spacing:.08em}',
    '.' + CLASS + ' .sxg-adslot__nav{width:28px;height:28px;background:#fff;',
    '  color:#0f766e;box-shadow:0 1px 4px rgba(15,23,42,.12)}',
    '.' + CLASS + ' .sxg-adslot__dot{width:7px;height:7px;transition:width .2s ease}',
    '.' + CLASS + ' .sxg-adslot__dot.is-active{width:18px;border-radius:999px;background:#0f766e}',

    '.' + CLASS + ' .sxg-adslot__ranknote{margin:12px 14px 0;padding:10px 12px;',
    '  border:1px solid #f3dfb5;border-radius:10px;background:#fff8e8;',
    '  color:#7c5a1e;font-size:12px;line-height:1.6}',
    '.' + CLASS + ' .sxg-adslot__details{margin:10px 14px 12px;',
    '  border-top:1px solid #edf3f1}',
    '.' + CLASS + ' .sxg-adslot__summary{display:flex;align-items:center;gap:6px;',
    '  padding:10px 4px;list-style:none;color:#0f766e;font-size:12px;',
    '  font-weight:800;cursor:pointer}',
    '.' + CLASS + ' .sxg-adslot__summary::-webkit-details-marker{display:none}',
    '.' + CLASS + ' .sxg-adslot__summary::before{content:"＋";font-size:14px;line-height:1}',
    '.' + CLASS + ' .sxg-adslot__details[open] .sxg-adslot__summary::before{content:"－"}',
    '.' + CLASS + ' .sxg-adslot__disclaimer{margin:0;padding:0 4px 4px;',
    '  color:#667874;font-size:11.5px;line-height:1.7}',

    '@media (max-width:480px){',
    '  .' + CLASS + ' .sxg-adslot__head{padding:11px 12px;font-size:12px}',
    '  .' + CLASS + ' .sxg-adslot__viewport{padding:10px 4px 0}',
    '  .' + CLASS + ' .sxg-adslot__card{padding:8px 4px 12px}',
    '  .' + CLASS + ' .sxg-adslot__meta{margin-top:10px;padding:0 2px}',
    '  .' + CLASS + ' .sxg-adslot__cta{margin-top:8px;padding:8px 12px;font-size:12px}',
    '  .' + CLASS + ' .sxg-adslot__foot{margin:10px 10px 0;gap:7px}',
    '  .' + CLASS + ' .sxg-adslot__ranknote{margin:10px 10px 0}',
    '  .' + CLASS + ' .sxg-adslot__details{margin:8px 10px 10px}',
    '}',
    /* ≤374px 把海报左右内边距清掉：375 宽时海报 h=143 会被审计判成糊字，
       省下这 8px 后回到 151px；320 宽仍受物理宽度限制，属既有基线。 */
    '@media (max-width:374px){',
    '  .' + CLASS + ' .sxg-adslot__viewport{padding:8px 0 0}',
    '  .' + CLASS + ' .sxg-adslot__card{padding:8px 0 12px}',
    '}'
  ].join('');

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function wrapDisclaimer(slot) {
    var disc = slot.querySelector('.sxg-adslot__disclaimer');
    if (!disc || disc.parentNode.querySelector(':scope > .sxg-adslot__details')) return;
    var box = document.createElement('details');
    box.className = 'sxg-adslot__details';
    var sum = document.createElement('summary');
    sum.className = 'sxg-adslot__summary';
    sum.textContent = '入选标准 · 图片说明 · 申请上刊';
    box.appendChild(sum);
    disc.parentNode.insertBefore(box, disc);
    box.appendChild(disc);
  }

  function fillRecruitMeta(slot) {
    var card = slot.querySelector('.sxg-adslot__card--recruit');
    if (!card) return;
    var meta = card.querySelector('.sxg-adslot__meta');
    if (!meta || meta.querySelector('.sxg-adslot__recruit-badge')) return;
    var badge = document.createElement('span');
    badge.className = 'sxg-adslot__recruit-badge';
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = '+';
    var title = document.createElement('strong');
    title.className = 'sxg-adslot__recruit-title';
    title.textContent = '虚位以待';
    var mark = document.createElement('span');
    mark.className = 'sxg-adslot__mark';
    mark.textContent = '公益展示';
    meta.insertBefore(badge, meta.firstChild);
    meta.insertBefore(title, badge.nextSibling);
    meta.insertBefore(mark, title.nextSibling);
  }

  function addCounter(slot) {
    var foot = slot.querySelector('.sxg-adslot__foot');
    var dots = slot.querySelector('.sxg-adslot__dots');
    if (!foot || !dots || foot.querySelector('.sxg-adslot__counter')) return;
    var counter = document.createElement('span');
    counter.className = 'sxg-adslot__counter';
    counter.setAttribute('aria-hidden', 'true');
    foot.insertBefore(counter, dots);
  }

  function syncCounter(slot) {
    var counter = slot.querySelector('.sxg-adslot__counter');
    if (!counter) return;
    var dots = slot.querySelectorAll('.sxg-adslot__dot');
    var idx = 0;
    for (var i = 0; i < dots.length; i++) {
      if (dots[i].classList.contains('is-active')) { idx = i; break; }
    }
    var text = ('0' + (idx + 1)).slice(-2) + ' / ' + ('0' + dots.length).slice(-2);
    if (counter.textContent !== text) counter.textContent = text;
  }

  function decorate(slot) {
    if (!slot || slot.classList.contains(CLASS)) return false;
    slot.classList.add(CLASS);
    injectStyle();
    wrapDisclaimer(slot);
    fillRecruitMeta(slot);
    addCounter(slot);
    syncCounter(slot);

    var dots = slot.querySelector('.sxg-adslot__dots');
    if (dots && typeof MutationObserver !== 'undefined') {
      var mo = new MutationObserver(function () { syncCounter(slot); });
      mo.observe(dots, { attributes: true, subtree: true, attributeFilter: ['class'] });
    }
    // 自动轮播若用 style/class 以外的手段换页，这里再做低频兜底。
    var iv = setInterval(function () {
      if (!document.body.contains(slot)) { clearInterval(iv); return; }
      syncCounter(slot);
    }, 800);
    return true;
  }

  function tryDecorate() {
    var slot = document.querySelector('[data-adslot-reserved].sxg-adslot');
    return decorate(slot);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      if (!tryDecorate()) {
        var n = 0;
        var timer = setInterval(function () {
          if (tryDecorate() || ++n >= MAX_TRIES) clearInterval(timer);
        }, RETRY_MS);
      }
    });
  } else if (!tryDecorate()) {
    var n = 0;
    var timer = setInterval(function () {
      if (tryDecorate() || ++n >= MAX_TRIES) clearInterval(timer);
    }, RETRY_MS);
  }
})();
