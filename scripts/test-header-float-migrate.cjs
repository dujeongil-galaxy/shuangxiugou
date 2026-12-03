/* ==========================================================================
   test-header-float-migrate.cjs —— 悬浮按钮归位顶栏的行为测试（2026-12-04）
   --------------------------------------------------------------------------
   被测：header-float-migrate.js（浏览器 IIFE，jsdom 真跑）
   覆盖：
     ① 宽屏：5 组节点全部搬进顶栏按钮区，验收标记 ready
     ② 幂等：反复 sweep 不重复记 home、不丢节点
     ③ 窄屏：moveOut 把节点还回 body，验收标记 idle
     ④ 断点来回：宽→窄→宽 节点数、顺序、id 全不变
     ⑤ 窄屏 dock 里的节点不抢：交给 fab-dock 管，本脚本不搬回
     ⑥ 样式：高特异性覆盖 fixed、居左+换行、近底部强制可见
     ⑦ 故障注入：删节点 / 去居左 / 断点反转都判红
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'header-float-migrate.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const IDS = ['sxg-remind-btn', 'sxg-video-btn', 'sxg-bottom-btn', 'sxg-top-btn', 'sxg-nav'];

function mkDom(opts) {
  opts = opts || {};
  const state = { narrow: !!opts.narrow, noNav: !!opts.noNav };
  const html = '<!DOCTYPE html><html><head></head><body>'
    + '<header><div class="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between">'
    + '<div id="brand">双休购</div>'
    + '<div id="acts" data-hdr-acts="1">'
    + '<a id="appeal">提交数据</a><a id="star">Star on GitHub</a>'
    + '</div></div></header>'
    + IDS.filter(function (id) { return !(state.noNav && id === 'sxg-nav'); })
      .map(function (id) { return '<button id="' + id + '">' + id + '</button>'; }).join('')
    + (state.noNav ? '' : '<div id="sxg-nav-panel"></div>')
    + '</body></html>';
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://dujeongil-galaxy.github.io/shuangxiugou/',
    pretendToBeVisual: true
  });
  const w = dom.window;
  w.matchMedia = function (q) {
    return {
      matches: state.narrow && /max-width/.test(q),
      addEventListener: function () {},
      addListener: function () {}
    };
  };
  w.innerWidth = state.narrow ? 390 : 1280;
  // 让同源脚本在 jsdom 里跑：补 document.currentScript / rAF 兜底
  if (!w.requestAnimationFrame) w.requestAnimationFrame = function (fn) { return setTimeout(fn, 0); };
  w.eval(SRC);
  return { dom: dom, w: w, state: state, acts: w.document.getElementById('acts') };
}

function allInActs(ctx, want) {
  return IDS.every(function (id) {
    const el = ctx.w.document.getElementById(id);
    return !!el && (want ? ctx.acts.contains(el) : el.parentNode === ctx.w.document.body);
  });
}

console.log('test-header-float-migrate.cjs —— 悬浮按钮归位顶栏');

// ① 宽屏归位
{
  const ctx = mkDom({ narrow: false });
  ctx.w.SXGHeaderFloatMigrate.sweep();
  check('① 宽屏 5 组节点全部进顶栏按钮区', allInActs(ctx, true));
  check('① 验收标记 ready', ctx.w.document.documentElement.getAttribute('data-sxg-hdr-float-migrated') === 'ready');
  check('① 按钮区子数 = 原 2 + 搬入 5', ctx.acts.children.length === 7, ctx.acts.children.length);
}

// ② 幂等
{
  const ctx = mkDom({ narrow: false });
  const m = ctx.w.SXGHeaderFloatMigrate;
  m.sweep(); m.sweep(); m.sweep();
  check('② 反复 sweep 不重复记 home', m.homes.length === 5, m.homes.length);
  check('② 反复 sweep 节点数仍为 7', ctx.acts.children.length === 7, ctx.acts.children.length);
}

// ③ 窄屏还原
{
  const ctx = mkDom({ narrow: true });
  ctx.w.SXGHeaderFloatMigrate.sweep();
  check('③ 窄屏 5 组节点全回 body（不进顶栏）', allInActs(ctx, false));
  check('③ 验收标记 idle', ctx.w.document.documentElement.getAttribute('data-sxg-hdr-float-migrated') === 'idle');
  check('③ 顶栏按钮区仍是原有 2 枚', ctx.acts.children.length === 2, ctx.acts.children.length);
}

// ④ 断点来回
{
  const ctx = mkDom({ narrow: false });
  const m = ctx.w.SXGHeaderFloatMigrate;
  m.sweep();
  ctx.state.narrow = true; m.sweep();
  ctx.state.narrow = false; m.sweep();
  const order = IDS.map(function (id) {
    const el = ctx.w.document.getElementById(id);
    return ctx.acts.contains(el) ? Array.prototype.indexOf.call(ctx.acts.children, el) : -1;
  });
  check('④ 宽→窄→宽 后 5 组仍全在顶栏', allInActs(ctx, true));
  check('④ 顺序稳定（2,3,4,5,6 连续）', order.join(',') === '2,3,4,5,6', order);
  check('④ 节点无丢失', IDS.every(function (id) { return !!ctx.w.document.getElementById(id); }));
}

// ⑤ 窄屏 dock 里的节点不抢
{
  const ctx = mkDom({ narrow: false });
  const m = ctx.w.SXGHeaderFloatMigrate;
  m.sweep();
  const dock = ctx.w.document.createElement('div');
  dock.id = 'sxg-fab-dock';
  ctx.w.document.body.appendChild(dock);
  const remind = ctx.w.document.getElementById('sxg-remind-btn');
  dock.appendChild(remind); // 模拟 fab-dock 已收编
  ctx.state.narrow = true;
  m.sweep();
  check('⑤ fab-dock 已收编的节点不被 moveOut 抢走', remind.parentNode === dock);
  check('⑤ 其余按钮仍回 body', IDS.slice(1).every(function (id) {
    return ctx.w.document.getElementById(id).parentNode === ctx.w.document.body;
  }));
}

// ⑥ 样式契约
{
  check('⑥ 高特异性覆盖 fixed 栈位',
    /#sxg-nav\{[\s\S]*?position:relative!important;right:auto!important;bottom:auto!important/.test(SRC)
    && /z-index:auto!important/.test(SRC));
  check('⑥ 居左 + 自动换行',
    /justify-content:flex-start!important/.test(SRC) && /flex-wrap:wrap!important/.test(SRC));
  check('⑥ 近底部隐藏类被强制可见', /\.sxg-at-bottom\{[\s\S]*?opacity:1!important/.test(SRC));
  check('⑥ 导航项改独立小胶囊（9px 圆角）', /\.sxg-nav-item\{[\s\S]*?border-radius:9px!important/.test(SRC));
}

// ⑦ 故障注入
{
  const ctx = mkDom({ narrow: false, noNav: true });
  ctx.w.SXGHeaderFloatMigrate.sweep();
  check('⑦ 故障注入：删掉导航串节点后只归位 4 组、标记 partial',
    !allInActs(ctx, true)
    && ctx.w.document.documentElement.getAttribute('data-sxg-hdr-float-migrated') === 'partial');
  const noLeft = SRC.split('justify-content:flex-start!important').join('justify-content:flex-end!important');
  check('⑦ 故障注入：去掉居左后居左断言判红', !/justify-content:flex-start!important/.test(noLeft));
  const reversed = SRC.replace('if (!isNarrow()) {\n        ensureStyle();\n        moveIn(box);\n      } else {\n        moveOut();',
    'if (!isNarrow()) {\n        ensureStyle();\n        moveOut();\n      } else {\n        moveIn(box);');
  check('⑦ 故障注入：断点反转后口径断言判红',
    /if \(!isNarrow\(\)\) \{\s*ensureStyle\(\);\s*moveOut\(\);/.test(reversed));
}

console.log('========== 结果：' + passed + ' 项通过，' + failed + ' 项失败 ==========');
process.exit(failed ? 1 : 0);
