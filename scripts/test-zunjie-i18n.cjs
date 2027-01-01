/**
 * 《“狗日的”华为做过的恶》11 语独立 SEO 页面 DOM 验收（jsdom）。
 * 中文母版 zunjie-report.html 与 11 种外语各自独立 URL / hreflang /
 * canonical / og:url / 语言切换条（12 语全互指、当前页高亮），外语页另有独立
 * JSON-LD 与译文，并完整继承 14 条证据链与所有外链。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const BASE = 'https://dujeongil-galaxy.github.io/shuangxiugou/';
const ZH_URL = BASE + 'zunjie-report.html';
// 语种清单与 zunjie-report/build.mjs 的 LANGS 保持同序：2026-12-31 语种换血
// （删 ar / ur 两个 RTL 语种，新增 de / it），本文件当时漏同步导致 CI 判红。
const LANGS = [
  { code: 'en', bcp: 'en', dir: 'ltr' },
  { code: 'zh', bcp: 'zh-CN', dir: 'ltr', url: ZH_URL, file: 'zunjie-report.html' },
  { code: 'hi', bcp: 'hi', dir: 'ltr' },
  { code: 'es', bcp: 'es', dir: 'ltr' },
  { code: 'fr', bcp: 'fr', dir: 'ltr' },
  { code: 'bn', bcp: 'bn', dir: 'ltr' },
  { code: 'pt', bcp: 'pt', dir: 'ltr' },
  { code: 'id', bcp: 'id', dir: 'ltr' },
  { code: 'de', bcp: 'de', dir: 'ltr' },
  { code: 'it', bcp: 'it', dir: 'ltr' },
  { code: 'ja', bcp: 'ja', dir: 'ltr' },
  { code: 'ko', bcp: 'ko', dir: 'ltr' },
];
const urlOf = (l) => l.url || BASE + 'zunjie-report/' + l.code + '/';
const fileOf = (l) => path.join(ROOT, l.file || `zunjie-report/${l.code}/index.html`);
const CJK = /[\u3400-\u9fff]/;
const SC_ONLY = /[这那个为从说对时后们发经过关该审报联站长隐责规码页华恶员坠证链档网协转检护评论诉离录专题确认处问]|华为|本站|未经核实|不代表本站立场/;
const BAD_BOILER = /未经核实|待核实|不代表本站立场|\bunverified\b|not responsible for/i;

let pass = 0, fail = 0;
function check(name, cond, detail) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name, detail || ''); }
}

const load = (l) => new JSDOM(fs.readFileSync(fileOf(l), 'utf8')).window.document;
const zh = load(LANGS.find((x) => x.code === 'zh'));
const zhLinks = [...zh.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'))
  .filter((h) => /^https?:\/\//.test(h)).sort();
const zhNoFollow = [...zh.querySelectorAll('a[rel~="nofollow"]')].length;
const zhHrefSet = new Set([...zh.querySelectorAll('a[href]')].map((a) => {
  const h = a.getAttribute('href');
  return h.startsWith('./') ? '../../' + h.slice(2) : h;
}));
const expectedHreflang = LANGS.map((l) => [l.bcp, urlOf(l)]).concat([['x-default', ZH_URL]]);

console.log('--- 11 语独立 SEO 页面 DOM 验收 ---');
check('11 个外语页面 + 中文母版全部存在',
  LANGS.every((l) => fs.existsSync(fileOf(l))));
check('构建脚本与 11 份译文数据齐备',
  fs.existsSync(path.join(ROOT, 'zunjie-report/build.mjs'))
  && LANGS.filter((l) => l.code !== 'zh').every((l) =>
    fs.existsSync(path.join(ROOT, `zunjie-report/data/${l.code}.json`))));

const zhHl = [...zh.querySelectorAll('link[rel="alternate"][hreflang]')]
  .map((e) => [e.getAttribute('hreflang'), e.getAttribute('href')]);
check('[zh] 中文母版 12 语 hreflang + x-default 全互指、canonical/og:url 指向自身',
  zhHl.length === expectedHreflang.length
  && expectedHreflang.every(([b, u]) => zhHl.some(([b2, u2]) => b2 === b && u2 === u))
  && zh.querySelector('link[rel="canonical"]')?.getAttribute('href') === ZH_URL
  && zh.querySelector('meta[property="og:url"]')?.getAttribute('content') === ZH_URL,
  `hreflang=${zhHl.length}`);
const zhNavLinks = [...(zh.querySelector('nav.sxg-lang')?.querySelectorAll('a[href][hreflang]') || [])];
check('[zh] 中文母版语言切换条 12 语且中文高亮',
  zh.querySelectorAll('nav.sxg-lang').length === 1
  && zhNavLinks.length === LANGS.length
  && zhNavLinks.some((a) => a.getAttribute('href') === ZH_URL && a.getAttribute('aria-current') === 'page'),
  `nav=${zhNavLinks.length}`);

const titles = new Set(), descs = new Set();
for (const l of LANGS.filter((x) => x.code !== 'zh')) {
  const doc = load(l);
  const url = urlOf(l);
  const tag = `[${l.code}]`;
  const title = doc.querySelector('title')?.textContent?.trim() || '';
  const desc = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';
  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
  const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
  const ogUrl = doc.querySelector('meta[property="og:url"]')?.getAttribute('content') || '';
  const canon = doc.querySelector('link[rel="canonical"]')?.getAttribute('href') || '';
  const twTitle = doc.querySelector('meta[name="twitter:title"]')?.getAttribute('content') || '';
  const twDesc = doc.querySelector('meta[name="twitter:description"]')?.getAttribute('content') || '';
  titles.add(title); descs.add(desc);

  check(`${tag} 独立 SEO 元数据齐备且 canonical/og:url 指向自身`,
    title.length > 20 && desc.length > 60 && ogTitle.length > 10 && ogDesc.length > 40
    && twTitle.length > 10 && twDesc.length > 40
    && canon === url && ogUrl === url
    && doc.querySelectorAll('meta[name="description"]').length === 1,
    `${canon} / ${ogUrl}`);

  const hl = [...doc.querySelectorAll('link[rel="alternate"][hreflang]')]
    .map((e) => [e.getAttribute('hreflang'), e.getAttribute('href')]);
  check(`${tag} 12 语 hreflang + x-default 全互指`,
    hl.length === expectedHreflang.length
    && expectedHreflang.every(([b, u]) => hl.some(([b2, u2]) => b2 === b && u2 === u)),
    `got ${hl.length}`);

  const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent)['@graph']
    .find((g) => g['@type'] === 'WebPage');
  check(`${tag} JSON-LD WebPage 独立语言与 URL、回指中文母版`,
    ld && ld.inLanguage === l.bcp && ld.url === url && ld.name === title
    && ld.description === desc && ld.translationOfWork?.['@id'] === ZH_URL + '#webpage');

  const langNav = doc.querySelector('nav.sxg-lang');
  const navLinks = [...(langNav?.querySelectorAll('a[href][hreflang]') || [])];
  check(`${tag} 语言切换条 12 语且当前页高亮`,
    navLinks.length === LANGS.length
    && navLinks.some((a) => a.getAttribute('href') === url && a.getAttribute('aria-current') === 'page'));

  check(`${tag} html lang / dir 正确`,
    doc.documentElement.getAttribute('lang') === l.bcp
    && doc.documentElement.getAttribute('dir') === (l.dir === 'rtl' ? 'rtl' : null));

  const items = [...doc.querySelectorAll('#evidence-chain .chain-item')];
  check(`${tag} 14 条证据链完整（员工权益与工时 7 + 产品宣传与售后 7）`,
    items.length === 14
    && doc.querySelectorAll('#chain-labor .chain-item').length === 7
    && doc.querySelectorAll('#chain-product .chain-item').length === 7);

  const evLinks = [...doc.querySelectorAll('#evidence-chain a[href]')].map((a) => a.getAttribute('href'));
  check(`${tag} 13 条 Evil Huawei 事件页链接 + 第 07 条四家原始出处在案`,
    evLinks.filter((h) => /^https:\/\/evil-huawei\.github\.io\/evil-huawei\/events\/[^" ]+\/$/.test(h)).length === 13
    && ['zaobao.com', 'news.qq.com', 'huxiu.com', 'money.udn.com'].every((d) =>
      evLinks.some((h) => h.includes(d)))
    && [...doc.querySelectorAll('#evidence-chain a[rel~="nofollow"]')].length >= 30);

  const bodyText = doc.body.textContent;
  check(`${tag} 关键数字 160 / 251 / 90 / 107 / 22 / 14 / 13 / 7 齐全`,
    ['160', '251', '90', '107', '22', '14', '13', '7'].every((n) =>
      new RegExp('(^|[^0-9])' + n + '([^0-9]|$)').test(bodyText)));

  check(`${tag} 无中文免责套话回潮`,
    !BAD_BOILER.test(bodyText));

  const hrefs = [...doc.querySelectorAll('a[href]')]
    .filter((a) => !a.closest('nav.sxg-lang'))
    .map((a) => a.getAttribute('href'));
  check(`${tag} 链接集合与中文母版一致、站内相对路径已改为 ../../`,
    hrefs.every((h) => zhHrefSet.has(h))
    && !hrefs.some((h) => h.startsWith('./'))
    && doc.querySelectorAll('a[rel~="nofollow"]').length === zhNoFollow,
    `nofollow ${doc.querySelectorAll('a[rel~="nofollow"]').length} vs ${zhNoFollow}`);

  // CJK 残留：品牌徽标 <i>休</i>、语言切换条语言名、必须原样复制的抖音口令 #copy-source 例外
  const clone = doc.body.cloneNode(true);
  clone.querySelector('.brandmark i')?.remove();
  clone.querySelector('#copy-source')?.remove();
  clone.querySelector('nav.sxg-lang')?.remove();
  const visible = clone.textContent;
  const bad = l.code === 'ja' || l.code === 'ko' ? SC_ONLY.test(visible) : CJK.test(visible);
  check(`${tag} 无中文残留`, !bad,
    (visible.match(l.code === 'ja' || l.code === 'ko' ? SC_ONLY : CJK) || [''])[0]);
}

check('12 个语种标题与摘要互不重复（每语言独立 SEO）',
  titles.size === LANGS.length - 1 && descs.size === LANGS.length - 1,
  `titles=${titles.size} descs=${descs.size}`);

console.log(`\nPASS ${pass} / FAIL ${fail}`);
process.exit(fail ? 1 : 0);
