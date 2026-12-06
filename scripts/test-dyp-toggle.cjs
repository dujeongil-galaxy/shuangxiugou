/* ==========================================================================
   test-dyp-toggle.cjs —— 首页弹窗「新版 / 旧版」转换按钮 行为测试
   --------------------------------------------------------------------------
   被测：dyp-version-toggle.js（浏览器 IIFE，jsdom 真跑）
   覆盖：
     ① 默认版本 new；转换按钮文案随版本翻转（切换旧版 / 新版本）
     ② 默认（new）把 .dyp__acts 调成 [短片一] [短片二] [站长随笔]，隐藏事实核查
     ③ 切到 old 恢复 [在抖音中观看] [事实核查] [站长随笔]
     ④ 幂等：重复应用 new 不产生多枚 .dyp__douyin2
     ⑤ 落位：转换按钮在「弹窗内」右上角（.dyp__panel 内、插在 .dyp__x 之前），
        不在顶栏 / dock；带 .dyp__version-toggle
     ⑥ 弹窗未 build 时 sweep 不报错、不误建按钮
     ⑦ 点击转换按钮翻版本（new ↔ old）并记忆 localStorage
     ⑧ index.html 引用 dyp-version-toggle.js?v=8（剥 HTML 注释再判）
     ⑨ 弹窗号召语：新版绿色 / 旧版红色分版本配色，旧版签名不含日期（文本钉子）
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'dyp-version-toggle.js'), 'utf8');

let passed = 0, failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

function mkDom(opts) {
  opts = opts || {};
  const html = '<!DOCTYPE html><html><head></head><body>'
    + '<div class="flex items-center gap-3" id="hdr">'
    + '<a id="star" href="x">★ Star on GitHub</a>'
    + '<a id="sponsor-entry-btn" href="./sponsor.html">☕ 赞助本项目</a>'
    + '<a id="login-github-btn" href="https://x/auth/github">🔑 Login GitHub</a>'
    + '</div>'
    + (opts.panel ? buildPanelHtml() : '')
    + '</body></html>';
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    url: 'https://dujeongil-galaxy.github.io/shuangxiugou/',
    pretendToBeVisual: true
  });
  const w = dom.window;
  w.matchMedia = function () { return { matches: false, addEventListener: function () {}, removeEventListener: function () {}, addListener: function () {} }; };
  w.eval(SRC);
  w.document.dispatchEvent(new w.Event('DOMContentLoaded', { bubbles: true }));
  if (w.SXGDypToggle) w.SXGDypToggle.sweep();
  return { w: w };
}

// 模拟 douyin-prompt.js 的弹窗骨架（含 × 关闭 + tag + acts）
function buildPanelHtml() {
  return '<div class="dyp"><div class="dyp__mask"></div>'
    + '<div class="dyp__panel">'
    + '<button class="dyp__x" type="button" aria-label="关闭">×</button>'
    + '<div class="dyp__tag">劳工友好提醒</div>'
    + '<h2 class="dyp__title">压榨员工的产品，最后买单的是谁？</h2>'
    + '<div class="dyp__acts">'
    + '<a class="dyp__go" target="_blank" rel="noopener noreferrer"></a>'
    + '<a class="dyp__later" href="./notes.html">站长随笔</a>'
    + '</div>'
    + '</div></div>';
}

// 在已有弹窗里补一个事实核查节点（模拟 factcheck-button.js 注入到 go 与 later 之间）
function injectFactcheck(w) {
  const acts = w.document.querySelector('.dyp__acts');
  if (!acts || acts.querySelector('.dyp__factcheck')) return;
  const later = acts.querySelector('.dyp__later');
  const fc = w.document.createElement('a');
  fc.className = 'dyp__factcheck';
  fc.id = 'dyp__factcheck';
  fc.href = './jiahua-fact-check.html';
  fc.textContent = '事实核查';
  acts.insertBefore(fc, later);
}

(async function () {
  /* ① 默认版本 new + 文案翻转 */
  console.log('\n① 默认版 new + 文案翻转');
  const a = mkDom({});
  check('默认版本是 new', a.w.SXGDypToggle.getVersion() === 'new');
  check('new 时标签「切换旧版」', a.w.SXGDypToggle.labelFor('new') === '切换旧版');
  check('old 时标签「新版本」', a.w.SXGDypToggle.labelFor('old') === '新版本');
  a.w.close();

  /* ② 默认（new）调成 [短片一] [短片二] [站长随笔]，隐藏事实核查 */
  console.log('\n② new 版 acts');
  const b = mkDom({ panel: true });
  injectFactcheck(b.w);
  b.w.SXGDypToggle.setVersion('new');
  b.w.SXGDypToggle.applyDyp('new');
  const actsB = b.w.document.querySelector('.dyp__acts');
  const goB = actsB.querySelector('.dyp__go');
  const fcB = actsB.querySelector('.dyp__factcheck');
  const d2B = actsB.querySelector('.dyp__douyin2');
  const laterB = actsB.querySelector('.dyp__later');
  check('主页按钮＝比亚迪·短片一抖音短链', goB.href === 'https://v.douyin.com/_n2cFrXIRec/'
    && goB.textContent === '短片一', { href: goB.href, t: goB.textContent });
  // 2026-11-14 站长：理想L8 那条删了，换成 fe8jmWjCmqY（新车轮毂竟然装错）。
  // 两个入口至此都是比亚迪短片，按钮文字改按中性序号区分，各 3 字：
  //   短片一（比亚迪·前后轮辋装反了） / 短片二（比亚迪·新车轮毂竟然装错）。
  check('第二按钮＝比亚迪·短片二抖音短链', !!d2B && d2B.href === 'https://v.douyin.com/fe8jmWjCmqY/'
    && d2B.textContent === '短片二', d2B && { href: d2B.href, t: d2B.textContent });
  // 文案长度护栏：站长 2026-11-12「看看按钮大小，再看文字」——按钮是三等分窄格，
  // 文案超过 6 字（≈84px @14px）就会在 113px 的格子里触发 ellipsis 截断。
  check('两个新版按钮文案均 ≤6 字（防再写长导致截断）',
    goB.textContent.length <= 6 && d2B.textContent.length <= 6,
    { go: goB.textContent, d2: d2B.textContent });
  check('按钮 title 带「抖音短视频」说明（文案缩短后仍能说清是什么）',
    /抖音短视频/.test(goB.getAttribute('title') || '') && /抖音短视频/.test(d2B.getAttribute('title') || ''));
  check('事实核查被隐藏（display:none，不删除节点）', !!fcB && fcB.style.display === 'none');
  check('第三链接仍是站长随笔', !!laterB && laterB.textContent === '站长随笔'
    && laterB.href.indexOf('notes.html') !== -1);
  check('d2 在站长随笔之前（第二按钮位，可见顺序 抖音1→抖音2→随笔）',
    !!d2B && (d2B.compareDocumentPosition(laterB) & 4) === 4);
  b.w.close();

  /* ③ 切 old 恢复 [在抖音中观看] [事实核查] [站长随笔] */
  console.log('\n③ old 版 acts');
  const c = mkDom({ panel: true });
  injectFactcheck(c.w);
  c.w.SXGDypToggle.setVersion('old');
  c.w.SXGDypToggle.applyDyp('old');
  const actsC = c.w.document.querySelector('.dyp__acts');
  const goC = actsC.querySelector('.dyp__go');
  const fcC = actsC.querySelector('.dyp__factcheck');
  const d2C = actsC.querySelector('.dyp__douyin2');
  check('主页按钮恢复「在抖音中观看」', goC.textContent === '在抖音中观看'
    && goC.href === 'https://v.douyin.com/37pbo6qxUbs/');
  check('旧版不残留新版 title 提示', !goC.getAttribute('title'));
  check('事实核查恢复显示', !!fcC && fcC.style.display !== 'none');
  check('新版第二按钮 .dyp__douyin2 已移除', !d2C);
  c.w.close();

  /* ④ 幂等：重复应用 new 不重复造 .dyp__douyin2 */
  console.log('\n④ 幂等：重复应用不重复');
  const d = mkDom({ panel: true });
  injectFactcheck(d.w);
  d.w.SXGDypToggle.applyDyp('new');
  d.w.SXGDypToggle.applyDyp('new');
  d.w.SXGDypToggle.applyDyp('new');
  check('new 应用三次仍只有 1 枚 .dyp__douyin2',
    d.w.document.querySelectorAll('.dyp__douyin2').length === 1);
  d.w.close();

  /* ⑤ 落位：弹窗内右上角、× 之前、不在顶栏 */
  console.log('\n⑤ 弹窗内右上角落位');
  const e = mkDom({ panel: true });
  const panelE = e.w.document.querySelector('.dyp__panel');
  const btnE = e.w.document.getElementById('sxg-dyp-toggle-btn');
  const xE = panelE && panelE.querySelector('.dyp__x');
  check('按钮在 .dyp__panel 内', !!btnE && panelE.contains(btnE));
  check('插在 × 关闭按钮之前（右上角、× 左侧）', !!btnE && xE && btnE.nextSibling === xE);
  check('带 .dyp__version-toggle 且文案默认「切换旧版」', !!btnE
    && btnE.classList.contains('dyp__version-toggle') && btnE.textContent === '切换旧版');
  check('不在页面顶栏（不在 #hdr 内）', !!btnE && !e.w.document.getElementById('hdr').contains(btnE));
  e.w.close();

  /* ⑥ 弹窗未 build 时 sweep 不报错、不误建按钮 */
  console.log('\n⑥ 弹窗缺席时安全');
  const f = mkDom({ panel: false });
  check('无弹窗时 ensureButton 返回 null', f.w.SXGDypToggle.ensureButton() === null);
  check('无弹窗时未凭空创建按钮', !f.w.document.getElementById('sxg-dyp-toggle-btn'));
  f.w.close();

  /* ⑦ 点击转换按钮翻版本 */
  console.log('\n⑦ 点击翻转 + 记忆');
  const g = mkDom({ panel: true });
  const btnG = g.w.document.getElementById('sxg-dyp-toggle-btn');
  check('起始文案＝切换旧版（new）', btnG.textContent === '切换旧版');
  btnG.dispatchEvent(new g.w.Event('click', { bubbles: true, cancelable: true }));
  check('点一次 → new 翻成 old，文案＝新版本', g.w.SXGDypToggle.getVersion() === 'old'
    && btnG.textContent === '新版本');
  btnG.dispatchEvent(new g.w.Event('click', { bubbles: true, cancelable: true }));
  check('再点一次 → old 翻回 new，文案＝切换旧版', g.w.SXGDypToggle.getVersion() === 'new'
    && btnG.textContent === '切换旧版');
  g.w.close();

  /* ⑧ index.html 引用 ?v=7（剥 HTML 注释后再判，避免被注释块误判）*/
  console.log('\n⑧ index.html 引用');
  const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    .replace(/<!--[\s\S]*?-->/g, '');
  check('index.html 已引用 dyp-version-toggle.js?v=8',
    /<script defer src="\.\/dyp-version-toggle\.js\?v=8"><\/script>/.test(idx));

  /* ⑨ 20:28 站长改配色：新版绿 / 旧版红；旧版签名删掉「日期+之前」 */
  console.log('\n⑨ 号召语配色与旧版签名');
  const dpj = fs.readFileSync(path.join(ROOT, 'douyin-prompt.js'), 'utf8');
  const dpc = fs.readFileSync(path.join(ROOT, 'douyin-prompt.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  check('新版号召语基础样式为绿色加粗',
    /\.dyp__article \.dyp__note--call strong\s*\{[^}]*color:\s*#2e8b6f[^}]*font-weight:\s*800/.test(dpc)
    && /\.dyp__article \.dyp__note--call\s*\{[^}]*background:\s*#eef7f1/.test(dpc));
  check('旧版由 .dyp--legacy 覆盖回红色，且切换时真挂上该类',
    /\.dyp--legacy \.dyp__article \.dyp__note--call strong\s*\{[^}]*color:\s*#c0392b/.test(dpc)
    && /\.dyp--legacy \.dyp__article \.dyp__note--call\s*\{[^}]*background:\s*#fdf1ee/.test(dpc)
    && /classList\.toggle\('dyp--legacy'/.test(dpj));
  // 2026-11-16 站长指令（5c3fbc3）：最早的旧版存档整体不要，换成《买车之前…》第二篇 →
  // CALL_HTML 现在三处：定义 + 新版文末 + 前一篇（归档两篇原文已整站删除，不再带号召语）。
  // 断言对齐这几次站长指令后的现实。
  check('号召语单一真相源 CALL_HTML：定义 + 正式文章各一处，逐字站长原话',
    (dpj.match(/CALL_HTML/g) || []).length === 3
    && /在此广纳贤言并期待听到你的声音；对，别回头，说的就是你！/.test(dpj));
  const artSlot = (dpj.match(/var ARTICLE_HTML = \[([\s\S]*?)\n  \]\.join\(''\);/) || [, ''])[1];
  const legSlot = (dpj.match(/var LEGACY_HTML = \[([\s\S]*?)\n  \]\.join\(''\);/) || [, ''])[1];
  check('当前篇签名带 2026-11-29；前篇沿用 11-28 署名；《买车之前…》已退出正文两槽（改挂在归档槽）',
    /<p class="dyp__sign">双休购 · 公益提醒<br>2026 年 11 月 29 日<\/p>/.test(dpj)
    && /<p class="dyp__sign">双休购 · 公益提醒<br>2026 年 11 月 28 日<\/p>/.test(dpj)
    && !/买车之前，先看清谁在替比亚迪说话/.test(artSlot) && !/买车之前，先看清谁在替比亚迪说话/.test(legSlot)
    && !/2026-11-13 之前/.test(dpj));

  /* ⑩ 灰色确认块下面 2 条原文入口（2026-11-29 站长定稿）：第 ① 条是站长的
     《一辆王朝车，两年，三件小事》，第 ② 条是曾挂在弹窗上的那一篇；
     两条都指向 byd-report.html（原文唯一副本在那页），弹窗内不复制正文、
     也没有「就地展开 + 返回当前篇」那套机制。 */
  console.log('\n⑩ 原文 2 条入口（指向 byd-report.html）');
  await (async function () {
    const popupHtml = '<!DOCTYPE html><html><head></head><body></body></html>';
    const dom = new JSDOM(popupHtml, { runScripts: 'outside-only', url: 'https://dujeongil-galaxy.github.io/shuangxiugou/', pretendToBeVisual: true });
    const w = dom.window;
    w.matchMedia = function () { return { matches: false, addEventListener: function () {}, removeEventListener: function () {}, addListener: function () {} }; };
    // 2026-12-07：弹窗已永久取消（init 顶部 POPUP_DISABLED return）。本测的是
    // 弹窗「内部」两条原文入口的 DOM 结构，不是测自动弹出，所以显式绕过开关：
    // 只在本测试的 eval 源里删掉那一行 return，生产源码与线上行为不变。
    const dpSrcForTest = fs.readFileSync(path.join(ROOT, 'douyin-prompt.js'), 'utf8')
      .replace('if (POPUP_DISABLED) return;', '');
    w.eval(dpSrcForTest);
    const d = w.document;
    for (let i = 0; i < 80 && !d.querySelector('.dyp__panel'); i++) await new Promise(r => setTimeout(r, 100));
    const links = [...d.querySelectorAll('.dyp__se__hint a')];
    check('灰色确认块下面有 2 条原文入口', links.length === 2, links.length);
    check('两条标题逐字（一辆王朝车 / 买车之前）',
      links.length === 2
      && /《一辆王朝车，两年，三件小事》原文/.test(links[0].textContent)
      && /《买车之前，先看清谁在替比亚迪说话（2026-11-16 晚）》原文/.test(links[1].textContent),
      links.map(x => x.textContent));
    check('第 ① 条指向 byd-report.html',
      links.length === 2 && links[0].getAttribute('href') === './byd-report.html',
      links.length ? links[0].getAttribute('href') : 'no link');
    check('第 ② 条指向 byd-report.html 的留档锚点',
      links.length === 2 && links[1].getAttribute('href') === './byd-report.html#archive-20261116',
      links.length > 1 ? links[1].getAttribute('href') : 'no link');
    check('两条都是新标签页打开且带 noopener',
      links.length === 2 && links.every(x => x.getAttribute('target') === '_blank'
        && (x.getAttribute('rel') || '').includes('noopener')));
    check('弹窗里没有「就地展开」机制残留',
      !d.querySelector('[data-dyp-archive]') && !d.querySelector('[data-dyp-back]'));
    const art = () => d.querySelector('.dyp__article');
    const h1 = () => { const h = art() && art().querySelector('h1'); return h ? h.textContent : ''; };
    check('正文仍是当前篇《车开回来才 81 天…》（点入口不改正文）',
      /车开回来才 81 天/.test(h1()), h1());
    w.close();
  })();

  setTimeout(function () {
    console.log('\n========== 结果：' + passed + ' 项通过，' + failed + ' 项失败 ==========');
    process.exit(failed ? 1 : 0);
  }, 80);
})();
