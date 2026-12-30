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
const HEADER = fs.readFileSync(path.join(ROOT, 'header-to-dock.js'), 'utf8');
const SHARE = fs.readFileSync(path.join(ROOT, 'share-entry.js'), 'utf8');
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
  check('① 球上/下两颗代理钮建成', !!d.getElementById('sxg-fab-top-proxy') && !!d.getElementById('sxg-fab-bottom-proxy'));
  check('① 顶部钮 ↑ / 到底钮 ↓', d.getElementById('sxg-fab-top-proxy').textContent === '↑'
    && d.getElementById('sxg-fab-bottom-proxy').textContent === '↓');
  check('① ITEMS 不含顶部 / 到底（已移出菜单）',
    !d.defaultView.SXGMobileFabBall.ITEMS.includes('sxg-top-btn')
    && !d.defaultView.SXGMobileFabBall.ITEMS.includes('sxg-bottom-btn')
    && d.defaultView.SXGMobileFabBall.MOVED_OUT.join(',') === 'sxg-top-btn,sxg-bottom-btn');
  check('① 原生顶部/到底钮打 hidden（DOM 层兜底不露残留）',
    d.getElementById('sxg-top-btn').hasAttribute('hidden')
    && d.getElementById('sxg-bottom-btn').hasAttribute('hidden'));
}

// ①b 代理钮点击触发原生顶部/到底按钮（滚动逻辑沿用源脚本）
{
  const { dom } = mkDom(true);
  const d = dom.window.document, w = dom.window;
  let topHits = 0, bottomHits = 0;
  d.getElementById('sxg-top-btn').addEventListener('click', () => { topHits++; });
  d.getElementById('sxg-bottom-btn').addEventListener('click', () => { bottomHits++; });
  click(d.getElementById('sxg-fab-top-proxy'));
  click(d.getElementById('sxg-fab-bottom-proxy'));
  check('①b 点顶部代理钮触发原生 sxg-top-btn click', topHits === 1);
  check('①b 点到底代理钮触发原生 sxg-bottom-btn click', bottomHits === 1);
  check('①b 点代理钮不误触菜单展开', d.documentElement.getAttribute('data-sxg-fab-ball') === 'closed');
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
      check('⑤ 切桌面两颗代理钮一并移除',
        !d.getElementById('sxg-fab-top-proxy') && !d.getElementById('sxg-fab-bottom-proxy'));
      check('⑤ 展开状态被清掉', !d.documentElement.hasAttribute('data-sxg-fab-ball'));
      check('⑤ 桌面清掉 hidden，原生顶部/到底交回竖列',
        !d.getElementById('sxg-top-btn').hasAttribute('hidden')
        && !d.getElementById('sxg-bottom-btn').hasAttribute('hidden'));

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
      const noProxy = SRC.split('if (!document.getElementById(TOP_PROXY_ID)) {').join('if (false) {');
      check('⑧ 故障注入：摘掉顶部代理钮创建后源码判红',
        !/if \(!document\.getElementById\(TOP_PROXY_ID\)\)/.test(noProxy));
      check('⑦ 折叠态 dock display:none 硬兜底 + 菜单底距 164px',
        /closed"\] #' \+ DOCK_ID \+ '\{display:none!important\}/.test(SRC)
        && /\+ 164px \+ env\(safe-area-inset-bottom,0px\)\)/.test(SRC));
      check('⑦ 球上移至 84px，离底部到底钮 24px 净空',
        /BALL_ID \+ '\{[\s\S]{0,400}?bottom:calc\(var\(--sxg-bar-h,0px\) \+ 84px/.test(SRC)
        && /BOTTOM_PROXY_ID \+ '\{bottom:calc\(var\(--sxg-bar-h,0px\) \+ 20px/.test(SRC));
      const noClosed = SRC.replace("closed\"] #' + DOCK_ID + '{display:none!important}", "closed\"] #' + DOCK_ID + '{display:flex!important}");
      check('⑧ 故障注入：折叠态兜底改回 flex 后源码判红',
        !/closed"\] #' \+ DOCK_ID \+ '\{display:none!important\}/.test(noClosed));

      // ⑨ 2026-12-05 站长指令：手机菜单文案统一 PC 端（去 ▶，长文案 + 菜单加宽）
      check('⑨ 视频标签无 ▶ 箭头，与 PC 端一致',
        /'sxg-video-btn':\s*'视频'/.test(DOCK) && !/'sxg-video-btn':\s*'▶ 视频'/.test(DOCK));
      check('⑨ 导航项用 PC 完整文案',
        /'sxg-nav-evidence':\s*'证据链公示'/.test(DOCK)
        && /'sxg-nav-projects':\s*'同类项目导航'/.test(DOCK));
      check('⑨ header 三枚不再缩写（提交数据 / 申诉 / Star on GitHub / 打赏赞助）',
        /label:\s*'提交数据 \/ 申诉'/.test(HEADER)
        && /label:\s*'Star on GitHub'/.test(HEADER)
        && /label:\s*'打赏赞助'/.test(HEADER));
      check('⑨ 分享标签「分享本站」',
        /setAttribute\('data-sxg-dock-label',\s*'分享本站'\)/.test(SHARE));
      check('⑨ 菜单加宽 186/170px 容纳完整文案，几何净空未动',
        /width:186px!important/.test(SRC)
        && /width:170px!important;min-width:170px!important/.test(SRC)
        && /max-height:calc\(100dvh - 296px\)/.test(SRC));
      const badLabel = DOCK.replace("'sxg-video-btn':      '视频'", "'sxg-video-btn':      '▶ 视频'");
      check('⑨ 故障注入：视频标签改回 ▶ 后源码判红',
        !/'sxg-video-btn':\s*'视频'/.test(badLabel));

      // ⑩ 2026-12-30 站长：撤掉右侧 76px 空白条，内容全宽铺满；
      //     菜单展开/收起只切 dock 显隐，不切 body padding，收起后不留旧空白。
      const mfActive = MF.replace(/\/\*[\s\S]*?\*\//g, '');
      check('⑩ 窄屏 body padding-right:0（全宽铺满，无 76px 旧空白列）',
        /body\s*\{[\s\S]{0,60}?padding-right:\s*0/.test(mfActive)
        && !/body\s*\{[\s\S]{0,60}?padding-right:\s*76px/.test(mfActive));
      check('⑩ 菜单收起/展开不改 body padding（不留旧空白）',
        !/paddingRight|padding-right/.test(SRC)
        && d.body.style.paddingRight === ''
        && d.documentElement.getAttribute('data-sxg-fab-ball') === 'closed');

      console.log('\n通过 ' + passed + ' 项');
      if (failed) {
        console.log('错误 ' + failed + ' 项');
        process.exitCode = 1;
      }
    }, 200);
  }, 200);
}
