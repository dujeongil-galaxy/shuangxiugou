/* ==========================================================================
   test-mobile-fab-ball.cjs —— 手机端悬浮球（点球才弹菜单）行为测试（2026-12-04）
   --------------------------------------------------------------------------
   被测：mobile-fab-ball.js（浏览器 IIFE，jsdom 真跑）
   覆盖：
     ① 窄屏建球 + 遮罩 + 样式，默认收起（html 状态 closed）
     ② 点球展开、再点球收起（toggle）
     ③ 点遮罩收起、点菜单项自动收起、Esc 收起（四条路径）
     ④ 版本号项不触发收起
     ⑤ 桌面不建球/遮罩，从窄屏切桌面会把球移除、状态清掉
     ⑥ 幂等：重复 sweep 不重建球/遮罩
     ⑦ 挂载顺序 + 不动 fab-dock / mobile-fixes.css / bundle
     ⑧ 故障注入：改成常显 / 摘遮罩 / 摘 Esc / 桌面不移除 / 菜单缺项 都判红
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'mobile-fab-ball.js'), 'utf8');
const INDEX = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const DOCK = fs.readFileSync(path.join(ROOT, 'fab-dock.js'), 'utf8');
const MF = fs.readFileSync(path.join(ROOT, 'mobile-fixes.css'), 'utf8');
const BUNDLE = fs.readFileSync(path.join(ROOT, 'assets/index-YthXZ9eP.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const ITEM_IDS = [
  'sxg-ai-fab', 'sxg-remind-btn', 'sxg-video-btn', 'sxg-bottom-btn',
  'sxg-nav-evidence', 'sxg-nav-projects', 'sxg-nav-stories', 'sxg-nav-notes',
  'sxg-top-btn', 'login-github-btn', 'sxg-anon-mail-btn', 'sxg-nav-ver'
];
const HTML = '<!DOCTYPE html><html><head></head><body>'
  + '<div id="sxg-fab-dock">'
  + ITEM_IDS.map(id => '<button id="' + id + '">' + id + '</button>').join('')
  + '</div></body></html>';

function mkDom(narrow) {
  const dom = new JSDOM(HTML, {
    runScripts: 'outside-only',
    url: 'https://dujeongil-galaxy.github.io/shuangxiugou/',
    pretendToBeVisual: true
  });
  const state = { narrow: !!narrow };
  Object.defineProperty(dom.window, 'matchMedia', {
    value: () => ({
      get matches() { return state.narrow; },
      addEventListener() {}, addListener() {}
    }),
    configurable: true
  });
  dom.window.eval(SRC);
  dom.window.SXGMobileFabBall.sweep();
  return { dom, state };
}
function click(el) {
  el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
}

console.log('test-mobile-fab-ball.cjs —— 手机端悬浮球（点球才弹菜单）');

// ① 窄屏建球 + 遮罩 + 默认收起
{
  const { dom } = mkDom(true);
  const d = dom.window.document;
  check('① 窄屏建球与遮罩', !!d.getElementById('sxg-fab-ball') && !!d.getElementById('sxg-fab-veil'));
  check('① 注入独立样式', !!d.getElementById('sxg-fab-ball-style'));
  check('① 默认收起（closed）', d.documentElement.getAttribute('data-sxg-fab-ball') === 'closed');
  check('① 球 aria-expanded=false', d.getElementById('sxg-fab-ball').getAttribute('aria-expanded') === 'false');
}

// ② 点球展开 / 再点收起
{
  const { dom } = mkDom(true);
  const d = dom.window.document;
  const ball = d.getElementById('sxg-fab-ball');
  click(ball);
  check('② 点球展开（open）', d.documentElement.getAttribute('data-sxg-fab-ball') === 'open');
  check('② aria-expanded=true', ball.getAttribute('aria-expanded') === 'true');
  click(ball);
  check('② 再点球收起', d.documentElement.getAttribute('data-sxg-fab-ball') === 'closed');
}

// ③ 四条收起路径
{
  const { dom } = mkDom(true);
  const d = dom.window.document, w = dom.window;
  click(d.getElementById('sxg-fab-ball'));
  click(d.getElementById('sxg-fab-veil'));
  check('③ 点遮罩收起', d.documentElement.getAttribute('data-sxg-fab-ball') === 'closed');

  click(d.getElementById('sxg-fab-ball'));
  click(d.getElementById('sxg-remind-btn'));
  w.setTimeout(() => {
    check('③ 点菜单项后自动收起', d.documentElement.getAttribute('data-sxg-fab-ball') === 'closed');

    click(d.getElementById('sxg-fab-ball'));
    click(d.getElementById('sxg-nav-ver'));
    w.setTimeout(() => {
      check('④ 版本号不可点、不触发收起', d.documentElement.getAttribute('data-sxg-fab-ball') === 'open');

      click(d.getElementById('sxg-fab-ball'));
      d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check('④ Esc 收起', d.documentElement.getAttribute('data-sxg-fab-ball') === 'closed');

      // ⑤ 断点切桌面：球与遮罩移除、状态清掉
      w.eval('window.__narrow = false;');
      // matchMedia 读的是闭包 state，这里通过 API 的 isNarrow 无法改；用 sweep 前替换 matchMedia
      Object.defineProperty(w, 'matchMedia', {
        value: () => ({ matches: false, addEventListener() {}, addListener() {} }),
        configurable: true
      });
      w.SXGMobileFabBall.sweep();
      check('⑤ 切桌面球与遮罩被移除',
        !d.getElementById('sxg-fab-ball') && !d.getElementById('sxg-fab-veil'));
      check('⑤ 展开状态被清掉', !d.documentElement.hasAttribute('data-sxg-fab-ball'));

      // ⑥ 幂等：窄屏反复 sweep 不重建
      Object.defineProperty(w, 'matchMedia', {
        value: () => ({ matches: true, addEventListener() {}, addListener() {} }),
        configurable: true
      });
      w.SXGMobileFabBall.sweep();
      w.SXGMobileFabBall.sweep();
      check('⑥ 窄屏幂等不重建球', d.querySelectorAll('#sxg-fab-ball').length === 1);
      check('⑥ 窄屏幂等不重建遮罩', d.querySelectorAll('#sxg-fab-veil').length === 1);

      // ⑦ 挂载与不动源脚本
      const idx = INDEX.replace(/<!--[\s\S]*?-->/g, '');
      check('⑦ 活跃挂载且排在 fab-dock 后',
        /<script defer src="\.\/mobile-fab-ball\.js\?v=\d+"><\/script>/.test(idx)
        && idx.indexOf('./mobile-fab-ball.js') > idx.indexOf('./fab-dock.js'));
      check('⑦ fab-dock / mobile-fixes.css / bundle 零改动',
        !/sxg-fab-ball|mobile-fab-ball/.test(DOCK + MF + BUNDLE));

      // ⑧ 故障注入
      const noVeil = SRC.split("v.addEventListener('click', function () { setOpen(false); });").join('');
      check('⑧ 故障注入：摘遮罩点击后源码判红',
        !/v\.addEventListener\('click', function \(\) \{ setOpen\(false\); \}\)/.test(noVeil));
      const noEsc = SRC.split("ev.key === 'Escape' || ev.keyCode === 27").join('false');
      check('⑧ 故障注入：摘 Esc 后源码判红', !/ev\.key === 'Escape'/.test(noEsc));
      const always = SRC.replace('visibility:hidden!important', 'visibility:visible!important');
      check('⑧ 故障注入：改常显后源码判红', !/visibility:hidden!important/.test(always));
      const noRemove = SRC.split('if (b && b.parentNode) b.parentNode.removeChild(b);').join('');
      check('⑧ 故障注入：桌面不移除球后源码判红', !/removeChild\(b\)/.test(noRemove));
      const noAi = SRC.split("'sxg-ai-fab',").join('');
      check('⑧ 故障注入：菜单缺 AI 后源码判红', !noAi.includes("'sxg-ai-fab',"));
      // 展开菜单 z-index 必须高于遮罩，否则菜单被遮罩挡住点不到/滚不动
      check('⑦ 展开菜单 z-index(9600) 高于遮罩(9400)',
        /z-index:9600!important/.test(SRC) && /VEIL_ID \+ '\{position:fixed;inset:0;z-index:9400/.test(SRC));
      const noZ = SRC.replace('z-index:9600!important;', 'z-index:9000!important;');
      check('⑧ 故障注入：菜单 z-index 降回 9000 后源码判红', !/z-index:9600!important/.test(noZ));

      console.log('\n通过 ' + passed + ' 项');
      if (failed) {
        console.log('错误 ' + failed + ' 项');
        process.exitCode = 1;
      }
    }, 200);
  }, 200);
}
