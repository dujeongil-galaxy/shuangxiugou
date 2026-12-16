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

    /* 2026-12-06 站长：四张卡全部参考 03 星巴克那张的信息区风格重做——
       左侧品牌色块托住 logo、绿「公益展示」标、评级行、绿色胶囊 CTA、
       以及「点这里会跳到哪里」的可见说明。海报继续隐藏，链接 / 弹窗 /
       轮播 / data-sxg-share 一个字不动，只在补丁层加视觉与说明行。 */
    '.' + CLASS + ' .sxg-adslot__card{--ad-accent:#0f766e;--ad-accent-soft:#e6f6f1}',
    '.' + CLASS + ' .sxg-adslot__card--brand{--ad-accent:#1d4ed8;--ad-accent-soft:#eaf1ff}',
    '.' + CLASS + ' .sxg-adslot__card--pdl{--ad-accent:#b3402f;--ad-accent-soft:#fff0ec}',
    '.' + CLASS + ' .sxg-adslot__card--sbx{--ad-accent:#0f766e;--ad-accent-soft:#e6f6f1}',
    '.' + CLASS + ' .sxg-adslot__card--recruit{--ad-accent:#6d28d9;--ad-accent-soft:#f1eafe}',
    '.' + CLASS + ' .sxg-adslot__meta{position:relative;display:block;text-align:left;',
    '  width:calc(100% - 24px);margin:14px 12px 0;padding:14px 14px 14px 76px;',
    '  border:1px solid #e8f0ee;border-left:4px solid var(--ad-accent);border-radius:12px;',
    '  background:#fff;box-shadow:0 4px 14px rgba(15,23,42,.04);gap:0}',
    '.' + CLASS + ' .sxg-adslot__avatar,.' + CLASS + ' .sxg-adslot__recruit-badge{',
    '  position:absolute;left:14px;top:14px;width:48px;height:48px;margin:0;',
    '  box-sizing:border-box;padding:6px;border-radius:12px;',
    '  background:var(--ad-accent-soft);box-shadow:none;object-fit:contain}',
    '.' + CLASS + ' .sxg-adslot__recruit-badge{display:flex;font-size:26px;color:var(--ad-accent)}',
    '.' + CLASS + ' .sxg-adslot__name{display:inline-block;font-size:17px;line-height:1.3;',
    '  margin-right:8px;color:#123b35}',
    '.' + CLASS + ' .sxg-adslot__mark{display:inline-block;background:#e6f6f1;color:#0f766e;',
    '  padding:3px 9px;border-radius:999px;font-size:12px;vertical-align:2px}',
    '.' + CLASS + ' .sxg-adslot__tag{display:block;width:auto;margin:6px 0 0;',
    '  font-size:13px;color:#5b6b68;line-height:1.6;text-align:left}',
    '.' + CLASS + ' .sxg-adslot__hint{display:block;margin-top:6px;color:#879793;font-size:12px}',
    '.' + CLASS + ' .sxg-adslot__cta{display:inline-block;margin:12px 0 0;padding:10px 18px;',
    '  border-radius:999px;background:#0f766e;color:#fff;font-size:13px;font-weight:800;',
    '  line-height:1.5;box-shadow:0 6px 14px rgba(15,118,110,.22)}',
    '.' + CLASS + ' .sxg-adslot__jump{display:block;width:calc(100% - 24px);',
    '  margin:8px 12px 0;padding:10px 12px;border-radius:10px;',
    '  background:#f1f8f6;color:#4b5f5b;font-size:12px;line-height:1.7;',
    '  text-align:left}',
    '.' + CLASS + ' .sxg-adslot__jump::before{content:"↗";display:inline-block;',
    '  width:18px;height:18px;margin-right:6px;border-radius:50%;background:#0f766e;',
    '  color:#fff;font-size:11px;line-height:18px;text-align:center;vertical-align:1px}',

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
    '}',
    /* 新信息区风格要盖在旧手机端规则之后，否则会被上面的 margin/padding 覆盖。 */
    '@media (max-width:480px){',
    '  .' + CLASS + ' .sxg-adslot__meta{width:calc(100% - 16px);margin:10px 8px 0;',
    '    padding:12px 12px 12px 66px}',
    '  .' + CLASS + ' .sxg-adslot__avatar,' + CLASS + ' .sxg-adslot__recruit-badge{',
    '    left:10px;top:12px;width:44px;height:44px;padding:5px}',
    '  .' + CLASS + ' .sxg-adslot__jump{width:calc(100% - 16px);margin:8px 8px 0}',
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

  /* 2026-12-06：03 星巴克卡把「点这里会跳到哪里」写成可见的一行，
     另外两张有外链的卡也照做。文案只描述既有 href / 弹窗行为，不新增
     链接、不新增承诺：陆喜依是直跳天猫，胖东来是打开入口选择窗口。 */
  function addJumpNotices(slot) {
    var cards = slot.querySelectorAll('.sxg-adslot__card--brand, .sxg-adslot__card--pdl');
    for (var i = 0; i < cards.length; i++) {
      var card = cards[i];
      if (card.querySelector('.sxg-adslot__jump')) continue;
      var meta = card.querySelector('.sxg-adslot__meta');
      if (!meta || !meta.parentNode) continue;
      var jump = document.createElement('div');
      jump.className = 'sxg-adslot__jump';
      jump.textContent = card.classList.contains('sxg-adslot__card--pdl')
        ? '点上面按钮，会打开入口选择窗口，自己挑淘宝店或抖音主页，不会直接跳走。'
        : '点上面按钮，将在新标签页打开天猫旗舰店（tmall.com）。';
      meta.parentNode.insertBefore(jump, meta.nextSibling);
    }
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
    addJumpNotices(slot);
    addCounter(slot);
    syncCounter(slot);

    /* 2026-12-16：装饰完成信号。首页全屏加载遮罩必须等这个信号才撤，
       否则 React 一挂载就撤遮罩、而本补丁还在 250ms 轮询等广告位节点，
       中间那帧会先露出「带大图海报 + 长免责声明」的大版，再被收成小版，
       用户肉眼可见「先大后小」。发事件 + 打全局标记双通道，防止监听时机
       错过事件时遮罩靠 50ms 轮询也能读到标记。 */
    window.__sxgAdslotDecorated = true;
    try {
      document.dispatchEvent(new Event('sxg-adslot-decorated'));
    } catch (e) { /* 老浏览器没有 Event 构造器也无所谓，轮询标记兜底 */ }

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
