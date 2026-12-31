#!/usr/bin/env node
/**
 * 全站证据链补齐核查的故障注入自检（2026-12-31）
 *
 * 判据本体在 scripts/evidence-coverage.mjs（verify.mjs §111 拿真实仓库跑同一套判据）。
 * 以磁盘真实页面为基线，逐类注入错误，验证「错的东西真的会判红」——
 * 断言只有在注入错误时也红，才能证明它不是恒真空转。八组注入：
 *
 *   ① 删掉罗技三条出处登记条目        → C1（改档说明点名出处没进证据链）
 *   ② 删掉 AWS 一条复核检索登记条目   → C2（改档说明可点链接没进证据链）
 *   ③ 抹掉无关证据的「不影响评级」标注 → C3
 *   ④ 删掉一条无关证据                → C3（不删是硬要求）
 *   ⑤ 补齐条目缺【口径说明】           → C4
 *   ⑥ 无链接条目不写「链接待站长确认」 → C4
 *   ⑦ 补齐条目塞占位 URL              → C5
 *   ⑧ 补齐条目塞改档说明里没有的 URL   → C5
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.join(__dirname, '..');
const MODULE = path.join(__dirname, 'evidence-coverage.mjs');
const PAGES = {
  'logitech': 'brand/logitech.html',
  'aws': 'brand/aws.html',
  'google': 'brand/google.html',
  'microsoft': 'brand/microsoft.html',
  'sap': 'brand/sap.html',
  'intel': 'brand/intel.html',
  'osram': 'brand/osram.html',
  'patagonia': 'brand/patagonia.html',
  'pepsi': 'brand/pepsi.html',
  'philips-automotive': 'brand/philips-automotive.html',
  'sony': 'brand/sony.html',
  'volvo': 'brand/volvo.html',
  'threesquirrel': 'brand/threesquirrel.html',
};

let failed = 0;
function ok(name) { console.log('  \u2713 ' + name); }
function bad(name, msg) { failed++; console.log('  \u2717 ' + name + ' :: ' + msg); }
function expect(name, fn) {
  try { fn(); ok(name); } catch (err) { bad(name, err.message); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

(async () => {
  const { checkEvidenceCoverage } = await import(pathToFileURL(MODULE).href);
  const real = Object.entries(PAGES).map(([slug, file]) => ({
    slug, text: fs.readFileSync(path.join(ROOT, file), 'utf8'),
  }));
  const run = (mutate) => {
    const pages = real.map((p) => Object.assign({}, p));
    mutate(pages);
    return checkEvidenceCoverage({ pages });
  };
  const codes = (res) => res.problems.map((p) => p.code);
  const edit = (pages, slug, fn) => {
    const p = pages.find((x) => x.slug === slug);
    assert(p, '缺页面 ' + slug);
    p.text = fn(p.text);
  };
  const dropLi = (text, keyword) => text.replace(
    new RegExp('<li style="margin:0 0 12px">(?:(?!</li>)[\\s\\S])*?' + keyword + '(?:(?!</li>)[\\s\\S])*?</li>', ''),
    '',
  );

  // 基线：真实页面必须零问题（否则判据恒真或线上已坏）
  expect('基线：12 家真实页面零缺口', () => {
    const c = codes(run(() => {}));
    assert(c.length === 0, '基线不该有红：' + c.join(','));
  });

  // ① 删掉罗技三条出处登记 → C1
  expect('注入①删掉罗技出处登记条目 → C1 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'logitech', (t) => dropLi(dropLi(dropLi(t, '工立方'), '牛小二'), 'FY26'));
    }));
    assert(c.includes('C1'), '没有 C1，实际：' + c.join(','));
  });

  // ② 删掉 AWS 一条复核检索登记 → C2
  expect('注入②删掉 AWS 官网 JD 登记条目 → C2 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'aws', (t) => dropLi(t, 'Solutions Architect 2026-27 Campus Beijing'));
    }));
    assert(c.includes('C2'), '没有 C2，实际：' + c.join(','));
  });

  // ③ 抹掉无关证据标注 → C3
  expect('注入③抹掉罗技广告致歉的「不影响评级」 → C3 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'logitech', (t) => t.replace(
        '与工时、双休数据无关，不影响评级，仅按公开报道如实登记、不删。',
        '与工时有关的争议，本站据此复核。'));
    }));
    assert(c.includes('C3'), '没有 C3，实际：' + c.join(','));
  });

  // ④ 删掉一条无关证据 → C3
  expect('注入④删掉三只松鼠一条致歉证据 → C3 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'threesquirrel', (t) => dropLi(t, '宿舍“条件差”引关注'));
    }));
    assert(c.includes('C3'), '没有 C3，实际：' + c.join(','));
  });

  // ⑤ 补齐条目缺口径说明 → C4
  expect('注入⑤补齐条目去掉【口径说明】 → C4 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'intel', (t) => t.replace(
        '【口径说明】出处名称录自 2026-12-24 改档说明所引三批取证清单',
        '出处名称录自 2026-12-24 改档说明所引三批取证清单'));
    }));
    assert(c.includes('C4'), '没有 C4，实际：' + c.join(','));
  });

  // ⑥ 无链接条目不写「链接待站长确认」 → C4
  expect('注入⑥无链接条目删掉「链接待站长确认」 → C4 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'volvo', (t) => t.replace(/链接待站长确认/g, '链接已核实'));
    }));
    assert(c.includes('C4'), '没有 C4，实际：' + c.join(','));
  });

  // ⑦ 占位 URL → C5
  expect('注入⑦补齐条目塞 example.com 占位 URL → C5 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'osram', (t) => t.replace(
        '本条仅作出处登记，不替代原始 JD／报告原文。</li>',
        '本条仅作出处登记，不替代原始 JD／报告原文。<br><a href="https://example.com/jd">原文</a></li>'));
    }));
    assert(c.includes('C5'), '没有 C5，实际：' + c.join(','));
  });

  // ⑧ 改档说明里没有的 URL → C5
  expect('注入⑧补齐条目塞改档说明之外的 URL → C5 判红', () => {
    const c = codes(run((pages) => {
      edit(pages, 'pepsi', (t) => t.replace(
        '本条仅作出处登记，不替代原始 JD／报告原文。</li>',
        '本条仅作出处登记，不替代原始 JD／报告原文。<br><a href="https://www.zhaopin.com/other-jd">原文</a></li>'));
    }));
    assert(c.includes('C5'), '没有 C5，实际：' + c.join(','));
  });

  if (failed) {
    console.log('\n证据链补齐核查故障注入：' + failed + ' 项未判红');
    process.exit(1);
  }
  console.log('\n证据链补齐核查故障注入：8 组全部按预期判红');
})();
