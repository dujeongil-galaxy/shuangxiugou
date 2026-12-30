#!/usr/bin/env node
/**
 * sitemap 真源校验的故障注入自检（2026-12-30）
 *
 * 判据本体在 scripts/sitemap-truth.mjs（verify.mjs §109 拿真实仓库跑同一套判据）。
 * 这里喂伪造数据，逐类验证「错的东西真的会判红」——断言只有在注入错误时也红，
 * 才能证明它不是恒真空转。五类注入：
 *
 *   ① 整站 lastmod 刷成同一天（旧生成器的写法）→ 必须 T8
 *   ② 漏掉一个品牌页                          → 必须 T5
 *   ③ 塞一条磁盘上不存在的品牌页              → 必须 T5
 *   ④ 塞一条磁盘上不存在的普通页              → 必须 T2/T4
 *   ⑤ lastmod 写成未来日期                    → 必须 T3
 *   ⑥ lastmod 与 git 提交日期不符             → 必须 T4
 */
'use strict';

const path = require('node:path');
const { pathToFileURL } = require('node:url');

const MODULE_PATH = path.join(__dirname, 'sitemap-truth.mjs');
const TODAY = '2026-12-30';

let failed = 0;
function ok(name) {
  console.log('  \u2713 ' + name);
}
function bad(name, msg) {
  failed++;
  console.log('  \u2717 ' + name + ' :: ' + msg);
}
function expect(name, fn) {
  try {
    fn();
    ok(name);
  } catch (err) {
    bad(name, err.message);
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

(async () => {
  const mod = await import(pathToFileURL(MODULE_PATH).href);
  const { checkSitemapTruth, FIXED_PAGES, SITEMAP_BASE } = mod;

  const BRANDS = ['abc.html', 'acer.html', 'anta.html', 'byd.html', 'huawei.html'];
  const allFiles = [...FIXED_PAGES.map((p) => p.file), ...BRANDS.map((b) => 'brand/' + b)];
  const gitDates = new Map();
  allFiles.forEach((f, i) => {
    // 每条一个不同日期，绝不批量同一天
    gitDates.set(f, '2026-11-' + String(2 + (i % 26)).padStart(2, '0'));
  });
  const gitDateOf = (f) => gitDates.get(f) || null;

  function rows() {
    return [
      ...FIXED_PAGES.map((p) => ({ file: p.file, loc: p.loc, changefreq: p.changefreq, priority: p.priority })),
      ...BRANDS.map((b) => ({ file: 'brand/' + b, loc: '/brand/' + b, changefreq: 'monthly', priority: '0.7' })),
    ];
  }

  function render(list) {
    const body = list
      .map((e) => {
        const lastmod = e.lastmod || gitDates.get(e.file) || '2026-12-01';
        return [
          '  <url>',
          '    <loc>' + SITEMAP_BASE + e.loc + '</loc>',
          '    <lastmod>' + lastmod + '</lastmod>',
          '    <changefreq>' + e.changefreq + '</changefreq>',
          '    <priority>' + e.priority + '</priority>',
          '  </url>',
        ].join('\n');
      })
      .join('\n');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + body + '\n</urlset>\n';
  }

  const run = (list, brands = BRANDS, dateFn = gitDateOf) =>
    checkSitemapTruth({
      sitemapText: typeof list === 'string' ? list : render(list),
      brandFiles: brands,
      gitDateOf: dateFn,
      today: TODAY,
    });

  const codes = (res) => res.problems.map((p) => p.code);

  // ⓪ 正例：合法 sitemap 必须零问题，否则后面所有注入都没有意义
  expect('正例：完整真源 → 0 问题', () => {
    const res = run(rows());
    assert(res.problems.length === 0, '仍有问题：' + JSON.stringify(res.problems.slice(0, 3)));
    assert(res.entries.length === FIXED_PAGES.length + BRANDS.length, 'URL 条数不对：' + res.entries.length);
  });

  // ① 批量刷同一天
  expect('注入①整站 lastmod 同一天 → T8 判红', () => {
    const list = rows().map((e) => ({ ...e, lastmod: TODAY }));
    const c = codes(run(list));
    assert(c.includes('T8'), '没有 T8，实际：' + c.join(','));
  });

  // ② 漏品牌页
  expect('注入②漏掉一个品牌页 → T5 判红', () => {
    const c = codes(run(rows().filter((e) => e.file !== 'brand/huawei.html')));
    assert(c.includes('T5'), '没有 T5，实际：' + c.join(','));
  });

  // ③ 幽灵品牌页
  expect('注入③多一条不存在的品牌页 → T5 判红', () => {
    const list = rows();
    list.push({ file: 'brand/ghost.html', loc: '/brand/ghost.html', changefreq: 'monthly', priority: '0.7', lastmod: '2026-11-05' });
    const c = codes(run(list));
    assert(c.includes('T5'), '没有 T5，实际：' + c.join(','));
  });

  // ④ 不存在的普通页
  expect('注入④多一条不存在的普通页 → T4 判红（无 git 记录）', () => {
    const list = rows();
    list.push({ file: 'ghost-page.html', loc: '/ghost-page.html', changefreq: 'monthly', priority: '0.7', lastmod: '2026-11-05' });
    const c = codes(run(list));
    assert(c.includes('T4'), '没有 T4，实际：' + c.join(','));
  });

  // ⑤ 未来日期
  expect('注入⑤lastmod 写成未来日期 → T3 判红', () => {
    const list = rows();
    list[0] = { ...list[0], lastmod: '2027-01-01' };
    const c = codes(run(list));
    assert(c.includes('T3'), '没有 T3，实际：' + c.join(','));
  });

  // ⑥ 与 git 日期不符（手改日期最常见的样子）
  expect('注入⑥lastmod 与 git 提交日期不符 → T4 判红', () => {
    const list = rows();
    list[1] = { ...list[1], lastmod: '2026-12-29' };
    const c = codes(run(list));
    assert(c.includes('T4'), '没有 T4，实际：' + c.join(','));
  });

  // ⑦ 结构损坏：带注释（爬虫解析器直接报错）
  expect('注入⑦sitemap 里夹注释 → T1 判红', () => {
    const text = render(rows()).replace('<urlset', '<!-- build -->\n<urlset');
    const c = codes(run(text));
    assert(c.includes('T1'), '没有 T1，实际：' + c.join(','));
  });

  // ⑧ 固定页缺失
  expect('注入⑧少了固定页 companies.html → T6 判红', () => {
    const c = codes(run(rows().filter((e) => e.file !== 'companies.html')));
    assert(c.includes('T6'), '没有 T6，实际：' + c.join(','));
  });

  if (failed) {
    console.log('\nsitemap 真源故障注入：' + failed + ' 项未判红');
    process.exit(1);
  }
  console.log('\nsitemap 真源故障注入：8 组全部按预期判红');
})();
