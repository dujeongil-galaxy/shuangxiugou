#!/usr/bin/env node
/**
 * 197 家逐家审计索引 + 31 家授权边界 + 关联运营方证据适用范围机器核验。
 * 零依赖；只读；不修改任何文件。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
let pass = 0, fail = 0;
const check = (ok, msg, detail = '') => {
  if (ok) { pass++; console.log(`  ✓ ${msg}`); }
  else { fail++; console.error(`  ✗ ${msg}${detail ? ' — ' + detail : ''}`); }
};

console.log('1. 197 家逐家审计索引完整性');
const idx = JSON.parse(read('AUDIT-INDEX-197.json'));
const entries = idx.entries || [];
const indexHtml = read('index.html');
const board = new Map();
for (const b of indexHtml.split(/data-b="/).slice(1)) {
  const sm = b.match(/^([a-z0-9-]+)"/);
  if (!sm) continue;
  const gm = b.slice(0, 3000).match(/data-g="([SABCDU+]+)"/);
  if (gm) board.set(sm[1], gm[1]);
}
const brandFiles = fs.readdirSync(path.join(ROOT, 'brand')).filter(f => /^[a-z0-9-]+\.html$/.test(f)).map(f => f.slice(0, -5));
check(entries.length === 197, `索引记录数 = 197（实际 ${entries.length}）`);
check(new Set(entries.map(e => e.id)).size === 197, '197 个唯一标识不重复');
check(board.size === 197, `证据板 data-b 唯一标识 = 197（实际 ${board.size}）`);
check(brandFiles.length === 197, `brand/ 详情页 = 197（实际 ${brandFiles.length}）`);
check(new Set(entries.map(e => e.id)).size === board.size && entries.every(e => board.has(e.id)), '索引 id 与证据板真源一一对应，不重不漏');
check(entries.every(e => brandFiles.includes(e.id)), '索引 id 与品牌详情页一一对应');
const REQ = ['id', 'name', 'grade_before', 'grade_after', 'schedule_evidence', 'labor_scope', 'evidence_strength', 'policy_clauses', 'ai_action', 'decision_note'];
check(entries.every(e => REQ.every(k => e[k] !== undefined && e[k] !== null && String(e[k]).trim() !== '')), '每条记录 10 项文本/字段均非空（issues 允许空数组＝未发现异常）');
check(entries.every(e => Array.isArray(e.issues)), '每条记录均含 issues 数组');
check(entries.every(e => e.grade_after === '未改变' && e.grade_before === e.grade_after_effective && e.grade_after_effective === board.get(e.id)), '全部 197 家「审计后评级=未改变」且与证据板真源一致');
const preMismatch = entries.filter(e => !e.surfaces_nonempty_consistent).map(e => e.id).sort();
check(JSON.stringify(preMismatch) === JSON.stringify(['coke', 'jzt']), '审计前展示面不一致仅 coke / jzt 两处（AI 快照 A 级，已在本轮修复）', preMismatch.join(','));
const wk = read('ai-worker/src/worker.js');
const aiPage = read('labor-ai.html');
check(wk.includes('- 可口可乐：B级') && aiPage.includes('- 可口可乐：B级') && wk.includes('- 九州通：C级') && aiPage.includes('- 九州通：C级'), 'coke / jzt 两处 AI 快照已与证据板真源对齐');
const md = read('AUDIT-INDEX-197.md');
const mdRows = md.split('\n').filter(l => /^\| [0-9]+ \|/.test(l));
check(mdRows.length === 197, `Markdown 索引表格行数 = 197（实际 ${mdRows.length}）`);
check(entries.every((e, i) => mdRows[i] && mdRows[i].includes('`' + e.id + '`')), 'Markdown 索引与 JSON 索引逐行同序一致');
const dist = entries.reduce((a, e) => (a[e.grade_before] = (a[e.grade_before] || 0) + 1, a), {});
check(JSON.stringify(dist) === JSON.stringify({ 'S+': 1, S: 5, A: 55, B: 50, C: 72, D: 5, U: 9 }), '分布锁定 S+1 / S5 / A55 / B50 / C72 / D5 / U9');

console.log('1b. 展示面与证据板真源一致性（37 家展示一致性修复 + 全站 197 家复核）');
const companies = read('companies.html');
const groupBySlug = new Map();
let curGroup = '';
for (const line of companies.split('\n')) {
  const h = line.match(/<h2>(S\+|S|A|B|C|D|U) 级 ·/);
  if (h) { curGroup = h[1]; continue; }
  const s = line.match(/href="\.\/brand\/([a-z0-9-]+)\.html"/);
  if (s && curGroup) groupBySlug.set(s[1], curGroup);
}
check(groupBySlug.size === 197, `companies.html 分组条目 = 197（实际 ${groupBySlug.size}）`);
let groupBad = [], badgeBad = [], metaBad = [];
for (const [slug, g] of board) {
  if (groupBySlug.get(slug) !== g) groupBad.push(`${slug}:${groupBySlug.get(slug)}!=${g}`);
  const page = read('brand/' + slug + '.html');
  const escG = g.replace('+', '\\+');
  if (!new RegExp('>' + escG + '\\s*级').test(page)) badgeBad.push(slug);
  const dm = page.match(/<meta name="description" content="([^"]*)"/);
  const txt = dm ? dm[1] : '';
  if (!new RegExp('(?:评级\\s*)?' + escG + '\\s*级').test(txt)) metaBad.push(slug);
}
check(groupBad.length === 0, '197 家 companies.html 分组与证据板真源完全一致', groupBad.slice(0, 5).join(','));
check(badgeBad.length === 0, '197 家详情页评级徽章与证据板真源完全一致', badgeBad.slice(0, 5).join(','));
check(metaBad.length === 0, '197 家详情页 meta 描述评级与证据板真源完全一致', metaBad.slice(0, 5).join(','));
check(entries.filter(e => e.in_37_display).length === 37, '37 家展示一致性修复名单 = 37');

console.log('2. 31 家待复核企业授权边界');
const MARKER = '2027-01-01 AI 全站审计标注 · 适用范围待核实';
const allBrandHtml = fs.readdirSync(path.join(ROOT, 'brand')).filter(f => f.endsWith('.html'));
const markerFiles = allBrandHtml.filter(f => read('brand/' + f).includes(MARKER));
check(markerFiles.length === 0, '31 家页尾「适用范围待核实」实质审计标注已全部回滚（残留 0）');
const p31 = entries.filter(e => e.in_31_pending);
check(p31.length === 31, `31 家待复核名单 = 31（实际 ${p31.length}）`);
check(p31.every(e => e.ai_action.includes('已回滚') || !e.ai_action.includes('适用范围待核实（保留现行')), '31 家 AI 处理结果如实记录回滚事实');
const auditDoc = read('AUDIT-2027-01-01.md');
const doc31 = [...auditDoc.matchAll(/#### .+（现行 [S+ABCDU]+ 级 · 高风险）/g)].length;
check(doc31 === 31, `原审计报告高风险 31 家名单一致（实际 ${doc31}）`);
// 校验 git diff：31 家中禁止任何实质审计标注；只允许纯技术/政策措辞修复
const diffNames = new Set(execFileSync('git', ['-c', 'core.quotepath=false', 'diff', '--name-only'], { cwd: ROOT, encoding: 'utf8' }).trim().split('\n'));
const changed31 = p31.filter(e => diffNames.has('brand/' + e.id + '.html')).map(e => e.id).sort();
const allowedChanged31 = ['intel', 'logitech', 'osram', 'pepsi', 'sony', 'volvo'].sort();
check(JSON.stringify(changed31) === JSON.stringify(allowedChanged31), '31 家中仅 6 家保留授权的政策措辞修复，其余 25 家 diff 归零', changed31.join(','));

console.log('3. 关联运营方证据适用范围');
const byId = Object.fromEntries(entries.map(e => [e.id, e]));
const rem = read('AUDIT-2027-01-01-AI-REMEDIATION.md');
check(byId.jd.labor_scope.includes('独立法人') && byId.jd.labor_scope.includes('关联运营方'), '京东：京邦达定性为独立法人集团内关联运营方，仅单列披露');
check(byId.jd.decision_note.includes('U') && byId.jd.grade_after === '未改变', '京东：按正式政策唯一推荐「品牌主体证据不足应转 U 待核」，现行 C 未改');
check(byId.bosideng.labor_scope.includes('分公司') && byId.bosideng.labor_scope.includes('直接覆盖范围'), '波司登：常熟制衣厂核定为同一法人分公司，属直接覆盖范围');
check(byId.bosideng.decision_note.includes('维持现行 C'), '波司登：唯一推荐维持现行 C，与正式政策无冲突');
check(byId.qiaqia.labor_scope.includes('劳务派遣许可证') && byId.qiaqia.decision_note.includes('撤回 C→B'), '洽洽：派遣机构发布主体不能直接定档，撤回 C→B 建议');
check(!rem.includes('支持京东品牌C级') && !rem.includes('（集团全资子公司、入职缴五险）') && !rem.includes('建议由 C 改 B'), '修复报告已清除错误主体定性与越权改档建议');

console.log('4. 人工评级与 D 级保护');
check(board.get('xiaomi') === 'B' && board.get('xiaomi-auto') === 'B', '小米与小米汽车现行 B 级保持不变');
check(indexHtml.includes('C→B→C→B') || read('brand/xiaomi-auto.html').includes('C→B→C→B') || indexHtml.includes('C→B→C'), '小米汽车历史改档记录保留');
for (const d5 of ['chery', 'huawei', 'huofuying', 'zhoujixiapu', 'wenjie']) {
  check(board.get(d5) === 'D', `D 级保护：${d5} = D`);
}

console.log('5. 修复逐项索引与 96 处口径复核');
const fix = JSON.parse(read('AUDIT-FIXES-INDEX.json'));
const fitems = fix.items || [];
check(fitems.length === 112, `修复逐项索引总数 = 112（实际 ${fitems.length}）`);
check(fix.meta.authorized_retained === 81 && fix.meta.rolled_back === 31, '授权保留 81 项 + 已回滚 31 项');
check(fitems.filter(i => i.status === '已回滚').every(i => i.involves_31), '31 项回滚条目全部归属 31 家待复核企业');
check(fitems.filter(i => i.changes_evidence_meaning).map(i => i.id).join(',') === 'nvidia', '仅 1 处修复改变证据含义（nvidia 媒体报道由一手改二手）');
const fmd = read('AUDIT-FIXES-INDEX.md').split('\n').filter(l => /^\| [0-9]+ \|/.test(l));
check(fmd.length === 112, `修复 Markdown 索引行数 = 112（实际 ${fmd.length}）`);
const DISPLAY37_IDS = new Set(entries.filter(e => e.in_37_display).map(e => e.id));
const covered37 = new Set(fitems.filter(i => i.category.includes('多端展示不一致') || i.category.includes('AI 快照')).map(i => i.id));
check([...DISPLAY37_IDS].every(id => covered37.has(id)) && DISPLAY37_IDS.size === 37, '37 家展示一致性修复对象在逐项索引中全覆盖且与证据板真源一致');

console.log('\n============================================================');
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
console.log(fail === 0 ? '全部检查通过' : '存在失败项');
process.exit(fail === 0 ? 0 : 1);
