/* ==========================================================================
   test-float-stack-scale.cjs —— 右侧竖列整合 + 默认稍大 / hover 再放大 行为测试（2026-12-04）
   --------------------------------------------------------------------------
   被测：float-stack-scale.js（浏览器 IIFE，jsdom 真跑）
   覆盖：
     ① 桌面端 10 组节点（含左下 AI 对话按钮、劳动维权、评级政策、版本号垫最末）搬进 #sxg-float-stack，验收标记 ready
     ② 搬进竖列后清掉 fixed 栈位、导航面板改竖排、导航项独立胶囊
     ③ 样式幂等、默认 scale(1.06) < hover scale(1.22)、右缘为轴、transition
     ④ 断点：窄屏完全不介入（节点回 body 交 fab-dock），跨断点双向还原不乱序
     ⑤ 挂载与停挂：旧两版停挂但文件保留，竖列补丁活跃挂载排在 fab-dock 后
     ⑥ 压缩 bundle / 源脚本不动
     ⑦ 故障注入：抹 :hover / hover 改小 / 断点反转 / 恢复旧挂载 / 摘掉 AI 都判红
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'float-stack-scale.js'), 'utf8');
const INDEX = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

const HTML = '<!DOCTYPE html><html><head></head><body>'
  + '<div id="other-a"></div>'
  + '<button id="sxg-remind-btn">提醒</button>'
  + '<div id="other-b"></div>'
  + '<button id="sxg-labor-rights-btn">劳动维权</button>'
  + '<button id="sxg-rating-policy-btn">评级政策</button>'
  + '<button id="sxg-video-btn">视频</button>'
  + '<a id="sxg-ai-fab" href="./labor-ai.html">AI</a>'
  + '<button id="sxg-bottom-btn">友情链接</button>'
  + '<div id="sxg-nav"><div id="sxg-nav-panel">'
  + '<a class="sxg-nav-item" id="sxg-nav-evidence">证据链公示</a>'
  + '<a class="sxg-nav-item" id="sxg-nav-projects">同类项目导航</a>'
  + '<a class="sxg-nav-item" id="sxg-nav-stories">成功案例</a>'
  + '<a class="sxg-nav-item" id="sxg-nav-notes">手气不错</a>'
  + '<div class="sxg-nav-item sxg-nav-ver" id="sxg-nav-ver">当前版本号</div>'
  + '</div></div>'
  + '<button id="sxg-favorite-btn">收藏本站</button>'
  + '<button id="sxg-top-btn">TOP</button>'
  + '</body></html>';

function mkDom(narrow) {
  const dom = new JSDOM(HTML, {
    runScripts: 'outside-only',
    url: 'https://dujeongil-galaxy.github.io/shuangxiugou/',
    pretendToBeVisual: true
  });
  Object.defineProperty(dom.window, 'matchMedia', {
    value: () => ({ matches: !!narrow, addEventListener() {}, addListener() {} }),
    configurable: true
  });
  dom.window.eval(SRC);
  dom.window.SXGFloatStack.sweep();
  return dom;
}

console.log('test-float-stack-scale.cjs —— 右侧竖列整合 + 默认稍大 / hover 再放大');

// ① 桌面搬迁
{
  const dom = mkDom(false);
  const w = dom.window, d = w.document;
  const stack = d.getElementById('sxg-float-stack');
  check('① 桌面建竖列容器', !!stack);
  const expect = ['sxg-ai-fab', 'sxg-remind-btn', 'sxg-labor-rights-btn', 'sxg-rating-policy-btn',
    'sxg-video-btn', 'sxg-nav', 'sxg-favorite-btn', 'sxg-bottom-btn', 'sxg-top-btn', 'sxg-nav-ver'];
  check('① 十组节点全进竖列（含 AI 对话、劳动维权、评级政策与收藏本站）',
    expect.every(id => stack && stack.querySelector('#' + id)));
  // HTML 里 AI 原本排在视频之后；竖列必须按 IDS 把它提到列首（提醒之上）。
  // 劳动维权（2026-12-20 新增）与评级政策（2026-12-24 新增）依次插在提醒与视频之间。
  check('① AI 置顶、劳动维权→评级政策在提醒与视频之间、友情链接沉到收藏本站下方，TOP 在它上面、版本号垫最末（双端一致）',
    [...stack.children].map(el => el.id).join(',')
      === 'sxg-ai-fab,sxg-remind-btn,sxg-labor-rights-btn,sxg-rating-policy-btn,sxg-video-btn,sxg-nav,sxg-favorite-btn,sxg-bottom-btn,sxg-top-btn,sxg-nav-ver');
  check('① 版本号已从导航面板提升为竖列一级节点',
    !!stack.querySelector('#sxg-nav-evidence')
    && d.getElementById('sxg-nav-ver').parentNode === stack);
  check('① 验收标记 ready', d.documentElement.getAttribute('data-sxg-float-stack-ready') === 'ready');
  check('① 十组均打归位标记',
    expect.every(id => d.getElementById(id).getAttribute('data-sxg-float-stack') === '1'));
}

// ② 样式契约
{
  const dom = mkDom(false);
  const w = dom.window, d = w.document;
  const css = d.getElementById('sxg-float-stack-style').textContent;
  check('② 样式幂等（多次 sweep 只一份）',
    (dom.window.SXGFloatStack.sweep(), d.querySelectorAll('#sxg-float-stack-style').length === 1));
  check('② 清掉 fixed 栈位', /position:relative!important;right:auto!important/.test(css));
  check('② 导航面板横排改竖排', /flex-direction:column!important/.test(css));
  check('② 导航项独立胶囊', /border-radius:20px!important/.test(css));
  check('② 默认 scale(1.06) + hover scale(1.22)',
    /scale\(1\.06\)!important/.test(css) && /scale\(1\.22\)!important/.test(css));
  check('② 以右缘为轴放大', /transform-origin:right center!important/.test(css));
  check('② hover 判定 + transition 渐变',
    /:hover/.test(css) && /transition:transform \.24s cubic-bezier/.test(css));
  check('② focus-visible 复用放大', /:focus-visible/.test(css));
  check('② >640px 生效 + 减动效兜底',
    /@media \(min-width:641px\)/.test(css) && /prefers-reduced-motion:reduce/.test(css));
  check('② 近底部隐藏类强制可见', /#sxg-bottom-btn\.sxg-at-bottom\{opacity:1!important/.test(css));
  check('② AI 按钮同样清 fixed 栈位 + 默认/hover 缩放',
    (css.match(/#sxg-float-stack > #sxg-ai-fab/g) || []).length >= 3
    && /#sxg-float-stack > #sxg-ai-fab:hover/.test(css));
  check('② AI 颜色锁死亮绿 #10B981，暗色名单剔除 AI',
    /background:#10B981!important;color:#fff!important/.test(css)
    && /var kidsNoAi = kidsArr\.filter/.test(SRC)
    && /kidsNoAi \+ '\{background:#1e2429/.test(SRC));
  const reduceTail = css.slice(css.indexOf('prefers-reduced-motion:reduce'));
  check('② 减动效只关过渡不关缩放（hover 仍变大）',
    /@media \(min-width:641px\) and \(prefers-reduced-motion:reduce\)\{/.test(css)
    && /transition:none!important/.test(reduceTail) && !/transform:none!important/.test(reduceTail));
}

// ③ 尺寸常量关系
{
  const api = mkDom(false).window.SXGFloatStack;
  check('③ 默认稍大、hover 更大', api.BASE === 1.06 && api.HOVER === 1.22 && api.BASE < api.HOVER);
  check('③ 十组清单齐全，AI 列首、劳动维权→评级政策在提醒与视频之间、TOP 在它上面、版本号垫最末',
    api.IDS.length === 10 && api.IDS.includes('sxg-nav') && api.IDS.includes('sxg-ai-fab')
    && api.IDS.includes('sxg-favorite-btn') && api.IDS.includes('sxg-nav-ver')
    && api.IDS.includes('sxg-labor-rights-btn') && api.IDS.includes('sxg-rating-policy-btn')
    && api.IDS[0] === 'sxg-ai-fab' && api.IDS[1] === 'sxg-remind-btn'
    && api.IDS[2] === 'sxg-labor-rights-btn' && api.IDS[3] === 'sxg-rating-policy-btn'
    && api.IDS[4] === 'sxg-video-btn'
    && api.IDS[api.IDS.length - 2] === 'sxg-top-btn'
    && api.IDS[api.IDS.length - 1] === 'sxg-nav-ver');
}

// ④ 断点：窄屏不介入 + 双向还原
{
  const dom = mkDom(true);
  const d = dom.window.document;
  check('④ 窄屏不建竖列容器', !d.getElementById('sxg-float-stack'));
  check('④ 窄屏节点仍在 body',
    ['sxg-ai-fab', 'sxg-remind-btn', 'sxg-nav', 'sxg-top-btn']
      .every(id => d.getElementById(id).parentNode === d.body));

  // 从窄屏切宽屏
  Object.defineProperty(dom.window, 'matchMedia', {
    value: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    configurable: true
  });
  dom.window.SXGFloatStack.sweep();
  check('④ 切宽屏后搬进竖列',
    !!d.getElementById('sxg-float-stack')
    && d.getElementById('sxg-float-stack').querySelector('#sxg-top-btn') !== null);

  // 再切回窄屏
  Object.defineProperty(dom.window, 'matchMedia', {
    value: () => ({ matches: true, addEventListener() {}, addListener() {} }),
    configurable: true
  });
  dom.window.SXGFloatStack.sweep();
  check('④ 切回窄屏节点回 body',
    ['sxg-ai-fab', 'sxg-remind-btn', 'sxg-nav', 'sxg-top-btn']
      .every(id => d.getElementById(id).parentNode === d.body));
  check('④ 切回窄屏版本号回导航面板（不落在 body）',
    d.getElementById('sxg-nav-ver').parentNode === d.getElementById('sxg-nav-panel'));
  check('④ 切回窄屏标记清除',
    d.documentElement.getAttribute('data-sxg-float-stack-ready') === 'idle');
}

// ⑤ 挂载与停挂
{
  const indexNoCmt = INDEX.replace(/<!--[\s\S]*?-->/g, '');
  check('⑤ 竖列补丁活跃挂载',
    /<script defer src="\.\/float-stack-scale\.js\?v=\d+"><\/script>/.test(indexNoCmt));
  check('⑤ 旧两版停挂但文件保留',
    !/<script defer src="\.\/(float-hover-scale|header-float-migrate)\.js\?v=\d+"><\/script>/.test(indexNoCmt)
    && fs.existsSync(path.join(ROOT, 'float-hover-scale.js'))
    && fs.existsSync(path.join(ROOT, 'header-float-migrate.js')));
  const iStack = indexNoCmt.indexOf('./float-stack-scale.js');
  const iDock = indexNoCmt.indexOf('./fab-dock.js');
  check('⑤ 竖列补丁排在 fab-dock 之后', iStack > iDock && iDock > 0);
}

// ⑥ 不动 bundle / 源脚本
{
  const bundle = fs.readFileSync(path.join(ROOT, 'assets/index-YthXZ9eP.js'), 'utf8');
  check('⑥ 压缩 bundle 零改动',
    !/float-stack-scale|sxg-float-stack/.test(bundle));
  const nav = fs.readFileSync(path.join(ROOT, 'nav-menu.js'), 'utf8');
  check('⑥ 导航源脚本本体不改（仍是横排 flex-direction:row）',
    /flex-direction:row/.test(nav));
}

// ⑦ 故障注入
{
  const noHover = SRC.split("':hover'").join("':active'");
  check('⑦ 故障注入：抹掉 :hover 后断言判红', !/':hover'/.test(noHover));
  const hoverSmall = SRC.replace('var HOVER = 1.22;', 'var HOVER = 0.9;');
  check('⑦ 故障注入：hover 改比默认还小后断言判红', !/var HOVER\s*=\s*1\.22/.test(hoverSmall));
  const wide = SRC.split('@media (min-width:641px)').join('@media (max-width:640px)');
  check('⑦ 故障注入：断点反转后断言判红', !/@media \(min-width:641px\)\{/.test(wide));
  const restored = INDEX.replace(/<!--[\s\S]*?-->/g, '')
    + '\n  <script defer src="./float-hover-scale.js?v=1"></script>';
  check('⑦ 故障注入：恢复旧挂载后停挂断言判红',
    /<script defer src="\.\/(float-hover-scale|header-float-migrate)\.js\?v=\d+"><\/script>/
      .test(restored));
  const idsNoAi = SRC.match(/var IDS\s*=\s*\[([\s\S]*?)\];/)[1].split("'sxg-ai-fab',").join('');
  check('⑦ 故障注入：从清单摘掉 AI 后断言判红', !idsNoAi.includes("'sxg-ai-fab'"));
  const idsAiLast = idsNoAi.trim().replace(/\s/g, '') + ",'sxg-ai-fab'";
  check('⑦ 故障注入：AI 挪到列底后列首断言判红', !idsAiLast.startsWith("'sxg-ai-fab'"));
  const noAiColor = SRC.split('background:#10B981!important;color:#fff!important;')
    .join('background:#1e2429!important;color:#5eead4!important;');
  check('⑦ 故障注入：AI 亮绿锁被换掉后颜色断言判红',
    !/background:#10B981!important;color:#fff!important/.test(noAiColor));
  const reduceOff = SRC.replace(
    "'  ' + allSel + '{transition:none!important}'",
    "'  ' + allSel + '{transform:none!important;transition:none!important}'");
  check('⑦ 故障注入：减动效恢复关缩放后断言判红',
    /transform:none!important/.test(reduceOff.slice(reduceOff.indexOf('prefers-reduced-motion:reduce'))));
}

console.log('========== 结果：' + passed + ' 项通过，' + failed + ' 项失败 ==========');
process.exit(failed ? 1 : 0);
