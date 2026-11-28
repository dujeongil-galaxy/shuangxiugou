#!/usr/bin/env node
/**
 * 外卖平台卡面「站长备注」补丁（rider-douyin-note-patch.js）
 *
 * 站长 2026-11-29 指令：给美团卡（以及淘宝闪购（饿了么）卡）加同一条视频备注——
 * 抖音科普视频《骑了 3 年外卖，你连"员工"都不是》（法律科普 · 新业态劳动者权益，
 * https://v.douyin.com/RpEtHDEdmeg/ ）：
 *   ① 饿了么那种卡 → 淘宝闪购 (饿了么)（带括号那张，自定义卡，走 config.cardNote）；
 *   ② 美团也加上这条视频备注。
 *
 * 为什么美团要单独写脚本：美团是内置卡，数据在压缩 bundle
 * （assets/index-YthXZ9eP.js）里，按仓库铁律**不能改 bundle**。
 * 本脚本在渲染后的 DOM 上插入与自定义卡「站长备注框」同款黄框，
 * bundle 零改动，搜索/筛选重建卡片后由 MutationObserver 补回。
 *
 * 口径纪律（与站内一致）：
 *   · 该视频未点名本站收录的任何平台 → 只按线索如实登记，不进证据链；
 *   · 不作法律定性：骑手是否构成劳动关系、社保与休息权如何落地，以官方公告与
 *     各地法规为准，本站已核实登记的事实以「证据来源」为准。
 *
 * 幂等：备注框打 data-rider-note 标记；同一时刻同一张卡只注入一次。
 */
(function () {
  var TITLE = '站长备注（新业态劳动者权益科普线索，非评级依据）';
  var TEXT = '站长提供的抖音科普视频：《骑了 3 年外卖，你连"员工"都不是》（法律科普 · 新业态劳动者权益），'
    + '视频链接 https://v.douyin.com/RpEtHDEdmeg/ ，复制到抖音打开即可观看。'
    + '该视频未点名本站收录的任何平台，本站仅按线索如实登记在此备注栏，不进入本卡证据链，'
    + '也不构成对任何企业的法律定性；骑手是否构成劳动关系、社保与休息权如何落地，'
    + '以官方公告与各地法规为准。本站已核实并登记的事实以「证据来源」为准。';
  var URL_RE = /https?:\/\/[^\s，。；：）)」』"<>]+/g;

  // 只认内置卡里的美团（标题为「Meituan (美团)」），别误伤别的卡
  function findMeituanCard() {
    var cards = document.querySelectorAll('div.bg-white.rounded-2xl.border');
    for (var i = 0; i < cards.length; i++) {
      var h = cards[i].querySelector('h2, h3');
      if (!h) continue;
      var t = (h.textContent || '').trim();
      if (/^Meituan/.test(t) || /^美团/.test(t)) return cards[i];
    }
    return null;
  }

  function buildBody() {
    var p = document.createElement('p');
    p.setAttribute('style', 'margin:3px 0 0');
    var last = 0, m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(TEXT)) !== null) {
      if (m.index > last) p.appendChild(document.createTextNode(TEXT.slice(last, m.index)));
      var a = document.createElement('a');
      a.href = m[0];
      a.target = '_blank';
      a.rel = 'noopener noreferrer nofollow';
      a.setAttribute('style', 'color:inherit;font-weight:700;text-decoration:underline;word-break:break-all');
      a.textContent = m[0];
      p.appendChild(a);
      last = m.index + m[0].length;
    }
    if (last < TEXT.length) p.appendChild(document.createTextNode(TEXT.slice(last)));
    return p;
  }

  function patchNote(card) {
    if (card.querySelector('[data-rider-note]')) return true;
    var inner = card.querySelector('div.p-5.space-y-3\\.5') || card;
    var box = document.createElement('div');
    box.setAttribute('data-rider-note', '1');
    box.setAttribute('style', 'margin:2px 0 0;padding:10px 12px;border:1px solid #fde68a;'
      + 'border-left:4px solid #d97706;border-radius:10px;background:#fffbeb;'
      + 'color:#92400e;font-size:12.5px;line-height:1.75');
    var head = document.createElement('div');
    head.setAttribute('style', 'font-weight:800;font-size:13px;color:#b45309;margin:0 0 4px');
    head.textContent = TITLE;
    box.appendChild(head);
    box.appendChild(buildBody());
    var anchor = inner.children.length > 1 ? inner.children[1] : null;
    if (anchor) inner.insertBefore(box, anchor);
    else inner.appendChild(box);
    return true;
  }

  function patchOnce() {
    var card = findMeituanCard();
    if (!card) return;
    try {
      patchNote(card);
    } catch (e) {
      console.error('[双休购] 美团卡面备注补丁执行失败：', e);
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
    console.error('[双休购] 美团卡面备注补丁监听失败：', e);
  }
})();
