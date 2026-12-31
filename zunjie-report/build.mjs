#!/usr/bin/env node
// 从中文母版 zunjie-report.html 生成 11 种外语独立 SEO 页面。
// 纪律：中文母版只读不写；所有链接、ID、CSS、脚本、数字与结构由母版继承；
// 每个语言单独提供 title / description / og / twitter / JSON-LD / 221 条文本节点译文。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const MASTER = path.join(ROOT, 'zunjie-report.html');
const BASE = 'https://dujeongil-galaxy.github.io/shuangxiugou/';
const ZH_URL = BASE + 'zunjie-report.html';

export const LANGS = [
  { code: 'en', name: 'English',           bcp: 'en',    dir: 'ltr' },
  { code: 'zh', name: '中文',               bcp: 'zh-CN', dir: 'ltr', url: ZH_URL },
  { code: 'hi', name: 'हिन्दी',             bcp: 'hi',    dir: 'ltr' },
  { code: 'es', name: 'Español',           bcp: 'es',    dir: 'ltr' },
  { code: 'fr', name: 'Français',          bcp: 'fr',    dir: 'ltr' },
  { code: 'bn', name: 'বাংলা',             bcp: 'bn',    dir: 'ltr' },
  { code: 'pt', name: 'Português',         bcp: 'pt',    dir: 'ltr' },
  { code: 'id', name: 'Bahasa Indonesia',  bcp: 'id',    dir: 'ltr' },
  // 2026-12-31 站长调整语种：删阿拉伯语 ar、乌尔都语 ur（两个 RTL 语种），
  // 新增德语 de、意大利语 it；法语 fr 保留。外语由 11 种换血为 11 种（en hi es fr bn pt id de it ja ko）。
  { code: 'de', name: 'Deutsch',           bcp: 'de',    dir: 'ltr' },
  { code: 'it', name: 'Italiano',          bcp: 'it',    dir: 'ltr' },
  { code: 'ja', name: '日本語',             bcp: 'ja',    dir: 'ltr' },
  { code: 'ko', name: '한국어',             bcp: 'ko',    dir: 'ltr' },
];
const TARGETS = LANGS.filter((l) => l.code !== 'zh');
const urlOf = (l) => l.url || BASE + 'zunjie-report/' + l.code + '/';
const CJK = /[\u3400-\u9fff]/;
// 日韩允许日汉同形词（企業／確認／問題等），只卡简体特有字与中文残留词
const SC_ONLY = /[这那个为从说对时后们发经过关该审报联站长隐责规码页华恶员坠证链档网协转检护评论诉离录专题确认处问]|华为|本站|未经核实|不代表本站立场/;
const hasResidualChinese = (code, s) => (code === 'ja' || code === 'ko' ? SC_ONLY.test(s) : CJK.test(s));
// 0 = 品牌徽标「休」；244 = 抖音口令原文（功能上必须原样复制，不翻译）
const CJK_EXEMPT = new Set(['0', '244']);

function textNodes(doc) {
  const out = [];
  const walk = (n) => {
    for (const c of n.childNodes) {
      if (c.nodeType === 3) { if (c.textContent.trim()) out.push(c); }
      else if (c.nodeType === 1 && !['SCRIPT', 'STYLE'].includes(c.tagName)
        && !(c.tagName === 'NAV' && c.classList.contains('sxg-lang'))) walk(c);
    }
  };
  walk(doc.body);
  return out;
}

const masterHtml = fs.readFileSync(MASTER, 'utf8');
const masterNodes = textNodes(new JSDOM(masterHtml).window.document);
const zhKeys = [];
masterNodes.forEach((n, i) => { if (CJK.test(n.textContent)) zhKeys.push(String(i)); });

function buildOne(lang, data) {
  const dom = new JSDOM(masterHtml);
  const doc = dom.window.document;
  const nodes = textNodes(doc);
  if (nodes.length !== masterNodes.length) throw new Error(lang.code + ': 文本节点数漂移');
  const dict = data.nodes || {};
  for (const k of zhKeys) {
    if (CJK_EXEMPT.has(k)) continue;
    const v = dict[k];
    if (typeof v !== 'string' || !v.trim()) throw new Error(lang.code + ': 漏译节点 ' + k);
  }
  for (const [k, v] of Object.entries(dict)) {
    const idx = Number(k);
    if (!Number.isInteger(idx) || idx < 0 || idx >= nodes.length) throw new Error(lang.code + ': 无效键 ' + k);
    if (typeof v !== 'string' || !v.trim()) throw new Error(lang.code + ': 空译文 ' + k);
    // 含中文的正文节点译完不得残留汉字（口令与品牌徽标例外；7/9 书名号允许）
    if (hasResidualChinese(lang.code, v) && CJK.test(masterNodes[idx].textContent) && !CJK_EXEMPT.has(k) && !['7', '9'].includes(k)) {
      throw new Error(lang.code + ': 节点 ' + k + ' 残留中文: ' + v.slice(0, 60));
    }
    nodes[idx].textContent = v;
  }
  if (!data.seo || !data.seo.title || !data.seo.description) throw new Error(lang.code + ': 缺 SEO 字段');
  const seo = data.seo;
  const ownUrl = urlOf(lang);

  doc.documentElement.setAttribute('lang', lang.bcp);
  if (lang.dir === 'rtl') doc.documentElement.setAttribute('dir', 'rtl');
  doc.querySelector('title').textContent = seo.title;
  doc.querySelector('meta[name="description"]').setAttribute('content', seo.description);
  doc.querySelector('meta[property="og:title"]').setAttribute('content', seo.ogTitle || seo.title);
  doc.querySelector('meta[property="og:description"]').setAttribute('content', seo.ogDescription || seo.description);
  doc.querySelector('meta[property="og:url"]').setAttribute('content', ownUrl);
  doc.querySelector('link[rel="canonical"]').setAttribute('href', ownUrl);
  doc.querySelector('meta[name="twitter:title"]').setAttribute('content', seo.twitterTitle || seo.title);
  doc.querySelector('meta[name="twitter:description"]').setAttribute('content', seo.twitterDescription || seo.description);
  if (seo.keywords) {
    const kw = doc.createElement('meta');
    kw.setAttribute('name', 'keywords');
    kw.setAttribute('content', seo.keywords);
    doc.querySelector('head').appendChild(kw);
  }

  // 12 语种 hreflang 全互指，x-default 指中文母版（先移除母版继承的，避免重复）
  doc.querySelectorAll('link[rel="alternate"][hreflang]').forEach((e) => e.remove());
  const canon = doc.querySelector('link[rel="canonical"]');
  for (const l of LANGS) {
    const link = doc.createElement('link');
    link.setAttribute('rel', 'alternate');
    link.setAttribute('hreflang', l.bcp);
    link.setAttribute('href', urlOf(l));
    canon.insertAdjacentElement('afterend', link);
  }
  const xdef = doc.createElement('link');
  xdef.setAttribute('rel', 'alternate');
  xdef.setAttribute('hreflang', 'x-default');
  xdef.setAttribute('href', ZH_URL);
  canon.insertAdjacentElement('afterend', xdef);

  // JSON-LD 独立 WebPage 节点
  const ld = doc.querySelector('script[type="application/ld+json"]');
  const jsonLd = JSON.parse(ld.textContent);
  const graph = jsonLd['@graph'];
  const wp = graph.find((g) => g['@type'] === 'WebPage');
  wp['@id'] = ownUrl + '#webpage';
  wp.url = ownUrl;
  wp.name = seo.title;
  wp.description = seo.description;
  wp.inLanguage = lang.bcp;
  wp.translationOfWork = { '@id': ZH_URL + '#webpage' };
  ld.textContent = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2);

  // 复制按钮的运行时反馈文案（4 段，逐语独立）
  if (!data.ui || !data.ui.copied || !data.ui.copyFailed || !data.ui.copiedHint || !data.ui.copyFailHint) {
    throw new Error(lang.code + ': 缺 UI 反馈译文');
  }
  const script = [...doc.querySelectorAll('script')].find((s) => s.textContent.includes('已复制 ✓'));
  if (!script) throw new Error(lang.code + ': 未找到复制按钮脚本');
  script.textContent = script.textContent
    .replace('已复制 ✓', data.ui.copied)
    .replace('复制失败，请手动选择', data.ui.copyFailed)
    .replace('已复制到剪贴板，打开抖音 App 即可定位该视频。', data.ui.copiedHint)
    .replace('浏览器未授权剪贴板，请长按上方口令手动复制。', data.ui.copyFailHint);

  // 相对路径从根目录改为上两级
  for (const el of doc.querySelectorAll('[href^="./"], [src^="./"]')) {
    const attr = el.hasAttribute('href') ? 'href' : 'src';
    el.setAttribute(attr, '../../' + el.getAttribute(attr).slice(2));
  }

  // 语言切换条（12 语，当前页高亮；先移除母版继承的，避免重复）
  doc.querySelector('nav.sxg-lang')?.remove();
  const nav = doc.createElement('nav');
  nav.className = 'sxg-lang';
  nav.setAttribute('aria-label', 'Language / 语言');
  nav.innerHTML = LANGS.map((l) => {
    const u = urlOf(l);
    const cur = l.code === lang.code ? ' aria-current="page"' : '';
    return `<a href="${u}" hreflang="${l.bcp}" rel="alternate"${cur}>${l.name}</a>`;
  }).join('');
  const main = doc.querySelector('main');
  main.parentNode.insertBefore(nav, main);

  // 语言条 + RTL 增量样式（母版已内置语言条样式时仅补 RTL，避免重复 CSS）
  const masterHasLangCss = [...doc.querySelectorAll('style')].some((s) => s.textContent.includes('.sxg-lang{'));
  const rtlCss = lang.dir === 'rtl' ? `
  .facts th,.facts td{text-align:right}
  .notice{border-left:none;border-right:4px solid var(--amber);border-radius:12px 0 0 12px}
  blockquote{border-left:none;border-right:3px solid var(--amber);border-radius:8px 0 0 8px}
  .lead-quote{border-left:none;border-right:3px solid var(--accent)}
  .source-row .lab{text-align:right}
  ` : '';
  if (!masterHasLangCss || rtlCss) {
    const style = doc.createElement('style');
    style.textContent = (masterHasLangCss ? '' : `
  .sxg-lang{display:flex;flex-wrap:wrap;gap:6px;max-width:820px;margin:14px auto -14px;padding:0 22px}
  .sxg-lang a{font-size:12px;text-decoration:none;color:var(--brand-dark);background:var(--card);
    border:1px solid var(--line);border-radius:999px;padding:4px 10px;white-space:nowrap}
  .sxg-lang a[aria-current="page"]{background:var(--brand);color:#fff;border-color:var(--brand);font-weight:700}
  .sxg-lang a:hover{border-color:var(--brand)}
  .byline span{white-space:normal}
  .archive .src{flex-wrap:wrap}
  .archive .src b,.byline span,.source-row,.chain-item p,.qcard p{overflow-wrap:anywhere}
  @media (max-width:640px){.sxg-lang{padding:0 16px}.figbox svg text{font-size:11px}}
  `) + rtlCss;
    doc.querySelector('style').insertAdjacentElement('afterend', style);
  }

  const out = '<!DOCTYPE html>\n' + doc.documentElement.outerHTML + '\n';
  const dir = path.join(HERE, lang.code);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'index.html');
  fs.writeFileSync(file, out, 'utf8');
  return { code: lang.code, bytes: Buffer.byteLength(out), nodes: Object.keys(dict).length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = [];
  for (const l of TARGETS) {
    const data = JSON.parse(fs.readFileSync(path.join(HERE, 'data', l.code + '.json'), 'utf8'));
    results.push(buildOne(l, data));
  }
  console.log('BUILT', results.length, 'pages');
  for (const r of results) console.log(' ', r.code, r.bytes + 'B', r.nodes + ' keys');
}
