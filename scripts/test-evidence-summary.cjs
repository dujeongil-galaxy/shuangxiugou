// 2026-12-31 站长批次：弹窗证据摘要必须全站一个口径（197 家一致）。
//
// 本测试干两件事：
//   A. 故障注入 —— 往「公示区契约 / 详情页真相源 / 弹窗脚本 / README」四处
//      各注入一处不一致，证明 scripts/evidence-summary-rules.mjs 真的会判红
//      （只测「全绿」等于测了个寂寞，PITFALLS 里这条坑踩过好几次）。
//   B. 真渲染 —— 用首页真实证据板片段跑真实的 custom-card-actions.js，
//      断言罗技（6 条证据 / 4 判据 / 2 无关）在弹窗里不再是「1 条」。
//
// 跑法：node scripts/test-evidence-summary.cjs（依赖 jsdom，与其它 test-*.cjs 同）
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log('  ✓', label); }
  else {
    fail++; fails.push(label);
    console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : '');
  }
}

(async () => {
  console.log('=== 弹窗证据摘要统一规则：判据注入 + 真渲染 ===\n');

  const { pathToFileURL } = require('node:url');
  const rules = await import(pathToFileURL(path.join(ROOT, 'scripts', 'evidence-summary-rules.mjs')).href);

  const idx = read('index.html');
  const st = idx.indexOf('<!-- EVIDENCE-BOARD-START');
  const en = idx.indexOf('<!-- EVIDENCE-BOARD-END -->');
  const BOARD = st >= 0 && en > st ? idx.slice(st, en) : '';
  check('首页证据公示区可解析（非空）', BOARD.length > 1000, BOARD.length);

  const brandDir = path.join(ROOT, 'brand');
  const brandFiles = fs.readdirSync(brandDir).filter((f) => f.endsWith('.html')).sort();
  const pages = new Map();
  for (const f of brandFiles) pages.set(f.replace(/\.html$/, ''), read('brand/' + f));

  const CARD = read('custom-card-actions.js');
  const README = read('README.md');
  const base = {
    boardHtml: BOARD,
    brandPages: pages,
    readme: README,
    cardSource: CARD,
  };

  /* ---------------- A. 基线：真实仓库必须通过 ---------------- */
  console.log('\n[A] 基线：真实仓库');
  const baseErr = rules.checkEvidenceSummary(base);
  check('真实仓库 0 错误（197 家逐家对账通过）', baseErr.length === 0, baseErr.slice(0, 5));

  const LG_DETAILS = BOARD.match(/<details id="ev-logitech"[\s\S]*?<\/details>/);
  check('公示区有罗技条目（注入基准存在）', !!LG_DETAILS);
  const lgSnippet = LG_DETAILS ? LG_DETAILS[0] : '';
  const lgPage = pages.get('logitech') || '';

  // 用「替换单家 details」的方式注入，绝不动真实文件
  const withBoard = (newLg) => Object.assign({}, base, {
    boardHtml: BOARD.replace(lgSnippet, newLg),
  });
  const has = (errs, code) => errs.some((e) => e.indexOf(code) === 0 || e.indexOf(code + ' ') > -1);

  /* ---------------- B. 故障注入 ---------------- */
  console.log('\n[B] 故障注入：四处口径不一致，每条都必须判红');

  const inj1 = withBoard(lgSnippet.replace(' data-jn="4" data-jo="2"', ''));
  check('注入①漏标 data-jn/data-jo → 判红 E1',
    has(rules.checkEvidenceSummary(inj1), 'E1'));

  const inj2 = withBoard(lgSnippet.replace('data-jn="4"', 'data-jn="5"'));
  const e2 = rules.checkEvidenceSummary(inj2);
  check('注入②判据数写错（4→5，加无关超过总数）→ 判红 E2', has(e2, 'E2'), e2.slice(0, 2));

  const inj3 = withBoard(lgSnippet.replace('<li data-j="1" data-jt="其他工时证据">', '<li>'));
  check('注入③某条证据漏标 data-j → 判红 E3',
    has(rules.checkEvidenceSummary(inj3), 'E3'));

  const inj4 = withBoard(lgSnippet.replace('<li data-j="0" data-jt="与工时无关">', '<li data-j="1" data-jt="与工时无关">'));
  check('注入④把无关证据标成判据（li 统计与 data-jn 不一致）→ 判红 E4',
    has(rules.checkEvidenceSummary(inj4), 'E4'));

  const inj5 = withBoard(lgSnippet.replace('data-jt="其他工时证据"', 'data-jt="随便写的维度"'));
  check('注入⑤维度不在固定集合 → 判红 E5',
    has(rules.checkEvidenceSummary(inj5), 'E5'));

  // 详情页真相源侧：加一条证据但不重跑生成器。
  // ⚠️ 注入必须先证明真的注进去了（PITFALLS 第四十六章：只看到绿就断定断言失效，
  //    实际是正则没命中、一个字符都没改）。这里只往「证据来源」那个 <ul> 里插，
  //    不能盲replace('</ul>')——brand 页第一个 </ul> 是「为什么给出这个评级」，
  //    注进去等于没注（首版就是这么假绿的）。
  const EV_UL_RE = /(<h2>证据来源<\/h2>\s*<ul>)([\s\S]*?)(<\/ul>)/;
  const EXTRA_LI = '<li style="margin:0 0 12px"><strong>多出来的测试证据</strong> ' +
    '<span style="color:#6b7280;font-size:13px">（2026-12-31 · 媒体报道）</span><br>月休 8 天。</li>';
  const lgPageMore = lgPage.replace(EV_UL_RE, (m, a, b, c) => a + b + EXTRA_LI + c);
  const nBefore = rules.parseBrandEvidencePage(lgPage).n;
  const nAfter = rules.parseBrandEvidencePage(lgPageMore).n;
  check('注入⑥前置：详情页证据确实从 ' + nBefore + ' 条变成 ' + nAfter + ' 条（证明注入生效）',
    nAfter === nBefore + 1, { nBefore, nAfter });
  const pagesMore = new Map(pages);
  pagesMore.set('logitech', lgPageMore);
  check('注入⑥详情页多一条证据、公示区没跟着改 → 判红 E6',
    has(rules.checkEvidenceSummary(Object.assign({}, base, { brandPages: pagesMore })), 'E6'));

  // 详情页文案侧：把判据证据改成「与工时无关」，独立复算的判据数就会掉
  const pagesReclass = new Map(pages);
  pagesReclass.set('logitech', lgPage.replace('罗技中国团队稳定进入外企 WLB 友好榜单，未见重大工时争议。', '本条与工时、双休数据无关，不影响评级。'));
  const e7 = rules.checkEvidenceSummary(Object.assign({}, base, { brandPages: pagesReclass }));
  check('注入⑦详情页把判据改成「与工时无关」而公示区没重算 → 判红 E7',
    has(e7, 'E7'), e7.slice(0, 2));

  // 弹窗脚本侧
  check('注入⑧弹窗脚本删掉 SUMMARY_MAX_BASIS 常量 → 判红 E9',
    has(rules.checkEvidenceSummary(Object.assign({}, base, {
      cardSource: CARD.replace(/var SUMMARY_MAX_BASIS = 5;/, ''),
    })), 'E9'));

  check('注入⑨摘要条数被改成 8 条（超出固定规则）→ 判红 E10',
    has(rules.checkEvidenceSummary(Object.assign({}, base, {
      cardSource: CARD.replace(/var SUMMARY_MAX_BASIS = 5;/, 'var SUMMARY_MAX_BASIS = 8;'),
    })), 'E10'));

  check('注入⑩弹窗不再读 data-j（回到按外链挑条目）→ 判红 E11',
    has(rules.checkEvidenceSummary(Object.assign({}, base, {
      cardSource: CARD.replace(/data-j/g, 'data-x'),
    })), 'E11'));

  check('注入⑪弹窗去掉「不影响评级」标注 → 判红 E12',
    has(rules.checkEvidenceSummary(Object.assign({}, base, {
      cardSource: CARD.replace(/不影响评级/g, ''),
    })), 'E12'));

  check('注入⑫弹窗去掉「证据链公示：共 N 条」总数口径 → 判红 E13',
    has(rules.checkEvidenceSummary(Object.assign({}, base, {
      cardSource: CARD.replace(/证据链公示：共 /g, '证据来源（'),
    })), 'E13'));

  check('注入⑬README 删掉统一规则章节 → 判红 E15',
    has(rules.checkEvidenceSummary(Object.assign({}, base, {
      readme: README.split('弹窗证据摘要统一规则').join('旧规则'),
    })), 'E15'));

  /* ---------------- C. 真渲染：罗技 6 条不再显示成 1 条 ---------------- */
  console.log('\n[C] 真渲染：真实弹窗脚本 + 真实证据板片段');

  const pageHtml = '<!DOCTYPE html><html><body><div id="root"></div>' +
    '<section id="evidence-board">' + BOARD + '</section></body></html>';
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    if (/Could not load|not implemented/i.test(e.message)) return;
    errors.push(e.message);
  });
  const dom = new JSDOM(pageHtml, {
    runScripts: 'dangerously', url: 'http://localhost/',
    virtualConsole: vc, pretendToBeVisual: true,
  });
  const w = dom.window;
  if (!w.matchMedia) {
    w.matchMedia = (q) => ({
      matches: false, media: q, onchange: null,
      addListener() {}, removeListener() {},
      addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; },
    });
  }
  w.scrollTo = w.scrollTo || (() => {});
  try { w.eval(CARD); } catch (e) { errors.push('eval: ' + e.message); }
  check('弹窗脚本在最小 DOM 下可执行（无静默失败）', errors.length === 0, errors.slice(0, 3));

  const hook = w.__sxgSourceLinks;
  check('测试钩子仍在（read + build）', !!hook && typeof hook.build === 'function');

  const lg = hook.build({ id: 'logitech-card', name: 'Logitech (罗技)', grade: 'B级' });
  check('罗技：面板报的是证据总数 6 条（不是「证据来源（1 条）」）',
    lg.count === 6 && lg.html.indexOf('证据链公示：共 6 条') !== -1, lg.count);
  check('罗技：同时报判定依据 4 条 / 可点原文 2 条',
    lg.basis === 4 && lg.linked === 2 &&
    lg.html.indexOf('判定依据 4 条') !== -1 && lg.html.indexOf('可点原文 2 条') !== -1,
    { basis: lg.basis, linked: lg.linked });
  check('罗技：与工时无关的 2 条折叠且标注「不影响评级」',
    lg.off === 2 && /data-sxg-ev-off="1"/.test(lg.html) &&
    lg.html.indexOf('与工时无关 2 条（不影响评级，仅供完整公示）') !== -1, lg.off);

  const probe = w.document.createElement('div');
  probe.innerHTML = lg.html;
  const anchors = Array.prototype.slice.call(probe.querySelectorAll('a[href^="http"]'));
  check('罗技：2 条可点原文都在（折叠区不断链）', anchors.length === 2, anchors.length);
  check('罗技：每条外链都带 rel="nofollow noopener" 与 target="_blank"',
    anchors.length > 0 && anchors.every((a) =>
      a.getAttribute('rel') === 'nofollow noopener' && a.getAttribute('target') === '_blank'));
  const offBox = probe.querySelector('[data-sxg-ev-off="1"]');
  check('罗技：无关证据放在 <details> 里默认收起（不删、不混进判据列表）',
    !!offBox && offBox.tagName === 'DETAILS' && !offBox.hasAttribute('open'));
  check('罗技：面板给出「查看全部 6 条证据链公示」与「完整详情页」两个入口',
    !!probe.querySelector('[data-sxg-ev-board="logitech"]') &&
    /查看全部 6 条证据链公示/.test(lg.html) &&
    !!probe.querySelector('a[href="./brand/logitech.html"]'));

  const lxy = hook.build({ id: 'luxiyi-card', name: '陆喜依', grade: 'S+级' });
  check('陆喜依：5 条全是判据，无折叠区、5 条外链全展开',
    lxy.count === 5 && lxy.basis === 5 && lxy.off === 0 &&
    lxy.html.indexOf('data-sxg-ev-off') === -1, { n: lxy.count, off: lxy.off });

  const none = hook.build({ id: 'no-such-card', name: '社区卡' });
  check('无公示条目的卡：不编造、返回空面板', none.count === 0 && none.html === '');

  // 判据维度顺序固定：摘要里第一个维度必须是列表里最靠前的那个
  const dims = (lg.html.match(/border-radius:999px;color:#475569;margin-right:4px">([^<]+)</g) || [])
    .map((s) => s.replace(/.*>([^<]+)</, '$1'));
  const order = ['月休', '单班', '夜班晚班', '大小周', '红线相关', '其他工时证据'];
  const idxs = dims.map((d) => order.indexOf(d));
  check('维度按固定顺序输出（月休→单班→夜班晚班→大小周→红线相关→其他）',
    idxs.length > 0 && idxs.every((v, i) => v >= 0 && (i === 0 || v >= idxs[i - 1])), dims);

  /* ---------------- C. 内置卡（React 弹窗）补丁 ---------------- */
  console.log('\n[C] 内置卡（React 渲染，如罗技）补丁：复用同一口径 + 已挂载，缺一处就判红');
  const PATCH = read('card-evidence-summary-patch.js');
  const gBase = rules.checkBuiltinCardPatch({
    patchSource: PATCH, indexHtml: idx, readme: read('README.md'),
  });
  check('基线：内置卡补丁 0 错误（已挂载、复用同一份 build、有注入标记与出口）',
    gBase.length === 0, gBase.slice(0, 4));

  const g16 = rules.checkBuiltinCardPatch({
    patchSource: null, indexHtml: idx, readme: read('README.md'),
  });
  check('注入⑭内置卡补丁文件缺失 → 判红 E16', g16.some((e) => e.startsWith('E16')), g16.slice(0, 2));

  const g18 = rules.checkBuiltinCardPatch({
    patchSource: PATCH.replace(/__sxgSourceLinks/g, 'buildOwnRule'),
    indexHtml: idx, readme: read('README.md'),
  });
  check('注入⑮补丁不再复用 __sxgSourceLinks.build（另写一份分类规则）→ 判红 E18',
    g18.some((e) => e.startsWith('E18')), g18.slice(0, 2));

  const g17 = rules.checkBuiltinCardPatch({
    patchSource: PATCH,
    indexHtml: idx.replace(/card-evidence-summary-patch\.js\?v=\d+/, 'ghost-patch.js?v=1'),
    readme: read('README.md'),
  });
  check('注入⑯index.html 不挂载补丁（文件在、页面不加载）→ 判红 E17',
    g17.some((e) => e.startsWith('E17')), g17.slice(0, 2));

  const g21 = rules.checkBuiltinCardPatch({
    patchSource: PATCH, indexHtml: idx, readme: read('README.md').replace(/内置卡/g, '另一类卡'),
  });
  check('注入⑰README 没写清内置卡同口径 → 判红 E21',
    g21.some((e) => e.startsWith('E21')), g21.slice(0, 2));

  console.log('\n通过 ' + pass + ' 项 / 失败 ' + fail + ' 项');
  if (fail) { console.log('失败项：' + fails.join('；')); process.exit(1); }
  process.exit(0);
})();
