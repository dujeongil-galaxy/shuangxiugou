#!/usr/bin/env node
/**
 * 全站 meta description 150 字下限（含例外页）的故障注入自检（2026-12-31）
 *
 * 判据本体在 scripts/meta-desc-rules.mjs（verify.mjs §112 拿真实仓库跑同一套判据）。
 * 纪律：断言只有在注入错误时也判红，才能证明它不是恒真空转。这里同时验证
 * 两件事——「非例外页短描述必须判红」和「例外页不判红」，缺任一半都会被
 * 改回去时静默放过。十四组注入：
 *
 *   ① 基线：真实 240 页 + 真实 README               → 零缺口
 *   ② 例外页 sponsor.html 维持 145 字               → 不判红
 *   ③ 例外页 notes.html 完全无 description          → 不判红
 *   ④ 其余两个例外页（ua-check / google site verify）→ 不判红
 *   ⑤ 例外页描述被压到 20 字                        → 不判红（豁免下限而非豁免缺失）
 *   ⑥ 非例外页 description 改成 149 字              → E2
 *   ⑦ 非例外页 description 恰好 150 字              → 不判红（边界）
 *   ⑧ 非例外页删掉 description                      → E1
 *   ⑨ 例外名单写仓库里没有的页面                    → E3
 *   ⑩ 例外名单出现重复项                            → E4
 *   ⑪ 例外名单超过上限                              → E4
 *   ⑫ README 没登记 sponsor.html                    → E6
 *   ⑬ content 用单引号且含 apostrophe（Huawei's）    → 能完整取值，不误判缺失
 *   ⑭ content 写在 name 前面                        → 能取值
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const MODULE = path.join(__dirname, 'meta-desc-rules.mjs');
const SKIP_DIRS = new Set(['node_modules', '.git', 'temp', 'archive', 'vendor', 'ai-worker', 'android-app']);

function walkHtml(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walkHtml(path.join(dir, e.name), out);
    } else if (e.name.toLowerCase().endsWith('.html')) {
      out.push(path.relative(ROOT, path.join(dir, e.name)).replace(/\\/g, '/'));
    }
  }
  return out;
}

let failed = 0;
function ok(name) { console.log('  \u2713 ' + name); }
function bad(name, msg) { failed++; console.log('  \u2717 ' + name + ' :: ' + msg); }
function expect(name, fn) {
  try { fn(); ok(name); } catch (err) { bad(name, err.message); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

(async () => {
  const { checkMetaDesc, META_DESC_EXEMPT, META_DESC_MIN, extractDescription } =
    await import(pathToFileURL(MODULE).href);

  const files = walkHtml(ROOT);
  const real = files.map((file) => ({ file, text: fs.readFileSync(path.join(ROOT, file), 'utf8') }));
  const realReadme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const codes = (res) => res.problems.map((p) => p.code);
  const msgs = (res) => res.problems.map((p) => p.msg).join(' / ');

  const run = (mutate, opts = {}) => {
    const pages = real.map((p) => ({ ...p }));
    if (mutate) mutate(pages);
    return checkMetaDesc({ pages, readme: opts.readme ?? realReadme, ...opts.extra });
  };
  const edit = (pages, file, fn) => {
    const p = pages.find((x) => x.file === file);
    assert(p, '缺页面 ' + file);
    p.text = fn(p.text);
  };
  const setDesc = (html, value) => html.replace(
    /(<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*\bcontent\s*=\s*")[^"]*(")/i,
    (_, a, b) => a + value + b,
  );
  const dropDesc = (html) => html.replace(/<meta\b[^>]*\bname\s*=\s*["']description["'][^>]*>/i, '');
  const filler = (n) => '双'.repeat(n);

  // 一个真实、非例外、description 合规的页面作为注入靶子
  const TARGET = 'index.html';
  assert(files.includes(TARGET), '找不到注入靶页面 ' + TARGET);
  assert(!META_DESC_EXEMPT.includes(TARGET), '注入靶页面不能是例外页');

  // ① 基线
  expect('基线：真实 ' + real.length + ' 个页面 + 真实 README 零缺口', () => {
    const res = run();
    assert(codes(res).length === 0, '基线不该有红：' + msgs(res));
    assert(res.stats.exempt === 4, '例外页应为 4 个，实际 ' + res.stats.exempt);
    assert(res.stats.min >= META_DESC_MIN, '非例外页最短 description 只有 ' + res.stats.min);
  });

  // ② sponsor.html 145 字：例外，不判红
  expect('注入②例外页 sponsor.html 维持 145 字 → 不判红', () => {
    const res = run();
    const hit = res.problems.filter((p) => p.msg.includes('sponsor.html'));
    assert(hit.length === 0, '例外页被误判：' + msgs(res));
    const d = extractDescription(real.find((p) => p.file === 'sponsor.html').text);
    assert(d && d.length === 145, 'sponsor.html description 应仍为 145 字，实际 ' + (d ? d.length : 'null'));
  });

  // ③ notes.html 无 description：例外，不判红
  expect('注入③例外页 notes.html 完全无 description → 不判红', () => {
    const res = run();
    assert(!res.problems.some((p) => p.msg.includes('notes.html')), '例外页被误判：' + msgs(res));
    assert(extractDescription(real.find((p) => p.file === 'notes.html').text) === null,
      'notes.html 本来就该没有 description（这页是加密私密笔记）');
  });

  // ④ 另外两个例外页
  expect('注入④例外页 ua-check.html / google 验证文件 → 不判红', () => {
    const res = run();
    assert(!res.problems.some((p) => p.msg.includes('ua-check.html')), 'ua-check 被误判：' + msgs(res));
    assert(!res.problems.some((p) => p.msg.includes('googlea540a6c2cd5f0e6c.html')),
      'google 验证文件被误判：' + msgs(res));
  });

  // ⑤ 例外页描述被压到 20 字：仍然不判红（豁免的是下限，不是「可以没写」）
  expect('注入⑤例外页描述被压到 20 字 → 仍不判红', () => {
    const res = run((pages) => edit(pages, 'sponsor.html', (t) => setDesc(t, filler(20))));
    assert(!res.problems.some((p) => p.msg.includes('sponsor.html')), '例外页被误判：' + msgs(res));
  });

  // ⑥ 非例外页 149 字：判红
  expect('注入⑥非例外页 description 改成 149 字 → E2 判红', () => {
    const res = run((pages) => edit(pages, TARGET, (t) => setDesc(t, filler(149))));
    assert(codes(res).includes('E2'), '没有 E2，实际：' + codes(res).join(','));
  });

  // ⑦ 非例外页恰好 150 字：边界不判红
  expect('注入⑦非例外页 description 恰好 150 字 → 不判红（边界）', () => {
    const res = run((pages) => edit(pages, TARGET, (t) => setDesc(t, filler(150))));
    assert(codes(res).length === 0, '150 字是下限本身，不该判红：' + msgs(res));
  });

  // ⑧ 非例外页删掉 description：判红
  expect('注入⑧非例外页删掉 description → E1 判红', () => {
    const res = run((pages) => edit(pages, TARGET, dropDesc));
    assert(codes(res).includes('E1'), '没有 E1，实际：' + codes(res).join(','));
  });

  // ⑨ 例外名单写不存在的页面：判红
  expect('注入⑨例外名单写入仓库里没有的页面 → E3 判红', () => {
    const res = run(null, { extra: { exempt: [...META_DESC_EXEMPT, 'ghost-exempt.html'] } });
    assert(codes(res).includes('E3'), '没有 E3，实际：' + codes(res).join(','));
  });

  // ⑩ 例外名单重复：判红
  expect('注入⑩例外名单出现重复项 → E4 判红', () => {
    const res = run(null, { extra: { exempt: [...META_DESC_EXEMPT, 'sponsor.html'] } });
    assert(codes(res).includes('E4'), '没有 E4，实际：' + codes(res).join(','));
  });

  // ⑪ 例外名单超上限：判红（豁免面在扩大必须停下来评审）
  expect('注入⑪例外名单超过上限 → E4 判红', () => {
    const res = run(null, {
      extra: { exempt: [...META_DESC_EXEMPT, 'index.html', '404.html', 'video.html'] },
    });
    assert(codes(res).includes('E4'), '没有 E4，实际：' + codes(res).join(','));
  });

  // ⑫ README 没登记例外：判红（只改脚本不改文档）
  expect('注入⑫README 没登记 sponsor.html → E6 判红', () => {
    const res = run(null, { readme: realReadme.replace(/sponsor\.html/g, 'sponsor-页') });
    assert(codes(res).includes('E6'), '没有 E6，实际：' + codes(res).join(','));
  });

  // ⑬ 双引号属性、内容里含 apostrophe（真实页面就这么写，最初用 [^"'] 取值的正则在这里被截断过）
  expect('注入⑬description 含 apostrophe（Huawei\'s）→ 完整取值不误判', () => {
    const html = '<meta name="description" content="Huawei\'s case, \'upgrade only, no recall\' and more">';
    const d = extractDescription(html);
    assert(d === 'Huawei\'s case, \'upgrade only, no recall\' and more', '取到的值被截断了：' + d);
  });

  // ⑬b 单引号属性、内容里含双引号
  expect('注入⑬b description 用单引号属性且内容含双引号 → 完整取值', () => {
    const html = '<meta name=\'description\' content=\'he said "no recall" again\'>';
    const d = extractDescription(html);
    assert(d === 'he said "no recall" again', '取到的值不对：' + d);
  });

  // ⑭ content 在 name 之前
  expect('注入⑭content 写在 name 之前 → 仍能取值', () => {
    const html = '<meta content="abcdefghij" name="description">';
    assert(extractDescription(html) === 'abcdefghij', '属性顺序变了就取不到值');
  });

  if (failed) {
    console.log('\nmeta description 下限故障注入：' + failed + ' 组未按预期');
    process.exit(1);
  }
  console.log('\nmeta description 下限故障注入：14 组全部按预期（例外页不判红 / 非例外短描述判红）');
})();
