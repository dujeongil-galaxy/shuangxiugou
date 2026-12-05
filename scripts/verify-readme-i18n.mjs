/* 校验四份 README 的语言切换栏互链、章节结构与链接/代码围栏一致 + 故障注入自检。
   Run: node scripts/verify-readme-i18n.mjs */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILES = { zh: 'README.md', en: 'README.en.md', ja: 'README.ja.md', ko: 'README.ko.md' };
const LABEL = { zh: '中文', en: 'English', ja: '日本語', ko: '한국어' };
const LANGS = Object.keys(FILES);

const read = (lang) => fs.readFileSync(path.join(ROOT, FILES[lang]), 'utf8');
const firstLine = (s) => s.split(/\r?\n/).find((l) => l.trim()) || '';
const headings = (s) => s.split('\n').filter((l) => /^#{1,3} /.test(l)).length;
const urls = (s) => (s.match(/https?:\/\//g) || []).length;
const fences = (s) => (s.match(/^```/gm) || []).length;
const tableRows = (s) => (s.match(/^\|/gm) || []).length;

function switcherErrors(s, lang, where = FILES[lang]) {
  const errors = [];
  const first = firstLine(s);
  if (!first) return [where + ': no switcher line'];
  for (const code of LANGS) {
    const label = LABEL[code];
    const link = '[' + label + '](' + FILES[code] + ')';
    const bold = '**' + label + '**';
    if (code === lang) {
      if (!first.includes(bold)) errors.push(where + ': current language not bold ' + label);
      if (first.includes(link)) errors.push(where + ': current language should not be a link ' + label);
    } else if (!first.includes(link)) {
      errors.push(where + ': missing link ' + label + ' -> ' + FILES[code]);
    }
  }
  return errors;
}

const errors = [];
const texts = {};
for (const lang of LANGS) {
  texts[lang] = read(lang);
  errors.push(...switcherErrors(texts[lang], lang));
}

const base = { h: headings(texts.zh), u: urls(texts.zh), f: fences(texts.zh), t: tableRows(texts.zh) };
for (const lang of LANGS) {
  const s = texts[lang];
  if (headings(s) !== base.h) errors.push(FILES[lang] + ': headings ' + headings(s) + ' != ' + base.h);
  if (urls(s) !== base.u) errors.push(FILES[lang] + ': urls ' + urls(s) + ' != ' + base.u);
  if (fences(s) !== base.f) errors.push(FILES[lang] + ': fences ' + fences(s) + ' != ' + base.f);
  if (tableRows(s) !== base.t) errors.push(FILES[lang] + ': table rows ' + tableRows(s) + ' != ' + base.t);
}

/* 故障注入：改错链接、删当前语言加粗、删章节，确认断言真的判红 */
const sample = texts.en;
if (!switcherErrors(sample.replace('[日本語](README.ja.md)', '[日本語](README.wrong.md)'), 'en', 'selftest').some((e) => e.includes('missing link'))) {
  throw new Error('fault injection failed: wrong README link not detected');
}
if (!switcherErrors(sample.replace('**English**', 'English'), 'en', 'selftest').some((e) => e.includes('current language not bold'))) {
  throw new Error('fault injection failed: missing bold current language not detected');
}
if (headings(sample.replace(/^## .+$/m, '')) === base.h) throw new Error('fault injection failed: removed heading not detected');
console.log('fault injection: 3/3 detected');

if (errors.length) {
  console.error('VERIFY FAIL (' + errors.length + ')');
  errors.forEach((e) => console.error('  ' + e));
  process.exit(1);
}
console.log('VERIFY OK: 4 READMEs, ' + base.h + ' sections, ' + base.u + ' urls, ' + base.t + ' table rows, mutual switcher links.');
