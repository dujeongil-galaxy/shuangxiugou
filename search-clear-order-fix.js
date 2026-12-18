// 搜索框删空后卡片顺序残留修复（v5：事后核对 + 原位重排 + 5 秒空态守护，不回放、不要遮罩）
// ============================================================
// 问题：中文/拼音在搜索框里搜过再删空，企业卡片首屏顺序残留（回不到默认 Patagonia 序）。
//   根因在 bundle：IME 路径的排序 state 没复位，且删空后 100ms 的延迟 effect 用残留结果
//   重排，各 DOM 补丁（stat-filter / filterCustomCards / u-grade-patch）再逐个重注入。
//
// 沿革：
//   v1~v3（2026-11-06 起）缓存基准序 → 检测空态偏离 → 回放「回填最近词(data-scof-last)
//     → RESET_DELAY=1200ms → 清空」，逼 bundle 的延迟 effect 在干净态重跑。
//     代价：删空后 1.2s 结果区裸露回填词，只能靠 filter-flash.js 的整屏磨砂盖住
//     （11-07 挂起/撤除契约 sxg-scof-hold / release，11-10 升级成 6 秒强制期 + 倒计时）。
//   2026-12-17 站长裁定「整块遮罩提示全部取消」，filter-flash.js 空壳化（?v=8），
//     那段 1.2s 回放就赤裸暴露，成为删空后唯一的「闪」。
//   2026-12-18 改本版：斩断回放 —— 不再回填、不再派发合成 input、不再与遮罩脚本约定
//     hold/release；删空只让 bundle 自己走正常的「非空 → 空」复位分支，
//     等它的延迟 effect 跑完（rAF×2 + 260/700ms 两档）再核对基准序，
//     只有真的偏离才按基准序做一次原位 insertBefore 重排（不重放、不重建节点、不闪）。
//   v5（同日）：实测拼音删空后 bundle 会在 700ms 之后又错序一次（图片懒加载 / 延迟重渲染），
//     三档定时核对抓不住，故在删空后开 5 秒「空态守护」：空态下结果区 childList 一变就
//     去抖 80ms 核对一次，顺序对了立刻收手（幂等，不与 bundle 抢着改）。
//     同日再收紧三处判定，都是实测踩出来的：
//       ① 基准序必须等标题序列连续 3 次完全相同才采 —— 只比卡数会采到增量渲染中间态，
//          脏基准等于把错序当正确序固化，之后怎么核都「看着正常」。
//       ② 顺序判定改「相对序 + 同父容器内比较」：卡片增量渲染、过滤子集、跨容器布局都不误判，
//          也避免跨容器错位导致反复重排的拉锯。
//       ③ 卡片数远少于基准（评级等筛选态）一律不介入：那是站点自己的排序语义。
//
// 契约边界：
//   · 本脚本只读 DOM、只在偏离时移动节点；不写 input.value、不派发 input 事件、
//     不建遮罩/样式、不挂全局磨砂。已不再向 filter-flash.js 发任何事件。
//   · 卡片选择器与全站 CARD_SEL 一致：div.bg-white.rounded-2xl.border（只算可见卡）。
//   · baseline 只在页面全量稳定态（>100 张且标题序列连续 3 次相同）取一次；
//     取不到就整段跳过，绝不猜 —— 用户开局就搜索时，本脚本宁可不介入。
//   · IME 组词期间（compositionstart → compositionend）不核对，避免中间态反复过滤时
//     自己动 DOM；compositionend 之后仍为空才核对。
// ============================================================
(function () {
  'use strict';
  var SEARCH_ID = 'site-search-input';
  var CARD_SEL = 'div.bg-white.rounded-2xl.border';
  // 核对时点（相对删空）：0 = rAF×2 之后立刻，260/700 = 覆盖 bundle 的延迟 effect 与补丁重注入
  var CHECK_DELAYS = [0, 260, 700];
  // 删空后的空态守护窗口：bundle 的图片懒加载 / 延迟重渲染会在更晚的时候二次错序
  var GUARD_MS = 5000;
  var DEBOUNCE_MS = 80;
  var baseline = null;   // 全量态卡片标题序列
  var fixing = false;    // 重排进行中：忽略同一帧里自己引起的连锁核对
  var composing = false; // IME 组词中：不核对（组词中间态的顺序本身在抖，插手就是添乱）
  var timers = [];

  function cards() {
    return [].slice.call(document.querySelectorAll(CARD_SEL))
      .filter(function (c) { return c.offsetParent !== null; });
  }

  function titleOf(c) {
    var h = c.querySelector('h3') || c.querySelector('h2') || c.querySelector('.font-bold');
    return h ? h.textContent.trim() : '';
  }

  // 基准序只从「未受搜索污染的全量稳定态」采集：标题序列连续 3 次完全相同才认。
  // 只比数量不够——首屏是增量渲染，数量相同但顺序还在变，采到就是脏基准（会把错序当成正确序固化）。
  var baseTries = 0, lastSig = '', hits = 0, baseTimer = null;

  function watchBaseline() {
    if (baseTimer || baseline) return;
    baseTimer = setInterval(function () {
      if (baseline) { clearInterval(baseTimer); baseTimer = null; return; }
      var t = cards().map(titleOf);
      var sig = t.join('\u0001');
      if (t.length > 100 && sig === lastSig) hits++; else { hits = 0; lastSig = sig; }
      if (hits >= 2) {
        baseline = t;
        clearInterval(baseTimer); baseTimer = null;
        return;
      }
      if (++baseTries > 60) { clearInterval(baseTimer); baseTimer = null; }
    }, 600);
  }

  // 标题 → 在基准序里的名次
  function makeOrderMap() {
    var m = {};
    if (!baseline) return m;
    for (var i = 0; i < baseline.length; i++) m[baseline[i]] = i;
    return m;
  }

  function groupByParent(list) {
    var groups = [], key = [];
    list.forEach(function (c) {
      var p = c.parentNode;
      var i = key.indexOf(p);
      if (i < 0) { i = key.length; key.push(p); groups.push([]); }
      groups[i].push(c);
    });
    return groups;
  }

  // 偏离判定：把当前可见卡的基准名次投影出来，只要单调递增就算顺序正常。
  // 用相对序而不是「序列全等」，增量渲染 / 过滤子集 / 未知新卡都不会误判；
  // 按父容器分组比较，跨容器的位置由站点结构决定，不介入（否则会来回拉锯）。
  function verify() {
    if (!baseline || baseline.length < 11) return false;
    var list = cards();
    if (list.length < 2) return false;
    // 筛选/评级态：卡片数远少于基准，是站点自己的排序语义，不介入
    if (list.length * 100 < baseline.length * 95) return false;
    var om = makeOrderMap();
    var need = false;
    groupByParent(list).forEach(function (group) {
      var ranks = [];
      group.forEach(function (c) {
        var r = om[titleOf(c)];
        if (r !== undefined) ranks.push(r);
      });
      if (ranks.length < 2) return;
      for (var i = 1; i < ranks.length; i++) {
        if (ranks[i] < ranks[i - 1]) { need = true; break; }
      }
    });
    if (!need) return false;
    return reorder(list);
  }

  // 原位重排：只对真正错位的节点做 insertBefore（不重建、不卸载、无过渡、无闪烁）
  //   ① 先钉首卡：首卡若被挤到后面，先把它挪回组内第一个子元素之前；
  //   ② 再逐张锚定：按基准序，把每张挪到前一张之后；已在正确位置直接跳过。
  //   只动必要节点，容得下 baseline 与站点默认序的细微差异（整体重排会把差异放大成错乱）。
  function reorder(list) {
    var om = makeOrderMap();
    var moved = 0;
    groupByParent(list).forEach(function (group) {
      var parent = group[0].parentNode;
      if (!parent) return;
      var planned = group.map(function (c) {
        var r = om[titleOf(c)];
        return { el: c, rank: r === undefined ? Infinity : r };
      }).sort(function (a, b) {
        if (a.rank === b.rank) return 0;
        return a.rank < b.rank ? -1 : 1;
      });
      if (planned.length < 2) return;

      // ① 钉首卡
      var firstKid = parent.children[0];
      if (firstKid && planned[0].el !== firstKid && group.indexOf(firstKid) >= 0) {
        parent.insertBefore(planned[0].el, firstKid);
        moved++;
      }

      // ② 逐张锚定
      for (var m = 1; m < planned.length; m++) {
        var cur = planned[m].el;
        var prev = planned[m - 1].el;
        if (cur === prev.nextSibling) continue;              // 已经在前一张后面，不动
        if (cur.compareDocumentPosition(prev) & 4) {         // prev 在 cur 之后，等 prev 归位再处理
          prev.parentNode.insertBefore(prev, cur.nextSibling);
          var swap = planned[m - 1]; planned[m - 1] = planned[m]; planned[m] = swap;
          moved++;
          continue;
        }
        prev.parentNode.insertBefore(cur, prev.nextSibling);
        moved++;
      }
    });
    if (moved) window.__sxgScofFixes = (window.__sxgScofFixes || 0) + 1;  // 诊断计数（只读，无 DOM 副作用）
    return moved > 0;
  }

  // ---- 空态守护 ----
  var guardObserver = null, guardUntil = 0, debounceTimer = null;

  function stopGuard() {
    if (guardObserver) { guardObserver.disconnect(); guardObserver = null; }
    if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
    guardUntil = 0;
  }

  function guardCheck() {
    if (!guardUntil || Date.now() > guardUntil) { stopGuard(); return; }
    var inp = document.getElementById(SEARCH_ID);
    if (!inp || inp.value) return;   // 只在空态动手
    if (fixing) return;              // 重排中不重入
    if (composing) return;           // 组词中不插手
    runCheck();
  }

  function startGuard() {
    stopGuard();
    guardUntil = Date.now() + GUARD_MS;
    var root = document.getElementById('root') || document.body;
    if (!root || typeof MutationObserver === 'undefined') return;
    guardObserver = new MutationObserver(function () {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(guardCheck, DEBOUNCE_MS);
    });
    guardObserver.observe(root, { childList: true, subtree: true });
  }

  function cancel() {
    timers.forEach(function (t) { clearTimeout(t); });
    timers = [];
  }

  function runCheck() {
    if (fixing) return;
    fixing = true;
    var st = window.__sxgScofStat || (window.__sxgScofStat = { checks: 0, fixed: 0, err: 0 });
    st.checks++;
    try { if (verify()) st.fixed++; } catch (e) { st.err++; } finally { fixing = false; }
  }

  // 删空后核对：rAF×2 先让首帧渲染落地，再按三档时点各核一次（任一档一致就自然跳过）
  function schedule() {
    cancel();
    startGuard();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(function () {
        requestAnimationFrame(function () { runCheck(); });
      });
    } else {
      runCheck();
    }
    CHECK_DELAYS.slice(1).forEach(function (d) {
      timers.push(setTimeout(runCheck, d));
    });
  }

  function bind(inp) {
    if (!inp || inp.dataset.scofBound === '1') return;
    inp.dataset.scofBound = '1';
    watchBaseline();

    inp.addEventListener('input', function () {
      if (fixing) return;
      if (composing) return;
      if (inp.value) return;   // 非空态交给 bundle 自己过滤，本脚本不介入
      schedule();              // 删空：不写 value、不回填、不派发合成事件
    });

    // IME 组词期间不核对；上屏后若仍是空（用户拼音删空退到空）再核一次
    inp.addEventListener('compositionstart', function () { composing = true; cancel(); });
    inp.addEventListener('compositionend', function () {
      composing = false;
      if (!inp.value) schedule();
    });
  }

  // 轮询挂载（bundle 是 type=module，搜索框晚于本脚本渲染）
  var tries = 0;
  var timer = setInterval(function () {
    var inp = document.getElementById(SEARCH_ID);
    if (inp) { bind(inp); clearInterval(timer); }
    else if (++tries > 80) clearInterval(timer);
  }, 250);

  // 切 tab 时搜索框会被 React 重挂载，重新绑定；load 后补抓基准（防首屏未渲染全）
  var root = document.getElementById('root') || document.body;
  if (root && typeof MutationObserver !== 'undefined') {
    new MutationObserver(function () {
      var inp = document.getElementById(SEARCH_ID);
      if (inp) bind(inp);
    }).observe(root, { childList: true, subtree: true });
  }
  window.addEventListener('load', function () { setTimeout(watchBaseline, 1500); });
  watchBaseline();
})();