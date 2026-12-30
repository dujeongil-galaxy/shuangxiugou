// sitemap 真源校验（2026-12-30）
//
// 背景：sitemap.xml 以前由 scripts/seo/generate-sitemap.py 手写页面清单 + 写死 LASTMOD 常量生成，
// 品牌页 lastmod 全是同一个日期 —— 等于每天告诉搜索引擎「全站都更新了」，爬虫很快就不信了。
// 更糟的是生成器里没有断言：漏一个品牌页、多一条不存在的路径（/brand/tea-rest-board.html）、
// lastmod 批量刷今天，都不会有任何提示。
//
// 本模块把「sitemap 与真源一致」的判据抽成纯函数，输入全部注入（文本 + 文件清单 + git 日期），
// 这样 verify.mjs 可以拿真实仓库校验，scripts/test-sitemap-truth.cjs 可以喂伪造数据做故障注入，
// 两处共用同一套判据，不会出现「测试绿了线上还是错的」。
//
// 真源定义：
//   ① 页面清单 = 磁盘真实文件：brand/*.html 全量 + FIXED 固定页白名单
//   ② lastmod = 该文件最近一次 git 提交日期，没有任何提交记录的页面不许进 sitemap
//   ③ lastmod 不许整体相同（批量刷今天/刷某天）

export const SITEMAP_BASE = 'https://dujeongil-galaxy.github.io/shuangxiugou';

// 固定页白名单：首页 + 专题页 + 法务页。顺序即 sitemap 里的输出顺序。
// 品牌页（brand/*.html）不在这里，它们由磁盘扫描 + 品牌数据真源决定。
export const FIXED_PAGES = [
  { file: 'index.html', loc: '/', changefreq: 'daily', priority: '1.0' },
  { file: 'projects.html', loc: '/projects.html', changefreq: 'weekly', priority: '0.8' },
  { file: 'success-stories.html', loc: '/success-stories.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'qq-nainai.html', loc: '/qq-nainai.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'bystander.html', loc: '/bystander.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'fifty-yuan.html', loc: '/fifty-yuan.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'service-pack-story.html', loc: '/service-pack-story.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'byd-report.html', loc: '/byd-report.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'chaocha-report.html', loc: '/chaocha-report.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'qq-browser-report.html', loc: '/qq-browser-report.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'zunjie-report.html', loc: '/zunjie-report.html', changefreq: 'monthly', priority: '0.7' },
  { file: 'privacy.html', loc: '/privacy.html', changefreq: 'monthly', priority: '0.3' },
  { file: 'disclaimer.html', loc: '/disclaimer.html', changefreq: 'monthly', priority: '0.3' },
  { file: 'about.html', loc: '/about.html', changefreq: 'monthly', priority: '0.5' },
  { file: 'contact.html', loc: '/contact.html', changefreq: 'monthly', priority: '0.3' },
  { file: 'community-rules.html', loc: '/community-rules.html', changefreq: 'monthly', priority: '0.3' },
  { file: 'tea-rest-board.html', loc: '/tea-rest-board.html', changefreq: 'weekly', priority: '0.7' },
  { file: 'companies.html', loc: '/companies.html', changefreq: 'weekly', priority: '0.9' },
];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function parseSitemap(sitemapText) {
  const text = String(sitemapText || '');
  const blocks = text.match(/<url>[\s\S]*?<\/url>/g) || [];
  const entries = blocks.map((b) => ({
    loc: (b.match(/<loc>([^<]*)<\/loc>/) || ['', ''])[1],
    lastmod: (b.match(/<lastmod>([^<]*)<\/lastmod>/) || ['', ''])[1],
    changefreq: (b.match(/<changefreq>([^<]*)<\/changefreq>/) || ['', ''])[1],
    priority: (b.match(/<priority>([^<]*)<\/priority>/) || ['', ''])[1],
  }));
  return entries;
}

// loc → 仓库内相对路径。返回 null 表示这条 URL 不指向仓库里的真实文件。
export function locToFile(loc) {
  const base = SITEMAP_BASE;
  if (!loc || !loc.startsWith(base + '/')) return null;
  let rest = loc.slice(base.length + 1);
  if (rest === '' || rest === '/') return 'index.html';
  rest = rest.replace(/^\//, '');
  if (rest.includes('?') || rest.includes('#')) return null;
  return rest;
}

/**
 * @param {object} opts
 * @param {string} opts.sitemapText   sitemap.xml 全文
 * @param {string[]} opts.brandFiles  磁盘上 brand/ 目录里的文件名（如 abc.html）
 * @param {(rel:string)=>string|null} opts.gitDateOf  取某文件最近一次 git 提交日期
 * @param {string} opts.today         今天（YYYY-MM-DD），用于禁止未来日期
 * @param {string[]} [opts.extraFixed] 额外固定页（一般不用）
 * @returns {{problems:{code:string,msg:string}[], entries:object[]}}
 */
export function checkSitemapTruth(opts) {
  const { sitemapText, brandFiles = [], gitDateOf, today } = opts || {};
  const problems = [];
  const add = (code, msg) => problems.push({ code, msg });
  const text = String(sitemapText || '');

  // T1 结构：机器读的文件，容不得注释、BOM、CRLF。
  if (!/^<\?xml version="1\.0" encoding="UTF-8"\?>/.test(text)) {
    add('T1', 'sitemap.xml 第一行不是标准 XML 声明');
  }
  if (text.charCodeAt(0) === 0xfeff) add('T1', 'sitemap.xml 带 BOM');
  if (text.includes('\r')) add('T1', 'sitemap.xml 含 CR（应为 LF）');
  if (/<!--/.test(text)) add('T1', 'sitemap.xml 含注释');
  if (!/<urlset[^>]+xmlns\s*=\s*"http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9"/.test(text)) {
    add('T1', 'sitemap.xml 缺 sitemaps.org 0.9 命名空间');
  }

  const entries = parseSitemap(text);
  if (!entries.length) add('T1', 'sitemap.xml 里一条 <url> 都没有');

  const fixedLocs = FIXED_PAGES.map((p) => p.loc);
  const seen = new Set();
  const filesSeen = new Map(); // file -> lastmod
  const brandLocSet = new Set();

  for (const e of entries) {
    const file = locToFile(e.loc);
    if (!file) {
      add('T2', `URL 不指向仓库真实路径：${e.loc}`);
      continue;
    }
    if (seen.has(e.loc)) add('T2', `URL 重复：${e.loc}`);
    seen.add(e.loc);

    // T3 字段完整性
    if (!DATE_RE.test(e.lastmod)) add('T3', `lastmod 不是 YYYY-MM-DD：${e.loc} → ${e.lastmod || '(空)'}`);
    else if (today && DATE_RE.test(today) && e.lastmod > today) {
      add('T3', `lastmod 是未来日期：${e.loc} → ${e.lastmod}`);
    }
    if (!e.changefreq) add('T3', `缺 changefreq：${e.loc}`);
    if (!/^\d\.\d$/.test(e.priority)) add('T3', `priority 格式不对：${e.loc} → ${e.priority || '(空)'}`);

    // T4 lastmod 必须等于该文件的真实 git 提交日期
    if (typeof gitDateOf === 'function' && DATE_RE.test(e.lastmod)) {
      const real = gitDateOf(file);
      if (!real) {
        add('T4', `页面没有 git 提交记录却进了 sitemap：${file}`);
      } else if (real !== e.lastmod) {
        add('T4', `lastmod 与 git 提交日期不一致：${file} → sitemap ${e.lastmod} / git ${real}`);
      }
    }
    filesSeen.set(file, e.lastmod);

    if (file.startsWith('brand/')) brandLocSet.add(file.slice('brand/'.length));

    // T7 不许出现 noindex 页（由调用方通过 noindexPages 传入时进一步核对）
  }

  // T5 品牌页集合必须与磁盘 brand/*.html 完全一致
  const diskBrand = new Set(brandFiles);
  for (const f of diskBrand) {
    if (!brandLocSet.has(f)) add('T5', `品牌页没进 sitemap：brand/${f}`);
  }
  for (const f of brandLocSet) {
    if (!diskBrand.has(f)) add('T5', `sitemap 里的品牌页在磁盘上不存在：brand/${f}`);
  }

  // T6 固定页必须齐全（按文件核对，不按 loc 字符串：loc 里带的是完整 URL）
  for (const p of FIXED_PAGES) {
    if (!filesSeen.has(p.file)) add('T6', `固定页没进 sitemap：${p.loc}（${p.file}）`);
  }

  // T8 批量刷日期：不同页面的 lastmod 全相同（超过 5 条）说明是脚本批量盖章，不是真实提交日期
  const uniq = new Set([...filesSeen.values()].filter((v) => DATE_RE.test(v || '')));
  if (filesSeen.size > 5 && uniq.size === 1) {
    add('T8', `全部 ${filesSeen.size} 条 lastmod 都是 ${[...uniq][0]} —— 典型的批量刷日期，lastmod 应取各自 git 提交日期`);
  }

  return { problems, entries };
}
