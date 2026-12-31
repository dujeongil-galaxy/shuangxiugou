#!/usr/bin/env node
/**
 * 把首页「最近更新日期」节点（#site-version，2026-11-02 起不再写在公告栏）的
 * 「最近更新日期 YYYY-MM-DD」写回为 HEAD 提交的日期（按北京时间 UTC+8 取年月日）。
 *
 * 为什么需要：更新日期写死在 index.html 里，靠人记得改必然会漏。
 * 2026-10-19 站长指出它停在 2db67d9（旧哈希时代），落后了 6 个提交才发现。
 * AGENTS.md 其实早就写了这条规则（「两条硬规则 · 一」），
 * 但文档没有强制力 —— 所以它这次被做成了可执行脚本 + CI。
 *
 * 语义：2026-12-20 站长改为「最近更新日期，精确到年月日」。
 *   日期不像哈希那样自指：把日期写进文件不会改变日期本身，因此**不需要退一拍**。
 *   直接取 HEAD 提交的日期（北京时间）即可，写回后再提交也是同一天（跨零点除外，
 *   那种情况由 CI 下次 push 自然纠正）。
 *
 * 用法：
 *   node scripts/sync-version.mjs              # 写回 HEAD（默认）
 *   node scripts/sync-version.mjs --check      # 只检查是否与 HEAD 一致，不改文件
 *
 * 退出码：0 = 已同步或写回成功；1 = 未同步/失败（CI 会标红）
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX_HTML = join(ROOT, 'index.html');

const args = process.argv.slice(2);
const CHECK_ONLY = args.includes('--check');
const REV = args.find((a) => !a.startsWith('--')) || 'HEAD';

// 取某提交的日期，按北京时间（UTC+8）折算成 YYYY-MM-DD。
// 用 committer date 而非 author date：代表"最近一次推送更新"的时间。
function beijingDate(rev) {
  try {
    const iso = execSync(`git show -s --format=%cI ${rev}`, {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString().trim();
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date(iso));
    const get = (t) => parts.find((p) => p.type === t).value;
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return null;
  }
}

const target = beijingDate(REV);

if (!target) {
  console.error(`✗ 取不到 ${REV} 的提交日期（仓库历史可能不足）`);
  process.exit(1);
}

const src = readFileSync(INDEX_HTML, 'utf8');

// 锚定到 </span> 为止。只匹配「最近更新日期」不限定尾部的话，
// 会误命中本段注释里出现的「最近更新日期」四个字。
const RE = /(最近更新日期\s*)(\d{4}-\d{2}-\d{2})(\s*<\/span>)/;
const m = RE.exec(src);

// 首页 JSON-LD WebPage 的 dateModified 与页面日期同源：都由 HEAD 提交日决定，
// 避免搜索引擎读到旧的索引/抓取日期（例如 Bing 显示 2026-10-01）。
const RE_MOD = /("dateModified"\s*:\s*")(\d{4}-\d{2}-\d{2})(")/;
const mm = RE_MOD.exec(src);

if (!m) {
  console.error('✗ index.html 里找不到「最近更新日期 YYYY-MM-DD</span>」这个锚点');
  process.exit(1);
}
if (!mm) {
  console.error('✗ index.html 里找不到 JSON-LD WebPage 的 "dateModified": "YYYY-MM-DD" 锚点');
  process.exit(1);
}

const current = m[2];
const currentMod = mm[2];

if (current === target && currentMod === target) {
  console.log(`✓ 页面最近更新日期与 JSON-LD dateModified 已是最新：${target}（= ${REV} 提交日）`);
  process.exit(0);
}

if (CHECK_ONLY) {
  console.error(`✗ 页面日期 ${current} / dateModified ${currentMod} ≠ ${REV} 的提交日 ${target}`);
  process.exit(1);
}

const updated = src.replace(RE, `$1${target}$3`).replace(RE_MOD, `$1${target}$3`);
writeFileSync(INDEX_HTML, updated, 'utf8');
console.log(`✓ 页面最近更新日期 ${current} → ${target}、JSON-LD dateModified ${currentMod} → ${target}（= ${REV} 提交日）`);
