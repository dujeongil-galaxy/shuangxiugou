/* ==========================================================================
   test-dyp-session-once.cjs —— 首页弹窗「同一标签页只弹一次」行为测试
   --------------------------------------------------------------------------
   被测：douyin-prompt.js（浏览器 IIFE，jsdom 真跑）
   2026-12-01 站长新指令覆盖 11-13「刷新必弹」：首页弹窗（.dyp）会话级显隐——
     ① 首次进入该标签页：2.5 秒后自动弹，并写 sessionStorage 标记
     ② 同一标签页刷新：sessionStorage 标记保留 → 不再弹
     ③ 关闭标签页重新打开：sessionStorage 随标签页清空 → 再弹
   用 sessionStorage 而非 localStorage：后者关页后仍在，等于把弹窗永久静音。
   jsdom 的 sessionStorage 不跨 window，故「刷新」用「eval 前预置标记」模拟，
   正是浏览器刷新后 sessionStorage 保留的真实语义。
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
// 2026-12-07：弹窗已永久取消（init 顶部 POPUP_DISABLED return）。本测的是
// 「同一标签页只弹一次」的会话逻辑，不是测是否自动弹出，所以显式绕过开关：
// 只在本测试的源字符串里删掉那一行 return，生产源码与线上行为不变。
const SRC = fs.readFileSync(path.join(ROOT, 'douyin-prompt.js'), 'utf8')
  .replace('if (POPUP_DISABLED) return;', '');
const KEY = 'sxg_dyp_shown_this_tab';

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

function mkDom(seedFlag) {
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
    runScripts: 'outside-only',
    url: 'https://dujeongil-galaxy.github.io/shuangxiugou/',
    pretendToBeVisual: true
  });
  const w = dom.window;
  w.matchMedia = function () {
    return { matches: false, addEventListener: function () {}, removeEventListener: function () {}, addListener: function () {} };
  };
  if (seedFlag) w.sessionStorage.setItem(KEY, '1'); // 模拟「同一标签页刷新后，会话标记仍在」
  w.eval(SRC);
  w.document.dispatchEvent(new w.Event('DOMContentLoaded', { bubbles: true }));
  return { w: w, dom: dom };
}

async function waitOpen(w, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (w.document.querySelector('.dyp.is-open')) return true;
    await new Promise(function (r) { setTimeout(r, 100); });
  }
  return !!w.document.querySelector('.dyp.is-open');
}

(async function () {
  console.log('\n① 首次进入该标签页');
  const a = mkDom(false);
  const opened = await waitOpen(a.w, 3000);
  check('首次进入 2.5 秒后弹出', opened);
  check('弹出后写入 sessionStorage 标记（不是 localStorage）',
    a.w.sessionStorage.getItem(KEY) === '1'
      && a.w.localStorage.getItem(KEY) === null,
    'session=' + a.w.sessionStorage.getItem(KEY) + ' local=' + a.w.localStorage.getItem(KEY));
  a.w.close();

  console.log('\n② 同一标签页刷新（会话标记保留）');
  const b = mkDom(true);
  const reopened = await waitOpen(b.w, 3000);
  check('带会话标记刷新后不再弹出', !reopened);
  b.w.close();

  console.log('\n③ 关闭标签页重新打开（会话标记清空）');
  const c = mkDom(false);
  const reopened2 = await waitOpen(c.w, 3000);
  check('新标签页（会话为空）再次弹出', reopened2);
  c.w.close();

  setTimeout(function () {
    console.log('\n========== 结果：' + passed + ' 项通过，' + failed + ' 项失败 ==========');
    process.exit(failed ? 1 : 0);
  }, 50);
})();
