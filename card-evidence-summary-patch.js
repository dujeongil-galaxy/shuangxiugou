/* 内置卡（React 渲染）详情弹窗的证据摘要统一补丁 — 2026-12-31
 *
 * 为什么需要这一层：
 *   站内卡片分两类——自定义卡（customCardsConfig，145 家，由 custom-card-actions.js
 *   渲染「证据来源」面板，已按统一口径摘要）与内置卡（React bundle 渲染，如 Logitech
 *   罗技）。内置卡的详情弹窗自带一段「公开司法文书与事实证据链 (Timeline)」，数据来自
 *   bundle 内硬编码的 evidence 数组（往往只有 1 条），与 brand/ 证据链公示条数（罗技 6 条）
 *   完全对不上：读者以为证据只有一条，还得自己跳到公示区才知道其余条目。
 *
 * 这一层只做展示统一，不碰任何证据正文与评级：
 *   ① 在内置弹窗的 Timeline 区块前插入与自定义卡完全同口径的摘要面板
 *      （总数 N + 判定依据 A 条 + 无关折叠 + 两个入口），HTML 直接复用
 *      custom-card-actions.js 暴露的 window.__sxgSourceLinks.build，避免两份规则漂移；
 *   ② 原 Timeline 原文照旧保留，只在其上方说明「条数以证据链公示为准」；
 *   ③ 幂等 + MutationObserver 自愈：React 重渲染或换一家卡片时重新注入。
 * 口径细则见 README-细则.md §19，机器强制见 verify §113g。
 */
(function () {
  'use strict';

  var MARK = 'data-sxg-ev-sum';
  var NOTE_FLAG = 'data-sxg-ev-note';

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }

  // 弹窗标题 → 证据板 slug：先精确匹配 .bn（「Logitech (罗技)」），再退回包含匹配
  function slugByTitle(title) {
    var t = String(title || '').trim();
    if (!t) return '';
    var ds = $$('#evidence-board details[data-b]');
    var i, d, bn;
    for (i = 0; i < ds.length; i++) {
      d = ds[i];
      bn = $('.bn', d);
      if (bn && String(bn.textContent || '').trim() === t) return d.getAttribute('data-b') || '';
    }
    for (i = 0; i < ds.length; i++) {
      d = ds[i];
      bn = $('.bn', d);
      if (bn && String(bn.textContent || '').indexOf(t) >= 0) return d.getAttribute('data-b') || '';
    }
    return '';
  }

  // 只认内置详情弹窗：全屏遮罩 + 内含 Timeline 标题 + 有 h2/h3 标题
  function innerDialog() {
    var dlgs = $$('div.fixed.inset-0');
    for (var i = 0; i < dlgs.length; i++) {
      var dlg = dlgs[i];
      if (!/Timeline/.test(dlg.textContent || '')) continue;
      var panel = dlg.firstElementChild;
      if (!panel) continue;
      var h = $('h2, h3', panel);
      if (!h) continue;
      return { dlg: dlg, panel: panel, title: String(h.textContent || '').trim() };
    }
    return null;
  }

  // Timeline 区块：从「公开司法文书与事实证据链」这行标题往上找带 space-y 的分组容器
  function timelineBox(panel) {
    var nodes = $$('div,span,p', panel);
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.childElementCount > 1) continue;
      if (!/Timeline/.test(n.textContent || '')) continue;
      var p = n.parentNode;
      for (var k = 0; k < 4 && p && p !== panel; k++) {
        if (String(p.className || '').indexOf('space-y') >= 0) return p;
        p = p.parentNode;
      }
      return n.parentNode;
    }
    return null;
  }

  function jumpToBoard(slug) {
    // 内置弹窗自带「跳转到证据链公示」按钮，优先复用它（它负责关弹窗 + 定位）
    var dlg = innerDialog();
    if (dlg) {
      var btns = $$('button', dlg.panel);
      for (var i = 0; i < btns.length; i++) {
        if (String(btns[i].textContent || '').indexOf('跳转到证据链公示') >= 0) {
          btns[i].click();
          if (typeof window.__sxgOpenEvidenceBoard === 'function') {
            window.__sxgOpenEvidenceBoard('ev-' + slug);
          }
          return;
        }
      }
    }
    if (typeof window.__sxgOpenEvidenceBoard === 'function') {
      window.__sxgOpenEvidenceBoard('ev-' + slug);
      return;
    }
    window.location.href = './index.html#ev-' + slug;
  }

  function inject() {
    var cur = innerDialog();
    if (!cur) return false;
    if (cur.dlg.getAttribute(MARK) === '1') return false;

    var slug = slugByTitle(cur.title);
    if (!slug) return false;

    var api = window.__sxgSourceLinks;
    if (!api || typeof api.build !== 'function') return false;

    var built = api.build({ id: slug });
    if (!built || !built.html) return false;

    var host = timelineBox(cur.panel);
    if (!host || !host.parentNode) return false;

    var wrap = document.createElement('div');
    wrap.setAttribute('data-sxg-ev-summary', '1');
    wrap.innerHTML =
      built.html +
      '<div ' + NOTE_FLAG + '="1" style="margin:2px 0 8px;font-size:11px;color:#94a3b8">' +
        '下方时间线为站内登记原文；证据条数以证据链公示为准（共 ' + built.count + ' 条）。' +
      '</div>';

    host.parentNode.insertBefore(wrap, host);
    cur.dlg.setAttribute(MARK, '1');

    var a = $('[data-sxg-ev-board]', wrap);
    if (a) {
      a.addEventListener('click', function (ev) {
        ev.preventDefault();
        jumpToBoard(a.getAttribute('data-sxg-ev-board') || slug);
      });
    }
    return true;
  }

  function tick() { try { inject(); } catch (e) { /* 补丁失败不影响弹窗本身 */ } }

  function boot() {
    tick();
    if (typeof MutationObserver === 'function') {
      var mo = new MutationObserver(function () { tick(); });
      mo.observe(document.body, { childList: true, subtree: true });
    }
    document.addEventListener('click', function () { setTimeout(tick, 60); }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
