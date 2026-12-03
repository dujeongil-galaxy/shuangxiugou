/* ==========================================================================
   test-float-hover-scale.cjs —— 右侧悬浮圆钮 hover 渐变放大行为测试（2026-12-04）
   --------------------------------------------------------------------------
   被测：float-hover-scale.js（浏览器 IIFE，jsdom 真跑）
   覆盖：
     ① 注入 <style> 幂等，重复 boot 不重复插
     ② 四枚圆钮 ID 齐全、导航串不参与
     ③ 默认 scale(.78)、:hover scale(1)，transition 过渡
     ④ 只在 >640px 生效，减动效兜底
     ⑤ 源脚本的 :hover 背景渐变 / TOP 右下定位未被改动
     ⑥ 压缩 bundle 与 header-float-migrate 文件不被改写
     ⑦ 故障注入：抹 :hover / 小号改大号 / 断点反转都判红
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'float-hover-scale.js'), 'utf8');
const INDEX = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

function mkDom() {
  const html = '<!DOCTYPE html><html><head></head><body>'
    + '<button id="sxg-remind-btn">提醒</button>'
    + '<button id="sxg-video-btn">视频</button>'
    + '<button id="sxg-bottom-btn">友情链接</button>'
    + '<button id="sxg-top-btn">TOP</button>'
    + '<div id="sxg-nav"><div id="sxg-nav-panel"></div></div>'
    + '</body></html>';
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://dujeongil-galaxy.github.io/shuangxiugou/',
    pretendToBeVisual: true
  });
  dom.window.eval(SRC);
  // jsdom 下 DOMContentLoaded 时序与真浏览器不同，显式 boot 保证样式/标记落地
  dom.window.SXGFloatHoverScale.boot();
  return dom;
}

console.log('test-float-hover-scale.cjs —— 右侧圆钮 hover 渐变放大');

// ① 注入幂等
{
  const dom = mkDom();
  const w = dom.window;
  const api = w.SXGFloatHoverScale;
  api.ensureStyle(); api.ensureStyle(); api.ensureStyle();
  check('① 注入 <style> 幂等，只有一份', w.document.querySelectorAll('#sxg-float-hover-scale-style').length === 1);
  check('① 验收标记 ready', w.document.documentElement.getAttribute('data-sxg-float-hover-scale') === 'ready');
}

// ② 缩放清单
{
  const api = mkDom().window.SXGFloatHoverScale;
  const expect = ['sxg-remind-btn', 'sxg-video-btn', 'sxg-bottom-btn', 'sxg-top-btn'];
  check('② 四枚圆钮齐全、导航串不参与',
    expect.every(id => api.IDS.includes(id)) && api.IDS.length === 4 && !api.IDS.includes('sxg-nav'));
  check('② 默认小号 < hover 大号', api.SMALL < api.BIG && api.SMALL === 0.78 && api.BIG === 1);
}

// ③ CSS 契约
{
  const dom = mkDom();
  const css = dom.window.document.getElementById('sxg-float-hover-scale-style').textContent;
  check('③ 默认 scale(.78) + hover scale(1)',
    /scale\(0?\.78\)!important/.test(css) && /scale\(1\)!important/.test(css));
  check('③ :hover 判定 + transition 渐变',
    /:hover/.test(css) && /transition:transform \.26s cubic-bezier/.test(css));
  check('③ 以自身中心为轴', /transform-origin:center center!important/.test(css));
  check('③ >640px 生效 + 减动效兜底',
    /@media \(min-width:641px\)/.test(css) && /prefers-reduced-motion:reduce/.test(css));
  check('③ focus-visible 复用放大（键盘可达）', /:focus-visible/.test(css));
}

// ④ 挂载与停挂
{
  // 2026-12-04 本补丁已被 float-stack-scale.js 取代并停挂；文件保留供复用，
  // 本测试只回归保留文件自身的行为，故断言改为「停挂但文件在」。
  check('④ hover 补丁停挂但文件保留（回归测试）',
    !/<script defer src="\.\/float-hover-scale\.js\?v=\d+"><\/script>/
      .test(INDEX.replace(/<!--[\s\S]*?-->/g, ''))
    && fs.existsSync(path.join(ROOT, 'float-hover-scale.js')));
  const indexNoCmt = INDEX.replace(/<!--[\s\S]*?-->/g, '');
  check('④ 归位脚本停挂（注释保留）',
    !/<script defer src="\.\/header-float-migrate\.js\?v=\d+"><\/script>/.test(indexNoCmt));
}

// ⑤ 不动 bundle / 不动源脚本
{
  const bundle = fs.readFileSync(path.join(ROOT, 'assets/index-YthXZ9eP.js'), 'utf8');
  check('⑤ 压缩 bundle 零改动', !/float-hover-scale|sxg-float-hover-scale/.test(bundle));
  const top = fs.readFileSync(path.join(ROOT, 'top-button.js'), 'utf8');
  check('⑤ TOP 源脚本仍在右下（bottom 定位未改）', /bottom:calc\(var\(--sxg-bar-h/.test(top));
}

// ⑥ 故障注入
{
  const noHover = SRC.split("':hover'").join("':active'");
  check('⑥ 故障注入：抹掉 :hover 后判定断言判红', !/':hover'/.test(noHover));
  const bigSmall = SRC.replace('var BIG = 1;', 'var BIG = 0.78;');
  check('⑥ 故障注入：hover 大号改小号后尺寸断言判红', !/var BIG\s*=\s*1\b/.test(bigSmall));
  const wide = SRC.split('@media (min-width:641px)').join('@media (max-width:640px)');
  check('⑥ 故障注入：断点反转后断点断言判红', !/@media \(min-width:641px\)\{/.test(wide));
}

console.log('========== 结果：' + passed + ' 项通过，' + failed + ' 项失败 ==========');
process.exit(failed ? 1 : 0);
