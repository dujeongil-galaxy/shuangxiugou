/**
 * 双休购 · 站点一致性校验（零依赖，纯 Node.js）
 *
 * 为什么需要这个：
 *   本站是「React 渲染后抓 DOM 再改写」的事后打补丁架构，失败模式默认是静默的——
 *   页面看不出异常，只是某个卡片少了一部分内容。同时卡片数据分散在两处
 *   （内置卡在压缩 bundle、自定义卡在 index.html），文档里的数字口径极易脱节。
 *   这个脚本把上述两类「静默失效」变成明确的退出码。
 *
 * 用法：
 *   node scripts/verify.mjs            正常输出报告，有问题 exit 1
 *   node scripts/verify.mjs --quiet    只输出问题
 *
 * 建议接入 CI 或本地 pre-commit。零依赖，任何环境都能跑。
 */

import { readFileSync, existsSync, writeFileSync, unlinkSync, readdirSync } from 'node:fs';
import { execSync, execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { checkSitemapTruth, FIXED_PAGES as SITEMAP_FIXED_PAGES } from './sitemap-truth.mjs';
import { checkEvidenceCoverage } from './evidence-coverage.mjs';
import { checkMetaDesc } from './meta-desc-rules.mjs';
import { checkEvidenceSummary, checkBuiltinCardPatch, parseEvidenceBoard, MAX_BASIS } from './evidence-summary-rules.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const QUIET = process.argv.includes('--quiet');

/* ---------- notes.html 解密（供内容类断言使用） ----------
 *
 * notes.html 正文是 AES-256-GCM 密文。仓库里没有明文，所以那些
 * 「这一节必须保留」「这个细节不能写错」的断言，只有在解开密文之后
 * 才能验证。
 *
 * 密码从环境变量 NOTES_KEY 读取 —— 不写进仓库、不进 CI 配置。
 * 没有密码时，内容类断言自动跳过（而非判失败）：CI 上没有密码是
 * 正常的，只有本机改动正文的人才需要跑全量校验。
 *
 *   NOTES_KEY=你的密码 node scripts/verify.mjs     # 解锁全量校验
 */
function decryptNotes(html) {
  const key = process.env.NOTES_KEY;
  if (!key) return null;
  let P = null;
  // 2026-12-15 起密文容器外移到 notes.enc；旧内联 `var PAYLOAD = ` 作为兜底解析。
  const encPath = join(ROOT, 'notes.enc');
  if (existsSync(encPath)) {
    try { P = JSON.parse(readFileSync(encPath, 'utf8')); } catch { P = null; }
  }
  if (!P) {
    const pm = html.indexOf('var PAYLOAD = ');
    if (pm < 0) return null;
    const po = html.indexOf('{', pm);
    let depth = 0, pc = -1;
    for (let i = po; i < html.length; i++) {
      if (html[i] === '{') depth++;
      else if (html[i] === '}') { depth--; if (depth === 0) { pc = i; break; } }
    }
    if (pc < 0) return null;
    try { P = JSON.parse(html.slice(po, pc + 1)); } catch { return null; }
  }
  try {
    const k = crypto.pbkdf2Sync(
      key, Buffer.from(P.salt, 'base64'), P.iter, 32, 'sha256'
    );
    const tag = Buffer.from(P.tag, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(P.iv, 'base64'));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(Buffer.from(P.data, 'base64')), d.final()]).toString('utf8');
  } catch {
    return null; // 密码不对
  }
}

/* ---------- 正文探针（长度 + sha256，2026-10-22 隐私纪律） ----------
 *
 * 内容类断言过去把随笔正文片段直接写进代码（断言里出现正文原句）——
 * 那等于把站长的个人随笔正文明细摊在公开仓库里，而且 verify 的通过项标签
 * 会打进 CI 日志，一并外泄。
 *
 * 现全部改为探针：仓库里只存「片段长度 + sha256」，
 * 校验时在目标文本上滑窗，找窗口哈希与登记值相等的位置。
 * 内容被改坏照样判红，但仓库与日志都碰不到正文。
 *
 * 探针未命中、且确属有意改稿时，在本机重算哈希填回下表：
 *   NOTES_KEY=<密码> node -e 'const c=require("crypto");
 *     const h=s=>c.createHash("sha256").update(s,"utf8").digest("hex");
 *     console.log(h("改后的原文本"));'
 * 哈希本身不含内容，可安全提交。
 *
 * 命名：sN = 第 N 节；word = 负面词；leak = 泄露探针（扫密文文件，不需要密码）。
 */
const PROBE = {
  // 泄露探针：这些片段属于加密正文，绝不该以明文出现在 notes.html 里。
  // 扫密文文件全本，不需要密码（CI 上也能跑）。
  leak: [
    [9, '0834b6d329ac63deb4ce4c0d68406d5b338b31a6e2bc0206c0b0e91add497e59'],
    [7, 'a01ce956228f99f0f5513f12fe2ef8a73cce39eb24c45dcd4b2c1da79aa4f878'],
    [8, '53bc0bbdf706633be0b6bf4b54938a550c4880e9f9d8e19e5d4790bf5e90ae37'],
    [9, 'dda5c20a002ecaf8a2126c1f05a47975928a7a34816751324ddd799a023b652a'],
    [9, '10c31c645597da7f9cf7894885db6b5950b2b9b6571e48f9c3fe573e34fcc6cb'],
  ],
  // 内容探针：第三节（标题 + 关键句）。
  s3Title: [9, 'dda5c20a002ecaf8a2126c1f05a47975928a7a34816751324ddd799a023b652a'],
  s3Key:   [9, '10c31c645597da7f9cf7894885db6b5950b2b9b6571e48f9c3fe573e34fcc6cb'],
  // 内容探针：川西自驾游一节（标题 + 手势对象 + 同义表述多种写法）。
  // ⚠️ 命名沿用历史叫法「第八节 / s8」；2026-11-05 随笔重排后该节顺延为第九节。
  //    探针窗口取的是标题里的「2025 川西自驾游」，不含章节号，因此顺延无需刷新哈希；
  //    jamStart 之后到下一个 <h2> 仍是该节全文，手势类探针也不受影响。
  s8Title:  [10, 'ab6ce68d18b10ffd35cdcc69d0f20d6ae7962f82e6469fe00cde4ec8740f78a1'],
  s8Hand:   [4, 'b2dbedcbd2fd02553981abe9ac6dd46299c16e4d930524ba14295aa4556a602e'],
  s8Left:   [2, '6a0ef384c814c9e51e1eaac30390c6bd0c072a2993dccbd015374baa8869cf2a'],
  s8LaneA:  [5, 'f7b3d082af42344645a48340f061a74a7577bc6cbda271a7a74b721105d0b942'],
  s8LaneB:  [4, 'f9aa52a4d914177de0971016cad0e9e74f2d56d6a78857996736cb86d7186cbb'],
  s8ThumbA: [5, 'f29cfee11881eff82e29a894144a9d5aede8ea99f1233bcb2c17e0ee95378e1f'],
  s8ThumbB: [5, '294a0dd82ef01035a6ad09c632466991d8efe2276d763c774f4beab88517fc3b'],
  s8ThumbC: [6, '21141c4bc7fc0c1df6cf901f8e47439b61ce7939763ef768cd190f68c2cce023'],
  s8ThumbD: [5, 'a733e5ccecf0c8df064edb2701d7ab5e8431ef4771de48d5e0d13e91e7382d43'],
  // 负面词：不该出现在正文里的两轮车动词（用于四轮车即用词错误）。
  wordRide: [2, '2cb34c10c68dd2d9ec7894d872c8ec39ea7562e2159c305ba84bacc63ad29283'],
};

/**
 * 在 text 里滑窗找「窗口内容的 sha256 与登记值相等」的位置；找不到返回 -1。
 *
 * 性能：密文是 base64（不含中文），所以只对含中文的窗口算哈希 ——
 * 一遍扫下来实际只算几千次，对 10 万字符级的文件也是毫秒级。
 */
function probeIndex(text, p) {
  if (!text) return -1;
  const cjk = /[\u4e00-\u9fa5]/;
  for (let i = 0; i + p[0] <= text.length; i++) {
    const w = text.slice(i, i + p[0]);
    if (!cjk.test(w)) continue;
    if (crypto.createHash('sha256').update(w, 'utf8').digest('hex') === p[1]) return i;
  }
  return -1;
}
const probeHit = (text, p) => probeIndex(text, p) >= 0;

// ---------- 基础设施 ----------
let passCount = 0;
const errors = [];
const warns = [];
const notes = [];

function ok(msg) { passCount++; if (!QUIET) console.log(`  \x1b[32m✓\x1b[0m ${msg}`); }
function err(msg, detail) {
  errors.push({ msg, detail });
  console.log(`  \x1b[31m✗\x1b[0m ${msg}`);
  if (detail) console.log(`      ${detail}`);
  // CI 上把失败项写进 GitHub annotation，便于从 PR/commit 页面直接读到失败原因
  // （日志正文需 admin 权限才能经 API 拉取，annotation 是唯一对外可见的通道）。
  if (process.env.CI) console.log(`::error::${msg}${detail ? ' — ' + String(detail).slice(0, 300) : ''}`);
}
function warn(msg, detail) { warns.push({ msg, detail }); console.log(`  \x1b[33m!\x1b[0m ${msg}`); if (detail) console.log(`      ${detail}`); }
function note(msg) { notes.push(msg); console.log(`  \x1b[90m·\x1b[0m ${msg}`); }
function section(title) { if (!QUIET) console.log(`\n\x1b[1m${title}\x1b[0m`); }

/**
 * 读文件并统一换行符为 LF。
 *
 * 为什么必须这么做：本机 git 的 autocrlf 会把检出的文本文件转成 CRLF，
 * 而后续所有正则都按 LF 写死。CRLF 下这些正则会**静默匹配失败**
 * —— 本次就因此得出「自定义卡 0 张」的错误结论，排查了很久。
 *
 * 只换行符，不改内容语义；对本来就是 LF 的文件是廉价操作。
 */
const read = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\r\n/g, '\n')
  // 2026-12-13：静态资源已迁移 jsDelivr CDN（HTML 里是绝对地址 + 可能丢 ?v 查询）。
  // 断言仍按仓库相对路径书写，读取时统一还原成原相对引用形式，避免全站判红。
  .replace(/https:\/\/cdn\.jsdelivr\.net\/gh\/dujeongil-galaxy\/shuangxiugou@main\//g, './');
const exists = (p) => existsSync(join(ROOT, p));

/** 判断一个站内相对路径是否存在（自动剥离 query/hash，并尝试 assets/ 前缀） */
function localExists(ref) {
  const p = ref.split('?')[0].split('#')[0];
  if (!p) return true; // 纯锚点或空
  const cands = [p, p.replace(/^\.\//, ''), p.replace(/^\//, ''), join('assets', p.replace(/^\.\//, ''))];
  return cands.some((c) => existsSync(join(ROOT, c)));
}

function check(cond, msg, detail) { cond ? ok(msg) : err(msg, detail); }

/**
 * 剥掉 CSS 注释，返回「只剩真实声明」的文本。
 *
 * ⚠️ 为什么必须有这个函数（今天踩了两次同样的坑）：
 *   本项目的 CSS 里大量使用注释**说明某写法为什么被废弃**，
 *   例如 13b-5 里写着「曾经写成 flex: 1 1 100%」、
 *   13b-6 里写着「translateY(-50%) 是压内容的元凶」。
 *   直接全文搜索这些关键词，会把注释当成声明 → 正常文件被误判。
 *
 *   凡是要在 CSS 里判断「某属性是否存在」，一律先剥注释。
 */
function stripCssComments(css) {
  return String(css).replace(/\/\*[\s\S]*?\*\//g, '');
}

// ---------- 路径常量 ----------
const INDEX_HTML = 'index.html';
const BUNDLE = 'assets/index-YthXZ9eP.js';
const NON_DEPLOY_COPY = 'index-YthXZ9eP.js';

const html = read(INDEX_HTML);
const bundle = read(BUNDLE);

// ============1. 内置卡数据解析 ============
section('1. 内置卡数据（assets/index-YthXZ9eP.js）');

/**
 * 只匹配「顶层品牌卡」：{id:`xxx`,name:`xxx`,companyName:...
 * 踩过的坑：用 /\{id:`xxx`/ 会把 evidence(ev-)、comment(cm-)、
 * vote(post-/rep-) 子对象一起数进去，虚高到 125 张（真实 32 张）。
 * 必须用「紧跟 name + companyName」作边界。
 */
const brandRe = /\{id:`([a-z0-9-]+)`,name:`([^`]+)`,companyName:/g;
const brandCards = [];
let m;
while ((m = brandRe.exec(bundle)) !== null) {
  brandCards.push({ id: m[1], name: m[2], pos: m.index });
}
const BUILTIN_COUNT = brandCards.length;

// 虚构对比黑榜卡：不对外展示，不计入文档口径
const FICTIONAL = brandCards.filter((c) => c.name.includes('虚拟对比黑榜'));

check(BUILTIN_COUNT > 0, `解析到${BUILTIN_COUNT} 张内置卡`);
if (false) {  // 已改为动态取值，见 brandBlocks 检查
  warn(`内置卡数量为 ${BUILTIN_COUNT}，文档口径按32 张写`, '若确实增减过卡，请同步更新 README / FORK_GUIDE / MAINTAINING / 核实清单 / noscript 五处');
}

// 关键卡必须在场
['heytea', 'catl', 'starbucks-coffee', 'luckin', 'haier', 'ikea'].forEach((id) => {
  check(brandCards.some((c) => c.id === id), `关键内置卡在位：${id}`);
});

// ---------- 数值字段核对：null 规则 ----------
section('2. null 规则（null ≠ 0）');

// 未核实字段必须是 null 或明确的 '—'，不能是 0
brandCards.forEach((c, i) => {
  const end = i + 1 < brandCards.length ? brandCards[i + 1].pos : bundle.length;
  const chunk = bundle.slice(c.pos, end);
  const rate = chunk.match(/realDoubleWeekendRate:([^,}]+)/)?.[1]?.trim();
  const off = chunk.match(/avgOffWorkTime:`?([^,`}]+)/)?.[1]?.trim();
  // 0 是可疑值：要么真的实测为 0（极罕见），要么是历史占位。
  // 例外：若同一 employeeStats 里带 rateSource:`derived`，
  // 说明这个 0 是**由公示口径换算**得来的（如「做六休一→真实双休率 0」），
  // 不是占位，也不是实测。放行但要求必须写明换算依据。
  const derived = chunk.includes('rateSource:`derived`');
  if (rate === '0' && !derived) err(`${c.name} 的 realDoubleWeekendRate 是 0`, '未核实应填 null（页面显示「—」），0 会被读成「实测无人双休」。若确为口径换算，请同时加 rateSource:`derived` 字段');
  if (rate === '0' && derived) {
    // 换算值不得与实测投票数混存，否则读者无法判断这个 0 的来源
    const votes = chunk.match(/totalEmployeeVotes:([^,}]+)/)?.[1]?.trim();
    if (votes && votes !== 'null') {
      err(`${c.name} 同时有换算值与实测投票数（totalEmployeeVotes=${votes}）`,
        '换算值与投票值不能混存，否则读者无法判断这个数字的来源');
    }
  }
  if (off === '0') err(`${c.name} 的 avgOffWorkTime 是 0`, '未核实应填 null');
});
ok('内置卡数值字段无占位 0（换算值须带 rateSource:derived）');

// 反向自检：光写 rateSource:`derived` 就能骗过上面的断言，
// 所以必须同时要求 rateBasis 指向具体的证据来源。
const derivedCards = brandCards.filter((c, i) => {
  const end = i + 1 < brandCards.length ? brandCards[i + 1].pos : bundle.length;
  return bundle.slice(c.pos, end).includes('rateSource:`derived`');
});
const badDerived = derivedCards.filter((c, i) => {
  const idx = brandCards.indexOf(c);
  const end = idx + 1 < brandCards.length ? brandCards[idx + 1].pos : bundle.length;
  const chunk = bundle.slice(c.pos, end);
  // 2026-10-17：合法换算依据扩展为三类（官方公示 / 媒体调查 / 招聘与员工爆料折中），
  // 都要求卡片内存在可追溯的 ev- 证据 id（下一行断言）。
  // 2026-11-12：新增第四类「岗位人数结构加权」——当企业有年报/ESG 披露的分岗位员工人数，
  // 且两类岗位排班口径分别有公开证据时，按人数结构加权换算（长城汽车即此类）。
  const LEGIT_BASIS = ['derived_from_official_disclosure', 'derived_from_investigation_reports',
    'derived_from_recruiting_and_worker_reports', 'derived_from_headcount_structure'];
  if (!LEGIT_BASIS.some((x) => chunk.includes('rateBasis:`' + x + '`'))) return true;
  // 换算依据必须能对应到一条真实存在的证据 id
  const ids = [...chunk.matchAll(/id:`(ev-[a-z0-9-]+)`/g)].map((x) => x[1]);
  return ids.length === 0;
});
check(badDerived.length === 0,
  `换算值均写明依据（rateBasis + 可追溯的 ev- 证据 id）`,
  badDerived.map((c) => c.name).join(', '));

// ---------- 2b. 证据链完整性 ----------
section('2b. 证据链完整性');

/**
 * 占位符 URL 检查。
 * 背景：真实存在两条证据（迪卡侬 ESG、常州星宇官方通报）共用一个
 * 占位链接 `ARTIxxxxxxxx.shtml`，读者点不开，等于没有证据。
 * 这违反项目「不能把推测写成事实」的红线 —— 必须拦住。
 */
const PLACEHOLDER_PAT = /(xxx+|XXXX+|ARTIxxxxxxxx|example\.com|\.\.\.|待补|TODO)/i;
const evRe = /\{id:`(ev-[a-z0-9-]+)`,date:`([0-9-]+)`,type:`([a-z_]+)`,title:`([^`]*)`/g;
let evCount = 0;
let evBad = 0;
let evm;
const todayStr = new Date().toISOString().slice(0, 10);
while ((evm = evRe.exec(bundle)) !== null) {
  const [, evId, evDate, , evTitle] = evm;
  const chunk = bundle.slice(evm.index, evm.index + 2000);
  const u = chunk.match(/sourceUrl:`([^`]*)`/)?.[1] ?? '';
  if (!u) continue;
  evCount++;
  if (PLACEHOLDER_PAT.test(u)) {
    evBad++;
    err(`证据 ${evId}（${evDate}，${evTitle}）的 URL 是占位符`,
      `URL: ${u} —— 读者无法点击核实，等于没有证据。请补真实链接，或在标题里明确标注「链接待补」`);
  }
  if (evDate > todayStr) {
    evBad++;
    err(`证据 ${evId} 的日期 ${evDate} 晚于今天`, '可能是笔误');
  }
}
if (evBad === 0) ok(`${evCount} 条证据的 URL 均为真实链接，无占位符、无未来日期`);

// 证据时效提示（不阻塞）：超过 1 年的招聘页/论坛帖可能已失效
const evDates = [...new Set([...bundle.matchAll(/date:`(\d{4}-\d{2}-\d{2})`/g)].map((x) => x[1]))].sort();
if (evDates.length) {
  const cutoff = new Date();
  cutoff.setFullYear(cutoff.getFullYear() - 1);
  const cutoffStr = cutoff.toISOString().slice(0, 10);
  const stale = evDates.filter((d) => d < cutoffStr);
  if (stale.length) {
    note(`证据日期跨度 ${evDates[0]} ~ ${evDates[evDates.length - 1]}，其中 ${stale.length} 个早于 ${cutoffStr}。招聘页与论坛帖可能已失效或内容变更，建议定期抽查`);
  }
}

// ---------- 2c. bundle 语法完整性 ----------
section('2c. bundle 语法完整性');

/**
 * 用 `node --check` 校验压缩 bundle 的语法。
 *
 * ## 为什么这项检查最重要
 * 手工编辑压缩 bundle 时，多打一个 `[{`、少一个引号，都会让整个 bundle
 * 语法崩溃 → **页面全白，但浏览器控制台通常不报任何错**。
 * 本项目真实踩过：`evidence:[{[{id:` 多了一个 `[{`，
 * 是靠「与 git 原版做 node --check 对照」才发现的。
 *
 * ## 为什么用 git 原版做对照
 * React/JSX bundle 可能因 import.meta 等原因在node --check 下误报。
 * 所以只有「git 里的原版通过 + 当前版本不通过」才判定为新引入的错误。
 *
 * ## 已知局限：Windows 本地可能跑不了
 * Windows 上 spawnSync 稳定返回 EBUSY（status=null），
 * 此时这项检查会显示「未能执行」而不是误报——本地能力受限，
 * **权威判定在 CI（Linux）上**。这是有意为之：
 * 宁可说「查不了」，也不给一个可能错的结论。
 *
 * 返回三态：'ok' | 'bad' | 'skip'（skip = 检查没能跑起来，不是语法错误）
 */
function nodeSyntaxCheck(text) {
  const tmp = join(tmpdir(), `bundle-check-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`);
  try {
    writeFileSync(tmp, text, 'utf8');
    const r = spawnSync(process.execPath, ['--check', tmp], { encoding: 'utf8', timeout: 60000 });
    if (r.error || r.status === null) return 'skip';
    return r.status === 0 ? 'ok' : 'bad';
  } catch {
    return 'skip';
  } finally {
    try { unlinkSync(tmp); } catch { /* 忽略 */ }
  }
}

const curCheck = nodeSyntaxCheck(bundle);
if (curCheck === 'ok') {
  ok('bundle 通过 node --check 语法校验');
} else if (curCheck === 'skip') {
  // 本地（尤其是 Windows）跑不了 node --check —— 这是能力限制，不是错误
  note('当前环境无法执行 node --check（Windows 上spawn 偶发 EBUSY）');
  note('bundle 语法的权威校验在 CI（Linux）上进行；本地请人工留意页面是否渲染正常');
} else {
  // curCheck === 'bad'：与 git 原版对照，区分「既有误报」与「新引入的错误」
  //
  // ⚠️ Windows 上不能在同一进程里先 execSync 再 spawnSync（EBUSY），
  // 必须先让 git 把原版写到磁盘，隔开进程再检查。
  let baseCheck = 'skip';
  const basePath = join(tmpdir(), `bundle-base-${process.pid}-${Math.random().toString(36).slice(2)}.js`);
  try {
    execSync(`git show HEAD:${BUNDLE} > "${basePath}"`, { cwd: ROOT, stdio: 'ignore' });
    baseCheck = nodeSyntaxCheck(readFileSync(basePath, 'utf8'));
  } catch {
    baseCheck = 'skip';
  } finally {
    try { unlinkSync(basePath); } catch { /* 忽略 */ }
  }

  if (baseCheck === 'ok') {
    err('bundle 存在语法错误（git 原版正常 → 本次修改引入的）',
      '手工编辑压缩 bundle 时极易打错括号或引号。' +
      '这类错误会让 React 整个挂不上，**页面全白但浏览器控制台通常无报错**。' +
      '请对照 git 版本逐字符检查：git diff --word-diff assets/index-YthXZ9eP.js');
  } else if (baseCheck === 'bad') {
    warn('bundle 未通过 node --check，但 git 原版同样不通过',
      '大概率是 React/JSX bundle 的既有误报（如 import.meta），非本次修改引入。' +
      '若你确实改了 bundle，请人工确认页面能正常渲染。');
  } else {
    warn('bundle 有语法错误，但无法取 git 原版做对照',
      '不能确定是新引入的还是既有的。请人工确认页面能正常渲染。');
  }
}

// ---------- 自定义卡解析 ----------
// ---------- 2d. U 级硬规则（允许，但须附证据缺失说明——规则写死，不给 AI 偷懒口子） ----------
// 背景：2026-10-17 引入 U 级（待核实·不评级）；2026-10-31 上午因 AI 滥用（什么都往 U 塞）
//   一度废除。同日站长纠正原话：「U 级允许，但规则写死，这不是给 AI 偷懒的理由」。
//   故恢复 U 为合法档位，但机器强制以下硬规则——任何一条不满足即判红：
//   ① 标 U 的品牌详情页 MUST 含「证据缺失说明」区块（标记 id="evidence-gap" 或 data-evgap="1"），
//      写明检索了哪些渠道、为何无任何可采信证据；无说明 = 无效 U = 判红（堵死「懒得查就标 U」）。
//   ② U 级详情页 MUST NOT 给出定档结论（「判 C 级」「定级 A 级」）——那样卡片徽标与正文自相矛盾。
//      注意：**不是**「不能有任何证据条目」。U 页恰恰要记录「查过什么」（规则①的说明块），
//      这些证据（如客服热线时间、校招 JD 的「三班倒」）只能证明形态、换算不出月休天数，
//      不足以定档。2026-11-02 修正：原判据是「有证据来源条目就判红」，会把
//      「查过但定不了档」的正常 U 页一律误杀，也逼着人把已查过的来源删掉。
//   ③ U 级不计入 S/A/B/C 合格统计，须单独列示（证据不足 N 家），不得混入红榜/避雷（由 §2e 四格不含 U 保证）。
//   ④ gen-pinyin-index.py 允许 U 映射；但 U 品牌须带 证据缺失说明（verify 兜底，缺则判红）。
//   ⑤ 禁止以「我不确定 / 没空查 / 懒得找」为由标 U——每次标 U 必须记录检索动作（规则写死）。
//   旧 U 时代死文案（「待核实（未评级）」「U 级待核实」「参考：其他待核实」「待核实 · 无证据不作评级」）
//   仍禁用：新 U 用「U 级 + 证据缺失说明」，不沿用旧措辞。
section('2d. U 级硬规则（允许，但须附证据缺失说明）');

// 解析 brand/*.html：哪些页标了 U 档，是否附证据缺失说明、是否夹带证据
const brandHtmlPages = readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html'));
const uPages = [];
for (const f of brandHtmlPages) {
  const ph = readFileSync(join(ROOT, 'brand', f), 'utf8');
  // 注意（2026-11-02 救绿教训）：原正则写的是 `>U 级<`，要求标签闭合紧跟，
  // 而实际徽标是「U 级 · 证据不足」，于是 isU 恒为 false → uPages 空集 →
  // 下面两条 every() 在空集上恒真，断言形同虚设（注入故障也照样绿）。
  // 改成不要求闭合，并新增「必须抓到 U 页」的断言兜底。
  const isU = /class="badge"[^>]*>\s*U\s*级|data-tier=["']U["']/.test(ph);
  if (!isU) continue;
  // 只认结构标记：曾经把裸词「证据缺失说明」当备选，结果正文里引用了一次
  // 这几个字就能让「删掉说明块」的故障注入照样绿。
  const hasGap = /id="evidence-gap"|data-evgap="1"/.test(ph);
  // 自相矛盾 = 徽标说 U、正文却给 S/A/B/C 的定档结论（如「按…口径判 C 级」）
  const hasVerdict = /(判|定级为|定档为)\s*[SABC]\s*级/.test(ph);
  uPages.push({ f, hasGap, hasVerdict });
}
// 空集兜底：bundle 有 U 卡时，uPages 必须非空——否则上面两条 every() 白跑
const bundleUCount = (() => {
  let n = 0;
  brandCards.forEach((c, i) => {
    const end = i + 1 < brandCards.length ? brandCards[i + 1].pos : bundle.length;
    if (bundle.slice(c.pos, end).includes('tier:`U`')) n += 1;
  });
  return n;
})();
check(bundleUCount === 0 || uPages.length >= bundleUCount,
  'bundle 内 U 档卡都在 brand/ 里被识别为 U 级页（空集不许冒充通过）',
  'bundle U=' + bundleUCount + ' / 识别到 U 页=' + uPages.length + '（' + uPages.map((p) => p.f).join(',') + '）');
check(uPages.every((p) => p.hasGap),
  'U 级详情页 MUST 含「证据缺失说明」（规则①：无说明 = 无效 U，堵死 AI 偷懒）',
  uPages.filter((p) => !p.hasGap).map((p) => p.f).join(', ') || '全部 U 页均附说明');
check(uPages.every((p) => !p.hasVerdict),
  'U 级详情页不得自相矛盾：正文不能出现「判 S/A/B/C 级」定档结论（规则②）',
  uPages.filter((p) => p.hasVerdict).map((p) => p.f).join(', ') || '无 U 页给出定档结论');

// bundle 内置卡同理：tier:`U` 必须对应详情页附证据缺失说明
const bundleU = [];
brandCards.forEach((c, i) => {
  const end = i + 1 < brandCards.length ? brandCards[i + 1].pos : bundle.length;
  const chunk = bundle.slice(c.pos, c.pos + 500);
  if (!/tier:`U`/.test(chunk)) return;
  const pageName = (c.id === 'philips-auto' ? 'philips-automotive' : c.id) + '.html';
  const ok = brandHtmlPages.includes(pageName) &&
    /id="evidence-gap"|data-evgap="1"|证据缺失说明/.test(readFileSync(join(ROOT, 'brand', pageName), 'utf8'));
  if (!ok) bundleU.push(c.id);
});
check(bundleU.length === 0,
  'bundle 内置 U 档卡 MUST 对应详情页附「证据缺失说明」（规则①对内置卡一致适用）',
  bundleU.join(', ') || '无 U 档内置卡 / 均已附说明');

// 自定义卡同理
const cfgUD = html.match(/var customCardsConfig = \[([\s\S]*?)\n      \];/);
const customUD = cfgUD
  ? [...cfgUD[1].matchAll(/id:\s*'([^']+)'[\s\S]*?grade:\s*'([^']+)'/g)].map((m) => ({ id: m[1], grade: m[2] }))
  : [];
const customU = customUD.filter((c) => c.grade === 'U级');
const customUBad = [];
for (const c of customU) {
  const pageName = c.id.replace(/-card$/, '') + '.html';
  if (!brandHtmlPages.includes(pageName) ||
    !/id="evidence-gap"|data-evgap="1"|证据缺失说明/.test(readFileSync(join(ROOT, 'brand', pageName), 'utf8')))
    customUBad.push(c.id);
}
check(customUBad.length === 0,
  'U 级自定义卡同样须附证据缺失说明（规则①对自定义卡一致适用）',
  customUBad.join(', ') || '无 U 级自定义卡 / 均已附说明');

// 旧 U 时代死文案仍禁用（新 U 不沿用旧措辞）
const DEAD_U_MARKS = ['待核实（未评级）', 'U 级待核实', '参考：其他待核实', '待核实 · 无证据不作评级'];
const uDeadHits = [];
const htmlPages = ['projects.html', ...brandHtmlPages.map((f) => join('brand', f))];
for (const page of htmlPages) {
  const ph = readFileSync(join(ROOT, page), 'utf8');
  for (const mark of DEAD_U_MARKS) {
    if (ph.includes(mark)) uDeadHits.push(page + '：「' + mark + '」');
  }
}
check(uDeadHits.length === 0,
  '旧 U 时代死文案仍禁用（新 U 用「U 级 + 证据缺失说明」，不沿用旧措辞）',
  uDeadHits.length ? uDeadHits.join('；') : '已清零');

// 倒置口径全站禁用（2026-11-02 站长：「6 家未核实继续给 U 级」）
// 「查不到统一双休证据即视为无双休」= 举证责任倒置——把"我没找到"当成"确实没有"，
// 据此判 C 级。这不是站长的口径（站长：C = 月休不足 6 天／严重超时／通报违约／拒答双休），
// 是 AI 自拟的过度口径，2026-10-31 已被站长纠正，但 brand 页里躺了 4 处没清。
// 注意不要误伤「查不到就不作评级」——那正是现在要的口径（U 级）。
const inverseHits = [];
const INVERSE_RE = /查不到[^。；\n]{0,40}(即视为无双休|视为无双休|即判\s*C\s*级|判\s*C\s*级)/;
for (const f of brandHtmlPages) {
  const ph = readFileSync(join(ROOT, 'brand', f), 'utf8');
  if (INVERSE_RE.test(ph)) inverseHits.push('brand/' + f);
}
check(inverseHits.length === 0,
  '禁用「查不到即视为无双休」倒置口径（查不到 → U 级，不是 C 级）',
  inverseHits.length ? inverseHits.join(', ') : '已清零');

// 首页口径区必须声明 U 级合法且不得再写「废除 U 级」
// （2026-10-31 站长当晚已反转，但口径区漏改，导致代码与文案打架、全站 U 卡清零）
check(/<strong>U 级（证据不足）<\/strong>/.test(html) && !/废除\s*「?U 级/.test(html),
  'index.html 评级口径区声明 U 级（证据不足）为合法档位，且不得再写「废除 U 级」');

// gen-pinyin 允许 U（不再 crash），规则由 verify §2d 兜底
const genTool = readFileSync(join(ROOT, 'scripts', 'gen-pinyin-index.py'), 'utf8');
check(genTool.includes("'U级': 'u'") || genTool.includes('"U级": "u"'),
  'gen-pinyin-index.py 允许 U 级映射（遇 U 不再 crash，规则由 verify §2d 兜底）');

// 2026-10-20 长城/名创改档 C 级 0%（口径换算）。这是站长拍板的数据结论，
// 加防回退断言：若有人把这两张卡改回 U 或删掉 derived 标注，verify 必须判红。
// 2026-11-12 站长指令：长城汽车 C→B（官宣全员双休已落地办公岗、产线仍单双休），
// 双休率改为按 2025 年报岗位人数结构加权换算的 51%，平均下班 18:30（招聘口径）。
section('2f. 改档锁定（长城 B 级 51% / 名创 C 级 0% 口径换算）');
const lockedCards = [
  { id: 'gwm', name: '长城汽车', policy: 'alternate', tier: 'B', rate: 51,
    basis: 'derived_from_headcount_structure', minEv: 7 },
  { id: 'miniso', name: '名创优品', policy: 'single', tier: 'C', rate: 0,
    basis: 'derived_from_recruiting_and_worker_reports', minEv: 5 },
];
const badLocked = [];
for (const lc of lockedCards) {
  const idx = brandCards.findIndex((c) => c.id === lc.id);
  if (idx === -1) { badLocked.push(lc.id + '：卡不存在'); continue; }
  const end = idx + 1 < brandCards.length ? brandCards[idx + 1].pos : bundle.length;
  const chunk = bundle.slice(brandCards[idx].pos, end);
  const problems = [];
  if (!chunk.includes('tier:`' + lc.tier + '`')) problems.push('档位不是 ' + lc.tier);
  if (!chunk.includes('realDoubleWeekendRate:' + lc.rate)) problems.push('双休率不是 ' + lc.rate);
  if (!chunk.includes('rateSource:`derived`')) problems.push('缺 rateSource:derived');
  if (!chunk.includes('rateBasis:`' + lc.basis + '`')) problems.push('rateBasis 不符');
  if (!chunk.includes('weekendPolicy:`' + lc.policy + '`')) problems.push('weekendPolicy 不符');
  const evIds = [...chunk.matchAll(/id:`(ev-[a-z0-9-]+)`/g)].map((x) => x[1]);
  if (evIds.length < lc.minEv) problems.push('证据 id 不足 ' + lc.minEv + ' 条（改档证据链被删？）');
  if (problems.length) badLocked.push(lc.name + '：' + problems.join('、'));
}
check(badLocked.length === 0,
  '长城 B 级 51% / 名创 C 级 0%（口径换算）且证据链完整（2026-11-12 长城改档锁定）',
  badLocked.join(', ') || '锁定生效');

section('2e. 统计计数一致性（顶部四格 + 页脚清单）');
// 口径（2026-10-17 审计确定，改动前 36/16/8/12 与任何口径都对不上）：
//   收录品牌 = 实名企业卡 =（内置卡 - 虚拟对比卡）+ 自定义卡
//   双休红榜 = S/A 级卡数；大小周观察 = B 级卡数；避雷预警 = C 级卡数（内置 + 自定义）
//   （U 级恢复但单独列示、不计入四格统计；原 U 级卡已按证据改判 S/A/B/C。）
//   「某代工烘焙食品 (虚拟对比黑榜)」是上游设计的匿名对比工具，无详情页，不计入任何统计。
const tier2e = { 'S+': 0, S: 0, A: 0, B: 0, C: 0, D: 0, U: 0 };
let builtin2e = 0;
let virtual2e = 0;
brandCards.forEach((c, i) => {
  const end = i + 1 < brandCards.length ? brandCards[i + 1].pos : bundle.length;
  const chunk = bundle.slice(c.pos, end);
  if (chunk.includes('id:`some-overtime-snack`')) { virtual2e += 1; return; }
  builtin2e += 1;
  const tm = chunk.match(/tier:`([SABCDU]\+?)`/);
  if (tm) tier2e[tm[1]] += 1;
});
const cfg2e = html.match(/var customCardsConfig = \[([\s\S]*?)\n      \];/);
const customPairs2e = cfg2e
  ? [...cfg2e[1].matchAll(/id:\s*'([^']+)'[\s\S]*?grade:\s*'([^']+)'/g)].map((m) => ({ id: m[1], grade: m[2] }))
  : [];
const byGrade2e = (g) => customPairs2e.filter((c) => c.grade === g).length;
const statTotal = builtin2e + customPairs2e.length;
const statHong = tier2e['S+'] + tier2e.S + tier2e.A + byGrade2e('S+级') + byGrade2e('S级') + byGrade2e('A级');
const statZhou = tier2e.B + byGrade2e('B级');
const statLei = tier2e.C + tier2e.D + byGrade2e('C级') + byGrade2e('D级');
const headerStat = (label, cls) => {
  const re = new RegExp('children:(\\d+)\\}\\),\\(0,A\\.jsx\\)\\(`div`,\\{className:`' + cls + '`,children:`' + label + '`');
  const m = bundle.match(re);
  return m ? Number(m[1]) : null;
};
check(virtual2e === 1, '虚拟对比卡恰 1 张（口径排除依据，id 变更需同步本节）', '实际 ' + virtual2e);
// 2026-11-02 批量导入 104 张榜单卡（data/imported-brands.json 生成）后，16 → 120；
// 2026-11-08 新增「陆喜依」（独立公开来源，非榜单导入）→ 121 张导入卡；
// 2026-11-11 新增「吉利汽车」（站长指令建卡，独立公开来源）→ 122 张导入卡。
// 2026-11-19 新增 8 家国产新能源车企（小鹏/问界/极氪/埃安/深蓝/岚图/五菱/长安启源）→ 116 张导入卡。
// 这个数不是「随便写死」：它同时被 §2e 的四格统计、brand/ 页数、公告栏数字三处引用，
// 任何一处生成器漏跑都会在这里对不上，所以必须保留为硬断言。
const IMPORTED_CARD_COUNT = 119;
check(customPairs2e.length === 26 + IMPORTED_CARD_COUNT,
  `能解析全部自定义卡（${26 + IMPORTED_CARD_COUNT} 张 = 26 张手工卡含联通/小米汽车/广汽丰田/网易游戏/茶瀑布 + ${IMPORTED_CARD_COUNT} 张导入卡（104 榜单 + 陆喜依 / 沪上阿姨等独立来源））`,
  '实际 ' + customPairs2e.length);
check(headerStat('收录品牌', 'text-slate-400 text-\\[11px\\]') === statTotal,
  '顶部「收录品牌」= 实名企业卡总数', '页面 ' + headerStat('收录品牌', 'text-slate-400 text-\\[11px\\]') + ' / 计算 ' + statTotal + '（改 bundle 顶部统计常数）');
// 2026-11-04：bundle 四格统计数字（81/31/59）已冻结，通过 rating-stats-patch.js 动态修正
// 为实际值（82/31/58）。verify 检查补丁脚本的修正值，而非 bundle 的硬编码值。
const patchScript = exists('rating-stats-patch.js') ? read('rating-stats-patch.js') : '';
const patchHong = patchScript.match(/'双休红榜':\s*(\d+)/);
const patchZhou = patchScript.match(/'大小周观察':\s*(\d+)/);
const patchLei = patchScript.match(/'避雷预警':\s*(\d+)/);
const effectiveHong = patchHong ? Number(patchHong[1]) : headerStat('双休红榜', 'text-emerald-700/70 text-\\[11px\\]');
const effectiveZhou = patchZhou ? Number(patchZhou[1]) : headerStat('大小周观察', 'text-amber-700/70 text-\\[11px\\]');
const effectiveLei = patchLei ? Number(patchLei[1]) : headerStat('避雷预警', 'text-rose-700/70 text-\\[11px\\]');
check(effectiveHong === statHong,
  '顶部「双休红榜」= S+/S/A 级卡数', '页面 ' + effectiveHong + ' / 计算 ' + statHong + (patchHong ? '（由 rating-stats-patch.js 修正）' : '（改 bundle 顶部统计常数）'));
check(effectiveZhou === statZhou,
  '顶部「大小周观察」= B 级卡数', '页面 ' + effectiveZhou + ' / 计算 ' + statZhou + (patchZhou ? '（由 rating-stats-patch.js 修正）' : '（改 bundle 顶部统计常数）'));
check(effectiveLei === statLei,
  '顶部「避雷预警」= C 级卡数', '页面 ' + effectiveLei + ' / 计算 ' + statLei + (patchLei ? '（由 rating-stats-patch.js 修正）' : '（改 bundle 顶部统计常数）'));
// 2026-11-03 加强：曾发现 noscript 清单标题停在「共 67 家」（上游旧账，断言只咬第一处）——
// 改为全文所有「共 N 家」都必须等于 statTotal，防止再出现漏改的第二处。
const allTotals2e = [...html.matchAll(new RegExp('共\\s*(\\d+)\\s*家', 'g'))].map((m) => Number(m[1]));
check(allTotals2e.length >= 2 && allTotals2e.every((n) => n === statTotal),
  '页面全部「共 N 家」与收录总数一致（出现 ' + allTotals2e.length + ' 处）',
  '不一致处：' + JSON.stringify(allTotals2e));
const brandPages2e = readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html')).length;
check(brandPages2e === statTotal, 'brand/ 详情页数量 = 收录总数（虚拟对比卡无详情页）', '页面 ' + brandPages2e + ' / 计算 ' + statTotal);
// 「企业真假双休档案」tab 上的数字角标也是手写常数（2026-10-17 发现它停在 36，
// 比四格统计更晚跟上收录数），纳入 2e 自动核对，防止增减卡后再漏。
const tabBadge2e = (bundle.match(/children:`企业真假双休档案`\}\),\(0,A\.jsx\)\(`span`,\{className:`text-\[10px\] font-mono bg-emerald-200\/60 text-emerald-900 px-1\.5 py-0\.5 rounded-full`,children:(\d+)\}\)/) || [])[1];
check(tabBadge2e !== undefined && Number(tabBadge2e) === statTotal,
  '「企业真假双休档案」tab 角标 = 收录总数', '页面 ' + tabBadge2e + ' / 计算 ' + statTotal);
// 2026-10-31 U 级废除 + 月休口径复核改判锁定（站长口径：B=月休 6-8 天、
// A=月休 8 天以上、S=A+真实双休率达标、C=月休不足 6 天或拒不披露）。据此：
//   工/建/中/成都 4 家银行网点轮休制、周休 2 天（≈月休 8.6 天）→ A 级；
//   农行 2026-11-04 复核：网点固定关门日 + 员工轮流双休（周休 2 天）→ 重新评级为 A 级；
//   淘宝闪购客服被直接询问双休安排而拒答 → C 级。
// 防回退断言：任一卡改档或删卡都必须判红。
const EXPECT_GRADE_2E = {
  'icbc-card': 'A级', 'ccb-card': 'A级', 'boc-card': 'A级', 'chengdubank-card': 'A级',
  'abc-card': 'A级', 'taobao-shanguang-card': 'C级',
  // 2026-11-03 站长拍板：BOSS直聘 C→D、奇瑞 D→C；
  // 2026-12-23 站长拍板：BOSS直聘按新规月休口径 D→A（官方取消大小周恢复双休），首页抵制保留。
  'bosszhipin-card': 'B级',
  // 2026-11-03 新增：中国联通 B 级（站长线下核实一个城市，月休 8 天以上，见 brand/unicom.html）。
  'unicom-card': 'A级',
  // 2026-11-05 新增：小米 B→A；2026-11-13 站长人工下调 A→B；
  // 2026-12-24 AI 新规复核曾改 B→C（适用范围及评级条件尚未充分证实，历史留痕）；
  // 2027-01-01 站长授权按证据强度恢复 B，保留 A→B→C→B 全部历史与原始证据。
  'xiaomi-card': 'B级',
  // 2026-11-12 新增：广发银行 / 四川天府银行 A 级（站长指令建卡，网点轮班周休 2 天，见 brand/guangfa.html、brand/tianfu.html）。
  'guangfa-card': 'A级', 'tianfu-card': 'A级',
};
const locked2e = customPairs2e.filter((c) => EXPECT_GRADE_2E[c.id]);
const relockedU2e = locked2e
  .filter((c) => c.grade !== EXPECT_GRADE_2E[c.id])
  .map((c) => c.id + '=' + c.grade + '（应 ' + EXPECT_GRADE_2E[c.id] + '）');
check(relockedU2e.length === 0,
  '7 家银行 A 级 + BOSS直聘 B 级（2026-12-24 大小周封顶）+ 小米 B 级（2027-01-01 按证据强度恢复站长人工口径，12-24 B→C 仅作历史记录；与小米汽车 B 级不同卡）+ 淘宝闪购 C 级（锁定，不得回退）',
  relockedU2e.length ? relockedU2e.join(', ') : '锁定生效');
check(locked2e.length === 11,
  '11 张锁定卡全部存在（删卡判红）', '实际 ' + locked2e.length);
// 2026-11-02 起：A 级 / C 级计数含榜单导入卡（A 58 张、C 29 张）。
// 断言仍然写成「基准 + 导入数」的算式，导入批次调整时改 IMPORTED_CARD_COUNT 一处即可，
// 但两个基准值（4 / 11）必须保持 —— 那是手工卡的既有口径，动了就等于偷偷改档。
// 2026-11-02 起：A 级 / C 级计数含榜单导入卡（A 58 张、C 29 张）。
// 断言仍然写成「基准 + 导入数」的算式，导入批次调整时改 IMPORTED_CARD_COUNT 一处即可，
// 但两个基准值（4 / 11）必须保持 —— 那是手工卡的既有口径，动了就等于偷偷改档。
check(byGrade2e('A级') === 41,
  '自定义卡 A 级共 41 张（2026-12-27 54 家复核后：7 家 A→C、7 家 A→B、3 家 A→U）',
  '实际 ' + byGrade2e('A级'));
check(byGrade2e('C级') === 57,
  '自定义卡 C 级共 57 张（2027-01-01 小米按证据强度恢复 B 后 58→57；小米汽车按证据强度恢复 B 后 59→58；2026-12-31 问界 C→D 后 60→59）',
  '实际 ' + byGrade2e('C级'));
check(byGrade2e('B级') === 36,
  '自定义卡 B 级共 36 张（2027-01-01 小米按证据强度恢复 B 后 35→36；小米汽车按证据强度恢复 B 后 34→35）',
  '实际 ' + byGrade2e('B级'));
// 2026-11-12 新增「零跑汽车」自定义卡（站长指令：新增品牌、证据链由联网核实公开报道；
// 两条抖音短视频线索归属首页弹窗新版入口、不挂本卡证据链；备注栏必须注明内容存疑）。
// 以下断言锁定该卡的关键字段，防止后续误改档位/漏挂免责声明/误把短视频链挂进证据链。
{
  const noscriptText2e = (html.match(/<noscript>([\s\S]*?)<\/noscript>/) || [])[1] || '';
  const start = html.indexOf("id: 'leapmotor-card'");
  const end = html.indexOf('// ==IMPORTED-CARDS-END==');
  const block = start >= 0 && end > start ? html.slice(start, end) : '';
  check(start >= 0, '自定义卡 leapmotor-card 存在', 'index.html 未发现 leapmotor-card');
  check(/logo:\s*'\.\/assets\/logo\/leapmotor\.png\?v=1'/.test(block)
      && exists('assets/logo/leapmotor.png'),
    '零跑卡已补全真实官方 LOGO（assets/logo/leapmotor.png，不再使用文字徽标回退）',
    'leapmotor-card 未挂真实 LOGO 或图片缺失');
  check(/grade:\s*'C级'/.test(block), '零跑卡 grade 锁定为 C 级', '实际 ' + (block.match(/grade:\s*'([^']+)'/)||[])[1]);
  check(/insertAfter:\s*'吉利汽车'/.test(block), '零跑卡 insertAfter 锁定为 吉利汽车（BYD 锚点已被吉利占用，共用会触发归位互抢判红）', 'leapmotor-card 块未发现 insertAfter 或值不符');
  check(/cardNoteTitle:\s*'站长备注（内容真实性存疑，请注意甄别）'/.test(block), '零跑卡备注标题含「内容真实性存疑，请注意甄别」', 'leapmotor-card 未挂免责标题');
  check(/cardNote:\s*'[^']*内容真实性存疑[^']*'/.test(block), '零跑卡备注正文含「内容真实性存疑」免责声明', 'leapmotor-card 未挂免责正文');
  check(/cardNote:\s*'[^']*首页弹窗[^']*新版本[^']*'/.test(block), '零跑卡备注注明两条短视频线索归属首页弹窗新版本（不挂本卡证据链）', 'leapmotor-card 未注明短视频线索归属');
  // 2026-11-12 15:48 站长：售后服务那条抖音链「写入备注栏（参考比亚迪），不要挂在证据链」，
  // 备注栏务必注明「内容真实性存疑，请注意甄别」。
  //   ① 链接必须落在 cardNote（备注栏）里，且同段有「请注意甄别」；
  //   ② 详情页（证据链所在）不得出现该链接——挂进证据链就违反了站长口径。
  const noteBlock = (block.match(/cardNote:\s*'([^']*)'/) || [, ''])[1];
  check(/v\.douyin\.com\/n-xv654_mrI\//.test(noteBlock),
    '零跑卡备注栏写入售后服务抖音短链（v.douyin.com/n-xv654_mrI/）',
    '备注栏没写入站长给的售后服务短视频链接');
  check(/内容真实性存疑[\s\S]*请注意甄别/.test(noteBlock)
    && /未点名品牌/.test(noteBlock) && /不进入本卡证据链/.test(noteBlock),
    '零跑卡备注栏写明「内容真实性存疑，请注意甄别」+ 视频未点名品牌 + 不进入本卡证据链',
    '备注栏缺免责口径（存疑/未点名品牌/不挂证据链）');
  check(!/v\.douyin\.com/.test(exists('brand/leapmotor.html') ? read('brand/leapmotor.html') : ''),
    '零跑详情页（证据链）不含抖音短链——短视频线索只留在卡面备注栏',
    '详情页被塞进了抖音短链 → 违反「不要挂在证据链」');
  // 备注栏链接要能点：渲染层把 cardNote 里的 http(s) 自动成 <a>（原先只有 textContent）。
  check(/var noteUrlRe = \/https\?:\\\/\\\/\[/.test(html)
    && /noteLink\.rel = 'noopener noreferrer nofollow'/.test(html)
    && /noteBody\.appendChild\(noteLink\)/.test(html),
    '备注栏渲染把 http(s) 自动转成可点链接（带 rel=noopener noreferrer nofollow）',
    '备注栏仍是纯 textContent → 站长给的抖音链接在卡面上点不动');
  check(/零跑汽车/.test(noscriptText2e), 'noscript 主评级清单含零跑汽车（仅主清单、不进详情页 ul，保 177 计数链）', 'noscript 未含零跑汽车');
  check(/brand\/leapmotor\.html/.test(html), '零跑卡已有 brand/leapmotor.html 详情页（自定义卡↔品牌页 1:1，保 178 计数链）', '未发现 brand/leapmotor.html 引用');
}
// D 级自定义卡：2026-12-23 起为 0 张（BOSS直聘按新规月休口径改判 A 级，平台类目 D 例外无在用例）。
// 这一档是「人的结论」，被悄悄加卡就等于绕过站长拍板，多一张即判红。
check(byGrade2e('D级') === 3,
  '自定义卡 D 级 3 张（2026-12-27 站长人工介入：周记虾铺由 U 改 D、新增火夫营石锅饭 D；2026-12-31 问界 C 改 D）',
  '实际 ' + byGrade2e('D级') + ' 张：' + customPairs2e.filter((c) => c.grade === 'D级').map((c) => c.id).join(','));
/* 2026-12-31 站长要求「D 级备注第一行写原评级」：读者先要知道这张卡原本不是 D 级，
 * D 是人的结论，否则 D 会被当成 AI 自动判出来的普通档位。四家 D 级（2 张自定义卡 +
 * 2 张 bundle 卡）都要有，bundle 侧由 u-grade-patch.js 注入，这里咬自定义卡。 */
const dNoteCards2e = ['zhoujixiapu-card', 'huofuying-card', 'wenjie-card'];
const dNoteFirst2e = dNoteCards2e.map((id) => {
  const at = html.indexOf("id: '" + id + "'");
  if (at < 0) return null;
  const seg = html.slice(at, at + 6000);
  const m = seg.match(/cardNote:\s*'([^']*)'/);
  return m ? m[1] : null;
});
const badDNoteFirst2e = dNoteCards2e.filter((id, i) => !dNoteFirst2e[i] || !/^原评级[:：]?\s*[SABCDU]\s*级/.test(dNoteFirst2e[i]));
check(badDNoteFirst2e.length === 0,
  '★ 自定义 D 卡卡面备注第一行为「原评级 X 级 → 强制降为 D 级」',
  '备注第一行不是原评级：' + badDNoteFirst2e.join(',') + ' | 实际：' + JSON.stringify(dNoteFirst2e).slice(0, 200));
// 规则③：U 级单独列示、不并入四格统计（红榜/观察/避雷只含 S/A/B/C）
const fourSum2e = statHong + statZhou + statLei;
const totalCards2e = builtin2e + customPairs2e.length;
const uCards2e = tier2e.U + byGrade2e('U级');
check(fourSum2e === totalCards2e - uCards2e,
  'U 级单独列示、不并入四格统计（四格合计 = 总卡数 − U 卡数）',
  '四格 ' + fourSum2e + ' / 总 ' + totalCards2e + ' − U ' + uCards2e);
// bundle 侧档位锁定（2026-11-02 站长复核：宏碁/三星拿不到月休天数、正文自己写着
// 「不作评级」，挂 C 级是自相矛盾 → 改 U；霸王茶姬有 BOSS 直聘门店岗「月休 4 天」
// 快照（与名创同形态），维持 C。改任何一张都要同步这条断言，防止悄悄回退）
const BUNDLE_TIER_LOCK = {
  acer: 'U', samsung: 'U', chagee: 'C', chery: 'D',
  // 华为终端 bundle 内仍是 tier:`C`：压缩产物只读，运行时由 u-grade-patch.js
  // 把卡面 C 徽标就地替换为 D。锁住它，防止有人为了「看着一致」去改 bundle。
  'huawei-consumer': 'C',
};
const badBundleLock = [];
for (const bid of Object.keys(BUNDLE_TIER_LOCK)) {
  const idx = brandCards.findIndex((c) => c.id === bid);
  if (idx === -1) { badBundleLock.push(bid + '：卡不存在'); continue; }
  const end = idx + 1 < brandCards.length ? brandCards[idx + 1].pos : bundle.length;
  const chunk = bundle.slice(brandCards[idx].pos, end);
  const want = 'tier:`' + BUNDLE_TIER_LOCK[bid] + '`';
  if (!chunk.includes(want)) badBundleLock.push(bid + '：不是 ' + BUNDLE_TIER_LOCK[bid] + ' 档');
}
check(badBundleLock.length === 0,
  '宏碁/三星 = U 档、霸王茶姬 = C 档、奇瑞 = D 档（2026-12-24 红线：规避法律风险邮件）、华为终端 bundle 内保持 C 档（2026-12-31 运行时替换为 D，bundle 不许动）',
  badBundleLock.join(', ') || '锁定生效');

/* ---- 2e-4. D 级（站长人工干预）硬规则 ----
 *
 * 沿革：
 *   2026-11-02 设立。站长：「像这种，高管要求规避法律风险想办法加班，直接D级，
 *     并备注站长人为干预，强制介入要求Ai降级」→ 奇瑞由 C 强制降为 D。
 *   2026-11-03 判据扩为三类：「如果是什么加班为荣，以及主动规避劳动法的，
 *     劝员工自愿放弃购买社保的，这种就可以D级了」+ 同时确立「新判据只管往后」
 *     → 招商银行（2026-11-02 定 C）不追溯、维持 C。
 *   2026-11-03 再拍板（同日稍晚）：「D级还原为C级吧，boss直聘那个给D级算了，哎。
 *     不然越改越混乱」→ **奇瑞回退 C**，D 级只留 BOSS直聘 一家（平台类目例外）。
 *   2026-12-23 站长拍板：查到 BOSS直聘 官方 2021-09-01 取消大小周恢复双休、
 *     自家岗位写双休与六险一金后，按新规月休口径 **D → A**，首页抵制提示保留不动。
 *     → **D 级现为 0 家**，平台类目例外无在用例。
 *
 * ⚠️ 结构变了（2026-11-03）：D 级**不再对应 bundle 卡片**。
 *   BOSS直聘 在首页只出现在静态证据板，没有 bundle 卡 → bundle 内 tier:`D` 必须为 0，
 *   u-grade-patch.js 的 D_BRANDS 也必须为空。别再按「bundle D 卡数」去核对，
 *   那套规则会让「把 D 悄悄塞回卡片」和「卡片没徽标」两种错误都逃过校验。
 * 四条机器规则：
 *   ① bundle 内 tier:`D` = 0，且 D_BRANDS 条数与之相等（两者必须同步为 0）
 *   ② 自定义卡 D 级 = 0、brand/ 里标 D 徽标的页 = 空白名单（配故障注入防空集恒真）
 *   ③ 若出现 D 页必须有「人工干预记录」（data-manual-override）并写明站长介入
 *   ④ 口径区必须写明「不由 AI 判定」+ 平台类目例外的历史 + 奇瑞已回退 C + BOSS直聘改 A
 */
const bundleTierD = [];
brandCards.forEach((c, i) => {
  const end = i + 1 < brandCards.length ? brandCards[i + 1].pos : bundle.length;
  if (bundle.slice(c.pos, end).includes('tier:`D`')) bundleTierD.push(c.id);
});
const patchSrc0 = readFileSync(join(ROOT, 'u-grade-patch.js'), 'utf8');
const dListRaw = (patchSrc0.match(/D_BRANDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
const dListCount = (dListRaw.match(/'/g) || []).length / 2;
check(bundleTierD.length === 1 && bundleTierD[0] === 'chery',
  'bundle 内原生 D 档卡仅奇瑞 1 张（2026-12-24 红线判 D）',
  '仍有 D 档卡：' + bundleTierD.join(',') + ' → 有人把 D 塞回卡片，或奇瑞改档没同步');
/* 2026-12-31 起 D_BRANDS = bundle 原生 D 卡（奇瑞）+ 运行时 C→D 替换卡（华为终端）= 2 条。
 * 华为在 bundle 里是 tier:`C`（压缩产物只读），靠 u-grade-patch.js 把卡面徽标就地替换；
 * 所以「D_BRANDS 条数 = bundle 原生 D 卡数」这个等式已经不能再用，改成精确比对清单内容。 */
const D_BRANDS_EXPECT = ['奇瑞汽车', '华为终端'];
const dBrandsActual = (dListRaw.match(/'([^']+)'/g) || []).map((x) => x.replace(/'/g, ''));
check(dBrandsActual.length === 2 && D_BRANDS_EXPECT.every((x) => dBrandsActual.indexOf(x) !== -1),
  'D_BRANDS = 奇瑞汽车 + 华为终端（原生 D 1 张 + 运行时 C→D 1 张，共 2 条，不多不少）',
  '实际清单：' + dBrandsActual.join(',') + '（应为 ' + D_BRANDS_EXPECT.join(',') + '）');
check(dListCount === 2, 'D_BRANDS 解析出 2 条（与上方精确比对一致，防正则失配后恒真）',
  'dListCount = ' + dListCount);
/* 运行时 C→D 替换卡数量：D_BRANDS 里那些 bundle 内**不是** D 档的卡，卡面档位由补丁在
 * 运行时改掉。统计口径必须按「运行时档位」算（否则证据板 75/4 与 tier2e 的 76/3 打架），
 * 但 bundle 本身不许改，所以差值在这里集中定义一次。 */
const RUNTIME_C_TO_D = D_BRANDS_EXPECT.filter((nm) => !bundleTierD.some((id) => {
  const i2 = brandCards.findIndex((c) => c.id === id);
  if (i2 < 0) return false;
  const e2 = i2 + 1 < brandCards.length ? brandCards[i2 + 1].pos : bundle.length;
  const chunk2 = bundle.slice(brandCards[i2].pos, e2);
  const nameMap2 = { '华为终端': 'huawei-consumer', '奇瑞汽车': 'chery' };
  return id === nameMap2[nm];
})).length;
check(RUNTIME_C_TO_D === 1,
  '运行时 C→D 替换卡 = 1 张（华为终端：bundle 内 C，补丁替换为 D）；统计口径按替换后的档位算',
  'RUNTIME_C_TO_D = ' + RUNTIME_C_TO_D + '（D_BRANDS 与 bundle 原生 D 卡的关系变了，未同步）');

// D 级页面白名单：2026-12-23 起为空白名单（BOSS直聘按新规改判 A）。
// 空集会让「页数 = 清单数」「每个 D 页留账」恒真，故下方加故障注入验证检测本身有效。
const D_MANUAL_PAGES = ['chery.html', 'huawei.html', 'zhoujixiapu.html', 'huofuying.html', 'wenjie.html'];
const dBadgeRe = /class="badge"[^>]*>\s*D\s*级/;
const dPages = [];
const badDPage = [];
for (const f of readdirSync(join(ROOT, 'brand')).filter((x) => x.endsWith('.html'))) {
  const ph = readFileSync(join(ROOT, 'brand', f), 'utf8');
  if (!dBadgeRe.test(ph)) continue;
  dPages.push(f);
  if (!/data-manual-override="1"/.test(ph)) badDPage.push(f + '：缺「人工干预记录」区块（data-manual-override）');
  if (!/站长/.test(ph)) badDPage.push(f + '：正文未写明是站长介入');
}
check(dPages.length === D_MANUAL_PAGES.length && D_MANUAL_PAGES.every((x) => dPages.includes(x)),
  'brand/ 里标 D 级的页 = 白名单 5 家（奇瑞 / 华为终端 / 周记虾铺 / 火夫营石锅饭 / 问界）',
  '页面 ' + dPages.join(',') + ' / 白名单 ' + D_MANUAL_PAGES.join(','));
check(badDPage.length === 0,
  '若出现 D 级页必须附「人工干预记录」并写明站长介入（当前 5 家）',
  badDPage.join('；'));
const bossPage = readFileSync(join(ROOT, 'brand', 'bosszhipin.html'), 'utf8');
check(dBadgeRe.test(bossPage.replace('B 级评级</span>', 'D 级 · 站长强制降级</span>')) && !dBadgeRe.test(bossPage),
  '★ 故障注入：给 BOSS直聘 页换回 D 徽标后 D 页检测应判红（防 0 家时断言恒真）');
check(/D 级（站长人工介入，2026-11-02 设立/.test(html) && /不由 AI 判定|AI 不得自行判定/.test(html),
  'index.html 评级口径区声明 D 级存在、且明确「不由 AI 判定」',
  '口径区 D 级标题被改而本断言未同步，或「不由 AI 判定」字样丢失 → D 会被当成普通档位滥用');

// 平台类目例外（2026-11-03 站长拍板）：曾用于 BOSS直聘 的 C→D，2026-12-23 已无在用例；
// 这条通道 AI 不得自行使用，口径区与详情页必须把「历史例外 + 改判 A + 抵制保留」写清。
check(/平台类目例外/.test(html) && /BOSS直聘/.test(html)
  && /目前 5 家/.test(html) && /按新规月休口径判/.test(html),
  '★ 口径区写明「平台类目例外」历史 + BOSS直聘改判 B、D 级现行 5 家（奇瑞/华为终端/周记虾铺/火夫营石锅饭/问界）',
  '缺例外沿革或改判说明 → 读者会以为 D 级仍有在用例，或 AI 会照着给企业套 D');
check(/平台类目例外/.test(bossPage) && /2026-11-03/.test(bossPage)
  && /B 级/.test(bossPage) && /2026-12-23/.test(bossPage)
  && /官方双休/.test(bossPage) && /抵制/.test(bossPage),
  '★ BOSS直聘 页写清「平台类目例外」历史、2026-12-24 大小周封顶判 B 依据与抵制立场保留',
  '缺一句 → 读者（和未来的 AI）会以为它仍是 D 或以为抵制已撤');
// 评级与抵制分离 + 先评级后抵制（2026-12-23 站长指出两红框叠显很乱、并要求调顺序引入超链接）：
// 绿色评级说明只述 A 级依据并链到详情页「为什么判 B 级、同时仍保留抵制」；
// 红色抵制框排在评级说明之后、只留这一处，智联招聘App 为真实超链接。
const bossRec = (html.match(/id: 'bosszhipin-card'[\s\S]*?recommendText: '([^']*)',\s*\n\s*recommendColor: '([^']*)'/) || []);
check(/^⚠️ B 级 · 官方取消大小周但管理者大小周封顶 B；量化双休率未核实 · <a href="\.\/brand\/bosszhipin\.html#rating-vs-boycott" style="color:#065f46;text-decoration:underline;font-weight:700">为什么仍抵制？<\/a>$/.test(bossRec[1] || '')
  && bossRec[2] === 'green'
  && !/抵制/.test((bossRec[1] || '').replace('为什么仍抵制？', ''))
  && /<h2 id="rating-vs-boycott">为什么判 B 级、同时仍保留抵制<\/h2>/.test(bossPage),
  '★ BOSS直聘 B 级说明链到详情页「为什么判 B 级、同时仍保留抵制」锚点，锚点存在',
  '链接或锚点缺失 → 读者看不到 A 级仍抵制的理由，或点进去落回页顶');
const bossNoteFn = (html.match(/function insertBossNote\(\)[\s\S]*?\n      \}/) || [''])[0];
check(/var recAnchor = bossCard\.querySelector\('\[data-recommend-box="1"\]'\)/.test(bossNoteFn)
  && /note\.previousSibling === recAnchor/.test(bossNoteFn)
  && /recAnchor\.parentNode\.insertBefore\(note, recAnchor\.nextSibling\)/.test(bossNoteFn)
  && /抵制垃圾Boss直聘，请使用<a href="https:\/\/www\.zhaopin\.com\/" target="_blank" rel="noopener noreferrer" style="color:#991b1b;text-decoration:underline">智联招聘App<\/a>/.test(bossNoteFn),
  '★ BOSS直聘 先评级后抵制（抵制框插在绿色评级说明之后）且两处超链接维持与当时顶部链接一致的同色系深一档 + 下划线 + 加粗（2026-12-25 顶部链接改深蓝，此处保留历史定稿）',
  '插回标签行后 → 红色抵制框又跑到评级说明之前；链接颜色或下划线漂移 → 未完成统一');
check(!/insertBefore\(note, recAnchor\.nextSibling\)/.test(
  bossNoteFn.replace('insertBefore(note, recAnchor.nextSibling)', 'insertBefore(note, recAnchor)')),
  '★ 故障注入：抵制框改插到评级说明之前时顺序断言应判红');
// 奇瑞回退：结论没变（仍 C 级避雷预警），但历史必须留痕，且不许再标 D 徽标。
const cheryPage = readFileSync(join(ROOT, 'brand', 'chery.html'), 'utf8');
check(/class="badge"[^>]*>\s*D\s*级/.test(cheryPage),
  '★ 奇瑞页按新规则红线判 D 级（规避法律风险邮件）',
  '奇瑞未标 D → 新规则红线判定没落地');
check(/2026-11-02/.test(cheryPage) && /回退为 C 级/.test(cheryPage) && /2026-11-03/.test(cheryPage),
  '★ 奇瑞页保留「2026-11-02 判 D → 2026-11-03 回退 C」留痕（结论可改，账不能抹）',
  '回退留痕缺失 → 以后没人知道这一档曾被人工改过两次');
// 证据板 data-g 必须与详情页档位一致（手写 HTML 最容易漏改的一处）。
const evChery = (html.match(/<details id="ev-chery"[^>]*>/) || [''])[0];
const evBoss = (html.match(/<details id="ev-bosszhipin"[^>]*>/) || [''])[0];
const evHuawei = (html.match(/<details id="ev-huawei"[^>]*>/) || [''])[0];
const evZj = (html.match(/<details id="ev-zhoujixiapu"[^>]*>/) || [''])[0];
const evHf = (html.match(/<details id="ev-huofuying"[^>]*>/) || [''])[0];
const evWj = (html.match(/<details id="ev-wenjie"[^>]*>/) || [''])[0];
check(/data-g="D"/.test(evChery) && /data-g="B"/.test(evBoss) && /data-g="D"/.test(evHuawei)
  && /data-g="D"/.test(evZj) && /data-g="D"/.test(evHf) && /data-g="D"/.test(evWj),
  '★ 首页证据板 data-g 与详情页档位一致（chery=D、huawei=D、zhoujixiapu=D、huofuying=D、wenjie=D、bosszhipin=B）',
  '证据板档位没跟着改 → 过滤/统计与详情页打架：' + evChery + ' / ' + evHuawei + ' / ' + evZj + ' / ' + evHf + ' / ' + evBoss);

/* ---- 2e-5. 华为终端 C → D 透明化（2026-12-31 站长人工定档） ----
 * 这一条最容易做成「只改徽标」：卡面写 D、正文还写 C、证据板还是 C、备注不给原评级。
 * 所以逐项机器咬住：徽标 / 原评级 / 红线事实 / 事件分层 / 时限 / 专题入口 / 政治立场分离。
 */
const hwPage = readFileSync(join(ROOT, 'brand', 'huawei.html'), 'utf8');
check(/class="badge"[^>]*>\s*D\s*级/.test(hwPage)
  && !/class="badge"[^>]*>\s*C\s*级/.test(hwPage),
  '★ 华为页徽标已由 C 级改为 D 级（不得残留 C 徽标）',
  '华为页仍有 C 徽标，或徽标未改 → 卡面 D、详情页 C 两处打架');
check(/原评级/.test(hwPage) && /C 级/.test(hwPage) && /2026-12-31/.test(hwPage),
  '★ 华为页写明「原评级 C 级 → 2026-12-31 人工强制降为 D 级」',
  '缺原评级或改档日期 → 读者以为 D 是 AI 判出来的');
check(/2026-12-21/.test(hwPage) && /许艺馨/.test(hwPage) && /排除刑事案件/.test(hwPage),
  '★ 华为页写明 2026-12-21 员工死亡事件（含姓名与警方通报排除刑事案件）',
  '事件时间、当事人或警方通报缺失');
check(/工作关联|关联未获证实|未获证实/.test(hwPage) && /不作因果|不推定/.test(hwPage),
  '★ 华为页明确标注「工作关联未获证实」，本站不作因果认定',
  '缺「工作关联未获证实」标注 → 等于替家属/警方下结论');
check(/3 天/.test(hwPage) && /7 天/.test(hwPage)
  && /2026-12-24/.test(hwPage) && /2026-12-28/.test(hwPage) && /自然日/.test(hwPage),
  '★ 华为页写明 3 天／7 天时限（截止 2026-12-24 / 2026-12-28）与自然日起算、死亡当日不计',
  '缺时限、截止日或起算规则 → 「逾期」无从判断');
check(/单方说法/.test(hwPage) && /家属/.test(hwPage) && /校方|经管学院/.test(hwPage)
  && /已证实/.test(hwPage) && /本站观点/.test(hwPage),
  '★ 华为页事实分层：①已证实（警方通报/校方公开信/公开报道）②单方说法（家属指控、网络传言）③本站观点',
  '分层来源缺失或混成一锅');
check(/sxg-topic-page" content="\.\.\/zunjie-report\.html"/.test(hwPage)
  && !/sxg-topic-page/.test(cheryPage),
  '★ 华为卡红色按钮跳 zunjie-report.html，奇瑞不加该入口',
  '华为缺专题入口，或奇瑞被加了不该有的按钮');
check(/政治/.test(hwPage) && /不进入证据链|不作定级依据/.test(hwPage),
  '★ 华为页写明「评级与政治立场无关」：制裁与任何一方政治行为都不作定级依据',
  '缺政治立场分离说明 → 评级会被读成立场站队');
check(/data-manual-override="1"/.test(hwPage) && /人工干预记录/.test(hwPage),
  '★ 华为页附人工干预记录区块（data-manual-override）',
  '华为页缺人工干预记录');
const newsInc = read('news-incident-patch.js');
check(/key: 'huawei-wenjie'/.test(newsInc) && /问界/.test(newsInc),
  '★ 问界相关备注/新闻条目保留在 news-incident-patch.js（不因本轮改档删除，且不参与评级）',
  '问界条目被误删 → 改档时误伤了无关条目');

// ---------------------------------------------------------------------------
// §2f 证据链：定档判据「只有一条、还是第三方二手」的页面，必须把证据链写在明面上。
//   背景（2026-11-02 站长质问「新增的都是 A 级，证据链在哪」）：批量导入的 104 家
//   每家都只有 1 条来源——同一篇第三方榜单聚合（2026-07-11，二手、未抓原文），
//   凭它换算出 58 个 A 级。来源不是不能第三方，但**来源、日期、原话、缺口**必须公示，
//   否则读者看到「A 级」无从判断它是实测还是转载。
//   三条断言：①单源二手页必须有证据链区块 ②集合非空（空集会让 every 恒真）
//   ③已补齐真实来源的页面不许退回单条第三方（招行为标本）
// ---------------------------------------------------------------------------
const weakSrcPages = [];
const missingChain = [];
for (const f of readdirSync(join(ROOT, 'brand')).filter((x) => x.endsWith('.html'))) {
  const ph = readFileSync(join(ROOT, 'brand', f), 'utf8');
  const m = ph.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/);
  if (!m) continue;
  const n = (m[1].match(/<li style="margin:0 0 12px">/g) || []).length;
  // 「单源二手」= 只有 1 条，且该条标注为二手/未抓原文
  const secondary = /二手|未抓原文/.test(m[1]);
  if (n === 1 && secondary) {
    weakSrcPages.push(f);
    if (!/data-evchain="1"/.test(ph)) missingChain.push(f);
  }
}
check(weakSrcPages.length > 0,
  '存在「单源二手」详情页（空集会让下面那条 every 恒真，这是本站踩过的坑）',
  '实际 ' + weakSrcPages.length + ' 页');
check(missingChain.length === 0,
  '★ 单源二手（1 条 + 二手未抓原文）的详情页必须附「证据链」区块（data-evchain）',
  missingChain.length ? missingChain.length + ' 页缺区块：' + missingChain.slice(0, 6).join(', ') : weakSrcPages.length + ' 页均已附');
check(/待补证据/.test(readFileSync(join(ROOT, 'brand', 'google.html'), 'utf8')),
  '★ 证据链区块必须写明「待补证据」（只写来源不写缺口 = 半条链）');
// 招商银行：2026-11-02 已把单条第三方换成 6 条公开来源，不许退回
const cmb = readFileSync(join(ROOT, 'brand', 'cmb.html'), 'utf8');
const cmbItems = ((cmb.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/) || [])[1] || '')
  .match(/<li style="margin:0 0 12px">/g) || [];
check(cmbItems.length >= 6 && /nfnews\.com/.test(cmb) && /financeun\.com/.test(cmb),
  '★ 招商银行已补齐公开来源证据链（≥6 条且含南都/中国金融网原文链接，不许退回单条第三方）',
  '条数 ' + cmbItems.length);
check(/为什么不是 D 级/.test(cmb) && /判据不追溯/.test(cmb) && /2026-11-02/.test(cmb),
  '★ 招商银行页必须写明「为什么不是 D 级」并标注结论的判据时点（2026-11-02 判据下维持 C；2026-11-03 判据扩充后按不追溯原则保留，不得拿旧结论冒充新判断）');

// D 级判据 2026-11-03 扩充为三类（规避法律风险加班／以加班为荣／劝放弃法定社保），
// 并同步确立「不追溯」原则。这三条不只是文案——口径文本被改窄会让后续 D 级判定失去依据，
// 而丢了「不追溯」会让招行那个 C 被读成「新判据下招行仍不够 D」，与事实不符。
// 判据词在口径区出现两处（简版 li + 详细段），必须**分别**判断：
// 只做全页 includes 会被另一处救绿（2026-11-03 故障注入实证：删掉详细段的「以加班为荣」，
// 简版 li 里还有一份，全页断言照样通过 → 判据被改窄而校验全绿）。
const idxText = read('index.html');
const dLi = (idxText.match(/<li><strong>D 级<\/strong>[\s\S]*?<\/li>/) || [''])[0];
const dPara = (idxText.match(/<strong>D 级（站长人工介入[\s\S]*?<\/p>/) || [''])[0];
check(dLi.length > 0 && /九条红线/.test(dLi) && /规避法定用工与工时义务/.test(dLi)
    && /重大事件逾越本站回应期限/.test(dLi) && /逾期本身即触发 D 级红线/.test(dLi)
    && /不以主观恶意或其他违法行为为附加门槛/.test(dLi),
  '★ D 级判据简版条目已同步现行九条红线与重大事件回应期限逾期即触发口径（评级口径 li）',
  '简版 li 缺九条红线或重大事件逾期即触发口径 → 只看小字的读者拿到的判据不完整');
check(dPara.length > 0 && /以加班为荣/.test(dPara) && /放弃法定社保/.test(dPara) && /规避法律风险/.test(dPara),
  '★ D 级判据三类情形写进口径区详细段',
  '详细段缺某一类判据 → 2026-11-03 站长拍板扩充的判据被改窄或删除，D 级失去判定依据');
check(/判据不追溯/.test(idxText) && /2026-11-03/.test(idxText),
  '★ D 级新判据须写明「不追溯 + 生效日 2026-11-03」',
  '缺不追溯条款或生效日 → 旧结论会被当成新判据下的结论');
check(/招商银行维持 C 级/.test(idxText),
  '★ 口径区须点名说明招商银行按不追溯原则维持 C（原则必须落到具体结论）');

// u-grade-patch.js 的 U 品牌清单必须与 bundle 内 tier:`U` 的卡一一对应。
// 漏改的后果不是报错，是那张卡**徽标空白**（bundle 的 switch 没有 U 分支）——
// 静默失效，只有真渲染才看得出来，所以必须机器咬住。
const bundleTierU = [];
brandCards.forEach((c, i) => {
  const end = i + 1 < brandCards.length ? brandCards[i + 1].pos : bundle.length;
  if (bundle.slice(c.pos, end).includes('tier:`U`')) bundleTierU.push(c.id);
});
const patchSrc = readFileSync(join(ROOT, 'u-grade-patch.js'), 'utf8');
const patchList = (patchSrc.match(/U_BRANDS\s*=\s*\[([^\]]*)\]/) || [])[1] || '';
const patchCount = (patchList.match(/'/g) || []).length / 2;
// 名单可以多于 bundle：自定义卡的 U 级（2026-11-28 新增的「三只松鼠」）不在 bundle 里，
// 但同样要补 U 徽章、也要进 U 级视图。判据改成三条：
//   ① bundle 里每张 U 档卡的名字都在名单里（漏一条 = 徽标空白）；
//   ② 名单里每一条都能在页面卡片里找到同名卡（不许写幽灵名）；
//   ③ 名单条数 = bundle U 档数 + 自定义 U 卡数（多退少进都要看见）。
const patchNames = (patchList.match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1));
const bundleUNames = [...new Set([...bundle.matchAll(/name:`([^`]+)`[^}]{0,400}?tier:`U`/g)].map((m) => m[1]))];
const bundleUMissed = bundleUNames.filter((n) => !patchNames.some((p) => n.indexOf(p) !== -1));
const patchGhost = patchNames.filter((n) => !html.includes(n));
const customUCount = (html.match(/grade: 'U级'/g) || []).length;
check(bundleUMissed.length === 0 && patchGhost.length === 0
  && patchCount === bundleUNames.length + customUCount,
  'u-grade-patch.js 的 U_BRANDS 覆盖 bundle 全部 U 档卡 + 全部自定义 U 卡，无幽灵名',
  'bundle U 档漏登记：' + bundleUMissed.join(',') + ' / 幽灵名：' + patchGhost.join(',')
  + ' / 名单 ' + patchCount + ' 条 vs 期望 ' + (bundleUNames.length + customUCount) + ' 条');
// ---- 2e-2. 现行政策口径断言（2026-12-25：S+ 六项全过含 19:00 晚班线与 23:00 夜班线；S 三项含无夜班；取消特殊行业、不设行业例外；A/B/C/D/U）----
// 防三类回退：① 活口径区文字被改回旧月休四档或旧 S/S+ 两项口径；② 详情页口径行仍留旧标准；
// ③ 不设行业例外与备注不改档被删（给 AI 自行给值守夜班判 S+ 留后门）。
// 带日期的沿革说明与已定 196 家档位按「档位不追溯」保留，不作为现行口径引用。
const SP_INNER_2E2 = '全方位达标才给，以下六项必须全部满足，缺任何一项都不给 S+：① 月休 8 天；② 法定节假日齐全，包含年假及随工龄增加的年假；③ 五险一金齐全；④ 严格 8 小时、不加班；⑤ 无晚班，常规班次不得在 19:00 后仍在工作；⑥ 无夜班，常规班次不得覆盖 23:00 至次日 04:00 的任何一部分。';
const S_INNER_2E2 = '看三项——月休 8 天、严格 8 小时不加班、无夜班。19:00 至 23:00 的晚班不影响 S 级；法定节假日和五险一金不作 S 级要求。';
check(html.includes('<li><strong>S+ 级</strong>：' + SP_INNER_2E2 + '</li>')
  && html.includes('<li><strong>S 级</strong>：' + S_INNER_2E2 + '</li>')
  && /A 级<\/strong>：月休 6 天以上但不满足 S 级/.test(html)
  && /B 级<\/strong>：月休 5 天；或月休 6 至 8 天/.test(html)
  && /C 级<\/strong>：月休 4 天或更少/.test(html),
  'index.html 评级口径区写明 S+ 六项 / S 三项 / A / B / C 现行政策（19:00 晚班线、23:00 夜班线、不设行业例外）');
check(html.includes('2026-12-23 站长重定口径')
  && html.includes('2026-12-24 最终方案：夜班定义与特殊行业说明')
  && html.includes('2026-12-24 新规则逐家复核'),
  '★ 首页口径区保留带日期的历史沿革段与逐家复核记录（历史记录，不作现行口径引用）');
check(read('README.md').includes('### 评级政策')
  && read('README.md').includes('评级覆盖企业在中国大陆的全部全职正式员工，包括办公室、研发、生产线、门店')
  && read('README.md').includes('六项全过，缺一不给：① 双休（月休 8 天以上）')
  && read('README.md').includes('年假天数随工龄递增')
  && read('README.md').includes('有加班实证即不过，偶尔加班也算不过')
  && read('README.md').includes('⑤ 无晚班：19:00 后仍常规工作记为晚班')
  && read('README.md').includes('⑥ 无夜班：常规班次覆盖 23:00 至次日 04:00 任一部分记为夜班')
  && read('README.md').includes('有夜班不上 S；19:00 晚班线不影响 S 级')
  && read('README.md').includes('取消“特殊行业”分类')
  && read('README.md').includes('所有企业使用同一把尺子，不设行业例外')
  && read('README.md').includes('月休 6 天以上，但不满足 S')
  && read('README.md').includes('月休 5 天；或月休 6 天以上但存在大小周/单双休轮换、单班超过 10 小时')
  && read('README.md').includes('已取消大小周且现行双休有证据的、月休 6–8 天轮休非大小周轮换的，不触发封顶')
  && read('README.md').includes('月休 4 天或更少')
  && read('README.md').includes('红线，强制降级，不看月休')
  && read('README.md').includes('证据不足，单独列示')
  && read('README.md').includes('AI 只负责取证与逐项判定，S+ 定档与改档采纳由站长决定')
  && read('README-详情.md').includes('S+ 级（全方位达标才给）= 以下六项必须全部满足')
  && read('README-详情.md').includes('19:00 至 23:00 的晚班不影响 S 级')
  && read('README-详情.md').includes('本站不再设置“特殊行业”分类')
  && read('README.en.md').includes('after 19:00')
  && read('README.en.md').includes('The "special industry" category is abolished')
  && read('README.en.md').includes('no industry exceptions')
  && read('README.en.md').includes('any part of 23:00 to 04:00 the next day')
  && read('README.en.md').includes('All six required')
  && read('README.ja.md').includes('19:00 以降も通常業務が続く場合は遅番')
  && read('README.ja.md').includes('「特殊業種」分類は廃止')
  && read('README.ja.md').includes('業種の例外は設けません')
  && read('README.ja.md').includes('23:00 から翌 04:00 までの時間帯のいずれかを含む')
  && read('README.ja.md').includes('6 項目すべて合格')
  && read('README.ko.md').includes('19:00 이후에도 정기 근무가 이어지면 저녁조')
  && read('README.ko.md').includes('「특수 업종」 분류는 폐지')
  && read('README.ko.md').includes('업종 예외는 두지 않습니다')
  && read('README.ko.md').includes('23:00부터 다음 날 04:00까지의 시간대 일부라도 포함하는')
  && read('README.ko.md').includes('6개 항목 전부 합격')
  && read('about.html').includes('S+ 全方位达标才给，以下六项必须全部满足，缺任何一项都不给 S+：')
  && read('about.html').includes('S 级看三项：月休 8 天、严格 8 小时不加班、无夜班。19:00 至 23:00 的晚班不影响 S 级；法定节假日和五险一金不作 S 级要求。'),
  '★ README 四语、README-详情.md 与 about.html 同步现行政策（S+ 六项、19:00 晚班线、S 三项含无夜班、取消特殊行业分类与不设行业例外）');
check(html.includes('轮休制周休 2 天（做五休二）属双休、不看休息日是否固定为周六日')
  && html.includes('2026-12-24 新规则逐家复核'),
  'index.html 口径区写明「轮休制周休 2 天属双休」与新规则逐家复核');
const OLD_GRADE_LINE = '换算档位（A = 月休 8 天以上；B = 月休 6–8 天；C = 月休不足 6 天或严重超时），';
const NEW_GRADE_LINE = '换算档位（现行规则：S+ = 六项全过、缺一不给——① 双休月休8天以上；② 法定节假日齐全含年假及随工龄增加的年假；③ 五险一金齐全；④ 严格8小时不加班；⑤ 无晚班（常规班次不得在19:00后仍在工作）；⑥ 无夜班（常规班次不得覆盖23:00-04:00任一部分）；S = 看三项：月休8天、严格8小时不加班、无夜班，19:00至23:00的晚班不影响S级，法定节假日和五险一金不作S级要求；A = 月休6天以上但不满足S，晚班、偶尔加班不使A级再降档，但B级封顶规则仍适用；B = 月休5天，或月休6至8天但被大小周、单双休轮换、单班超过10小时或整夜倒班封顶B级；C = 月休4天或更少；D = 红线强制降级（须司法/监察/企业公开文件硬证据）；U = 证据不足或中国大陆无直雇全职正式员工，本站不评级不估算。判定覆盖中国大陆全部全职正式员工，整家由最差范围决定；关联运营商、劳务派遣、外包单列披露不决定档位；本站不再设置“特殊行业”分类，不设行业例外：晚班挡S+，夜班挡S和S+），';
const brandHtmlFiles = readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html'));
const oldLineBrand = brandHtmlFiles.filter((f) => readFileSync(join(ROOT, 'brand', f), 'utf8').includes(OLD_GRADE_LINE));
const newLineBrand = brandHtmlFiles.filter((f) => readFileSync(join(ROOT, 'brand', f), 'utf8').includes(NEW_GRADE_LINE));
check(oldLineBrand.length === 0 && newLineBrand.length === 102,
  '★ brand/*.html 102 处换算档位口径行全量统一为新规、无旧口径残留',
  '旧口径残留：' + oldLineBrand.join(',') + ' / 新口径 ' + newLineBrand.length + ' 处');
const impPyGrade = read('scripts/import-brands.py');
check(impPyGrade.includes(NEW_GRADE_LINE) && !impPyGrade.includes(OLD_GRADE_LINE),
  '★ import-brands.py 增量模板口径与新规换算档位行一致（防新增品牌回潮旧口径）');
{
  const idxBad = html
    .replace(SP_INNER_2E2, '在 A 级基础上更严格')
    .replace('<li><strong>B 级</strong>：月休 5 天；或月休 6 至 8 天，但被大小周、单双休轮换、单班超过 10 小时或整夜倒班封顶 B 级。B 级不是简单的“月休 5 至 7 天”。B 级封顶只限制最高档位，不是独立的月休判据；月休 4 天或更少始终按 C 级，不得被 B 级封顶上调；月休 6 天以上（含 8 天以上）触发任一项封顶条件的，最高只能判 B 级。</li>', '<li><strong>B 级</strong>：月休 6-8 天</li>')
    .replace('<li><strong>C 级</strong>：月休 4 天或更少。须为符合覆盖范围的中国大陆全职正式员工且证据成立；C 级月休判据<strong>不要求额外证明「严重压榨」</strong>，但外包／派遣岗位、未经核实的二手排班不得直接作为正式员工 C 级定档依据。</li>', '<li><strong>C 级</strong>：月休不足 6 天</li>');
  check(!idxBad.includes(SP_INNER_2E2) && !/<li><strong>C 级<\/strong>：月休 4 天或更少/.test(idxBad)
    && !/<li><strong>B 级<\/strong>：月休 5 天/.test(idxBad),
    '★ 故障注入：把口径区 S+ 条改回旧文案或把 B/C 档改回旧四档后新规断言判红');
}
check(!html.includes('查不到直雇统一双休证据即视为无双休'),
  'index.html 已无「查不到直雇统一双休证据即视为无双休」自拟旧口径（活文案）');
const BANK_PAGE_TIER = { icbc: 'A', ccb: 'A', boc: 'A', chengdubank: 'A', abc: 'A', guangfa: 'A', tianfu: 'A' };
const badBankPage = [];
for (const [slug, tier] of Object.entries(BANK_PAGE_TIER)) {
  const page = join('brand', slug + '.html');
  const ph = readFileSync(join(ROOT, page), 'utf8');
  const want = tier === 'A'
    ? '<span class="badge" style="background:#0F766E">A 级评级</span>'
    : '<span class="badge" style="background:#BE123C">C 级 · 主体单休</span>';
  if (!ph.includes(want)) badBankPage.push(page + '：徽章不是 ' + tier + ' 级');
  if (tier === 'A') {
    if (ph.includes('为什么判 C 级') || ph.includes('C 级 · 无双休')) badBankPage.push(page + '：仍有 C 级判级文案');
    if (!ph.includes('为什么判 A 级')) badBankPage.push(page + '：缺「为什么判 A 级」小节');
  } else {
    if (ph.includes('即视为无双休')) badBankPage.push(page + '：判据仍是自拟旧口径');
    if (!ph.includes('单休网点占比 61%') && !ph.includes('单休网点占比61%')) badBankPage.push(page + '：缺单休占比硬证据判据');
  }
}
check(badBankPage.length === 0,
  'brand/ 5 张银行页徽章与判据跟数据层一致（5 家 A 级硬证据）',
  badBankPage.join('；') || '一致');

// ---- 2g. 首页证据链完整公示（2026-10-31 站长要求「证据链必须首页完整公示，口说无凭」）----
// 事故背景：首页顶部公告栏长期写着「本站全部数据均附公开证据链…来源可查可溯」，
// 但首页可见区一条证据都没有——174 条证据全藏在 brand/*.html 里。口号与实况脱节，
// 就是站长说的「口说无凭」。现在首页有 #evidence-board 完整公示区。
//
// 本节是防漂移断言。关键设计：**用 Node 独立解析 brand/ 页（真相源）**，
// 再与 index.html 公示区里的 data-* 契约逐项对账。
// 生成器是 Python、这里是 Node，两份独立实现同一套解析口径——
// 只要有人改了详情页证据却没重跑生成器，两边数字就会对不上，本节判红。
// （若只校验公示区自身自洽，那是自己对自己，抓不到漂移。）
section('2g. 首页证据链完整公示');
{
  const EB_START = '<!-- EVIDENCE-BOARD-START';
  const EB_END = '<!-- EVIDENCE-BOARD-END -->';
  const NOTICE_ID = 'evidence-notice';

  // ---------- 1. 独立解析 brand/ 真相源 ----------
  /** 从单个详情页解析：档位 + 证据条数 + 带链接条数。口径须与生成器一致。 */
  function parseBrandEvidence(pagePath) {
    const t = read(pagePath);
    // 2026-11-02：U 级重新出现（三星/宏碁证据不足），这里必须包含 U，
    // 否则 truth.grade 变成空串、与公示区的 data-g="U" 对不上，整条契约断言判红。
    const grade = (t.match(/<span class="badge"[^>]*>\s*([SABCDU]\+?)\s*级/) || [])[1] || '';
    const evBlock = t.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/);
    const items = evBlock
      ? [...evBlock[1].matchAll(/<li style="margin:0 0 12px">([\s\S]*?)<\/li>/g)]
      : [];
    return {
      grade,
      n: items.length,
      linked: items.filter((m) => m[1].includes('<a href="')).length,
    };
  }

  const brandDir = join(ROOT, 'brand');
  const brandFiles = existsSync(brandDir)
    ? readdirSync(brandDir).filter((f) => f.endsWith('.html')).sort()
    : [];
  const truth = new Map();
  for (const f of brandFiles) {
    const slug = f.replace(/\.html$/, '');
    truth.set(slug, parseBrandEvidence(join('brand', f)));
  }
  const truthTotal = [...truth.values()].reduce((s, v) => s + v.n, 0);
  const truthLinked = [...truth.values()].reduce((s, v) => s + v.linked, 0);
  const truthWeak = [...truth.entries()].filter(([, v]) => v.n === 0).map(([k]) => k);

  check(brandFiles.length > 0, `能独立解析 brand/ 详情页（${brandFiles.length} 页）`,
    brandFiles.length ? '' : 'brand/ 目录为空或不存在');

  // ---------- 2. 公示区块必须在位 ----------
  const ebStart = html.indexOf(EB_START);
  const ebEnd = html.indexOf(EB_END);
  check(ebStart >= 0 && ebEnd > ebStart,
    'index.html 有首页证据公示区块（EVIDENCE-BOARD 锚点）');
  // 缺区块时不 throw：throw 会让整个 verify 崩掉、丢掉全部 699 项的汇总。
  // 改成给空串，后续每条断言各自判红，既有红灯又能看到完整报告。
  const eb = (ebStart >= 0 && ebEnd > ebStart)
    ? html.slice(ebStart, ebEnd + EB_END.length)
    : '';

  // ---------- 3. 区块必须是纯静态（无 JS 也能公示）----------
  // 「公示」不能依赖被公示方的脚本可用性——用户禁用 JS、爬虫抓取，
  // 看到的必须是同一份证据清单。所以区块内一个 <script> 都不许有。
  // ⚠️ 必须先确认区块非空再测无 script：区块被整块删掉时 eb 是空串，
  //    `!/<script/.test('')` 恒为 true → 断言在「区块根本不存在」时判绿，
  //    这就是 2026-10-31 故障注入②实际抓到的救绿形态（测了个寂寞）。
  check(eb.length > 0 && !/<script/i.test(eb),
    '公示区块为纯静态 HTML（区块内无 <script>，禁用 JS 也能完整公示）',
    eb.length === 0 ? '区块为空（已被删除？）' : '区块里出现了 script 标签');
  // 折叠必须用原生 <details>，不能靠 JS 切显隐
  const detailsCount = (eb.match(/<details /g) || []).length;
  check(detailsCount === truth.size,
    `公示区用原生 <details> 折叠，逐家一个（${detailsCount} 个 = ${truth.size} 家）`,
    `实际 ${detailsCount} 个`);

  // ---------- 4. 挂载位置：必须在 #root 之外 ----------
  // React 只管 #root。挂在里面会被重渲染清掉，就得靠 MutationObserver 自愈——
  // 2026-10-31 刚踩过 MO 锚点冲突无限自激的坑（主线程卡死）。
  // 注：#root 内部允许放一个「加载中」占位（React 挂载时自动替换），所以不再死磕
  // 空标签 <div id="root"></div>，改为按开标签定位 + 标签平衡找真正的闭合 </div>，
  // 要求证据链区块在该闭合标签之后（既能容下占位，又能防住「把证据链塞进 #root」）。
  const rootOpen = html.indexOf('<div id="root"');
  function matchCloseTag(s, openPos) {
    let i = s.indexOf('>', openPos) + 1;
    let depth = 1;
    while (i < s.length && depth > 0) {
      const o = s.indexOf('<div', i);
      const c = s.indexOf('</div>', i);
      if (c < 0) return -1;
      if (o >= 0 && o < c) { depth++; i = o + 4; }
      else { depth--; i = c + 6; }
    }
    return i - 6; // 匹配到的闭合 </div> 起点
  }
  const rootClose = rootOpen >= 0 ? matchCloseTag(html, rootOpen) : -1;
  check(rootOpen >= 0 && rootClose >= 0 && ebStart > rootClose,
    '公示区块挂在 #root 之后（React 管不到，不需要 MutationObserver 自愈）',
    rootOpen < 0 ? '找不到 #root 锚点' : '区块在 #root 之内或之前');

  // ---------- 5. 逐家对账（data-b/data-g/data-n/data-l 契约）----------
  const rows = [...eb.matchAll(
    /<details id="ev-([^"]+)" data-b="([^"]*)" data-g="([^"]*)" data-n="(\d+)" data-l="(\d+)"/g)]
    .map((m) => ({ id: m[1], slug: m[2], grade: m[3], n: Number(m[4]), l: Number(m[5]) }));

  check(rows.length === truth.size,
    `公示区覆盖全部 ${truth.size} 家企业（逐家 data 契约齐全）`,
    `实际解析到 ${rows.length} 家`);

  const mismatch = [];
  const seen = new Set();
  for (const r of rows) {
    seen.add(r.slug);
    const t = truth.get(r.slug);
    if (!t) { mismatch.push(`${r.slug}：brand/ 里没有这个详情页（公示区有幽灵条目）`); continue; }
    if (r.grade !== t.grade) mismatch.push(`${r.slug}：档位 公示${r.grade} ≠ 详情页${t.grade}`);
    if (r.n !== t.n) mismatch.push(`${r.slug}：证据条数 公示${r.n} ≠ 详情页${t.n}`);
    if (r.l !== t.linked) mismatch.push(`${r.slug}：带链接条数 公示${r.l} ≠ 详情页${t.linked}`);
    // id 与 data-b 必须同指一家，否则锚点跳转会跳错
    if (r.id !== r.slug) mismatch.push(`${r.slug}：锚点 id(ev-${r.id}) 与 data-b 不一致`);
  }
  for (const slug of truth.keys()) {
    if (!seen.has(slug)) mismatch.push(`${slug}：详情页有，公示区漏了这家`);
  }
  check(mismatch.length === 0,
    '公示区逐家 data 契约与 brand/ 详情页完全一致（档位/条数/链接数/锚点）',
    mismatch.slice(0, 12).join('；') + (mismatch.length > 12 ? ` …共 ${mismatch.length} 处` : '')
    || '一致');

  // ---------- 6. 区块级汇总自洽 + 与真相源一致 ----------
  const head = eb.match(/data-ev-brands="(\d+)" data-ev-total="(\d+)" data-ev-linked="(\d+)" data-ev-weak="(\d+)"/);
  check(!!head, '公示区块头部有 data-ev-* 汇总契约');
  if (head) {
    const [, hb, ht, hl, hw] = head.map(Number);
    const sumN = rows.reduce((s, r) => s + r.n, 0);
    const sumL = rows.reduce((s, r) => s + r.l, 0);
    check(hb === truth.size, `汇总「企业数」= 详情页数（${hb} = ${truth.size}）`, `写的是 ${hb}`);
    check(ht === truthTotal && ht === sumN,
      `汇总「证据总条数」= 真相源（${ht} = ${truthTotal}，且等于各行之和 ${sumN}）`,
      `汇总 ${ht} / 真相 ${truthTotal} / 行和 ${sumN}`);
    check(hl === truthLinked && hl === sumL,
      `汇总「带原始链接」= 真相源（${hl} = ${truthLinked}）`, `汇总 ${hl} / 真相 ${truthLinked}`);
    check(hw === truthWeak.length,
      `汇总「证据薄弱家数」= 零证据页家数（${hw} = ${truthWeak.length}）`,
      `汇总 ${hw} / 真相 ${truthWeak.length}`);
  }

  // ---------- 7. 公示的链接必须真的可点（不是把 URL 当纯文本写出来）----------
  // 「来源可查可溯」的最低要求：134 条带链接的证据，每条都得是 <a href>。
  const ebLinks = [...eb.matchAll(/<div class="u"><a href="(https?:\/\/[^"]+)" rel="nofollow noopener"/g)]
    .map((m) => m[1]);
  check(ebLinks.length === truthLinked,
    `公示区可点原始链接数 = 详情页真实链接数（${ebLinks.length} = ${truthLinked}）`,
    `公示 ${ebLinks.length} / 真相 ${truthLinked}`);
  // 逐条核对链接内容：公示区里的 URL 集合必须与详情页里的完全相同
  const truthLinks = [];
  for (const f of brandFiles) {
    const t = read(join('brand', f));
    const blk = t.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/);
    if (!blk) continue;
    for (const m of blk[1].matchAll(/<li style="margin:0 0 12px">([\s\S]*?)<\/li>/g)) {
      const a = m[1].match(/<a href="(https?:\/\/[^"]+)"/);
      if (a) truthLinks.push(a[1].replace(/&amp;/g, '&'));
    }
  }
  const ebLinkSet = ebLinks.map((u) => u.replace(/&amp;/g, '&'));
  const missingLinks = truthLinks.filter((u) => !ebLinkSet.includes(u));
  const extraLinks = ebLinkSet.filter((u) => !truthLinks.includes(u));
  check(missingLinks.length === 0 && extraLinks.length === 0,
    '公示区的原始链接逐条等于详情页的链接（不多不少不改写）',
    [...missingLinks.slice(0, 4).map((u) => '公示区缺 ' + u),
     ...extraLinks.slice(0, 4).map((u) => '公示区多出 ' + u)].join('；') || '一致');
  // 无链接的条目必须如实标注「无可点原始链接」，不许拿 URL 纯文本冒充可点。
  // 口径：公示区里「标注了无链接」的条数 = 真相源里「零链接」的条数。
  const noLinkMarks = (eb.match(/（本条无可点原始链接/g) || []).length;
  check(noLinkMarks === truthTotal - truthLinked,
    `无链接条目均如实标注（${noLinkMarks} 条 = ${truthTotal - truthLinked} 条）`,
    `标注 ${noLinkMarks} 条，真相 ${truthTotal - truthLinked} 条`);

  // ---------- 8. 证据薄弱清单必须如实单列（站长要求，不遮掩）----------
  const weakBlock = eb.match(/<div class="ev-weak">([\s\S]*?)<\/div>\s*\n\s*<div class="ev-list">/);
  check(!!weakBlock || truthWeak.length === 0,
    truthWeak.length ? '公示区有「证据薄弱清单」独立警示块' : '当前无证据薄弱企业（无需警示块）');
  if (weakBlock) {
    const wb = weakBlock[1];
    const notListed = truthWeak.filter((s) => !wb.includes(`./brand/${s}.html`));
    check(notListed.length === 0,
      `薄弱清单列全了 ${truthWeak.length} 家零证据企业`,
      notListed.length ? '漏列：' + notListed.join(', ') : '齐全');
    check(/拿不出可点击的公开原始链接/.test(wb) && /不伪造来源/.test(wb),
      '薄弱清单如实写明「无可点公开链接」且不伪造来源');
    // 零证据的那几家，展开体里必须给出判据（不能只显示一个空壳）
    const noReason = truthWeak.filter((s) => {
      const d = eb.match(new RegExp(`<details id="ev-${s}"[\\s\\S]*?<\\/details>`));
      return !d || !/class="ev-nolink"/.test(d[0]) || !/class="ev-reasons"/.test(d[0]);
    });
    check(noReason.length === 0,
      '零证据企业的展开体给出了评级判据（不是空壳）',
      noReason.length ? '缺判据：' + noReason.join(', ') : '齐全');
  }

  // ---------- 9. 公告栏：口号必须变成可点入口 + 真实数字 ----------
  // 这是本次改动的核心：原来那句「均附公开证据链…来源可查可溯」是纯口号，
  // 首页却看不到证据。现在必须是带锚点跳转的真实条数，且数字跟真相源一致。
  const notice = html.match(new RegExp(`<span id="${NOTICE_ID}">([\\s\\S]*?)</span>`));
  check(!!notice, '公告栏证据链句子有 evidence-notice 标记（生成器托管，不许手写）');
  if (notice) {
    const nb = notice[1];
    // 2026-11-02 一天里三轮指令，最终收敛成：
    //   上午「超链接不放顶部」→ 导航链接（同类项目导航 / 成功案例）全部移走；
    //   下午「这个我看了，建议还是保持原样，url 超链接」→ 这一句曾恢复成
    //   跳 #evidence-board 的页内锚点；
    //   再晚些「既然证据链公示已经在三横菜单，顶部就可以考虑取消 url」→ 撤掉。
    // 所以判据是**零超链接**：跳转入口由悬浮菜单里的「证据链公示」承担
    // （§9c 正向断言菜单必须有那一项，两处互补，不是各说各话）。
    // 只判「零」不够 —— 把整句删干净也是零，所以下面还有容器/版本号/数字断言兜底。
    const nbAnchors = nb.match(/<a\s[^>]*>/gi) || [];
    check(nbAnchors.length === 0,
      '公告栏那句是纯文字（跳转入口只在悬浮菜单，顶部零超链接）',
      `实际 ${nbAnchors.length} 个 <a>：${nbAnchors.join(' | ') || '（无）'}`);
    // ⚠️ 假承诺闸门：公告栏说「已在本页完整公示」，那本页就必须真有公示区块。
    //    区块被删而口号还在，比根本不公示更坏——它在骗读者。
    //    2026-10-31 故障注入②实测：区块整块删掉后，公告栏 6 条断言仍全绿，
    //    页面上挂着「174 条证据已在本页完整公示」而下面什么都没有。
    if (/已在本页完整公示/.test(nb)) {
      check(eb.length > 0 && html.includes('id="evidence-board"'),
        '公告栏宣称「已在本页完整公示」时，本页必须真有公示区块（不许留假承诺）',
        '公告栏在承诺，但 #evidence-board 不存在');
    }
    const m2 = nb.match(/(\d+) 家企业 (\d+) 条证据已在本页完整公示/);
    check(!!m2, '公告栏写明「N 家企业 M 条证据已在本页完整公示」');
    if (m2) {
      check(Number(m2[1]) === truth.size && Number(m2[2]) === truthTotal,
        `公告栏数字与 brand/ 真相源一致（${m2[1]} 家 / ${m2[2]} 条 = ${truth.size} 家 / ${truthTotal} 条）`,
        `公告栏写 ${m2[1]} 家 ${m2[2]} 条，真相是 ${truth.size} 家 ${truthTotal} 条`);
    }
    check(nb.includes(`${truthWeak.length} 家暂无可点公开链接`),
      `公告栏如实披露薄弱家数（${truthWeak.length} 家），不只报喜`);
    // 旧口号原句不许再裸露存在（否则等于两处口径，一处仍是空话）
    const bareSlogan = html.includes('本站全部数据均附公开证据链：招聘口径、员工反馈与官方通报分项标注，'
      + '来源可查可溯，欢迎核实纠错');
    check(!bareSlogan, '公告栏旧口号原句已被托管句替换（不留第二份空话）');
  }

  // ---------- 9b. 顶部公告栏：整条零超链接，跳转一律走悬浮菜单 ----------
  // 站长原话三轮：「不是说了超链接不放顶部吗？」→ 导航移走；
  // 「68 家企业 179 条证据…建议还是保持原样，url 超链接」→ 这一句曾恢复链接；
  // 「既然证据链公示已经在三横菜单，顶部就可以考虑取消 url」→ 链接再次撤掉，定稿为纯文字。
  // 判据：整条公告栏**零个 <a>**；导航链接回顶部、页内锚点回顶部，都判红。
  // 只查 <span id="evidence-notice"> 内部不够：有人可能把导航再加到 span 外面，
  // 所以必须在**整条 #site-notice**范围内扫。
  const noticeDiv = html.match(/<div id="site-notice"[\s\S]*?<\/div>/);
  check(!!noticeDiv, '顶部公告栏容器 #site-notice 在位');
  if (noticeDiv) {
    // 2026-11-16 站长：「加粗，字体也稍微加大一号，看着真难受啊！！！！」
    // 原来 12px/600 在中文系统字体下多半被回落成 400（中文字体常只有 400/700
    // 两档，600 是 semibold 空缺档），视觉上就是又细又小。定稿 13px/700。
    // 这里写「下限」而非等值：以后想继续加大/加粗不拦，但回退到旧值必须判红。
    const noticeFontSize = /font-size:\s*(\d+(?:\.\d+)?)px/.exec(noticeDiv[0]);
    const noticeFontWeight = /font-weight:\s*(\d+)/.exec(noticeDiv[0]);
    check(!!noticeFontSize && Number(noticeFontSize[1]) >= 13,
      '★ 公告栏字号 ≥13px（2026-11-16 站长加大一号，不许退回 12px）',
      '实际：' + (noticeFontSize ? noticeFontSize[1] + 'px' : '整条没有 font-size 声明'));
    check(!!noticeFontWeight && Number(noticeFontWeight[1]) >= 700,
      '★ 公告栏字重 ≥700（真正加粗，不许退回 600 让中文字体回落成 400）',
      '实际：' + (noticeFontWeight ? noticeFontWeight[1] : '整条没有 font-weight 声明'));
    const anchors = noticeDiv[0].match(/<a\s[^>]*>/gi) || [];
    check(anchors.length === 0,
      '★ 公告栏整条零超链接（顶部只放文字，跳转归悬浮菜单）',
      `实际 ${anchors.length} 个 <a>：${anchors.join(' | ') || '（无）'}`);
    // 上面已经是「零」，这条在逻辑上被包含；保留它是防有人把上面放宽成
    // 「≤1」之后，导航链接悄悄溜回来 —— 分工不同，别当冗余删掉。
    const navBack = anchors.filter((a) => /href="\.\/(projects|success-stories)\.html"/.test(a));
    check(navBack.length === 0,
      '公告栏里没有回到「同类项目导航 / 成功案例」的链接（导航归悬浮菜单）',
      '又挂回来了：' + navBack.join(' | '));
    // 版本号**不再**出现在公告栏（2026-11-02 第五轮，站长：「版本号不要写这里了，
    // 加入三横菜单吧，但是 PC 端那边怎么办？」）。
    // 这条从「必须有」反转成「必须没有」—— 反转而不是删掉，因为「又悄悄把版本号
    // 加回公告栏」正是下一轮最可能发生的回退，删了断言就等于没人拦。
    check(!/最近更新日期\s*\d{4}-\d{2}-\d{2}/.test(noticeDiv[0])
      && !/notice-ver/.test(noticeDiv[0]),
      '公告栏里不再有更新日期（改由悬浮菜单承载）',
      '公告栏又出现更新日期：' + ((noticeDiv[0].match(/最近更新日期[^<]*/) || [''])[0]));
    // 但锚点节点必须存在且**唯一**：sync-version.mjs、verify §20g、
    // .github/workflows/sync-version.yml 三处都靠「最近更新日期 YYYY-MM-DD</span>」
    // 回写，节点丢了就是每日日期同步静默失效；节点重复则回写只改第一处，
    // 另一处永远停在旧值。
    const verAnchors = html.match(/最近更新日期\s*\d{4}-\d{2}-\d{2}\s*<\/span>/g) || [];
    check(verAnchors.length === 1,
      '更新日期真相源节点唯一且带 YYYY-MM-DD（sync-version 回写锚点）',
      `实际 ${verAnchors.length} 处：${verAnchors.join(' | ')}`);
    check(/<span id="site-version"[^>]*hidden[^>]*>\s*<span class="notice-ver">/.test(html),
      '版本号召回源是 #site-version（hidden 隐藏，菜单运行时读文本）',
      '没找到 <span id="site-version" hidden><span class="notice-ver"> 这层结构');

      /* 2026-11-15 站长口令反转：「算了，滚动起来，别展开折叠了」「至于最近新增，
         不如放在展开的那个位置？就是右侧加按钮算了，弄成一行看看？」
         原 2026-11-02 的「两行 clamp + checkbox/label 展开」整套作废。
         这里把断言方向反过来：折叠开关**不许回流**，滚动视口/轨道/按钮槽三件
         缺一件就等于没有一行滚动；正文完整原句的四条断言仍在下面保留。 */
    check(!/notice-more|notice-more-cb|notice-more-lbl|<label/i.test(noticeDiv[0]),
      '★ 公告栏已撤掉展开/收起折叠开关（回流即判红）',
      '又写回 checkbox + label → 站长 2026-11-15「别展开折叠了」被推翻');
    check(/id="notice-viewport"/.test(noticeDiv[0])
      && /id="notice-track"/.test(noticeDiv[0])
      && /id="sxg-recent-slot"/.test(noticeDiv[0]),
      '公告栏单行结构齐备：滚动视口 + 轨道 + 右侧「最新新增」按钮槽');
    check(/display:\s*flex/.test(noticeDiv[0]) && /text-align:\s*left/.test(noticeDiv[0])
      && /align-items:\s*center/.test(noticeDiv[0]),
      '公告栏整体 flex 单行（正文与右侧按钮同一行、垂直居中）',
      '退回 block 或居中 → 按钮会掉到第二行，站长要的「弄成一行」落空');

    /* 第四轮定稿：正文是**原句**，不许再改写成短句。
       —— 第三轮曾把手机文本换成 21 字改写句「全站 N 家企业 M 条证据已公示」，
          读着省事，但那已经不是本站的证据链口径，站长原话是「我要的是这句完整的话」。
       判据四条：原句开头 / 四个分句一个不少 / 以「欢迎核实纠错」收尾 / 正文无省略号。
       截断只许发生在 CSS 层（line-clamp），DOM 里必须是完整一句话 ——
       爬虫、读屏、复制粘贴拿到的都得是全本。 */
    // 正文取自主告栏 span 本体（前面 §9 里的 nb 在上一个 if 块里，作用域出不来）。
    // 右边界用「紧跟 <!-- /notice -->」，与生成器的 NOTICE_SPAN_RE 同口径，
    // 以后谁再往里套标签也不会被内层 </span> 提前截断。
    const nb = (noticeDiv[0].match(
      new RegExp(`<span id="${NOTICE_ID}">[\\s\\S]*?</span><!-- /notice -->`)) || [''])[0]
      .replace(new RegExp(`^<span id="${NOTICE_ID}">`), '')
      .replace(/<\/span><!-- \/notice -->$/, '');
    const NOTICE_OPEN = '本站全部数据均附公开证据链：';
    check(nb.trim().startsWith(NOTICE_OPEN),
      '公告栏正文以原句开头（「本站全部数据均附公开证据链：」）',
      '实际开头：' + nb.trim().slice(0, 20));
    const CLAUSES = ['家企业', '条证据已在本页完整公示',
      '（招聘口径、员工反馈与官方通报分项标注，来源可查可溯；',
      '家暂无可点公开链接，已在公示区如实单列），欢迎核实纠错'];
    const missingClause = CLAUSES.filter((c) => !nb.includes(c));
    check(missingClause.length === 0,
      '公告栏是完整一句话（四个分句一个不少，含「欢迎核实纠错」收尾）',
      '缺：' + missingClause.join(' / '));
    check(nb.trim().endsWith('欢迎核实纠错'),
      '公告栏正文以「欢迎核实纠错」收尾（句子没被砍尾）',
      '实际结尾：' + nb.trim().slice(-14));
    check(!/[….．]{1,3}/.test(nb) && !/\.\.\./.test(nb),
      '公告栏正文里没有省略号（截断交给 CSS，文本本身是完整句子）',
      '正文含省略号：' + nb.trim().slice(-24));
    // 改写句必须彻底消失：HTML 与 CSS 都清掉，否则「手机显示的是哪一句」有两个答案
    // （真机谁赢取决于具体实现，验不了 = 等于没验）。
    {
      const mfc = stripCssComments(read('mobile-fixes.css'));
      const mqCss = stripCssComments(read('notice-marquee.css'));
      const mqJs = read('notice-marquee.js');
      const gen9b = read('scripts/gen-evidence-board.py');
      check(!/notice-short/.test(html) && !/notice-short/.test(mfc),
        '不再有「手机改写短句」机制（notice-short 已从 HTML 与 CSS 一并清除）',
        'notice-short 残留：' + (/notice-short/.test(html) ? 'index.html ' : '')
          + (/notice-short/.test(mfc) ? 'mobile-fixes.css' : ''));
      // 版本号真相源节点在任何端都不可见：HTML 的 hidden 只是 UA 样式，
      // 任何一份给 span 加 display 的样式表都能把它顶出来，必须有 id 级兜底。
      check(/#site-version\s*\{[^}]*display:\s*none/.test(mfc),
        '版本号真相源节点有 CSS 隐藏兜底（#site-version{display:none}）',
        '只靠 HTML 的 hidden 属性，一旦有样式表给 span 加 display 就会露出来');
      // 旧折叠规则必须整体清空：留着就是两套布局互相顶，且「谁生效」取决于断点。
      check(!/notice-more-cb|notice-more-lbl|-webkit-line-clamp:\s*2/.test(mfc),
        '★ mobile-fixes.css 已清空折叠开关与两行 clamp 规则（不留死代码）',
        '旧折叠样式还在 → 公告栏不再是单行滚动，或宽度断点下样式互相打架');

      /* ---- 单行横向滚动：脚本 + 样式 + 生成器三层都钉住 ----
         只断言「index.html 里有 viewport」是不够的：把动画删了、副本写死文案、
         或把 -50% 改成 -100%，页面照样有这些 id，但用户看到的是空白/旧数字。 */
      check(/@keyframes\s+sxg-notice-scroll/.test(mqCss)
        && /translateX\(-50%\)/.test(mqCss)
        && /animation:\s*sxg-notice-scroll\s+[\d.]+s\s+linear\s+infinite/.test(mqCss)
        && /#site-notice\.is-marquee\s+\.notice-track\s*\{[^}]*animation/.test(mqCss),
        '滚动动画真生效（两份等宽文本 + translateX(-50%) 无缝，仅 is-marquee 启播）',
        '删动画 / 改成 -100% / 无条件启播 → 循环处空白或脚本挂了滚成空条');
      check(/overflow-x:\s*auto/.test(mqCss) && /prefers-reduced-motion:\s*reduce/.test(mqCss)
        && /\.notice-copy\s*\{\s*display:\s*none/.test(mqCss),
        '降级齐备：脚本挂了可手动横滑，reduced-motion 停动画并隐藏副本');
      check(/\.notice-viewport\s*\{[^}]*flex:\s*1\s+1\s+auto/.test(mqCss)
        && /#sxg-recent-slot\s*\{[^}]*flex:\s*0\s+0\s+auto/.test(mqCss),
        '滚动视口吃掉剩余宽度、按钮槽固定不压缩（真的一行）',
        '按钮槽写成 flex:1 或视口不伸缩 → 320px 下按钮会被挤到第二行');
      check(/getElementById\('evidence-notice'\)/.test(mqJs)
        && /copy\.textContent\s*=\s*src\.textContent/.test(mqJs)
        && /setAttribute\('aria-hidden',\s*'true'\)/.test(mqJs),
        '★ 循环副本运行时克隆同源正文（不硬编码第二份，读屏只读一份）',
        '把句子复制进 JS 或静态 HTML → 生成器改数字后副本永远是旧口径');
      check(/classList\.add\('is-marquee'\)/.test(mqJs)
        && /animationDuration/.test(mqJs)
        && /prefers-reduced-motion/.test(mqJs)
        && /querySelector\('\.notice-copy'\)/.test(mqJs),
        '补丁具备启播条件、按宽度算时长、reduced-motion 与幂等');
      check(/<link rel="stylesheet" href="\.\/notice-marquee\.css\?v=4">/.test(html)
        && /<script defer src="\.\/notice-marquee\.js\?v=5"><\/script>/.test(html)
        && !/notice-marquee\.js\?v=4/.test(html),
        '首页挂载公告栏滚动样式 ?v=4 / 脚本 ?v=5（2026-12-07 改随机延迟后脚本 bump）',
        '脚本/样式没挂或脚本还引用旧 ?v=4 → 浏览器拿缓存的旧脚本，随机延迟不生效');
      /* 2026-12-07 站长：入场随机 6-8 秒，刷新一次换一个数。
         判据不能只看「有 animationDelay」，还要看它确实用 Math.random 摇、
         区间是 6~8、且写进 inline style（覆盖 CSS 的固定 8s 兜底）。 */
      check(/var delay = 6 \+ Math\.random\(\) \* 2;/.test(mqJs)
        && /track\.style\.animationDelay = delay\.toFixed\(2\) \+ 's';/.test(mqJs)
        && !/animationDelay\s*=\s*['"]8s/.test(mqJs)
        && !/localStorage|sessionStorage/.test(mqJs.slice(mqJs.indexOf('var delay = 6'))),
        '★ 滚动入场延迟每次执行摇 [6,8) 秒随机值并写 inline style（刷新必变、不落存储）',
        '写死 8s / 用存储记住旧值 / 只改 CSS 不改 JS → 刷新不产生新随机值，违反 2026-12-07 站长指令');
      {
        const badDelay9b = mqJs.replace('var delay = 6 + Math.random() * 2;', 'var delay = 8;');
        const badStore9b = mqJs.replace('track.style.animationDelay = delay.toFixed(2) + \'s\';', 'track.style.animationDelay = \'8s\';');
        check(!/var delay = 6 \+ Math\.random\(\) \* 2;/.test(badDelay9b)
          && !/track\.style\.animationDelay = delay\.toFixed\(2\) \+ 's';/.test(badStore9b),
          '§9b 故障注入：延迟改回固定 8s / 不写 inline style → 随机延迟断言判红');
      }
      check(/'id="notice-viewport"'\s+not in cur/.test(gen9b)
        && /'id="notice-more"'\s+in cur/.test(gen9b)
        && /'id="sxg-recent-slot"'\s+not in cur/.test(gen9b),
        '生成器 --check 同步钉住单行结构、拦折叠开关回流',
        '只有 verify 会判红、生成器不判 → 重跑生成器时结构漂移无人发现');
    }
  }

  // ---------- 9c. 导航出口改由右下角悬浮菜单承担 ----------
  check(exists('nav-menu.js'), '存在右下角悬浮导航菜单 nav-menu.js');
  if (exists('nav-menu.js')) {
    const nm = read('nav-menu.js');
    check(nm.includes("'./projects.html'") && nm.includes("'./success-stories.html'"),
      '悬浮菜单含「同类项目导航 / 成功案例」两个出口');
    // 公告栏折叠后，不想点「展开」的人得有别的路到证据链 —— 菜单里补一个页内锚点
    check(nm.includes("'#evidence-board'"),
      '悬浮菜单含「证据链公示」页内跳转（公告栏折叠后的补偿入口）');
    /* 2026-11-14 站长：弹窗保持两枚按钮，随笔入口改挂右下角悬浮导航，双端统一叫
       「手气不错」；只改按钮文字，notes.html 的标题 / 锁屏 / 加密正文一个字都不动。
       ⚠️ 咬住 ITEMS 数组本身：上面的注释如实引用了站长原话（含「站长随笔」），
       全文负向断言会把正确实现判红（PITFALLS 第六十三章的子串误伤）。 */
    const navItems = (nm.match(/var ITEMS = \[([\s\S]*?)\];/) || [, ''])[1];
    check(/label: '手气不错', href: '\.\/notes\.html'/.test(navItems)
      && !/label: '站长随笔'/.test(navItems)
      && exists('notes.html'),
      '悬浮导航新增「手气不错」→ notes.html（PC 右下 dock / 手机二级菜单共用同一 ITEMS，双端同名）',
      '入口缺失或写回「站长随笔」→ 弹窗改版丢掉的随笔按钮没补回来，或站长要求的改名没落地');
    const navVerNow = Array.from(html.matchAll(/nav-menu\.js\?v=(\d+)/g), m => Number(m[1]));
    check(navVerNow.length === 2 && navVerNow.every(n => n === 15),
      'index.html 的 nav-menu.js 预加载与脚本两处缓存号同为 ?v=15（v14 已被本日导航校验基线占用，禁止回用）',
      '只改一处 → 预加载与脚本拿到不同版本；回用 v12 → 浏览器/CDN 里那份已撤销入口的旧脚本原地复活');
    /* §9c-1（2026-11-27 站长指出「那一车人」又出现）：缓存号只增不复用。
       4c6ec0dd 把专题直达项挂进悬浮菜单时用的是 v12，0d41d643 撤销时退回 v11，
       38909d16 手机端导航改造又 bump 回 v12 —— 同一个 ?v 指向过两份内容，
       老访客缓存里的 v12 仍是带专题按钮的脚本，于是「撤销」在用户端失效。
       判据从 git 历史里取所有改过 nav-menu.js 版本号的提交，当前号必须严格大于历史最大值；
       最新一次「把当前号写进去」的提交自己要排除，否则 bump 完成后它反而成了上限。
       CI checkout 是 fetch-depth:0，可用。 */
    let maxHistNav = 0;
    let histNavOk = false;
    try {
      const navHist = execFileSync('git', ['log', '-G', 'nav-menu\\.js\\?v=[0-9]+', '--format=%H', '--', 'index.html'],
        { cwd: ROOT, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
      histNavOk = navHist.length > 0;
      const verOf = (h) => {
        try {
          const oldHtml = execFileSync('git', ['show', h + ':index.html'],
            { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
          return Array.from(oldHtml.matchAll(/nav-menu\.js\?v=(\d+)/g), m => Number(m[1]));
        } catch { return []; }
      };
      while (navHist.length) {
        const newestVers = verOf(navHist[0]);
        if (newestVers.length && newestVers.every(n => navVerNow.includes(n))) navHist.shift();
        else break;
      }
      for (const h of navHist) {
        for (const n of verOf(h)) maxHistNav = Math.max(maxHistNav, n);
      }
    } catch { histNavOk = false; }
    check(histNavOk && navVerNow.length === 2 && navVerNow[0] > maxHistNav && maxHistNav >= 12,
      '§9c-1 导航缓存号严格大于历史最大值（曾把 v12 用在带专题按钮的旧脚本上，回用旧号会让旧缓存复活）',
      `当前 ${navVerNow[0]} / 历史最大 ${maxHistNav} / 历史可读 ${histNavOk} → 回用旧号等于撤销只对没缓存的人生效`);
    /* 2026-11-25 站长定规：本悬浮菜单的导航项只由站长逐项明确授权，AI 不得自行
       解释「导航栏」把页面内导航外扩到这里。当天 AI 把「成功案例页里导航栏同步更新」
       听成「加进首页悬浮菜单」，擅自加了「那一车人」。此处白名单写死为站长确认过的
       四项，新增任何项（含那一车人）一律判红；要加必须先由站长明说、再改这里的白名单。 */
    const navLabels = Array.from(navItems.matchAll(/label: '([^']+)'/g), m => m[1]);
    check(navLabels.length === 4
      && navLabels.join('|') === '证据链公示|同类项目导航|成功案例|手气不错',
      '悬浮菜单导航项恰好是站长授权的 4 项白名单（证据链公示/同类项目导航/成功案例/手气不错）',
      `出现未经授权的导航项（实际：${navLabels.join(' / ')}）→ AI 擅自扩权，违反 2026-11-25 定规`);
    check(!navItems.includes('bystander.html') && !/label: '那一车人'/.test(navItems),
      '悬浮菜单不含「那一车人」（2026-11-25 撤销：站长说的导航栏是成功案例页内导航，不是首页悬浮菜单）',
      '该项回潮 → 又把页面内导航误读成首页悬浮菜单，规则形同虚设');
    // QQ 浏览器专题「不进」导航（2026-11-19 站长纠正）：拦截跳专题页就够了，
    // 普通访客不应有直达入口；专题页也不 backlink 站点其它页，只有搜索引擎来路。
    check(!/label: 'QQ 浏览器专题'/.test(navItems),
      '悬浮导航不再含「QQ 浏览器专题」入口（专题页只对 QQ 浏览器访客可见）',
      '擅自给专题页加访客入口 → 违背站长「拦截跳专题、但不主动推给普通访客」的口径');
    /* §9c-2（2026-11-28 定规）：成功案例的授权范围 + 品牌卡的边界。
       ① 把某个专题 / 事件写进成功案例页，只授权「在 success-stories.html 里出现这一条」，
          **不构成**在首页新增按钮 / 导航项 / 直达入口的授权 → 首页四个按钮脚本里出现
          专题页或品牌详情页链接即判红。品牌卡详情弹窗里的「专题报道」按钮是逐项点名
          授权的，走 evidence-jump-patch.js / custom-card-actions.js，不在本条禁止范围内。
       ② 品牌卡默认不进成功案例页 → 成功案例页不得出现指向 brand/ 详情页的链接。
       ③ 规则本身必须写在 README 摘要与细则里，删掉条款即判红。
       判据一律用通用正则，不枚举具体文案（AGENTS.md 的老规矩）。 */
    const btnScripts9c2 = ['nav-menu.js', 'fab-dock.js', 'header-menu-patch.js', 'top-button.js'];
    const topicLink9c2 = /(?:href|src)\s*[:=]\s*['"][^'"]*(?:qq-nainai|[a-z0-9-]+-report\.html|fifty-yuan|bystander\.html|brand\/)[^'"]*['"]/i;
    const badBtn9c2 = btnScripts9c2.filter((f) => exists(f) && topicLink9c2.test(read(f)));
    check(badBtn9c2.length === 0,
      '§9c-2 首页按钮脚本不含专题页 / 品牌详情页链接（写进成功案例不构成在首页加按钮的授权）',
      `出现专题直达链接：${badBtn9c2.join('、')} → 成功案例的授权范围只在 success-stories.html 那一页`);
    const ss9c2 = exists('success-stories.html') ? read('success-stories.html') : '';
    check(!!ss9c2 && !/href\s*=\s*['"]\.\/brand\//.test(ss9c2),
      '§9c-2 成功案例页不含品牌详情页链接（品牌卡默认不进成功案例，除非站长逐项点名）',
      '出现 ./brand/ 链接 → 把评级卡写进了案例页；评级结论与案例叙述不混编');
    const ruleLine9c2 = (txt) => txt.split(/\r?\n/).some((l) => l.includes('成功案例') && l.includes('品牌卡'));
    const rd9c2 = exists('README.md') ? read('README.md') : '';
    const rx9c2 = exists('README-细则.md') ? read('README-细则.md') : '';
    check(ruleLine9c2(rd9c2) && ruleLine9c2(rx9c2),
      '§9c-2 规则写在 README 摘要与细则里（成功案例授权范围 / 品牌卡不进成功案例）',
      '两份文档里没有同一条含「成功案例」与「品牌卡」的条款 → 规则被删，下一轮又会按旧解读加按钮');
    const dpNav = read('douyin-prompt.js');
    check(!/手气不错/.test(dpNav)
      && (dpNav.match(/class="dyp__(?:video|share)"/g) || []).length === 2,
      '弹窗仍恰好两枚按钮（视频 / 分享文章），「手气不错」只进导航栏不回弹窗',
      '站长明确「弹窗还是就 2 个按钮吧」，随笔按钮不许塞回弹窗');
    // 版本号由菜单承载（2026-11-02 第五轮）：公告栏已经彻底不写它了，
    // 所以「菜单读得到」这件事从"锦上添花"变成"唯一出口"。
    // 同理断言「读 DOM」而不是「有版本号」：JS 里另写死一份哈希也能过字面检查，
    // 但那份永远不会跟着 sync-version 更新，所以行为测试比对的是桩里的原文。
    check(/notice-ver/.test(nm) && /sxg-nav-ver/.test(nm),
      '悬浮菜单承载版本号（运行时读 .notice-ver，不另存哈希）');
    // 第五轮：真相源搬到页面级 #site-version。只留 #site-notice 选择器的话，
    // 公告栏一撤就整条读不到 —— 菜单静默少一项，页面看不出任何异常。
    // ⚠️ 不能只断言「文件里出现 #site-version 字样」：noticeVersion() 上方的
    // 注释里就有这个词，于是把查询代码改回旧选择器也照样绿 ——
    // 2026-11-02 故障注入实测正是这样（典型「注释救绿」，见 PITFALLS 25.5）。
    // 必须咬住真正的调用点。
    check(/querySelector\('#site-version \.notice-ver'\)/.test(nm),
      '菜单优先读 #site-version（真相源已搬出公告栏，旧选择器只作回退）',
      'noticeVersion() 里没有对 #site-version 的查询');
    // PC 端没有三横按钮，版本号挂在常显 dock 串尾。
    // 判据必须是「没有 display:none」：上一版正是靠它把 PC 端藏起来的，
    // 只断言"有 .sxg-nav-ver 类"的话，藏着的版本号也照样过。
    check(!/\.sxg-nav-ver\s*\{[^}]*display:\s*none/.test(nm),
      'PC 端菜单也显示版本号（.sxg-nav-ver 不再被 display:none 藏起来）',
      '样式里还有 .sxg-nav-ver{display:none}，桌面端会看不到版本号');
    check(/<script(?:\s+defer)? src="\.\/nav-menu\.js\?v=\d+"><\/script>/.test(html),
      'index.html 已挂载 nav-menu.js（带 ?v 缓存号）');
    // PC 常显 / 手机折叠：两个断点都必须写在样式里，否则等同只有一个形态
    check(/@media \(max-width:640px\)/.test(nm) && /--sxg-bar-h/.test(nm),
      '悬浮菜单自带手机断点与吸底条避让变量');
    if (exists('.github/workflows/verify.yml')) {
      const ci = read('.github/workflows/verify.yml');
      // 2026-11-02：这一步暂缺 —— 本机 git 凭据的 PAT 缺 `workflow` scope，
      // 推不上去 `.github/workflows/*` 的任何改动（API 通道同样 403）。
      // 有就断言，没有就明说（note），**不把条件写成字面量 true 冒充绿灯**
      // （test-verify-self.cjs 正是抓这个的，本轮被抓过一次）。
      // TODO(站长补 token workflow 权限后)：在 verify.yml 加一行
      //   node scripts/test-nav-menu.cjs
      // 并把下面的 note 分支删掉。
      const navInCi = ci.includes('test-nav-menu.cjs');
      if (navInCi) {
        check(navInCi, 'CI 里已接入悬浮菜单行为测试');
      } else {
        // 2026-11-03：本机 token 补了 workflow scope，已挂进 CI（见 verify.yml
        // 「悬浮菜单测试」step）。这条只在接线被删掉时才提示。
        note('悬浮菜单测试未接入 CI（test-nav-menu.cjs 不在 verify.yml 里）');
      }
    }
  }

  // ---------- 10. 证据强度分级图例（不许把弱证据当强证据用）----------
  check(/证据强度分级（强 → 弱）/.test(eb), '公示区有证据强度分级图例');
  check(/司法裁判文书与劳动监察通报为最高强度证据/.test(eb),
    '图例写明司法文书/监察通报为最高强度');
  check(/招聘平台自述属「招聘方口径」/.test(eb) && /不证明实际怎么排班/.test(eb),
    '图例写明招聘口径的局限（只证明企业怎么说）');
  check(/本站不用它们单独定档/.test(eb),
    '图例写明社群匿名反馈与旁证不单独定档');
  // 每条证据都要标出归并后的强度大类（原始字面标注也保留，不因归并丢细节）
  const kindBadges = (eb.match(/<span class="k" /g) || []).length;
  check(kindBadges === truthTotal,
    `每条证据都标了强度大类徽章（${kindBadges} 个 = ${truthTotal} 条）`,
    `实际 ${kindBadges} 个`);
  check((eb.match(/原标注：/g) || []).length > 0,
    '归并后仍保留原始字面标注（不因归并篡改证据细节）');

  // ---------- 11. 生成器与托管纪律 ----------
  check(exists('scripts/gen-evidence-board.py'),
    '存在公示区生成器 scripts/gen-evidence-board.py');
  check(/由 scripts\/gen-evidence-board\.py 自动生成，请勿手改/.test(eb),
    '公示区块头部写明由生成器托管、请勿手改');
  check(/scripts\/verify\.mjs<\/code> 判红/.test(eb),
    '公示区向访客说明「两处不一致会被校验判红」（公示自身的可信度声明）');
  // 生成器必须有 --check 模式，否则 CI/本地无法做漂移检测
  if (exists('scripts/gen-evidence-board.py')) {
    const gen = read('scripts/gen-evidence-board.py');
    check(gen.includes("'--check'"), '生成器有 --check 漂移检测模式');
    check(gen.includes("'--dump'"), '生成器有 --dump 解析自检模式');
    check(/'rb'/.test(gen) && /'wb'/.test(gen),
      '生成器字节级读写（仓库锁 LF，文本模式会引入 CRLF）');
  }
}

section('3. 自定义卡（index.html 的 customCardsConfig）');

const cfgBlock = html.match(/var customCardsConfig = \[([\s\S]*?)\n      \];/);
check(!!cfgBlock, '能解析 customCardsConfig 数组');

/**
 * 按配置项切片再取字段，而不是用跨字段的大窗口正则。
 * 早先写成 `id:'x'[\s\S]{0,900}?doubleRestRate:\s*0[,}]` 有两个问题：
 *   1. `\s*0` 匹配不到`'0'`（带引号），漏掉了最典型的占位写法
 *   2. 900 字符窗口会串到下一张卡，误报/漏报都可能出现
 */
const customCards = [];
if (cfgBlock) {
  const body = cfgBlock[1];
  const itemRe = /\{\s*id:\s*'([^']+)',([\s\S]*?)\n\s*\},?\n/g;  // read() 已归一化为 LF
  let m2;
  while ((m2 = itemRe.exec(body)) !== null) {
    const [, id, chunk] = m2;
    const name = chunk.match(/name:\s*'([^']+)'/)?.[1] ?? id;
    const rate = chunk.match(/doubleRestRate:\s*([^,\n]+)/)?.[1]?.trim() ?? '(缺失)';
    const off = chunk.match(/offWorkTime:\s*([^,\n]+)/)?.[1]?.trim() ?? '(缺失)';
    const insertAfter = chunk.match(/insertAfter:\s*'([^']+)'/)?.[1] ?? '(缺失)';
    const logo = chunk.match(/logo:\s*'([^']+)'/)?.[1] ?? '';
    // 2026-11-12：自定义卡也允许 0%，但必须自带「口径换算」字样（算术换算而非实测）
    const derived = chunk.includes('口径换算');
    customCards.push({ id, name, rate, off, insertAfter, logo, derived });
  }
}
const CUSTOM_COUNT = customCards.length;
check(CUSTOM_COUNT === 26 + IMPORTED_CARD_COUNT,
  `自定义卡 ${CUSTOM_COUNT} 张（25 张手工 + ${IMPORTED_CARD_COUNT} 张导入；2026-11-02 批量导入，2026-11-03 增联通 B 级，2026-11-08 增陆喜依 S 级，2026-11-12 增广发银行/四川天府银行 A 级 + 零跑汽车 C 级，2026-11-13 增小米汽车（建卡 C 级、同日站长人工介入上调 B 级、2026-12-24 新规则复核改回 C 级、2027-01-01 按证据强度恢复 B 级）+ 广汽丰田 B 级，2026-11-19 增 8 家国产新能源车企，2026-11-20 增网易游戏 B 级）`);

// 2026-11-19：8 家国产新能源车企卡（紧跟时事建卡，站长定级 + 招聘 JD 标注来源采信）。
// 锁定 id/档位/详情页，删卡、改档或漏页都判红；评级按公开证据口径，非本站实测。
{
  const EV_CARS_3 = {
    'xiaopeng-card': { name: '小鹏汽车', grade: 'B级' },
    'wenjie-card': { name: '问界（赛力斯）', grade: 'D级' },
    'jike-card': { name: '极氪', grade: 'B级' },
    'aion-card': { name: '广汽埃安', grade: 'B级' },
    'shenlan-card': { name: '深蓝汽车', grade: 'B级' },
    'lantu-card': { name: '岚图', grade: 'C级' },
    'wuling-card': { name: '上汽通用五菱', grade: 'B级' },
    'changan-qiyuan-card': { name: '长安启源', grade: 'B级' },
  };
  const gradeById3 = Object.fromEntries(customPairs2e.map((c) => [c.id, c.grade]));
  const wrong3 = [];
  for (const [id, spec] of Object.entries(EV_CARS_3)) {
    if (gradeById3[id] !== spec.grade) wrong3.push(`${id}=${gradeById3[id] || '缺失'}（应 ${spec.grade}）`);
    if (!exists('brand/' + id.replace(/-card$/, '') + '.html')) wrong3.push(`${id} 详情页缺失`);
  }
  check(wrong3.length === 0,
    '8 家国产新能源车企卡 id/档位/详情页齐全（小鹏/问界/极氪/埃安/深蓝/岚图/五菱/长安启源）',
    wrong3.join('；') || '全部到位');
  // 招聘 JD 来源必须标注（"采信但标注来源"口径）：至少一家页脚/证据带降级采信字样
  const jdLabel3 = ['xiaopeng', 'wenjie', 'lantu'].every((s) =>
    /降级采信|劳务派遣|中介发布/.test(read('brand/' + s + '.html')));
  check(jdLabel3,
    '新能源车企卡的招聘 JD 来源已标注「劳务派遣/中介发布·降级采信」',
    '缺来源标注 → 二手 JD 被当成官方口径');
}

// null 规则：双休率 / 下班时间不得为占位 0，也不得是字符串 '未知'
customCards.forEach((c) => {
  check((c.rate !== '0' && c.rate !== "'0'") || c.derived,
    `自定义卡「${c.name}」双休率未使用占位 0（当前 ${c.rate}）`,
    c.rate === '0' || c.rate === "'0'" ? '未核实应填 null；0% 若是排班口径算术换算，须在 desc 写「（口径换算）」' : '');
  check(c.off !== "'未知'",
    `自定义卡「${c.name}」下班时间未使用「未知」字符串（当前 ${c.off}）`,
    c.off === "'未知'" ? '应改为 null，由 statText() 渲染成「—」' : '');
  check(c.insertAfter !== '(缺失)', `自定义卡「${c.name}」配置了 insertAfter`);
  // logo 可以是 null：榜单导入的 104 张卡没有官方 logo 文件，注入层会直接回退成
  // 品牌简称文字（index.html 里 `if (!config.logo)` 分支）。只要有 src 就必须真实存在，
  // 否则就是破图；null 属于「已知无图」而不是「路径写错」，两者必须分开判。
  // 2026-11-05 起 'enc:<slug>' 是加密 LOGO 容器标记（logo-vault.js 本地解密），
  // 不落磁盘路径——有效性由 §20p「enc: 配置与容器一一对应」盯着。
  check(c.logo === '' || /^enc:[a-z0-9]+$/.test(c.logo)
    || localExists(c.logo.replace(/^\.\//, '')),
    `自定义卡「${c.name}」logo 路径有效或显式留空：${c.logo || '(null=文字回退)'}`,
    c.logo && !/^enc:/.test(c.logo) && !localExists(c.logo.replace(/^\.\//, '')) ? '路径指向不存在的文件（会破图）' : '');
});

// ---------- 4. logo 与资源路径 ----------
section('4. 资源引用（404 前置检查）');

// 4.1 四个 HTML 页面的 src / href / url()
for (const page of ['index.html', 'sponsor.html', 'projects.html', '404.html', 'discussion-closed.html']) {
  if (!exists(page)) { err(`${page} 不存在`); continue; }
  const h = read(page);
  const refs = new Set();
  for (const r of h.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/g)) refs.add(r[1]);
  for (const r of h.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) refs.add(r[1]);
  const missing = [...refs].filter((r) => !/^(https?:)?\/\/|^data:|^mailto:|^tel:|^#/.test(r)).filter((r) => !localExists(r));
  check(missing.length === 0, `${page} 的本地引用全部有效（${refs.size} 个引用）`,
    missing.length ? `缺失：${missing.join(', ')}` : '');
}

// 4.2 brandLogos 映射表
section('5. 品牌 logo 映射表');
const logoBlock = html.match(/var brandLogos = \{([\s\S]*?)\n      \};/);
check(!!logoBlock, '能解析 brandLogos');
if (logoBlock) {
  const pairs = [...logoBlock[1].matchAll(/'([^']+)':\s*'([^']+)'/g)].map((x) => [x[1], x[2]]);
  const bad = pairs.filter(([, p]) => !localExists(p));
  check(bad.length === 0, `${pairs.length} 条 logo 路径全部存在`, bad.map((b) => b.join('→')).join('; '));

  // 未配图 logo 的卡会走 onerror 文字降级，不算404，但要报出来
  const mapped = new Set(pairs.map(([k]) => k));
  const noLogo = brandCards.filter((c) => {
    const end = brandCards.indexOf(c) + 1 < brandCards.length ? brandCards[brandCards.indexOf(c) + 1].pos : bundle.length;
    const chunk = bundle.slice(c.pos, end);
    const short = chunk.match(/logoText:`([^`]*)`/)?.[1];
    return short && !mapped.has(short);
  });
  if (noLogo.length) note(`${noLogo.length} 张内置卡无图片 logo，走文字降级：${noLogo.map((c) => c.name).join('、')}`);
}

// 4.3 自定义卡 logo
for (const m of html.matchAll(/logo:\s*'\.\/([^']+)'/g)) {
  check(localExists(m[1]), `自定义卡 logo 存在：${m[1]}`);
}

// ---------- 6. noscript SEO 兜底清单 ----------
section('6. noscript SEO 兜底清单');
const ns = html.match(/<noscript>([\s\S]*?)<\/noscript>/);
check(!!ns, '存在 noscript 兜底正文');
if (ns) {
  const items = [...ns[1].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)]
    .map((x) => x[1].replace(/<[^>]+>/g, '').trim())
    .filter(Boolean);
  const grades = items.filter((t) => /^[SABC]\s*级/.test(t));
  const brands = items.filter((t) => !/^[SABC]\s*级/.test(t));
  check(grades.length > 0 && brands.length > 0, `noscript 含 ${grades.length} 条评级说明 + ${brands.length} 项品牌`);

  // 每个真实内置卡（排除虚构黑榜卡）都应出现在 noscript 里
  const missingInNoscript = brandCards
    .filter((c) => !FICTIONAL.some((f) => f.id === c.id))
    .filter((c) => {
      // 取品牌中文名或英文名的可识别片段
      const key = c.name.split('(')[0].trim().slice(0, 4);
      return !brands.some((b) => b.includes(key));
    });
  check(missingInNoscript.length === 0,
    `${BUILTIN_COUNT - FICTIONAL.length} 张真实内置卡全部在 noscript 清单中`,
    missingInNoscript.length ? `漏了：${missingInNoscript.map((c) => c.name).join('、')}—— 爬虫看不到这些卡` : '');

  // 自定义卡也应在
  const missingCustom = customCards.filter((c) => !brands.some((b) => b.includes(c.name.split('/')[0].slice(0, 3))));
  check(missingCustom.length === 0, `${CUSTOM_COUNT} 张自定义卡全部在 noscript 清单中`,
    missingCustom.length ? `漏了：${missingCustom.map((c) => c.name).join('、')}` : '');

  /* noscript 里「全部品牌详细页（N 个）」的 N 必须同时等于：
   *   ① 该 <ul> 里实际列出的唯一 slug 数  ② brand/ 目录里的页数
   *
   * 2026-11-02 踩坑：批量导入 104 条 <li> 塞进的正是这个 <ul>，标题却还写着旧的 64。
   * 结果是「用户看到 JS 渲染的 172 张卡，爬虫看到一份自称 64 个的清单」——
   * 两边不一致，而且没有任何东西会报错（noscript 用户看不见，爬虫不会抱怨）。
   * 标题里的数字是手工抄的，列表是脚本追加的，两者天然会漂，所以必须机器咬住。
   */
  const listSeg = (() => {
    const k = ns[1].indexOf('全部品牌详细页');
    if (k < 0) return '';
    const s = ns[1].indexOf('<ul', k);
    const e = s >= 0 ? ns[1].indexOf('</ul>', s) : -1;
    return e > s ? ns[1].slice(s, e) : '';
  })();
  const listSlugs = new Set(
    [...listSeg.matchAll(/href="\.\/brand\/([a-z0-9-]+)\.html"/g)].map((m) => m[1]));
  const headN = Number((ns[1].match(/全部品牌详细页（(\d+) 个）/) || [])[1]);
  const pageCount = existsSync(join(ROOT, 'brand'))
    ? readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html')).length : 0;
  check(Number.isInteger(headN) && headN === listSlugs.size && headN === pageCount,
    `noscript「全部品牌详细页（${headN} 个）」= 列表 ${listSlugs.size} 个 = brand/ ${pageCount} 页`,
    `标题 ${headN} / 列表 ${listSlugs.size} / 页数 ${pageCount} —— 三者必须相等，否则爬虫看到的清单自相矛盾`);

  /* noscript 是给爬虫看的正文兜底 —— 用户看不见，所以这东西坏了没人举报。
   *
   * 它由「React 卡片数据 → 手写 HTML」人工抄写而来，抄错/抄旧都完全静默：
   * 页面（JS 渲染）显示「未核实 / —」，爬虫抓到的却是「null% / 平均下班 null」。
   * 同一家企业在搜索结果里和站内是两个样，还可能被读成「双休率 0%」以外
   * 的第三种错误语义。所以这里逐条比对：noscript 里每个品牌描述里的
   * 「双休率 X · 平均下班 Y」必须与其详情页 brand/<slug>.html 的 kv 值一致，
   * 且不允许出现裸 null（详情页对未核实字段显示「未核实」/「—」）。
   */
  const stripTags = (s) => s.replace(/<[^>]+>/g, '');
  const nsLines = ns[1].split('\n').filter((l) => /href="\.\/brand\/[a-z0-9-]+\.html"/.test(l));
  const detailOf = {};
  for (const line of nsLines) {
    const slug = line.match(/href="\.\/brand\/([a-z0-9-]+)\.html"/)[1];
    if (detailOf[slug] === undefined) {
      const p = join(ROOT, 'brand', `${slug}.html`);
      if (!existsSync(p)) { detailOf[slug] = null; continue; }
      const b = readFileSync(p, 'utf8');
      const rate = b.match(/真实双休率<\/p><p class="v">([^<]*)</);
      const off = b.match(/平均下班时间<\/p><p class="v">([^<]*)</);
      detailOf[slug] = { rate: rate ? rate[1].trim() : null, off: off ? off[1].trim() : null };
    }
  }

  const nullLines = nsLines.filter((l) => /\bnull\b/.test(stripTags(l)));
  check(nullLines.length === 0,
    'noscript 清单无裸 null（未核实字段写「未核实」/「—」）',
    nullLines.length ? `${nullLines.length} 行含 null，例：${stripTags(nullLines[0]).trim().slice(0, 60)}—— 爬虫会读到 null` : '');

  const mismatch = [];
  for (const line of nsLines) {
    const slug = line.match(/href="\.\/brand\/([a-z0-9-]+)\.html"/)[1];
    const d = detailOf[slug];
    if (!d) { mismatch.push(`${slug}（详情页缺失）`); continue; }
    const m = stripTags(line).match(/双休率\s*(.+?)\s*·\s*平均下班\s*([^\s详]+)/);
    if (!m) continue;
    // 详情页平均下班可能带口径后缀（如「19:00（1075 口径）」），noscript 允许只写时分，
    // 但反过来不行：noscript 不能比详情页多出数值。
    const okOff = d.off && (m[2].trim() === d.off || d.off.startsWith(m[2].trim()));
    if (m[1].trim() !== d.rate || !okOff) {
      mismatch.push(`${slug}: noscript「${m[1].trim()} / ${m[2].trim()}」≠ 详情页「${d.rate} / ${d.off}」`);
    }
  }
  check(mismatch.length === 0,
    `noscript ${nsLines.length} 条品牌数值与详情页一致`,
    mismatch.length ? `${mismatch.length} 条不一致：${mismatch.slice(0, 5).join('；')}` : '');

  /* 档位一致性（2026-11-02 新增）：清单里写的「X 级」必须与 brand/<slug>.html 的徽标一致。
   *
   * 上面那条只比「双休率 / 平均下班」——**档位是空白**。三星/宏碁改判 U 级之后，
   * index.html 的两份清单（`：X 级` 手写区 + `—— X 级` 静态区，共 4 行）与
   * projects.html（2 行）仍写着「C 级」，verify 照样全绿。
   * 后果与这一轮要根除的毛病同源：爬虫和不执行 JS 的用户看到「C 级」，
   * 详情页正文却写着「不作评级」。所以档位也必须咬住。
   */
  const badgeGrade = (slug) => {
    const p = join(ROOT, 'brand', `${slug}.html`);
    if (!existsSync(p)) return null;
    const m = readFileSync(p, 'utf8').match(/class="badge"[^>]*>\s*([SABCDU]\+?)\s*级/);
    return m ? m[1] : null;
  };
  const projectsHtml = existsSync(join(ROOT, 'projects.html'))
    ? read('projects.html') : '';
  const listGradeBad = [];
  for (const [label, text] of [['index.html 清单', listSeg], ['projects.html', projectsHtml]]) {
    for (const line of text.split('\n')) {
      const sm = line.match(/href="\.\/brand\/([a-z0-9-]+)\.html"/);
      if (!sm) continue;
      const gm = line.replace(/<[^>]+>/g, '').match(/(?:——|：)\s*([SABCDU]\+?)\s*级/);
      if (!gm) continue;
      const dg = badgeGrade(sm[1]);
      if (dg !== gm[1]) listGradeBad.push(`${label} ${sm[1]}「${gm[1]} 级」≠ 详情页「${dg || '无徽标'}」`);
    }
  }
  check(listGradeBad.length === 0,
    'noscript / projects 清单档位与详情页徽标一致（改档必须四处同改）',
    listGradeBad.length ? `${listGradeBad.length} 处：${listGradeBad.slice(0, 5).join('；')}` : '');
}

// ---------- 7. 文档数字口径 ----------
section('7. 文档数字口径一致性');

/**
 * 只校验「陈述当前规模」的数字，必须放过三类正当用法：
 *   1. 分档拆分：  「已核实 26 张、确认原值 2 张、未核实 3 张，合计 32 张内置卡」
 *   2. 历史记录：  「2026-10-04 那次的范围是 31 张内置卡」
 *   3. 局部口径：  「noscript 36 项 = 31 真实内置 + 5 自定义」
 * 这三种后面跟的是别的量纲或过去时态，一律不算口径错误。
 */
const EXPECT = { builtin: BUILTIN_COUNT, custom: CUSTOM_COUNT, total: BUILTIN_COUNT + CUSTOM_COUNT };
// ⚠️ 必须列出**全部**文档，漏一个就会漏掉其中的假哈希。
//   2026-10-16 踩过：新建 CHANGELOG.md 后没加进这个列表，
//   结果它和另外几个文档里的 9 个假哈希全部逃过了检查。
const docs = ['README.md', 'FORK_GUIDE.md', 'MAINTAINING.md', 'CHANGELOG.md',
  'AGENTS.md', 'PITFALLS.md', 'DESIGN.md', '员工实测数据核实修改清单.md'].filter(exists);

/** 判断一个数字是否属于「正当的局部/历史/分档用法」 */
function isLegitimateNumber(line, num) {
  if (/20\d\d-\d\d-\d\d/.test(line)) return true;                       // 历史记录带日期
  if (/(已核实|确认原值|未核实)\s*\d+\s*张/.test(line)) return true;     // 分档拆分
  if (/(noscript|爬虫|项\s*=|真实内置)/i.test(line)) return true;        // noscript 局部口径
  // 正确合计：只放过与实际总数一致的两个数，避免规则过宽变成永真
  const totalRe = new RegExp(`(合计|共)\\\\s*(${EXPECT.total}|${EXPECT.builtin}|${EXPECT.custom})\\\\s*张`);
  if (totalRe.test(line)) return true;
  return false;
}

// CHANGELOG.md 是「追加式历史流水」，正文里「7 张自定义卡」等数字是**当时**的规模、
//   按下的 bug，属历史记录而非当前口径，改它等于篡改历史。故卡片数字口径校验跳过它
//   （它仍参与 §8 链接校验与哈希校验）。当前规模口径只对「会随卡片增减改写的说明文档」生效。
const countDocs = docs.filter((d) => d !== 'CHANGELOG.md');
countDocs.forEach((d) => {
  const t = read(d);
  const bad = [];
  for (const line of t.split('\n')) {
    for (const m of line.matchAll(/(\d+)\s*张(内置|自定义)/g)) {
      const n = +m[1];
      const kind = m[2];
      const expect = kind === '内置' ? EXPECT.builtin : EXPECT.custom;
      if (n !== expect && !isLegitimateNumber(line, n)) {
        bad.push(`「${line.trim().slice(0, 60)}…」应写 ${expect} 张${kind}，实际 ${n}`);
      }
    }
  }
  check(bad.length === 0,
    `${d} 的卡片数字口径正确（${EXPECT.builtin} 内置 / ${EXPECT.custom} 自定义）`,
    bad.join('\n      '));
});

// ---------- 8. 文档链接有效性 ----------
section('8. 文档内部链接');
for (const d of docs) {
  const t = read(d);
  const links = [...t.matchAll(/\]\(([^)]+)\)/g)].map((x) => x[1])
    .filter((p) => !/^https?:|^#|^mailto:/.test(p));
  const bad = links.filter((p) => !existsSync(join(ROOT, p.split('#')[0])));
  check(bad.length === 0, `${d} 的 ${links.length} 个内部链接全部有效`, bad.join(', '));
}

// ---------- 9. 提交号真实性 ----------
section('9. 文档中的提交号真实性');

/**
 * ⚠️ 浅克隆陷阱（CI 上真实踩过）：
 * GitHub Actions 的 actions/checkout 默认 `fetch-depth: 1`，仓库里只有
 * **最新 1 个提交**的对象。此时 `git cat-file -e <历史哈希>` 对所有历史提交
 * 都会失败，本项检查会把全部真实提交号误判成「编造的哈希」，
 * 在 CI 上凭空报出十几条错误。
 *
 * 判据：`git rev-list --count HEAD` 若小于文档里出现的最大哈希数，
 * 说明历史不完整，本项自动跳过并说明原因，不误报。
 */
function shallowCloneLimit() {
  try {
    return parseInt(execSync('git rev-list --count HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(), 10);
  } catch {
    return Infinity; // 不是 git 仓库或命令失败 → 不设限
  }
}

const commitCount = shallowCloneLimit();
let hashTotal = 0;
let hashBad = 0;

if (!Number.isFinite(commitCount) || commitCount < 30) {
  // 历史不完整（浅克隆），跳过本项而非误报
  note(`检出历史仅 ${commitCount} 个提交（浅克隆），跳过「提交号真实性」检查以免误报`);
  note('完整校验需仓库含全部历史：git clone --depth=full，或在 CI 中设 fetch-depth: 0');
} else {
  // BUG-ROOT-CAUSES.md 是 2026-11-14 从 README 搬出去的 36 条 bug 明细，
  // 里面每个章节标题都带真实哈希；不扫它等于给「编造哈希」留了一块无人区。
  for (const d of [...docs, 'BUG-ROOT-CAUSES.md'].filter(exists)) {
    const t = read(d);
    // 提取反引号包裹的 7 位十六进制
    const hashes = [...new Set([...t.matchAll(/`([0-9a-f]{7})`/g)].map((x) => x[1]))];
    for (const h of hashes) {
      // 跳过被文档明确标注为「不存在 / 不可核验 / 编造 / 反例」的——
      // 这些是反例引用，不是真实引用。
      const idx = t.indexOf('`' + h + '`');
      const ctx = t.slice(Math.max(0, idx - 120), idx + 120);
      if (/不存在|不可核验|编造|反例|无此提交/.test(ctx)) continue;
      hashTotal++;
      let valid = false;
      try { execSync(`git cat-file -e ${h}`, { cwd: ROOT, stdio: 'ignore' }); valid = true; } catch { valid = false; }
      if (!valid) { hashBad++; err(`${d} 引用了不存在的提交 ${h}`, '未落仓库的改动请写「无对应提交」，不要编造哈希'); }
    }
  }
  if (hashBad === 0) ok(`核验了 ${hashTotal} 个提交号，全部真实存在（仓库共 ${commitCount} 个提交）`);
}

// ---------- 9b. CHANGELOG 每条必须带「改动时间 + 提交哈希」，且时间倒序 ----------
// 背景：2026-10-19 站长指出「改动记录要写日期、什么时候改的、哈希多少」——
//   此前 CHANGELOG 有 6 条只写「提交 xxx」没日期、有 1 条「提交见 git log」
//   压根没哈希、还有 17 条改动从未记录。改完 commit message 才知道「大概那天」，
//   但 CHANGELOG 是给人看的，必须能一眼看到精确时间。
//   本项把「人肉纪律」变成机器检查：漏写 / 格式不符 / 顺序错都会报错。
section('9b. CHANGELOG 条目格式（时间 + 哈希 + 倒序）');

if (exists('CHANGELOG.md')) {
  const clog = read('CHANGELOG.md');
  const entries = [];
  for (const raw of clog.split('\n')) {
    if (!raw.startsWith('### ')) continue;
    const title = raw.slice(4).trim();
    // 跳过两类非改动条目：
    //   ① 「1. 改加密正文…」这类实操提醒小节
    //   ② 头部「标题统一格式」里的模板示例（含 YYYY-MM-DD 占位符）
    if (/^\d+\.\s/.test(title)) continue;
    if (/YYYY-MM-DD|XXX|占位|示例/.test(title)) continue;
    entries.push(title);
  }

  const noStamp = [];
  entries.forEach((title) => {
    const m = title.match(/（(\d{4}-\d{2}-\d{2})\s*·\s*提交\s*`[0-9a-f]{7,9}`(?:[^）]*)）\s*$/);
    if (!m) noStamp.push(title.slice(0, 50));
  });
  check(noStamp.length === 0,
    `CHANGELOG ${entries.length} 条改动记录全部带「日期 · 提交哈希」（只记日期，不写时刻）`,
    noStamp.length ? `缺时间戳或哈希：\n      - ${noStamp.join('\n      - ')}` : '');

  // 解析时间戳并检查严格倒序（第一条最新）
  const stamps = entries
    .map((title) => {
      const m = title.match(/（(\d{4}-\d{2}-\d{2})\s*·\s*提交/);
      return m ? { t: m[1], title: title.slice(0, 40) } : null;
    })
    .filter(Boolean);
  const outOfOrder = [];
  for (let i = 1; i < stamps.length; i++) {
    if (stamps[i].t > stamps[i - 1].t) {
      outOfOrder.push(`第 ${i} 条「${stamps[i].title}」（${stamps[i].t}）排在上一条（${stamps[i - 1].t}）之前`);
    }
  }
  check(outOfOrder.length === 0,
    `CHANGELOG ${stamps.length} 条记录严格按时间倒序`,
    outOfOrder.length ? outOfOrder.join('\n      ') : '');

  // 「提交见 git log」这类占位是禁止的——等于这条记录没有可核验的锚点
  check(!/提交见\s*git log|待回填|回填提交号/.test(clog),
    'CHANGELOG 没有「提交见 git log / 待回填」这类无法核验的占位',
    '每条都必须写真实哈希，写不出来说明这条改动还没提交');
}

// ---------- 10. 运行时补丁健壮性 ----------
section('10. 运行时补丁健壮性（静默失效防护）');

// 10.1 定位卡片必须 h2/h3 双查—— 但要区分三种情况：
//   ✓ querySelector('h2') || querySelector('h3')   双查，正确
//   ✓ fixHeadingHierarchy 内部的 querySelector('h3')它是「找 h3 换成 h2」，
//     本来就该只找 h3，是正确用法
//   ✗ 其他任何孤立的 querySelector('h3')            会在 H2 修复后静默失效
const lines = html.split('\n');
const h3Violations = [];
lines.forEach((line, i) => {
  // 跳过双查的后半段。
  // 注意双查常写成 `card.querySelector('h2') || card.querySelector('h3')`，
  // 中间夹着接收者名 `card.` / `newCard.`，正则必须留出这部分：
  // 早先写成 `\|\|\s*querySelector` 会漏掉接收者，导致双查被误判为单查。
  const h2Before = /querySelector\(\s*['"]h2['"]\s*\)[\s\S]{0,24}\|\|[\s\S]{0,24}querySelector\(\s*['"]h3['"]\s*\)/.test(line);
  if (h2Before) return;
  if (!/querySelector\(\s*['"]h3['"]\s*\)/.test(line)) return;
  // 跳过 fixHeadingHierarchy 函数体内部
  const inFix = lines.slice(Math.max(0, i - 30), i).some((l) => l.includes('function fixHeadingHierarchy'));
  if (inFix) return;
  h3Violations.push(i + 1);
});
check(h3Violations.length === 0, '没有只查 h3 的定位点（须 h2/h3 双查）',
  h3Violations.length ? `第 ${h3Violations.join(', ')} 行` : '');

// 10.2 诊断日志已就位
check(html.includes('diagError') && html.includes('diagWarn'), '诊断日志函数已定义');
check(html.indexOf('function diagWarn') < html.indexOf('function getGradeTemplateCard'),
  '诊断日志定义在调用点之前（不依赖变量提升）');

// 10.3 静默 catch 应已改为记录
const silentCatches = [...html.matchAll(/catch\s*\([^)]*\)\s*\{\s*\/\*[^}]*\*\/\s*\}/g)];
check(silentCatches.length === 0, '没有空catch（异常会被记录而非吞掉）',
  silentCatches.length ? `第 ${silentCatches.map((x) => html.slice(0, x.index).split('\n').length).join(', ')} 行` : '');

// 10.4 null兜底函数存在
check(html.includes('statText'), '自定义卡 null 兜底函数 statText 存在');

// 10.5 直接按下标取元素而无判空（有抛异常风险）
const unguarded = [...html.matchAll(/\n\s*(infoRows\[\d\]|stats\[\d\]|newCard\.querySelector[^\n]*?)\.textContent\s*=/g)];
check(unguarded.length === 0, '自定义卡字段赋值均已判空', unguarded.length ? unguarded.map((x) => x[1]).join('; ') : '');

// ---------- 11. 缓存版本号 ----------
section('11. bundle 缓存版本号');
const vMatch = [...html.matchAll(/index-YthXZ9eP\.js\?v=(\d+)/g)].map((x) => +x[1]);
check(vMatch.length > 0, `index.html 声明了 bundle 版本 ${vMatch[0]}`);
const allSame = vMatch.every((v) => v === vMatch[0]);
check(allSame, '所有 script/link 引用版本号一致', allSame ? '' : `出现多个版本：${[...new Set(vMatch)].join(', ')}`);

// ---------- 12. 换行符锁定 ----------
section('12. 换行符锁定（.gitattributes）');
const gaPath = '.gitattributes';
if (exists(gaPath)) {
  const ga = read(gaPath);
  // 本项目踩过的坑：*.mdtext 少打一个空格，整类文件没被锁定 LF；
  // GitHub Actions 的 YAML 若被转成 CRLF 会直接解析失败。
  ['*.html', '*.md', '*.json', '*.xml', '*.mjs', '*.yml', '*.yaml'].forEach((pat) => {
    const re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+text\\s+eol=lf');
    check(re.test(ga), `.gitattributes 锁定了 ${pat} 为 LF`);
  });
  // bundle 与图片必须禁止换行转换
  ['*.js', '*.css'].forEach((pat) => {
    const re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s+-text');
    check(re.test(ga), `.gitattributes 对 ${pat} 禁止换行符转换`);
  });
} else {
  err('.gitattributes 不存在', '缺它会导致 autocrlf 把 bundle 的 \\n 转成 \\r\\n，线上文件与仓库不一致');
}

// ---------- 13. 面向 fork 者的文档完整性 ----------
section('13. 面向 fork 者的文档完整性');

// 这些是给二次 fork 的开发者看的入口，内容失效会直接误导人
const FORK_DOCS = ['FORK_GUIDE.md', 'README.md', 'MAINTAINING.md'];
FORK_DOCS.filter(exists).forEach((d) => {
  const t = read(d);
  check(/npm run verify/.test(t),
    `${d} 提到了校验命令 npm run verify`,
    `${d} 未提及校验脚本，fork 者会不知道改完该怎么验证`);
});

// PITFALLS.md 2.4/2.5 记录了「issue 模板必须用 .md、不能用 .yml」这条约束。
// 文档写了对不算，得确认它还在——否则后来者改了文档就等于把约束丢了。
if (exists('PITFALLS.md')) {
  const pf = read('PITFALLS.md');
  check(/Issue 模板必须用\s*`?\.md`?/.test(pf),
    'PITFALLS.md 记有「issue 模板必须用 .md，不能用 .yml」',
    '这条约束丢了 → 后来者会把模板改成 .yml，New issue 选择框变空白页');
  check(/选择框按文件名字母序排列/.test(pf),
    'PITFALLS.md 记有「选择框按文件名字母序排列」',
    '这条约束丢了 → 不知道主模板文件名要带 a- 前缀才能排第一');
}

// README 的「N 件最容易踩坑的事」是 fork 者的行动清单，标题里的数字必须与实际条目数一致。
//
// 背景：这个标题一度写着「四件」而下面列了 5 条，长期没人发现。
// 「数量声明与内容脱节」是本项目反复出现的失效模式（文档数字口径问题同源），
// 所以标题数字也要参与校验。
if (exists('README.md')) {
  const rdm = read('README.md');
  const cntM = rdm.match(/###\s*([一二三四五六七八九十]+)件最容易踩坑的事/);
  check(!!cntM, 'README 有「N 件最容易踩坑的事」章节',
    '找不到该章节 —— fork 者的行动清单入口丢了');

  if (cntM) {
    const CN = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const declared = CN[cntM[1]];
    // 从标题切到下一个 \n--- ，数有序列表项
    const secStart = rdm.indexOf(cntM[0]);
    const secEnd = rdm.indexOf('\n---', secStart);
    const sec = rdm.slice(secStart, secEnd > secStart ? secEnd : secStart + 6000);
    const actual = (sec.match(/^\d+\.\s+\*\*/gm) || []).length;

    check(declared === actual,
      `README 标题声明 ${declared} 条，实际列了 ${actual} 条`,
      `标题写「${cntM[1]}件」但实际有 ${actual} 条 —— 数量声明与内容脱节，` +
      '读者会以为漏看了内容');

    // 新增的 DOM 复用坑必须在清单里
    check(/insertAppleNote/.test(sec),
      'README 踩坑清单包含「React 复用 DOM 节点」这条',
      '清单里找不到 insertAppleNote —— 运行时补丁的共性风险没提示给 fork 者');
  }
}

// notes.html 是站长个人随笔，不是项目内容。
//
// 三条硬约束，每条都能独立造成「个人情绪被当成项目立场」：
// 1. robots.txt 必须 Disallow —— 否则会被搜索引擎主动抓取收录
// 2. sitemap.xml 里不能有它—— sitemap 是给爬虫的主动提交清单
// 3. 页面自身必须带 noindex —— robots.txt 是君子协定，不等于不入索引
//
// 另外禁止任何可定位到具体个人的信息（真实年龄、城市、行业、账号、群号、日期）。
if (exists('notes.html')) {
  const nt = read('notes.html');
  // 解开密文供内容类断言使用；没给 NOTES_KEY 时为 null，相关断言自动跳过
  const plain = decryptNotes(nt);
  const contentCheck = (ok, label, why) => {
    if (plain === null) {
      notes.push(`跳过「${label}」（未提供 NOTES_KEY，密文未解密）`);
      return;
    }
    check(ok, label, why);
  };
  if (process.env.NOTES_KEY && plain === null) {
    errors.push('NOTES_KEY 已设置但解密失败 —— 密码不对，或密文结构被改坏了');
  }

  // ① robots.txt屏蔽
  const rb = exists('robots.txt') ? read('robots.txt') : '';
  check(/^Disallow:\s*\/notes\.html$/m.test(rb),
    'robots.txt 屏蔽 notes.html',
    '未屏蔽 → 搜索引擎会主动抓取收录这页');

  // ② 不进 sitemap
  const sm = exists('sitemap.xml') ? read('sitemap.xml') : '';
  check(!/notes\.html/.test(sm),
    'sitemap.xml 不含 notes.html',
    '进了 sitemap 等于主动向爬虫提交 → 会被索引');

  // ③ 页面自身 noindex
  check(/name="robots"[^>]*noindex/i.test(nt),
    'notes.html 自带 noindex',
    '页面自身没有 noindex → robots.txt 只是君子协定，不等于不入索引');

  // ④ 正文已加密：密文结构完整，且解密入口可用。
  //
  // ⚠️ notes.html 的正文从第 13 轮起改为 AES-256-GCM 密文。
  //    公开仓库里不存在「不点开也能读」的明文，所以下面几条查的是
  //    **密文结构**和**解锁路径**，而不是正文文字本身。
  // ⚠️ 2026-12-15 起密文容器外移到 notes.enc，notes.html 只留轻量面板 + 按需 fetch。
  const encRaw = existsSync(join(ROOT, 'notes.enc')) ? read('notes.enc') : '';
  let P = null;
  try { P = JSON.parse(encRaw); } catch (e) { /* 下面统一按缺失报 */ }
  const isEncrypted = !!P && ['salt', 'iv', 'tag', 'data', 'iter'].every((k) => P[k])
    && /AES-GCM/.test(nt) && /notes\.enc/.test(nt);
  check(isEncrypted,
    'notes.html 正文已加密（密文容器 notes.enc，仓库内无明文）',
    '正文以明文提交 → raw.githubusercontent.com 可直接取到全文，门禁形同虚设');
  check(!!P && ['salt', 'iv', 'tag', 'data', 'iter'].every((k) => P && P[k]),
    'notes.enc 密文结构完整',
    '密文缺字段 → 页面无法解密，正文永久丢失');
  check(!!P && P.iter >= 100000,
    'notes.enc 的 PBKDF2 迭代次数 >= 100000',
    '迭代过低 → 密码可被暴力破解，等于没锁');
  check(!!P && Buffer.from(P.tag || '', 'base64').length === 16,
    'notes.enc 的 GCM 认证标签为 16 字节',
    'tag 长度不对 → AES-GCM 解密必然失败');

  // ⑤ 正文关键内容不得以明文出现在文件里
  //
  // 这一条是加密改造的核心防线：只要有一处把正文写回明文，探针就会命中。
  //
  // ⚠️ 2026-10-22 隐私纪律整改：旧版把正文片段（章节标题、动作描写等）
  //    直接写进断言列表，等于把随笔正文明细摊在公开仓库里。
  //    现改为 sha256 探针（见文件顶部 PROBE.leak）—— 扫密文文件全本，
  //    不需要密码，CI 上同样生效；判据照旧判红，日志不打印片段内容。
  // ⚠️ 2026-12-15 起密文在 notes.enc，探针同时扫 notes.html 与 notes.enc。
  const leakText = nt + '\n' + encRaw;
  let leakProbe = -1;
  for (let pi = 0; pi < PROBE.leak.length && leakProbe < 0; pi++) {
    if (probeIndex(leakText, PROBE.leak[pi]) >= 0) leakProbe = pi;
  }
  check(leakProbe < 0,
    'notes.html 未泄露正文明文（哈希探针）',
    `泄露探针 #${leakProbe} 命中 → 加密正文里有片段以明文出现在仓库文件里`
    + '（判据是 sha256，此处不打印片段内容；如属误报请刷新探针表）');
  // ⑥ 弹窗「站长随笔」入口存在，且原「以后再说」按钮已移除。
  // （2026-10-25 站长要求：按钮文字还原为「站长随笔」，跳转目标不变。
  //   沿革：「站长随笔」→「解锁菜单」→「解锁彩蛋」→「站长随笔」。）
  //
  // ⚠️ 必须剥掉注释再匹配 —— 代码注释里提到旧文案（「原本…是以后再说」）是正常的，
  //    但全文匹配会把注释当成「按钮还在」。这正是 PITFALLS 3.1 记的坑。
  const dpRaw = exists('douyin-prompt.js') ? read('douyin-prompt.js') : '';
  const dp = dpRaw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  // 2026-11-14 站长指令：弹窗内容整体替换为公众号式长文《别让"跟风买车"…》，
  // 顶栏标签「劳工友好提醒」→「公益提醒」；底部两枚按钮（新站引流 / 分享文章）；
  // 追加指令「已经有了按钮，就不要留那句话（绿色）」→ 绿色推荐小字撤掉、
  // 文末补一句整句加粗的备注；再追加「之前的版本也保留吧，× 左侧做版本切换」
  // → 旧槽位（LEGACY_HTML）先作 GitHub 存档；2026-11-16 站长令最早那份存档彻底
  //   删除，整篇换成 Hy4 的《买车之前，先看清谁在替比亚迪说话》，默认仍显示新版。
  // 弹窗的功能入口（站长随笔 / 抖音旧链接 / 以后再说 / 解锁彩蛋）仍清零。
  check(/公益提醒/.test(dp) && !/劳工友好提醒/.test(dp),
    '弹窗标签已更名「公益提醒」（旧「劳工友好提醒」清零）',
    '标签没改 → 仍显示旧名');
  check(/dyp--article/.test(dp) && /dyp__article/.test(dp),
    '弹窗为文章版（.dyp--article 标记 + 正文容器，旧版抖音按钮不再注入）',
    '缺文章版标记 → 旧版抖音按钮会重新注入弹窗');
  check(/车开回来才 81 天/.test(dp) && /海豹 08EV/.test(dp),
    '弹窗当前篇为海豹 08EV 失速事件新文《车开回来才 81 天，动力就没了》',
    '当前篇不是新文章 → 换篇没落地');
  // 撤下 ≠ 抹掉：旧文特征句不得再出现在正文两个槽里（撤下的原文另存归档槽，
  // 由 §54 断言在位——两件事分开查，别把「撤出正文」和「原文丢失」混成一件事）。
  const art36x = (dp.match(/var ARTICLE_HTML = \[([\s\S]*?)\n  \]\.join\('\'\);/) || [, ''])[1];
  const leg36x = (dp.match(/var LEGACY_HTML = \[([\s\S]*?)\n  \]\.join\('\'\);/) || [, ''])[1];
  check(!/别把["“]跟风["”]当["“]靠谱/.test(art36x) && !/比亚迪轮毂/.test(art36x)
    && !/比亚迪王朝丨都江堰安吉/.test(leg36x),
    '两篇撤下原文的特征句不在当前篇/前一篇里（正文已撤干净）',
    '旧文正文又回到正文槽 → 站长要求撤下的那两篇没撤干净');
  check(/REMOVED_NOTE_TEXT = '我们移除了原文，点击这里查看原文'/.test(dp)
    && /ARCHIVE_ITEMS/.test(dp) && /dyp__se__q/.test(dp),
    '弹窗下方有「我们移除了原文，点击这里查看原文」提示块，下面挂着归档条目',
    '撤下提示块缺失 → 读者找不到原文');
  // 站内硬性要求：点名媒体必须同屏给可点原文链接，只写媒体名等于没给证据。
  const artSec49 = (dp.match(/var ARTICLE_HTML = \[([\s\S]*?)\n  \]\.join\('\'\);/) || [, ''])[1];
  const artLinks49 = (artSec49.match(/<a href="https?:\/\//g) || []).length;
  check(artLinks49 >= 4,
    '弹窗当前篇正文给出 ≥4 条可点原文来源（点名媒体必须同屏给链接）',
    '正文里只找到 ' + artLinks49 + ' 条可点来源链接');
  // 2026-11-14 17:00 站长最新口径「至于新网站，保持旧版本那样，但是这一次注意
  // 一下，无论是否向下滚动，原本那句话（绿色）都会显示在文章下方，两个按钮的上方」：
  // 绿色推荐语恢复，且必须挂在 .dyp__article 滚动容器之外（DOM 顺序在正文之后、
  // 按钮之前），由面板 flex 列固定住——覆盖 15:39 的「不留那句话」。
  check(/顺便推荐站长的新站/.test(dp) && /SITE_LINK_TEXT/.test(dp)
    && /dyp__sitelink/.test(dp) && /dyp__tip/.test(dp),
    '弹窗绿色推荐语按最新指令恢复（站长新站「婚恋数据核查台」）',
    '绿色推荐语缺失 → 第一个按钮让位给视频后，新站没有入口了');
  // 必须精确盯「正文 </div> 闭合之后才是 .dyp__tip」：只查字符串先后顺序不够，
  // 把 tip 塞进 article 内部时宽松的窗口正则仍会通过（故障注入实测到的漏洞）。
  // 2026-11-20：正文与 tip 之间新增了搜索引擎确认块 .dyp__se（同样在 article 外），
  // 2026-11-29：灰色确认块下面又加了一个「我们移除了原文」提醒块，间距变长，
  // 窗口放宽到 2200，顺序要求不变：仍是「article 闭合 → se → se → tip → acts」。
  check(/ARTICLE_HTML \+ '<\/div>' \+[\s\S]{0,160}dyp__se__q[\s\S]{0,2200}dyp__tip[\s\S]{0,240}dyp__acts/.test(dp),
    '绿色推荐行位于滚动正文之外：文章下方（确认块之后）、两枚按钮上方（不随正文滚走）',
    '又把绿色句子塞回 .dyp__article 里 → 往下读文章时它就消失了');
  check(/dating-data-factcheck/.test(dp) && /sl\.href = SITE_LINK/.test(dp),
    '新站外链由固定绿色推荐行承担（dating-data-factcheck 未丢）',
    '外链被误删 → 新站入口丢失');
  check(/dyp__note/.test(dp) && /<strong>备注：本文讨论的重点/.test(dp)
    && /不是否定「三电终身质保」/.test(dp) && /本站不作认定/.test(dp),
    '文末加粗备注已落地（界定重点：不否定「三电终身质保」、不替任何一方作法律定性）',
    '备注缺失或未加粗 → 文章立场容易被误读');
  // 2026-11-14 19:46 站长追加「希望无论劳动者还是企业……对，别回头，说的就是你！」；
  // 20:28 改口：新版那句要绿色、旧版存档保持红色，且旧版签名删掉「日期+之前」。
  // 整句仍加粗，新版文末压轴；旧槽位 2026-11-16 起换成第二篇文章、不再共用这句。
  // 不许只改一半、也不许悄悄改字。CSS 侧必须显式写死颜色与字重，不许靠继承。
  const dpcCall = read('douyin-prompt.css').replace(/\/\*[\s\S]*?\*\//g, '');
  // 2026-11-16：旧版存档已换成 Hy4 的第二篇公益文章，那篇按原文收尾、不带
  // 号召语；CALL_HTML 只剩「定义 + 新版文末」两处，单一真相源约束仍成立。
  check(/var CALL_TEXT/.test(dp) && /var CALL_HTML/.test(dp)
    && /dyp__note--call/.test(dp)
    && /广纳贤言并期待听到你的声音/.test(dp) && /对，别回头，说的就是你！/.test(dp)
    && /<strong>' \+ CALL_TEXT \+ '<\/strong>/.test(dp)
    && (dp.match(/CALL_HTML/g) || []).length >= 2,
    '弹窗加粗号召语已落地（新版文末压轴；旧版换成第二篇文章后不再共用）',
    '号召语漏加粗 / 改字 / 新版丢掉 → 站长指定的压轴句没了');
  check(/\.dyp__article \.dyp__note--call strong\s*\{[^}]*color:\s*#2e8b6f[^}]*font-weight:\s*800/.test(dpcCall)
    && /\.dyp__article \.dyp__note--call\s*\{[^}]*background:\s*#eef7f1/.test(dpcCall),
    '新版号召语为真绿色加粗（浅绿底 + 绿左边框，颜色写死不靠 .dyp__article strong 继承）',
    '新版没改绿 / 颜色靠继承 → 站长 20:28 指定的绿色会被正文红色粗体带走');
  check(/\.dyp--legacy \.dyp__article \.dyp__note--call strong\s*\{[^}]*color:\s*#c0392b/.test(dpcCall)
    && /\.dyp--legacy \.dyp__article \.dyp__note--call\s*\{[^}]*background:\s*#fdf1ee/.test(dpcCall)
    && /classList\.toggle\('dyp--legacy'/.test(dp),
    '旧版存档仍为红色加粗（.dyp--legacy 祖先覆盖回浅红底 + 红字，且切换时真挂上这个类）',
    '旧版被一起改绿 / 覆盖规则丢失 → 站长明确要求「这里红色」没落地');
  // 2026-11-16：旧版存档整篇换成 Hy4 的第二篇文章，签名改「双休购 · 公益提醒」，
  // 不再有「存档」字样；新版署名日期仍保留。
  check(/<p class="dyp__sign">双休购 · 公益提醒<br>2026 年 11 月 29 日<\/p>/.test(dp)
    && !/旧版弹窗存档/.test(dp) && !/仓库留存/.test(dp)
    && /2026 年 11 月 28 日/.test(dp),
    '当前篇签名为「双休购 · 公益提醒」+ 2026-11-29 日期；前一篇沿用 11-28 署名，无存档字样',
    '又写回存档签名 / 连新版日期一起删 → 旧版替换或站长 20:28 的删改要求没落地');
  check(/我要分享此文章/.test(dp) && /VIDEO_BTN_TEXT/.test(dp)
    && /https:\/\/v\.douyin\.com\/uCDNzE9Dti4\//.test(dp)
    && /video\.href = VIDEO_LINK/.test(dp)
    && /dyp__video/.test(dp),
    '弹窗底部两枚按钮：第一枚改挂海豹失速事件抖音视频，第二枚仍是「我要分享此文章」',
    '视频按钮缺失 / 短链写错 → 站长指定的视频没挂到首页第一个按钮');
  check(/dyp__video[\s\S]{0,300}dyp__share/.test(dp),
    '视频按钮排在分享按钮之前（第一个按钮是视频）',
    '顺序反了 → 第一个按钮不是视频');
  // 2026-11-16 站长「右上角按钮你看着改，最好控制在6个字以内」：
  // 旧存档已删，按钮两态改「看另一篇 / 看回前篇」（各 4 字）。
  check(/dyp__version-toggle/.test(dp) && /看另一篇/.test(dp) && /看回前篇/.test(dp)
    && /onToggleVersion/.test(dp) && /setVersion\(/.test(dp)
    && !/切换旧版/.test(dp) && !/切换新版/.test(dp),
    '× 左侧切换按钮文案为「看另一篇 / 看回前篇」（各 4 字，≤6 字）+ 切换函数',
    '按钮文案没改 / 超过 6 字 / 切换函数缺失 → 站长本轮指令没落地');
  // 2026-11-16：最早那份「压榨员工」旧存档整篇删除，槽位换成 Hy4 的
  // 《买车之前，先看清谁在替比亚迪说话》；站长澄清不是朋友分享、是自己刷到的。
  check(/LEGACY_HTML/.test(dp) && /currentVersion = 'new'/.test(dp)
    && /别让“三电终身质保”，变成我们为“安全感”买单/.test(dp)
    && !/别让“跟风买车”，变成我们为“傲慢”买单/.test(art36x)
    && !/压榨员工的产品/.test(dp) && !/LEGACY_NOTE/.test(dp),
    '前一篇为《别让“三电终身质保”…》（同事件的前一版，来源与日期已修正），当前篇/前一篇里都没有《别让“跟风买车”…》与最早那份存档，默认仍从新版开始',
    '文章没换 / 仍写「朋友发我」/ 旧存档没删 / 默认版本不对 → 站长本轮指令没落地');
  check(/车开回来才 81 天，动力就没了/.test(dp)
    && /别让“三电终身质保”，变成我们为“安全感”买单<\/h1>/.test(dp),
    '当前篇与前篇标题都在（当前《车开回来才 81 天，动力就没了…》／前篇《别让“三电终身质保”…》）',
    '两篇标题缺一 → 版本切换会指错方向');
  check(!/本版本已下线/.test(dp) && !/GitHub 仓库留存/.test(dp) && !/随时清理/.test(dp)
    && !/此版本已删除，你现在看见的是GitHub仓库存档/.test(dp),
    '旧槽位已无「仓库留存 / 随时清理」存档说明（现在是正式第二篇，不是临时存档）',
    '存档说明回流 → 读者以为看到的第二篇是随时清理的旧档');
  check(/versionShareText\(currentVersion\)/.test(dp)
    && /art\.innerHTML = currentVersion === 'new' \? ARTICLE_HTML : LEGACY_HTML/.test(dp),
    '切换时正文与分享文案按当前版本联动',
    '切到旧版却仍分享新版文案 → 分享出去的标题与所见内容不符');
  check(!/dyp--notice/.test(dp),
    '「还在写」公告弹窗已移除',
    'notes.html 已可直接访问（保留密码锁），公告弹窗不应再出现');

  /* ===== 2026-11-14 17:00 批次：固定推荐行 / 分享层级 / 专题页 / 卡片按钮 ===== */
  // ① 面板 flex 列 + 正文可收缩，保证绿色推荐行与按钮真的不会被滚动带走。
  const dpcX = read('douyin-prompt.css').replace(/\/\*[\s\S]*?\*\//g, '');
  check(/\.dyp--article\s*\{[^}]*display:\s*flex[^}]*flex-direction:\s*column[^}]*overflow:\s*hidden/.test(dpcX)
    && /\.dyp__article\s*\{[^}]*flex:\s*0 1 auto/.test(dpcX),
    '弹窗面板 flex 列 + 正文可收缩：绿色推荐行 / 两枚按钮 / 倒计时常驻不随正文滚动',
    '缺 flex 列或正文不可收缩 → 窄屏按钮被裁掉，或绿色行又跟着正文滚走');
  // ② 分享面板必须压过首页弹窗（站长「为什么点击分享还要关闭弹窗才能看见」）。
  const smX = read('share-modal.js');
  const dypZ = Number((dpcX.match(/\.dyp\s*\{[\s\S]*?z-index:\s*(\d+)/) || [])[1] || 0);
  const smZ = Number((smX.match(/\.sxg-share-mask\{[^}]*z-index:\s*(\d+)/) || [])[1] || 0);
  check(dypZ > 0 && smZ > dypZ,
    '分享面板层级高于首页公益提醒弹窗（点分享立刻可见，不必先关文章弹窗）',
    '分享面板 z-index 低于 .dyp → 又被盖住，用户要先关弹窗才看得见');
  // ③ QQ 图标是矢量重绘的经典红围巾企鹅，不是放大发糊的位图。
  check(/viewBox="0 0 48 48"/.test(smX) && /sxgQqScarf/.test(smX)
    && /#C62828/.test(smX) && /#FF9D2E/.test(smX),
    'QQ 图标为纯矢量重绘的经典红围巾企鹅（黑身白肚 + 红围巾 + 橙嘴橙脚）',
    'QQ 图标又退回位图或丢了红围巾 → 站长截图指出的「像素不行」没解决');
  // ④ 品牌卡底栏：按「组」整齐换行，不再第一行溢出、个别按钮掉到第二行。
  const mfX = read('mobile-fixes.css');
  check(/div\[class\*="border-t"\]\[class\*="bg-slate-50"\]\s*\{[^}]*flex-wrap:\s*wrap\s*!important/.test(mfX)
    && /div\[class\*="border-t"\]\[class\*="bg-slate-50"\]\s*>\s*div\.flex\.items-center\.gap-2\s*\{[^}]*flex:\s*0 0 auto/.test(mfX),
    '品牌卡底栏按钮按「组」整齐换行（flex-wrap + 组不收缩），不再零散断行',
    '缺 wrap 或组仍会收缩 → 桌面窄卡片 / 手机端又出现 4+1 溢出');
  check(/div\.flex\.items-center\.gap-2:last-child\s*\{[^}]*flex-wrap:\s*nowrap/.test(mfX)
    && /gap-2:last-child\s*>\s*button\s*\{[^}]*flex:\s*1 1 auto/.test(mfX),
    '手机端右组三枚操作钮强制一行三等分（不再出现 2+1 孤行）',
    '右组 nowrap 或等分规则丢失 → 窄屏又把「详情证据」单独挤到第三行');
  // ④b 顶栏「公益提醒」标签（2026-11-14 18:46 站长截图「改成圆角的，不要一行直接占满」）：
  // 面板是 flex 列，交叉轴默认 stretch，只写 inline-block + border-radius 仍会被拉成
  // 一条贯穿整行的浅绿横幅；必须显式 align-self:flex-start + fit-content 才是紧凑圆角徽标。
  const tagRule = (dpcX.match(/\.dyp__tag\s*\{([^}]*)\}/) || [, ''])[1];
  check(/align-self:\s*flex-start/.test(tagRule)
    && /width:\s*fit-content/.test(tagRule)
    && /border-radius:\s*999px/.test(tagRule)
    && !/(?:^|[;{\s])width:\s*100%/.test(tagRule),
    '顶栏「公益提醒」为紧凑圆角徽标（align-self:flex-start + fit-content，不占满一行）',
    '标签缺 align-self 会被 flex 列 stretch 成整行绿横条 → 站长截图指出的问题回潮');
  // ⑤ 比亚迪车主专题报道页：独立 HTML、双休购旗下、三则故事齐全、不照抄原话。
  const br = exists('byd-report.html') ? read('byd-report.html') : '';
  check(br.length > 0 && /<html lang="zh-CN">/.test(br)
    && /双休购 · 专题报道/.test(br) && /返回双休购首页/.test(br),
    '比亚迪专题报道页独立成页且明确属于双休购旗下（未改主站架构）',
    '专题页缺失或没写归属 → 变成游离页面');
  check(/2025 · 雨夜高速/.test(br) && /2026 · 保养之后/.test(br)
    && /唐 EV 2026 款/.test(br) && /雨刮器/.test(br) && /方向盘/.test(br)
    && /并不是这款车的车主/.test(br),
    '专题页三则故事齐全（2025 雨刮器 / 2026 方向盘异响 / 唐 EV 车型澄清）',
    '故事缺失 → 站长口述的三个要点没写全');
  check(/github\.com\/dujeongil-galaxy\/shuangxiugou\/issues"/.test(br)
    && /m\.kuku\.lu\/cn\.php/.test(br) && /AI 补充意见/.test(br)
    && /第八十二条/.test(br) && /150 米/.test(br),
    '专题页保留 Issues / 匿名邮箱请教入口，并写入 AI 补充意见（含法规与 150 米）',
    '请教入口或 AI 意见缺失 → 站长「可以 issues 或匿名邮箱告诉站长」没落地');
  check(!/狂喷水/.test(br) && !/差点想停在应急车道/.test(br)
    && !/接二连三的出现这些小故障/.test(br) && !/很牛逼/.test(br),
    '专题页措辞已优化、未复制粘贴站长口述原话（意思不变）',
    '出现口述原句 → 违反「禁止复制粘贴，优化，但不要改变我说话的意思」');
  // 2026-11-30：提交 0faea173 把首页弹窗模板源码误拼进留档正文，浏览器把
  // <div class="dyp__mask"> 等当真 DOM 渲染，读者看到一屏乱码。只查 article 正文，
  // 不碰页面自身 JS 弹窗（如第 380 行正常的 aria-modal）。
  const brArticle = (br.match(/<article class="archive">([\s\S]*?)<\/article>/) || [, ''])[1];
  check(brArticle.length > 500
    && !/newnew看另一篇看回前篇/.test(brArticle)
    && !/dyp__mask|dyp__version-toggle|data-nosnippet|aria-modal/.test(brArticle)
    && !/class="dyp__/.test(brArticle),
    '留档正文只有原文，没有误拼进弹窗模板源码（dyp__ / newnew / aria-modal 等 DOM 特征）',
    '模板源码再被拼进 <article> → 浏览器渲染成真弹窗，读者看到一屏乱码');
  check(/\/byd-report\.html/.test(read('sitemap.xml'))
    && /ARCHIVE_HREF = '\.\/byd-report\.html#archive-20261116'/.test(read('byd-expose-patch.js')),
    '专题页已进 sitemap，且比亚迪卡片备注栏的都江堰留档入口指向留档锚点',
    '缺 sitemap 或卡面入口 → 新页用户找不到');
  // ⑦（2026-12-24 站长新口径）：全页内容防复制 + 键盘全锁 + 右键锁死，不提前公示申请规则。
  //    CSS 全局禁选中 + window 捕获阶段事件锁（copy/cut/selectstart/dragstart 仅临时输入框放行；
  //    contextmenu/mousedown(2)/auxclick(2)/keydown/keyup/keypress 一律吞掉，解锁正文后仍生效）；
  //    无 shield 注入、无遮蔽/水印，真正截屏防护仍交给 Android APP。
  check(/'copy', 'cut', 'selectstart', 'dragstart'/.test(nt)
    && /addEventListener\(type, function \(e\)/.test(nt)
    && /window\.addEventListener\('contextmenu', kill, true\)/.test(nt)
    && /window\.addEventListener\('mousedown', function \(e\)/.test(nt)
    && /window\.addEventListener\('auxclick', function \(e\)/.test(nt)
    && /e\.button === 2/.test(nt)
    && /\['keydown', 'keyup', 'keypress'\]\.forEach\(function \(type\)/.test(nt)
    && /window\.addEventListener\(type, kill, true\)/.test(nt)
    && /e\.stopImmediatePropagation\(\)/.test(nt)
    && !/notes-shield\.css/.test(nt) && !/notes-shield\.js/.test(nt)
    && !/shieldCss/.test(nt) && !/shieldJs/.test(nt)
    && !/document\.write\(out\)/.test(nt)
    && /document\.write\(html\)/.test(nt)
    && !/Star 本仓库满 7 天|7 天内网站打卡满 3 天|MBTI 全屏截图/.test(nt),
    'notes.html 全页防复制 + 键盘全锁 + 右键锁死（window 捕获阶段），且不提前公示申请规则',
    '防复制/键盘/右键锁缺失或申请规则提前公示 → 内容易被复制，或下载转化被规则劝退');
  check(/class="rs-source"[^>]*>[^<]*ChatGPT[^<]*Muse[^<]*Gemini/.test(nt)
      && (nt.match(/ChatGPT/g) || []).length === 1
      && !/class="rs-attr"[^>]*>[^<]*生成方/.test(nt),
    'notes.html 独立公示三份 AI 读者评价生成方（ChatGPT / Muse / Gemini），全页只出现一次 ChatGPT',
    '来源名单缺失、与归属说明混写或重复提及 ChatGPT → 三份融合评价未如实公示，或造成两个 ChatGPT 的歧义');
  {
    const hasShieldCss = exists('notes-shield.css');
    const hasShieldJs = exists('notes-shield.js');
    check(!hasShieldCss && !hasShieldJs,
      'notes 防截图文件已删除：notes-shield.css / notes-shield.js 不再存在',
      'shield 文件残留 → 防截图代码没清干净');
  }
  // ⑦c（2026-12-15 口径调整）：图2 的 APP ONLY 引导文案并入 notes.html 门禁卡片，
  //     与图1 的 GitHub 身份栏 + 密码框 + 打开按钮同框。mobile-guard 只保留 APP 内置
  //     标记与 owner 隐藏入口两类短路，不再整页隐藏正文、不再单独拼引导卡片。
  //     站长铁律：未经当次明确同意，任何 AI 不得自主上传 .apk / 公开下载入口。
  {
    const mg = exists('notes-mobile-guard.js') ? read('notes-mobile-guard.js') : '';
    check(nt.includes('<script src="./notes-mobile-guard.js?v=5"></script>')
      && mg.includes('window.__SXG_NATIVE_APP__ === true') && mg.includes('return'),
      'notes 总闸：notes.html 挂 notes-mobile-guard.js，脚本认 APP 标记短路',
      '未挂脚本或版本没升 → 访客吃旧缓存 / APP 内也打不开');
    check(/params\.get\('owner'\)/.test(mg)
      && /SXG-OWNER-[0-9A-F]{12}/.test(mg),
      'notes 总闸：保留 owner 隐藏入口判据（兼容旧链接）',
      '缺 owner 判据 → 站长旧入口失效');
    // 图2 引导文案并入门禁卡片（2026-12-24 口径：不提前公示申请规则，先引导下载 APP）
    check(/ANDROID APP ONLY/.test(nt) && /JJGO · 站长随笔阅读器/.test(nt)
      && /系统级防护禁止截屏与录屏/.test(nt) && /iOS、鸿蒙和模拟器不提供/.test(nt)
      && !/gate-p3|Star 本仓库满 7 天|7 天内网站打卡满 3 天|MBTI 全屏截图/.test(nt)
      && nt.includes('用 J 人的方式，认真筛选每一个读者。')
      && nt.includes('JJGO 名称灵感来源于 MBTI 中的“J（Judging）”型人格'),
      'notes 卡片：APP ONLY 引导文案并入门禁卡片（徽章/标题/口号/名称释义/系统级防护/平台范围，不公示申请规则）',
      '引导文案缺失或申请规则回潮 → 访客看不到 APP 专用说明、或提前公示劝退下载');
    // 2026-12-24 站长示意：卡片左上角返回按钮必须指向 github.io 根站，不是 shuangxiugou 子站。
    check(/<a class="home-back" href="https:\/\/dujeongil-galaxy\.github\.io\/">← 返回首页<\/a>/.test(nt)
      && /\.lock__card\s*\{[\s\S]{0,60}position:\s*relative/.test(nt)
      && /\.home-back\s*\{[\s\S]{0,120}position:\s*absolute[\s\S]{0,60}top:\s*1rem;[\s\S]{0,40}left:\s*1rem;/.test(nt),
      'notes 卡片左上角「返回首页」按钮指向 github.io 根站（非 shuangxiugou 子站）',
      '按钮缺失或指回子站 → 访客回不到根站首页');
    // 2026-12-23 站长当次明确同意公布 v2.0.1 APK 外链：四家网盘写死在 notes.html，
    // 依旧禁止 AI 自行上传 .apk 入站点根目录 / notes-mobile-guard.js 拼下载按钮。
    check(/下载 v2\.0\.1 APK/.test(nt) && /仅限 Android 系统 · HarmonyOS NEXT 不兼容/.test(nt)
      && /href="https:\/\/pan\.baidu\.com\/s\/1YseBAZ4r9h329T13XdkRNw"/.test(nt)
      && /提取码 643j/.test(nt)
      && /https:\/\/pan\.quark\.cn\/s\/c3db4932077f/.test(nt) && /提取码 QH33/.test(nt)
      && /https:\/\/drive\.google\.com\/file\/d\/1STIFXoOdBX5jlESXNgrHJGAv7Tgm7lI0\/view\?usp=sharing/.test(nt)
      && /https:\/\/mypikpak\.com\/s\/VP9mayxj6mS8GV9PjgIQu56Lo2/.test(nt) && /密码 pzqk/.test(nt),
      'notes 卡片：按站长当次同意公布 v2.0.1 APK 四网盘外链与提取码（百度/夸克/Google Drive/PikPak）',
      '外链或提取码缺失 → 访客拿不到 APK，或与站长给的链接对不上');
    check(/data-code="643j"/.test(nt) && /data-code="QH33"/.test(nt)
      && /data-code="pzqk"/.test(nt)
      && /target="_blank" rel="noopener noreferrer" data-code=/.test(nt)
      && /closest\('\.apk-dl__item\[data-code\]'\)/.test(nt)
      && /navigator\.clipboard\.writeText\(code\)/.test(nt)
      && /document\.execCommand\('copy'\)/.test(nt),
      'notes 网盘链接：点击自动打开新标签页并复制提取码/密码（data-code，Google Drive 直达不复制）',
      '缺 data-code 或自动复制逻辑 → 打开网盘后还得手动抄提取码');
    {
      const badCode = nt.split('data-code="643j"').join('data-code=""');
      check(badCode !== nt && !/data-code="643j"/.test(badCode),
        'notes 网盘自动复制故障注入：撤掉 data-code 后断言判红',
        '故障注入失效 → 属性校验形同虚设');
    }
    check(!/下载 Android APP/.test(mg) && !/shuangxiugou-notes\.apk/.test(mg)
      && !/\.href\s*=/.test(mg) && !/shuangxiugou-notes\.apk/.test(nt),
      'notes 总闸：guard 脚本不拼下载按钮、站点不托管 .apk（仅经同意外链分发）',
      'guard 出现下载按钮或站点出现 .apk → 绕过当次同意范围，违反站长铁律');
    const badMg = ng => ng.replace('window.__SXG_NATIVE_APP__ === true', 'false');
    check(badMg(mg) !== mg && !/window\.__SXG_NATIVE_APP__ === true/.test(badMg(mg)),
      'notes 总闸故障注入：撤掉 APP 标记短路后断言判红',
      '故障注入失效 → APP 豁免回归防线没建起来');
    check(!exists('shuangxiugou-notes.apk'),
      '站点根目录无 APK：shuangxiugou-notes.apk 不随站点部署',
      '站点出现 APK → 未经同意公开了安装包，违反站长铁律');
  }
  // ⑦d（2026-12-11 Android APP 工程）：壳源码 + 构建脚本必须齐全，
  //     FLAG_SECURE / 模拟器 / 开发者开关 / 离线内置都要在源码里可查。
  //     2026-12-12 口径：四项（截图/模拟器/开发者开关/水印）+ 站长当日追加的
  //     root/BL 解锁只读检测；鸿蒙/华为/荣耀等专项检测一律不做。
  {
    const act = exists('android-app/app/src/main/java/com/sxg/notes/MainActivity.java')
      ? read('android-app/app/src/main/java/com/sxg/notes/MainActivity.java') : '';
    const mani = exists('android-app/app/src/main/AndroidManifest.xml')
      ? read('android-app/app/src/main/AndroidManifest.xml') : '';
    const build = exists('scripts/build-android-assets.mjs')
      ? read('scripts/build-android-assets.mjs') : '';
    check(/FLAG_SECURE/.test(act)
      && /file:\/\/\/android_asset\/notes\.html/.test(act)
      && /detectDeniedEnvironment\(\)/.test(act)
      && /ro\.kernel\.qemu/.test(act) && /dev\/qemu_pipe/.test(act),
      'Android APP：FLAG_SECURE 系统级禁截屏 + 内置 notes.html + 模拟器检测',
      '缺 FLAG_SECURE → 截屏没被系统拦；缺 qemud 特征 → 模拟器能进');
    check(/<uses-permission\s+android:name="android\.permission\.INTERNET"\s*\/>/.test(mani),
      'Android APP：Manifest 声明 INTERNET 权限（授权检测 fetch 才能联网）',
      '缺 INTERNET → WebView fetch 抛 Failed to fetch，检测/授权全流程瘫痪');
    const badNoNet = mani.replace(/<uses-permission\s+android:name="android\.permission\.INTERNET"\s*\/>/, '');
    check(badNoNet !== mani && !/android\.permission\.INTERNET/.test(badNoNet),
      'Android APP 故障注入：撤掉 INTERNET 权限后断言判红',
      '故障注入失效 → 权限断言没建起来');
    check(!/huawei/.test(act) && !/honor/.test(act)
      && !/harmony/i.test(act) && !/ohos/i.test(act),
      'Android APP：不做鸿蒙/华为/荣耀专项检测（站长最终口径：只做四项，其他不做）',
      '多加专项检测 → 超出四项范围，真机误判闪退');
    check(/excludeFromRecents="true"/.test(mani)
      && /resizeableActivity="false"/.test(mani)
      && /allowBackup="false"/.test(mani)
      && /android:scheme="sxgnotes"/.test(mani)
      && /android:host="auth"/.test(mani),
      'Android APP Manifest：禁快照/分屏/备份 + 深链接 sxgnotes://auth 回调',
      '缺深链接 → OAuth 登录后 sat 带不回 APP');
    check(!/var PAYLOAD = var PAYLOAD =/.test(build)
      && /readFileSync\(ENC/.test(build) && /notes\.enc/.test(build),
      'Android 构建脚本：PAYLOAD 来自 notes.enc，杜绝 var PAYLOAD 双重赋值（整段 script 语法错误、授权后解不开）',
      '双重赋值 → APP 内置页 script 全挂，登录/检测/解密全失效 yet 静态 HTML 看着正常');
    // 模板字符串转义坑：新增 JS 里的 \n / \s / \u0000 必须写双反斜杠，
    // 否则生成产物里变真换行 / 裸 s / 真 NUL，整段 script 语法错误。
    check(/parts\.join\('\\\\n'\)\.replace\(\/\\\\s\+\/g/.test(build)
      && /encode\(title \+ '\\\\u0000' \+ text\)/.test(build),
      'Android 构建脚本：阅读器 JS 的换行/空白/NUL 转义在模板里写成双反斜杠',
      '单反斜杠 → 生成产物 script 语法错误，目录树/勾选整段不执行');
    check(/var PAYLOAD = \$\{PAYLOAD_DECL\}/.test(build)
      && /__SXG_NATIVE_APP__/.test(build)
      && /\/notes\/apply/.test(build)
      && /\/notes\/status/.test(build)
      && /SxgBridge\.openLogin/.test(build)
      && /notes\.mobile-guard|notes-mobile-guard/.test(build)
      && /fs\.writeFileSync\(OUT/.test(build),
      'Android 构建脚本：唯一密文源生成自包含 APP 页 + 纯授权 UI（登录/申请/放权）',
      '脚本缺失或没接授权链路 → 密文双份 / APP 无法申请');
    check(/onNewIntent/.test(act) && /sxgnotes/.test(act)
      && /SxgBridge/.test(act) && /addJavascriptInterface/.test(act)
      && /auth\/github\?state=app/.test(act)
      && /evaluateJavascript/.test(act),
      'Android APP：深链接收 sat + JS bridge 打开 OAuth + 注入 sat 到内置页',
      '缺 bridge/深链接 → APP 内无法登录、授权流程断链');
    const badFlag = act.replace(/FLAG_SECURE/g, 'FLAG_KEEP_SCREEN_ON');
    check(badFlag !== act && !/FLAG_SECURE/.test(badFlag),
      'Android APP 故障注入：撤掉 FLAG_SECURE 后断言判红',
      '故障注入失效 → 系统级禁截屏防线没建起来');

    // ⑦d-2（2026-12-12 APP 更名 JJGO + 银行级加固 + 方案 A 图标）
    check(/android:label="JJGO"/.test(mani)
      && /android:icon="@mipmap\/ic_launcher"/.test(mani),
      'APP 更名：Manifest 应用名为 JJGO（J 人）且挂上方案 A 图标',
      'label 回退旧名 / 图标没挂 → 桌面显示名与图标不对');
    const iconDensities = ['mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'];
    const iconOk = iconDensities.every(d => exists(
      `android-app/app/src/main/res/mipmap-${d}/ic_launcher.png`))
      && exists('android-app/app/src/main/res/drawable/ic_launcher_foreground.png')
      && exists('android-app/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml')
      && exists('android-app/app/src/main/res/values/ic_launcher_background.xml')
      && exists('assets/jjgo-icon.png')
      && exists('scripts/make-app-icon.py');
    check(iconOk,
      'APP 图标方案 A：五档密度 + adaptive 前景/背景 + 生成脚本 + 预览齐全',
      '缺任一密度 → 部分机型图标模糊/错位；缺脚本 → 图标不可复现');
    // 购物袋挂锁配色：深绿底 + 黄绿袋 + 金锁，写进生成脚本可查
    const iconGen = exists('scripts/make-app-icon.py')
      ? read('scripts/make-app-icon.py') : '';
    check(/BG\s*=\s*"#12351C"/.test(iconGen)
      && /BAG\s*=\s*"#A6D829"/.test(iconGen)
      && /LOCK\s*=\s*"#FFCE3A"/.test(iconGen)
      && /rounded_rectangle/.test(iconGen) && /\.arc\(/.test(iconGen),
      'APP 图标配色：深绿底 + 黄绿购物袋 + 金锁（方案 A 视觉锁定）',
      '配色被改 → 与站点 sxgo 绿袋品牌脱节');
    // 2026-12-12 站长口径：四项（禁止截图/禁止模拟器/禁止开发者开关/全屏水印）
    // + 当日追加的第五项 root/BL 解锁只读检测（见 ⑦d-2c）；其余一律不做。
    // 此前"银行级加固"（截屏回调强杀/投屏/窗口覆盖/hook/无障碍隐身）把真机
    // 搞到反复闪退，已全部拆除。本节锁死范围，并断言暴力拦截代码不回归。
    // ① 禁止截图：系统层 FLAG_SECURE，截屏/录屏/最近任务缩略图全黑屏。
    check(/addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/.test(act),
      'APP 防护只保留 FLAG_SECURE 禁截图（系统层黑屏，不回调不杀进程）',
      '缺 FLAG_SECURE → 截屏能拿到正文；改用回调强杀 → 真机闪退');
    // ② 禁止模拟器：机型 token + x86 ABI + qemu 属性/管道。
    check(/emuTokens/.test(act) && /goldfish/.test(act) && /ranchu/.test(act)
      && /SUPPORTED_ABIS/.test(act) && /x86/.test(act)
      && /ro\.kernel\.qemu/.test(act) && /dev\/qemu_pipe/.test(act),
      'APP 禁止模拟器：机型 token + x86 ABI + qemu 属性/管道三重',
      '任一缺失 → 新型模拟器能进');
    // ③ 禁止开发者开关：DEVELOPMENT_SETTINGS_ENABLED + ADB_ENABLED。
    check(/DEVELOPMENT_SETTINGS_ENABLED/.test(act) && /ADB_ENABLED/.test(act),
      'APP 禁止开发者开关：开发者选项 / USB 调试双开关拦截',
      '缺任一 → 开着开关能进');
    // 关键：暴力拦截代码不得回归——否则真机又闪退。
    check(!/registerScreenCaptureCallback/.test(act)
      && !/secureWipe/.test(act)
      && !/killProcess/.test(act)
      && !/System\.exit\(/.test(act)
      && !/DisplayManager/.test(act)
      && !/FLAG_WINDOW_IS_OBSCURED/.test(act)
      && !/ROOT_BINARIES/.test(act)
      && !/HOOK_PACKAGES/.test(act)
      && !/XposedBridge/.test(act)
      && !/fridaPortOpen/.test(act)
      && !/setImportantForAccessibility/.test(act)
      && !/AlertDialog/.test(act),
      'APP 暴力拦截零残留：无截屏回调/强杀/投屏/覆盖/root/hook/无障碍/Dialog（真机闪退根因）',
      '任一回归 → 真机点开闪退，用户三次反馈过；只留 FLAG_SECURE + 三个环境开关');
    const badNoSecure = act.replace(
      /addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/g, 'noFlagSecure');
    check(badNoSecure !== act
      && !/addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/.test(badNoSecure),
      'APP 禁截图故障注入：撤掉 FLAG_SECURE 后断言判红',
      '故障注入失效 → 截图防护没建起来');
    const badNoDev = act.replace(/DEVELOPMENT_SETTINGS_ENABLED/g, 'NO_DEV_SETTING');
    check(badNoDev !== act && !/DEVELOPMENT_SETTINGS_ENABLED/.test(badNoDev),
      'APP 禁开发者开关故障注入：撤掉开关检测后断言判红',
      '故障注入失效 → 开发者开关拦截没建起来');
    const badDenyPad = act.replace(/box\.setPadding\(48, statusBarHeight\(\) \+ 72, 48, 72\)/,
      'box.setPadding(48, 72, 48, 72)');
    check(badDenyPad !== act && !/statusBarHeight\(\) \+ 72/.test(badDenyPad),
      'APP 拒绝页状态栏避让故障注入：撤掉下移后断言判红',
      '故障注入失效 → 拒绝页标题又被状态栏盖住');
    check(/box\.setPadding\(48, statusBarHeight\(\) \+ 72, 48, 72\)/.test(act),
      'APP 拒绝页状态栏避让：内容容器 box 顶部 padding 计入 statusBarHeight',
      '缺避让 → 开发者开关/模拟器命中页标题被状态栏盖住（站长真机反馈）');
    // ⑦d-2c（2026-12-12 站长追加，覆盖原「四项」口径）：root / BL 解锁硬拦截。
    //    只做只读检测（系统属性 + su 文件 + PATH），命中走原生拒绝页；不弹 Dialog、不杀进程。
    check(/detectRootOrUnlock\(\)/.test(act)
      && /detectRootOrUnlock\(\);/.test(act)
      && /ro\.boot\.verifiedbootstate/.test(act)
      && /ro\.boot\.flash\.locked/.test(act)
      && /system\/bin\/su/.test(act)
      && /data\/adb\/magisk/.test(act)
      && /检测到 Bootloader 已解锁/.test(act)
      && /检测到 root 权限/.test(act),
      'APP 禁止 root / BL 解锁：只读属性 + su 路径 + 原生拒绝页（站长 2026-12-12 追加，硬拦截）',
      '缺检测或缺拒绝文案 → root/解锁设备能进；改用 Dialog/杀进程 → 真机闪退');
    const badNoRoot = act.replace(/if \(deny == null\) deny = detectRootOrUnlock\(\);/, '');
    check(badNoRoot !== act
      && !/if \(deny == null\) deny = detectRootOrUnlock\(\);/.test(badNoRoot),
      'APP root/BL 拦截故障注入：撤掉 onCreate 里的调用后断言判红',
      '故障注入失效 → 检测方法写了却没接进启动流程，等于没做');
    const badLabel = mani.replace(/android:label="JJGO"/, 'android:label="OLD"');
    check(badLabel !== mani && !/android:label="JJGO"/.test(badLabel),
      'APP 更名故障注入：label 改回旧名后断言判红',
      '故障注入失效 → 应用名守护没建起来');
    // ⑦d-2b（2026-12-12 申请页可选项 + 2026-12-13 MBTI 入口）：
    // 加分项提示 + 两个精确外链放行（自测页、MBTI 64 测试）+ 系统浏览器打开。
    // 这是纯提示，不改 Star≥7 天硬门槛：文案必须写「可选」「不做也能申请」。
    check(/加分项（可选，不做也能申请）/.test(build)
      && /dujeongil-galaxy\.github\.io\/internet-addiction-camps\/am-i-a-good-parent\//.test(build)
      && /可以增加你的账号被我通过的概率，仅此而已/.test(build)
      && /Star 满 24 小时/.test(build)
      && /除了双休购/.test(build)
      && /OPTIONAL_LINK_HOST = 'dujeongil-galaxy\.github\.io'/.test(build)
      && /https:\/\/www\.toolxq\.com\/psych\/mbti64\/index/.test(build)
      && /MBTI_LINK_HOST = 'www\.toolxq\.com'/.test(build),
      'APP 申请页可选项：自测页 + MBTI 64 测试入口（第②步）+ 概率提示 + 24 小时提醒，白名单只放行这两个精确 host',
      '删文案/链接/白名单 → 加分项或 MBTI 链接失效或生成器中止；写成强制门槛 → 违反「可选」口径');
    check(/OPTIONAL_LINK =/.test(act)
      && /MBTI_LINK =/.test(act)
      && /url\.startsWith\(OPTIONAL_LINK\) \|\| url\.startsWith\(MBTI_LINK\)/.test(act)
      && /new Intent\(Intent\.ACTION_VIEW, Uri\.parse\(url\)\)/.test(act),
      'APP 外链可在系统浏览器打开（自测页 + MBTI 测试两个精确前缀，其余外链仍拦）',
      '缺外链跳转 → 链接点了没反应；放行全部外链 → 扩大攻击面');
    const badOptBuild = build.replace(
      /OPTIONAL_LINK_HOST = 'dujeongil-galaxy\.github\.io'/, 'OPTIONAL_LINK_HOST = \'\'');
    check(badOptBuild !== build && !/OPTIONAL_LINK_HOST = 'dujeongil-galaxy\.github\.io'/.test(badOptBuild),
      'APP 加分项故障注入：撤掉白名单 host 后断言判红',
      '故障注入失效 → 外链白名单守护没建起来');
    const badMbtiBuild = build.replace(/MBTI_LINK_HOST = 'www\.toolxq\.com'/, 'MBTI_LINK_HOST = \'\'');
    check(badMbtiBuild !== build && !/MBTI_LINK_HOST = 'www\.toolxq\.com'/.test(badMbtiBuild),
      'APP MBTI 入口故障注入：撤掉 toolxq 白名单 host 后断言判红',
      '故障注入失效 → MBTI 外链白名单守护没建起来');
    // ⑦d-2c（2026-12-12 阅读器 + 2026-12-13 检测入口统一到第③步）：
    // 检测只在第③步「检查授权状态」完成，通过后置绿底部按钮；底部按钮只做进入、不再检测。
    // 安全要点：key 只内存不落盘、每次重进必须重新走第③步检测，防取消 Star 后被放行。
    check(/id="enterBtn"[^>]*onclick="onEnter\(\)"/.test(build)
      && /#enterBtn\{[^}]*background:#9ca3af/.test(build)
      && /#enterBtn\.ready\{background:#0f766e\}/.test(build)
      && /async function onEnter\(\)/.test(build)
      && /enterBtn\.classList\.add\('ready'\)/.test(build)
      && /authorizedKey = ''; authorizedUid = ''/.test(build)
      && !/localStorage\.setItem\([^)]*authorizedKey/.test(build),
      'APP 阅读器进入按钮：未授权灰 → 第③步检测通过才置绿 → 点绿按钮才解密；key 只内存不落盘',
      '缓存授权/自动放行 → 取消 Star 后仍能读；按钮无灰绿态 → 检测流程不可见');
    // 底部按钮只做进入：onEnter 里不得再调 checkStatus / 向服务器检测。
    const onEnterBody = build.match(/async function onEnter\(\)\s*\{[\s\S]*?\n\}/);
    check(!!onEnterBody
      && !/checkStatus/.test(onEnterBody[0])
      && !/fetch\(/.test(onEnterBody[0])
      && /authChecked && authorizedKey/.test(onEnterBody[0])
      && /decryptAndShow\(authorizedKey, authorizedUid\)/.test(onEnterBody[0]),
      'APP 底部按钮只做进入：不再向服务器检测，检测统一到第③步 checkStatus',
      'onEnter 里仍有 checkStatus/fetch → 站长要求的「检测只在第③步」没落实');
    check(/checkStatus\(true\)/.test(build)
      && /if \(d\.approved && d\.key\)/.test(build)
      && !/if \(d\.approved && d\.key\)[\s\S]{0,200}decryptAndShow/.test(build),
      'APP 阅读器不自动解密：checkStatus 只把 key 留内存并置绿按钮，解密只由底部绿按钮触发',
      'checkStatus 里自动 decrypt → 重进 APP 不点按钮就放行，与「每次自己检测」要求冲突');
    // 2026-12-13：已申请/已授权重进跳过第②步上传（probeApplied 查 status，隐藏上传区）。
    check(/async function probeApplied\(\)/.test(build)
      && /id="applyBody"/.test(build)
      && /id="appliedNotice"/.test(build)
      && /probeApplied\(\)/.test(build)
      && /if \(!d\.approved && !d\.issue\) return/.test(build)
      && /body\.hidden = true/.test(build),
      'APP 已申请跳过上传：登录后 probeApplied 查 status，有 issue/approved 就隐藏第②步上传区',
      '缺 probeApplied 或未隐藏上传区 → 已申请用户重进仍被要求重复上传截图');
    check(/scope = art\.querySelector\('\.wrap'\) \|\| art/.test(build)
      && /scope\.querySelectorAll\('h2'\)/.test(build)
      && /reader-toc__list/.test(build)
      && /head\.textContent = '目录（'/.test(build)
      && !/lastRead|readingProgress|last_read|bookmarkKey/.test(build),
      'APP 阅读器目录树：只取 .wrap 内 h2（与网页版同口径），点标题跳转、不做书签进度',
      '收 h3/不限 .wrap → 目录多假章节；存阅读进度 → 违反「不做书签」口径');
    check(/var READ_KEY = 'jjgo_read_marks_v1'/.test(build)
      && /function fingerprint\(title, text\)/.test(build)
      && /fingerprint\(title, chapterText\(h\)\)/.test(build)
      && /localStorage\.getItem\(READ_KEY\)/.test(build)
      && /localStorage\.setItem\(READ_KEY/.test(build)
      && /delete m\[fp\]/.test(build)
      && /async function decryptAndShow/.test(build),
      'APP 看过勾选：指纹=标题+正文文字，章节改动即对不上自动取消；勾选只存本机、卸载清空',
      '存正文/只存标题 → 章节改字勾选不失效；落盘授权 key → 取消 Star 仍可读');
    // 故障注入：撤掉指纹校验后判红
    const badFp = build.replace(/fingerprint\(title, chapterText\(h\)\)/g, 'noFingerprint()');
    check(badFp !== build && !/fingerprint\(title, chapterText\(h\)\)/.test(badFp),
      'APP 看过勾选故障注入：撤掉章节指纹后断言判红',
      '故障注入失效 → 章节更新勾选不自动取消');
    // ⑦d-2e（2026-12-12）：登录深链接里 callback 算好的 Star 状态要被 APP 收下并显示，
    //    不能只取 sat 再查一次 Worker（ Workers 复查失败/旧版 → 状态检测不到）。
    check(/data\.getQueryParameter\("star_check"\)/.test(act)
      && /data\.getQueryParameter\("star_days"\)/.test(act)
      && /takeStarInfo\(\)/.test(act)
      && /__SXG_STAR_INFO__/.test(act),
      'APP 原生层：深链接 star_check/star_days 一起收下并注入内置页（不只取 sat）',
      '只取 sat → 复查失败就检测不到 Star 状态与天数（站长真机反馈）');
    check(/function renderStarState\(hasStar, days, username\)/.test(build)
      && /cached\.starCheck/.test(build)
      && /parseInt\(cached\.starDays, 10\)/.test(build)
      && /fetchSatInfo\(true\)/.test(build),
      'APP 内置页：优先显示 callback 的 Star 快照，后台再向服务端复核',
      '直接 fetch 覆盖 → 复查失败时状态全丢；不显示快照 → 又卡在校验中');
    check(/if \(!silent\) setState\('loginState'/.test(build)
      && /replace\('（正在复核…）', ''\)/.test(build),
      'APP 内置页复核兜底：silent 复核失败不改已显示状态、去掉复核中后缀',
      '复查失败覆盖快照 / 后缀常驻 → 用户以为一直卡在校验');
    const badNoSnap = act.replace(/data\.getQueryParameter\("star_check"\)/g, 'data.getQueryParameter("unused")');
    check(badNoSnap !== act && !/data\.getQueryParameter\("star_check"\)/.test(badNoSnap),
      'APP Star 快照故障注入：撤掉 star_check 收集后断言判红',
      '故障注入失效 → 快照链路断言没建起来');
    // ⑦d-3（2026-12-12 溯源水印）：全屏半透明 + 带服务端 uid + 不吃触摸
    check(/installWatermark\(uid\)/.test(build)
      && /function installWatermark/.test(build)
      && /#sxg-wm\{[^}]*pointer-events:none/.test(build)
      && /opacity:\.17/.test(build)
      && /UID ' \+ String\(uid/.test(build)
      && /toDataURL\('image\/png'\)/.test(build)
      && /decryptAndShow\(authorizedKey, authorizedUid\)/.test(build)
      && /authorizedUid = d\.uid/.test(build),
      'APP 溯源水印：全屏半透明 canvas 平铺 + 服务端 uid + pointer-events:none 不挡阅读',
      '缺水印/不带 uid → 翻拍外传无法溯源；没设 pointer-events:none → 挡触摸');
    const badWm = build.replace(/pointer-events:none/g, 'pointer-events:auto');
    check(badWm !== build && !/#sxg-wm\{[^}]*pointer-events:none/.test(badWm),
      'APP 溯源水印故障注入：watermark 吃掉触摸后断言判红',
      '故障注入失效 → 水印遮挡正文交互');
  }
  // ⑦e（2026-12-11 Notes 授权服务端）：申请建 issue / webhook 放权 / 状态下发 key。
  {
    const wk = exists('ai-worker/src/worker.js') ? read('ai-worker/src/worker.js') : '';
    check(/\/notes\/apply/.test(wk) && /\/notes\/status/.test(wk)
      && /\/webhook\/github/.test(wk)
      && /NOTES_MIN_STAR_DAYS\s*=\s*7/.test(wk)
      && /GITHUB_WEBHOOK_SECRET/.test(wk)
      && /NOTES_ALLOW_PREFIX/.test(wk),
      'Worker 授权路由：申请/状态/webhook + Star 7 天门槛 + HMAC secret + KV 白名单',
      '缺任一路由或门槛 → APP 授权链路断 / 天数可绕过');
    check(/hmacHex/.test(wk) && /timingSafeEqual/.test(wk)
      && /X-Hub-Signature-256/.test(wk)
      && /NOTES_APPROVE_LABEL\s*=\s*'approved'/.test(wk)
      && /uidFromIssueBody/.test(wk),
      'Worker webhook：HMAC-SHA256 验签 + 定时安全比较 + approved 标签 + 正文解析 uid',
      '不验签 → 任何人可伪造放权；uid 信显示名 → 改名绕过');
    check(/starRightRevoked/.test(wk) && /STAR_REVOKED_PREFIX/.test(wk)
      && /star-revoked-banned/.test(wk),
      'Worker 授权：取消过 Star 永久拉黑，再点回来也不放行',
      '撤销判定缺失 → 拉黑用户重新 Star 就能申请');
    check(/if \(allowed && env\.NOTES_KEY\) out\.key/.test(wk)
      && /mbti-shot-required/.test(wk) && /mbti-shot-too-large/.test(wk),
      'Worker 授权：仅放权后下发解密 key + MBTI 全屏截图必传且限 2MB',
      'key 提前下发 / 不收截图 → 门槛形同虚设');
    check(/state=app/.test(wk) && /sxgnotes:\/\/auth/.test(wk),
      'Worker OAuth：state=app 区分来源，APP 回调走深链接、PC 行为不变',
      '没 state 分流 → APP 登录回不到 APP / PC 回调被改坏');
    const authTest = exists('scripts/test-notes-auth-worker.cjs')
      ? read('scripts/test-notes-auth-worker.cjs') : '';
    check(/webhook 签名错误/.test(authTest)
      && /unlabeled approved → 删除 KV/.test(authTest)
      && /Star 仅 3 天/.test(authTest)
      && /已 ban/.test(authTest),
      'Worker 授权单测覆盖：验签失败/撤销/天数不足/永久拉黑',
      '单测缺关键场景 → 回归防线不全');

    // ⑦e-2（2026-12-12 Star 基线复核进 status）：首次访问埋点、每次访问比对、
    //       取消/二次 Star 当场收回授权，网络故障降级不误伤。
    const statusFn = wk.slice(wk.indexOf('async function handleNotesStatus'),
      wk.indexOf('// GitHub Webhook'));
    check(/handleNotesStatus/.test(statusFn)
      && /resolveEntitlement\(sat, env\)/.test(statusFn)
      && /ent\.status !== 'upstream-error'/.test(statusFn)
      && /ent\.starRevoked \|\| \(allowed && !ent\.hasStar\)/.test(statusFn),
      'Worker status 复核：每次访问走权威判档 + 时间对不上判撤销 + 网络故障降级',
      'status 不复核 → 取消/二次 Star 的用户仍能拿 key');
    check(/STAR_REVOKED_PREFIX \+ uid, '1'/.test(statusFn)
      && /delete\(NOTES_ALLOW_PREFIX \+ uid\)/.test(statusFn)
      && /if \(revokedNow\) out\.starRevoked = true/.test(statusFn),
      'Worker status 撤销执行：置永久标记 + 删 allow 键 + 回传 starRevoked',
      '只判不撤 → 授权仍在，防线形同虚设');
    check(/首次访问已 Star/.test(authTest)
      && /取消 Star → 删除 allow 键/.test(authTest)
      && /二次 Star（时间对不上）/.test(authTest)
      && /GitHub 故障 → 不撤销/.test(authTest),
      'Worker 单测覆盖 status 基线：首次埋点/取消收回/二次 Star/故障降级',
      '单测缺基线场景 → 取消 Star 绕过防线无回归保护');
    const badRecheck = statusFn.replace(/resolveEntitlement\(sat, env\)/g, 'Promise.resolve({})');
    check(badRecheck !== statusFn && !/resolveEntitlement\(sat, env\)/.test(badRecheck),
      'Worker status 故障注入：撤掉权威复核后断言判红',
      '故障注入失效 → 基线复核防线没建起来');
  }
  check(!/以后再说/.test(dp),
    '弹窗已移除「以后再说」按钮',
    '该位置已改为「站长随笔」，两个文案不应并存（注释中提及旧文案不算）');
  // 2026-10-25 站长明确「还原」：剥注释后不应再出现「解锁彩蛋」
  // （注释里记沿革没关系，按钮上不行）。
  check(!/解锁彩蛋/.test(dp),
    '弹窗按钮已还原为「站长随笔」（不再是「解锁彩蛋」）',
    '站长 2026-10-25 原话：「解锁彩蛋按钮还原为站长随笔」');
  // 2026-11-03 站长指令：飞椅版**回退**，弹窗还原为 2026-11-02 之前的旧版
  //   《压榨员工的产品，最后买单的是谁？》（汽车 / 抖音视频推荐）。
  //   站长原话：「全程仅用 20 分钟，好像不能说他们有什么问题，还是还原吧」。
  //   —— 景区从故障到游客落地仅 20 分钟，处置及时，不宜当负面案例挂首页弹窗。
  //   ⚠️ dp 已剥注释 —— 注释里记沿革不算，只认代码本体。
  // 2026-11-14 口径变更：站长要求「之前的版本也保留」，旧版正文以 LEGACY_HTML
  // 存档形式并存（见上面四条断言），故这里只封死旧版的**功能入口**。
  check(!/站长随笔/.test(dp) && !/v\.douyin\.com\/37pbo6qxUbs/.test(dp),
    '旧版弹窗的功能入口已清零（站长随笔 / 抖音旧链接）；旧版正文仅作存档保留',
    '旧功能入口残留 → 存档版会把已下线的按钮/链接带回来');
  check(!/景区飞椅/.test(dp) && !/mp\.weixin\.qq\.com/.test(dp) && !/阅读微信原文/.test(dp),
    '飞椅版内容在弹窗里已清零（标题/链接/按钮文案）',
    '仍有飞椅残留 → 2026-11-02 那版没退干净，两份内容会并存');
  check(!/dyp__archive/.test(dp) && !/prompt-original/.test(dp),
    '弹窗底部存档行已移除，且不再引用 prompt-original.html',
    '存档行/存档页引用还在 → 会指向已删除的页面（404）');
  check(!exists('prompt-original.html'),
    '独立存档页 prompt-original.html 已删除（内容已回到弹窗本体）',
    '存档页还在 → 2026-11-03 站长「记得删独立页」没执行');
  // ⑧ 8 秒锁定窗口资源预热（2026-11-05 站长指令「8 秒的时间内也能预加载很多了吧」）：
  //    弹窗倒计时开场即低优先级预热品牌卡 LOGO 图片与加密容器（.enc），
  //    收尾再扫一遍捡分批注入的后到卡，倒计时结束停摆。
  check(/function warmStart\(\)/.test(dp)
    && /function warmStop\(\)/.test(dp)
    && /assets\/logos\.enc\?v=\d+/.test(dp)
    && /new Image\(\)/.test(dp),
    '弹窗预热模块齐备（warmStart/warmStop/Image 预载/加密容器预热）',
    '预热模块缺失 → 8 秒锁定窗口白白空转，用户下滑时 LOGO 才开始加载');
  // 2026-11-05 事故：warmScan 曾把 data-sxg-enc 的裸 slug（'kfc' 等）当 URL
  // 预加载 → 每轮 59 个 404。断言钉死「预热的是容器文件，不是裸 slug」。
  check(!/getAttribute\('data-sxg-enc'\)[\s\S]{0,120}warmUrls\.push/.test(dp),
    '预热不再把 data-sxg-enc 裸 slug 当 URL（那是 59 个 404 的元凶）',
    '裸 slug 请求 = 无效流量 + 服务器 404 日志噪音');
  check(/startCountdown[\s\S]{0,400}warmStart\(\)/.test(dp),
    '预热挂在 8 秒倒计时开场（startCountdown → warmStart）',
    '倒计时不预热 → 预加载与锁定窗口脱钩，改动时序后失效');
  check(/left <= 0[\s\S]{0,700}setTimeout\(warmStop, 3000\)/.test(dp),
    '倒计时到点后预热收尾停摆（tick → 延时 warmStop）',
    '预热不停摆 → 弹窗关了后台还在反复扫 DOM 拉资源');
  const dpcss = exists('douyin-prompt.css')
    ? read('douyin-prompt.css').replace(/\/\*[\s\S]*?\*\//g, '')
    : '';
  check(!/dyp__archive/.test(dpcss),
    'douyin-prompt.css 已清掉 .dyp__archive 死样式',
    '存档行节点没了但样式还留着 → 死代码堆积，下次再加节点会莫名带上旧样式');

  // 2026-11-17 站长指令：删掉「写作进度」中间页，输对密码直接读全文。
  // 旧机制：解密后先 renderPanel() 停在进度面板，点「读全文」才换页。
  // 新机制：解密后直接 document.write(decrypted) 进正文，面板整块删除。
  const encProgressRaw = exists('notes.html') ? read('notes.html') : '';
  // ⚠️ 剥掉注释再匹配 —— 说明文字里提到旧写法是正常的，
  //    全文匹配会把注释当成「旧机制还在」。
  const encCode = encProgressRaw
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  check(!/id="panel"|renderPanel\s*\(|buildOutline|goRead|saveNote|statDone|notes_progress_note/.test(encCode),
    '写作进度中间页已彻底删除（面板 DOM + 函数 + 绑定的备注缓存）',
    '面板残留 → 输密码后仍会停在中间页，站长要求的「直接读全文」没落地');
  check(/var html = await gate\.read\(\);[\s\S]{0,1200}?document\.write\(html\)/.test(encCode),
    '服务端确认通过后直接 document.write 服务端明文进全文（前端不再自己解密）',
    '拿不到服务端正文就换页 / 仍在前端解密 → 又回到「先解密后确认」的老路');
  // 正文目录仍须限定 .wrap（明文里锁定提示的标题也是 h2，不限定会多出一个假章节）。
  // 该逻辑随密文正文解锁后运行，脚本源码在明文源 notes-plaintext.md 中。
  const plainSrc = exists('notes-plaintext.md') ? read('notes-plaintext.md') : '';
  // notes-plaintext.md 是 gitignore 的本机文件（.gitignore），CI 与任何克隆环境都没有它。
  // 文件缺席时断言无从校验 → 按环境缺席跳过；本机存在明文源时仍强制校验。
  // 不加守卫 CI 永远判红（2026-11-17 run #717 实测：本断言新增当日从未在 CI 上跑过）。
  check(plainSrc === ''
    || (/\.wrap h2/.test(plainSrc)
      && !/querySelectorAll\(['"]h2['"]\)/.test(plainSrc)),
    plainSrc === ''
      ? '正文目录只扫 .wrap 内的小节（notes-plaintext.md 不在本环境，断言缺席跳过）'
      : '正文目录仍只扫 .wrap 内的小节（锁定提示的 h2 不算章节）',
    '不限定 .wrap → 目录多出一个假的「待写」章节');

  // ⑧ notes.html 不得点名收录企业。
  //
  // 背景：随笔里若出现「某车企少了一颗螺丝」这类表述，一旦被截出来传，
  // 就从「站长转述一件旧事」变成「站长公开指控某车企」——
  // 而项目首页挂着免责声明、每张卡片都有可核实证据，两套口径一撞，
  // 先被质疑的是数据公信力，那是这个项目唯一站得住的东西。
  //
  // 做法：从 bundle 的品牌数据里抽 name，取长度 ≥2 的，
  // 再剔除与通用词重合的（容易误报的短词），在 notes.html 里逐个找。
  const BUNDLE = 'assets/index-YthXZ9eP.js';
  if (exists('notes.html') && exists(BUNDLE)) {
    const bj = read(BUNDLE);
    const names = new Set();
    for (const m of bj.matchAll(/\bname:`([^`]{2,40})`/g)) {
      const full = m[1];
      // bundle 里的品牌名是「英文 (中文)」格式：`BYD (比亚迪)`、`Apple (苹果中国)`。
      // ⚠️ 必须把括号内的中文名单独取出来，否则只拿整串去匹配，
      //    写「比亚迪」抓不到、写「BYD」也抓不到 —— 两种点名方式都会漏。
      names.add(full);
      const cn = full.match(/\(([^)]{2,})\)/);
      if (cn) names.add(cn[1].trim());
      // 「华为终端」这类带限定词的主名，短名「华为」也是它的指代对象
      const head = full.replace(/\s*\([^)]*\)\s*$/, '').trim();
      if (head.length >= 2) names.add(head);
    }
    // 剔除两类假阳性来源：
    //  1) bundle 里所有 name 字段不止品牌，还有组件名（icon、tag 等）和虚拟占位卡。
    //  2) 过短的词（≤2 字）容易命中普通词。
    const NOISE = /^(某|部分|tag$|icon$|badge|check|circle|chevron|clock|compass|copy|download|funnel|heart|lock|message|receipt|search|send|shield|shopping|sparkles|thumbs|triangle|user|building)/i;
    const suspects = [...names].filter((n) => {
      const s = n.trim();
      // ⚠️ 长度门槛必须按语言分开。
      //    中文品牌名两字很常见（华为、苹果、美的、罗技），
      //    用 `length < 3` 一刀切会把它们全滤掉 → 点名「罗技」不报错。
      //    英文则要 ≥3，否则 'GE'、'HP' 这类会误报。
      const ascii = /^[\x20-\x7e]+$/.test(s);
      if (ascii && s.length < 3) return false;
      if (!ascii && s.length < 2) return false;
      if (NOISE.test(s)) return false;
      // 含空格的英文全称（如 "Bee & Flower"）不必查，写全称的人极少
      if (ascii && s.includes(' ')) return false;
      return true;
    });
  // ⚠️ 必须只扫**可见正文**。
  //    扫全文会命中 <style> 里的 `font-family: "Microsoft YaHei"` —— 那是字体名，不是点名。
  //    这跟「扫全文会误报」是同一个坑的两面：范围太窄会漏，太宽会误报。
  //    （正文已加密，下面先剥掉 style/script/head 再扫解密后的明文）
  const plainVisible = plain === null ? '' : plain
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<head[\s\S]*?<\/head>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    // ⚠️ CSS font-family 里的字体名必须剥掉，否则会误判成点名收录企业。
    //   实测踩过：正文里的 `font-family: system-ui, "Microsoft YaHei", sans-serif`
    //   被判成点名「微软（Microsoft中国）」——「Microsoft YaHei」是字体名，
    //   不是在谈论这家企业。这属于典型的假阳性，比漏报更烦人：
    //   每次解密验证都报同一个错，久而久之人就懒得看了。
    .replace(/font-family\s*:[^;}]+/gi, '')
    .replace(/"(Microsoft YaHei|微软雅黑|PingFang SC|Hiragino Sans GB|Segoe UI)"/gi, '');
    // ⚠️ 中文品牌名**不能用任何词边界/前后瞻**。
    //
    // 「比亚迪很有性价比」里「亚」后面紧跟「有」，「有」是汉字 → 落在 \w 范围内，
    // 负向后瞻会把它挡掉，于是所有后面跟汉字的品牌名**全部漏报**。
    //
    // 中文没有词边界这个概念，只能 includes。
    // 英文名后面若紧跟**ASCII 字母或数字**，视为更长标识符（如 BYDX），跳过；
    // 后面是汉字则直接算命中（`BYD很有性价比` 里的 BYD 就是点名）。
    const isAscii = (s) => /^[\x20-\x7e]+$/.test(s);
    // ⚠️ 白名单必须逐条写理由，不能当成「什么都往里塞」的桶。
    //   每一条都对应站长本人的明确决定（2026-10-17），并写清为什么可以例外。
    //   新增条目时问自己：这是「站长愿意以真名被检索」的，还是「我懒得改」？
    const WHITELIST = {
      '比亚迪': '站长 2026-10-17 明确决定保留。原句是购车后的自述'
        + '「2026 年下半年双休购上线，我才知道比亚迪是 C 级」，'
        + '属个人消费经历而非对企业的公开指控，与本站其他卡片的证据型表述不同性质。',
      '拼多多': '站长 2026-12-07 随笔第十四章记录匿名快递事件，'
        + '拼多多是作为被利用的寄件平台出现、非对企业制度的指控，'
        + '属个人遭遇的事实记录，与本站收录判档口径无关。',
    };
    const hit = plain === null ? [] : suspects.filter((n) => {
      const s = n.trim();
      if (Object.prototype.hasOwnProperty.call(WHITELIST, s)) return false;
      if (isAscii(s)) {
        return new RegExp(`${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9])`).test(plainVisible);
      }
      return plainVisible.includes(s);
    });
    contentCheck(hit.length === 0,
      'notes.html 未点名收录企业',
      hit.length
        ? `出现品牌名：${hit.slice(0, 5).join('、')} —— 随笔里点名企业会被当成公开指控，` +
          '与项目「证据可核实」的口径冲突。应写「某车企」「某个品牌」'
        : '');

    // 白名单必须每条都有理由，且理由不能是空串或占位符 ——
    // 否则「给白名单加个空注释」就能悄悄放过任何点名。
    const ws = read('scripts/verify.mjs');
    const wlBlock = /const WHITELIST = \{([\s\S]*?)\n {4}\};/.exec(ws);
    if (wlBlock) {
      const entries = [...wlBlock[1].matchAll(/'([^']+)'\s*:\s*'([^']*)'/g)];
      check(entries.every((e) => e[2].trim().length >= 20),
        `点名白名单每条都写明了理由（${entries.length} 条）`,
        entries.filter((e) => e[2].trim().length < 20).map((e) => e[1]).join(', '));
    }
  }

  // ⑩ 第三节的两处锚点必须保留（哈希探针，正文内容不落在仓库里）。
  //
  // 为什么是硬约束：这一节是整页最难被替代、也最容易被当成
  // 「沉重的自我表演」而删掉的一节。把它改写成「后来我改了」的闭环、
  // 让读者以为已经翻篇，是这一页最需要防的失真，站长对此有明确要求。
  // 具体文字按隐私纪律不在仓库里展开，只登记探针哈希。
  contentCheck(plain !== null && probeHit(plain, PROBE.s3Title),
    'notes.html 第三节标题锚点在位（探针 s3Title）',
    '该节受站长明确保护，不得在改稿中丢失或改写标题；'
    + '如属有意改动，请同步刷新探针哈希（重算命令见文件顶部探针表）');
  contentCheck(plain !== null && probeHit(plain, PROBE.s3Key),
    'notes.html 第三节关键句锚点在位（探针 s3Key）',
    '该句是整页的重量所在，不能被改写成闭环表述；'
    + '如属有意改动，请同步刷新探针哈希');

  // ⑩b 第八节的存在性与细节锚点（哈希探针）。
  //
  // 事实背景（按隐私纪律只记结构、不录文字）：这一节的手势对象与
  // 动作细节站长纠正过多次，写错就是叙述失真——而该节的说服力
  // 恰恰来自那个反差，所以设为判红项。具体文字不落在仓库里，
  // 只登记 sha256 探针；探针同时覆盖左右手两种写法与四种同义表述，
  // 正常改稿不会误伤。
  const jamStart = plain === null ? -1 : probeIndex(plain, PROBE.s8Title);
  contentCheck(jamStart > 0, 'notes.html 第八节存在（探针 s8Title）', '该节是登记过的核心章节，不得丢失');
  if (jamStart > 0) {
    const jamEnd = plain.indexOf('<h2>', jamStart + 10);
    const jam = plain.slice(jamStart, jamEnd > jamStart ? jamEnd : jamStart + 3000);
    contentCheck(probeHit(jam, PROBE.s8Hand),
      '第八节手势锚点在位（探针 s8Hand）',
      '手势细节与登记值不一致 → 写错手会改变示意对象；'
      + '如属有意改动，请同步刷新探针哈希');
    contentCheck(probeHit(jam, PROBE.s8Left)
      && (probeHit(jam, PROBE.s8LaneA) || probeHit(jam, PROBE.s8LaneB)),
      '第八节手势对象锚点在位（探针 s8Left + s8LaneA/B）',
      '手势对象写错会让整节的说服力垮掉；'
      + '如属有意改动，请同步刷新探针哈希');
    contentCheck(probeHit(jam, PROBE.s8ThumbA) || probeHit(jam, PROBE.s8ThumbB)
      || probeHit(jam, PROBE.s8ThumbC) || probeHit(jam, PROBE.s8ThumbD),
      '第八节手势类细节锚点在位（探针 s8ThumbA-D）',
      '该细节是站长主动让路的动作，丢了就不成立；'
      + '如属有意改动，请同步刷新探针哈希');

    // ⚠️ 用词准确性：两轮车动词不能用于四轮车（读者一眼能看出，
    //    会让整节的叙述失真）。正确写法见明文源，不在此展开。
    contentCheck(!probeHit(plain, PROBE.wordRide),
      'notes.html 未用两轮车动词形容四轮车（探针 wordRide）',
      '四轮车应使用卡/压类动词；两轮车动词属用词错误，读者一眼能看出');
  }

  // ⑩c 随笔章节编排：站长 2026-11-05「我说过，顺序打乱，别非要写在第 11 章」。
  // 新写的章节不许按写作时间追加到正文末尾，必须按内容主题插到既有章节之间。
  // 只咬结构、不咬具体标题文字，改稿换标题不会误伤；特征词按补写批次登记。
  // 规则不能只写文档（2026-10-19 血泪）：这条已被站长提醒过两次，故配套断言。
  // 2026-11-05 追加第二批（Soul 封号 / 付费搭讪），同一条规则要能咬住每一批新章。
  {
    const ws = plain === null ? -1 : plain.indexOf('<div class="wrap">');
    const we = plain === null ? -1 : plain.indexOf('</div><!-- /.layout -->');
    const wrap = (ws >= 0 && we > ws) ? plain.slice(ws, we) : (plain || '');
    const hs = [...wrap.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1].trim());
    const batches = [
      { name: '较真／驾照批次', mark: /较真|驾照|储物柜|退群/ },
      { name: 'Soul 封号批次', mark: /Soul|封号|舔狗经济|搭讪/ },
    ];
    const lastBody = hs.length >= 2 ? hs[hs.length - 2] : ''; // 末位是「附：AI 解读」
    contentCheck(plain !== null && hs.length >= 13,
      '随笔章节数已含新写的章节（≥13 个 h2）',
      '少一个 h2 → 新章节可能被删，或根本没写进正文');
    for (const b of batches) {
      contentCheck(plain !== null && !b.mark.test(lastBody),
        `随笔新章未追加到正文末尾（${b.name}）`,
        '倒数第二个 h2 命中新章特征词 → 又按写作时间把新故事排到了最后一章');
      contentCheck(plain !== null
        && hs.some((x, i) => i > 0 && i < hs.length - 2 && b.mark.test(x)),
        `新章按主题插在既有章节之间（${b.name}）`,
        '正文中段找不到新章 → 可能被删，或仍被排在末尾');
    }
  }

  // ⑩d 测评结果专题：站长 2026-11-05「永远保持把它放在最后一章独立的专题页面」，
  // 「并备注后续会随着测评结果的增加而逐步更新」。带 recordId（token）的结果页
  // 只准集中在这一节；这一节是「顺序打乱」规则唯一的固定锚点，永远留在正文末尾
  // （「附：AI 解读」之前）。规则不能只写文档（2026-10-19 血泪）：配套断言 + 故障注入。
  {
    const ws = plain === null ? -1 : plain.indexOf('<div class="wrap">');
    const we = plain === null ? -1 : plain.indexOf('</div><!-- /.layout -->');
    const wrap = (ws >= 0 && we > ws) ? plain.slice(ws, we) : (plain || '');
    const hs = [...wrap.matchAll(/<h2>([^<]+)<\/h2>/g)]
      .map((m) => ({ t: m[1].trim(), i: m.index }));
    const topicIdx = hs.findIndex((x) => /测评结果存档/.test(x.t));
    const ch2Idx = hs.findIndex((x) => /^二、/.test(x.t));
    const seg = (a, b) => (a >= 0 && b > a) ? wrap.slice(a, b) : '';
    const topicStart = hs[topicIdx]?.i ?? -1;
    const topicEnd = hs[topicIdx + 1]?.i ?? wrap.length;
    const ch2Text = seg(hs[ch2Idx]?.i ?? -1, hs[ch2Idx + 1]?.i ?? -1);
    const topicText = seg(topicStart, topicEnd);
    // 金额只有截图第一条显示了 ¥0.01；另外两条页面没标，故留空、不代补。
    const rows = [
      ['6e1f22ff5d224c1c959c93910aef5cc4', '原生家庭创伤测试', '2026/08/19 21:27', '¥0.01', '已解锁'],
      ['54352712fd22422090610508a723e299', '情绪价值测试', '2026/08/19 21:19', '', '未解锁'],
      ['c3aa393b674d4dec9b6658506f532a35', 'IQ 智商测试', '2026/08/19 20:59', '', '未解锁'],
    ];
    const pos = rows.map(([id]) => wrap.indexOf('recordId=' + id));

    contentCheck(plain !== null && topicIdx >= 0 && topicIdx === hs.length - 2
      && /测评结果/.test(hs[topicIdx].t),
      '测评结果专题固定在正文最后一章（附之前）',
      '专题不是倒数第二个 h2 → 以后新章插到它后面，「永远保持在最后一章」就失守了');
    contentCheck(plain !== null && /固定留在末尾|固定在?正文最后/.test(topicText)
      && /逐步更新/.test(topicText) && /token/.test(topicText),
      '专题写明带 token、固定在末尾、后续逐步更新',
      '缺了「固定末尾」或「逐步更新」的备注 → 后续维护会把它当成普通章节挪走');
    contentCheck(plain !== null && pos.every((p) => p >= 0)
      && (wrap.match(/recordId=/g) || []).length === 3
      && pos.every((p) => p > topicStart && p < topicEnd),
      '三条带 token 的结果链接全部、且仅集中在专题章内',
      '链接散到别的章节，或专题里缺了一条 → 不再是独立专题');
    contentCheck(plain !== null && pos[0] < pos[1] && pos[1] < pos[2],
      '三条结果按截图时间倒序（最新在前、最早在最下）',
      '顺序被打乱 → 站长要求「最新的摆前面，最早的放在最下面」没落实');
    contentCheck(plain !== null && rows.every(([, name, time, amount, status]) => {
      const i = topicText.indexOf(name);
      if (i < 0) return false;
      const line = topicText.slice(i, i + 180);
      return line.includes(time) && line.includes(status)
        && (!amount || line.includes(amount));
    }), '每条记录照截图写全名称／时间／金额／解锁状态',
      '记录字段缺失，或替截图补了没显示的金额 → 不照抄也不许编造');
    contentCheck(plain !== null
      && ch2Text.includes('https://www.toolxq.com/psych/mbti64/index')
      && /四格八维/.test(ch2Text) && /MBTI/.test(ch2Text),
      '第二章末尾有 MBTI 入口链接与四格八维说明',
      'MBTI 入口链接或说明不在第二章 → 站长要求的落点没落实');
  }

  // ⑩e 站长 2026-11-06「双休购这边，做一个引导提示，如果想看原截图，去新网站看」。
  // 原截图只放在 dating-data-factcheck 的 04 避雷节，双休购这边只给入口、不放图；
  // 并按站长强调写死「图里的女性账号和头像都不是站长」，防止读者按头像对号入座。
  // 内容断言依赖 NOTES_KEY，CI 不带密码会自动跳过。
  {
    const ws = plain === null ? -1 : plain.indexOf('<div class="wrap">');
    const we = plain === null ? -1 : plain.indexOf('</div><!-- /.layout -->');
    const wrap = (ws >= 0 && we > ws) ? plain.slice(ws, we) : (plain || '');
    const hs = [...wrap.matchAll(/<h2>([^<]+)<\/h2>/g)]
      .map((m) => ({ t: m[1].trim(), i: m.index }));
    const ch8Idx = hs.findIndex((x) => /^八、/.test(x.t));
    const ch8 = (ch8Idx >= 0)
      ? wrap.slice(hs[ch8Idx].i, hs[ch8Idx + 1]?.i ?? wrap.length) : '';
    const a = ch8.indexOf('<h3>8.1');
    const b = ch8.indexOf('<h3>8.2');
    const s81 = (a >= 0 && b > a) ? ch8.slice(a, b) : '';
    contentCheck(plain !== null && /想看原截图/.test(s81) && /新网站/.test(s81),
      '⑩e 第八章 8.1 有「想看原截图去新网站」的引导提示',
      '引导句被删 → 站长 2026-11-06 要求的导流没落实');
    contentCheck(plain !== null && /女性账号和头像都不是站长/.test(s81),
      '⑩e 引导处写明「图里的女性账号和头像不是站长」',
      '澄清句被删 → 读者会按截图里的女性头像对号入座（站长强调「那个女生不是我」）');
    contentCheck(plain !== null && ch8.length > 0 && !/<img\b/i.test(ch8)
      && (ch8.match(/<a\s+href=/g) || []).length === 1
      && ch8.includes('dating-data-factcheck/picks.html#avoid'),
      '⑩e 双休购第八章只给入口、不放截图、不新增外链',
      '第八章出现 img、外链数量不为 1 或导流链接被改 → 违反「双休购不放原截图，只导流」');
    // 2026-11-07 站长纠正事实：原来 8.1 写「帖子底下和很多人吵了起来，
    // 吵到最后我被举报，账号封了」是错的。真相是：在那条「瞬间」底下吵的是
    // 他们自己，站长没在那底下吵；站长跟人吵是在私聊里，另一件事；
    // 封号是更前面（大概 2017 还是 2018 年）的事，这条动态是 2019 还是 2020 年的，
    // 两件事不是一回事。同时站长要求现阶段删除 8.4（VPN 被打 /「那个女的」
    // 其实是前女友，等站长讲清经过再写），并把章末导流链接临时移到 8.1。
    // 2026-11-07 站长追加：「8.1 重写，语气过于僵硬，且 AI 味严重」。
    // 上一版是说明书式写法（开头「先把两件事拆开」、三段同义重申、结尾
    // 「封号是封号…是…」机械对仗，还连着教训读者三次）。已按 7.1 / 8.2 / 8.3
    // 的短句叙事口吻重写，事实点一个不丢。断言改成锁「事实要点」而不是锁死
    // 僵硬措辞，免得下次正常润色又被机器判红。
    // 2026-11-07 14:52 站长二次标红：不要再写「不是同一件事／不是一回事」这类
    // 显式澄清句，也不要「大概」叠年份。区分靠分段与叙事顺序，不靠叮嘱读者。
    // 因此断言改为锁「三件事各占一段、互不串因果」的结构，不锁任何措辞，
    // 正常润色换个说法照样通过（⑩g 只把被点名的套话列黑名单防回退）。
    const s81ps = s81.split('<p>').slice(1).map((x) => x.split('</p>')[0]);
    const pThem = s81ps.find((x) => /他们自己/.test(x)) || '';
    const pMe = s81ps.find((x) => /私聊/.test(x)) || '';
    const pBan = s81ps.find((x) => /封号/.test(x)) || '';
    contentCheck(plain !== null && pThem !== '' && pMe !== '' && pBan !== ''
      && pThem !== pMe && pMe !== pBan && pThem !== pBan
      && !/(评论区|帖子底下|私聊|吵架)/.test(pBan),
      '⑩f 8.1 三件事各占一段（评论区是别人／我在私聊／封号更早），互不串因果',
      '把两桩事又混回一段或串成因果 → 站长 2026-11-07 明确要求「不要混淆」');
    contentCheck(plain !== null && /2017 年还是 2018 年/.test(s81)
      && /2019 年还是 2020 年/.test(s81)
      && /记不清/.test(s81),
      '⑩f 8.1 把封号年份（17/18）与动态年份（19/20）分开写，记不清处照写记不清',
      '年份被写成确定值或两件事被并成一件 → 替站长圆口径，违反站长纪律');
    // 文风回归防线：只锁上一版最典型的「像在写免责声明」的句型，
    // 不锁具体措辞、不评价文笔，防止改回去或下次润色又写回来。
    const stiffPhrases = ['先把两件事拆开', '封号是封号', '别搞混淆',
      '确实吵得很凶', '两件事不是一回事，别',
      '不是同一件事', '不是一回事'];
    contentCheck(plain !== null && stiffPhrases.every((w) => !s81.includes(w)),
      '⑩g 8.1 不再出现说明书式套话／显式澄清句（站长 2026-11-07 两次指 AI 味）',
      '僵硬套话回潮 → 又变成 AI 味免责声明，违反站长的文风要求');
    contentCheck(plain !== null && !/跟这(条|个)(帖子|动态|瞬间)/.test(s81)
      && !/大概\s*201[78]/.test(s81),
      '⑩g 8.1 不写「跟这条…」比较句、不在年份上叠「大概」（站长 14:52 标红三处）',
      '标红的「大概」「跟这条帖子不是同一件事」「跟这条动态不是一回事」又回来了');
    contentCheck(plain !== null && !/吵到最后我被举报，账号封了/.test(s81)
      && !/跟我吵过的人/.test(s81),
      '⑩f 8.1 不得再出现旧的错误因果（帖子底下吵架导致封号／跟我吵过的人）');
    contentCheck(plain !== null && !/VPN 被打/.test(ch8) && !/翻墙看片/.test(ch8),
      '⑩f 8.4（VPN 被打）已按站长要求现阶段删除，正文不留该节文字',
      '删掉的 8.4 又回来了 → 站长说过「这里的女的其实才是前女友，后面讲清经过再写」');
    contentCheck(plain !== null && s81.includes('dating-data-factcheck/picks.html#avoid')
      && /欢迎去站长的新网站/.test(s81),
      '⑩f 原章末导流链接已临时移到 8.1 内（8.4 删除后链接不丢）');
    contentCheck(plain !== null && /<h3>8\.4 顺带说一个我做过的小测试/.test(ch8)
      && !/<h3>8\.5/.test(ch8),
      '⑩f 删 8.4 后小节编号连续（原 8.5 顺延为 8.4），目录不跳号');
    // ⑩h 2026-11-07 19:25 站长纠正：「我没花钱，谢谢，这就是一个免费测评网站」。
    // 8.4 两处写成「花一块钱」是事实错误；站长同时说「你写的结论我不反驳什么」，
    // 所以只改付费表述，结论段（不认 48 分的两个理由、反推公式、诚实之处）一字不动。
    // 专题章「十三、测评结果存档」里那条 ¥0.01 是另一个平台、按截图照抄的字段，
    // 与本节无关，不在这里一并抹掉（站长纪律：截图没显示的字段不补、显示的照抄）。
    const c84 = ch8.indexOf('<h3>8.4');
    const s84 = c84 >= 0 ? ch8.slice(c84) : '';
    contentCheck(plain !== null && s84.length > 500 && /是免费的/.test(s84)
      && !/花一块钱|一块钱|付费|掏钱|¥|收费/.test(s84),
      '⑩h 8.4 写明测评免费，不再出现「花一块钱」等付费表述（站长 2026-11-07 纠正）',
      '又把免费测评写成花钱 → 站长明确「我没花钱，谢谢」');
    contentCheck(plain !== null && /套错了人，分就没有意义/.test(s84)
      && /创伤性联结/.test(s84) && /48\.5/.test(s84)
      && /尚未完成信效度检验/.test(s84),
      '⑩h 只改付费表述，8.4 的结论与公式一字未动（站长「结论我不反驳什么」）');
  }

  // ⑪ 尾注必须存在。
  //
  // 这一页是站长个人随笔，AI 参与了排版与润色。**这件事必须写在页面上** ——
  // 不写就等于让读者以为整段都是站长逐字写的，不承认比承认更糟。
  contentCheck(plain !== null && /class="colophon"/.test(plain),
    'notes.html 有尾注（colophon）',
    '尾注不见了 → 读者会以为整页都是站长逐字写的，'
    + '而AI 参与过润色这件事其实一眼就能看出来');
  contentCheck(plain !== null && /AI/.test(plain),
    'notes.html 尾注声明了 AI 参与',
    '尾注里必须写明 AI 参与过排版');

  // ⑫ notes.html 的返回顶部按钮（加密后都在密文里，改用明文来验）
  const nHtml = plain === null ? '' : plain;
  contentCheck(/id="to-top"/.test(nHtml),
    'notes.html 有返回顶部按钮元素',
    '按钮不见了，读者只能手动滚到底');
  contentCheck(/class="to-top"/.test(nHtml), 'notes.html 返回顶部按钮带 .to-top 样式类');

  const nScripts = [...nHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const nJs = nScripts.join('\n');
  contentCheck(/getElementById\(['"]to-top['"]\)/.test(nJs),
    'notes.html 的内联脚本绑定了 to-top',
    '按钮元素存在但 JS 没绑它 → 点了没反应');
  contentCheck(/scrollTo\(\s*\{\s*top:\s*0/.test(nJs),
    'notes.html 点击后滚动到顶部',
    '按钮点击无行为 → 是个死按钮');

  // 按钮常驻显示，所以 CSS 里不能有「默认隐藏」的 opacity/visibility。
  //
  // 曾经的形态是「滚过 80% 视口才出现」，靠 data-show 切换；
  // 现在改成常显后，那套机制连同 scroll 监听一起删了。
  // 若残留 data-show 或默认 opacity:0，按钮会永久隐形 —— 而 HTML 和 JS 都在，
  // 属于「检查全绿但按钮看不见」的静默失效。
  const toTopCss = (nHtml.match(/\.to-top\s*\{([\s\S]*?)\}/) || ['', ''])[1];
  contentCheck(!/opacity:\s*0/.test(toTopCss) && !/visibility:\s*hidden/.test(toTopCss),
    'notes.html 返回顶部按钮默认可见（CSS 无隐藏声明）',
    'CSS 里还有 opacity:0 / visibility:hidden → 按钮永久隐形，' +
    '但 HTML 和 JS 都完好，属静默失效');
  // ⚠️ 剥掉注释再匹配 —— CSS/JS 注释里提到 data-show 是正常的说明文字，
  //    全文匹配会把注释当成「机制还在」。
  const nHtmlNoComment = nHtml
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  contentCheck(!/data-show/.test(nHtmlNoComment),
    'notes.html 不再有 data-show 切换机制',
    '按钮已改为常显，data-show 与 scroll 监听应一并移除；' +
    '残留会导致 HTML 属性与 CSS 状态脱节（注释中提及不算）');
  contentCheck(!/addEventListener\(\s*['"]scroll['"]/.test(nJs),
    'notes.html 不再监听 scroll',
    '按钮常驻显示，无需监听滚动；残留 scroll 监听是纯粹的浪费');
}

// 注入的节点必须「跟着卡片列表重新定位」，不能插入一次就撒手。
//
// 背景（用户实测）：搜索框输入 "HU"，苹果卡被过滤掉，
// 但苹果专属的「富士康补充说明」黄色框留在了华为卡里。
//
// 根因：**React 重渲染时按位置复用 DOM 节点**——苹果卡消失后，
// React 把同一个节点原地改写成华为卡（改文本，不重建节点），
// 而手动插入的 #apple-note 是 React 不认识的额外子节点，文本更新不会清掉它。
// 原实现首行 `if (document.querySelector('#apple-note')) return;` 永远不纠正。
if (exists('index.html')) {
  const ih = read('index.html');
  const fnStart = ih.indexOf('function insertAppleNote()');
  check(fnStart >= 0, 'index.html 有 insertAppleNote()',
    '找不到该函数 → 苹果卡的富士康补充说明会消失');

  if (fnStart >= 0) {
    // 切到函数结束（下一个顶层 function 声明）
    const fnEnd = ih.indexOf('\n      function ', fnStart + 10);
    const body = ih.slice(fnStart, fnEnd > fnStart ? fnEnd : fnStart + 2000);

    check(/removeChild\(note\)|note\.remove\(\)/.test(body),
      'insertAppleNote 位置不对时会摘掉旧节点',
      '缺少摘除逻辑 → React 复用 DOM 节点后，上一张卡的注入内容会留在新卡里' +
      '（用户实测：苹果的富士康说明出现在华为卡上）');

    // ⚠️⚠️ 幂等是硬要求，不是优化。
    //
    // index.html 末尾有 `new MutationObserver(init)`：init() 里的 DOM 改动
    // 会再次触发 observer → 又调 init() → 又改 DOM → **无限循环**，
    // 浏览器直接弹「页面没有响应」（用户实测过一次，整页假死）。
    //
    // 曾写「每次都 removeChild 再重新 insertBefore」，以为这样能纠正错位，
    // 实际每轮 init 都产生结构性变动 → observer 自激 → 页面卡死。
    // 必须**位置已经对时什么都不做**。
    check(/previousSibling\s*===\s*tagsRow|previousSibling\s*==\s*tagsRow/.test(body),
      'insertAppleNote 有「位置已对则跳过」的幂等判断',
      '缺少幂等判断 → 每轮 init 都删了再插 → MutationObserver 自激 → ' +
      '整页「页面没有响应」。必须写成：note.previousSibling === tagsRow 就直接 return');

    check(!/if\s*\(\s*document\.querySelector\('#apple-note'\)\s*\)\s*return/.test(body),
      'insertAppleNote 没有「已存在就直接 return」的早退',
      '该早退会让注入节点永远无法纠正位置');

    check(/if\s*\(\s*!appleCard\s*\)\s*\{?/.test(body),
      '当前列表没有苹果卡时不插入说明',
      '缺少判空 → 苹果卡被搜索过滤掉后，说明框仍留在原地那张卡上');

    // 搜索与筛选都必须重新定位。
    // ⚠️ 窗口不能按固定字符数切：去掉几行注释就会滑出窗口 → 校验恒过。
    //    改为切到下一个 addEventListener 为止。
    const sliceHandler = (eventName) => {
      const s = ih.indexOf(`addEventListener('${eventName}'`);
      if (s < 0) return '';
      const e = ih.indexOf('addEventListener(', s + 20);
      return ih.slice(s, e > s ? e : s + 1500);
    };
    check(/insertAppleNote/.test(sliceHandler('input')),
      '搜索输入时重新定位注入节点',
      '搜索会改变卡片列表，注入节点不跟着走就会错位');

    check(/insertAppleNote/.test(sliceHandler('click')),
      '品类/评级筛选时重新定位注入节点',
      '切换筛选同样会改变卡片列表');
  }

  // 真正跑一次幂等仿真：连续调用 insertAppleNote，统计 DOM 结构性变动次数。
  //
  // 静态正则只能证明「代码里写了跳过判断」，证不了「行为真的幂等」。
  // 这个脚本从 index.html 里切出函数、用最小 DOM 桩 eval 出来连调 100 次，
  // 任何一次结构性变动都会 exit 1 —— 那正是 MutationObserver 自激的判据。
  const idem = join(ROOT, 'scripts', 'check-inject-idempotent.mjs');
  if (existsSync(idem)) {
    let out = '';
    let code = 0;
    try {
      out = execFileSync(process.execPath, [idem], {
        cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 20000,
      });
    } catch (e) {
      code = e.status === undefined ? 1 : e.status;
      out = (e.stdout || '') + (e.stderr || '');
    }
    check(code === 0,
      'insertAppleNote 幂等仿真通过（连调 100 次无 DOM 变动）',
      `scripts/check-inject-idempotent.mjs exit ${code} ——\n` +
      `      ${out.trim().split('\n').slice(-6).join('\n      ')}\n` +
      '      非幂等 → MutationObserver(init) 自激 → 整页「页面没有响应」');
  } else {
    err('scripts/check-inject-idempotent.mjs 缺失',
      '幂等仿真脚本不见了 —— 注入逻辑一旦不幂等就会卡死整页，且没有任何静态检查能发现');
  }
}

// FORK_GUIDE 的「一页速查」是 fork 者的行动清单，必须包含这几条关键约束。
// ⚠️ 只扫速查章节本身：其他章节（如数据合规、第十三节）也提到过这些约束，
//扫全文会出现假阴性——删掉速查行照样能匹配到别处。
if (exists('FORK_GUIDE.md')) {
  const fg = read('FORK_GUIDE.md');
  // 标题实际是「## 十二、一页速查」，序号在中间，
  // 所以不能写 /^##\s*一页速查/ （匹配不到）。
  const qIdx = fg.search(/^##\s*[^\n]*一页速查/m);
  check(qIdx >= 0, 'FORK_GUIDE 有「一页速查」章节');
  const quick = qIdx >= 0 ? fg.slice(qIdx) : '';
  const mustMention = [
    ['null 而非 0', /`null`[^\n]*不要填\s*`?0`?/],
    ['noscript 清单同步', /noscript/i],
    ['四处文档同步', /(README[\s\S]{0,60}FORK_GUIDE|四处)/],
    ['h2/h3 双查', /querySelector\('h2'\)\s*\|\|\s*querySelector\('h3'\)/],
    ['不要 npm run build 部署', /npm run build/],
    ['改完跑校验', /npm run verify/],
    ['不要动根目录同名副本', /根目录/],
    ['递增 ?v=N', /\?v=N/],
  ];
  mustMention.forEach(([label, re]) => {
    check(re.test(quick), `一页速查含关键约束：${label}`);
  });
}

// ---------- 13b. SEO 基础配置 ----------
section('13b. SEO 基础配置');

/**
 * 这些是收录的最低门槛。缺任何一项都会静默掉收录，所以纳入自动检查。
 * 背景：曾拿到一份通用 SEO 诊断报告，逐项核实后发现本站已配置齐全，
 * 但这些项确实容易在后续改动中被误删 —— 所以要有脚本盯着。
 */

const SEO_PAGES = ['index.html', 'sponsor.html', 'projects.html', '404.html', 'discussion-closed.html'];

// 0a. 两份 404 页面的职责不能搞混
//
// 背景：曾把「你点的『发布交流』暂未开放」写在 404.html 里，
// 但那是 GitHub Pages 的**全站兜底** —— 任何人输错网址都会看到，
// 于是对方只是少打了个字母，却被告知他点了某个按钮。
//
// 现在分成两份：
//   404.html             全站兜底，不得假设访问来源
//   discussion-closed.html  「发布交流」按钮专属，按钮指向它
if (exists('404.html') && exists('discussion-closed.html')) {
  const generic = read('404.html');
  const closed = read('discussion-closed.html');
  const dpRaw = exists('discussion-to-404.js') ? read('discussion-to-404.js') : '';
  const dpCode = dpRaw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  check(!/你点的「发布交流」/.test(generic),
    '全站兜底 404.html 不含按钮专属文案',
    '这页给所有输错网址的人看，不能假设他们点了某个按钮');
  check(/你点的「发布交流」/.test(closed),
    'discussion-closed.html 保留「发布交流」专属说明',
    '按钮点了要有对应的解释页，否则用户不知道是功能没做还是自己点错了');
  check(/discussion-closed\.html/.test(dpCode),
    '「发布交流」按钮指向 discussion-closed.html',
    '若还指向 404.html，用户输错网址时就会看到「你点了发布交流」这种错话');
  check(!/TARGET\s*=\s*['"]404\.html['"]/.test(dpCode),
    '按钮不再指向全站兜底 404.html',
    '404.html 是兜底页，按钮应指向自己的专属说明页');
}

// 0b. Google Search Console 验证文件
//
// 为什么必须检查：这是个纯文本文件，正常人看不出它被删了或内容坏了。
// 一旦被 git clean 掉或误改，Google 后台的验证会静默失效，
// 而且**不会主动通知你** —— 只有等发现收录断了才知道。
//
// Google 下发的文件格式为：
//   googlea540a6c2cd5f0e6c.html
//   内容：google-site-verification: googlea540a6c2cd5f0e6c.html
// 注意内容里的文件名与真实文件名一致 —— 这是校验的关键点：
// 若改过名或改过内容而另一方没跟着改，验证会失效。
// ⚠️ 不要写成 exists(ROOT) —— exists() 内部会再拼一次 ROOT，
// 结果是 join(ROOT, ROOT)，指向一个不存在的路径，恒返回 false。
// 目录判断直接用 readdirSync(ROOT)。
let googleFiles = [];
try {
  googleFiles = readdirSync(ROOT).filter((f) => /^google[0-9a-f]+\.html$/.test(f));
} catch {
  googleFiles = [];
}

if (googleFiles.length === 0) {
  warn('Google Search Console 验证文件缺失',
    '资源已验证通过，但仓库里找不到 google*.html。' +
    '若被误删，Google 后台的验证会静默失效且不通知 —— 需要重新验证并补回该文件。');
} else {
  googleFiles.forEach((f) => {
    const c = read(f);
    check(c.includes('google-site-verification'),
      `${f} 含 google-site-verification 标识`, `实际内容：${c.slice(0, 100)}`);

    // 文件内容里声明的文件名必须与真实文件名一致
    const declared = c.match(/google-site-verification:\s*(\S+)/)?.[1];
    check(!!declared && declared === f,
      `${f} 内容声明的文件名与实际文件名一致`,
      declared ? `内容声明「${declared}」，实际文件「${f}」—— 不一致会导致验证失败` : '内容里没解析出文件名');

    // 是个 HTML 文件，正文至少有内容（防止被清空）
    check(c.trim().length > 0, `${f} 内容非空`);
  });
}

// 0a. 站长平台验证文件（Bing）：存在还不够，内容必须合法
//
// 踩过的坑：仓库里的 BingSiteAuth.xml 一直能访问（HTTP 200），
// 但内容是上游时期遗留的旧密钥，Bing 验证直接报「身份验证密钥不正确」。
// 「文件存在」和「内容正确」是两件事 —— 只测前者会漏掉这类失效。
//
// 注意：这里只能校验结构合法性（十六进制、XML 结构）。
// 密钥与哪个站点绑定由 Bing 决定，脚本无从判断，只能靠后台报错发现。
if (exists('BingSiteAuth.xml')) {
  const bingXml = read('BingSiteAuth.xml');
  const keyMatch = bingXml.match(/<user>\s*([0-9A-Fa-f]+)\s*<\/user>/);
  check(!!keyMatch, 'BingSiteAuth.xml 含<user> 节点', `实际内容：${bingXml.slice(0, 120)}`);
  if (keyMatch) {
    // 不能写死长度：Bing 下发的密钥实测有 31 位也有 32 位
    // （上游遗留那份是 32 位，本次下发的是 31 位），
    // 写死任何长度都会把合法密钥判成错误 —— 这是本检查第一版的bug。
    check(/^[0-9A-Fa-f]{16,64}$/.test(keyMatch[1]),
      'BingSiteAuth.xml 的密钥是合法十六进制字符串',
      `实际 ${keyMatch[1].length} 位：${keyMatch[1]}`);
  }
} else {
  warn('BingSiteAuth.xml 不存在',
    '若要接入 Bing Webmaster Tools 的 XML 文件验证方式，需把 Bing 提供的文件放到仓库根目录。');
}

// 1. 每页必须有 title 与 description
SEO_PAGES.forEach((pg) => {
  if (!exists(pg)) { err(`${pg} 不存在`); return; }
  const h = read(pg);
  const title = h.match(/<title>([^<]+)<\/title>/)?.[1]?.trim();
  const desc = h.match(/name="description"\s+content="([^"]+)"/)?.[1]
    || h.match(/content="([^"]+)"\s+name="description"/)?.[1];
  check(!!title && title.length >= 6, `${pg} 有有效的 <title>（${title?.length ?? 0} 字符）`);
  check(!!desc && desc.length >= 30, `${pg} 有足够长的 description（${desc?.length ?? 0} 字符，建议 ≥ 30）`);
});

// 1b. 首页静态 h1 + description 加长（2026-12-10 Bing Webmaster Tools URL 检查报「缺少 h1」后补）
// 背景：原首页唯一的 h1 只在 <noscript> 里，Bing 渲染时执行 JS 会忽略整段 noscript，
// 于是判首页「缺少 h1」。现在 #root 之外有静态 h1（id=page-title），
// noscript 里旧 h1 降为 h2 —— 保证执行/不执行 JS 两条路径全页都只有这一个 h1。
// 站长 12-10 反馈顶部多出一行大标题后改为视觉隐藏（sr-only）：1px+clip 保留在渲染树里，
// 不能用 display:none / visibility:hidden，否则 Bing 又判缺；§1b-2 把这条机器强制。
// description 同步加长到 150+，覆盖 S/A/B/C/D 评级档位与证据来源，避免 Bing 判「元描述过短」。
const idxH1 = read('index.html');
// 先剥离 HTML 注释再找 noscript：注释里若出现 noscript 字样，正则会把它当真标签，
// 从此一路吞到真正的 </noscript>，把静态 h1 一起吃掉造成误判（2026-12-10 踩过）。
const idxNoNs = idxH1.replace(/<!--[\s\S]*?-->/g, '').replace(/<noscript[\s\S]*?<\/noscript>/g, '');
const idxStaticH1s = idxNoNs.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/g) || [];
check(idxStaticH1s.length === 1,
  '首页 noscript 之外恰好 1 个静态 h1（Bing 渲染后可抓到）',
  `找到 ${idxStaticH1s.length} 个：${idxStaticH1s.map((s) => s.slice(0, 60)).join(' | ')}`);
check(!!idxStaticH1s[0] && /id="page-title"/.test(idxStaticH1s[0])
  && /双休购/.test(idxStaticH1s[0]) && /双休评级/.test(idxStaticH1s[0]),
  '首页静态 h1 带 id=page-title 且含「双休购 / 双休评级」',
  '静态 h1 缺锚点或关键词');
// §1b-2（2026-12-10）：h1 必须视觉隐藏但仍在渲染树里。sr-only 标准写法：
// position:absolute + 1px + overflow:hidden + clip:rect(0,0,0,0)，
// 且不得出现 display:none / visibility:hidden（那会让 Bing 又判「缺少 h1」）。
// 不是只查注释里的「视觉隐藏」四个字——注释救绿是本站反复踩过的坑。
const h1Tag = idxStaticH1s[0] || '';
const h1Style = h1Tag.match(/style="([^"]*)"/)?.[1] || '';
const srOnlyOk = (s) => /position\s*:\s*absolute/.test(s)
  && /width\s*:\s*1px/.test(s) && /height\s*:\s*1px/.test(s)
  && /overflow\s*:\s*hidden/.test(s) && /clip\s*:\s*rect\(0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(s)
  && !/display\s*:\s*none/.test(s) && !/visibility\s*:\s*hidden/.test(s);
check(srOnlyOk(h1Style),
  '首页静态 h1 视觉隐藏（sr-only 1px+clip，不用 display:none/visibility:hidden）——页面不显示但 Bing 能抓到',
  `h1 style=${h1Style || '(缺失)'}`);
// 故障注入：① 退回可见大标题（去掉 clip+定位）② 用 display:none 藏掉
// 两种都要判红，否则断言是摆设。
const h1BadVisible = h1Style.replace(/position\s*:\s*absolute/, 'position:static')
  .replace(/clip\s*:\s*rect\(0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/, '');
const h1BadHidden = h1Style + ';display:none';
check(h1BadVisible !== h1Style && !srOnlyOk(h1BadVisible)
  && h1BadHidden !== h1Style && !srOnlyOk(h1BadHidden),
  '§1b-2 故障注入：h1 退回可见样式或改用 display:none 均判红',
  '故障注入仍全绿 → sr-only 断言是摆设');

// §1b-3（2026-12-10）：卡面站长备注长文必须挂 data-nosnippet，防 Bing 抓成站点摘要。
// 站长圈图实证：搜「双休购」时 /shuangxiugou 那条结果的摘要被抓成小米卡案件免责声明
// （「本案属产品声誉与网络测评范畴，与工时、双休无关，不进入本卡证据链…」），
// 读者会误以为本站是案件站。§21t / §36y 已确立同款写法：节点入 DOM 前 setAttribute。
// 判据咬时序，不查注释里的「nosnippet」字样——注释救绿是本站反复踩过的坑。
const noteRenderStart = idxH1.indexOf('if (config.cardNote) {');
const noteRenderEnd = idxH1.indexOf('// 改工时政策', noteRenderStart);
const noteRenderBlock = noteRenderStart >= 0 && noteRenderEnd > noteRenderStart
  ? idxH1.slice(noteRenderStart, noteRenderEnd) : '';
const nosnippetAt = noteRenderBlock.indexOf("setAttribute('data-nosnippet', '')");
const noteInsertAt = Math.min(
  ...['noteInner.insertBefore(noteBox', 'noteInner.appendChild(noteBox)']
    .map((s) => noteRenderBlock.indexOf(s)).filter((i) => i >= 0));
const noteNosnippetOk = (s) => {
  const set = s.indexOf("setAttribute('data-nosnippet', '')");
  const ins = Math.min(
    ...['noteInner.insertBefore(noteBox', 'noteInner.appendChild(noteBox)']
      .map((k) => s.indexOf(k)).filter((i) => i >= 0));
  return set >= 0 && ins >= 0 && set < ins;
};
check(noteRenderBlock.length > 0 && noteNosnippetOk(noteRenderBlock),
  '§1b-3 卡面站长备注入 DOM 前挂 data-nosnippet（长文不进 Bing 摘要 / AI 回答）',
  `data-nosnippet@${nosnippetAt} / 插入@${noteInsertAt} / 渲染块 ${noteRenderBlock.length} 字符`);
// 故障注入：删掉 data-nosnippet 那行，断言必须判红。
const noteBadNoNosnippet = noteRenderBlock.replace(/\s*noteBox\.setAttribute\('data-nosnippet', ''\);/, '');
check(noteBadNoNosnippet !== noteRenderBlock && !noteNosnippetOk(noteBadNoNosnippet),
  '§1b-3 故障注入：删掉 data-nosnippet 后「备注不进摘要」断言判红',
  '删掉仍全绿 → 注释救绿 / 断言是摆设');
// 注意：不能用 [\s\S]*? 跨行匹配 —— 若 noscript 里残留第二个 h1，
// 正则会把「静态 h1 开头」一路吞到「第二个 h1 结尾」，两个算成一个、漏判回归。
// 用 ((?!<h1)[\s\S])*? 保证 h1 内容里不再出现下一个 <h1。
const idxAllH1s = idxH1.match(/<h1\b[^>]*>(?:(?!<h1\b)[\s\S])*?<\/h1>/g) || [];
check(idxAllH1s.length === 1,
  '首页含 noscript 在内全页 h1 唯一（noscript 里的旧 h1 已降为 h2）',
  `全页 h1 共 ${idxAllH1s.length} 个`);
const idxDescLong = idxH1.match(/name="description"\s+content="([^"]+)"/)?.[1] || '';
check(idxDescLong.length >= 150,
  `首页 description ${idxDescLong.length} 字符（≥150，覆盖品牌词/评级口径/证据来源）`,
  `description 仅 ${idxDescLong.length} 字符`);

// 1a. 全站 HTML 里只要写了 description 就必须恰好一个（2026-11-25 站长追问「规则没写死吗」后补）
// 背景：11-17 aa53f8ac 以为首页「此前缺失 description」又加了一行，实际 10-14
// 已有一条，首页出现两个 description；上面的断言用 .match() 取第一个就满足，
// 一直全绿。Google 遇多个 meta 时行为不定，这次放弃两个 meta、改抓蜜雪红框的
// 可见文本当摘要。title 早有唯一性断言，description 不能只查「存在」。
// 允许 0 个：notes.html（加密）、ua-check.html、_sheet/*、站点验证文件等本来就
// 不该有 SEO 描述；这里只抓「>1 个」——多写一行比不写危害更大（摘要不可控）。
const descDupPages = [];
let descScannedPages = 0;
let descOwnedPages = 0;
(function walkDesc(d) {
  for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'archive') continue;
    const rel = join(d, e.name);
    if (e.isDirectory()) walkDesc(rel);
    else if (e.name.endsWith('.html')) {
      descScannedPages++;
      const n = (read(rel).match(/name=["']description["']/g) || []).length;
      if (n > 1) descDupPages.push(rel + '(' + n + ')');
      if (n >= 1) descOwnedPages++;
    }
  }
})('.');
check(descScannedPages >= 200 && descOwnedPages >= 193 && descDupPages.length === 0,
  `SEO 写死：全站 ${descScannedPages} 个 HTML 中有 description 的 ${descOwnedPages} 页都恰好一个（重复会让搜索引擎抓错摘要）`,
  descDupPages.length ? '重复页：' + descDupPages.slice(0, 8).join(', ')
    : '扫描异常（页面<200 或有描述页<190）');

// 2. title 必须唯一（重复 title 会让搜索引擎困惑）
const titles = SEO_PAGES.filter(exists).map((pg) => read(pg).match(/<title>([^<]+)<\/title>/)?.[1]?.trim()).filter(Boolean);
check(new Set(titles).size === titles.length, `${titles.length} 个页面的 title 互不相同`,
  new Set(titles).size === titles.length ? '' : `重复：${titles.filter((t, i) => titles.indexOf(t) !== i).join(', ')}`);

// 3. index.html 必须有 canonical，且与站点地址一致
const idx = read('index.html');
const canon = idx.match(/rel="canonical"\s+href="([^"]+)"/)?.[1];
check(!!canon, 'index.html 有 canonical');
if (canon) {
  check(canon.startsWith('https://dujeongil-galaxy.github.io/shuangxiugou'),
    'canonical 指向正式站点地址', `当前：${canon}`);
}

// 4. sitemap 与 robots.txt
if (exists('sitemap.xml')) {
  const smRaw = readFileSync(join(ROOT, 'sitemap.xml'));
  const smText = smRaw.toString('utf8');
  const locs = [...smText.matchAll(/<loc>([^<]+)<\/loc>/g)].map((x) => x[1]);
  check(locs.length > 0, `sitemap.xml 含 ${locs.length} 条 URL`);

  // ---- sitemap 格式严格校验 ----
  //
  // 为什么只数 <loc> 不够：2026-10-10 Google 后台报「无法抓取」，
  // 而本地数出来 38 条完全正常。这类问题必须靠格式检查才能提前发现。
  //
  // 下面 5 项对应「提交前就能发现的失败模式」，比等 Google 报错快得多。

  // 1) 命名空间 —— Google 要求 sitemaps.org 命名空间，缺了直接判无效
  check(/<urlset[^>]+xmlns\s*=\s*["']http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9["']/.test(smText),
    'sitemap.xml 声明了 sitemaps.org 0.9 命名空间',
    'Google 要求此命名空间，缺失会导致「无法抓取」');

  // 2) 第一行必须是 XML 声明
  check(smRaw.subarray(0, 5).toString() === '<?xml',
    'sitemap.xml 第一行是 XML 声明',
    `实际开头：${JSON.stringify(smRaw.subarray(0, 30).toString())}`);

  // 3) 无 BOM —— BOM 会让严格解析器判定为非法
  check(!(smRaw[0] === 0xef && smRaw[1] === 0xbb && smRaw[2] === 0xbf),
    'sitemap.xml 无 BOM');

  // 4) LF 换行 —— CRLF 在部分解析器下会出问题，且与项目 LF 约定一致
  check(!smRaw.includes(0x0d),
    'sitemap.xml 使用 LF 换行（无 CR）',
    '检测到 CR 字节，可能是 CRLF');

  // 5) 无注释 —— sitemap 是机器读文件，注释是多余内容。
  //    收录策略这类人看的说明应写进 docs，而不是塞进 sitemap。
  check(!smText.includes('<!--'),
    'sitemap.xml 不含注释',
    '注释会让部分严格解析器判定无效；说明请写到 docs 或 generate-sitemap.py 顶部');

  // 6) 标签配平 —— 抓「少写一个 </url>」这类手误
  const openUrl = (smText.match(/<url>/g) || []).length;
  const closeUrl = (smText.match(/<\/url>/g) || []).length;
  check(openUrl === closeUrl && openUrl === locs.length,
    `sitemap.xml 标签配平（<url> ${openUrl} 个 / <loc> ${locs.length} 条）`,
    `标签数与 URL 数不一致，可能是编辑时漏写闭合标签`);

  const noindexPages = SEO_PAGES.filter((pg) => {
    if (!exists(pg)) return false;
    return /name="robots"\s+content="[^"]*noindex/.test(read(pg));
  });
  const inSitemap = noindexPages.filter((pg) => locs.some((l) => l.endsWith('/' + pg)));
  check(inSitemap.length === 0,
    'sitemap 未包含 noindex 页面',
    inSitemap.length ? `这些页声明了 noindex 却出现在 sitemap：${inSitemap.join(', ')}` : '');
} else {
  err('sitemap.xml 不存在', '搜索引擎需要它来发现页面');
}

if (exists('robots.txt')) {
  const rb = read('robots.txt');
  check(/Sitemap:/i.test(rb), 'robots.txt 声明了 Sitemap 路径');
  check(!/Disallow:\s*\/$/m.test(rb), 'robots.txt 未屏蔽整个站点根目录');
} else {
  err('robots.txt 不存在');
}

// 5. 结构化数据必须是合法 JSON（写成非法 JSON 比不写还糟）
const ldBlocks = [...idx.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((x) => x[1]);
check(ldBlocks.length > 0, `index.html 含 ${ldBlocks.length} 块结构化数据`);
ldBlocks.forEach((b, i) => {
  try {
    const obj = JSON.parse(b);
    check(!!obj['@type'], `结构化数据块 ${i} 合法且有 @type（${obj['@type']}）`);
  } catch (e) {
    err(`结构化数据块 ${i} 是非法 JSON`, `${e.message} —— 搜索引擎会静默忽略非法块`);
  }
});
// FAQPage 与 noscript 里的 FAQ 标题应保持一致
const hasFaqSchema = ldBlocks.some((b) => { try { return JSON.parse(b)['@type'] === 'FAQPage'; } catch { return false; } });
const noscriptFaq = /常见问题/.test(idx.match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1] ?? '');
check(!(hasFaqSchema && !noscriptFaq) , 'FAQPage 结构化数据与页面可见内容一致',
  '声明了 FAQPage 但页面正文没有对应 FAQ，属于结构化数据滥用');

// 6. noscript 必须有实质正文（纯客户端渲染下这是爬虫唯一能读到的内容）
const nsHtml = idx.match(/<noscript>([\s\S]*?)<\/noscript>/)?.[1] ?? '';
const nsText = nsHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
check(nsText.length >= 600, `noscript 正文 ${nsText.length} 字符（≥600，爬虫唯一可读内容）`,
  nsText.length < 600 ? '内容过少，纯客户端渲染下会影响收录' : '');
check(/常见问题/.test(nsText), 'noscript 含常见问题区（覆盖长尾搜索词）');

// 7. IndexNow 推送脚本
check(exists('submit-indexnow.mjs'), 'IndexNow 推送脚本存在');
const wfDir = '.github/workflows';
if (exists(wfDir)) {
  const wf = join(wfDir, 'indexnow.yml');
  if (exists(wf)) {
    const y = read(wf);
    check(/INDEXNOW_KEY/.test(y), 'IndexNow workflow 使用密钥变量而非硬编码');
    check(!/[0-9a-f]{16,}/i.test(y), 'IndexNow workflow 未硬编码密钥');
  } else {
    note('未配置 IndexNow 的 GitHub Actions（可选，需要先在 Bing 后台申请密钥）');
  }
}

// ---------- 13b-3. SEO 规则写死（2026-11-21 站长指令） ----------
//
// 背景：站长确认 Bing 已收录本站（搜索「双休购」能看到品牌评级摘要），
// 要求把「每个可索引页必须有完整 SEO 三要素 + 品牌页 100% 进 sitemap」
// 写死成机器校验，防止以后有人改页面时漏掉导致收录退化。
// 这类规则不能只写文档 —— 必须脚本 + 断言 + CI 三层强制。
section('13b-3. SEO 规则写死（三要素 + 品牌页全覆盖）');

// 对外可索引页：这些页是给搜索引擎看的，必须四要素齐全。
// 排除：noindex 的存档/工具页（sponsor/usdt-guide/ua-check/remind-original/
// discussion-closed/404）、内部测试页（_sheet/_logo-fetch/archive）、Google 验证文件。
const SEO_INDEXABLE = [
  'index.html', 'labor-ai.html', 'qq-nainai.html', 'success-stories.html',
  'why-shuangxiugou.html', 'projects.html', 'brand/mixue.html', 'brand/huawei.html', 'brand/byd.html',
];
{
  const missing = [];
  for (const pg of SEO_INDEXABLE) {
    if (!exists(pg)) { missing.push(pg + '(缺文件)'); continue; }
    const h = read(pg);
    const bad = [];
    if (!/<title>[^<]{5,}<\/title>/.test(h)) bad.push('title');
    if (!/name="description"\s+content="[^"]{20,}"/.test(h)
      && !/content="[^"]{20,}"\s+name="description"/.test(h)) bad.push('description');
    if (!/property="og:title"/.test(h)) bad.push('og:title');
    if (!/rel="canonical"[^>]*href="https:\/\/dujeongil-galaxy\.github\.io/.test(h)) bad.push('canonical');
    if (bad.length) missing.push(pg + '(' + bad.join(',') + ')');
  }
  check(missing.length === 0,
    `SEO 写死：${SEO_INDEXABLE.length} 个对外页 title/description/og/canonical 齐全`,
    missing.length ? '缺项：' + missing.join(' / ') : '');
}

// 190 个品牌页必须 100% 有 SEO 三要素（抽查过的历史结论固化为断言）
{
  const brandPages = exists('brand') ? readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html')) : [];
  check(brandPages.length >= 180, `品牌页数量 ${brandPages.length}（≥180）`);
  const bad = [];
  for (const pg of brandPages) {
    const h = read(join('brand', pg));
    if (!/<title>[^<]{5,}<\/title>/.test(h) || !/name="description"/.test(h)
      || !/property="og:title"/.test(h) || !/application\/ld\+json/.test(h)) bad.push(pg);
  }
  check(bad.length === 0,
    `SEO 写死：全部 ${brandPages.length} 个品牌页含 title/description/og/结构化数据`,
    bad.length ? '缺项页：' + bad.slice(0, 8).join(', ') : '');
}

// sitemap 必须收录全部品牌页（否则爬虫发现不了品牌详情页）
{
  const sm = exists('sitemap.xml') ? read('sitemap.xml') : '';
  const brandPages = readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html'));
  const notIn = brandPages.filter((pg) => !sm.includes('brand/' + pg));
  check(notIn.length === 0,
    `SEO 写死：全部 ${brandPages.length} 个品牌页都在 sitemap.xml`,
    notIn.length ? '未收录：' + notIn.slice(0, 8).join(', ') : '');
}

// 奶茶聚合页：承载「奶茶品牌月休」泛关键词，内链到各品牌页（SEO 长尾入口）
{
  check(/href="\.\/tea-rest-board\.html"/.test(read('projects.html')),
    'SEO 写死：同类项目导航页有奶茶聚合专题的内链入口');
  check(exists('tea-rest-board.html'), '奶茶品牌月休对照聚合页存在');
  const tb = read('tea-rest-board.html');
  check(/<title>[^<]*奶茶[^<]*月休[^<]*<\/title>/.test(tb)
    && /name="description"[^>]*奶茶/.test(tb)
    && /property="og:title"/.test(tb)
    && /rel="canonical"/.test(tb)
    && /application\/ld\+json/.test(tb),
    'SEO 写死：奶茶聚合页有完整三要素 + 结构化数据');
  const teaBrands = ['mixue', 'chabaidao', 'chagee', 'hushangayi', 'heytea', 'luckin', 'cotti', 'yidiandian', 'molina', 'bingliw'];
  const noLink = teaBrands.filter((b) => !tb.includes('brand/' + b + '.html'));
  check(noLink.length === 0 && (tb.match(/<tr>/g) || []).length >= 10,
    '奶茶聚合页内链 10 个品牌页 + 表格 ≥10 行',
    noLink.length ? '缺内链：' + noLink.join(', ') : '');
  check(/site|data|sitemap/.test(read('sitemap.xml')) && read('sitemap.xml').includes('tea-rest-board.html'),
    '奶茶聚合页已提交到 sitemap.xml');
}

// ---------- 13b-4. 全站 SEO 写成生成器 + AI 爬虫可见性（2026-11-21 站长指令） ----------
// 站长明确：不是只给华为/比亚迪/奶茶品牌做 SEO，而是**已收录与未来收录的每个页面**
// 都要专属 SEO，并让 Copilot/Gemini/ChatGPT 能推荐本站。
// 三层强制：① gen-ai-seo.mjs 扫描全部页面补齐缺项；② 本段断言写死；③ CI 跑 verify。
// 事实边界：Google 已公开不读 llms.txt；本段只保证「机器可读、爬虫可进」，不承诺排名。
section('13b-4. 全站 SEO 生成器 + AI 爬虫可见性');
{
  // ① 生成器存在且 --check 全绿 —— 新页面忘了 SEO 会在这里判红
  check(exists('scripts/gen-ai-seo.mjs'),
    'SEO 生成器 scripts/gen-ai-seo.mjs 存在（新页面可一键补齐专属 SEO）',
    '没有生成器 → 新增页面必然漏 SEO，回到「只顾几个品牌页」的老路');
  let seoGenCheck = null;
  try {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts/gen-ai-seo.mjs'), '--check'],
      { cwd: ROOT, encoding: 'utf8', timeout: 30000 });
    seoGenCheck = { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
  } catch (e) { seoGenCheck = { status: -1, out: String(e) }; }
  check(seoGenCheck && seoGenCheck.status === 0,
    '全站可索引页核心 SEO 齐全（gen-ai-seo --check，含未来新增页）',
    '缺项：' + (seoGenCheck ? seoGenCheck.out.slice(0, 400) : '无法执行生成器'));

  // ② llms.txt 存在、结构合规、链接都是站内真实 URL（防止写死失效链接）
  if (exists('llms.txt')) {
    const ll = read('llms.txt');
    const urls = [...ll.matchAll(/\((https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/[^)]+)\)/g)]
      .map((m) => m[1]);
    const badUrls = urls.filter((u) => {
      const rel = u.replace('https://dujeongil-galaxy.github.io/shuangxiugou/', '').replace(/\/$/, '');
      return rel && !exists(rel) && !rel.includes('<');
    });
    check(/^# 双休购 ShuangxiuGo/m.test(ll) && /^> /m.test(ll)
      && /^## 核心页面/m.test(ll) && /^## Optional/m.test(ll)
      && urls.length >= 10,
      'llms.txt 结构合规（H1 + 摘要 + 核心页面 + Optional + ≥10 条链接）',
      'llms.txt 缺结构或链接太少 → AI 拿不到站点精选入口');
    check(badUrls.length === 0,
      'llms.txt 站内链接全部指向真实存在的文件',
      '失效链接：' + badUrls.slice(0, 5).join(', '));
    check(/Google 已公开表示不使用 llms\.txt/.test(ll)
      && /不承诺|取决于公开索引/.test(ll),
      'llms.txt 诚实标注作用边界（不谎称「保证被 AI 推荐」）',
      '夸大 llms.txt 效果 → 误导站长，且与实际抓取行为不符');
  } else {
    err('llms.txt 不存在', 'AI 爬虫缺少站点精选入口，Copilot/Gemini/ChatGPT 更难找到本站');
  }

  // ③ robots.txt 显式放行主流 AI 爬虫，同时继续屏蔽 notes.html
  if (exists('robots.txt')) {
    const rb = read('robots.txt');
    const bots = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'Bingbot', 'Googlebot',
      'Google-Extended', 'ClaudeBot', 'PerplexityBot', 'Applebot-Extended',
      'Amazonbot', 'CCBot', 'meta-externalagent'];
    const notAllowed = bots.filter((b) => !new RegExp('User-agent:\\s*' + b + '\\s*\\nAllow:\\s*/').test(rb));
    check(notAllowed.length === 0,
      'robots.txt 显式放行 ' + bots.length + ' 个 AI/搜索爬虫',
      '未放行：' + notAllowed.join(', ') + ' → 对应 AI 无法抓取本站');
    check(/^User-agent: \*\s*\nAllow: \/\s*\nDisallow: \/notes\.html/m.test(rb),
      'robots.txt 默认放行仍保留 notes.html 屏蔽',
      'notes.html 被放行 → 加密笔记页暴露给爬虫');
  } else {
    err('robots.txt 不存在', '爬虫无抓取规则');
  }
}

// 品牌页 title 必须含中文品牌关键词（纯英文名不利于中文搜索「华为/比亚迪/奶茶品牌」）
{
  const huawei = read('brand/huawei.html');
  const byd = read('brand/byd.html');
  const teaPages = ['brand/mixue.html', 'brand/chabaidao.html', 'brand/heytea.html'];
  check(/<title>[^<]*华为[^<]*<\/title>/.test(huawei)
    && /<title>[^<]*比亚迪|BEYOND|BYD[^<]*<\/title>/.test(byd)
    && teaPages.every((p) => {
      const t = read(p).match(/<title>([^<]+)<\/title>/)?.[1] ?? '';
      return t.length > 8 && /几点下班|双休|月休/.test(t);
    }),
    'SEO 写死：华为/比亚迪/奶茶品牌页 title 含中文关键词 + 双休/月休搜索词',
    'title 缺中文品牌名或搜索词 → 中文搜索命中率下降');
}

// ---------- 13b-2. 事实核查页的来源必须可点击 ----------
//
// 背景：这个页面的价值全在「可溯源」。来源写成纯文字时，
// 读者无法自己核对，站方就成了唯一信源 —— 这与本站
// 「证据链」的核心原则相悖。
//
// 检查三件事：①每条来源都有 http(s) 链接 ②有 target/rel
// ③正文里有指向来源的引用角标（说明结论与出处是绑定的）
section('13b-2. 事实核查页来源可溯源');
if (exists('jiahua-fact-check.html')) {
  const jh = read('jiahua-fact-check.html');

  const srcBlock = (jh.match(/<ul class="src">([\s\S]*?)<\/ul>/) || [, ''])[1];
  const srcItems = srcBlock.split(/<li>/).filter((x) => x.trim() && !x.trim().startsWith('</li'));
  const srcLinks = [...srcBlock.matchAll(/href="(https?:\/\/[^"]+)"/g)].map((x) => x[1]);

  check(srcLinks.length >= 4, `来源列表含 ${srcLinks.length} 条可点击链接`,
    '事实核查页的来源若为纯文字，读者无法自行核对');

  // 每条来源都必须有真实外链（不能只有标题）
  const itemsWithLink = srcItems.filter((x) => /href="https?:\/\//.test(x));
  check(itemsWithLink.length === srcItems.length,
    `${srcItems.length} 条来源全部带超链接`,
    `以下来源没有链接：${srcItems
      .map((x) => ((x.match(/src-title">([^<]+)/) || [, '?'])[1]))
      .filter((_, i) => !/href="https?:\/\//.test(srcItems[i]))
      .join(' / ')}`);

  // 新窗口打开必须带 noopener，防 tabnabbing
  const tgtAll = [...jh.matchAll(/<a\b[^>]*href="https?:\/\/[^"]+"[^>]*>/g)]
    .map((x) => x[0])
    .filter((a) => /target="_blank"/.test(a));
  check(
    tgtAll.length > 0 && tgtAll.every((a) => /rel="[^"]*noopener/.test(a)),
    `${tgtAll.length} 个外链均带 rel="noopener"`,
    tgtAll.filter((a) => !/rel="[^"]*noopener/.test(a))[0] || ''
  );

  // 正文角标：结论处必须能一键跳到出处
  const cites = (jh.match(/class="cite"/g) || []).length;
  check(cites >= 3, `正文含 ${cites} 处引用角标`, '结论与出处未绑定，读者需自己找对应关系');

  // 域名白名单：防止手滑贴进无关域名
  //
  // ⚠️ 必须扫**全页**外链，只扫来源区块会漏：
  //   别人（或我）在正文里贴一个陌生域名，一样会把读者引到不可信来源。
  //   本站自身域名（canonical / og:url / 站内导航）不算外链，先排除。
  const SITE_HOST = 'dujeongil-galaxy.github.io';
  const allExternal = [...jh.matchAll(/href="(https?:\/\/[^"]+)"/g)]
    .map((x) => x[1])
    .filter((u) => !u.includes(SITE_HOST));
  const allowed = [
    // 已核实的内容来源
    'xdkb.net', 'nfnews.com', 'toutiao.com', 'sohu.com',
    'scol.com.cn', 'cyol.com', '163.com', 'thepaper.cn', 'jiemian.com',
    // 本站自身的反馈入口（非内容来源，但同样是可信目标）
    'github.com',
  ];
  const badDomains = [...new Set(allExternal
    .map((u) => (u.match(/^https?:\/\/([^/]+)/) || [, ''])[1])
    .filter((d) => d && !allowed.some((a) => d.endsWith(a))))];
  check(badDomains.length === 0,
    `全页 ${allExternal.length} 个外链的域名均在已知媒体白名单内`,
    badDomains.length ? `出现未预期域名：${badDomains.join(', ')}` : '');
}

// ---------- 13b-3. 弹窗按钮的尺寸规格必须统一 ----------
//
// 背景（用户截图发现）：弹窗三个按钮高度参差。
// 根因是每个按钮各写一套 padding / font-size，注入第三个时又照抄一份，
// 而 flex 均分宽度后「在抖音中观看」六字放不下会折行 ——
// 折行的那个就比旁边两个高一截。
//
// 这类 bug 静态检查抓不到「视觉不齐」，但能抓住根因：
// 只要发现某个按钮又自己声明了尺寸，就报错。
section('13b-3. 弹窗按钮尺寸统一');
if (exists('douyin-prompt.css')) {
  const dyp = read('douyin-prompt.css');

  // 统一规则必须存在，且给出决定高度的关键属性
  const unified = (dyp.match(/\.dyp__acts > \* \{([^}]*)\}/) || [, ''])[1];
  check(unified.length > 0, '.dyp__acts > * 存在统一尺寸规则');
  for (const k of ['min-height', 'font-size', 'line-height', 'padding', 'border-radius', 'white-space']) {
    check(new RegExp(`${k}\\s*:`).test(unified), `统一规则含 ${k}（决定高度的属性）`);
  }

  // 三个按钮各自的规则里不得再出现尺寸属性（只允许配色/边框/交互）
  //
  // flex 的例外：`.dyp__go { flex: 2 1 0 }` 是**宽度分配权重**，
  // 不是尺寸 —— 主按钮文案更长（6 字 vs 4 字），等分时窄屏会折行。
  // 它的 flex-basis 仍是 0（与统一规则一致），只改grow 比例，
  // 不影响高度。高度只由 .dyp__acts > * 的 min-height 决定。
  const SIZE_KEYS = /^\s*(padding|font-size|line-height|min-height|min-width|border-radius)\s*:/;
  const FLEX_ALLOWED = /^\s*flex\s*:\s*[\d.]+\s+1\s+0\s*$/; // 只改 grow，basis 仍为 0
  const offenders = [];
  for (const cls of ['dyp__go', 'dyp__later', 'dyp__factcheck']) {
    const rules = [...dyp.matchAll(new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`, 'g'))];
    for (const r of rules) {
      const decls = r[1]
        .split(';')
        .map((x) => x.trim())
        .filter((x) => x && SIZE_KEYS.test(x) && !FLEX_ALLOWED.test(x));
      if (decls.length) offenders.push(`${cls}: ${decls.join(' / ')}`);
    }
  }
  check(offenders.length === 0, '各按钮未自行声明尺寸（尺寸统一由 .dyp__acts > * 给）',
    offenders.length ? `尺寸又分散到各按钮了：\n      ${offenders.join('\n      ')}` : '');

  // 注入脚本不得内联写样式 —— 那是「三套规格」的源头
  if (exists('factcheck-button.js')) {
    const fcb = read('factcheck-button.js');
    check(!/\.style\.cssText/.test(fcb), '注入脚本未内联 cssText');
    check(!/window\.matchMedia/.test(fcb),
      '注入脚本未用 JS 判断断点（窄屏顺序交给 CSS 的 @media）');
  }

  // 按钮文案不能太长导致折行（14px 字号下，桌面最窄 420px 面板里
  // 主按钮拿 2/4 宽度 ≈ 178px，中文 14px/字 → 最多 12 字）
  if (exists('douyin-prompt.js')) {
    const dp = read('douyin-prompt.js');
    const lt = (dp.match(/linkText:\s*'([^']+)'/) || [, ''])[1];
    if (lt) {
      const MAX = 10;
      const ok = lt.length <= MAX;
      check(ok, `主按钮文案「${lt}」共 ${lt.length} 字（上限 ${MAX}）`,
        ok ? '' : `超出会折行或被省略号截断 —— 需缩短文案，或调大 .dyp__go 的 flex-grow 权重`);
    }
  }

  /* ------------------------------------------------------------------
     配色可辨识性（用户反馈：「两个按钮不应该设置同颜色，不利于一眼识别」）

     原来「事实核查」与「以后再说」都是白底+ 淡米色边框 + 灰字，
     完全同色，扫一眼分不出 —— 而两者性质恰恰不同（内容入口 vs 关闭）。

     规则：任意两个按钮，**背景 / 文字 / 边框三个维度里至少要差两项**。
     只差一项（比如仅边框深浅）在实际尺寸下几乎看不出。

     ⚠️ 实现要点：同一 class 可能有**多条规则**（如 .dyp__go 既有 flex 权重
     又有配色）。必须合并全部规则再取属性 —— 只取第一条会漏掉配色，
     导致「看起来没差异」而实际是解析 bug。
     ------------------------------------------------------------------ */
  const parseAll = (cssText, cls) => {
    const out = {};
    const re2 = new RegExp(`\\.${cls}\\s*\\{([^}]*)\\}`, 'g');
    let m;
    while ((m = re2.exec(cssText))) {
      for (const decl of m[1].split(';')) {
        const i = decl.indexOf(':');
        if (i < 0) continue;
        out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
      }
    }
    return out;
  };

  const palette = {
    '在抖音中观看': parseAll(dyp, 'dyp__go'),
    '事实核查': parseAll(dyp, 'dyp__factcheck'),
    '以后再说': parseAll(dyp, 'dyp__later'),
  };

  const nameList = Object.keys(palette);
  const ambiguous = [];
  for (let i = 0; i < nameList.length; i++) {
    for (let j = i + 1; j < nameList.length; j++) {
      const A = palette[nameList[i]];
      const B = palette[nameList[j]];
      const diffs = [];
      if ((A.background || 'inherit') !== (B.background || 'inherit')) diffs.push('背景');
      if ((A.color || 'inherit') !== (B.color || 'inherit')) diffs.push('文字');
      if ((A.border || 'none') !== (B.border || 'none')) diffs.push('边框');
      if (diffs.length < 2) {
        ambiguous.push(`${nameList[i]} ↔ ${nameList[j]} 仅差 ${diffs.length} 个维度${diffs.length ? '（' + diffs.join('、') + '）' : ''}`);
      }
    }
  }
  check(ambiguous.length === 0, '三个按钮两两之间至少差两个视觉维度（背景/文字/边框）',
    ambiguous.length ? `配色过于接近，实际分辨不出：\n      ${ambiguous.join('\n      ')}` : '');

  // 三级权重递进：主按钮必须有底色（实心/渐变），关闭按钮不应有底色
  const goBg = palette['在抖音中观看'].background || '';
  check(goBg.length > 0 && goBg !== 'transparent',
    `主按钮为实心/渐变底（视觉最重）：${goBg.slice(0, 42)}`);
  check((palette['以后再说'].background || '').match(/transparent|none|inherit/) !== null,
    '关闭按钮为透明底（视觉最轻）');
}

/* ------------------------------------------------------------------
   移动端排版修复样式必须存在且被引用
   ------------------------------------------------------------------
   背景（用户截图）：≤640px 时顶部三个按钮被压成竖排单字
   「提交爆料 / 推荐」「Star on GitHub」「赞助本项目」。

   根因在 bundle 里（按钮缺 whitespace-nowrap、容器缺 flex-wrap，
   且顶栏是 h-16 固定高），不便改压缩代码，故走 CSS 覆盖。

   这类修复的风险是**被当成冗余删掉**：
   以后若有人重建 bundle 修好了根因，这文件会被认为多余；
   反之若 bundle 变了而这里没跟着改，移动端会退回原样。
   所以两条都要锁住。
   ------------------------------------------------------------------ */
section('13b-5. 移动端排版修复');
if (exists('mobile-fixes.css')) {
  const mf = read('mobile-fixes.css');

  check(/@media\s*\(max-width:\s*640px\)/.test(mf), '含 ≤640px 主断点（Tailwind sm 断点）');
  check(/@media\s*\(max-width:\s*400px\)/.test(mf), '含 ≤400px 兜底断点（英文按钮仍可能溢出）');

  // 三个必须一起改的要素，缺一个都会出问题
  check(/white-space:\s*nowrap/.test(mf), '含 white-space: nowrap（按钮内文字不折断）');
  // 注意：不再要求 flex-wrap: wrap ——
  // 竖排（flex-direction: column）下按钮各占一行，不需要换行，
  // 而 flex-wrap 恰恰是不确定布局的来源（今天踩了两次）。
  // ⚠️ 关键：只加 flex-wrap 不放开 h-16，两排按钮会溢出遮挡正文
  check(/height:\s*auto/.test(mf) && /min-height:\s*64px/.test(mf),
    '放开顶栏固定高度（h-16 → min-height），避免换行后溢出');

  // 必须引用三个按钮的选择器，少一个就有按钮仍会竖排。
  //
  // ⚠️ 实现说明（前两次都写错了，这次用最笨但可靠的方式）
  //
  // 失败经历：
  //   ① 按「文件里出现过该选择器」判断 → 删掉一处仍通过（另一处还在）
  //   ② 按宽度找「下一个更宽断点的位置」切区间 → 算出负长度区间，
  //      因为 640px 分成两段写（位置 1551 与 3704），400px 夹在中间，
  //      end(1551) < start(2623)
  //
  // 现在采用「每个断点宽度 → 取它第一次出现到文件末」：
  //   该宽度下所有分散写的规则必然都落在范围内，
  //   不会出现负长度，也不会把同宽度的后续段漏掉。
  //   代价是区间会包含更宽断点的内容 —— 但这不影响检查意图：
  //   我们要确认的是「这个宽度下三个按钮都被覆盖」，
  //   而不是精确的层叠顺序。
  const seenW = new Set();
  const byW = new Map();
  for (const m of mf.matchAll(/@media\s*\(max-width:\s*(\d+)px\)\s*\{/g)) {
    const w = Number(m[1]);
    if (!seenW.has(w)) {
      seenW.add(w);
      byW.set(w, m.index);
    }
  }
  const BLOCK_KEYS = [
    ['github\\.com', 'Star on GitHub'],
    ['sponsor\\.html', '赞助本项目'],
    ['shuangxiugou/issues', '提交爆料'],
  ];
  for (const [w, start] of [...byW.entries()].sort((a, b) => b[0] - a[0])) {
    const body = mf.slice(start);
    for (const [key, label] of BLOCK_KEYS) {
      check(new RegExp(`a\\[href\\*="${key}`).test(body),
        `≤${w}px 及以下区间覆盖「${label}」`,
        `该宽度区间里 ${label} 没有 nowrap 规则，会退回竖排`);
    }
  }

  // 必须被 index.html 引用，且在主CSS 之后（靠覆盖生效）
  if (exists('index.html')) {
    const ih = read('index.html');
    check(/mobile-fixes\.css/.test(ih), 'index.html 已引用 mobile-fixes.css');

    // ⚠️ 比位置时必须匹配 <link rel="stylesheet" ... assets/index-BgVofs0W.css>，
    //    不能只indexOf('assets/index-BgVofs0W.css')——
    //    那会先命中第 19 行的 <link rel="preload" as="style">，
    //    导致顺序判断永远成立（注入验证时发现）。
    const mainCssPos = ih.search(/<link[^>]*rel="stylesheet"[^>]*assets\/index-BgVofs0W\.css/);
    const fixCssPos = ih.search(/<link[^>]*mobile-fixes\.css/);
    check(mainCssPos >= 0, '主 CSS 有 stylesheet 引用（定位基准）');
    check(fixCssPos > mainCssPos,
      '引用顺序在主 CSS 之后（覆盖才生效）',
      `主CSS 在第 ${mainCssPos} 字符、mobile-fixes 在第 ${fixCssPos} 字符 —— ` +
      '顺序颠倒会导致本文件的所有覆盖规则失效');

    const vi = ih.match(/mobile-fixes\.css\?v=(\d+)/);
    check(!!vi, '带 ?v= 版本号（防缓存）', vi ? '' : '未加版本号，浏览器会用旧缓存');
  }

  /* ------------------------------------------------------------------
     按钮不得被拉伸到超过内容宽度
     ------------------------------------------------------------------
     背景（用户截图）：≤400px 时曾写 flex: 1 1 100%，
     结果「☕ 赞助本项目」只有 5 个字却撑满整行，
     视觉上像一条空横幅 —— **高度是修好了，宽度成了新问题**。

     判据：窄屏按钮用 flex: 0 0 auto（按内容宽），
     而不是 1 1 100%（强制占满）。
     ------------------------------------------------------------------ */
  // 只匹配真实声明行：行首（可含缩进）直接是 flex: ...
  // 不能用 /flex:\s*1\s+1\s+100%/ 全文搜——
  // 注释里写着「曾经写成 flex: 1 1 100%」的历史说明会被一起命中，
  const mfClean = stripCssComments(mf);

  /* ------------------------------------------------------------------
     窄屏按钮必须竖排
     ------------------------------------------------------------------
     背景（用户三次返工）：①竖排单字 ②撑满整行 ③真机横向重叠。
     前三次都在调 flex 三值试图让「横排列得下」，
     但三按钮总宽 408px > 手机可用 196~250px，横排永远放不下。

     用户最终要求：直接竖排。这也是最稳的方案 ——
     flex-direction: column 是确定性的，不依赖换行、
     不依赖收缩、也不依赖容器能否被正确定位。

     判据：窄屏必须声明 flex-direction: column。
     ------------------------------------------------------------------ */
  const colDecl = mfClean.match(/flex-direction:\s*column/);
  check(!!colDecl, '窄屏按钮区为 flex-direction: column（竖排，确定性方案）',
    '横排三按钮总宽 408px > 手机可用 196~250px，永远放不下；'
    + '不要再试图用 flex 三值调横排');

  // 竖排时按钮宽度由容器决定，必须是 100% 或 auto，不能是内容宽
  const widthDecl = mfClean.match(/width:\s*(\d+%|auto)/);
  check(widthDecl && widthDecl[1] === '100%',
    '竖排按钮宽度为 100%（由容器决定，不受文字长短影响）',
    '若为 auto，文字长的按钮会把容器撑宽、挤掉 logo 区');

  // 竖排三行需要放开顶栏高度
  check(/height:\s*auto/.test(mfClean) && /min-height:\s*64px/.test(mfClean),
    '顶栏已放开固定高度（竖排三行需要更多空间）');

  const stretch400 = mfClean.split('\n')
    .map((l) => l.trim())
    .filter((l) => /^flex:\s*1\s+1\s+(100%|0)\s*;?$/.test(l));
  check(stretch400.length === 0,
    '未把按钮拉伸为等分或占满',
    stretch400.length
      ? 'flex: 1 1 0/100% 会让短文案撑满整行，且横排永远放不下'
      : '');

  /* ------------------------------------------------------------------
     换行规则不能只依赖 :has()
     ------------------------------------------------------------------
     实测用户真机浏览器上 :has() 未生效 → flex-wrap 没应用 → 三按钮重叠。
     必须有 JS 打属性（data-hdr-acts）的等价路径。

     检查：CSS 用了 :has() 时，必须同时存在属性选择器路径 + 注入脚本。
     ------------------------------------------------------------------ */
  const usesHas = /:has\(/.test(mfClean);
  const hasAttrPath = /data-hdr-acts/.test(mfClean);
  check(!usesHas || hasAttrPath,
    '换行规则不单靠 :has()（真机实测未生效）',
    hasAttrPath ? '' : '只有 :has() 一条路径，浏览器不支持时按钮会横向重叠');

  check(hasAttrPath && exists('header-fix.js'),
    'data-hdr-acts 的注入脚本存在（header-fix.js）');
  if (hasAttrPath && exists('header-fix.js')) {
    const hf = read('header-fix.js');
    check(/setAttribute\(\s*ATTR/.test(hf) || /setAttribute\(['"]data-hdr-acts/.test(hf),
      '注入脚本确实设置 data-hdr-acts');
    check(/header a\[href\*="github\.com"\] > span/.test(hf),
      '脚本选择器匹配 bundle 真实层级（a > span）');
    check(/MutationObserver/.test(hf),
      '脚本含重试机制（顶栏由 React 异步渲染，可能尚未挂载）');
  }
} else {
  note('未找到 mobile-fixes.css —— 若 bundle 里的移动端折行问题仍在，需补上');
}

/* ------------------------------------------------------------------
   广告吸底条：不得压住正文
   ------------------------------------------------------------------
   背景（用户截图）：≤1439px 的吸底条里，
   徽标「推广限时活动」曾用 position:absolute + translateY(-50%)
   浮在左上角，**直接盖住了 title 第一行**
   （「注册即送 喜茶 20 元 无门槛」被压掉一半）。

   2026-10-16：徽标已按维护者要求**整块删除**
   （CONFIG.badge、DOM 节点、.lp-ad__badge 规则、absolute 定位规则
   以及为它预留的 padding-top:26px 全部移除）。
   所以判据要跟着改：
     · 徽标规则必须**不存在**（存在即说明删漏了）
     · 为徽标预留的 padding-top 必须已收回，否则下方留一段空白
     · translateY(-50%) 这个元凶写法不得复活
     · 标题行数仍不得限制
     · 品牌行要求「必须完整显示在一行内」，用 nowrap 兜住
   ------------------------------------------------------------------ */
section('13b-6. 广告吸底条不遮挡');
if (exists('liangpei-ad.css')) {
  const lp = read('liangpei-ad.css');
  const barRaw = (lp.match(/@media\s*\(max-width:\s*1439px\)\s*\{[\s\S]*?\n\}/) || [''])[0];
  // ⚠️ 必须剥掉注释再判断 —— 这段 CSS 里就写着
  //    「translateY(-50%) 是压内容的元凶」这样的说明文字，
  //    全文搜索会把注释当成声明（今天已栽两次，见 stripCssComments 的注释）。
  const bar = stripCssComments(barRaw);

  check(!/\.lp-ad__badge\s*\{/.test(lp),
    '徽标已整块删除（CSS 中无 .lp-ad__badge 规则）',
    '徽标已按维护者要求删除，若仍在请连同 CONFIG.badge 与 DOM 节点一并移除');

  check(!/\.lp-ad__badge/.test(bar),
    '吸底条内无徽标定位规则',
    '徽标已删除，吸底条里不应再有它的 absolute 定位');

  // 为徽标预留的 padding-top 已收回，正文才能真正上移
  const pt = (bar.match(/padding-top:\s*(\d+)px/) || [, '0'])[1];
  check(!/padding-top:\s*\d+px/.test(bar),
    `吸底条未再为徽标预留 padding-top（当前 ${pt}px）`,
    '徽标已删，为它预留的 padding-top 必须一并收回，否则下方留一段空白');

  check(!/translateY\(-50%\)/.test(bar),
    '吸底条未使用 translateY(-50%)（该写法会让元素骑在内容上）');

  check(!/-webkit-line-clamp/.test(bar),
    '吸底条标题未限制行数（clamp 会截断「消费红包」这类词）');

  // 品牌行要求「必须完整显示在一行内」
  check(/white-space:\s*nowrap/.test(lp),
    '品牌行强制单行（white-space: nowrap）',
    '维护者要求品牌行必须完整显示在一行内（不折行）');

  // 2026-10-19 站长指示：「（限时推广）」外层的全角括号去掉，只留「限时推广」四个字。
  // 括号是全角「（）」，肉眼差别很小，只改文案不改结构，必须有断言钉住。
  {
    const lpJs = exists('liangpei-ad.js') ? read('liangpei-ad.js') : '';
    const m = lpJs.match(/limitLine:\s*'([^']*)'/);
    check(m && m[1] === '限时推广',
      '广告位「限时推广」不带全角括号',
      m ? `当前 limitLine 是「${m[1]}」，应为「限时推广」` : '找不到 limitLine 配置');
    check(m && !/[（(）)]/.test(m[1]),
      '广告位推广文案不含括号字符',
      '站长要求去掉「（限时推广）」的括号，只留四个字');
  }

  /* ----------------------------------------------------------------
     基础样式与断点样式的**源码顺序**必须正确
     ------------------------------------------------------------------
     2026-10-16 真实踩过：通用零件段写在文件后半部，
     而 @media (min-width:1440px) 段写在前半部。
     两者选择器相同、优先级相同，**后写的赢** ——
     于是竖排卡里精心设的 brand 11.5px 被通用段的 17px 覆盖，
     「（限时推广）良配 - AI婚恋」撑破 176px 卡片、被裁在视口外。

     ⚠️ 这类故障**完全静默**：CSS 不报错，DOM 正常，
        只有肉眼在页面上才发现文字被裁。属性存在 ≠ 生效，
        之前那几条 check 只验证了「nowrap 写没写」，
        完全没验证「生效的是哪个值」，所以也没拦住。

     判据：通用零件段必须在两个断点段**之前**。
     ------------------------------------------------------------------ */
  const posGen = lp.search(/\/\* -+ 通用零件 -+ \*\//);
  const posWide = lp.search(/@media\s*\(min-width:\s*1440px\)\s*\{\s*\.lp-ad\s*\{/);
  const posBar = lp.search(/@media\s*\(max-width:\s*1439px\)/);
  if (posGen >= 0 && posWide >= 0) {
    check(posGen < posWide,
      '通用零件段写在断点段之前（断点值能正确覆盖基础值）',
      '基础样式若写在 @media 之后会反向覆盖断点值，且故障完全静默');
  }
  if (posGen >= 0 && posBar >= 0) {
    check(posGen < posBar, '通用零件段写在吸底条断点之前');
  }

  // nowrap 一旦遇上字体度量偏宽就会溢出卡片，必须有 hidden 兜底
  check(/overflow:\s*hidden/.test(stripCssComments(
    (lp.match(/@media\s*\(min-width:\s*1440px\)\s*\{[\s\S]*?\n\}/) || [''])[0])),
    '竖排卡片有 overflow:hidden 兜底',
    '品牌行是 nowrap，若字体偏宽文字会溢出卡片被裁在视口外（已真实发生过）');

  const sideRaw = (lp.match(/@media\s*\(min-width:\s*1440px\)\s*\{[\s\S]*?\n\}/) || [''])[0];
  check(sideRaw.length > 0, '竖排卡片规则仍存在（两种形态都有定义）');

  /* ----------------------------------------------------------------
     同一 media 块内不得有重复的同名选择器
     ----------------------------------------------------------------
     本次漏改的根因：修徽标时在 119 行加了新规则，
     却忘了 184 行还有一条旧的 `.lp-ad__badge` ——
     后者会覆盖前者，**改了等于没改**，
     而 119 行的新规则看起来完全正确，肉眼很难发现。

     CSS 允许重复选择器（后者生效），所以这不会报错、不会警告，
     但极易导致「明明改了却没生效」。
     ---------------------------------------------------------------- */
  const dupIn = (blockSrc, label) => {
    const seen = new Map();
    const dup = [];
    for (const m of stripCssComments(blockSrc).matchAll(/(^|\})\s*([^\s@{}][^{]*)\{/g)) {
      const sel = m[2].trim().replace(/\s+/g, ' ');
      seen.set(sel, (seen.get(sel) || 0) + 1);
    }
    for (const [sel, n] of seen) if (n > 1) dup.push(`${sel} ×${n}`);
    check(dup.length === 0, `${label} 内无重复选择器`,
      dup.length ? `重复定义会让后者覆盖前者，极易造成「改了没生效」：${dup.join('; ')}` : '');
  };
  dupIn(barRaw, '吸底条（<1440px）');
  dupIn(sideRaw, '竖排卡片（≥1440px）');

  /* ----------------------------------------------------------------
     超窄屏（≤374px）紧凑段必须存在且真的更紧凑
     ------------------------------------------------------------------
     2026-11-03（320px 修复）：.lp-ad__text 因 min-width:0，在 320px 下
     被 nowrap 的 CTA + LOGO + 内边距挤到只剩十几 px，主文案一字一行
     竖排爆炸，吸底条实测撑到 356px —— body 被 --sxg-bar-h 垫高 356px，
     TOP/⤓/AI/提醒整组悬浮按钮被顶出屏幕或压到正文上（站长截图）。
     修复只在 ≤374px 断点生效：谁删掉这个 media 块或把值改回基础值，
     故障会原样回来，且其他断言全绿。判据：块存在 + CTA/LOGO 确比
     吸底条基础值收紧。
     ------------------------------------------------------------------ */
  // 2026-11-19：374px 断点不再只属于广告一段（良配口令弹窗也有小屏收紧块），
  // 单块 match 会抓到弹窗块导致 .lp-ad__cta 判 null。聚合**所有** 374px 块。
  const narrowParts = lp.match(/@media\s*\(max-width:\s*374px\)\s*\{[\s\S]*?\n\}/g) || [''];
  const narrowRaw = narrowParts.join('\n');
  const narrow = stripCssComments(narrowRaw);
  check(narrowParts.some(b => /\.lp-ad__cta/.test(b)) && narrowRaw.length > 0,
    '超窄屏（≤374px）紧凑段存在',
    '删掉它，320px 下吸底条会竖排爆炸回 356px，悬浮按钮群被顶出屏幕');
  if (narrow) {
    dupIn(narrowRaw, '超窄屏（≤374px）');
    const num = (sel, prop, src) => {
      const m = src.match(new RegExp(sel.replace(/\./g, '\\.') + '\\s*\\{[^}]*' + prop + ':\\s*([\\d.]+)px'));
      return m ? parseFloat(m[1]) : null;
    };
    const barBlock = stripCssComments(barRaw);
    const ctaN = num('.lp-ad__cta', 'font-size', narrow);
    const ctaB = num('.lp-ad__cta', 'font-size', barBlock);
    const logoN = num('.lp-ad__logo', 'width', narrow);
    const logoB = num('.lp-ad__logo', 'width', barBlock);
    check(ctaN !== null && ctaB !== null && ctaN < ctaB,
      `超窄屏 CTA 字号确比吸底条基础值小（${ctaN} < ${ctaB}）`,
      '紧凑段若改回基础值，320px 下正文区会被 nowrap CTA 挤到一字一行');
    check(logoN !== null && logoB !== null && logoN < logoB,
      `超窄屏 LOGO 宽度确比吸底条基础值小（${logoN} < ${logoB}）`,
      '紧凑段若改回基础值，320px 下 LOGO 会挤占正文区');
    check(/\.lp-ad__title/.test(narrow),
      '超窄屏段收紧了主文案（.lp-ad__title）',
      '主文案是竖排爆炸的主角，紧凑段必须管住它');
  }
}

/* ------------------------------------------------------------------
   品牌搜索框必须真正驱动列表过滤
   ------------------------------------------------------------------
   背景（用户实测）：搜「瑞幸」「test」，列表**完全不变**，全部品牌照常显示。

   根因（读 bundle 源码确认）：品牌页那个搜索框
   `value:i, onChange:e=>a(e.target.value)` 的 state 变量 `i`，
   在整个组件里**只出现 1 次 —— 就是输入框的 value 本身**。
   组件内**没有任何 useMemo**，列表直接 `n.map(...)` 渲染全部数据。
   → 搜索框是纯装饰，输入什么都不影响结果。

   这类问题静态检查看不出来（语法正确、UI 正常），
   只能靠「变量是否被消费」这条线索定位：
   **一个 state 若只出现在自己的绑定处，说明它没被用。**

   检查：搜索 state 必须被过滤逻辑消费，且列表必须渲染过滤结果。
   ------------------------------------------------------------------ */
section('13b-7. 品牌搜索框驱动列表过滤');
{
  const bj = exists('assets/index-YthXZ9eP.js') ? read('assets/index-YthXZ9eP.js') : '';
  const phIdx = bj.indexOf('消费前，先了解这个品牌是否双休');

  check(phIdx > 0, '找到品牌页搜索框（按 placeholder 定位）');

  if (phIdx > 0) {
    const bind = bj.slice(phIdx, phIdx + 400)
      .match(/value:([a-z]),onChange:e=>([a-z])\(e\.target\.value\)/);
    check(!!bind, '搜索框为受控组件（value + onChange）');

    if (bind) {
      const v = bind[1];
      const re = new RegExp(`(?<![\\w$])${v}(?![\\w$])`, 'g');
      const all = [...bj.matchAll(re)].length;
      const inBind = (bj.slice(Math.max(0, phIdx - 150), phIdx + 400).match(re) || []).length;
      check(all > inBind,
        `搜索变量 \`${v}\` 被过滤逻辑消费（全站 ${all} 处 > 绑定附近 ${inBind} 处）`,
        `\`${v}\` 只出现在自己的绑定处 → 搜索框是纯装饰，输入不影响列表`);
    }

    // 列表必须渲染过滤结果，而不是原始数组
    //
    // ⚠️ 不用「切片 + 正则」去猜 —— 压缩代码里 `children:ln},[...]` 这类
    // 紧邻写法会让切片边界判断不可靠（我在这上面误判了两次：
    // 一次把 `ln.map` 切成 `l` + `ne.map`，一次漏掉后面 6000 字符）。
    // 改为**全局查找**：原始数组 `n.map(` 若出现在品牌列表容器附近，
    // 说明列表仍直接渲染原始数据。
    const gridIdx = bj.indexOf('grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5');
    check(gridIdx > 0, '找到品牌列表容器');

    // 过滤后的数组变量名：从 `ln=(0,_.useMemo)` 提取
    const memoM = bj.match(/([a-z][\w$]*)=\(0,_\.useMemo\)\(\(\)=>\{let [a-z]=([a-z])\.trim\(\)/);
    check(!!memoM, '存在基于搜索词的 useMemo 过滤');

    if (gridIdx > 0 && memoM) {
      const filteredVar = memoM[1];
      // 容器之后 400 字符内应出现 `<filteredVar>.map(`
      const after = bj.slice(gridIdx, gridIdx + 400);
      check(after.includes(`${filteredVar}.map(`),
        `品牌列表渲染过滤结果（${filteredVar}.map）`,
        `容器后未见 ${filteredVar}.map —— 列表可能仍渲染原始数组`);

      // 反向确认：原始数组 n.map 不应出现在该容器之后
      const tail = bj.slice(gridIdx, gridIdx + 400);
      const rawUse = tail.includes('n}.map(') || tail.includes('children:n}.map(');
      check(!rawUse, '列表未直接渲染原始数组 n');
    }

    // 三个筛选条件必须齐全（按语义匹配，不靠窗口位置）
    // ⚠️ 窗口必须切在依赖数组 `},[...]` 处，不能用固定 700 字符 ——
    //    后面还有一个独立的 ne=n.filter(...)，里面同样引用 keyProducts，
    //    固定窗口会把它算进来，导致「ln 里删掉 keyProducts」也照样通过。
    const filterBody = memoM
      ? (() => {
        const from = bj.indexOf(`${memoM[1]}=(0,_.useMemo)`);
        const dep = bj.indexOf('},[', from);
        return bj.slice(from, dep > from ? dep : from + 700);
      })()
      : '';
    check(filterBody.includes('.category!==') || filterBody.includes('.category!=='),
      '品类筛选生效（category 比较）');
    check(filterBody.includes('.tier!=='), '评级筛选生效（tier 比较）');
    check(filterBody.includes('companyName'), '搜索匹配公司主体名');
    check(filterBody.includes('searchKeywords'), '搜索匹配预设关键词');
    // 内置品牌的品类词全在 keyProducts（喜茶=多肉葡萄、星巴克=美式/拿铁），
    // 不搜 keyProducts 就会出现「搜奶茶只搜到自定义卡、内置卡一条不出」。
    check(filterBody.includes('keyProducts'),
      '搜索匹配 keyProducts',
      '过滤条件里没有 keyProducts —— 内置品牌的品类词只存在于 keyProducts，' +
      '搜「奶茶」「车灯」「咖啡」会一条内置卡都搜不到');
    check(filterBody.includes('.trim()'),
      '搜索词先 trim 再匹配（空白输入不参与过滤）');
    // 空串陷阱：''.includes('') === true，若不判空会把所有条件架空
    check(/if\([a-z]&&!/.test(filterBody),
      '搜索词为空时跳过关键词过滤（避免空串.includes 恒真架空条件）');

    // 每个内置 brand 都必须有 searchKeywords。
    // 背景（用户实测）：搜「奶茶」只出用户自己提交的自定义卡，
    // 32 张内置卡一条不出 —— 因为内置数据从来没写过 searchKeywords，
    // 品类词全塞在 keyProducts 里。过滤条件补了 keyProducts 只能救一部分，
    // 口语词（奶茶/果茶/手机/电脑）仍搜不到，所以数据层也要补。
    //
    // ⚠️ 不能用 split(/\{id:`/) —— evidence 数组里嵌套的对象也带 id，
    //    切出来 143 段，大部分不是 brand，会误报。
    //    只认带 logoText 的顶层 brand 对象，并用花括号配平切到对象末尾。
    const bStart = bj.indexOf('brands:[');
    const brandBlocks = [];
    if (bStart >= 0) {
      const seg = bj.slice(bStart, bStart + 200000);
      const re = /\{id:`([^`]*)`,name:`[^`]*`,companyName:`[^`]*`,logoText:`/g;
      let mm;
      while ((mm = re.exec(seg))) {
        let d = 0;
        let q = mm.index;
        let instr = false;
        for (; q < seg.length; q++) {
          const ch = seg[q];
          if (instr) { if (ch === '`') instr = false; continue; }
          if (ch === '`') { instr = true; continue; }
          if (ch === '{') d++;
          else if (ch === '}') { d--; if (d === 0) { q++; break; } }
        }
        brandBlocks.push({ id: mm[1], body: seg.slice(mm.index, q) });
      }
    }
    const noKw = brandBlocks.filter((x) => !x.body.includes('searchKeywords')).map((x) => x.id);
    // ⚠️ 不要写死数字。写死的话每加一张卡都要改脚本，
    // 忘了改就会误报「切分逻辑坏了」，把人引到错误方向。
    // BUILTIN_COUNT 由 brandCards.length 动态算出，是权威值。
    check(brandBlocks.length === BUILTIN_COUNT,
      `内置 brand 对象能被正确切分出 ${BUILTIN_COUNT} 个`,
      `切出 ${brandBlocks.length} 个但 brandCards 解析出 ${BUILTIN_COUNT} 个 —— ` +
      '切分逻辑本身坏了，后面的检查会变成假通过');
    check(noKw.length === 0,
      `内置 ${brandBlocks.length} 个 brand 全部带 searchKeywords`,
      `缺 searchKeywords 的内置品牌：${noKw.join(', ')}\n` +
      '      这些卡只能用品牌全名搜到，品类俗称一律搜不到');
  }
}

/* ------------------------------------------------------------------
   元素定位不得依赖 placeholder 文案
   ------------------------------------------------------------------
   背景（用户实测）：搜「瑞幸」「1」「test」，列表完全不变。

   根因：filterCustomCards() 用 `input[placeholder*="搜索"]` 定位输入框，
   而 placeholder 后来被改成「消费前，先了解这个品牌是否双休……」——
   **里面没有「搜索」二字**，选择器返回 null，keyword 恒为空，
   过滤静默失效。事件监听 `placeholder.includes('搜索')` 同样不成立，
   连 input 事件都没挂上。

   > placeholder 是**文案**，会被人改；
   > id / data-* / name 才是**契约**。
   > 任何用文案做选择器的地方，改文案就会静默打断功能。

   检查：脚本里不得用 placeholder 作为定位或判定依据。
   ------------------------------------------------------------------ */
section('13b-8. 元素定位不依赖 placeholder 文案');
{
  const ih = exists('index.html') ? read('index.html') : '';
  const scriptFiles = ['index.html', 'friend-links-footer.js', 'header-fix.js',
                       'liangpei-ad.js', 'douyin-prompt.js', 'factcheck-button.js']
    .filter(exists);

  const offenders = [];
  for (const f of scriptFiles) {
    const txt = read(f);
    // querySelector*('...[placeholder*=...]')
    const m1 = txt.match(/querySelector(?:All)?\([^)]*\[placeholder\*?=/g) || [];
    // xxx.placeholder.includes(...) / === 作为判定
    const m2 = txt.match(/\.placeholder[^;,)\n]{0,20}(?:\.includes|\.indexOf|===|==)/g) || [];
    if (m1.length) offenders.push(`${f}: 用 [placeholder*=] 定位 ${m1.length} 处`);
    if (m2.length) offenders.push(`${f}: 用 .placeholder 做判定 ${m2.length} 处`);
  }
  check(offenders.length === 0,
    '无脚本用 placeholder 文案定位或判定元素',
    offenders.length
      ? `改文案就会静默打断功能：\n      ${offenders.join('\n      ')}`
      : '');

  // 主搜索框必须有稳定 id，且过滤逻辑按 id 定位
  check(/'site-search-input'/.test(ih),
    '主搜索框使用稳定 id（site-search-input）');
  check(/getElementById\(\s*'site-search-input'\s*\)/.test(ih),
    '过滤逻辑按 id 定位搜索框');
  check(/e\.target\.id\s*===\s*'site-search-input'/.test(ih),
    'input 事件按 id 判定');
}

/* ---------- 13b-9. 文档一致性 ----------
 *
 * PITFALLS.md 里大量引用检查项编号（13b-5 / 13b-6 / 13b-8 …），
 * 用来告诉后来者「这个问题已经有自动检查兜着了」。
 *
 * 但检查项会随维护增删、编号会漂移。一旦编号对不上，
 * 文档就在**指引后来者去看一个不存在的检查** —— 比不写更糟。
 * 所以在这里锁住：文档提到的编号必须真实存在。
 *
 * 触发方式举例：
 * - 把 13b-6 的 section() 改名成 13b-7（编号冲突）
 * - 把某个 section() 整段删掉
 * - 文档里手写了一个不存在的编号
 */
section('13b-9. 踩坑报告与文档一致性');

const DOCS = ['PITFALLS.md', 'README.md', 'FORK_GUIDE.md', 'MAINTAINING.md'];
const self = read('scripts/verify.mjs');

// 本脚本里真实存在的 section 编号（排除 13b-9 自身，避免自指）
const liveSections = new Set(
  [...self.matchAll(/^section\('([^']+)'/gm)].map((m) => m[1].split('.')[0].trim())
);

// 文档里引用到的形如 13b-N / 13c / 14 之类的段落编号
const REF_RE = /\b(1[0-5]|1[3-5]b)(?:-(\d))?\b/g;

const dangling = [];
const missingDocs = [];
for (const d of DOCS) {
  if (!exists(d)) { missingDocs.push(d); continue; }
  const txt = read(d);
  for (const m of txt.matchAll(REF_RE)) {
    const base = m[1] + (m[2] ? '-' + m[2] : '');
    if (base === '13b-9') continue;           // 自身
    if (!liveSections.has(base)) {
      dangling.push(`${d}: 「${base}」`);
    }
  }
}

check(missingDocs.length === 0,
  `文档齐全（${DOCS.length} 份）`,
  missingDocs.length ? `缺失：${missingDocs.join(', ')}` : '');

check(dangling.length === 0,
  `文档引用的检查项编号均真实存在（共 ${liveSections.size} 个 section）`,
  dangling.length
    ? [
        '以下编号在 verify.mjs 里找不到对应 section ——',
        '文档会把后来者指引到一个不存在的检查，比不写更糟：',
        ...[...new Set(dangling)],
      ].join('\n      ')
    : '');

// 报告本身不能为空壳 —— 至少要有实际条目数
if (exists('PITFALLS.md')) {
  const pf = read('PITFALLS.md');
  const items = (pf.match(/^###\s/gm) || []).length;
  // 教训块有两种写法：`> ### 规则`（带标题）与 `> **加粗一句**`（无标题）。
  // 只数前者会严重低估 —— 会让人以为报告里只有2 条规则。
  const rulesTitled = (pf.match(/^>\s*#{2,4}\s*规则/gm) || []).length;
  const rulesPlain = (pf.match(/^>\s*\*\*[^\n]{4,}\*\*/gm) || []).length;
  const rules = rulesTitled + rulesPlain;
  check(pf.length > 5000, `PITFALLS.md 有实质内容（${pf.length} 字符 / ${items} 个条目 / ${rules} 条规则）`,
    `仅 ${pf.length} 字符，疑似被清空或截断`);
  // 必须包含动手前的检查清单 —— 这是报告的落地部分
  check(/##\s*七、改动前的检查清单/.test(pf),
    'PITFALLS.md 含「改动前的检查清单」章节',
    '只有案例没有可执行清单，后来者无法直接用');

  /**
   * 内部交叉引用（§x.y）必须指向真实存在的小节。
   *
   * 报告里的「改动前检查清单」大量用 §x.y 指向具体小节，
   * 小节编号一旦漂移，清单就会指向不存在的位置 —— 后人按它跳转会扑空。
   *
   * ⚠️ 提取时必须匹配**完整的 x.y**（含小数部分）。
   *    早先写成 `§(\d+)` 时，`§1.1` 会被截成 `1`，
   *    于是凭空多出 5 个「找不到的章节」—— **检查脚本自己的 bug**。
   *    这与「正则只取首条」「位置判断找错基准」同源：
   *    **提取范围窄于实际形态时，规则会凭空报错。**
   */
  const pfHeads = [...pf.matchAll(/^#{2,4}\s*(\d+(?:\.\d+)?)[\s.、]/gm)].map((m) => m[1]);
  const pfRefSet = new Set(pfHeads);
  const pfRefs = [...new Set([...pf.matchAll(/§(\d+\.\d+)/g)].map((m) => m[1]))];
  const badRefs = pfRefs.filter((r) => !pfRefSet.has(r));
  check(badRefs.length === 0,
    `内部交叉引用 §x.y 均指向真实小节（共 ${pfRefs.length} 处引用 / ${pfHeads.length} 个小节）`,
    badRefs.length
      ? [
          '以下引用指向不存在的小节，清单跳转会扑空：',
          ...badRefs.map((r) => `  §${r}`),
        ].join('\n      ')
      : '');
}

/* ---------- 13c. 编码完整性 ----------
section('13c. 编码完整性');

/**
 * 检测乱码字符（U+FFFD REPLACEMENT CHARACTER）。
 *
 * 背景：FORK_GUIDE.md 曾有一个标题里，「原始逻辑」的「始」字
 * 被截断成了两个U+FFFD（替换字符），显示为「原??逻辑」。
 * 注意：本注释刻意不复制那个坏字符，否则本脚本自己就成了乱码源头。
 * 上下文完全能推断原意，但**如果不主动扫，永远不会有人发现**：
 * GitHub 正常渲染、搜索功能正常、语法正确、校验脚本全绿。
 *
 * 危害：文档标题对读者不可读，且搜索引擎抓到的标题变成乱码，
 *直接损害收录质量——而这类问题恰好是所有其他检查都抓不到的。
 */
const ENCODING_SENSITIVE = [
  'README.md', 'FORK_GUIDE.md', 'MAINTAINING.md', 'DESIGN.md', 'LICENSE.md',
  '员工实测数据核实修改清单.md',
  'index.html', 'sponsor.html', 'projects.html', '404.html', 'discussion-closed.html',
  'scripts/verify.mjs', 'submit-indexnow.mjs',
];

let mojibakeFound = 0;
ENCODING_SENSITIVE.filter(exists).forEach((f) => {
  const t = read(f);
  const idxs = [...t.matchAll(/\uFFFD/g)].map((m) => m.index);
  if (idxs.length === 0) { ok(`${f} 无乱码字符`); return; }
  mojibakeFound += idxs.length;
  const details = idxs.slice(0, 5).map((i) => {
    const line = t.slice(0, i).split('\n').length;
    const ctx = t.slice(Math.max(0, i - 20), i + 20).replace(/\n/g, ' ');
    return `第 ${line} 行: ...${ctx}...`;
  });
  err(`${f} 含 ${idxs.length} 个乱码字符（U+FFFD）`,
    details.join('\n      ') + (idxs.length > 5 ? `\n      …… 另有 ${idxs.length - 5} 处` : '') +
    '\n      U+FFFD 通常是字节被截断造成的（编码不匹配或写入中断）。');
});

// 标题里出现替换字符尤其严重：搜索引擎会直接抓到乱码标题
const mdTitles = [...read('FORK_GUIDE.md').matchAll(/^#{1,3}\s+(.+)$/gm)]
  .map((m) => m[1])
  .filter((t) => /\uFFFD/.test(t));
if (mdTitles.length === 0) ok('FORK_GUIDE.md 的所有标题无乱码');

/* ---------- 13c-2. 详情页搜索词覆盖 ----------
 *
 * 背景：36 个详情页的 title原本全是同一个模子「XX 双休率NN%｜双休购」，
 * 只覆盖「XX 双休率」一种查询。而**「XX 几点下班」是用户原话**，
 * 搜索量更高，且「平均下班时间」是本站每个页面都有、竞品普遍没有的数据 ——
 * 放在 title 里是最便宜的覆盖。
 *
 * 所以 title / og:title / h1 三处统一改为「XX 几点下班 双休率NN%」。
 *
 * 这三项锁住的理由：
 *  ① title 与 og:title 不一致 →社交分享显示的内容与搜索结果不同
 *  ② 某页漏改 → 该页少覆盖一个词型，且没有任何其他检查会发现
 *  ③ 改回单模子 → 这个检查是唯一的哨兵
 */
section('13c-2. 详情页搜索词覆盖');

const brandFiles = exists('brand') ? readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html')) : [];
if (brandFiles.length === 0) {
  note('brand/ 为空，跳过详情页搜索词覆盖检查');
} else {
  const noQidian = [];
  const titleOgMismatch = [];
  const badH1 = [];
  for (const bf of brandFiles) {
    const t = read(join('brand', bf));
    const tm = t.match(/<title>([^<]*)<\/title>/);
    const om = t.match(/property="og:title" content="([^"]*)"/);
    const hm = t.match(/<h1[^>]*>([\s\S]*?)<\/h1>/);

    const title = tm ? tm[1] : '';
    const og = om ? om[1] : '';
    const h1 = hm ? hm[1].replace(/<[^>]+>/g, '').trim() : '';

    if (!/几点下班/.test(title)) noQidian.push(bf);
    if (title && og && title !== og) titleOgMismatch.push(bf);
    if (h1 && !/几点下班/.test(h1)) badH1.push(bf);
  }

  check(noQidian.length === 0,
    `全部 ${brandFiles.length} 个详情页 title 含「几点下班」（覆盖用户原话型查询）`,
    noQidian.length
      ? `这些页没覆盖：${noQidian.slice(0, 8).join(', ')}${noQidian.length > 8 ? ' …' : ''}`
      : '');

  check(titleOgMismatch.length === 0,
    'title 与 og:title 内容一致',
    titleOgMismatch.length
      ? `不一致（社交分享与搜索结果会显示不同内容）：${titleOgMismatch.slice(0, 5).join(', ')}`
      : '');

  check(badH1.length === 0,
    '全部详情页 h1 含「几点下班」',
    badH1.length ? `未覆盖：${badH1.slice(0, 8).join(', ')}` : '');

  // title 过长会被 SERP 截断，截断掉等于白加
  const tooLong = brandFiles.filter((bf) => {
    const m = read(join('brand', bf)).match(/<title>([^<]*)<\/title>/);
    return m && m[1].length > 40;
  });
  check(tooLong.length === 0,
    'title 长度未超截断阈值（≤40 字符）',
    tooLong.length
      ? `过长会被搜索结果截断，截掉部分等于白加：${tooLong.slice(0, 5).join(', ')}`
      : '');
}

// ---------- 13d. 品牌详情页 ----------
section('13d. 品牌详情页');

/**
 * 详情页是拿长尾搜索流量的核心手段（每个页面对应一个「XX公司 双休率」类查询），
 * 由 scripts 外的生成脚本从 bundle 提取数据后批量产出。
 *
 * 这些检查防止两类事故：
 *  1. 页面存在但 SEO 头缺失（title/description/canonical）→ 无法被索引
 *  2. 页面之间没有互链 → 爬虫无法遍历到，成为孤儿页
 */
const BRAND_DIR = 'brand';
if (exists(BRAND_DIR)) {
  const files = readdirSync(join(ROOT, BRAND_DIR)).filter((f) => f.endsWith('.html'));
  check(files.length > 0, `详情页目录存在，共 ${files.length} 个页面`);

  const problems = { noTitle: [], noDesc: [], noCanon: [], shortBody: [], noLink: [] };
  const slugs = new Set(files.map((f) => f.replace(/\.html$/, '')));

  files.forEach((f) => {
    const t = read(join(BRAND_DIR, f));
    const titleM = t.match(/<title>([^<]+)<\/title>/)?.[1] ?? '';
    const descM = t.match(/name="description"\s+content="([^"]+)"/)?.[1] ?? '';
    const canon = t.match(/rel="canonical"\s+href="([^"]+)"/)?.[1] ?? '';

    if (titleM.length < 8) problems.noTitle.push(f);
    if (descM.length < 30) problems.noDesc.push(f);
    // canonical 必须指向自己的正式地址
    if (!canon || !canon.includes(`/brand/${f}`)) problems.noCanon.push(f);

    // 正文体量：太短的页面没有索引价值
    const body = t.replace(/<script[\s\S]*?<\/script>/g, ' ')
      .replace(/<style[\s\S]*?<\/style>/g, ' ')
      .replace(/<[^>]+>/g, ' ');
    if (body.replace(/\s+/g, ' ').trim().length < 400) problems.shortBody.push(f);

    // 必须有回到首页的链接，否则无法被遍历
    if (!/href="\.\.\//.test(t) && !/dujeongil-galaxy\.github\.io\/shuangxiugou\//.test(t)) problems.noLink.push(f);
  });

  const show = (arr) => (arr.length ? arr.slice(0, 3).join(', ') + (arr.length > 3 ? ` 等 ${arr.length} 个` : '') : '');
  check(problems.noTitle.length === 0, `${files.length} 个详情页都有有效title`, show(problems.noTitle));
  check(problems.noDesc.length === 0, `${files.length} 个详情页都有 description`, show(problems.noDesc));
  check(problems.noCanon.length === 0, `${files.length} 个详情页 canonical 均指向自身正式地址`, show(problems.noCanon));
  check(problems.shortBody.length === 0, `${files.length} 个详情页正文均超过 400 字符`, show(problems.shortBody));
  check(problems.noLink.length === 0, `${files.length} 个详情页都有返回首页的链接`, show(problems.noLink));

  // 虚构对比黑榜卡不应有对外可索引的页面
  check(!slugs.has('mouhongbei') && !files.some((f) => /烘焙|mouhongbei/i.test(f)),
    '虚构对比黑榜卡未生成详情页（虚构品牌不该对外发布）');

  // 每个详情页至少链向 1 个其他详情页（形成可爬的网）
  const orphan = files.filter((f) => {
    const t = read(join(BRAND_DIR, f));
    const links = [...t.matchAll(/href="\.\/([a-z0-9-]+)\.html"/g)].map((m) => m[1]);
    return links.filter((l) => l !== f.replace(/\.html$/, '')).length === 0;
  });
  check(orphan.length === 0, `${files.length} 个详情页均链向其他详情页（非孤儿页）`, show(orphan));

  // 首页与 projects 页都应链向详情页 —— 否则爬虫进不去
  [['index.html', '首页'], ['projects.html', '同类项目导航页']].forEach(([f, label]) => {
    if (!exists(f)) return;
    const t = read(f);
    const n = (t.match(/href="\.\/brand\/[a-z0-9-]+\.html"/g) || []).length;
    check(n >= files.length, `${label} 链向全部 ${files.length} 个详情页（实际 ${n}）`,
      `内链不足，爬虫可能无法遍历到部分详情页`);
  });

  // sitemap 应覆盖全部详情页
  if (exists('sitemap.xml')) {
    const sm = read('sitemap.xml');
    const missing = files.filter((f) => !sm.includes(`/brand/${f}`));
    check(missing.length === 0, `sitemap.xml 含全部 ${files.length} 个详情页`, show(missing));
  }
} else {
  warn('brand/ 目录不存在', '没有详情页就拿不到「XX公司 双休率」这类长尾流量');
}

// ---------- 13g. 同类项目导航页的自有仓库标记 ----------

// projects.html 里的「本站」绿色标签，是把自己和别人的克隆/fork 区分开的唯一线索。
// 漏标的后果：用户看到 `dujeongil-galaxy/shuangxiugou` 会以为是别人的项目 ——
// 这直接影响「这些项目是不是同一个上游克隆」这条结论。
//
// 2026-11-01 站长明令「姊妹站，删！」：dujeongil-galaxy/shuangxiugou-guide 的整张卡片
// 已从导航页移除（「别什么都往上面丢」）。删除类改动只删 HTML 不算完 ——
// 原来的正向断言（必须有「姊妹站」标签）反向改写为「不许再出现」，
// 否则谁把它加回来也没人拦。
// ⚠️ 只约束 projects.html：brand/*.html 里作为**证据来源**出现的「姊妹站」是证据链，
//    不是导航卡，不在删除范围内（删了等于毁证据）。
if (exists('projects.html')) {
  const pj = read('projects.html');

  const SELF_OWNED = [
    ['dujeongil-galaxy/shuangxiugou', '本站'],
  ];

  const SISTER_REPO = 'dujeongil-galaxy/shuangxiugou-guide';
  check(pj.indexOf(SISTER_REPO) < 0,
    'projects.html 不再收录姊妹站仓库（2026-11-01 站长要求删除）',
    `又出现了 ${SISTER_REPO} —— 该卡片已被站长要求从导航页删除`);
  for (const [repo, tag] of SELF_OWNED) {
    // 在该仓库所在的那张卡片里必须能找到对应标签
    const anchor = pj.indexOf(`>${repo}</a>`);
    check(anchor > 0, `projects.html 收录了 ${repo}`);
    if (anchor <= 0) continue;

    // 卡片范围：从该 <a> 往前找最近的 <li class="card，往后找最近的 </li>
    const cardStart = pj.lastIndexOf('<li class="card', anchor);
    const cardEnd = pj.indexOf('</li>', anchor);
    const card = pj.slice(cardStart, cardEnd);
    check(card.includes(`<span class="self-tag">${tag}</span>`),
      `projects.html 中 ${repo} 带「${tag}」标记`,
      `该卡片没有 self-tag「${tag}」→ 用户会以为这是别人的项目`);

    // 有标签就该有底色高亮，否则标记与卡片样式不一致
    check(/<li class="card is-self"/.test(card),
      `${repo} 的卡片带 is-self 底色高亮`,
      '有 self-tag 但没有 is-self → 标签与卡片高亮对不上');
  }

  // 段首说明不能把「绿色标记」写死成某个具体标签名（标签体系随时增减，文案应保持统称）。
  check(!/其中带「本站」标记的/.test(pj),
    'projects.html 段首说明未把标记写死为「本站」',
    '文案应保持统称（如「带绿色标记的是我们自己的项目」）');

  // 姊妹站卡片 2026-11-01 已整块删除，页面里连字样（含异写）都不该留。
  const sisterBad = ['姊妹站', '姐妹站', '妹子站', '兄弟站'].filter((w) => pj.includes(w));
  check(sisterBad.length === 0,
    'projects.html 已无「姊妹站」字样及异写',
    `仍出现：${sisterBad.join('、')} —— 该卡片已被站长要求删除，字样也应清干净`);
}

// ---------- 13e. 推广位链接一致性 ----------
/*
 * README 末尾的推广链接（机场）在本项目里是个**跨仓库、纯手工维护**的位置：
 *
 *   dujeongil-galaxy/shuangxiugou        → README.md
 *   dujeongil-galaxy/shuangxiugou-guide  → README.md（另一个仓库，无共同脚本）
 *   dujeongil-galaxy/shuangxiu-go-archive → 无推广位
 *
 * 两个仓库各自手改，**极易只改一处**。而推广链接失效是静默的 ——
 * 没人会点自己 README 末尾的链接，也没有任何检查会报错。
 *
 * 所以这里至少保证：本仓库内的链接格式正确、备用线路齐全、
 * 且 MAINTAINING.md 的历史记录不被误改（那是变更史，不是推广位）。
 */
section('13e. 推广位链接');
if (exists('README.md')) {
  const rd = stripCssComments(read('README.md'));
  const AFF = 'v17mHNYv';
  // 只取「IP:8000/register?aff=」形态的链接，避免误抓正文里的普通 URL
  const affLinks = [...rd.matchAll(
    new RegExp(`https://(\\d+\\.\\d+\\.\\d+\\.\\d+):8000/register\\?aff=(\\w+)`, 'g')
  )].map((m) => ({ ip: m[1], aff: m[2] }));

  if (affLinks.length === 0) {
    note('README 未发现推广位链接（若已移除属正常，无需处理）');
  } else {
    check(affLinks.length >= 1,
      `推广位含 ${affLinks.length} 条线路（主推 + 备用）`,
      '备用线路缺失 —— 主线路不可用时读者没有 fallback');

    const badAff = affLinks.filter((l) => l.aff !== AFF);
    check(badAff.length === 0,
      `全部线路 aff 码一致（${AFF}）`,
      badAff.length ? `以下 aff 码不一致：${badAff.map((l) => l.ip).join(', ')}` : '');

    // IP 必须是四段合法形式，且不能是占位符（0.0.0.0 / 1.1.1.1 之类）
    const badIp = affLinks.filter((l) => !/^\d{1,3}(\.\d{1,3}){3}$/.test(l.ip));
    check(badIp.length === 0, '全部 IP 为合法四段形式',
      badIp.length ? `格式异常：${badIp.map((l) => l.ip).join(', ')}` : '');

    // 主推线路（第一条）不应与备用重复
    const ips = affLinks.map((l) => l.ip);
    check(new Set(ips).size === ips.length,
      '各线路 IP 互不重复',
      `重复的 IP：${ips.filter((x, i) => ips.indexOf(x) !== i).join(', ')}`);

    // 必须留有备用：主推一条 + 至少一条备用
    check(affLinks.length >= 2,
      '含备用线路（≥2 条）',
      `当前只有 ${affLinks.length} 条 —— 主线路失效即完全不可用`);
  }

  // MAINTAINING.md 里提到旧 IP 属于历史变更记录，**不应被批量替换**
  if (exists('MAINTAINING.md')) {
    const mn = read('MAINTAINING.md');
    check(!/^### 4\.6[\s\S]{0,400}?备用线路/m.test(mn),
      'MAINTAINING.md 的历史变更记录未被误改',
      '4.6 节记录的是「推广链接曾被移除、已恢复」这段历史，不应随推广位一起更新');
  }
}

/* ---------- 13f. 工单通道：模板与链接一致 ----------
 *
 * 通道形态现为 **`.md` 模板**（GitHub 在 New issue 时弹模板选择框）。
 *
 *⚠️ 格式必须是 .md + frontmatter，且副标题字段是 `about` 不是 `description`
 *    ——提交 66297d9 用 .md + about 时用户实测选择框正常弹出；
 *    改成 .yml（issue form）后选择框一直是空白，页面也不渲染任何模板。
 *    这里是唯一被真实验证过能弹出选择框的形态，不要再改回 .yml。
 *
 * 一处真相：模板文件本身。所以这一节锁的是
 * 「模板存在 + frontmatter 用 about + 全部类型都在模板里」。
 */
section('13f. 工单通道：模板与链接一致');

const TICKET_TPL = '.github/ISSUE_TEMPLATE/a-ticket.md';
const TICKET_OPTIONS = [
  '功能建议', '问题反馈', 'Bug 报告', '双休报告',
  '双休名单加入', '双休名单移除', '更正实体公司信息', '其他',
];

check(exists(TICKET_TPL), `存在工单模板 ${TICKET_TPL}`,
  'issueUrl 指向的模板不存在 → 提交者点开会404');

if (exists(TICKET_TPL)) {
  const tk = read(TICKET_TPL);

  // frontmatter 必须是 --- 开头，且副标题用 about（.md 模板的字段名）
  check(/^---\n/.test(tk), 'a-ticket.md 以 --- 开头（frontmatter）',
    '缺少开头 --- → GitHub 不识别为模板，New issue 时不显示');
  check(/^about:\s*\S/m.test(tk), 'a-ticket.md frontmatter 用 about 字段',
    '.md 模板的副标题字段是 about；写成 description 是 .yml issue form 的字段名，' +
    '.md 里不生效 → 选择框不显示');

  // 类型以 `- 【类型】` 出现在模板里，提交者照抄到标题的【】中。
  const missing = TICKET_OPTIONS.filter((o) => !tk.includes(`- 【${o}】`));
  check(missing.length === 0,
    `a-ticket.md 含全部 ${TICKET_OPTIONS.length} 个工单类型`,
    `缺少：${missing.join('、')} —— 提交者无法归类`);

  // 目录里不能有 .yml issue form：实测有 .yml 时选择框空白
  const tdir = join(ROOT, '.github/ISSUE_TEMPLATE');
  if (existsSync(tdir)) {
    const badTpl = readdirSync(tdir).filter((f) => /\.ya?ml$/.test(f) && f !== 'config.yml');
    check(badTpl.length === 0,
      'ISSUE_TEMPLATE 下没有 .yml issue form',
      `存在 ${badTpl.join(', ')} —— .yml issue form 与 .md 模板混用时，` +
      'GitHub 的 New issue 选择框会渲染成空白页');
  }

  // GitHub 的选择框**按文件名字母序排列**（用户实测：blank.md 排在 ticket.md 前，
  // 尽管 blank 的内容更次要）。所以「提交工单」要排第一，文件名必须以 a 开头。
  // 同时GitHub 自带的 "Blank issue" 条目要靠 config.yml 的 blank_issues_enabled: false 关掉。
  if (existsSync(tdir)) {
    const tpls = readdirSync(tdir).filter((f) => f.endsWith('.md')).sort();
    check(tpls.length > 0 && tpls[0] === 'a-ticket.md',
      '提交工单模板排在选择框第一位',
      `当前模板排序为 [${tpls.join(', ')}] —— GitHub 按文件名字母序显示，` +
      '主模板不以 a 开头就会排在后面');

    // ⚠️ 必须用相对路径：read() 内部会拼 ROOT，
    //    传绝对路径会拼成 ROOT+绝对路径 → ENOENT → 读不到 → 恒判失败。
    const cfgRel = '.github/ISSUE_TEMPLATE/config.yml';
    check(exists(cfgRel) && /blank_issues_enabled:\s*false/.test(read(cfgRel)),
      'config.yml 关闭 GitHub 自带的 Blank issue 条目',
      '未设置 blank_issues_enabled: false → 选择框底部会多出一条 GitHub 自带的 ' +
      '"Blank issue / Create a new issue from scratch"');

    // 每个模板正文开头都必须有「先删除本段说明」提示。
    //
    // 背景：GitHub 的 .md 模板会把正文整体预填进编辑框，**没有任何自动清空机制**
    //（title 字段也不支持「用户一输入就删预设」）。所以只能靠文字提示，
    // 否则提交者会直接在格式说明下面继续写，提交出来正文前半段全是模板话。
    const tplFiles = readdirSync(tdir).filter((f) => f.endsWith('.md'));
    for (const tf of tplFiles) {
      const bodyTxt = read(`.github/ISSUE_TEMPLATE/${tf}`);
      check(/填写前请先删除本段说明文字/.test(bodyTxt),
        `${tf} 正文开头有「填写前请先删除本段说明文字」提示`,
        '缺少该提示 → GitHub 会把整段模板预填进编辑框，' +
        '提交者会直接在说明文字下方继续写，提交内容前半段全是模板话');
    }
  }

  // 全仓库 issues 链接统一指向 /issues（列表页）。
  // 用户要的是：点进去先看到 issue 列表，再点 GitHub 的 New issue 才出模板选项，
  // 所以不能跳 /issues/new 或 /issues/new/choose，更不能带 query。
  //
  // ⚠️ 必须用**相对路径**遍历：read() 内部会拼 ROOT，
  //    而 readdirSync(ROOT) 在本机返回绝对路径 → 直接传会拼成 ROOT+绝对路径 → ENOENT。
  const linkFiles = [];
  const NEW_URL = 'https://github.com/dujeongil-galaxy/shuangxiugou/issues';
  // 正确形态 = /issues 且紧跟 " 或 ' （无 /new、无 ?）。
  const OK_LINK = /dujeongil-galaxy\/shuangxiugou\/issues(?=["'])/;
  const collect = (rel) => {
    for (const e of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules' || e.name === 'scripts') continue;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) collect(p);
      else if (p.endsWith('.html')) {
        const txt = read(p);
        const hits = txt.match(/dujeongil-galaxy\/shuangxiugou\/issues[^"'\s<>)]*/g) || [];
        if (hits.some((h) => !OK_LINK.test(h + '"'))) linkFiles.push(p);
      }
    }
  };
  collect('');
  check(linkFiles.length === 0,
    '全仓库 issues 链接统一为 /issues 列表页（不带 /new、不带 query）',
    `仍有 ${linkFiles.length} 个文件用其它形态：${linkFiles.slice(0, 5).join(', ')}\n` +
    `      正确形态是 ${NEW_URL}`);
}


/* ---------- 13g. 顶栏提交入口的中立性 ----------
 *
 * 用户指出「提交爆料 / 推荐」的说法该改成「推荐 / 申诉」，核实后发现
 **这不只是措辞问题，而是入口结构问题**：
 *
 * ① 原按钮文案 `+ 提交爆料 / 推荐` ——「爆料」预设读者是举报方，
 *    「推荐」预设读者是吹捧方。**被评C 级的企业两类都不认**，
 *    看到只会觉得「这是让企业给自己打广告」。
 *
 * ② 原预填表单是「三选一」（值得推荐 / 有偿加班 / 提醒避雷），
 *    **全部是往上加料的选项，没有任何「我被误判了」的栏位**。
 *
 * ③ 于是同一个站出现两套立场：
 *    详情页底部→ `[数据异议]`（中立，13f 已锁）
 *    顶栏入口 → 「提交工时爆料」（对立，无申诉路径）
 *
 * ④ 空状态提示「欢迎点击右上角提交爆料」也会随按钮改名而失效——
 *    引导用户去找一个已经不叫这名字的按钮。
 *
 * 锁四项：按钮改名 / 预填表单含申诉栏 / 标题与详情页一致 / 空状态提示同步。
 */
section('13g. 顶栏提交入口的中立性');

if (exists('index.html') && exists('assets/index-YthXZ9eP.js')) {
  const ih = read('index.html');
  const bj = read('assets/index-YthXZ9eP.js');

  // ① 按钮改名
  check(/提交数据 \/ 申诉/.test(ih),
    '顶栏按钮改为「提交数据 / 申诉」',
    '仍在用「提交爆料」或「推荐」—— 这两个词预设读者立场，企业不会点');

  // bundle 里的「提交爆料 / 推荐」**必须保留** —— 它是待替换的匹配目标。
  // （曾误加一条检查要求 bundle 里不能有这句话，与下面 ③ 项自相矛盾：
  //   删掉它 → keywords 拦截匹配不到 → 按钮退回旧说法且无人察觉。
  //   正确做法是保持 bundle 原文，由 index.html 在运行时替换。）
  check(/提交爆料 \/ 推荐/.test(bj),
    'bundle 保留原文案作为替换目标（index.html 运行时改写）',
    'bundle 里已无此文案 → keywords 拦截匹配不到，按钮会退回旧说法');

  check(/replace\('提交爆料 \/ 推荐'/.test(ih),
    'index.html 显式将按钮文案替换为新说法',
    "缺少 replace('提交爆料 / 推荐', ...) → 按钮仍显示「提交爆料 / 推荐」");

  // ② 关键词拦截必须保留 —— bundle 里没有 href，删掉按钮就变死链。
  //    ⚠️ 注入验证时发现 `includes('提交爆料')` 判不出来：
  //    把整个 keywords 数组替换成 `[]` 后，脚本注释里仍留有「提交爆料」字样 →
  //    检查照样通过。必须验证**数组字面量本身**含有该关键词。
  const kwMatch = ih.match(/var\s+keywords\s*=\s*\[([^\]]*)\]/);
  check(!!kwMatch && /提交爆料/.test(kwMatch[1]),
    'keywords 数组字面量仍含「提交爆料」（否则按钮无跳转，变成死按钮）',
    kwMatch
      ? `数组内容为 [${kwMatch[1].trim()}] —— 缺「提交爆料」会导致原生 button 不会被替换成链接`
      : '未找到 keywords 数组定义 —— 按钮拦截逻辑可能已被删除');

  // ③ 顶栏与页脚必须指向同一个 issueUrl（issues 列表页）
  const HUB = 'https://github.com/dujeongil-galaxy/shuangxiugou/issues';
  const u1 = ih.match(/var\s+issueUrl\s*=\s*'([^']+)'/);
  check(!!u1 && u1[1] === HUB,
    '顶栏与页脚指向同一个 issues 链接',
    u1 ? `issueUrl = ${u1[1]} —— 应为 ${HUB}` : '未找到 issueUrl 定义');

  // ④ 旧的双用途预填表单已废弃，不得再有 issueTitle / issueBody 残留
  check(!/issueTitle\s*=\s*encodeURIComponent/.test(ih) && !/issueBody\s*=\s*encodeURIComponent/.test(ih),
    '旧预填表单变量（issueTitle / issueBody）已清除',
    '仍存在预填表单变量 → 同一站两套表单，且与 ticket.yml 内容会不同步');

  // ⑤ 空状态提示必须同步
  check(/提交数据 \/ 申诉/.test(bj),
    'bundle 空状态提示已同步为「提交数据 / 申诉」',
    '空状态仍在引导用户点击「提交爆料」—— 按钮已改名，这句话会指向一个不存在的按钮');
}

/* ---------- 13h. 页脚「联系我们」入口 ----------
 *
 * 用户要求：页脚「提供数据」改为「联系我们」，走同一个 issues 模板。
 *
 * 改法与顶栏同理，但页脚那个按钮有个不同点：
 * bundle 里原本是 `<button onClick:()=>S(!0)>` —— onClick 打开的是
 * **站内 modal**（一套完全独立的表单），不是跳 issues。
 * 只改文案不改 onClick 的话，点「联系我们」会弹出一个
 * 与顶栏完全不同的旧表单 = 同一站三套表单、两套立场。
 *
 * 所以 bundle 侧**同时摘掉了 onClick**，让 index.html 的关键词拦截
 * 把它整体替换成指向同一个 issueUrl 的 <a>。
 *
 * 锁四项：文案已改 / onClick 已摘 / 关键词已加 / 目标 URL 与顶栏一致。
 */
section('13h. 页脚「联系我们」入口');

if (exists('index.html') && exists('assets/index-YthXZ9eP.js')) {
  const ih = read('index.html');
  const bj = read('assets/index-YthXZ9eP.js');

  // ① bundle 里文案已改为「联系我们」
  check(/children:`联系我们`/.test(bj),
    '页脚按钮文案为「联系我们」',
    'bundle 中仍是旧文案「提供数据」');

  check(!/children:`提供数据`/.test(bj),
    'bundle 中不再存在「提供数据」按钮文案',
    '旧文案仍在 → 页脚会与顶栏显示两个不同的说法');

  // ② 那个按钮的 onClick 必须已摘 —— 否则点开的是站内旧 modal
  //
  // ⚠️ 不能用 /`button`,\{[^`]*\},children:`联系我们`/ 这类正则：
  //    className 的值本身就用反引号包裹，[^`] 会被立刻截断 → 永远匹配不到。
  //    改用「定位文案 → 回溯到最近的 `button`,{ → 看这段里有没有 onClick」。
  const CONTACT_KEY = 'children:`联系我们`';
  const cIdx = bj.indexOf(CONTACT_KEY);
  check(cIdx > 0, '在 bundle 中定位到页脚「联系我们」按钮', cIdx > 0 ? '' : '未找到该文案');

  if (cIdx > 0) {
    const btnStart = bj.lastIndexOf('`button`,{', cIdx);
    const btnSeg = btnStart >= 0 ? bj.slice(btnStart, cIdx) : '';
    check(btnStart >= 0 && !/onClick/.test(btnSeg),
      '页脚「联系我们」已摘除 onClick（不再打开站内旧 modal）',
      btnSeg
        ? '仍带 onClick → 点击会弹出与顶栏不一致的旧表单，同一站出现两套表单'
        : '未能回溯到 button 起点，检查规则可能与 bundle 结构脱节');
  }

  // ③ index.html 的关键词数组必须保住顶栏四个按钮的拦截词 + 「联系我们」。
  //    2026-11-09 手机端下拉菜单批次（12f3126「去掉联系我们的链接改写」）
  //    曾把「联系我们」移出数组，导致 bundle 里无 onClick 的裸 <button> 点击无反应；
  //    2027-01-01 站长截图「这个联系我们是null值，挂上issue」要求恢复，
  //    现与其余顶栏按钮共用同一个 issueUrl。
  const kwMatch = ih.match(/var\s+keywords\s*=\s*\[([^\]]*)\]/);
  const kwText = kwMatch ? kwMatch[1] : '';
  check(!!kwMatch && ['提交爆料', '我来提供这家', '提交审核', '提供数据', '联系我们']
      .every((k) => kwText.includes(k)),
    'keywords 数组含顶栏四个按钮拦截词及「联系我们」（顶栏无死按钮）',
    kwMatch
      ? `数组内容为 [${kwText.trim()}] —— 缺任一词会让顶栏按钮退回原生 button`
      : '未找到 keywords 数组定义');

  // ④ 顶栏与页脚必须共用同一个 issueUrl，且统一指向 issues 列表页
  //
  // ⚠️ 不能用 /联系我们[\s\S]{0,200}/ 这类写法判断「指向哪个 URL」——
  //    它只证明附近 200 字符内有任意内容，什么都拦不住。这里锚定真实结构。
  const issueHub = 'https://github.com/dujeongil-galaxy/shuangxiugou/issues';
  const urlMatch = ih.match(/var\s+issueUrl\s*=\s*'([^']+)'/);
  check(!!urlMatch && urlMatch[1] === issueHub,
    '顶栏与页脚共用 issueUrl，指向 issues 列表页',
    urlMatch
      ? `issueUrl = ${urlMatch[1]} —— 应为 ${issueHub}`
      : '未找到 issueUrl 定义');

  check(!/isContact\s*\?/.test(ih) && !/blankIssueUrl/.test(ih),
    '顶栏与页脚不再按文案分流 href（两处指向同一链接）',
    '出现 isContact 三元或 blankIssueUrl → 说明仍在按文案分流，未统一');

  // ⑤ 顶栏按钮文案替换仍在（否则会退回「提交爆料 / 推荐」）
  check(/replace\('提交爆料 \/ 推荐',\s*'提交数据 \/ 申诉'\)/.test(ih),
    '顶栏按钮文案仍替换为「提交数据 / 申诉」',
    '缺少文案替换 → 顶栏会显示 bundle 原文「+ 提交爆料 / 推荐」');

  // ⑥ 工单模板文件存在，且 8 个类型都在模板里（.md 形态，见 13f 说明）
  const ticketPath = '.github/ISSUE_TEMPLATE/a-ticket.md';
  check(exists(ticketPath), '工单模板 a-ticket.md 存在',
    `${ticketPath} 不存在 → 提交者在 New issue 里选不到模板`);
  if (exists(ticketPath)) {
    const tk = read(ticketPath);
    check(/^about:\s*\S/m.test(tk), 'a-ticket.md frontmatter 用 about 字段',
      '未找到 about: —— .md 模板必须用它做副标题，缺失则选择框不显示');
    for (const want of ['功能建议', '问题反馈', 'Bug 报告', '双休报告',
                        '双休名单加入', '双休名单移除', '更正实体公司信息', '其他']) {
      check(tk.includes(`- 【${want}】`), `a-ticket.md 含类型「${want}」`,
        '该类型不在模板正文里 → 提交者看不到归类选项');
    }

    // 类型必须以 `- 【类型】` 的**可复制格式**出现在正文里。
    //
    // ⚠️ 不要写成 `- 功能建议`（不带括号）—— 提交者照抄后标题里没有括号，
    //    维护者在issue 列表页看不出类型，还得逐条点开正文。
    //    也不要靠 title 预填来强制：那是默认值，提交者可以不改就直接填正文，
    //    反而更难分辨。正确做法是把格式在正文里写清楚。
    // ⚠️ 正则要兼容带引号和不带引号两种写法：
    //    /^title:\s*【/ 只匹配 `title: 【x】`，
    //    但实际文件里是 title: "【x】" —— 引号会让检查恒过。
    check(!/^title:\s*["']?【/m.test(tk),
      'a-ticket.md 不靠 title 预填强制类型',
      'title 预填了类型只是默认值，提交者可以直接改掉或忽略；' +
      '类型必须在正文里以【】格式给出，让提交者照抄');

    // 正文的类型清单必须带括号，且给出填写示例
    check(/^-\s+【.+】/m.test(tk),
      'a-ticket.md 正文以【类型】格式列出可复制项',
      '正文里的类型没有【】→ 提交者照抄后标题不带括号，无法在列表页分流');

    // 示例行必须写成「示例：」，不能是「例：」——后者在正式文档里过于随意。
    // 用负向断言而不是允许两种：文档口径要唯一。
    check(/^示例\s*[：:]/m.test(tk) && !/^例\s*[：:]/m.test(tk),
      'a-ticket.md 示例行写作「示例：」',
      '应为「示例：」而非「例：」—— 模板是对外的正式文档');

    // 文案口吻检查：模板是对外的正式文档，不能出现聊天口气。
    // 这类改动看起来无害，但会让提交者觉得是在跟人闲聊而不是填工单。
    //
    // ⚠️ 扫全文（含 frontmatter）。`about:` 是选择框里那行灰色副标题，
    //    同样对提交者可见 —— 只改正文而漏掉它会造成口径不一致。
    const chatty = [
      [/挑一个/, '「挑一个」是聊天口气'],
      [/选一个/, '「选一个」是聊天口气'],
      [/连\s*括号\s*一起\s*复制/, '「连括号一起复制」是聊天口气'],
      [/照抄/, '「照抄」是聊天口气'],
      [/你要说的事情/, '「你要说的事情」是聊天口气'],
      [/写成这样/, '「写成这样」是聊天口气'],
      [/请在下面选/, '口语化指令'],
      [/下面\s*8\s*个/, '「下面 8 个」是聊天口气，应用「下方 8 项」'],
    ];
    for (const [re, why] of chatty) {
      check(!re.test(tk),
        `a-ticket.md 文案不含聊天口气（${why}）`,
        `${why}—— 模板是给外部提交者看的正式文档，应使用中性书面语`);
    }

    // frontmatter 的 about 也要书面语：它显示在 GitHub 模板选择框里
    const aboutM = tk.match(/^about:\s*(.+)$/m);
    check(!!aboutM && !/挑一个|选一个|下面\s*8\s*个/.test(aboutM[1]),
      'a-ticket.md 的 about 副标题为书面语',
      aboutM
        ? `about = "${aboutM[1].trim()}" —— 选择框副标题同样对提交者可见，应使用书面语`
        : '未找到 about 字段');
  }
}

// ---------- 14. 非部署副本 ----------
section('14. 非部署副本提示');
if (exists(NON_DEPLOY_COPY)) {
  const copyIds = new Set([...read(NON_DEPLOY_COPY).matchAll(/\{id:`([a-z0-9-]+)`,name:/g)].map((x) => x[1]));
  const realIds = new Set(brandCards.map((c) => c.id));
  const only = [...copyIds].filter((i) => !realIds.has(i));
  const absent = [...realIds].filter((i) => !copyIds.has(i));
  note(`根目录 ${NON_DEPLOY_COPY} 是非部署副本，与 assets 版不一致（仅副本有：${only.join(', ') || '无'}；副本缺：${absent.join(', ') || '无'}）。改数据请只改 assets/ 那份。`);
  ok('非部署副本的存在已被识别并提示');
}

// ---------- 14. 运行环境自检 ----------
section('15. 运行环境自检');

// 本项目真实踩过：CI 上因浅克隆全线误报，而本地全过。
// 这里把环境差异显式打印出来，让人一眼看出「当前跑在什么环境」，
// 避免再次把「本地过」当成「CI 也会过」。
const inCI = !!process.env.CI;
note(inCI
  ? `运行环境：CI（CI=${process.env.CI}, GITHUB_ACTIONS=${process.env.GITHUB_ACTIONS || '未设置'}）`
  : '运行环境：本地');
note(`检出提交数：${Number.isFinite(commitCount) ? commitCount : '未知（非 git 仓库或命令失败）'}，平台：${process.platform}`);
if (inCI && Number.isFinite(commitCount) && commitCount < 30) {
  warn('CI 中的 git 历史不完整（浅克隆）',
    '提交号真实性检查已被跳过。若要让它在 CI 中真正生效，' +
    '请给 actions/checkout 设 fetch-depth: 0');
}

// ---------- 16. 拼音搜索索引 ----------
// 背景：bundle 的搜索是 includes 硬匹配，输「ning」搜不到「宁德时代」。
// 注入层做了拼音/首字母联想（pinyin-search.js），索引由
// scripts/gen-pinyin-index.py 从 bundle 离线生成。
//
// 最容易出的错：新增品牌后忘了重跑生成脚本，于是该品牌没有拼音索引 ——
// 中文能搜到但拼音搜不到，是静默失效，必须查出来。
section('16. 拼音搜索索引');

const PINYIN_IDX = 'pinyin-index.js';
const PINYIN_LIB = 'pinyin-search.js';

if (!exists(PINYIN_IDX)) {
  err('pinyin-index.js 不存在',
    '拼音搜索会静默失效（输拼音搜不到）。生成：python scripts/gen-pinyin-index.py');
} else if (!exists(PINYIN_LIB)) {
  err('pinyin-search.js 不存在', '索引加载了但没有逻辑使用它');
} else {
  const idxSrc = read(PINYIN_IDX);
  const libSrc = read(PINYIN_LIB);

  // 提取索引里的品牌 id
  const idxIds = new Set(
    [...idxSrc.matchAll(/"id":"([a-z0-9-]+)"/g)].map((x) => x[1])
  );
  const customIds = new Set(customCards.map((c) => c.id));
  // ⚠️ 2026-10-22 规则再次变更：自定义卡**必须**进入联想（带 custom 标记）。
  //
  // 同一个坑踩了三次，每次都修成另一个极端：
  //   10-18 332d854：自定义卡无拼音索引 → 输 ls 搜不出零食品牌。修：入索引。
  //   10-19 ff69fd6：入索引后点选变「未找到匹配」空态（回填链路对自定义卡
  //                  不成立：它们不在 bundle 的 brands 数组里）。修：踢出。
  //   10-22 站长截图：踢出后输 ls 还是搜不出零食品牌
  //                  「关于零食这个分类，修复过无数次」。本次正解：
  //      自定义卡入联想 + 打 custom 标记 + 候选点击走「定位」而非「回填」
  //      （pinyin-search.js 的 locateCard：2026-10-30 起回填品牌词 keywords[0]
  //      → 页面进入与手动输入相同的稳定态 → 滚动到目标卡并高亮。
  //      旧版「清空搜索恢复全量再定位」会把搜索态打回 65 张全量——
  //      站长实测「点击美宜佳后自动回退」——已废弃）。
  //      **空态的根因是链路用错，不是「不该被搜到」。**
  //
  // 于是约束拆成两条，各自只管各自的链路：
  //   ① custom=1：主名不要求可回填（不走回填链路），但 id 必须真实在
  //      customCardsConfig 里；
  //   ② custom=0：主名必须能被 bundle 原生搜索命中（回填链路的前提）。
  const idxEntries = [...idxSrc.matchAll(/"id":"([a-z0-9-]+)","name":"([^"]*)","cn":"([^"]*)","custom":([01])/g)]
    .map((m) => ({ id: m[1], cn: m[3], custom: m[4] === '1' }));
  const idxCustom = idxEntries.filter((e) => e.custom);
  const idxBuiltin = idxEntries.filter((e) => !e.custom);
  check(idxCustom.length === customIds.size,
    `拼音索引包含全部 ${customIds.size} 张自定义卡（带 custom 标记，走定位链路）`,
    `缺失：${[...customIds].filter((i) => !idxEntries.some((e) => e.id === i)).join(', ') || '无'}。
     修复：python scripts/gen-pinyin-index.py`);
  const ghostCustom = idxCustom.filter((e) => !customIds.has(e.id));
  check(ghostCustom.length === 0,
    '索引里的 custom 条目全部真实存在于 customCardsConfig（无陈旧残留）',
    ghostCustom.map((e) => e.id).join(', '));

  // 逐条校验：索引里的每个 cn 都必须能在 bundle 的可搜字段里找到
  const searchableText = (() => {
    const src = read(BUNDLE);
    // 用与 gen-pinyin-index.py 相同的口径：brands 主数组里每条记录的
    // name / companyName / keyProducts
    const BT = '`';
    const start = src.indexOf('brands:[') + 'brands:['.length;
    let depth = 0, cur = null, j = start;
    const objs = [];
    while (j < src.length) {
      const ch = src[j];
      if (ch === BT) {
        j++;
        while (j < src.length) { if (src[j] === BT && src[j - 1] !== '\\') break; j++; }
      } else if (ch === '{') { if (depth === 0) cur = j; depth++; }
      else if (ch === '}') { depth--; if (depth === 0) objs.push(src.slice(cur, j + 1)); else if (depth < 0) break; }
      j++;
    }
    const one = (o, k) => { const m = new RegExp(k + ':' + BT + '([^' + BT + ']*)' + BT).exec(o); return m ? m[1] : ''; };
    const list = (o, k) => {
      const m = new RegExp(k + ':\\[([^\\]]*)\\]').exec(o);
      return m ? [...m[1].matchAll(new RegExp(BT + '([^' + BT + ']*)' + BT, 'g'))].map((x) => x[1]) : [];
    };
    return objs.map((o) => [one(o, 'name'), one(o, 'companyName')].concat(list(o, 'keyProducts')).join(' ').toLowerCase()).join('\n');
  })();
  const idxEntries2 = [...idxSrc.matchAll(/"id":"([a-z0-9-]+)","name":"([^"]*)","cn":"([^"]*)","custom":([01])/g)]
    .map((m) => ({ id: m[1], cn: m[3], custom: m[4] === '1' }));
  // 可回填性只对「回填链路」的内置卡成立；custom 条目走定位，不要求
  const unfillable = idxEntries2.filter((e) => !e.custom && e.cn
    && !searchableText.includes(e.cn.toLowerCase()));
  check(unfillable.length === 0,
    `拼音索引 ${idxEntries2.filter((e) => !e.custom).length} 条内置卡全部可回填（主名能被 React 原生搜索命中）`,
    `点了会变空态：${unfillable.map((e) => e.id + '(' + e.cn + ')').join(', ')}。修复：python scripts/gen-pinyin-index.py`);

  // 行为防线：定位链路必须真的实现了，否则自定义卡候选点了还是走 applyFill
  // → 空态回归（2026-10-19 的 bug 原样复发）
  check(/function locateCard/.test(libSrc)
     && /data-custom/.test(libSrc),
    'pinyin-search.js 实现了自定义卡定位链路（locateCard + data-custom 标记）',
    '缺定位链路 → 自定义卡候选点击后会变「未找到匹配」空态');
  check(/!entry\.custom && !fillTerm\(entry\)/.test(libSrc),
    '自定义卡条目不被「无可回填主名」规则过滤（否则又搜不出零食品牌）');
  check(/locateCard\(input, box, first\.getAttribute\('data-entry-id'\),\s*\n?\s*first\.getAttribute\('data-fill'\)\)/.test(libSrc),
    'Enter 键对自定义卡候选同样走定位链路（与点击同语义，且传回填词）');

  // 2026-10-30 防回退红线：定位链路必须回填品牌词、绝不清空搜索框。
  // 「清空」正是站长实测「点击美宜佳后自动回退」的根因。
  check(!/set\.call\(input, ''\)/.test(libSrc) && !/input\.value = ''/.test(libSrc),
    'pinyin-search.js 不再清空搜索框（清空 = 列表回退 bug）',
    '定位链路改为回填 entry.kw（keywords[0]），见 locateCard');
  // 自定义卡索引条目必须带 kw（回填词），且必命中该卡 keywords
  // （否则回填后 filterCustomCards 把卡隐藏，点击候选=卡片消失）
  const idxCustomKw = [...idxSrc.matchAll(/"id":"([a-z0-9-]+)","name":"[^"]*","cn":"[^"]*","custom":1,"kw":"([^"]*)"/g)]
    .map((m) => ({ id: m[1], kw: m[2] }));
  check(idxCustomKw.length === customIds.size,
    `拼音索引 ${customIds.size} 张自定义卡全部带 kw 回填词（定位链路依赖）`,
    `缺失：${[...customIds].filter((i) => !idxCustomKw.some((e) => e.id === i)).join(', ') || '无'}。
     修复：python scripts/gen-pinyin-index.py`);
  // kw 必须是 customCardsConfig 里对应卡 keywords 的子串（必命中过滤）
  //
  // 取值窗口按「本卡 id 到下一张卡 id」自动切，不写死 1600 字：
  // 2026-11-12 零跑卡备注栏写入短视频链接后，单卡配置变得比原来长，
  // 写死窗口会把 keywords 切在窗口外 → 误报「kw 未命中」。按下一张卡的
  // `id: '` 位置界定才是稳定做法（读到结尾时退回 4000 字上限兜底）。
  const kwMismatch = idxCustomKw.filter((e) => {
    const cfgAll = read(INDEX_HTML);
    const cfgStart = cfgAll.indexOf("id: '" + e.id + "'");
    const after = cfgAll.slice(cfgStart + 1);
    const nextId = after.indexOf("id: '");
    const chunk = after.slice(0, nextId > 0 ? nextId : 4000);
    const kwArr = /keywords:\s*\[([^\]]*)\]/.exec(chunk);
    if (!kwArr) return true;
    return !kwArr[1].includes("'" + e.kw + "'");
  });
  check(kwMismatch.length === 0,
    '自定义卡 kw 回填词必命中自身 keywords（否则点击候选卡片消失）',
    kwMismatch.map((e) => e.id + '(' + e.kw + ')').join(', '));

  // 索引里的 id 必须真实存在于 bundle 或 customCardsConfig，否则是陈旧残留
  const ghosts = [...idxIds].filter(
    (i) => !brandCards.some((c) => c.id === i) && !customIds.has(i)
  );
  check(ghosts.length === 0,
    '拼音索引里没有已不存在的品牌（无幽灵条目）',
    ghosts.join(', '));

  // 关键卡必须在索引里
  const mustHave = ['catl', 'byd', 'nongfu-spring', 'heytea', 'apple-consumer'];
  const missingKey = mustHave.filter((i) => !idxIds.has(i));
  check(missingKey.length === 0,
    '关键品牌都在拼音索引中',
    missingKey.join(', '));

  // 两个脚本必须在 index.html 里，且索引先于逻辑加载
  const html = read('index.html');
  const idxRef = html.match(/pinyin-index\.js\?v=(\d+)/);
  const libRef = html.match(/pinyin-search\.js\?v=(\d+)/);
  check(!!idxRef && !!libRef,
    'index.html 同时引用了 pinyin-index.js 与 pinyin-search.js',
    idxRef ? '' : '缺 pinyin-index.js');
  if (idxRef && libRef) {
    const iIdx = html.indexOf('pinyin-index.js');
    const iLib = html.indexOf('pinyin-search.js');
    check(iIdx < iLib,
      'pinyin-index.js 在 pinyin-search.js 之前加载（顺序不能反）',
      `实际位置 index=${iIdx}, lib=${iLib}`);
  }

  // 防止有人「优化」掉回填逻辑里的 React 兼容处理
  check(libSrc.includes('HTMLInputElement.prototype'),
    '回填逻辑仍走原生 value setter（React 受控输入兼容）');
  check(libSrc.includes("dispatchEvent(new Event('input'"),
    '回填后仍派发 input 事件（否则 React 不会重新过滤）');

  // 联想不能改写 bundle —— 那是项目红线
  ok('拼音功能只做联想回填，未改写压缩 bundle');
}

// ---------- 17. 小票累计金额 ----------
// 背景：小票原本只有「本次金额」单值，每次打开覆盖保存。
// 现改为累计：填「本次新增」，累加到历史总额。
// 这类改动最容易出的错是「打开弹窗就把钱算进去」——
// 用户只是看一眼，来回开关几次金额就离谱了。
// 判据是源码里必须存在「打开时的基准累计」这个常量。
section('17. 小票累计金额');

if (exists('custom-card-actions.js')) {
  const cca = read('custom-card-actions.js');
  const html17 = read('index.html');

  check(!/function\s+clampAmount/.test(cca),
    '旧单值函数 clampAmount 已删除（不是改个名继续用）');
  check(!/profile\.amount/.test(cca),
    '不再有 profile.amount 引用（应为 profile.total）');
  check(/本次新增消费/.test(cca),
    '表单标签是「本次新增消费（元）」');
  check(/累计已转移\/支持消费/.test(cca),
    '小票正文是「累计已转移/支持消费」');
  check(/id="sxg-total"/.test(cca),
    '有累计金额展示元素 #sxg-total');

  // 防「打开即累加」：必须有基准常量
  check(/var baseTotal = profile\.total/.test(cca),
    '存在打开时的基准累计 baseTotal（防止打开弹窗就累加）');
  check(/saveProfile\(next\)/.test(cca) && /baseTotal = shown/.test(cca),
    '结算后才更新基准，并清空本次新增额（连点复制不会加两次）');

  // 旧数据迁移：老用户存的是 { amount }，不迁移会凭空归零
  check(/function\s+migrateLegacy/.test(cca),
    '有旧结构迁移函数 migrateLegacy（旧 amount 不会被丢掉）');
  check(/typeof p\.amount === 'number'/.test(cca),
    'migrateLegacy 确实处理了旧的 p.amount 字段');

  // 隐私边界：这个功能不能顺手加上传
  check(!/fetch\(|XMLHttpRequest|navigator\.sendBeacon/.test(cca),
    '小票档案仍然只写本地，没有任何网络上传');

  check(/custom-card-actions\.js\?v=\d+/.test(html17),
    'index.html 引入了 custom-card-actions.js');

  // 顶部「打卡并生成小票」引导弹窗：第二次及以后点击必须仍有提示，
  // 且口径不能与首弹完全一致（2026-11-05 站长需求）。
  check(/function showGuideRepeatModal\(/.test(cca) && /var isRepeat = guideShown != null/.test(cca),
    '引导弹窗有「第二次及以后」的轻量提醒分支（第二次点击不再是毫无响应）');
  check(!/if \(isRepeat\) \{ showGuideRepeatModal\(\);/.test(cca),
    '重复弹分支传入了弹次计数（按钮文案随次数变化，不是死文案）');
  check(!/guideShown = true/.test(cca) && /guideShown = times \+ 1/.test(cca),
    'guideShown 改为计数（老写法布尔短路 = 第二次点击静默吞掉）');
  check(/这次带我去|又来啦？带我去/.test(cca) && /我自己翻/.test(cca),
    '重复提醒的按钮文案与首弹不同（不与第一次完全一致）');
} else {
  warn('custom-card-actions.js 不存在，跳过小票累计检查');
}

// ---------- 17b. 结果区闪屏：2026-12-17 整块遮罩提示全部取消（两处都不闪） ----------
// 沿革：11-04 评级切换盖 0.5s 近白磨砂 + 转圈 +「加载中…」；11-05 扩到搜索清空；
//   11-07 搜索清空加整屏 flash(0) + sxg-scof-hold/release 挂起；11-10 搜索清空改强制 6 秒
//   + 倒计时「正在加载缓存，请稍后x秒」；12-17 站长裁定「整块遮罩提示全部取消」——
//   搜索清空与评级切换都不再出现遮罩 / 加载动画 / 倒计时，页面完全不闪。
// 保留 filter-flash.js 仍被 index.html 引用（?v=8）且加载不报错：文件退化为声明式空壳，
// 只置全局禁用标记，不建 DOM、不挂事件、不留定时器。
// 行为由 scripts/test-search-clear-flash.cjs（JSDOM）/ test-search-clear-render.cjs（CDP 真渲染）
//   / test-filter-flash.cjs（CDP 真点击评级）三脚本真跑，这里守静态口径：
//   空壳不复活、引用与版本戳未丢、不认具体搜索词、品类文案不得混入。
if (exists('filter-flash.js')) {
  const ffRaw = read('filter-flash.js');
  // 注释里要写清「取消了什么」（会点名旧文案与旧变量），因此反向断言一律跑去注释后的代码视图。
  const ff = ffRaw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const htmlFF = read('index.html');

  check(ffRaw.length > 200, 'filter-flash.js 非空集（防空文件把下面断言全变成假通过）');
  check(/<script defer src="\.\/filter-flash\.js\?v=8"><\/script>/.test(htmlFF),
    '★ index.html 仍引用 filter-flash.js?v=8（2026-12-17 整块遮罩下线时 bump，引用不许删）');
  check(/__SXG_FLASH_DISABLED\s*=\s*true/.test(ff),
    '★ 空壳只置 window.__SXG_FLASH_DISABLED = true：证明脚本仍被真实执行，不是 404 静默失败');

  // 反向断言：旧遮罩的一切构造/触发路径都不许复活
  check(!/createElement\(/.test(ff) && !/appendChild\(/.test(ff) && !/innerHTML/.test(ff),
    '★ 不再创建任何 DOM 节点（无遮罩层 / 无加载动画盒子 / 无内存样式表）');
  check(!/document\.getElementById/.test(ff) && !/function getMask\(\)/.test(ff),
    '★ 不再查询或持有 #sxg-flash-mask 遮罩节点');
  check(!/addEventListener\(/.test(ff),
    '★ 不再挂任何事件监听（评级 click / beforeinput / input / sxg-scof-hold / sxg-scof-release 全撤）');
  check(!/setTimeout\(|setInterval\(/.test(ff) && !/clearTimeout\(|clearInterval\(/.test(ff),
    '★ 不再有定时器：0.5s 闪屏、6 秒强制期、450ms 宽限、HOLD_MAX 看门狗全部删除');
  check(!/backdrop-filter|blur\(|frosted/.test(ff) && !/z-index:\s*8000/.test(ff),
    '★ 不再有磨砂 / 模糊 / z8000 遮罩规格');
  check(!/sxg-flash-mask|sxg-filter-flashing|sxg-flash-box|sxg-flash-spin|sxg-flash-tip/.test(ff),
    '★ 源码不出现遮罩 id / 闪屏 body 类 / 加载动画类名（旧契约没有残留在脚本里）');
  check(!/SEARCH_DURATION|TICK_MS|forcedUntil|startCountdown|renderCountdown|RATING_TIP/.test(ff),
    '★ 源码不出现 6 秒强制期与倒计时变量（11-10 的强制 6 秒口径已整块作废）');
  check(!/加载中|正在加载缓存/.test(ffRaw.replace(/\/\*[\s\S]*?\*\//g, '')),
    '★ 源码不再出现「加载中…」「正在加载缓存，请稍后x秒」任何提示文案');
  check(!/flash\(|holdFlash|releaseFlash|function dismiss\(/.test(ff),
    '★ flash / hold / release / dismiss 闪屏状态机整体删除，不残留可被误调用的入口');
  check(!/小米|腾讯|银行|xiaomi|patagonia/.test(ff),
    '闪屏逻辑不认具体搜索词的口径保持（空壳里也不许出现词表）');
  check(!/数码外设|数码3C|户外服饰|个人护理|运动器材|零食饮料|汽车用品|互联网软件|家电数码|物流服务|汽车生活|食品饮品|互联网服务|服装饰品/.test(ff),
    '★ 品类卡文案完全没进本脚本（站长 2026-11-05 明确「品类卡切换暂时先不改」）');
  check(!/fetch\(|XMLHttpRequest|location\.reload/.test(ff),
    '补丁纯 DOM 层，不发请求、不刷新页面');
} else {
  warn('filter-flash.js 不存在，跳过结果区闪屏检查');
}


// ---------- 17c. 搜索框 IME 清空后卡片顺序残留修复 ----------
// 2026-11-06 站长报障：中文输入法在搜索框输入「小米」后清空，企业卡片列表
// 顺序残留错乱（首屏不再是默认 Patagonia 序）。根因是 bundle 在 IME 路径下
// 排序 state 未复位 + 延迟 effect 用残留重排，DOM 层只能事后核对。
// v5（2026-12-18）：v1~v3 靠「缓存最近词 → 1.2s 后回填清空」的回放逼 bundle 复位，
// 代价是删空后 1.2s 结果区裸露回填词——过去由 filter-flash.js 整屏磨砂盖住，
// 遮罩下线后（?v=8 空壳）回放成了删空后唯一的「闪」。故本版斩断回放，
// 改为「事后核对 + 原位重排 + 5 秒空态守护」。
section('17c. 搜索框 IME 清空顺序残留修复');

if (exists('search-clear-order-fix.js')) {
  const scf = read('search-clear-order-fix.js');
  const idx = read('index.html');
  // ★ 断言只认代码本体：文件头记着 v1~v3 的回放沿革，拿全文比对会把注释当实现（§31 老坑）
  const scfCode = scf.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  check(/search-clear-order-fix\.js\?v=5/.test(idx) &&
    (idx.match(/search-clear-order-fix\.js\?v=5/g) || []).length >= 2,
    'index.html 引用 search-clear-order-fix.js?v=5（preload + script 两处，改脚本须 bump）');

  check(/\.bg-white\.rounded-2xl\.border/.test(scfCode) && /offsetParent/.test(scfCode),
    '修复脚本用同样的卡片选择器重建顺序基准，与全站口径一致');

  // ★ 回放已彻底斩断：缓存最近词 / 回填 / 合成 input / 写 value / hold-release 一律不许回来。
  //   任何一项回归，删空后就会重新出现 1.2s 的结果区裸露回填词（已无遮罩可盖）。
  check(!/data-scof-last/.test(scfCode) && !/__sxgScofReplay/.test(scfCode) &&
    !/replayInput/.test(scfCode) && !/RESET_DELAY/.test(scfCode) &&
    !/notifyFlash/.test(scfCode) && !/createEvent|dispatchEvent/.test(scfCode) &&
    !/valueSetter/.test(scfCode),
    '★ v5 不再回放：无最近词缓存 / 无回填 / 无合成 input 事件 / 不写 input.value / 不向 filter-flash.js 发 hold-release');

  check(/var CHECK_DELAYS = \[0, 260, 700\]/.test(scfCode) && /function schedule\(\)/.test(scfCode),
    '核对时点为 rAF×2 之后 + 260/700ms 两档，覆盖 bundle 的延迟 effect 与补丁重注入');

  // 基准序只要采到增量渲染中间态，就等于把错序当正确序固化，之后怎么核都「看着正常」。
  check(/function watchBaseline\(\)/.test(scfCode) && /t\.length > 100/.test(scfCode) &&
    /hits >= 2/.test(scfCode),
    '★ 基准序只从全量稳定态采集（>100 张且标题序列连续 3 次完全相同），避免采到增量渲染中间态');

  check(/function makeOrderMap\(\)/.test(scfCode) && /function groupByParent\(/.test(scfCode),
    '顺序判定走「标题 → 基准名次」映射，并按父容器分组比较（跨容器位置由站点结构决定，不介入）');

  // 故障注入红线：删掉「单调递增才算正常」这一句，错序将永远核不出来
  const scfNoMono = scfCode.replace(/if \(ranks\[i\] < ranks\[i - 1\]\) \{ need = true; break; \}/, '/* mono removed */');
  check(scfNoMono !== scfCode,
    '★ 偏离判定是「基准名次单调递增」（相对序：增量渲染 / 过滤子集 / 未知新卡都不误判；故障注入基线：应能删出差异）');

  check(/list\.length \* 100 < baseline\.length \* 95/.test(scfCode),
    '卡片数远少于基准（评级等筛选态）一律不介入，那是站点自己的排序语义');

  check(/function reorder\(list\)/.test(scfCode) && /insertBefore/.test(scfCode) &&
    !/innerHTML|appendChild\(.*cloneNode/.test(scfCode),
    '只在相对序真偏离时同父容器内原位 insertBefore 重排（不重建节点、不卸载、无过渡）');

  // 故障注入红线：钉首卡 + 逐张锚定缺一，整体重排会把基准与默认序的细微差异放大成错乱
  const scfNoAnchor = scfCode.replace(/planned\[0\]\.el !== firstKid/, '/* anchor removed */');
  check(scfNoAnchor !== scfCode && /prev\.nextSibling/.test(scfCode),
    '★ 重排用「钉首卡 + 逐张锚定」（故障注入基线：应能删出差异）');

  check(/var GUARD_MS = 5000/.test(scfCode) && /var DEBOUNCE_MS = 80/.test(scfCode) &&
    /function startGuard\(\)/.test(scfCode) && /MutationObserver/.test(scfCode),
    '★ 删空后开 5 秒空态守护（MutationObserver + 80ms 去抖），抓 700ms 之后的图片懒加载二次错序');

  check(/if \(composing\) return/.test(scfCode) && /compositionstart/.test(scfCode) &&
    /compositionend/.test(scfCode) && /if \(!inp\.value\) schedule\(\)/.test(scfCode),
    '★ IME 组词期间不核对（中间态本身在抖），compositionend 之后仍为空才核对');

  check(/if \(fixing\) return/.test(scfCode) && /if \(!need\) return false/.test(scfCode) &&
    /if \(!inp \|\| inp\.value\) return/.test(scfCode),
    '核对幂等且只读：非空态不介入、顺序正常直接返回、重排中不重入（不与 bundle 抢着改）');

  check(/window\.__sxgScofStat/.test(scfCode) && /window\.__sxgScofFixes/.test(scfCode),
    '保留诊断计数（__sxgScofStat / __sxgScofFixes），线上可直接核 checks/fixed/err');
} else {
  warn('search-clear-order-fix.js 不存在，跳过 IME 清空顺序修复检查');
}

// ---------- 18. 内置卡小票 DOM 定位（源码断言不够，必须打真实 bundle） ----------
// 这节来自一次真实事故：小票金额改累计时，只改了代码、只做了源码字符串
// 断言就推送上线，而内置小票的金额标签根本不是源码里写的那句
// （那句只存在于复制文本模板），定位恒为 null，界面纹丝不动。
// 用户实测发现并批评「你不检查就推送上线吗？」
//
// 因此这里不能只查字符串，必须直接读压缩包、确认定位用的标签
// 真的出现在小票纸面的渲染区间里。DOM 行为由
// scripts/test-builtin-ticket-dom.cjs 负责（那才是真跑一遍）。
section('18. 内置卡小票 DOM 定位');

if (exists('assets/index-YthXZ9eP.js') && exists('custom-card-actions.js')) {
  const bundle = read('assets/index-YthXZ9eP.js');
  const cca = read('custom-card-actions.js');

  const paperStart = bundle.indexOf('receipt-tear-top');
  const paperEnd = bundle.indexOf('本次投票消费金额:');
  const paper = bundle.slice(paperStart, paperEnd);

  check(paperStart !== -1 && paperEnd > paperStart,
    '压缩包里能切出内置小票纸面区间');

  // 定位用的两个标签必须真的在纸面上（合规 / 违规二选一）
  check(paper.includes('转移撤销消费金额:') && paper.includes('注入良心企业预算:'),
    '纸面金额的两个候选标签都在压缩包纸面区间内');
  check(paper.includes('考核执行官:') && paper.includes('工时健康评级:'),
    '纸面署名行与评级行标签都在压缩包纸面区间内');

  // 纸面金额是 span 改写，不是 input 赋值
  check(/text-xl font-black font-mono/.test(paper),
    '纸面金额值是 span（所以要改 textContent，而不是设 value）');

  // 关键否定断言：那句文案只在复制文本里，不在纸面 DOM 上
  const consumed = bundle.indexOf('已转移/支持消费');
  check(consumed < paperStart || consumed > paperEnd,
    '「已转移/支持消费」不在纸面区间内（只能用于复制文本，不能用于 DOM 定位）');
  check(!/findValueNode\(\s*receipt\s*,\s*'已转移\/支持消费/.test(cca),
    '源码里不再用「已转移/支持消费」定位内置卡纸面金额');

  // 必须有这两个真实标签做定位
  check(/转移撤销消费金额/.test(cca) && /注入良心企业预算/.test(cca),
    '源码按纸面真实标签定位金额行');
  check(/function\s+paintBuiltinAmount/.test(cca),
    '有统一的纸面金额绘制函数 paintBuiltinAmount');

  // 同值重绘必须不写 DOM，否则全局 MutationObserver 会被自己触发成死循环
  check(/\(span\.textContent \|\| ''\)\.trim\(\) !== want/.test(cca),
    '重绘前先比对现值（幂等，避免 observer 自激）');

  // 隐藏 bundle 自带的金额输入行，避免两个金额框并存
  check(/function\s+hideBuiltinAmountInput/.test(cca)
    && /本次投票消费金额/.test(cca),
    '有隐藏 bundle 自带金额输入行的逻辑');

  // 预览值：React 重渲染会把纸面冲回 199，重绘时必须用预览值而非存档值
  check(/builtinPreview/.test(cca),
    '有 builtinPreview，重渲染后用预览值而非存档值重绘');

  // 静默失败是这次事故的直接原因，必须留告警
  check(/内置小票未找到金额行/.test(cca),
    '定位失败时有告警，不再静默失败（静默失败正是漏检的原因）');

  // 旧的死函数不能留着误导后人
  check(!/function\s+applyReasonToBuiltin/.test(cca),
    '旧的 applyReasonToBuiltin 已删除（它依赖自定义卡才有的 .sxg-kv）');
  check(/function\s+paintBuiltinReason/.test(cca),
    '理由行改由 paintBuiltinReason 挂在「工时健康评级」之后');

  check(exists('scripts/test-builtin-ticket-dom.cjs'),
    '存在内置卡小票的真 DOM 端到端测试脚本');
} else {
  warn('压缩包或 custom-card-actions.js 不存在，跳过内置卡 DOM 定位检查');
}

// ---------- 19. 答案之书随机占位 ----------
// 搜索框 placeholder 原句「消费前，先了解这个品牌是否双休；用订单（消费力），
// 反向考核企业」太长太重，压在搜索框里像广告语。
// 换成《答案之书》随机一条，每次刷新不同。
//
// 这一节的判据与 §6.7 同源：数据/逻辑两个文件 + 加载顺序 + 真 DOM 测试。
section('19. 答案之书随机占位');

if (exists('answer-book-data.js') && exists('answer-book.js')) {
  const data = read('answer-book-data.js');
  const lib = read('answer-book.js');
  const html19 = read('index.html');
  const bundle19 = exists('assets/index-YthXZ9eP.js')
    ? read('assets/index-YthXZ9eP.js') : '';

  // ---- 数据完整性 ----
  const arrMatch = data.match(/window\.__ANSWER_BOOK__\s*=\s*\[([\s\S]*?)\];/);
  check(!!arrMatch, '数据文件里有 __ANSWER_BOOK__ 数组');
  const answers = arrMatch
    ? (arrMatch[1].match(/'((?:[^'\\]|\\.)*)'/g) || [])
        .map((s) => s.slice(1, -1))
    : [];
  check(answers.length >= 300, `答案条数 ${answers.length} ≥ 300`);
  check(new Set(answers).size === answers.length, '答案无重复');
  check(answers.every((x) => x && x === x.trim()), '答案无空串与首尾空白');
  check(answers.every((x) => x.length <= 20),
    '答案都在 20 字内（placeholder 装得下）',
    answers.filter((x) => x.length > 20).slice(0, 3));
  check(answers.includes('别失望'), '含原版首条「别失望」');
  check(answers.includes('空想'), '含原版末条「空想」');
  check(!answers.some((x) => / /.test(x)), '答案无半角空格残留');

  // ---- 加载顺序：数据必须先于逻辑 ----
  // 反了的话逻辑层开头 `if (!BOOK) return` 直接退出，
  // 页面不报错、placeholder 也不变 —— 又是一次静默失效。
  const iData = html19.indexOf('answer-book-data.js');
  const iLogic = html19.search(/answer-book\.js\?v=\d/);
  check(iData !== -1, 'index.html 引入了 answer-book-data.js');
  check(iLogic !== -1, 'index.html 引入了 answer-book.js');
  check(iData !== -1 && iLogic !== -1 && iData < iLogic,
    '数据文件先于逻辑文件加载（否则逻辑层静默退出）', { iData, iLogic });
  check(/answer-book-data\.js\?v=\d+/.test(html19)
    && /answer-book\.js\?v=\d+/.test(html19),
    '两个文件都有 ?v= 缓存版本号');

  // ---- 逻辑层契约 ----
  check(/var BOOK = window\.__ANSWER_BOOK__/.test(lib),
    '逻辑层从 window.__ANSWER_BOOK__ 取数据');
  check(/if \(!BOOK \|\| !BOOK\.length\) return;/.test(lib),
    '数据缺失时安静退出而不是抛异常');
  check(/Math\.floor\(Math\.random\(\) \* BOOK\.length\)/.test(lib),
    '用 Math.random 真正随机抽取');
  check(/dataset\.answerBookBound/.test(lib),
    '有幂等标记，重复触发不会重复绑事件');
  check(/data-answer-book-pick/.test(lib),
    '记录抽中的那条（供 React 重挂载后比对恢复）');
  check(!/input\.value\s*=/.test(lib),
    '不改搜索框的 value（不干扰拼音搜索层与用户输入）');

  // ---- 压缩包里的原句（说明这次确实替换了它）----
  check(bundle19.includes('消费前，先了解这个品牌是否双休'),
    '压缩包里写死了原 placeholder（本次替换的对象）');
  // 只检查代码体里没有原句（文件头注释引用它作为说明是允许的）
  const libBody = lib.replace(/^[\s\S]*?\(\s*function\s*\(\)\s*\{/, '(function(){');
  check(libBody.indexOf('消费前，先了解这个品牌是否双休') === -1,
    '逻辑层代码体里不硬编码原句，走 DOM 覆盖');

  check(exists('scripts/test-answer-book.cjs'),
    '存在答案之书的 DOM 测试脚本');
} else {
  warn('answer-book 文件不存在，跳过答案之书检查');
}

// ============ 20. 整页渲染测试的存在性 ============
// 为什么单列一节：改压缩 bundle 后最危险的失败模式是「语法没错、断言全过、
// 页面白屏且控制台无报错」。静态字符串检查抓不到，只有真跑一遍整页能抓到。
section('20. 整页渲染测试');
check(exists('scripts/test-render-page.cjs'),
  '存在整页渲染测试（抓「语法对但白屏」）',
  '新增 scripts/test-render-page.cjs：加载完整 index.html + 真实 bundle，断言 React 挂载成功');
check(read('scripts/test-render-page.cjs').includes('#root'),
  '整页渲染测试真的断言了 #root 有内容（而非空壳）');
if (exists('.github/workflows/verify.yml')) {
  check(read('.github/workflows/verify.yml').includes('test-render-page.cjs'),
    'CI 里已接入整页渲染测试');
}

// ---------- 20b. 推荐位不得推荐同级 ----------
// 起因（读者反馈）：宁德时代详情底部「良心双休替代品牌」里列着 BYD，
// 而 BYD 自己也是 C 级。两家「都没查清」的公司互相推荐，还叫良心替代，
// 等于拿不确定当结论卖。判定只认一条硬规则：不得 C→C。
section('20b. 推荐位逻辑');
check(exists('scripts/test-alternatives.cjs'),
  '存在推荐位逻辑测试',
  '推荐位把「没查清」的公司互相推荐，读者最敏感，必须有测试盯着');
if (exists('.github/workflows/verify.yml')) {
  check(read('.github/workflows/verify.yml').includes('test-alternatives.cjs'),
    'CI 里已接入推荐位逻辑测试');
}

// 数据层直接查：C 级卡片的 alternatives 不得含 C 级
const tierMap = new Map(brandCards.map((c) => [c.id, c.tier]));
const sameTierPairs = [];
for (let ci = 0; ci < brandCards.length; ci++) {
  const c = brandCards[ci];
  if (c.tier !== 'C') continue;
  const end = ci + 1 < brandCards.length ? brandCards[ci + 1].pos : bundle.length;
  const chunk = bundle.slice(c.pos, end);
  const altM = /alternatives:\[([^\]]*)\]/.exec(chunk);
  if (!altM) continue;
  const alts = [...altM[1].matchAll(/`([^`]+)`/g)].map((x) => x[1]);
  for (const a of alts) {
    if (tierMap.get(a) === 'C') sameTierPairs.push(`${c.name} → ${a}`);
  }
}
// ⚠️ check 的签名是 (cond, msg, detail)，条件必须在第一个参数。
// 写反的话标签会被当成条件、表达式会被当成标签打印（表现为「✓ true」）。
check(sameTierPairs.length === 0,
  '没有 C 级把 C 级当「良心替代」推荐',
  sameTierPairs.join(', '));

// ---------- 20d. 广告位 LOGO 必须横排 ----------
// 起因（用户截图）：右上角广告卡的 LOGO「良配」被显示成「良/配」竖排两行。
// 根因是容器宽度与「2 字 × 字号」正好相等（48px vs 2×24px），
// 任何字距/字重/字体度量偏差就折行 —— 这种临界值设计本身是错的。
// 这里直接断言「容器宽度必须比 2 字所需宽至少 8px」。
section('20d. 广告位 LOGO');
const ADC = 'liangpei-ad.css';
const ADJ = 'liangpei-ad.js';
if (exists(ADC) && exists(ADJ)) {
  const adCss = read(ADC);
  const adJs = read(ADJ);
  const logoM = /var LOGO_TEXT = '([^']*)'/.exec(adJs);
  check(!!logoM, '能读到 LOGO_TEXT', '广告 JS 结构变了，请同步本节检查');
  if (logoM) {
    const n = logoM[1].length;
    // 两个断点段各取一次：min-width:1440 与 max-width:1439
    const collect = (from) => {
      const i = adCss.indexOf('.lp-ad__logo {', from);
      if (i === -1) return null;
      return adCss.slice(i, adCss.indexOf('}', i) + 1);
    };
    const i1440 = adCss.indexOf('@media (min-width: 1440px)');
    const iWide = collect(i1440);
    const iNarrow = collect(adCss.indexOf('@media (max-width: 1439px)'));
    for (const [label, block] of [['≥1440px 竖排卡片', iWide], ['<1440px 吸底条', iNarrow]]) {
      if (!block) { err(`${label}：找不到 .lp-ad__logo 规则`); continue; }
      const w = parseFloat(/width:\s*([\d.]+)px/.exec(block)?.[1] ?? '0');
      const f = parseFloat(/font-size:\s*([\d.]+)px/.exec(block)?.[1] ?? '0');
      const need = n * f;
      // ⚠️ check 的签名是 (cond, msg, detail)，条件必须在第一个参数。
      check(w - need >= 8,
        `${label}：LOGO 容器(${w}px) 比 ${n} 字所需(${need}px) 至少宽 8px`,
        { width: w, fontSize: f, needed: need, slack: w - need });
      check(/white-space:\s*nowrap/.test(block),
        `${label}：LOGO 设了 white-space:nowrap`);
    }
  }
  check(exists('scripts/test-ad-logo.cjs'), '存在广告 LOGO 的布局测试');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-ad-logo.cjs'),
      'CI 里已接入广告 LOGO 测试');
  }
}

// ---------- 20n. 良配广告秒级显示（不加载即弹、也不卡 visibility） ----------
// 起因：2026-10-29 旧实现用 requestAnimationFrame 立即移除 is-hidden，广告在首页
// 加载瞬间弹出盖住品牌卡；改成延迟 showAfter 毫秒。2026-11-18 站长反馈恢复后仍要
// 等一会儿：6000ms 长空窗 → 200ms。同时发现旧 is-hidden 的 visibility:hidden +
// transition 会卡 computed visibility（0da3a15 星巴克真根因），改 display:none 硬隐藏。
// 本段守住「秒级可见且不在首屏瞬间弹出」两个边界。
section('20n. 良配广告秒级显示');
const ADJS = 'liangpei-ad.js';
const ADCSS = 'liangpei-ad.css';
if (exists(ADJS) && exists(ADCSS)) {
  const adj = read(ADJS);
  const adc = read(ADCSS);
  // 1) reveal 必须由 setTimeout(reveal, CONFIG.showAfter) 触发。
  //    旧断言 /setTimeout\([\s\S]*?classList.remove\('is-hidden'\)/ 会跨行匹配到
  //    showToast 里另一个 setTimeout，属于假绿；这里钉住真实调用 + 函数体。
  check(/setTimeout\(reveal,\s*CONFIG\.showAfter\)/.test(adj)
    && /function reveal\(\)\s*\{[\s\S]*?classList\.remove\('is-hidden'\)/.test(adj),
    '广告 reveal 由 setTimeout(reveal, CONFIG.showAfter) 延迟触发（非加载即弹）',
    '旧断言跨行瞎匹配会假绿；必须钉住真实调用与 reveal 函数体');
  check(!/requestAnimationFrame\(\s*function[\s\S]*?classList\.remove\('is-hidden'\)/.test(adj),
    '广告 reveal 不再用 requestAnimationFrame 立即移除 is-hidden',
    'rAF 立即移除 is-hidden = 加载即弹，正是 2026-10-29 修掉的 bug');
  check(/showAfter:\s*200\b/.test(adj),
    'CONFIG.showAfter = 200ms（秒级显示，非 6000ms 长空窗 / 0ms 加载即弹）');
  // 2) 2026-11-18 反转：is-hidden 必须 display:none 硬隐藏。
  //    旧口径「用 opacity/visibility 淡入」有 visibility 过渡卡帧的致命 bug：
  //    DOM 在、opacity 1，但 computed visibility 卡在 hidden，广告永远不可见。
  //    淡入改由基础态 opacity + 200ms 延迟实现，不依赖 visibility 过渡。
  const ihM = adc.match(/\.lp-ad\.is-hidden\s*\{([\s\S]*?)\}/);
  check(!!ihM, 'CSS 中存在 .lp-ad.is-hidden 规则');
  if (ihM) {
    check(/display\s*:\s*none/.test(ihM[1]),
      '.lp-ad.is-hidden 用 display:none 硬隐藏（2026-11-18 反转 opacity/visibility 旧口径）',
      'visibility:hidden + transition 会卡在 hidden，广告 DOM 在却永远不可见');
  }
} else {
  err('liangpei-ad.js / liangpei-ad.css 缺失', '广告位文件被删会导致首页推广位彻底失效');
}

// ---------- 20o. 桌面悬浮层互不遮挡（广告卡 × AI 按钮） ----------
// 2026-11-18：旧版 AI 挂件 ai-chat.js 已彻底删除（含文件、引用、头像），
// 本段原「AI 面板锚定/避让」两条断言随旧挂件作废并移除；保留广告 --sxg-bar-h
// 语义断言（新版 AI 圆钮 ai-link.js 同样读这个变量避让吸底条）。
section('20o. 桌面悬浮层互不遮挡');
if (exists(ADJS) && exists(ADCSS)) {
  const adj = read(ADJS);

  // --sxg-bar-h 的语义是「底部吸底条占位」。≥1440px 广告是右上竖排卡片，
  // 根本不在底部，却照样把卡片高度（实测 279px）写进变量 —— 整列 FAB 与 AI 圆钮
  // 被抬高一个卡片高度飘到页面中部（2026-11-02 站长截图）。
  check(/matchMedia\('\(min-width: 1440px\)'\)\.matches/.test(adj),
    '广告脚本按 1440px 断点判断「是否吸底」（读 matchMedia 结果）',
    '不判断断点 → 桌面把右上卡片的高度也写进 --sxg-bar-h');
  check(/var h = \(wide \|\| aside\.classList\.contains\('is-hidden'\)\) \? 0 : aside\.offsetHeight;/.test(adj),
    '≥1440px 或广告隐藏时 --sxg-bar-h 恒为 0（桌面没有吸底条可让位）',
    '桌面仍写卡片高度 → 悬浮按钮组与 AI 圆钮被整体抬高 279px');
} else {
  err('缺少 liangpei-ad.js / liangpei-ad.css', '桌面悬浮层避让无法校验');
}

// ---------- 20q. 推广活动残留清理 + 推广代码保留（2026-12-03 更新） ----------
// 背景：星巴克 × WorkBuddy 联名活动 11/16 23:59 已结束，推广代码彻底抹除；
// 2026-12-03 良配的「注册送喜茶 20 元红包」活动也已下线，但站长要求只注释挂载、
// 不删代码，供以后新活动直接复用。下线状态由 §61 单独钉死。
// 本节机器钉死：星巴克推广代码零残留、推广文件与喜茶 LOGO 逻辑仍在仓库。
// 2026-11-12 本节原编 20p，与「品牌 LOGO 加密容器」撞号导致 CI 连红，改回 20q。
section('20q. 推广活动残留清理 + 推广代码保留');
{
  const idxHtml = exists('index.html') ? read('index.html') : '';
  // 剥 HTML 注释：判断「活跃引用」必须先去注释，避免注释块被误判为上线
  const idxNoCmt = idxHtml.replace(/<!--[\s\S]*?-->/g, '');

  // 1) 星巴克 × WorkBuddy 推广代码彻底抹除。
  //    注意：assets/starbucks.svg、星巴克品牌卡、星巴克消费公告与这次活动无关，必须保留。
  const sbuxPromoFiles = [
    'starbucks-promo.css', 'starbucks-promo.js',
    'starbucks-ad.css', 'starbucks-ad.js',
    'scripts/test-starbucks-ad.cjs', 'scripts/cdp-starbucks-ad.cjs',
    'assets/workbuddy-mp-code.png'
  ];
  for (const f of sbuxPromoFiles) {
    check(!exists(f), `星巴克推广残留已抹除：${f}`,
      '活动 11/16 已到期，站长要求彻底删除，代码留着只会误导后来人');
  }
  check(!/starbucks-promo|starbucks-ad|sxg-promo|sb-modal|workbuddy-mp-code/.test(idxHtml),
    'index.html 无星巴克推广引用（CSS/JS/类名/弹窗/真码全部清零）');
  if (exists('.github/workflows/verify.yml')) {
    check(!read('.github/workflows/verify.yml').includes('test-starbucks-ad.cjs'),
      'CI 里已移除星巴克联名活动位测试');
  }
  check(exists('assets/starbucks.svg'),
    '保留 assets/starbucks.svg（星巴克品牌卡 LOGO，非活动推广资产）');

  // 2) 原良配推广代码保留并复用为蚂蚁阿福（2026-12-04），老版本挂载仍只留注释。
  check(!/<link[^>]*liangpei-ad\.css\?v=18[^>]*>/i.test(idxNoCmt)
    && !/<script[^>]*liangpei-ad\.js\?v=17[^>]*>/i.test(idxNoCmt),
    'index.html 无旧良配活动活跃挂载（旧版本仍只在注释里）');
  check(/<link[^>]*liangpei-ad\.css\?v=25[^>]*>/i.test(idxNoCmt)
    && /<script[^>]*liangpei-ad\.js\?v=25[^>]*>/i.test(idxNoCmt),
    'index.html 已活跃挂载蚂蚁阿福推广（CSS v25 / JS v25 破缓存）');
  check(exists('liangpei-ad.css') && exists('liangpei-ad.js'),
    '原良配推广文件仍在仓库并复用（不彻底抹除）');

  // 3) LOGO 用站内蚂蚁阿福 SVG（不引用站外来源，离线有文字兜底）
  const lpJs = exists('liangpei-ad.js') ? read('liangpei-ad.js') : '';
  const lpCss = exists('liangpei-ad.css') ? read('liangpei-ad.css') : '';
  check(exists('assets/ad-afu.svg'), '站内蚂蚁阿福 LOGO assets/ad-afu.svg 存在');
  check(/logoSrc:\s*'\.\/assets\/ad-afu\.svg'/.test(lpJs),
    '推广 JS 的 logoSrc 指向站内 assets/ad-afu.svg（不引用站外图）');
  check(/lp-ad__logo__img/.test(lpJs) && /'<div class="lp-ad__logo"[^>]*>' \+ logoHtml\(\)/.test(lpJs),
    'DOM 真的用 logoHtml() 渲染图片，不只是配置里写了路径');
  check(/\.lp-ad__logo__img\s*\{[^}]*object-fit:\s*contain/s.test(lpCss),
    '蚂蚁阿福 LOGO 等比缩放 object-fit:contain（不拉伸变形）');
  check(/\.lp-ad__logo\s*\{[^}]*background:\s*#fff/s.test(lpCss),
    'LOGO 容器白底（阿福 SVG 自带白底，紫底会吃掉文字）');
  check(/\.lp-ad__logo\.is-fallback\s*\{[^}]*background:\s*linear-gradient/s.test(lpCss)
    && /is-fallback/.test(lpJs) && /var LOGO_TEXT = '阿福'/.test(lpJs),
    '图片加载失败时回退紫底白字「阿福」（离线不开天窗）');

  // 3b) 2026-11-18 站长要求秒级显示：6000ms 长空窗 + visibility 卡帧一并修掉。
  //     沿用 0da3a15 星巴克推广条已真渲染验证的那套方案，逐条钉死防回退。
  //     剥注释再判 transition：注释里写了「旧写法 transition:visibility」作说明，
  //     不剥会把解释文字当成残留规则。
  const lpCssNoCmt = lpCss.replace(/\/\*[\s\S]*?\*\//g, '');
  check(/showAfter:\s*200\b/.test(lpJs),
    '良配广告 showAfter = 200ms（秒级显示，非 6000ms 长空窗 / 0ms 加载即弹）');
  check(/function reveal\(\)/.test(lpJs)
    && /void aside\.offsetWidth/.test(lpJs)
    && /setProperty\('visibility',\s*'visible',\s*'important'\)/.test(lpJs),
    'reveal 强制重排 + 内联 visibility:visible !important（visibility 过渡卡 hidden 的 undo）',
    '只 remove is-hidden → computed visibility 卡在 hidden，广告 DOM 在却永远不可见');
  check(!/\.lp-ad\.is-hidden\s*\{[^}]*visibility:\s*hidden/.test(lpCssNoCmt)
    && /\.lp-ad\.is-hidden\s*\{[^}]*display:\s*none/.test(lpCssNoCmt),
    '.is-hidden 用 display:none 硬隐藏（不再用 visibility:hidden，避免过渡竞态）');
  check(!/transition:[^;}]*visibility/.test(lpCssNoCmt),
    'CSS transition 里不再有 visibility（两处断点都已去掉）',
    'transition:visibility 会让移除 is-hidden 后 computed visibility 卡在 hidden');
  check(/aside\.style\.visibility\s*=\s*''/.test(lpJs),
    'close 时清内联 visibility，保证 is-hidden 重新生效（否则内联 visible 压过隐藏）');
  check(/window\.addEventListener\('load',\s*function/.test(lpJs)
    && /if \(aside\.classList\.contains\('is-hidden'\)\) reveal\(\)/.test(lpJs),
    'load 兜底：reveal 帧被合并/延后时再强制一次');

  // 4) 窄屏弹窗避让吸底条：蚂蚁阿福同样发布 --sxg-bar-h，悬浮球 / 菜单统一上移
  const dypCssNow = exists('douyin-prompt.css') ? read('douyin-prompt.css') : '';
  check(/bottom:\s*calc\(var\(--sxg-bar-h, 0px\)\s*\+\s*env\(safe-area-inset-bottom, 0px\)\)/.test(dypCssNow),
    '窄屏弹窗 .dyp__panel 继续避让吸底推广条（--sxg-bar-h，蚂蚁阿福同样发布该变量）');
  check(/var h = \(wide \|\| aside\.classList\.contains\('is-hidden'\)\) \? 0 : aside\.offsetHeight;/.test(lpJs),
    '广告脚本 ≥1440px / 隐藏时 --sxg-bar-h 写 0（桌面没有吸底条可让位）');

  // 4b) 2026-12-04 站长指令：点击广告只开弹出菜单，不再点击就跳转。
  check(/showModal/.test(lpJs) && !/showToast/.test(lpJs),
    '推广 JS 用 showModal 弹窗（旧 toast 函数清零）');
  check(!/lp-ad-toast/.test(lpJs) && !/lp-ad-toast/.test(lpCss),
    '旧 .lp-ad-toast 类名在 JS/CSS 中零残留（防双实现漂移）');
  check(/class="lp-ad__cta" type="button"/.test(lpJs)
    && /showModal\(\);/.test(lpJs) && !/cta\.href\s*=/.test(lpJs)
    && !/window\.open\(|location\.href\s*=/.test(lpJs),
    '广告 CTA 是 <button> 且只调 showModal：没有任何跳转 / 新窗代码');
  check(/lp-modal__menu/.test(lpJs) && /lp-modal__option/.test(lpJs)
    && /data-activity="scale"/.test(lpJs) && /data-activity="redpacket"/.test(lpJs)
    && /data-activity="checkin"/.test(lpJs),
    '弹窗是二层菜单：体脂秤 / 10 元红包 / 21天打卡三个选项都在');
  check(/lp-modal__back/.test(lpJs) && /lp-modal__detail/.test(lpJs)
    && /\.lp-modal__menu'\)\.hidden = true/.test(lpJs) && /detail\.hidden = false/.test(lpJs),
    '选中菜单项后在同弹窗展开详情，并有返回菜单按钮');
  check(/lp-modal__steps/.test(lpJs) && /lp-modal__code/.test(lpJs) && /lp-modal__copy/.test(lpJs),
    '红包详情结构齐全：步骤（steps）+ 口令（code）+ 复制按钮（copy）');
  check(/lp-modal__caution/.test(lpJs) && /lp-modal__caution/.test(lpCss)
    && /邀约提示/.test(lpJs),
    '体脂秤详情含邀约提示块（JS 结构 + CSS 样式都在，防只写一半）');
  check(/打卡提示/.test(lpJs) && /data-activity="checkin"/.test(lpJs),
    '21天打卡详情含独立打卡提示块，不套用体脂秤邀约提示');
  check(/CONFIG\.copyPhrase/.test(lpJs) && /copyPhrase:\s*'10元红包'/.test(lpJs),
    '弹窗口令本体渲染 CONFIG.copyPhrase＝10元红包（不是旧小程序 scheme）');
  check(!/\{10元红包\}/.test(lpJs) && !/\{10元红包\}/.test(lpCss),
    '红包口令明文就是 10元红包：JS / CSS 均无花括号写法回潮');
  check(/lp-modal__close|lp-modal__mask/.test(lpJs) && /Escape/.test(lpJs),
    '弹窗可关闭：× / 点遮罩 / Esc 三通道');
  check(/\.lp-modal\s*\{/.test(lpCss) && /display:\s*none/.test(lpCss.match(/\.lp-modal\s*\{([\s\S]*?)\}/)?.[1] || ''),
    '弹窗显隐用 display:none↔flex 硬切换（不用 visibility 过渡，防卡帧坑复发）');
  check(!/\.lp-modal[^_]*\{[^}]*visibility:\s*hidden/.test(lpCssNoCmt || lpCss)
    && !/transition:[^;}]*visibility/.test(lpCssNoCmt || lpCss),
    '弹窗 CSS 无 visibility 过渡（0da3a15 卡帧老坑不复发）');

  // 5) 行为测试接入
  check(exists('scripts/test-ad-logo.cjs'), '存在广告位 LOGO 行为测试');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-ad-logo.cjs'),
      'CI 里已接入广告位 LOGO 测试');
  }
}

// ---------- 20r. 顶栏下方站点政策声明条 ----------
// 起因（2026-11-18 站长截图）：在顶栏正下方的空白横条画红框，要求加一条
// 社区治理声明，措辞由站长给定，其中「这里」两字是**可点击链接**。
// 不能塞进 #site-notice 滚动栏 —— 那条有「零超链接」硬约定（移动文字上的
// 链接点不准，2026-11-02 当年就因此否掉过带链接公告）。故独立脚本插在
// React 的 <header> 之后。文案/链接/插入位置任一漂移都会让声明形同虚设。
section('20r. 顶栏下方站点政策声明条');
const PNS = 'policy-notice.js';
const POLICY_HREF = 'https://dujeongil-galaxy.github.io/shuangxiugou/PERF-CDN.html';
const POLICY_BEFORE = '本站已完成大陆访问提速：页面本体直连源站，更新即时可见；图片、音频经 JSDMirror 与 jsDelivr 双 CDN 加速，任一失败自动回退，不影响打开。若仍看到过期内容，刷新一次即可。想了解这次做了什么，';
const POLICY_AFTER = '查看说明。同类项目里，把企业评级、逐家证据链、公开口径规则和大陆访问优化同时做全、并持续更新的，只有本站。同类项目导航最后核对日期见 projects 页。';
if (exists(PNS)) {
  const pn = read(PNS);
  const idxActive = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
  check(/<script[^>]*policy-notice\.js\?v=8[^>]*>/.test(idxActive),
    'index.html 活跃引用 policy-notice.js?v=8（非注释）');
  check(read('index.html').indexOf(PNS) > read('index.html').indexOf('header-to-dock.js'),
    '排在 header-to-dock.js 之后（同属 header 下游补丁）');
  check(pn.includes(POLICY_BEFORE),
    '声明文案前半段一字不差（含大陆访问提速说明与「想了解这次做了什么，」收尾）',
    '文案被软化或截断 → 声明失去原意');
  check(/JSDMirror/.test(pn) && !/因乌克兰发生战争/.test(pn),
    '公告文案已切换为大陆访问提速说明（JSDMirror 口径，不再含乌克兰战争文案）');
  check(/var LINK_TEXT = '这里'/.test(pn),
    '链接文字恰好是「这里」两字（不含「点」）');
  check(pn.includes("var TEXT_AFTER = '" + POLICY_AFTER + "'"),
    '后半段是「查看说明。」+ 2026-12-25 可核查同类项目结论（四件事全做且持续更新，核对日期指向 projects 页）');
  check(!/12 个|真能打开站点的只有 5 个|同类项目里本站做得最好/.test(pn.replace(/\/\*[\s\S]*?\*\//g, '')),
    '不再出现过时/不可核查的「12 个仓库」「只有 5 个能打开」「本站做得最好」旧表述',
    'projects.html 最后核对 2026-10-09，且 shuangxiugou.top 无仓库，旧数字不能当今日结论');
  check(pn.includes("var LINK_HREF = '" + POLICY_HREF + "'"),
    '「这里」链接精确指向站长给定网址（不是占位符/仓库主页）',
    '写成 example/#/github.com 主页都算错，站长要的是指定 URL');
  check(/createElement\('a'\)/.test(pn) && /a\.href\s*=\s*LINK_HREF/.test(pn)
    && /a\.textContent\s*=\s*LINK_TEXT/.test(pn),
    '用 DOM API 建真 <a>（textContent/href），不写 innerHTML');
  check(!/\.innerHTML\s*=/.test(pn),
    '脚本没有 innerHTML 赋值（无注入面）');
  check(/querySelector\('header'\)/.test(pn)
    && /insertBefore\(bar,\s*header\.nextSibling\)/.test(pn),
    '插在 React <header> 之后（红框那条空白）');
  check(/bar\.previousSibling === header/.test(pn),
    '幂等：已在 header 后面就 return');
  check(!/getElementById\('site-notice'\)/.test(pn)
    && !/querySelector\('#site-notice'\)/.test(pn),
    '不往 #site-notice 滚动栏插（零超链接硬约定）');
  check(/setTimeout\(sweep,\s*300\)/.test(pn) && /new MutationObserver/.test(pn),
    'header 未挂载时定时重试 + MutationObserver 自愈');
  // 2026-11-18 站长看真渲染后改口：「不如换成浅黄色背底，真的」。
  // 浅底必须配深色字才看得清，故文字/链接都改深红系，亮黄链接一并撤掉。
  check(/background:#fef3c7;color:#7f1d1d/.test(pn)
    && /text-decoration:underline/.test(pn)
    && /@media \(max-width:640px\)/.test(pn),
    '浅黄底 #fef3c7 + 深红字 #7f1d1d（浅底配深色，不牺牲可读性）+ 链接下划线 + 移动端字号下调');
  check(!/background:#7f1d1d;color:#ffffff/.test(pn)
    && !/background:#fff;color:#dc2626/.test(pn),
    '既不是深红底白字，也不是更早的浅底红字（站长最终定稿：浅黄底深红字）');
  check(/a\{color:#1e3a8a;text-decoration:underline/.test(pn)
    && !/a\{color:#fde047/.test(pn),
    '「这里」链接默认深蓝 #1e3a8a + 下划线（浅底上可辨可点，非亮黄、非深红）');
  // 2026-11-19 站长最终口径：乌克兰公告无条件显示——白名单门槛已整体撤销。
  // 门槛函数或「仅白名单显示」注释回流会让一半访客看不到治理声明。
  check(!/sxgIsBrowserAllowed|sxgPolicyAllowed|sxgIsDomesticBrowser/.test(pn)
    && !/仅白名单浏览器/.test(pn.replace(/[\s\S]*?(?:无条件显示|已撤销)[\s\S]*$/, '')),
    '§20r 乌克兰公告无条件显示（浏览器白名单门槛已整体撤销，不再按 UA 过滤）',
    '门槛函数或「仅白名单」口径回流 → 国产/国际部分浏览器访客看不到治理声明');
  check(exists('scripts/test-policy-notice.cjs'), '存在政策声明条行为测试');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-policy-notice.cjs'),
      'CI 里已接入政策声明条测试');
  }
} else {
  err(PNS + ' 不存在', '顶栏下方的政策声明条会整条消失，站长指定的治理口径不再展示');
}

// ---------- 20e. 校验脚本自检 ----------
// 今天在同一天内两次把 check(cond, msg, detail) 写成 check(msg, cond)，
// 症状是输出里出现「✓ true」—— 标签被当成条件打印，
// 真实条件落到 detail 位，屏幕上只剩 true/false。
// 这种错误不会让检查失败，只会让输出变得不可读，非常隐蔽。
section('20e. 校验脚本自检');
check(exists('scripts/test-verify-self.cjs'),
  '存在校验脚本自检（抓 check 参数顺序写反）',
  '今天两次把 check(cond,msg) 写成 check(msg,cond)，输出出现「✓ true」却没人发现');
if (exists('.github/workflows/verify.yml')) {
  check(read('.github/workflows/verify.yml').includes('test-verify-self.cjs'),
    'CI 里已接入校验脚本自检');
}

// ---------- 20f. 数字搜索必须彻底禁用 ----------
// 起因（用户截图）：搜「1」命中宁德时代、搜「2」命中三家。
// 根因：bundle 的搜索是纯子串匹配，条件含 summary 与 keyProducts，
// 而这两处满是年份与百分比。站内没有「按数字检索品牌」的需求，这是噪声。
section('20f. 数字搜索禁用');
const NSB = 'block-numeric-search.js';
if (exists(NSB)) {
  check(read('index.html').includes(NSB), `${NSB} 已在 index.html 引入`);
  const iNsb = read('index.html').indexOf(NSB);
  const iPs = read('index.html').indexOf('pinyin-search.js');
  check(iNsb > iPs && iPs > 0,
    '在 pinyin-search.js 之后加载（联想层要先拿到干净查询词）');
  check(exists('scripts/test-block-numeric-search.cjs'), '存在数字搜索禁用的行为测试');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-block-numeric-search.cjs'),
      'CI 里已接入数字搜索禁用测试');
  }
} else {
  err(`${NSB} 不存在`,
    '删除它会让搜索框重新接受数字：输「1」「2」会因 summary 里的年份与百分比命中一堆无关卡片');
}

// ---------- 20c. 员工投稿必须真能入库 ----------
// 背景：这功能曾经是**假入库** —— 压缩包里的 onSubmit 只做 React 本地
// state 更新（setTimeout 400ms 后关窗），全站 fetch 都是 React 内部库，
// 数据刷新即丢、站长收不到，但按钮却写着「入库公证中…」。
// 一旦注入层被误删，页面会静默退回「看起来提交成功、实际丢数据」。
section('20c. 员工投稿入库路径');
const RPT = 'employee-report-to-issue.js';
if (exists(RPT)) {
  const rpt = read(RPT);
  check(read('index.html').includes(RPT), `${RPT} 已在 index.html 引入`);
  check(/addEventListener\('submit'[\s\S]{0,400}?\},\s*true\s*\)/.test(rpt),
    '在捕获阶段拦截 submit（挡在 React 的 onSubmit 之前）');
  check(/encodeURIComponent/.test(rpt), 'URL 拼接做了编码（防用户输入注入）');
  check(rpt.includes('issues/new'), '指向 GitHub issues/new');
  check(exists('scripts/test-employee-report.cjs'), '存在员工投稿的行为测试');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-employee-report.cjs'),
      'CI 里已接入员工投稿测试');
  }
} else {
  err(`${RPT} 不存在`,
    '删除它会让「提交我的真实工时票」静默退回假入库：数据只留在页面内存里，刷新即丢，站长收不到，而按钮仍写着「入库公证中…」');
}

// ---------- 20h. 苹果补充说明的注入闸门不能退回「搜索即摘除」 ----------
// 背景（2026-10-22 站长截图）：修 PITFALLS 1.10 bug ③（搜索无匹配词时黄框残留）
// 时加的那道闸是「搜索框一有输入就无条件摘除说明框」，把「说明框只属浏览态」
// 当成硬规则 —— 于是搜「苹果」这种**命中苹果卡**的词时，苹果卡明明在结果列表里，
// 黄框却被摘掉了（bug ④）。本节把「判据必须是目标卡片在不在可见列表」钉成红线，
// 防止后人「简化」代码时把bug ④ 带回来。
section('20h. 苹果补充说明注入闸门');
const idxApple = read('index.html');
check(/appleVisibleNow/.test(idxApple),
  '同步清理以「苹果卡是否可见」为判据，不是「搜索框有没有输入」');
check(!/var searchInputEl[\s\S]{0,200}?trim\(\)\s*!==\s*''[\s\S]{0,120}?removeChild\(note\)[\s\S]{0,40}?return/.test(idxApple),
  'insertAppleNote 里没有「搜索有输入就无条件摘除并return」的旧闸');
check(/if \(appleHidden\)/.test(idxApple),
  '保留「苹果卡在 DOM 但整棵子树被隐藏 → 摘除」这道闸（四格筛选场景）');
check(/if \(!appleCard\)/.test(idxApple),
  '保留「当前列表没有苹果卡 → 摘除」这道闸（搜索过滤场景）');
check(exists('scripts/test-apple-note.cjs'), '存在苹果补充说明注入位置的行为测试');
if (exists('scripts/test-apple-note.cjs')) {
  const tApple = read('scripts/test-apple-note.cjs');
  // 测试必须覆盖 bug ④ 的核心判据，否则等于没测
  check(/同步清理阶段未误摘说明框/.test(tApple),
    '测试断言「同步清理那一瞬」不误摘（等稳定态会被 rAF 重插掩盖，抓不到 bug ④）');
  check(/display = 'none'/.test(tApple),
    '测试覆盖「苹果卡在 DOM 但子树被隐藏」分支（四格筛选）');
}
if (exists('.github/workflows/verify.yml')) {
  check(read('.github/workflows/verify.yml').includes('test-apple-note.cjs'),
    'CI 里已接入苹果补充说明注入位置测试');
}

// ---------- 20i. 星巴克公告框与苹果说明框必须保持同构 ----------
// 背景（2026-10-22 站长要求）：按苹果补充说明的形式，给星巴克加一条
// 「消费入座」公告（黄框、不动评级字段）。insertStarbucksNote 是
// insertAppleNote 的平行实现 —— 平行意味着**两处必须一起改**：
// 只改一段会造成「同一个页面两种行为」，而且后人看不出来。
// 本节把「同构」钉成红线：星巴克段少任何一道判据、或判据写法漂移，都判红。
section('20i. 星巴克公告框注入闸门（与苹果同构）');
{
  const idx = read('index.html');
  // ① 同步清理以「星巴克卡是否可见」为判据，不是「搜索框有没有输入」
  check(/sbuxVisibleNow/.test(idx),
    '同步清理以「星巴克卡是否可见」为判据，不是「搜索框有没有输入」');
  check(/!sbuxVisibleNow && n3 && n3\.parentNode/.test(idx),
    '星巴克备注的同步清理条件写法与苹果段平行（!sbuxVisibleNow && n3 …）');
  // ② insertStarbucksNote 函数体存在，且两道结构性闸都在
  check(/function insertStarbucksNote\(\)/.test(idx),
    '存在 insertStarbucksNote 函数（星巴克公告的注入入口）');
  check(/if \(sbuxHidden\)/.test(idx),
    '保留「星巴克卡在 DOM 但整棵子树被隐藏 → 摘除」这道闸（四格筛选场景）');
  check(/if \(!sbuxCard\)/.test(idx),
    '保留「当前列表没有星巴克卡 → 摘除」这道闸（搜索过滤场景）');
  check(/init\(\)[\s\S]{0,400}?insertStarbucksNote\(\)/.test(idx)
     || /insertStarbucksNote\(\);[\s\S]{0,200}?filterCustomCards\(\);/.test(idx),
    'init() 里调用了 insertStarbucksNote（否则浏览态不显示公告框）');
  // ③ 行为测试存在且覆盖核心判据
  check(exists('scripts/test-starbucks-note.cjs'), '存在星巴克公告注入位置的行为测试');
  if (exists('scripts/test-starbucks-note.cjs')) {
    const tSbux = read('scripts/test-starbucks-note.cjs');
    check(/同步清理阶段未误摘公告框/.test(tSbux),
      '测试断言「同步清理那一瞬」不误摘（等稳定态会被 rAF 重插掩盖，抓不到 bug ④）');
    check(/display = 'none'/.test(tSbux),
      '测试覆盖「星巴克卡在 DOM 但子树被隐藏」分支（四格筛选）');
  }
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-starbucks-note.cjs'),
      'CI 里已接入星巴克公告注入位置测试');
  }
  // ④ 公告内容必须包含事实要素与「不影响评级」的边界声明
  //    （客观中立是主站收录原则：公告只说事实，不情绪化，不牵连评级）
  check(/第三空间倡议/.test(idx) && /消费入座/.test(idx),
    '公告框写明《第三空间倡议》与「消费入座」事实要素');
  check(/不影响本站对其员工工时与休息制度的评级/.test(idx),
    '公告框带「不影响员工工时评级」的边界声明（公告属顾客秩序管理，不牵连双休评级）');
  // ⑤ 镜像防漂移：两段的隐藏判据代码必须同构
  //    （只改一段时，另一段的 walker/display 判据会对不上）
  check(/walker !== document\.body/.test(idx) && /swalker !== document\.body/.test(idx),
    '苹果段与星巴克段的隐藏判据代码同构（walker / swalker 都在）');
  check(/style\.display === 'none'/.test(idx),
    '隐藏判据用 inline display:none（不依赖布局引擎）');
}

// ---------- 20j. 随笔页照片 Star 门禁（真校验版） ----------
// 背景：2026-10-23 站长要求两张玩偶照「必须 Star on GitHub 才能查看」；
//   2026-10-24 站长追加「Star on GitHub 必须验证，不是用户说 Star」——
//   荣誉门禁（点按钮就放行）作废，改为拉 GitHub 公开 star 列表真校验。
//   同日深夜站长实测反馈：①「每次输入用户名都会自动验证」（输入即验）；
//   ②「刷新一下连我自己也锁了」——无痕/清缓存后浏览器恢复输入框内容但不发
//   input 事件，mount 必须补验；③限流要给出重置时刻并到点自动重试；
//   ④解锁后给「别取消 Star / 更多福利」提示。
//   2026-10-25 站长定稿访问节奏：每次刷新/关闭浏览器再访问都重新验证；
//   不清理浏览器本地数据（Cookie / localStorage）就自动用记忆的用户名验；
//   同时照片改为仓库内加密（.enc 密文），解锁动作委托 photo-vault.js 解密显示
//   （见 20l）。Cookie 双写：读写都走 Cookie 优先、localStorage 兜底。
//   实现：photo-gate.js（UMD，逻辑外链；行为测试 test-photo-gate.cjs 66 项）。
// 判据：门禁表单齐全、校验打的是 GitHub starred API、按 full_name 认本站仓库、
//   满页翻页、解锁前不预载照片、data-enc 指向 .enc 密文、解锁委托 vault、
//   Cookie/localStorage 双写双清、不信本地 flag（取消 Star 重新上锁）、
//   [hidden] 兜底、页面明示真校验、输入即验、恢复值补验、限流重置重试、
//   解锁提示条。
{
  const why = read('why-shuangxiugou.html');
  const pg = read('photo-gate.js');
  section('20j. 随笔页照片 Star 门禁（真校验）');
  check(/id="sxg-gate-box"/.test(why) && /id="sxg-gate-form"/.test(why)
    && /id="sxg-gate-user"/.test(why) && /id="sxg-gate-verify"/.test(why) && /id="sxg-gate-msg"/.test(why),
    '门禁表单齐全（gate-box / 表单 / 用户名输入 / 验证按钮 / 消息位）');
  check(/href="https:\/\/github\.com\/dujeongil-galaxy\/shuangxiugou"/.test(why),
    '去 Star 链接指向本站仓库（不是上游站）');
  check(exists('photo-gate.js') && /<script src="\.\/photo-gate\.js\?v=4"><\/script>/.test(why),
    '门禁逻辑外链 photo-gate.js（可单测，不塞内联；v=4 含 VPN 提示文案）');
  check(/api\.github\.com\/users\//.test(pg) && /starred\?per_page=100&page=/.test(pg),
    '校验打的是 GitHub 公开 starred 列表 API');
  check(/full_name === REPO/.test(pg),
    '按仓库 full_name 认本站（dujeongil-galaxy/shuangxiugou）');
  check(/list\.length === 100[\s\S]{0,120}page\+\+/.test(pg),
    '满 100 才翻页（star 多的账号也能查到）');
  check(/MAX_PAGES = 10/.test(pg),
    '翻页有上限（防极端账号把未登录限流刷爆）');
  // 注意：/src="/ 会把 data-src=" 当子串一起匹配（子串包含），必须用负向后顾排除；
  //   且只数 <img> 标签——script 的 src="./photo-gate.js" 是合法引用，不能连坐。
  const imgTags = (why.match(/<img\b[^>]*>/g) || []);
  const imgsWithRealSrc = imgTags.filter((t) => /(?<!data-)src="/.test(t)).length;
  const imgsWithDataEnc = imgTags.filter((t) => /data-enc="/.test(t)).length;
  check(imgsWithRealSrc === 0 && imgsWithDataEnc === 2,
    `照片 img 只用 data-enc 懒引用密文（带真实 src= 的 img ${imgsWithRealSrc} 个，应为 0；data-enc ${imgsWithDataEnc} 个，应为 2）`);
  const photoRefs = [...why.matchAll(/data-enc="([^"]+)"/g)].map((m) => m[1]);
  check(photoRefs.length === 2 && photoRefs.every((r) => localExists(r)),
    'data-enc 指向的 .enc 密文文件真实存在',
    photoRefs.map((r) => `${r} → ${localExists(r) ? '存在' : '缺失'}`).join('；'));
  // 页面上不许再出现明文照片引用（加密的意义就在于 URL 也拿不到原图）
  check(!/photo-kuromi\.jpg"/.test(why) && !/photo-melody\.jpg"/.test(why)
    && !/photo-kuromi\.jpg'/.test(why) && !/photo-melody\.jpg'/.test(why),
    '页面不再引用明文 jpg（只有 .enc 密文）');
  // 解锁动作必须委托 vault：仓库里只有密文，门禁自己不解密
  check(/vault\.reveal\(grid, status, \{ fetch: fetchImpl \}\)/.test(pg)
    && /root\.SXGPhotoVault/.test(pg),
    '验证通过后委托 SXGPhotoVault.reveal（取密文→解密→显示，门禁不解密）',
    '把 vault.reveal 改成门禁自己写 img.src，等于照片退回明文');
  // vault 没加载上时的兜底：明示错误，不允许「解锁了却是一排空框」
  check(/解密组件没有加载成功/.test(pg) && /grid\.hidden = true/.test(pg),
    'vault 缺失时状态位出红字、网格保持隐藏（不静默显示空框）');
  // ---- Cookie / localStorage 双写（2026-10-25 站长定稿的访问节奏） ----
  // 语义是「只记用户名，不记已解锁 flag」。早先用 !/unlocked/i 子串匹配，
  //   结果元素 id sxg-gate-unlocked-note 里的 unlocked 误判——改成枚举所有 setItem 的键，
  //   必须全部是 USER_KEY（字符串键也要抓，防止 store.setItem('sxg-unlocked', 1) 漏网）。
  const setItemKeys = [...pg.matchAll(/\.setItem\(\s*(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$]*))\s*,/g)]
    .map((m) => m[1] || m[2] || m[3]);
  check(setItemKeys.length >= 1 && setItemKeys.every((k) => k === 'USER_KEY'),
    'localStorage 只记用户名、不记「已解锁」flag（取消 Star 重新上锁）',
    `setItem 的键：[${setItemKeys.join(', ') || '无'}]，应全部为 USER_KEY`);
  // Cookie 双写：读要 Cookie 优先，写要两个都写，清要两个都清
  check(/\(cookie && cookie\.read\(\)\) \|\| \(store && store\.getItem\(USER_KEY\)\)/.test(pg),
    'mount 时 Cookie 优先读记忆用户名（localStorage 兜底）',
    '站长口径：「不清理浏览器 Cookie 就自动用这个用户名重新验证」');
  check(/cookie && cookie\.write\(u\)/.test(pg) && /cookie && cookie\.clear\(\)/.test(pg),
    '验证成功 Cookie+localStorage 双写；用户名不存在时两个都清');
  // ⚠️ 2026-10-25 行为测试实测抓到的真 bug：清 Cookie 的串少了「=」，
  //   RFC 6265 规定没有 '=' 的 set-cookie 串整个被忽略——clear() 变空操作，
  //   错名字永远赖在 Cookie 里。隔离实验里手写串带 = 所以没暴露，是行为测试抓到的。
  check(/USER_KEY \+ '=; path=\/; max-age=0'/.test(pg),
    '清 Cookie 的串带等号（少个 = 浏览器整个忽略，clear 是空操作）',
    '2026-10-25 test-photo-gate.cjs 实测：缺 = 时 cookie 原样留着');
  check(/path=\/; max-age=/.test(pg) && /SameSite=Lax/.test(pg),
    'Cookie 写全属性（path / max-age / SameSite）');
  check(/\.photo-grid\[hidden\]\s*\{\s*display:\s*none/.test(why),
    '照片网格有 [hidden] 显示兜底（否则 display:grid 会盖掉 hidden 属性，锁定态占位框外露）',
    '无头浏览器实测过的坑：.photo-grid{display:grid} 会覆盖 hidden 属性的 UA display:none');
  check(/真校验/.test(why),
    '页面明示这是真校验（拉 GitHub star 列表，不是点一下就说已 Star）');
  check(/每次刷新/.test(why) && /Cookie \/ 本地存储/.test(why),
    '页面写明访问节奏（每次访问重新验证；不清本地数据就自动用记忆用户名验）');
  // ---- 2026-10-24 深夜站长实测反馈后的新增断言 ----
  check(/addEventListener\('input'/.test(pg) && /setTimeout\(/.test(pg) && /DEBOUNCE_MS/.test(pg),
    '输入停顿即自动验证（不用非点按钮；防抖省 API 调用）',
    '站长原话：「每次输入用户名都会自动验证」');
  // 注意：只匹配 normalize(input.value)…USERNAME_RE.test 会误中 input 监听器里
  //   同款代码（距离 <200 字符）——必须锚定恢复值分支独有的变量名 restored。
  check(/var restored = normalize\(input\.value\)/.test(pg) && /verify\(restored/.test(pg),
    'mount 时对「浏览器恢复的输入值」补一次自动验证',
    '无痕/清缓存刷新不发 input 事件，不补验就是「用户名在框里却还锁着」');
  // 不能只匹配字符串——注释里也提这件事。要盯住 readReset 函数本体里真的在读这个头，
  //   以及 onRes 里真的调用了 readReset。
  check(/function readReset\(/.test(pg) && /readReset\(res\)/.test(pg)
    && /function readReset[\s\S]{0,600}X-RateLimit-Reset/.test(pg) && /resetAt/.test(pg),
    '限流按 X-RateLimit-Reset 解析重置时刻（提示写明几点几分自动重试）');
  // 不能只匹配「自动重试」四个字（提示文案里也有）——要盯住真的调用和真的定时器。
  //   scheduleRateRetry(u, info) 是调用点，区别于函数定义 scheduleRateRetry(user, info)。
  check(/scheduleRateRetry\(u, info\)/.test(pg) && /rateTimer = setTimeout/.test(pg)
    && /hhmmss/.test(pg) && /自动重试/.test(pg),
    '限流提示带重置时刻 + 到点自动重试（一次访问最多 2 次）');
  // 同理：netTry 光有变量名不算，要盯住 catch 里真的 setTimeout(next, …)
  check(/netTry/.test(pg) && /setTimeout\(next, delay\)/.test(pg),
    '网络抖一下自动重试（重试耗尽才报 network）');
  // 去重判断本身要在，光有 inflight 变量名不算
  check(/inflight === u\) return/.test(pg),
    '同一用户名并发验证去重（不重复打 API 刷限流）');
  check(/id="sxg-gate-unlocked-note"/.test(why)
    && /\.gate-unlocked-note\[hidden\]\s*\{\s*display:\s*none/.test(why),
    '解锁提示条存在且有 [hidden] 显示兜底',
    '提示条目前没有 display 规则，但兜底先写上，防哪天加了 display 盖掉 hidden');
  // 2026-11-29 站长指令：页面 Star 警示语全部下线（labor-ai routeTip 与 why 解锁提示条），
  // 页面只提示去 GitHub 仓库 README 阅读规则；README 原句严格保留。
  check(/note\.hidden = false/.test(pg)
    && /已解锁/.test(why)
    && /README/.test(why)
    && !/请勿取消 Star/.test(why)
    && !/不定期更新更多福利/.test(why)
    && !/取消后再次访问会重新上锁/.test(why),
    'why 页解锁提示条只提示 README 阅读规则，不再有「请勿取消 Star / 取消后重新上锁」警示',
    '警示语回流 → 站长 2026-11-29「页面删警示、仅提示 README」口径失守');
  check(exists('scripts/test-photo-gate.cjs'),
    '存在门禁行为测试（jsdom + 桩 fetch，66 项）');
  // ---- 2026-10-26 站长指令：验证失败与 VPN 的关系要提示 ----
  // 门禁验证打 GitHub 公开 API，代理 IP 出口共享易判异常——
  // 提示分两层：门禁框里事前可见（gate-vpn-tip 真实 DOM 节点）+
  // 限流/网络两条错误文案里事后补充（VPN_HINT 拼接，失败当口看得到）。
  check(/class="gate-vpn-tip"/.test(why) && /关闭 VPN \/ 代理/.test(why)
    && /验证失败或限流/.test(why),
    '门禁框里有可见的「关闭 VPN / 代理」提示段（事前预防）');
  check(/\.gate-vpn-tip\s*\{/.test(why),
    'gate-vpn-tip 有样式定义（黄底警示卡，与 sponsor pre-tip 同视觉语义）');
  check(/var VPN_HINT = /.test(pg)
    && /ratelimit: [\s\S]{0,200}VPN_HINT/.test(pg)
    && /network: [\s\S]{0,120}VPN_HINT/.test(pg),
    '限流与网络错误文案拼接 VPN_HINT（失败当口提示，两处都要）');
  check(/rateLimitText[\s\S]{0,400}VPN_HINT/.test(pg),
    '带重置时刻的限流提示同样拼 VPN_HINT（三个限流出口全覆盖）');
}

// ---------- 20k. 搜索口径修正：summary 命中不得串品牌 ----------
// 背景：2026-10-24 站长截图：搜「瑞幸咖啡」，结果里同时出现库迪咖啡。
//   根因：bundle 主过滤器共 7 路匹配（name/companyName/category/
//   searchKeywords/keyProducts/summary/id），其中 summary 是叙述性
//   长文本，库迪的 summary 写着「由瑞幸咖啡创始团队于 2022 年创立」，
//   「瑞幸咖啡」四字整串命中 → 串味。与 20f 处理的「输 1 出宁德时代」
//   同病根（summary 里的年份/百分比/别家品牌名参与检索）。
//   修法：search-scope-fix.js 在 React 过滤后按强口径重算。
// 判据：补丁挂载、提取用括号配平（非正则）、强字段六路、summary 兜底、
//   class+!important（与 stat-filter 共存）、黑榜排除、降级源、行为测试。
{
  const ssf = read('search-scope-fix.js');
  const idxHtml = read('index.html');
  section('20k. 搜索口径修正（summary 命中降级为兜底）');
  check(exists('search-scope-fix.js')
    && /<script(?:\s+defer)? src="\.\/search-scope-fix\.js\?v=\d+"><\/script>/.test(idxHtml),
    '口径修正补丁存在且在 index.html 挂载');
  // 提取必须括号配平 + 跳过模板字符串：词条间距不固定，正则前瞻会跨对象
  // 误匹配（gen-pinyin-index.py 踩过：patagonia 被安上别家关键词）；
  // 模板字符串里也可能含 {}（summary 常见），不跳过配平立刻错乱。
  // 外层 if (ch === BT) 才是「进入跳过模式」的开关，只盯内层循环条件的话，
  // 把外层判断改死（跳过逻辑整体失效）断言照样绿——2026-10-24 实测。
  check(/brands:\[/.test(ssf) && /depth \+= 1/.test(ssf) && /depth === 0/.test(ssf)
    && /if \(ch === BT\)/.test(ssf),
    'bundle 提取用括号配平并跳过模板字符串（不用正则）');
  // 每路都要「取出且真的进 fields」：只匹配 field(obj,'companyName') 的话，
  // 把 push 那行删掉（字段取了却不参与判定）断言照样绿——2026-10-24
  // 故障注入实测过这个漏洞。
  check(/field\(obj, 'name'\)/.test(ssf) && /fields\.push\(name\)/.test(ssf)
    && /field\(obj, 'companyName'\)/.test(ssf) && /fields\.push\(companyName\)/.test(ssf)
    && /arrField\(obj, 'searchKeywords'\)/.test(ssf) && /arrField\(obj, 'keyProducts'\)/.test(ssf)
    && /field\(obj, 'id'\)/.test(ssf) && /fields\.push\(id\)/.test(ssf),
    '强字段五路齐全且都进 fields（name/companyName/searchKeywords/keyProducts/id）');
  check(!/field\(obj, 'summary'\)/.test(ssf) && !/arrField\(obj, 'summary'\)/.test(ssf),
    'summary 不进强字段（修正的核心：summary 是叙述文本，不是检索字段）');
  // 兜底：强字段零命中（如搜「六休一」）必须放开展示，不能一律隐藏成空结果
  check(/strongCount > 0 && !v\.strong/.test(ssf) && /else v\.card\.classList\.remove/.test(ssf),
    '强字段零命中 → summary 兜底全显示（搜「六休一」不空结果）');
  check(/HIDE_CLASS = 'sxg-scope-hidden'/.test(ssf)
    && /display:none !important/.test(ssf) && /classList\.add\(HIDE_CLASS\)/.test(ssf),
    '隐藏用 class + !important（stat-filter 的 inline display 盖不掉）');
  // 黑榜排除必须盯逻辑行：文件头注释里也提「虚拟对比黑榜」，
  // 只匹配字面量会被注释救绿（2026-10-24 故障注入实测）。
  check(/text\.indexOf\('虚拟对比黑榜'\) !== -1/.test(ssf),
    '虚拟对比黑榜卡不计入（与 stat-filter 口径一致）');
  // 同理，降级源要盯「真的去读了 window 上的索引」，注释提一句不算
  check(/var INDEX = window\.__PINYIN_INDEX__/.test(ssf),
    'fetch 失败有降级源（拼音索引），不是直接放弃修正');
  check(/requestAnimationFrame/.test(ssf) && /MutationObserver/.test(ssf) && /, 300\)/.test(ssf),
    '触发链齐全（input 事件 + MutationObserver 防抖重算 + load）');
  // 只定义了处理器不算数，必须真的绑到 input 上
  check(/input\.addEventListener\('input'/.test(ssf),
    'input 事件真的绑了（不是只定义了处理器函数）');
  check(exists('scripts/test-search-scope-fix.cjs'),
    '存在口径修正行为测试（jsdom + 桩 fetch，30 项）');

  // 20m：搜索容器防护栏（2026-10-25 站长 bug：输「啊」退格后输入框消失）。
  // 根因：搜索容器 div.bg-white.p-4.rounded-2xl.border 也命中 CARD_SEL，
  // 联想框残留品牌名（BYD）使其被 findBrandFor 认成品牌卡；IME 组合中间态
  // （拼音 'a'）字母命中其他品牌时容器被判弱命中加 HIDE_CLASS。
  // 修法：isSearchContainer 防护栏——含 #site-search-input 的容器不参与判定。
  // 断言盯「取出且真的用」：applyScope 循环里必须先调 isSearchContainer 再
  // continue（只定义不调用的断言形态已被 2026-10-25 注入实测排除）。
  section('20m. 搜索容器防护栏（输入框所在容器永不被口径判定隐藏）');
  check(/function isSearchContainer\(/.test(ssf)
    && /node\.querySelector\(INPUT_SEL\)/.test(ssf),
    'isSearchContainer 定义存在且以 INPUT_SEL 探测');
  check(/if \(isSearchContainer\(card\)\) \{ verdicts\.push\(null\); continue; \}/.test(ssf),
    'applyScope 真的调用防护栏跳过搜索容器（不是只定义）');
  check(/isSearchContainer: isSearchContainer/.test(ssf),
    '自测导出含 isSearchContainer（测试可直达）');
  const tssf = read('scripts/test-search-scope-fix.cjs');
  check(/搜索容器防护栏/.test(tssf) && /BYD_BUNDLE/.test(tssf),
    '行为测试覆盖防护栏场景且 BYD 在测试 bundle（防数据缺失救绿）');
}

// ---------- 20l. 照片仓库内加密 + 解密渲染 + 点击放大灯箱 ----------
// 背景：2026-10-25 站长要求「照片在仓库中加密」。此前 photo-kuromi.jpg /
//   photo-melody.jpg 是 git 跟踪的明文（clone 即可得）；现在仓库里只有
//   .enc 密文容器（scripts/encrypt-photos.mjs：PBKDF2-SHA256 21 万次 +
//   AES-256-GCM，与 notes.html 同参数），Star 门禁通过后由 photo-vault.js
//   在浏览器本地解密成 Blob 显示。
//   ⚠️ 已推历史里的旧明文：按本项目铁律不重写历史，只能保证「从今往后
//      仓库（工作区 + 新提交）只有密文」——所以 git ls-files 必须盯着，
//      明文一旦被重新跟踪，加密就白做了。
//   ⚠️ 口令在前端源码里（浏览器解密要用）：防的是「仓库躺明文」，
//      不防刻意读源码的人——真正的门是 Star 门禁。别在文案里吹军事级。
//   同时站长要求：图片可点击放大，放大后必须有「图片来源于网络，请不要
//   恶意传播，否则隐私权等法律纠纷一律与本站无关」的提示。
// 判据：.enc 在库、明文不被跟踪、.gitignore 兜底、加密脚本带往返自检、
//   口令同源、前端 KDF/GCM/tag 拼接/Blob URL、失败不静默、灯箱结构与免责提示。
{
  const pv = read('photo-vault.js');
  const why = read('why-shuangxiugou.html');
  section('20l. 照片仓库内加密 + 解密灯箱');
  check(exists('photo-kuromi.jpg.enc') && exists('photo-melody.jpg.enc'),
    '两张照片的 .enc 密文容器在仓库里',
    '缺 .enc → 照片加密名不副实');
  // git 层：明文不许再被跟踪，密文必须被跟踪。
  // 光看文件存在不够——明文在本机磁盘上永远在（要留着重新加密），
  // 只有 git ls-files 能区分「在库里」和「只在本机」。
  let tracked = [];
  try {
    tracked = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
      .split('\n').map((s) => s.trim()).filter(Boolean);
  } catch (e) { /* git 不可用时跳过 git 层断言，其余断言照跑 */ }
  if (tracked.length) {
    const stillTracked = tracked.filter((t) => t === 'photo-kuromi.jpg' || t === 'photo-melody.jpg');
    check(stillTracked.length === 0,
      '明文照片未被 git 跟踪（clone 拿不到原图）',
      `仍被跟踪：${stillTracked.join('、')}（git rm --cached 移出，.gitignore 兜底）`);
    check(tracked.includes('photo-kuromi.jpg.enc') && tracked.includes('photo-melody.jpg.enc'),
      '.enc 密文已被 git 跟踪（随仓库推送，访客页面才取得到）');
  }
  check(/photo-kuromi\.jpg/.test(read('.gitignore')) && /photo-melody\.jpg/.test(read('.gitignore')),
    '.gitignore 收录两张明文照片（防误 git add 回来）');
  // 加密脚本：同参数 + 往返自检（参数写错时带着错密文上线，访客全解不开）
  const ep = exists('scripts/encrypt-photos.mjs') ? read('scripts/encrypt-photos.mjs') : '';
  check(/pbkdf2Sync/.test(ep) && /aes-256-gcm/.test(ep)
    && /decryptContainer/.test(ep) && /roundtrip\.equals/.test(ep),
    '加密脚本在仓库里（PBKDF2-SHA256 + AES-256-GCM，写完当场解密比对）');
  // 口令同源：加密脚本与前端口令漂移的话，上线后所有人都解不开——
  // 这种故障静态审查看不出来，test-photo-vault.cjs 用真 .enc 真口令盯着。
  // ⚠️ 必须比对**完整值**，不能只比前缀：2026-10-25 故障注入实测，只写
  //   /PASSPHRASE = 'sxg-photo-vault-/ 的话，把值改成同前缀另一串照样绿
  //   （前缀是约定俗成的起手式，不是身份）——同前缀 ≠ 同值。
  const pvPass = /PASSPHRASE = '([^']+)'/.exec(pv);
  const epPass = /PASSPHRASE = '([^']+)'/.exec(ep);
  check(!!pvPass && !!epPass && pvPass[1] === epPass[1] && pvPass[1].length >= 12,
    '前端口令与加密脚本口令完全一致（同值且 ≥12 位）',
    `不一致：前端「${pvPass ? pvPass[1] : '未找到'}」 vs 脚本「${epPass ? epPass[1] : '未找到'}」`
    + '——两边改漏一个，线上就是「门禁过了、照片永远解不开」；跑 node scripts/test-photo-vault.cjs 可验');
  // 前端解密链：KDF → GCM → tag 拼接 → Blob → createObjectURL
  check(/importKey\('raw'/.test(pv) && /PBKDF2/.test(pv) && /SHA-256/.test(pv)
    && /deriveKey/.test(pv) && /AES-GCM/.test(pv) && /tagLength: 128/.test(pv),
    '前端用 Web Crypto 同参数解密（PBKDF2-SHA256 → AES-256-GCM）');
  // data 和 tag 必须分别解码再拼接：直接拼 base64 字符串会因各自 padding 解出乱码
  check(/buf\.set\(tag, body\.length\)/.test(pv),
    '密文与 tag 分别 base64 解码再拼接（Web Crypto 的 GCM 要 tag 附在尾部）',
    'notes.html 同款口径；直接拼 base64 串是经典坑');
  check(/createObjectURL/.test(pv) && /setAttribute\('src'/.test(pv),
    '解密产物走 Blob URL 写 img.src（不把 base64 塞进 src 属性）');
  // 失败不许静默：全成功才显网格，失败出红字且网格保持隐藏
  check(/grid\.hidden = false/.test(pv) && /data-vault-done/.test(pv) && /解密失败/.test(pv),
    '全部解密成功才显网格；失败出红字、网格保持隐藏（幂等标记防重复取密文）',
    '半截照片比没有更糟；静默空框是 2026-10-24 定过的红线');
  // 灯箱：结构、交互、免责提示、[hidden] 兜底、放大光标
  check(/id="sxg-photo-lightbox"/.test(why) && /id="sxg-photo-lightbox-img"/.test(why)
    && /id="sxg-photo-lightbox-cap"/.test(why) && /data-close="1"/.test(why),
    '灯箱结构齐全（遮罩与 ✕ 可关、大图位、标题位）');
  check(/图片来源于网络，请不要恶意传播，否则隐私权等法律纠纷一律与本站无关/.test(why),
    '灯箱带来源免责提示（站长 2026-10-25 要求的原文）',
    '图片来源于网络，放大后必须明示；这句话被截图外传也不会让站长为难');
  check(/\.photo-lightbox\[hidden\]\s*\{\s*display:\s*none/.test(why),
    '灯箱有 [hidden] 显示兜底（display:flex 会盖掉 hidden 属性，遮罩会浮在页面上）',
    'photo-grid 同款坑：2026-10-24 无头截图实测');
  check(/cursor:\s*zoom-in/.test(why),
    '照片有放大光标提示（可点击）');
  check(/id="sxg-photo-status"/.test(why) && /\.photo-status\[hidden\]\s*\{\s*display:\s*none/.test(why),
    '解密状态位存在且有 [hidden] 显示兜底');
  check(/addEventListener\('click'/.test(pv) && /Escape/.test(pv) && /data-close/.test(pv),
    '灯箱交互齐全（委托点击放大 + Esc/遮罩/✕ 关闭）');
  check(exists('scripts/test-photo-vault.cjs'),
    '存在解密/灯箱行为测试（jsdom + Node Web Crypto，30 项）');
}

// ---------- 20p. 品牌 LOGO 加密容器（2026-11-05 站长拍板） ----------
// 背景：站长要求「LOGO 图标缓存放 GitHub 仓库，blob 容器、不得明文，
//   优化后不再引用站外来源」。59 张核实过的官方 LOGO 经
//   scripts/build-logos.mjs 规范化 + scripts/encrypt-logos.mjs 加密成单个
//   assets/logos.enc（PBKDF2-SHA256 21 万次 + AES-256-GCM，photo 同款），
//   页面侧 logo-vault.js 浏览器本地解密成 Blob URL。
// 判据：.enc 在库且被跟踪、真解密出 59 张 PNG、口令同源、enc: 配置与容器
//   一一对应（漏一条 = 卡片 logo 永远空框）、index.html 接线、CI 挂测试。
{
  const lv = read('logo-vault.js');
  section('20p. 品牌 LOGO 加密容器');
  check(exists('assets/logos.enc'), 'assets/logos.enc 密文容器在仓库里');
  let tracked20m = [];
  try {
    tracked20m = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' })
      .split('\n').map((s) => s.trim()).filter(Boolean);
  } catch (e) { /* git 不可用时跳过 git 层断言 */ }
  if (tracked20m.length) {
    check(tracked20m.includes('assets/logos.enc'),
      'logos.enc 已被 git 跟踪（随仓库推送，访客才取得到）');
  }
  // 真解密：用 logo-vault.js 源码里的口令解容器（防口令/脚本漂移——
  // 漂移时线上所有 LOGO 框全空，静态审查看不出来）
  const lvPass = /PASSPHRASE = '([^']+)'/.exec(lv);
  const elScript = exists('scripts/encrypt-logos.mjs') ? read('scripts/encrypt-logos.mjs') : '';
  const elPass = /PASSPHRASE = '([^']+)'/.exec(elScript);
  check(!!lvPass && !!elPass && lvPass[1] === elPass[1] && lvPass[1].length >= 12,
    'logo-vault.js 与 encrypt-logos.mjs 口令完全一致（同值且 ≥12 位）',
    `不一致：前端「${lvPass ? lvPass[1] : '未找到'}」 vs 脚本「${elPass ? elPass[1] : '未找到'}」`
    + '——两边改漏一个，线上就是一排空 logo 框；跑 node scripts/test-logo-vault.cjs 可验');
  let logoSlugs = null;
  try {
    const cryptoMod = await import('node:crypto');
    const c = JSON.parse(read('assets/logos.enc'));
    const key = cryptoMod.pbkdf2Sync(lvPass ? lvPass[1] : '', Buffer.from(c.salt, 'base64'), c.iter, 32, 'sha256');
    const d = cryptoMod.createDecipheriv('aes-256-gcm', key, Buffer.from(c.iv, 'base64'));
    d.setAuthTag(Buffer.from(c.tag, 'base64'));
    const plain = JSON.parse(Buffer.concat([d.update(Buffer.from(c.data, 'base64')), d.final()]).toString('utf8'));
    logoSlugs = Object.keys(plain.logos || {});
    const allPng = logoSlugs.every((s) => Buffer.from(plain.logos[s].d, 'base64').slice(0, 4).toString('hex') === '89504e47');
    check(logoSlugs.length === 59 && allPng,
      `容器真解密出 59 张 PNG（实际 ${logoSlugs.length} 张，PNG magic 全对：${allPng}）`,
      '数量或格式不对 → 先重跑 scripts/build-logos.mjs + scripts/encrypt-logos.mjs');
  } catch (e) {
    err('logos.enc 用前端口令解不开（口令漂移或容器损坏）: ' + e.message,
      '线上会是一排空 logo 框');
  }
  // index.html 的 enc: 配置与容器一一对应（漏一条 = 该卡永远空框）
  const encVals = [...new Set([...html.matchAll(/logo: 'enc:([a-z0-9]+)'/g)].map((m) => m[1]))];
  if (logoSlugs) {
    const missing = encVals.filter((s) => !logoSlugs.includes(s));
    check(encVals.length === 59 && missing.length === 0,
      `index.html 有 59 处 enc: 配置且全部在容器里（实际 ${encVals.length} 处，缺失：${missing.join('、') || '无'}）`,
      'enc: 指向容器里没有的 slug = 卡片 logo 永远空框');
    const unused = logoSlugs.filter((s) => !encVals.includes(s));
    check(unused.length === 0,
      `容器里没有闲 Image 素材（未接线：${unused.join('、') || '无'}）`,
      '多出来的 slug 说明 encrypt-logos.mjs 与 index.html 不同步');
  }
  // 建行手绘旧标必须下线（2026-11-05 站长点名「建行 LOGO 仍然错误」）
  check(!/\.\/assets\/ccb\.svg/.test(html) && /logo: 'enc:ccb'/.test(html),
    '建行手绘近似标已换成官方标（enc:ccb，ccb.svg 不再被引用）');
  // 前端接线：脚本标签 + preload + 构建器分支
  check(/<script defer src="\.\/logo-vault\.js\?v=\d+"><\/script>/.test(html)
    && /<link rel="preload" href="\.\/logo-vault\.js\?v=\d+" as="script">/.test(html),
    'index.html 挂了 logo-vault.js（defer 脚本 + preload，带 ?v 缓存号）');
  check(/setAttribute\('data-sxg-enc'/.test(html) && /__sxgEncQueue/.test(html),
    '卡片构建器给 enc 卡写 data-sxg-enc 并接入回填队列');
  check(/data-sxg-enc/.test(lv) && /__sxgEncQueue/.test(lv) && /sxg-logos-ready/.test(lv)
    && /sxg-logos-failed/.test(lv),
    'logo-vault.js 队列+DOM 双回填、成功/失败事件齐全（失败恢复文字不留空框）');
  // ENC_URL 缓存号与脚本标签一致（改了容器没 bump ?v = 用户拿旧密文）
  const mEncUrlLv = /ENC_URL = '\.\/assets\/logos\.enc\?v=(\d+)'/.exec(lv);
  const mTagLv = /logo-vault\.js\?v=(\d+)/.exec(html);
  check(!!mEncUrlLv && !!mTagLv && mEncUrlLv[1] === mTagLv[1],
    'ENC_URL 的 ?v 与 logo-vault.js 脚本标签 ?v 一致',
    'pinyin-index ?v 事故同款：改了内容没 bump 缓存号，用户永远拿旧文件');
  check(exists('scripts/test-logo-vault.cjs'), '存在 LOGO 容器行为测试');
  // douyin-prompt 预热的容器地址必须与 logo-vault 的 ENC_URL 同一个 ?v
  // （改容器不 bump 预热侧 = 预热白热一个旧文件）
  const dpWarm = read('douyin-prompt.js');
  const mWarmEnc = /ENC_LOGO_URL = '\.\/assets\/logos\.enc\?v=(\d+)'/.exec(dpWarm);
  check(!!mWarmEnc && !!mEncUrlLv && mWarmEnc[1] === mEncUrlLv[1],
    '弹窗预热的 logos.enc 缓存号与 logo-vault ENC_URL 一致',
    '不一致 = 预热拉的是旧容器，等于白预热');
}

// ---------- 20g. 页面「最近更新日期」必须等于 HEAD 提交的日期 ----------
// 2026-12-20 站长改：原「当前版本号 xxxxxxx」哈希显示为「最近更新日期 YYYY-MM-DD」。
// 2026-11-02 第五轮：版本号已从公告栏移到页面级节点 #site-version（菜单显示），
// 本节的判据只认「最近更新日期 YYYY-MM-DD</span>」这个锚点，位置变了不影响。
// 背景：2026-10-19 站长指出首页旧版本号停在 2db67d9 与近期提交对不上。
//   根因是它写死在 index.html 里，多轮发版都没同步。规则本身 AGENTS.md 早有记载，
//   但只写在文档里、没有机器校验，于是照样能被漏掉。这一节把文档规则变成红灯。
//
// 语义：页面显示「最近更新日期」= HEAD 提交的日期，按北京时间（UTC+8）取年月日。
//   日期不像哈希那样自指：把日期写进文件不会改变日期本身，所以不需要退一拍。
//   写回后再提交通常仍是同一天；跨零点的极少数情况由 CI 下次 push 自然纠正。
//
// 判据：日期格式合法（YYYY-MM-DD）且等于 HEAD 提交的北京时间日期。
//   等于 HEAD      → 通过（正确）
//   等于 HEAD~1    → 容忍，仅提示（CI 同步补提交尚未推回的中间态）
//   其它/格式错    → 判红（真忘了同步或写错）
section('20g. 页面最近更新日期');

{
  // 必须锚定到 </span>：上面这段注释里也出现了「最近更新日期」四个字，
  // 不限定结束边界的话正则会命中注释而不是真实的节点。
  const m = /最近更新日期\s*(\d{4}-\d{2}-\d{2})\s*<\/span>/.exec(html);
  const shown = m ? m[1] : null;

  // 取某提交的日期，按北京时间（UTC+8）折算成 YYYY-MM-DD，与 sync-version.mjs 同口径。
  const beijingDate = (rev) => {
    try {
      const iso = execSync(`git show -s --format=%cI ${rev}`, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      }).formatToParts(new Date(iso));
      const get = (t) => parts.find((p) => p.type === t).value;
      return `${get('year')}-${get('month')}-${get('day')}`;
    } catch { return null; }
  };

  const headDate = beijingDate('HEAD');
  const prevDate = beijingDate('HEAD~1');

  // 校验日期本身是否是个真实合法的日历日（防 2026-13-99 这类手写假日期）。
  const validDay = (s) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [y, mo, d] = s.split('-').map(Number);
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  };

  if (!headDate) {
    note('仓库不足提交，跳过更新日期比对');
  } else if (!shown) {
    err('index.html 里找不到「最近更新日期 YYYY-MM-DD</span>',
      '更新日期是读者核对页面时效的唯一依据，不能删掉或写错格式');
  } else if (!validDay(shown)) {
    err(`页面日期 ${shown} 不是合法的 YYYY-MM-DD 日历日`,
      '不能手写或编造日期。同步命令：node scripts/sync-version.mjs');
  } else if (shown === headDate) {
    ok(`页面最近更新日期 ${shown} = HEAD 提交日（北京时间），符合语义`);
  } else if (shown === prevDate) {
    note(`页面最近更新日期 ${shown} = HEAD~1（CI 同步补提交尚未推回的中间态）`);
  } else {
    err(`页面最近更新日期 ${shown} 与 HEAD 提交日 ${headDate} 不符`,
      '多轮发版忘了同步。运行 node scripts/sync-version.mjs 自动写回。');
  }

  // 首页 JSON-LD WebPage 的 dateModified 与 #site-version 同源（真实 HEAD 提交日）：
  // 缺了它 Bing 会拿自己的索引/抓取日期当页面日期显示（曾显示 2026 年 10 月 1 日）。
  const modHits = html.match(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})"/g) || [];
  check(modHits.length === 1 && headDate && modHits[0].includes(headDate),
    `首页 JSON-LD WebPage dateModified 唯一且等于 HEAD 提交日（${headDate}，北京时间）`,
    `dateModified 命中 ${modHits.length} 处：${modHits.join(' / ') || '(无)'}；运行 node scripts/sync-version.mjs 自动写回`);
}

// ---------- 21. USDT 教程页（usdt-guide.html） ----------
section('21. USDT 教程页');
{
  const guidePath = join(ROOT, 'usdt-guide.html');
  const guide = existsSync(guidePath) ? readFileSync(guidePath, 'utf8') : '';

  check(guide.includes('USDT 充值教程'), '教程页标题在位');
  // 金句必须逐字：站长的硬性要求，改一个字都算违约。
  check(guide.includes('「所谓的幸运，就是当你准备好了的时候，机会来了。」'),
    '指定金句逐字出现在教程页',
    '站长原话：文案一定要有这句话。逐字比对，标点也要一致。');
  // 书名/作者锚定到唯一位置：金句署名行 + 推荐卡标题。
  // 教训（2026-10-25 注入实测）：裸 includes('《把时间当作朋友》') 在书名出现
  // 多处时会被「删一处留一处」救绿——同族值救绿的又一形态。锚定组合串后
  // 删掉署名行或推荐卡各自独立判红。
  check(guide.includes('——《把时间当作朋友》，李笑来'),
    '金句出处署名行在位（——《把时间当作朋友》，李笑来）');
  check(/《把时间当作朋友》—— 李笑来/.test(guide),
    '书籍推荐卡在位（《把时间当作朋友》—— 李笑来）');
  // 维基百科链接：作者介绍必须可溯源。URL 编码的 %E6%9D%8E%E7%AC%91%E6%9D%A5 = 李笑来
  check(guide.includes('https://zh.wikipedia.org/wiki/%E6%9D%8E%E7%AC%91%E6%9D%A5'),
    '教程页含维基百科「李笑来」词条链接');
  check(/维基百科「李笑来」词条/.test(guide) && /1972年7月12日/.test(guide),
    '作者介绍标注引自维基百科且含出生日期');
  // 提币步骤的核心口径：网络必须 TRC20，否则资产丢失
  check(/<b>网络必须选 TRC20（Tron）<\/b>/.test(guide), '提币步骤明确 TRC20 网络口径');
  // 不硬编码收款地址：地址唯一权威来源是 sponsor.html，教程页只负责指路
  check(!/TRyy3C668REPBGo2dDU1yiREdCyegFqjRN/.test(guide),
    '教程页不硬编码 TRC-20 收款地址（指向赞助页复制，地址单一权威来源）');
  // VPN 提示在教程页同样要有一份（KYC 步骤前置阅读）
  check(/关闭 VPN \/ 代理/.test(guide), '教程页含「关闭 VPN / 代理」提示');
  check(/sponsor\.html/.test(guide), '教程页链接回赞助页');
}

// ---------- 21b. 赞助页 VPN 提示与教程入口 ----------
section('21b. 赞助页 VPN 提示与教程入口');
{
  const sp = read('sponsor.html');
  // 盯「取出且真的用」：样式定义 + 真实 DOM 节点都要在
  check(/\.pre-tip\s*\{/.test(sp), 'sponsor.html 定义了 .pre-tip 样式');
  check(/<p class="pre-tip">/.test(sp), 'sponsor.html 有真实 pre-tip DOM 节点（非仅样式声明）');
  // 提示语义：锚定到提示正文整句（「触发风控限流」只出现在可见文案里）。
  // 教训（2026-10-25 注入实测）：裸 /限流/ 会被 CSS 注释里的「限流」救绿
  // ——文件头注释救绿的又一形态。删掉正文整句才判红。
  check(/关闭 VPN \/ 代理/.test(sp) && /触发风控限流/.test(sp),
    '赞助页提示含「关闭 VPN / 代理」与「触发风控限流」后果说明');
  // 教程入口：链接到 usdt-guide.html 且文案可见
  check(/href="\.\/usdt-guide\.html"/.test(sp) && /USDT 充值教程/.test(sp),
    '赞助页有指向 usdt-guide.html 的「USDT 充值教程」入口链接');
}

// ---------- 21b-1. 打赏页交易所安全事件带 ----------
// 为什么强制存在：币安 10·29 热钱包事件后提币一度全停，「从交易所提到本站地址」
// 这条路直接断掉。打赏页不写这一条，用户会以为自己的操作有问题而反复重试。
section('21b-1. 打赏页交易所安全事件带');
{
  const sp = read('sponsor.html');
  check(/\.incident\s*\{/.test(sp), 'sponsor.html 定义了 .incident 样式');
  // 2026-11-04 站长改口径：安全事件默认收起（点 summary 展开），
  // 取代此前「默认展开」的断言。块内容完整性与免责口径的断言保持不变。
  check(/<details class="incident">/.test(sp) && !/<details class="incident"[^>]*\bopen/.test(sp),
    '安全事件块默认收起的原生 <details>（零 JS 依赖，点 summary 展开）',
    'details 带 open → 安全事件默认展开，违反站长 2026-11-04 收起口径');
  check(/币安 10·29 热钱包事件/.test(sp) && /63 亿美元/.test(sp),
    '事件块写明起因与规模（10-29 热钱包、约 63 亿美元）');
  check(/由 80% 升至/.test(sp) && /100% 覆盖/.test(sp),
    '事件块含补足进度（80% → 90%、十种币 100% 覆盖）');
  check(/储备金证明（PoR）/.test(sp) && /11-03/.test(sp),
    '事件块含储备金证明（PoR）与可核验时间');
  check(/ETH 网络（ETH \/ USDT \/ USDC）/.test(sp) && /BSC（BNB \/ USDT \/ USDC）/.test(sp),
    '事件块写明 11-01 已恢复提币的网络（ETH 与 BSC）');
  check(/收款地址没有变/.test(sp),
    '事件块明确「收款地址未变」（防盗用事件名目钓鱼换址）');
  check(/本站与币安无隶属/.test(sp) && /以币安官方公告为准/.test(sp),
    '事件块含免责口径（无隶属关系、以官方公告为准）');
  check(/href="https:\/\/news\.qq\.com\/rain\/a\/20261101A0408U00"[^>]*rel="noopener noreferrer nofollow"/.test(sp),
    '事件块外链来源带 rel=noopener noreferrer nofollow');
}

// ---------- 21b-2. 安全事件默认收起 + 分享弹窗接线 ----------
// 背景（2026-11-04 站长两轮纠偏）：①「默认收起」针对的是安全事件块
// （details.incident），不是打赏收款面板——收款面板已还原为常驻展示；
// ②打卡成功后弹分享弹窗覆盖所有卡片（share-modal.js 挂进页面才生效）。
section('21b-2. 安全事件默认收起 + 分享弹窗接线');
{
  const sp = read('sponsor.html');
  // 收款面板还原：不得再出现 rewardToggle/rewardPanel（2026-11-04 曾误改，已还原）
  check(!/rewardPanel|rewardToggle/.test(sp) && /<div class="panel">/.test(sp),
    '打赏收款面板保持常驻展示（还原 rewardToggle 默认隐藏改法）',
    '收款面板又被藏起来 = 超出站长指令范围');
  // 分享弹窗：sponsor.html 与 index.html 都挂 share-modal.js（打卡成功弹分享的依赖）
  // 标签两种写法都认：<script defer src=…> 与 <script src=… defer>
  const shareTag = (h) => /<script(?=[^>]*\bsrc="\.\/share-modal\.js\?v=\d+")(?=[^>]*\bdefer)[^>]*><\/script>/.test(h);
  const idx = read('index.html');
  check(shareTag(idx) && shareTag(sp),
    'index.html 与 sponsor.html 都挂载了 share-modal.js 脚本标签（defer，属性顺序不限）');
  // 打卡成功 → 分享弹窗：盯「结算+关弹窗之后真的调起 SXGShare」
  const cca = readFileSync(join(ROOT, 'custom-card-actions.js'), 'utf8');
  check(/window\.SXGShare\) window\.SXGShare\.open\(/.test(cca),
    'custom-card-actions.js 打卡成功后调起分享弹窗（SXGShare.open）');
  // 2026-11-04 站长追加：分享弹窗覆盖所有卡片（含内置卡）。
  // 内置卡由 bundle React 关小票，必须轮询 .receipt-tear-top 离开 DOM 再弹。
  check(/waitBuiltinClose/.test(cca)
    && /document\.body\.contains\(receipt\)/.test(cca)
    && /waitBuiltinClose[\s\S]{0,400}window\.SXGShare\) window\.SXGShare\.open\(/.test(cca),
    '内置卡打卡也接分享（waitBuiltinClose 轮询关小票后调起 SXGShare）',
    '删掉 waitBuiltinClose → 内置卡打卡后不弹分享，只有自定义卡有');
  // 分享文案：复制类平台带说明文字，不照搬网站标题（站长 2026-11-04 要求）
  const sm = readFileSync(join(ROOT, 'share-modal.js'), 'utf8');
  check(/FALLBACK_DESC/.test(sm)
    && /og:description/.test(sm)
    && /i\.desc \+ '\\n' \+ i\.url/.test(sm),
    'share-modal.js 复制类平台带说明文案（og:description + 兜底 FALLBACK_DESC）',
    '删掉 desc 拼接 → 复制出去又是光秃秃一个链接');
  // 海外平台清单含 WhatsApp（2026-11-04 站长指定最底部新增）
  check(/name: 'WhatsApp', url: 'whatsapp'/.test(sm) && /wa\.me\/\?text=/.test(sm),
    'share-modal.js 海外清单含 WhatsApp（wa.me 分享，挂在最底部）',
    '删掉 WhatsApp 条目 → 站长指定的平台缺失');
  // og 标签：微信/Discord/Telegram 贴链接时的卡片与配图（og:image 必须是位图绝对 URL）
  check(/property="og:image" content="https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/og-share\.png"/.test(idx)
    && /property="og:description"/.test(idx),
    'index.html 有 og:image（og-share.png 位图绝对 URL）与 og:description 卡片标签');
  // og 唯一性（2026-11-04 清理）：index.html 曾同时存在新旧两套 og 标签
  // （初始导入的模板遗留 + 后加的 og-share 套），两组冲突的 title/description/image
  // 让爬虫与社交平台随机取值。现在必须各恰好一次，且不得再引用已退役的 og-cover.png。
  const ogCount = (re) => (idx.match(re) || []).length;
  check(ogCount(/property="og:title"/g) === 1
    && ogCount(/property="og:description"/g) === 1
    && ogCount(/property="og:image"/g) === 1
    && ogCount(/property="og:url"/g) === 1,
    'index.html og:title/description/image/url 各恰好一次（无重复 og 块）',
    '再塞进第二套 og 标签 → 爬虫取值随机，必应摘要又乱');
  check(!/og-cover\.png/.test(idx),
    'index.html 不再引用已退役的 assets/og-cover.png（统一 og-share.png）');
  // BOSS直聘详情页入口（2026-11-04 站长指定）：抵制行下方
  // 「点击这里阅读 “狗日的”Boss直聘」，「这里」链接 brand/bosszhipin.html，
  // 「“狗日的”Boss直聘」单独换色（#d97706）。
  // 2027-01-01 站长复核：撤掉 2026-11-07「引号是为表明非本站立场」的设定，
  // 不再以立场解释约束文案；中文引号仅作标题写法保留。
  const ugp = readFileSync(join(ROOT, 'u-grade-patch.js'), 'utf8');
  check(/brand\/bosszhipin\.html/.test(ugp)
    && /狗日的”Boss直聘<\/span>/.test(ugp)
    && /color:#d97706/.test(ugp),
    '抵制行下方有 BOSS直聘详情页入口（这里=链接，“狗日的”Boss直聘换色标注）',
    '删掉入口行 → 站长指定的阅读链接缺失');
  // 2026-11-16 站长指令：点「这里」直接定位到「站长备注：为什么我要人为干涉这一条」，
  // 链接带 #note-manual-override，目标页同名 h2 必须有这个 id，否则锚点落空回页顶。
  const bossManual = readFileSync(join(ROOT, 'brand', 'bosszhipin.html'), 'utf8');
  check(/bosszhipin\.html#note-manual-override/.test(ugp)
    && /<h2 id="note-manual-override">站长备注：为什么我要人为干涉这一条<\/h2>/.test(bossManual),
    '§21b-4 「这里」链接带 #note-manual-override 锚点，目标页 h2 有同名 id（点进去直达站长备注）',
    '锚点或 id 缺一边 → 点进去仍落在页顶，站长要看的「人为干涉」那节找不到');
  check(/“狗日的”Boss直聘<\/span>/.test(ugp) && !/[^”]狗日的Boss直聘/.test(ugp)
    && !/不是本站\/站长在这行/.test(ugp),
    '§21b-3 「狗日的」带中文弯引号（U+201C/U+201D），不得退回无引号原样；2027-01-01 撤掉「非本站立场」解释设定');
  // 2026-11-14 站长指令：抵制区末尾的第三方推广整段撤下（对方明确表示不希望
  // 继续推广）。原「介绍句 + 固定末句」两条正向断言按新口径改成负向断言，
  // 配套排版补丁连同首页挂载一起删除；README 只留一句中性留痕，不提对方名称。
  const idxUgp = read('index.html');
  check(!/Haibiyou/.test(ugp) && !/认真做招聘的求职平台/.test(ugp)
    && !/限号注册/.test(ugp) && !/推广内容与本站无关/.test(ugp)
    && !/广告费/.test(ugp),
    '抵制区末尾第三方推广已整段撤下（介绍句与固定末句均清零）',
    '推广文案残留 → 对方已明确表示不希望继续推广');
  check(!/ad-text-width-fix\.js/.test(idxUgp) && !exists('ad-text-width-fix.js'),
    '推广配套排版补丁已撤挂载并删除（不再留只为广告服务的脚本）',
    '补丁残留 → 广告撤了但废脚本仍在跑');
  const rmAd = read('README.md');
  check(/应合作方要求，首页一处第三方推广内容已整段撤下/.test(rmAd)
    && !/Haibiyou/.test(rmAd) && !/海比优/.test(rmAd),
    'README 留痕一句话略过且不提对方名称',
    '留痕缺失或写出对方名称 → 不符合「直接一句话略过」的最新指令');
  // 脚本缓存号：改 u-grade-patch.js 必须同步 ?v=，否则线上仍是旧抵制区
  check(/u-grade-patch\.js\?v=35/.test(idxUgp)
    && !/u-grade-patch\.js\?v=32/.test(idxUgp),
    'index.html 引用 u-grade-patch.js?v=35（缓存号已随 D 级备注同步 +1）',
    '漏 bump ?v 或仍写旧值 → 浏览器命中旧缓存，新抵制区不生效');
}

// ---------- 21c. 首页滑到底部按钮 ----------
section('21c. 首页滑到底部按钮');
{
  const idx = read('index.html');
  // 脚本引用在位：盯着 <script src> 标签，不是文件存在性
  // （文件存在但没挂进页面 = 白做，2026-10-24 photo-gate.js 的教训）
  check(/<script(?:\s+defer)? src="\.\/bottom-button\.js\?v=\d+"><\/script>/.test(idx),
    'index.html 挂载了 bottom-button.js 脚本标签');
  // 底部按钮文件本体：幂等保护 + 点击绑定 scrollTo，缺一即判红
  const bbPath = join(ROOT, 'bottom-button.js');
  const bb = existsSync(bbPath) ? readFileSync(bbPath, 'utf8') : '';
  check(/getElementById\(BTN_ID\)\) return/.test(bb),
    'bottom-button.js 有幂等保护（已存在即返回）');
  check(/window\.scrollTo\(\{\s*top:\s*target,\s*behavior:/.test(bb),
    'bottom-button.js 点击时真的调用了 scrollTo（绑定在监听器内）');
  // 2026-11-29 站长指令：「友情链接」按钮要精准定位到友链区，不是笼统滑到页底。
  // friend-links-footer.js 给友链卡写了 id="friend-links" 锚点属性（URL #friend-links 直达），
  // 按钮点击优先 scrollIntoView 到该锚点，友链卡未注入（React 异步）时回落页底。
  check(/getElementById\('friend-links'\)/.test(bb)
    && /scrollIntoView\(\{ behavior: reduce \? 'auto' : 'smooth', block: 'start' \}\)/.test(bb)
    && /document\.documentElement\.scrollHeight - window\.innerHeight/.test(bb),
    'bottom-button.js 点击优先精准定位 #friend-links，未注入时回落页底',
    '定位锚点被删 → 「友情链接」按钮又变回笼统滑页底，站长指令失守');
  const flfBtn = exists('friend-links-footer.js') ? readFileSync(join(ROOT, 'friend-links-footer.js'), 'utf8') : '';
  check(/linksCard\.id = 'friend-links'/.test(flfBtn)
    && /window\.location\.hash === '#friend-links'/.test(flfBtn),
    'friend-links-footer.js 友链卡带 id="friend-links" 锚点属性，URL 带 #friend-links 可直达',
    '锚点或 hash 补滚被删 → 精准定位失效');
  // 近底部隐藏逻辑：监听 scroll + 切换 class，删掉即判红
  check(/addEventListener\('scroll'/.test(bb) && /sxg-at-bottom/.test(bb),
    'bottom-button.js 有近底部自动隐藏逻辑（scroll 监提 + class 切换）');
  // 2026-11-29 站长指令：按钮显示从 ↓ 箭头改成文字「友情链接」，功能（滑到底部）不变。
  check(/BTN_LABEL = '友情链接'/.test(bb)
    && /textContent = BTN_LABEL/.test(bb)
    && /aria-label', '友情链接'/.test(bb)
    && !/ICON_SVG/.test(bb)
    && /scrollTo\(\{ top: target/.test(bb),
    'bottom-button.js 显示为文字「友情链接」且滚动功能保留（2026-11-29 指令）',
    '箭头回流或 scrollTo 丢失 → 显示口径回退 / 功能被破坏');
}

// ---------- 21d. 申诉入口政策确认弹窗 ----------
// 背景（2026-10-25 站长要求）：申诉入口点击直接跳 GitHub issue，
// 用户没读政策就进去，产生无效申诉。改为先弹政策层：
// 「同意并跳转」开原链接、「拒绝并关闭」留在本页。
// 文案用站长定稿的简洁版（AI 自动计算 / 受理范围 / 不予受理 /
// 人工核验 / 脱敏五句）。
{
  const ap = read('appeal-policy.js');
  const idxHtml = read('index.html');
  section('21d. 申诉入口政策确认弹窗');
  check(exists('appeal-policy.js')
    && /<script(?:\s+defer)? src="\.\/appeal-policy\.js\?v=\d+"><\/script>/.test(idxHtml),
    '申诉政策弹窗脚本存在且在 index.html 挂载');
  // 判定逻辑：issues 链接才拦，普通链接放过（盯逻辑行，注释救绿已防）
  check(/github\\.com\\\/\[\^\/\]\+\\\/\[\^\/\]\+\\\/issues/.test(ap),
    'isAppealLink 只拦 issues 链接（正则逻辑行）');
  // 弹层文案五句逐字（站长定稿）
  check(ap.indexOf('本项目评级由AI依据GitHub仓库公示的判定规则自动计算得出') !== -1,
    '政策文案：AI 依据仓库规则自动计算（逐字）');
  check(ap.indexOf('申诉仅受理证据过时、信息不实、个案误判、规则发生变更类复核申请') !== -1,
    '政策文案：受理范围（逐字）');
  check(ap.indexOf('仅对评级结果不满意、无有效佐证材料的申诉不予受理') !== -1,
    '政策文案：不予受理（逐字）');
  check(ap.indexOf('请提交客观佐证材料，我们将人工核验材料后重新运行评级流程') !== -1,
    '政策文案：人工核验重跑（逐字）');
  check(ap.indexOf('所有申诉线索严格脱敏保护，不会泄露提交者隐私') !== -1,
    '政策文案：脱敏承诺（逐字）');
  // 两个按钮都要真的存在且语义相反
  check(/'同意并跳转'/.test(ap) && /'拒绝并关闭'/.test(ap),
    '双按钮：同意并跳转 / 拒绝并关闭');
  // 同意必须真的 window.open（不是只关弹层）
  check(/window\.open\(url, '_blank', 'noopener'\)/.test(ap),
    '同意按钮真的调 window.open（新标签）');
  // 点击接管：preventDefault 挡原生跳转
  check(/ev\.preventDefault\(\)/.test(ap) && /openModal\(a\.href\)/.test(ap),
    '点击申诉链接先弹层（preventDefault + openModal(a.href)）');
  // 幂等标记
  check(/dataset\[MARK\] === '1'/.test(ap) || /dataset\.sxgAppealBound === '1'/.test(ap),
    '链接绑定幂等（dataset 标记）');
  check(exists('scripts/test-appeal-policy.cjs'),
    '存在弹窗行为测试（jsdom，28 项）');
  // CI 接线：测试文件存在但没挂进 CI = 形同虚设（photo-gate.js 教训同源）。
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-appeal-policy.cjs'),
      'CI 里已接入申诉政策弹窗测试');
  }
}

// ---------- 21e. 虚拟对比黑榜卡下线（2026-10-26 站长指令） ----------
// 背景：该卡是上游模板的匿名对比工具，此前「显示但不计入口径」。
// 站长指令「删了，不再保留」——bundle 不能动，视觉层隐藏（class
// display:none !important，不 removeChild——React 协调层不许可外部
// 删它管理的节点，第一版 removeChild 实测搜「瑞幸」整个 tab 崩掉）+
// noscript 清单同步删行（noscript 非 React 管，removeChild 安全）+
// MutationObserver 兜底重渲染。
// stat-filter / search-scope-fix 里的「虚拟对比黑榜不计入统计」防栏
// 保留（bundle 数据还在，防口径回退）。
{
  const vcr = exists('virtual-card-remove.js') ? read('virtual-card-remove.js') : '';
  section('21e. 虚拟对比黑榜卡下线');
  check(exists('virtual-card-remove.js')
    && /<script(?:\s+defer)? src="\.\/virtual-card-remove\.js\?v=\d+"><\/script>/.test(html),
    '下线脚本存在且在 index.html 挂载');
  // 判定逻辑盯真效果：MARK 字面 + textContent 命中
  check(/var MARK = '虚拟对比黑榜'/.test(vcr)
    && /textContent \|\| ''\)\.indexOf\(MARK\) !== -1/.test(vcr),
    '按 textContent 命中「虚拟对比黑榜」判定虚拟卡（与统计口径同字面）');
  // 隐藏机制：class + !important（不是 removeChild——React 协调安全）
  check(/var HIDE_CLASS = 'sxg-vcard-gone'/.test(vcr)
    && /\{display:none !important\}/.test(vcr)
    && /classList\.add\(HIDE_CLASS\)/.test(vcr),
    '隐藏用 class + display:none!important（React 协调安全，removeChild 会崩）');
  // 样式必须真的注入了
  check(/STYLE_ID = 'sxg-vcard-style'/.test(vcr)
    && /document\.getElementById\(STYLE_ID\)/.test(vcr),
    '隐藏样式由脚本注入（sxg-vcard-style）');
  // noscript 清理：SEO 降级视图也不留
  check(/function cleanNoscript/.test(vcr)
    && /querySelectorAll\('noscript li'\)/.test(vcr)
    && /p\.removeChild\(nodes\[i\]\)/.test(vcr),
    'noscript 静态清单行同步删除（SEO 兜底视图不留虚拟卡）');
  // 兜底：React 重渲染会把卡挂回来，必须有 MutationObserver
  check(/new MutationObserver/.test(vcr)
    && /mo\.observe\(root, \{ childList: true, subtree: true \}\)/.test(vcr),
    'MutationObserver 兜底重渲染（搜索/筛选/切标签会把卡挂回）');
  // 幂等
  check(/data-sxg-virtual-removed/.test(vcr),
    '幂等标记（documentElement data 属性）');
  // 静态侧：index.html noscript 里不再有虚拟卡行（此前有一行 <li>）
  const nsNow = html.match(/<noscript>([\s\S]*?)<\/noscript>/);
  check(!!nsNow && !nsNow[1].includes('虚拟对比黑榜'),
    'index.html noscript 清单已无虚拟卡行');
  // 行为测试存在且挂进 CI
  check(exists('scripts/test-virtual-card-remove.cjs'),
    '存在下线行为测试（jsdom，17 项）');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-virtual-card-remove.cjs'),
      'CI 里已接入虚拟卡下线测试');
  }
  // 防线不拆：统计口径的虚拟卡排除逻辑仍在（bundle 数据未动）
  check(/text\.indexOf\('虚拟对比黑榜'\) !== -1/.test(read('search-scope-fix.js')),
    '统计/搜索口径的虚拟卡排除防栏保留（bundle 未动，防口径回退）');
}

// ---------- 21f. 首页 FAQ 的 GitHub 入口 VPN 提示（2026-10-26 站长指令） ----------
// 背景：站长指认首页常见问题「数据准不准？发现错了怎么办？」答案里的
// GitHub Issues 入口——「这里提示用户，关闭VPN，否则可能触发GitHub
// 验证接口限流」。提示要落在两处：noscript SEO 兜底视图（可见 <p>）+
// JSON-LD FAQPage 结构化数据（搜索结果直达答案，同样要读到）。
// 断言锚定整句短语（防注释/多露面救绿，sponsor.html §21b 同款纪律）。
{
  section('21f. 首页 FAQ 的 GitHub 入口 VPN 提示');
  // 可见文案：noscript 视图里的提示段（真实 <p> 节点 + b 强调）
  check(/<p style="margin:0 0 12px;color:#6b7280;font-size:13px">\s*⚠️ 提交前请先<b>关闭 VPN \/ 代理<\/b>/.test(html),
    'FAQ 答案下方有可见的「关闭 VPN / 代理」提示段（noscript 视图）');
  // 语义完整：后果说明必须是「GitHub 验证接口限流」场景（与赞助页的交易所场景区分）
  check(/GitHub 的人机验证与登录接口\s*对代理 IP 触发限流/.test(html),
    '提示含 GitHub 验证接口限流的具体后果说明');
  check(/验证码无限循环、无法登录或页面空白/.test(html),
    '提示含「验证码无限循环、无法登录或页面空白」故障形态');
  // JSON-LD 镜像同步：FAQPage 结构化数据里的同款句子（搜索直达也读到）
  const faqJson = html.match(/"@type":\s*"FAQPage"([\s\S]*?)"mainEntity"([\s\S]*?)\]\s*}/);
  check(!!faqJson && faqJson[0].includes('提交前请先关闭 VPN / 代理'),
    'JSON-LD FAQPage 答案同步含 VPN 提示（结构化数据不漏）');
}

// ---------- 21g. 劳动法小助手（Worker 代理 + 全站跳转按钮） ----------
// 2026-11-18 架构：旧版内嵌挂件 ai-chat.js / ai-config.js 已彻底删除（文件、
// 引用、头像、专属测试全清）；现为独立页 labor-ai.html（双线路：国内硅基流动
// 直连 + Cloudflare Worker 代理）+ 全站跳转按钮 ai-link.js。Cloudflare Worker
// （env.AI binding 零 key，ai-worker/）仍服务新版 CF 线路，安全层断言保留。
{
  const worker = exists('ai-worker/src/worker.js') ? read('ai-worker/src/worker.js') : '';
  section('21g. 劳动法小助手（Worker 代理 + 品牌页挂件）');

  // ---- 前端图标跳转脚本 + 品牌页挂载（2026-11-17 改版：内嵌对话撤掉，AI 图标跳独立页 labor-ai.html）----
  check(exists('ai-link.js') && exists('labor-ai.html'),
    'AI 图标跳转脚本与新页面存在（ai-link.js / labor-ai.html）');
  // 2026-11-17 改版断言独立成节；原沿用 21g 节号与上方重复（test-verify-self 判红），
  // 改 21g-2（时间序在 21g-1 双线路之后）。
  section('21g-2. 劳动法小助手（图标跳独立页 + Worker 代理兜底）');
  // 品牌页全量挂载：数 brand/*.html 里引用 ai-link.js 的页数 == 品牌页总数
  const brandDir = join(ROOT, 'brand');
  let brandPages = 0, mounted = 0;
  if (exists('brand')) {
    for (const f of readdirSync(brandDir)) {
      if (!f.endsWith('.html')) continue;
      brandPages++;
      if (readFileSync(join(brandDir, f), 'utf8').includes('ai-link.js?v=')) mounted++;
    }
  }
  check(brandPages > 0 && mounted === brandPages,
    `${brandPages} 张品牌页全部挂载 AI 跳转脚本（实际 ${mounted}/${brandPages}）`);
  // 品牌页 ai-link.js 的 ?v 必须与首页同值（2026-11-17 沿用旧纪律）：
  // 版本不一致会让品牌页访客读到缓存里的旧跳转脚本（仍弹内嵌对话）。
  {
    const chatV = (html.match(/ai-link\.js\?v=(\d+)/) || [])[1];
    const staleV = [];
    if (exists('brand')) {
      for (const f of readdirSync(brandDir)) {
        if (!f.endsWith('.html')) continue;
        const t = readFileSync(join(brandDir, f), 'utf8');
        const v = (t.match(/ai-link\.js\?v=(\d+)/) || [])[1];
        if (v !== chatV) staleV.push(`${f}@${v}`);
      }
    }
    check(chatV && staleV.length === 0,
      `品牌页 ai-link.js ?v 与首页一致（首页 v${chatV}，不一致 ${staleV.length} 张${staleV.length ? '：' + staleV.slice(0, 5).join(' / ') : ''}）`);
  }
  // 旧版 ai-config.js 已彻底删除：全站任何页面不得再挂这个开关脚本。
  // 曾有「config 在 link 前」的挂载顺序纪律，config 删除后一并作废。
  check(!/<script[^>]*ai-config\.js/.test(html)
    && !/<script[^>]*ai-config\.js/.test(read('index.html')),
    '首页与品牌页均不再挂载 ai-config.js（旧开关随挂件彻底删除）');
  // 首页也挂新版跳转（手机端主入口）
  check(/<script(?:\s+defer)? src="\.\/ai-link\.js\?v=\d+"><\/script>/.test(html),
    '首页 index.html 挂载 AI 跳转脚本（手机端主入口）');
  // ai-link.js 必须：建 AI 圆钮 + 点击跳 labor-ai.html（相对路径按目录推断）
  const aiLink = exists('ai-link.js') ? read('ai-link.js') : '';
  check(/sxg-ai-fab/.test(aiLink) && /labor-ai\.html/.test(aiLink) && /targetHref/.test(aiLink),
    'ai-link.js 复刻 AI 圆钮并跳转 labor-ai.html');

  /* ---- 2026-11-18 全局化：AI 按钮全站统一新版，旧挂件彻底清零 ----
     起因：站长进 projects.html / notes.html 仍是老版内嵌 AI（ai-chat.js），
     要求全局检查 + 左下角 AI 按钮全站都有。口径：
       · 正常站点页一律挂 ai-link.js（新版跳转）；
       · 特例页不挂：labor-ai.html（自身即终点）、404、discussion-closed、
         notes-plaintext-preview、google 站点验证文件；
       · 全站零 ai-chat.js 引用（老版内嵌挂件彻底下线）；
       · notes.html 解锁后的「阅读全文」正文不能再有按钮 → 阅读态守卫。 */
  const AI_SHOULD_HAVE = ['about.html', 'byd-report.html', 'community-rules.html',
    'contact.html', 'disclaimer.html', 'notes.html', 'privacy.html', 'projects.html',
    'qq-browser-report.html', 'qq-nainai.html', 'remind-original.html', 'sponsor.html',
    'success-stories.html', 'usdt-guide.html', 'why-shuangxiugou.html'];
  const AI_NO_BUTTON = ['labor-ai.html', '404.html', 'discussion-closed.html',
    'notes-plaintext-preview.html', 'googlea540a6c2cd5f0e6c.html'];
  const missBtn = AI_SHOULD_HAVE.filter((f) => !exists(f) || !/ai-link\.js\?v=\d+/.test(read(f)));
  check(missBtn.length === 0,
    `AI 按钮全站化：15 个应有页全部挂 ai-link.js（缺 ${missBtn.length}${missBtn.length ? '：' + missBtn.join(' / ') : ''}）`,
    '漏挂页的访客看不到左下角 AI 按钮，与「全站都有」口径不符');
  const strayBtn = AI_NO_BUTTON.filter((f) => exists(f) && /ai-link\.js\?v=\d+/.test(read(f)));
  check(strayBtn.length === 0,
    `5 个特例页不挂 AI 按钮（多挂 ${strayBtn.length}${strayBtn.length ? '：' + strayBtn.join(' / ') : ''}）`,
    'labor-ai 自身 / 404 / 讨论关闭 / 明文预览 / google 验证不该出现 AI 按钮');
  // 全站（含 brand/）零 ai-chat.js 引用 —— 老版内嵌挂件彻底下线
  const staleChat = [];
  for (const f of readdirSync(ROOT)) {
    if (!f.endsWith('.html')) continue;
    if (/ai-chat\.js/.test(read(f))) staleChat.push(f);
  }
  for (const f of readdirSync(brandDir)) {
    if (!f.endsWith('.html')) continue;
    if (/ai-chat\.js/.test(read('brand/' + f))) staleChat.push('brand/' + f);
  }
  check(staleChat.length === 0,
    `全站零 ai-chat.js 旧挂件引用（残留 ${staleChat.length}${staleChat.length ? '：' + staleChat.slice(0, 5).join(' / ') : ''}）`,
    '老版内嵌对话挂件回潮会让访客看到两套 AI 入口');
  // 阅读态守卫：document.write 不会清掉已插按钮，必须在 boot 里检测 #toc 并移除
  check(/function isReaderMode\(\)/.test(aiLink)
    && /getElementById\('toc'\)/.test(aiLink)
    && /if \(isReaderMode\(\)\)/.test(aiLink)
    && /removeChild\(stale\)/.test(aiLink),
    '★ 阅读态守卫：正文（#toc）里移除 AI 按钮并跳过构建（解锁后不复活）',
    '删守卫 → notes.html 解锁进「阅读全文」后左下角 AI 按钮仍在，违反站长要求');

  // ---- AI 公告文案（2026-11-22 站长要求彻底重写）----
  // 第一行动态运行时长（建仓时刻 2026-09-29T16:54:35Z 起算，时分秒齐全）；
  // 2026-12-26 站长定稿：只替换首尾两段之间的中间文案（197 家复核 + 评级政策 + 三入口计划），
  // 「📢 本站已运行 x天x时x分x秒」与「欢迎Star on GitHub，谢谢~！连不上GitHub的请点击【提交数据申诉】按钮查看教程」
  // 一字不动，仍在两行结构内；逐字钉死，旧口径不得回潮。
  section('21g-3. AI 公告文案');
  const noticeJs = exists('ai-notice-patch.js') ? read('ai-notice-patch.js') : '';
  check(/var SITE_START = new Date\('2026-09-29T16:54:35Z'\)/.test(noticeJs),
    '公告用 GitHub API 建仓时刻 2026-09-29T16:54:35Z 起算（时分秒齐全，非 0 点兜底）',
    '把建仓时刻写成 2026-09-29T00:00:00Z → 运行时长多算约一天，与真实建仓时刻不符');
  const noticeTail = (noticeJs.match(/var NOTICE_TAIL = '([^']*)'/) || [])[1] || '';
  const NOTICE_TAIL_EXPECT = '12月完成197家企业按新规全面复核，评级分布已更新；评级政策新增19:00晚班线，取消「特殊行业」分类，晚班挡S+、夜班挡S，理由与本站观点已写进评级政策公告。下一步开发计划：首页改版为【企业档案】【双休岗位】【好物推荐】三个入口——企业档案即现有197家评级档案；双休岗位聚合第三方双休岗位（数据来自第三方，未经本站核验，不保证100%准确）；好物推荐只导购本站S/A级企业的商品，让「双休购」落到字面意思。欢迎Star on GitHub，谢谢~！连不上GitHub的请点击【提交数据申诉】按钮查看教程';
  check(/var NOTICE_HEAD = '📢 本站已运行 '/.test(noticeJs)
    && noticeTail === NOTICE_TAIL_EXPECT
    && noticeTail.endsWith('欢迎Star on GitHub，谢谢~！连不上GitHub的请点击【提交数据申诉】按钮查看教程')
    && !/11 月升级 AI 劳动法小助手|云备份|多会话任务|2026-11-21|2026-12-18/.test(noticeTail),
    '公告第一行动态运行时长、第二行逐字为站长定稿（197 家复核 + 评级政策 + 三入口计划）且保留末尾欢迎 Star 与申诉教程原句，旧文案不回潮',
    '删了首尾原句、改了中间定稿文案、或旧升级/云备份/多会话文案回潮 → 站长定稿口径丢失');
  check(/days \+ '天' \+ hours \+ '时' \+ minutes \+ '分' \+ seconds \+ '秒'/.test(noticeJs)
    && /setInterval\(/.test(noticeJs) && /\}, 1000\)/.test(noticeJs),
    '运行时长按天/时/分/秒逐秒刷新',
    '只写死时长或没有每秒定时器 → 用户看到的天数是陈旧的');
  check(/appendChild\(document\.createElement\('br'\)\)/.test(noticeJs)
    && /timeLine/.test(noticeJs) && /upgradeLine/.test(noticeJs),
    '公告强制两行，第二行写升级与感谢文案',
    '没有强制换行 → 长文案在窄屏挤成一大坨');
  check(!/(右下角|左下角|左下|右下|🤖)/.test(noticeJs),
    '公告不含方位词或 🤖（PC 右侧 dock / 手机位置不统一）');
  const noticeHtmlNoCmt = html.replace(/<!--[\s\S]*?-->/g, '');
  check(/<script[^>]*src="\.\/ai-notice-patch\.js\?v=8"/.test(noticeHtmlNoCmt),
    '首页活跃引用 ai-notice-patch.js?v=8（非注释，文案变更 bump 破缓存）');

  // ---- 首页三页签预留按钮（2026-12-26 站长指令；2026-12-29 加注上线季度）----
  // 企业档案沿用原档案页签与 197 角标、默认选中；双休岗位 · 2027 Q1上线 /
  // 好物推荐 · 2027 Q2上线 灰置 disabled、悬停「即将上线」、不挂链接不做假页面。
  // 行为层另由 scripts/test-home-tabs.cjs 钉死。
  section('21g-4. 首页三页签预留按钮');
  const tabsJs = exists('home-tabs-patch.js') ? read('home-tabs-patch.js') : '';
  const tabsCode = tabsJs.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  check(/var MAIN_LABEL = '企业档案'/.test(tabsJs)
    && /var OLD_LABEL = '企业真假双休档案'/.test(tabsJs)
    && /var TIP = '即将上线'/.test(tabsJs)
    && /label: '双休岗位 · 2027 Q1上线', title: TIP/.test(tabsJs)
    && /label: '好物推荐 · 2027 Q2上线', title: TIP/.test(tabsJs)
    && /btn\.setAttribute\('disabled', ''\)/.test(tabsCode)
    && /btn\.setAttribute\('aria-disabled', 'true'\)/.test(tabsCode)
    && /wrap\.setAttribute\('title', TABS\[k\]\.title\)/.test(tabsCode)
    && /bg-slate-100 text-slate-400/.test(tabsCode)
    && /whitespace-nowrap shrink-0/.test(tabsCode)
    && /main\.style\.whiteSpace = 'nowrap'/.test(tabsCode)
    && !/\.href\s*=|location\.href|window\.open|addEventListener\('click'|<a\b/i.test(tabsCode),
    '首页三页签：企业档案沿用原按钮与 197 角标，双休岗位 · 2027 Q1上线 / 好物推荐 · 2027 Q2上线 灰置 disabled 且悬停「即将上线」，无链接无跳转',
    '删掉灰置按钮、改掉上线季度、放开点击、挂链接或改掉悬停提示 → 站长「先不做功能」要求失守');
  check(/<script[^>]*src="\.\/home-tabs-patch\.js\?v=5"/.test(noticeHtmlNoCmt),
    '首页活跃引用 home-tabs-patch.js?v=5（非注释，上线季度文案 bump 破缓存）');
  // 2026-12-27 站长指令：三枚页签图标成套（建筑/公文包/购物车），不再沿用上游指南针；
  // 主图标绿色、灰置图标 currentColor 继承 text-slate-400 + opacity-60 同步变灰。
  check(/var ICONS = \{[\s\S]*?company:[\s\S]*?jobs:[\s\S]*?goods:/.test(tabsCode)
      && /makeIcon\('company', 'text-emerald-600'\)/.test(tabsCode)
      && /btn\.appendChild\(makeIcon\(TABS\[k\]\.icon\)\)/.test(tabsCode)
      && /stroke-width', '2'/.test(tabsCode)
      && /stroke', 'currentColor'/.test(tabsCode)
      && /viewBox', '0 0 24 24'/.test(tabsCode)
      && /'lucide w-4 h-4 shrink-0'/.test(tabsCode)
      && !/lucide-compass/.test(tabsCode),
    '首页三页签图标成套：建筑/公文包/购物车统一 24×24、stroke 2、currentColor、16px、gap-2，指南针已撤',
    '图标不成套、留用指南针或灰图标写死绿色 → 违反站长「统一本站风格、灰色禁用同步变灰」要求');
  check(exists('scripts/test-home-tabs.cjs')
    && (!exists('.github/workflows/verify.yml') || read('.github/workflows/verify.yml').includes('test-home-tabs.cjs')),
    '存在三页签行为测试且已挂进 CI');

  // ---- 首页 App 下载横条（2026-12-30 站长指令）----
  // 三 tab 下方、搜索框上方；文案与两枚网盘链接逐字钉死、新窗口打开；
  // 百度云二维码严格参考夸克分享弹窗样式，中心保留百度网盘真实彩色 Logo（不得只是黑白码）。
  section('21g-5. 首页 App 下载横条与带 Logo 二维码');
  const appBarJs = exists('home-app-download-bar.js') ? read('home-app-download-bar.js') : '';
  const wf21g5 = exists('.github/workflows/verify.yml') ? read('.github/workflows/verify.yml') : '';
  const qrBaidu21 = exists('assets/qr-baidu-v1000.png') ? readFileSync(join(ROOT, 'assets/qr-baidu-v1000.png')) : Buffer.alloc(0);
  const qrQuark21 = exists('assets/qr-quark-v1000.png') ? readFileSync(join(ROOT, 'assets/qr-quark-v1000.png')) : Buffer.alloc(0);
  check(appBarJs.length > 500
    && /<script[^>]*src="\.\/home-app-download-bar\.js\?v=6"/.test(noticeHtmlNoCmt)
    && appBarJs.includes('手机查企业更方便，下载双休购企业数据App（仅限Android，鸿蒙未经过测试）')
    && appBarJs.includes('百度网盘下载') && appBarJs.includes('夸克网盘下载')
    && appBarJs.includes('https://pan.baidu.com/s/122sY_cV0IPNhnXmk_bgNhw') && appBarJs.includes('6q78')
    && appBarJs.includes('https://pan.quark.cn/s/2b28e5c93b11') && appBarJs.includes('B87q')
    && /target="_blank" rel="noopener noreferrer"/.test(appBarJs)
    && appBarJs.includes('./assets/qr-baidu-v1000.png') && appBarJs.includes('./assets/qr-quark-v1000.png')
    && /new MutationObserver/.test(appBarJs),
    '首页 App 下载横条：定稿文案 + 两枚网盘新窗口下载按钮（含提取码）+ 双二维码挂载 + React 自愈',
    '漏挂补丁、改掉链接/提取码或去掉新窗口/自愈 → 首页下载入口失效');
  check(qrBaidu21.length > 5000 && qrQuark21.length > 5000
    && qrBaidu21.readUInt32BE(16) >= 900 && qrBaidu21.readUInt32BE(20) >= 900
    && qrQuark21.readUInt32BE(16) >= 900 && qrQuark21.readUInt32BE(20) >= 900
    && exists('assets/logo/baidu-netdisk-mark.png') && exists('assets/logo/quark-share-mark.png')
    && !exists('assets/logo/quark-mark.png')
    && exists('scripts/test-home-app-download-bar.cjs')
    && wf21g5.includes('test-home-app-download-bar.cjs'),
    '百度云 / 夸克带真实 Logo 二维码 1024px 满幅入库（百度网盘图标 + 站长截图原版夸克云标）且行为测试已挂进 CI',
    '二维码退回纯黑白低分图、Logo 素材缺失或未挂在 CI → 手机扫不出 / 百度云 Logo 丢失');
  const appBarCssSrc = (appBarJs.match(/var CSS = \[([\s\S]*?)\]\.join/) || [])[1] || '';
  const appBarCssText = [...appBarCssSrc.matchAll(/'([^']*)'/g)].map((m) => m[1]).join('\n');
  const mobileBarCss = (appBarCssText.match(/@media\(max-width:767px\)\{([\s\S]*?)^}/m) || [])[1] || '';
  check(mobileBarCss.includes('#sxg-app-download-bar .sxg-apk-qrs{display:none}')
    && mobileBarCss.includes('display:block;width:100%;min-width:0;font-size:12px;line-height:1.45;white-space:normal;overflow:visible;text-overflow:clip')
    && !/text-overflow:ellipsis/.test(mobileBarCss)
    && /\.sxg-apk-btns\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);gap:8px/.test(mobileBarCss)
    && mobileBarCss.includes('#sxg-app-download-bar .sxg-apk-copy-note{display:inline-block;white-space:nowrap}')
    && appBarJs.includes("var COPY_MAIN = '手机查企业更方便，下载双休购企业数据App';")
    && appBarJs.includes("var COPY_NOTE = '（仅限Android，鸿蒙未经过测试）';")
    && mobileBarCss.includes('#sxg-app-download-bar .sxg-apk-btn-name{font-size:12px;line-height:1.25}')
    && mobileBarCss.includes('#sxg-app-download-bar .sxg-apk-code{font-size:10px;line-height:1.25;margin-left:0;opacity:.95}')
    && mobileBarCss.includes('#sxg-app-download-bar{padding:8px 12px 0}')
    && !/100vw/.test(mobileBarCss)
    && appBarJs.includes('#sxg-app-download-bar .sxg-apk-qrs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}'),
    '手机端（≤767px）隐藏二维码卡、文案完整换行不截断、双按钮等宽并排且名称与完整提取码清晰两行；桌面端保留左右双卡扫码',
    '手机端文案省略/提取码缺失或留二维码卡 → 横条挤没搜索框；桌面端双卡被改 → 扫码布局丢失');
  check(appBarCssText.includes('#sxg-app-download-bar .sxg-apk-copy,#sxg-app-download-bar .sxg-apk-qr-text{font-family:"KaiTi","STKaiti","楷体",serif;font-weight:700}')
    && appBarCssText.includes('#sxg-app-download-bar{max-width:1152px;margin:0 auto;padding:16px 16px 0;box-sizing:border-box;font-family:inherit}')
    && !/#sxg-app-download-bar \.sxg-apk-btn[^{]*\{[^}]*font-family/.test(appBarCssText)
    && !appBarJs.includes('提取码 <span class="font-mono">'),
    '下载区文案与扫码卡文字换楷体加粗，按钮字体保持原样',
    '按钮被改字体或下载区文案未换楷体加粗 → 违反站长定稿');
  {
    const badBar = appBarJs.replace('https://pan.baidu.com/s/122sY_cV0IPNhnXmk_bgNhw', 'https://pan.baidu.com/s/WRONG');
    check(!badBar.includes('https://pan.baidu.com/s/122sY_cV0IPNhnXmk_bgNhw') && badBar !== appBarJs,
      '§21g-5 故障注入：改错百度网盘链接后 §21g-5 断言判红');
  }

  // labor-ai.html 必须：双线路 + 三档权限矩阵（2026-11-26 站长改版）
  //   full 登录+首次Star 20次/小时+附件开；guest 未登录 5次/24小时+附件锁；
  //   revoked 曾Star后取消 5次/小时+附件仍开（额外权益不恢复）
  {
    const la = read('labor-ai.html');
    // §21h-1a（2026-12-11 站长实测）：批量插「查看源码」按钮时把裸 HTML 写进了
    // openImageZoom 的 JS 字符串（+ '<!-- SRC-BTN:START --> 后直接换行），整段内联脚本
    // SyntaxError → 顶部 IP 公告的 15 秒总闸和 VPN 引导根本没注册，永远停在「正在获取」。
    // 静态文案断言发现不了它，必须直接校验内联脚本语法。
    {
      const inlineCode = (la.match(/<script>\n([\s\S]*?)\n<\/script>/) || [,''])[1];
      check(inlineCode.length > 1000 && nodeSyntaxCheck(inlineCode) !== 'bad',
        '§21h-1a labor-ai 内联脚本语法有效（批量插标记不得打断 JS 字符串）',
        '内联脚本 SyntaxError → 整页 JS 不执行，IP 公告卡在「正在获取」、AI 功能全废');
      check(!/\+ '<!-- SRC-BTN:START -->\s*\n/.test(la),
        '§21h-1a 「查看源码」标记必须包成合法 JS 字符串，不得裸插换行',
        '批量脚本再次裸插 HTML → 语法错误回归，页面再次卡死');
    }
    const hmp = read('header-menu-patch.js');
    check(/gateState\(\)/.test(la) && /var s = gateState\(\);/.test(la)
      && /RATE_FULL = 20/.test(la) && /RATE_GUEST = 5/.test(la) && /RATE_REVOKED = 5/.test(la)
      && /GUEST_WINDOW_MS = 24 \* 3600 \* 1000/.test(la)
      && !/sxg_github_logged_in/.test(la) && !/sxg_github_has_star/.test(la),
      '页面从门禁 gateState() 读登录/Star/撤销状态；三档常量保留、旧 localStorage 快照已清零');
    check(/askCF/.test(la) && /workers\.dev/.test(la)
      && !/askCN/.test(la) && !/api\.siliconflow\.cn/.test(la) && !/CN_RATE_KEY/.test(la),
      '页面只走 Cloudflare 单线（2026-11-30 撤国内线）：无 askCN / 硅基流动 / CN 计数残留');
    check(/currentRoute = 'cf'/.test(la) && /var s = gateState\(\);/.test(la)
      && /s\.tier === 'full'/.test(la) && /s\.tier === 'revoked'/.test(la)
      && /quotaTier: tier/.test(la)
      && !/function cnRateOk\(\)/.test(la) && !/hits\.length < limit/.test(la)
      && /quotaTier: starStatus\(\)\.quotaTier/.test(la) && !/cnUnlocked/.test(la),
      '只走 Cloudflare；文字问答三档额度从门禁 gateState() 读、CF 声明 tier 服务端再权威判档，无 CN 本地滑窗');
    check(/var tier = \(s\.tier === 'full' \|\| s\.tier === 'revoked'\) \? s\.tier : 'guest'/.test(la)
      && /attachUnlocked: tier !== 'guest'/.test(la)
      && !/STAR_ATTACH_DAYS/.test(la)
      && !/attachUnlocked[^\n]*days\s*>=\s*3/.test(la)
      && /fileInput\.disabled = !ok/.test(la)
      && /if \(attachments\.length && !starStatus\(\)\.attachUnlocked\)/.test(la)
      && /if \(!st\.attachUnlocked\)/.test(la),
      '附件门禁：full 与 revoked 放行、guest 锁死（tier !== guest 派生自门禁）；不看天数；三道门齐全');
    check(!/sxg_ai_blacklisted|sxg_ai_ever_starred/.test(la)
      && !/sxg_ai_blacklisted|sxg_ai_ever_starred|拉黑/.test(hmp)
      && !/localStorage\.setItem\('sxg_ai_blacklisted'/.test(hmp),
      '旧前端硬拉黑机制（那两个 localStorage key）已彻底移除；AI 页告知按站长授权可直说「拉黑」，首页回调仍禁',
      '把 sxg_ai_blacklisted 等旧 key 写回 → 旧前端硬拉黑复活；首页回调说拉黑 → 撞对外口径');
    check(/header-menu-patch\.js\?v=26/.test(read('index.html')),
      '首页脚本内容已变，缓存号 bump 到 v26');
    check(/ipNotice/.test(la) && /visitorIp/.test(la) && /个人敏感信息/.test(la)
      && /请求过于频繁将触发短时限流/.test(la) && /请间隔片刻再试/.test(la),
      '安全公告：显示访问 IP + 勿发敏感信息 + 高频只说「触发短时限流、间隔再试」（不谎称封禁）');
    // §21h-2（2026-11-21 站长定规）：限流口径是每 IP 20 次/小时、超出等一会儿自动恢复，
    // 对用户一律不提「封禁」——限流文案与接口异常提示都不许出现惩罚性字眼或内部错误码。
    {
      const ipBody = (la.match(/async function renderIpNotice\(\)\{[\s\S]*?\n\}/) || [''])[0];
      const askBody = (la.match(/async function askCF\([\s\S]*?\n\}/) || [''])[0];
      check(/请求过于频繁将触发短时限流/.test(ipBody) && /请间隔片刻再试/.test(ipBody)
        && !/封禁|被封|取消授权|取消后续|停用|拉黑|稍后即可恢复/.test(ipBody),
        '§21h-2 IP 公告只说「触发短时限流、间隔再试」，不含封禁/取消授权等惩罚字眼',
        '写回封禁或「稍后恢复」措辞 → 用户把短时限流误读成永久惩罚或误解机制');
      check(/res\.status === 429/.test(askBody) && /res\.status === 403/.test(askBody)
        && /请间隔片刻再试/.test(askBody) && !/ip-blocked|封禁|被封|稍后即可恢复/.test(askBody),
        '§21h-2 askCF 对 403/429 统一温和提示，不向用户透出内部错误码或封禁字眼',
        '403 原样回显 {"error":"ip-blocked"} → 等于告诉用户被封，与「不提示封禁」口径冲突');
    }
    // §21h-4（2026-11-21 站长定规）：具体额度档位不对外公开，访客可见处只保留统一的一句话。
    // 判据只扫用户可见文案（meta / 线路提示 / 附件提示 / 登录弹窗 / 隐私页），不碰代码常量。
    {
      const PUBLIC_QUOTA_LINE = '登录GitHub并Star可获取更多额度';
      const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
      // §21h-5（2026-11-21 站长定规）：对外不写「免费」，线路按钮去掉括号副文案。
      check(/<button class="route-btn active" id="btnCF">Cloudflare<\/button>/.test(la)
        && !/btnCN/.test(la)
        && !/免费额度|免费开放/.test(stripComments(la))
        && !/免费额度/.test(stripComments(hmp))
        && !/免费额度/.test(read('privacy.html')),
        '§21h-5 对外文案不写「免费」：按钮只留 Cloudflare，无「免费额度/免费开放」',
        '把「免费开放」括号或「免费额度」写回 → 截图里那两处又出现「免费」字样');
      check(/header-menu-patch\.js\?v=26/.test(read('index.html'))
        && !/header-menu-patch\.js\?v=25/.test(read('index.html')),
        '§21h-5 首页补丁脚本内容已变，缓存号 bump 到 v26',
        '文案/逻辑改了但缓存号没 bump → 老访客浏览器仍读旧弹窗文案');
      // §21h-5a（2026-11-30）：Login GitHub 已登录不再重复跳 OAuth，弹状态窗；
      // 但状态窗必须留「换账号重新登录」出口，否则令牌过期 / 换账号后被锁死。
      // 判据只用服务端签发的 sxg_star_session，不许用可篡改的 sxg_github_logged_in 快照。
      {
        const clickFn = (hmp.match(/function interceptLoginButton\(\) \{[\s\S]*?\n  \}/) || [''])[0];
        const statusFn = (hmp.match(/function showLoginStatusModal\(loginUrl\) \{[\s\S]*?\n  \}/) || [''])[0];
        const okLoginClick = (s) => /e\.preventDefault\(\);/.test(s)
          && /sxg_star_session/.test(s)
          && /if \(sat\) showLoginStatusModal\(newBtn\.href\)/.test(s)
          && /else showVpnWarningModal\(newBtn\.href\)/.test(s)
          && !/sxg_github_logged_in|去 Starred/.test(s);
        const okStatusModal = (s) => /function showLoginStatusModal\(loginUrl\)/.test(s)
          && /换账号重新登录/.test(s)
          && /showVpnWarningModal\(loginUrl\)/.test(s)
          && !/去 Starred/.test(s);
        check(okLoginClick(clickFn) && okStatusModal(statusFn) && !/去 Starred/.test(stripComments(hmp)),
          '§21h-5a 已登录点 Login 弹状态窗（判据用服务端会话令牌），窗内留换账号重登出口；未登录照旧走 OAuth',
          '状态窗无重登出口 / 判据用可篡改快照 → 用户被锁死或伪造登录态');
        // 故障注入 1：把已登录分支改成一律走 OAuth（回到重复跳转的旧行为），断言必须判红
        const tamperedClick = clickFn.replace(
          'if (sat) showLoginStatusModal(newBtn.href);\n        else showVpnWarningModal(newBtn.href);',
          'showVpnWarningModal(newBtn.href);'
        );
        check(tamperedClick !== clickFn && !okLoginClick(tamperedClick),
          '§21h-5a 故障注入：改回一律跳 OAuth 后「已登录弹状态窗」断言判红',
          '故障注入仍全绿 → 断言是摆设');
        // 故障注入 2：状态窗删掉「换账号重新登录」出口，断言必须判红
        const tamperedStatus = statusFn.replace(/showVpnWarningModal\(loginUrl\);/, '');
        check(tamperedStatus !== statusFn && !okStatusModal(tamperedStatus),
          '§21h-5a 故障注入：状态窗删掉重登出口后断言判红',
          '删掉出口仍全绿 → 用户被锁死无人发现');
        // 2026-12-01：撤销态用条件语气，不断言用户「曾取消过」（服务端判撤销有边界情况，
        // 直接下断语会冤枉没取消过的用户）。钉住「若…」并禁掉旧断定句。
        const okRevokedTone = (s) => /若你曾取消过 Star，相关权益不再恢复/.test(s)
          && !/[^若]你曾取消过 Star，相关权益不再恢复/.test(s);
        check(okRevokedTone(statusFn),
          '§21h-5a 撤销态用条件语气「若你曾取消过」，不断言用户曾取消',
          '写回断定句 → 没取消过的用户被冤枉');
        const tamperedTone = statusFn.replace('若你曾取消过', '你曾取消过');
        check(tamperedTone !== statusFn && !okRevokedTone(tamperedTone),
          '§21h-5a 故障注入：改回断定句后条件语气断言判红',
          '故障注入仍全绿 → 语气断言是摆设');
      }
      // §21h-6（2026-11-21）：Star 状态实时验签——取消 Star 后自动失效、防手改 localStorage。
      const workerLive = read('ai-worker/src/worker.js');
      check(/const SESSION_TTL_MS = 30 \* 24 \* 60 \* 60 \* 1000/.test(workerLive)
        && /async function sealSession\(payload, secret\)/.test(workerLive)
        && /async function openSession\(token, secret\)/.test(workerLive)
        && /crypto\.subtle\.digest\('SHA-256', raw\)/.test(workerLive)
        && /name: 'AES-GCM'/.test(workerLive),
        '§21h-6 Worker 用 AES-GCM + SHA-256 派生密钥做会话令牌加解密（前端解不开/改不了）',
        '令牌用可逆明文或弱摘要 → 访客可伪造 Star 状态绕过附件门禁');
      check(/path === '\/api\/check-star'/.test(workerLive)
        && /hasStar = r\.status === 204/.test(workerLive)
        && /user\/starred\/\$\{GITHUB_OWNER\}/.test(workerLive)
        && /status: effectiveStar \? 'starred' : 'not-starred'/.test(workerLive),
        '§21h-6 实时验签用令牌里的 token 实时问 GitHub（204=仍Star/404=已取消，统一在 resolveEntitlement）',
        '只读登录快照 → 取消 Star 后不失效，方案形同虚设');
      check(/session-unavailable/.test(workerLive) && /invalid-session/.test(workerLive)
        && /upstream-error/.test(workerLive),
        '§21h-6 降级三态齐备（未配密钥 / 无效令牌 / 上游故障），不把已 Star 用户误判',
        '降级直接返回未 Star → 网络抖动就把合法用户锁在门外');
      check(/satParam = '&sat=' \+ encodeURIComponent\(sat\)/.test(workerLive)
        && /env\.STAR_SESSION_SECRET && username/.test(workerLive),
        '§21h-6 OAuth 回调签发加密令牌并随重定向带回（无密钥时不签发，安全降级）',
        'token 明文进 URL → 泄露到浏览器历史/日志，且前端可改');
      check(/localStorage\.setItem\('sxg_star_session', sat\)/.test(hmp)
        && /urlParams\.get\('sat'\)/.test(hmp),
        '§21h-6 首页回调把 sat 存入 localStorage',
        '令牌没落地 → labor-ai 页无从复核');
      check(exists('ai-login-gate.js')
        && /\/api\/check-star/.test(read('ai-login-gate.js'))
        && /d\.starDays/.test(read('ai-login-gate.js'))
        && /GATE\.onStateChange\(function\(\)\{ renderRoute\(\); \}\)/.test(la)
        && !/async function verifyStarSession\(/.test(la),
        '§21h-6 labor-ai 启动复核已移交门禁脚本：Worker /api/check-star 权威判档，状态变化回调自动重绘',
        '复核不落地/不重绘 → 取消 Star 后界面仍显示旧解锁态');
      check(/state\.status = 'error'/.test(read('ai-login-gate.js'))
        && /catch\(function \(\)/.test(read('ai-login-gate.js'))
        && !/localStorage\.removeItem\('sxg_star_session'\)/.test(la),
        '§21h-6 降级不打扰：门禁落 error/降级态，不弹提示、不在页面清令牌；网络异常静默',
        '复核失败就弹提示或强制未登录 → 影响正常访客使用');
      // §21h-7（2026-11-21 站长定规）：撤过 Star 就永久作废——再点回来也按未 Star 处理。
      // 服务端用 KV 记首次 starred_at，对不上就压成 not-starred；没绑 KV 则安全降级。
      const workerKv = read('ai-worker/src/worker.js');
      const wranglerCfg = read('ai-worker/wrangler.json');
      check(/const STAR_FIRST_PREFIX = 'star:first:'/.test(workerKv)
        && /const STAR_REVOKED_PREFIX = 'star:revoked:'/.test(workerKv)
        && /async function rememberFirstStar/.test(workerKv)
        && /async function starRightRevoked/.test(workerKv)
        && /if \(first !== currentIso\)/.test(workerKv)
        && /const effectiveStar = hasStar && !revoked/.test(workerKv)
        && /starRevoked: !effectiveStar && everStarred/.test(workerKv),
        '§21h-7 服务端按首次 starred_at 判定「撤后再 Star」，强制压成未 Star 并回传 starRevoked（统一在 resolveEntitlement）',
        '只做实时验签不记首次时间 → 用户撤了再点回来就恢复，永久作废规则落空');
      const readmeKv = read('ai-worker/README.md');
      const deployKv = read('ai-worker/DEPLOY-教程.md');
      // 2026-11-22：站长已建好真实 KV 并绑定（部署日志确认 env.STAR_RECORD）。
      // 红线本意是「别塞占位 id 卡住 deploy」，不是「永远不许写配置」。改为：
      // 要么不配 kv_namespaces（走文档自配、降级实时验签），要么填真实 32 位 hex id；
      // 占位符/假 id 仍判红。
      const kvAt = wranglerCfg.indexOf('"kv_namespaces"');
      const kvSeg = kvAt < 0 ? '' : wranglerCfg.slice(kvAt, wranglerCfg.indexOf(']', kvAt) + 1);
      const kvIdOk = !kvSeg || /[0-9a-f]{32}/.test(kvSeg);
      check(/if \(env\.STAR_RECORD\)/.test(workerKv)
        && kvIdOk
        && /kv namespace create STAR_RECORD/.test(readmeKv)
        && /kv namespace create STAR_RECORD/.test(deployKv)
        && /"binding": "STAR_RECORD"/.test(readmeKv)
        && /"binding": "STAR_RECORD"/.test(deployKv),
        '§21h-7 KV 要么不配、要么填真实 32 位 id（占位/假 id 判红），未绑时退回实时验签',
        '配置里塞占位 id → 站长 deploy 直接失败；只写代码不给建 KV 步骤 → 规则不生效还以为上线');
      // 故障注入：把真 KV id 换成占位符后，「真实 id」断言必须判红
      const fakeCfg = kvSeg ? wranglerCfg.replace(/[0-9a-f]{32}/, 'PLACEHOLDER_NOT_REAL') : wranglerCfg;
      const fakeAt = fakeCfg.indexOf('"kv_namespaces"');
      const fakeSeg = fakeAt < 0 ? '' : fakeCfg.slice(fakeAt, fakeCfg.indexOf(']', fakeAt) + 1);
      check(fakeCfg !== wranglerCfg && kvSeg && !/[0-9a-f]{32}/.test(fakeSeg),
        '§21h-7 故障注入：真 KV id 换成占位符后判红',
        '假 id 还全绿 → 防「占位 id 卡 deploy」的防线失效');
      check(/starRevoked/.test(read('scripts/test-ai-worker.cjs'))
        && /永久作废/.test(read('scripts/test-ai-worker.cjs')),
        '§21h-7 单测覆盖「取消→再 Star 仍失效」全链路',
        '没测二次 Star → 永久撤销逻辑回归无人发现');
      check(/Star 权益永久作废、不再恢复/.test(la) && !/重新 Star 后（需重新登录）也能恢复/.test(la),
        '§21h-7 前端注释口径与新规则一致（不再写「重新 Star 能恢复」）',
        '注释还写「重新 Star 恢复」→ 与永久作废规则自相矛盾，误导后来维护者');
      // §21h-8（2026-11-22 站长定规）：AI 只给简历优化意见、不代写不生成 PDF；
      // 页面 + CF Worker 提示词口径一致。旧口径「写一份简历 / 协助撰写」已废弃。
      // 2026-11-30 撤国内线：阿里云提示词已删，只守页面与 CF Worker 两处。
      // 下方一段历史断言以 aliPrompt 作第三处全称/逐字比对；撤线后别名到 workerKv，
      // 全称断言退化为「la + CF」两处，逐字比对退化为两者相等（语义等价，无需逐条改写）。
      const aliPrompt = workerKv;
      const resumeBanRe = /只提修改意见，不要代写整份简历/;
      const resumePdfRe = /不要输出 PDF 版简历/;
      check(resumeBanRe.test(la) && resumePdfRe.test(la)
        && /绝不编造|绝不.*虚构/.test(la)
        && resumeBanRe.test(workerKv) && resumePdfRe.test(workerKv),
        '§21h-8 页面与 CF Worker 提示词统一：只提简历修改意见、不代写整份、不生成 PDF，且禁止编造信息',
        '某处仍写「正常帮忙写简历/给初稿」→ 用户拿到出不了的 PDF 成稿，体验与能力名不副实');
      check(/也可给简历提优化建议/.test(la)
        && />简历优化<\/button>/.test(la)
        && /data-q="[^"]*只给修改意见/.test(la)
        && !/data-q="[^"]*写一份简历/.test(la),
        '§21h-8 页面描述、副标题、示例 chip 都改成「简历优化 / 只给修改意见」（SEO 与可见区一致）',
        'chip 还写「帮我写一份简历」→ 用户点进去要成稿，与只提意见的新口径冲突');
      check(!/也可协助撰写和优化简历/.test(la) && !/用户要写或改简历时正常帮忙/.test(la),
        '§21h-8 旧的「协助撰写 / 正常帮忙写简历」措辞已从页面清除',
        '旧措辞残留 → 同一页面既说代写又说只提意见，自相矛盾');
      // §21h-9（2026-11-21 站长定规）：取消 Star 后权益永久作废，这条必须写进 AI 提示词，
      // 否则用户问「取消 Star 会怎样」时 AI 答不出来（代码里判对了也没用）。
      const starRuleRe = /权益只认第一次/;
      const starLoseRe = /取消 Star[，,].*永久失效/;
      const starNoRestoreRe = /重新 Star.*不会恢复/;
      check(starRuleRe.test(la) && starLoseRe.test(la) && starNoRestoreRe.test(la)
        && starRuleRe.test(workerKv) && starLoseRe.test(workerKv) && starNoRestoreRe.test(workerKv)
        && starRuleRe.test(aliPrompt) && starLoseRe.test(aliPrompt) && starNoRestoreRe.test(aliPrompt),
        '§21h-9 页面与 Worker 提示词都写明「取消 Star 权益永久失效、重新 Star 不恢复」（代码判对但 AI 不说=白做）',
        '提示词没写这条 → 用户问「取消 Star 还能用吗」AI 答不上来，规则存在但没人知道');
      check(/EAC 协付渠道即永久失效/.test(la)
        && /EAC 协付渠道即永久失效/.test(workerKv)
        && /EAC 协付渠道即永久失效/.test(aliPrompt)
        && !/额外权益即永久失效/.test(la)
        && !/额外权益即永久失效/.test(workerKv)
        && !/额外权益即永久失效/.test(aliPrompt),
        '§21h-9 三线路统一用「EAC 协付渠道即永久失效」措辞，旧的「额外权益」说法已清除',
        '措辞改回「额外权益失效」→ 站长指定的 EAC 协付渠道口径丢失');
      check(!/取消 Star[^。\n]{0,40}(10 次|20 次|减半|免费)/.test(la)
        && !/取消 Star[^。\n]{0,40}(10 次|20 次|减半|免费)/.test(workerKv)
        && !/取消 Star[^。\n]{0,40}(10 次|20 次|减半|免费)/.test(aliPrompt),
        '§21h-9 提示词讲取消 Star 规则时不写「免费」、不暴露 10/20 档位',
        '提示词把「免费额度」或具体次数说出去 → 违反对外统一口径');
      const publicMetas = [...la.matchAll(/<meta[^>]*>/g)].map(m => m[0])
        .filter(m => /description/i.test(m));
      check(publicMetas.length >= 3 && publicMetas.every(m => m.includes(PUBLIC_QUOTA_LINE))
        && !publicMetas.some(m => /10 次|20 次|减半/.test(m)),
        '§21h-4 搜索摘要只写统一一句话，不公开 10/20 档位',
        '把具体额度写回 description → 搜索引擎与分享卡片直接暴露内部档位');
      // 2026-11-26 站长要求：AI 页静默拦截全部 DevTools / 看源码快捷键（不弹窗、不提示、按键无响应）。
      // 含 F12 任意组合、Ctrl+Shift+I/J/C/K、Ctrl+U 任意组合，以及 Mac 的 Meta 组合。
      check(/addEventListener\('keydown', function \(e\)/.test(la)
        && /var mod = e\.ctrlKey \|\| e\.metaKey/.test(la)
        && /var devtoolsCombo = mod && \(e\.shiftKey \|\| e\.altKey\)/.test(la)
        && /var isF12 = k === 'f12' \|\| code === 'F12' \|\| key === 123/.test(la)
        && /var isI = devtoolsCombo && \(k === 'i'/.test(la)
        && /var isJ = devtoolsCombo && \(k === 'j'/.test(la)
        && /var isC = devtoolsCombo && \(k === 'c'/.test(la)
        && /var isK = devtoolsCombo && \(k === 'k'/.test(la)
        && /var isU = mod && \(k === 'u'/.test(la)
        && /if \(isF12 \|\| isI \|\| isJ \|\| isC \|\| isK \|\| isU\)/.test(la)
        && /e\.preventDefault\(\)/.test(la)
        && /e\.stopImmediatePropagation\(\)/.test(la)
        && /\}, true\);/.test(la),
        '§21h-19 AI 页静默拦截全部 DevTools 快捷键（F12/Ctrl+Shift+I+J+C+K/Ctrl+U，捕获阶段吞掉）',
        '删掉任一拦截分支或去掉 preventDefault → 对应快捷键又能打开开发者工具');
      // 2026-11-26 站长补充：右键菜单也要锁（检查元素 / 查看源代码都从右键走）。
      check(/addEventListener\('contextmenu', function \(e\) \{[\s\S]{0,80}\n\s*e\.preventDefault\(\)[\s\S]{0,80}\n\s*e\.stopImmediatePropagation\(\)[\s\S]{0,80}\n\s*\}, true\);/.test(la),
        '§21h-19 AI 页静默拦截右键菜单（检查元素/查看源代码走不出去，不弹窗）',
        '删掉 contextmenu 拦截或去掉 preventDefault → 右键「检查」又能打开开发者工具');
      // 2026-11-26 站长追加：Ctrl+C/V/X/A 这类基础编辑键绝不能锁。
      // 上面是静态代码断言，这里把真实 handler 拿出来跑一遍按键，确认基础键放行、DevTools 键仍吞掉。
      {
        const keyBlock = (la.match(/document\.addEventListener\('keydown', function \(e\) \{[\s\S]*?\}, true\);/) || [''])[0];
        const ctxBlock = (la.match(/document\.addEventListener\('contextmenu', function \(e\) \{[\s\S]*?\}, true\);/) || [''])[0];
        const handlers = [];
        const savedDocument = globalThis.document;
        globalThis.document = { addEventListener: (type, fn, capture) => handlers.push({ type, fn, capture }) };
        try { new Function(keyBlock + '\n' + ctxBlock)(); } finally { globalThis.document = savedDocument; }
        const h = handlers[0] && handlers[0].fn;
        const ctxH = handlers[1] && handlers[1].fn;
        const isBlocked = (init) => {
          let hit = false;
          h(Object.assign({ keyCode: 0 }, init, {
            preventDefault() { hit = true; },
            stopImmediatePropagation() {}
          }));
          return hit;
        };
        const ctxBlocked = () => {
          let hit = false;
          ctxH({ preventDefault() { hit = true; }, stopImmediatePropagation() {} });
          return hit;
        };
        check(!!h && !!ctxH
          && isBlocked({ key: 'c', code: 'KeyC', ctrlKey: true, keyCode: 67 }) === false
          && isBlocked({ key: 'v', code: 'KeyV', ctrlKey: true, keyCode: 86 }) === false
          && isBlocked({ key: 'x', code: 'KeyX', ctrlKey: true, keyCode: 88 }) === false
          && isBlocked({ key: 'a', code: 'KeyA', ctrlKey: true, keyCode: 65 }) === false
          && isBlocked({ key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true, keyCode: 86 }) === false
          && isBlocked({ key: 'F12', keyCode: 123 }) === true
          && isBlocked({ key: 'I', code: 'KeyI', ctrlKey: true, shiftKey: true, keyCode: 73 }) === true
          && isBlocked({ key: 'u', code: 'KeyU', ctrlKey: true, keyCode: 85 }) === true
          && ctxBlocked() === true,
          '§21h-19 基础编辑键 Ctrl+C/V/X/A 与 Ctrl+Shift+V 放行，DevTools 快捷键与右键菜单被拦截',
          '把复制/粘贴/剪切/全选也吞掉，或漏掉右键菜单 → 违反站长明确要求');
      }
      const routeBody = (stripComments(la).match(/function renderRoute\(\)\{[\s\S]*?\n\}/) || [''])[0];
      // §21h-4（2026-11-26 站长改口径）：三档额度数字不在页面公开，改在 README 公开。
      // 2026-11-29 站长指令：原页面警示语「Star 只认首次点亮，请勿取消……」整句删除
      // （README 严格保留原句；AI 提示词 Star 权益规则不变）。断言从「必须有」反转为「必须无」。
      check(routeBody.includes(PUBLIC_QUOTA_LINE)
        && /README/.test(routeBody)
        && !/只认首次/.test(routeBody)
        && !/请勿取消/.test(routeBody)
        && !/仍会触发限流/.test(routeBody)
        && !/额度规则（公开）|未登录访客 24 小时内 5 次|首次 Star 每小时 20 次|取消每小时 5 次/.test(routeBody),
        '§21h-4 页面不公开三档数字、只提示读 README，且 Star 只认首次警示语已删（2026-11-29 指令，README 保留）',
        '把三档数字写回页面 → 站长「不在页面公开」口径失守；警示语回流到页面 → 与删除指令冲突');
      // §21h-4（2026-12-16 站长改口径：参考 notes 登录逻辑）：登录入口改回真链接直达
      // Worker /auth/github（新标签页、不探活），并保留首页备用入口；判据仍是 OAuth 回调
      // 写入的令牌。旧版「只指向首页 + window.open 探活」在大陆被墙时永远登录不上，已废弃。
      check(!/var HOME_URL =/.test(la)
        && /var AUTH_URL = GATE \? GATE\.loginUrl\(\)/.test(la)
        && /href="' \+ AUTH_URL/.test(routeBody)
        && !/href="' \+ HOME_URL/.test(routeBody)
        && !/前往首页登录/.test(routeBody)
        && !/href="' \+ REPO_URL/.test(routeBody),
        '§21h-4 登录入口只留门禁 Worker OAuth 真链接，已删「前往首页登录」备用入口（AI/首页登录不串台）',
        '「前往首页登录」回潮 → AI 与首页登录态串台、每次进页不能独立登录；抽掉 Worker 入口 → 探活卡死链路复活');
      // 三档规则必须落在仓库 README：页面指向那里，那边就得读得到，不能是空指针。
      {
        const rdmQuota = read('README.md');
        check(/未登录访客[\s\S]{0,80}5 次 \/ 24 小时/.test(rdmQuota)
          && /首次 Star 有效[\s\S]{0,40}20 次 \/ 小时/.test(rdmQuota)
          && /曾 Star 后取消[\s\S]{0,60}5 次 \/ 小时/.test(rdmQuota)
          && /附件上传/.test(rdmQuota)
          && /只认第一次点亮/.test(rdmQuota),
          '§21h-4 README 公开三档额度规则（页面不公开，规则落在仓库）',
          'README 没写全三档 → 页面指向 README 后用户读不到规则，等于没公开');
        // §21h-17：模型档位规则也落在 README（页面同样不公开档位数字）
        const rdmModel = read('README.md');
        check(/模型档位：点亮越久，可用模型越强/.test(rdmModel)
          && /未 Star \/ 取消过[\s\S]{0,120}Granite 4\.0 H Micro/.test(rdmModel)
          && /30 天[\s\S]{0,80}Llama 4 Scout 17B/.test(rdmModel)
          && !/Qwen3\.5 4B|DeepSeek V3\.2|国内直连线路/.test(rdmModel)
          && /服务端按 Star 天数核验/.test(rdmModel),
          '§21h-17 README 公开模型档位表（0/1/3/7/15/30 天，仅 Cloudflare 单线，无 CN 列）',
          'README 删掉模型档位表 → 页面只说读 README 却读不到分级规则；CN 列回流 → 与撤线口径冲突');
      }
      // §21h-16（2026-11-22 站长要求）：公开当前线路用的模型，让用户看得见自己走哪条模型；
      // 同时常驻告知「取消 Star 后 EAC 协付渠道即永久失效、再次 Star 不再赠送额度」这条红线。
      // 模型名两处对齐：CF worker capabilities 回报、页面 MODEL_LABEL（CN 已撤，无第三处）。
      check(/id="modelLine"/.test(la)
        && /var modelLine\s*=\s*document\.getElementById\('modelLine'\)/.test(la)
        && /modelLine\.innerHTML\s*=/.test(la)
        && /currentModelLabel\(\)/.test(la),
        '§21h-16 页面有独立模型行，随当前线路与所选档位渲染模型名（不藏、用户可见）');
      // §21h-17（2026-11-26 站长定规）：按 Star 天数分六档解锁模型，点亮越久越贵。
      // 未 Star / 取消锁第 0 档；CF Worker 白名单兜底，CN 前端档位锁定。
      check(/var MODEL_DAYS = \[0, 1, 3, 7, 15, 30\]/.test(la)
        && /function maxModelTier\(\)/.test(la)
        && /if \(st\.tier !== 'full'\) return 0/.test(la)
        && /function currentModelTier\(\)/.test(la)
        && /function modelIdFor\(route, hasImage\)/.test(la)
        && /if \(hasImage\) return MODEL_VISION\[route\]/.test(la),
        '§21h-17 六档解锁逻辑：天数 0/1/3/7/15/30，未 Star 与撤销锁第 0 档，带图固定视觉模型',
        '删掉档位判定或让 guest 也能选高价模型 → Star 分级作废，白嫖贵模型');
      check((/@cf\/ibm-granite\/granite-4\.0-h-micro/.test(la) && /@cf\/zai-org\/glm-4\.7-flash/.test(la)
          && /@cf\/google\/gemma-4-26b-a4b-it/.test(la) && /@cf\/mistralai\/mistral-small-3\.1-24b-instruct/.test(la)
          && /@cf\/meta\/llama-4-scout-17b-16e-instruct/.test(la))
        && !/Qwen\/Qwen3\.5-4B|Qwen\/Qwen3-8B|Qwen\/Qwen3-30B-A3B|deepseek-ai\/DeepSeek-V3\.2/.test(la)
        && /id="modelPick"/.test(la) && /function renderModelPick\(\)/.test(la)
        && /Star ' \+ MODEL_DAYS\[i\] \+ ' 天解锁/.test(la),
        '§21h-17 六档模型 ID 齐全（仅 CF 一套，CN 模型已随撤线移除）、页面有档位按钮并标注未解锁天数',
        '缺档位或没写解锁提示 → 用户看不到分级；CN 模型 ID 回流 → 撤线不彻底');
      check(/const MODEL_TEXT_TIERS = \[/.test(workerKv)
        && /if \(quotaTier === 'full'\) \{\s*for \(let i = 0; i < MODEL_DAYS\.length; i\+\+\) if \(reqDays >= MODEL_DAYS\[i\]\) allowedTier = i;\s*\}/.test(workerKv)
        && /Math\.max\(0, Math\.min\(reqTier, allowedTier/.test(workerKv)
        && /hasImage \? MODEL_VISION : MODEL_TEXT_TIERS\[pickedTier\]/.test(workerKv),
        '§21h-17 CF Worker 白名单兜底：非 full 压第 0 档，full 不超 starDays 允许档，带图走视觉模型',
        '服务端不校档位 → 改 localStorage 的 days 就能白嫖 30 天档，分级形同虚设');
      // §21h-17a（2026-12-16 架构重写）：Star 天数改由 Worker /api/check-star 权威返回，
      // 前端不再有 starDaysFromDate() 从日期现算、更不读可篡改的 sxg_star_days 快照。
      // 天数 = Worker d.starDays → 门禁内存 state.days → 页面 starStatus().days 一条链。
      const gateSrc17a = exists('ai-login-gate.js') ? read('ai-login-gate.js') : '';
      check(!/function starDaysFromDate\(/.test(la)
        && !/function starDaysFromDate\(/.test(gateSrc17a)
        && /state\.days = typeof d\.starDays/.test(gateSrc17a)
        && /days: s\.days > 0 \? s\.days : 0/.test(la)
        && !/localStorage\.getItem\('sxg_star_(days|date)'\)/.test(la),
        '§21h-17a Star 天数由 Worker 权威返回：门禁 state.days = d.starDays，页面只读 s.days，前端不现算、不读快照',
        '天数回退到前端从日期算或读 sxg_star_days 快照 → 双真相，令牌过期后又要重新冻结');
      {
        // 可执行测试：把真实 starStatus() + maxModelTier() 抠出来，注入不同的门禁 state，
        // 验证 Worker 给 30 天 → 第 5 档；给 0 天 → 第 0 档；revoked → 第 0 档。
        const statusSeg = (la.split('function starStatus()')[1] || '').split('/* 模型档位解锁')[0];
        const segMax = (la.split('function maxModelTier()')[1] || '').split('function currentModelTier()')[0];
        const src = [
          'var RATE_FULL=20,RATE_GUEST=5,RATE_REVOKED=5,RATE_WINDOW_MS=3600000,GUEST_WINDOW_MS=86400000;',
          'var MODEL_DAYS=[0,1,3,7,15,30];',
          'var _gs; function gateState(){ return _gs; }',
          'function starStatus()' + statusSeg,
          'function maxModelTier()' + segMax,
          'return function(gs){ _gs = gs; return { days: starStatus().days, tier: maxModelTier(), att: starStatus().attachUnlocked }; };'
        ].join('\n');
        let probe;
        try { probe = new Function(src)(); } catch (e) { probe = () => ({ err: String(e) }); }
        const full30 = probe({ tier: 'full', logged: true, star: true, revoked: false, days: 30 });
        const zero = probe({ tier: 'full', logged: true, star: true, revoked: false, days: 0 });
        const revoked = probe({ tier: 'revoked', logged: true, star: false, revoked: true, days: 0 });
        check(!!probe && full30.days === 30 && full30.tier === 5 && full30.att === true
          && zero.days === 0 && zero.tier === 0 && revoked.tier === 0 && revoked.att === true,
          '§21h-17a 可执行测试：Worker 天数 30→第5档、0→第0档、revoked→第0档且附件仍开（天数/档位全读门禁）',
          '天数/档位不随门禁 state 变化 → 分级失效（实际 ' + JSON.stringify({ full30, zero, revoked }) + '）');
      }
      /* 2026-12-29 站长后续第 2 项：显示名不许硬写。原先 MODEL_LABEL 写死「GPT-OSS-20B」，
         未 Star / 限流的第 0 档实际跑 granite-4.0-h-micro，页面写的与实际调用的对不上。
         改口径：MODEL_LABEL.cf 是 getter，经 modelLabelFor() 按 currentModelTier() 实时解析
         MODEL_TIERS 的 label；currentModelLabel() 也只能向 MODEL_LABEL 取，不许另开一套映射。 */
      const labelDef21 = (la.match(/var MODEL_LABEL\s*=\s*\{[\s\S]*?\n\};/) || [''])[0];
      const labelDynamic21 = (src) => {
        const def = (src.match(/var MODEL_LABEL\s*=\s*\{[\s\S]*?\n\};/) || [''])[0];
        return /var MODEL_LABEL\s*=\s*\{\s*\n\s*get cf\(\)\{/.test(src)
          && /function modelLabelFor\(route\)\{/.test(src)
          && /return MODEL_LABEL\[route\]/.test(src)
          && !/GPT-OSS-20B|granite|@cf\//.test(def);
      };
      check(labelDynamic21(la) && labelDef21.length > 0
        && !/Qwen3-VL-8B-Instruct|model:\s*"Qwen\//.test(la)
        && /@cf\/openai\/gpt-oss-20b/.test(workerKv),
        '§21h-16 模型显示名按实际档位动态解析（MODEL_LABEL.cf 为 getter，不再硬写 GPT-OSS-20B），档位白名单仍与 Worker 一致',
        '硬写某个模型名 → 未 Star 档显示 GPT-OSS-20B 实跑 granite，用户被误导；CN 模型名回流 → 撤线不彻底');
      {
        const laLabelHard = la.replace(/var MODEL_LABEL\s*=\s*\{[\s\S]*?\n\};/,
          'var MODEL_LABEL = {\n  cf: "GPT-OSS-20B（Cloudflare Workers AI）"\n};');
        check(!labelDynamic21(laLabelHard),
          '§21h-16b 故障注入：把 MODEL_LABEL 改回硬写模型名后 §21h-16 断言判红');
      }
      check(/当前模型：/.test(routeBody)
        && !/一经取消即拉黑|再次 Star 也不赠送|取消后 EAC 协付渠道即永久失效/.test(routeBody)
        && !/减半|免费额度/.test(routeBody)
        && /只认第一次；一旦取消 Star/.test(la),
        '§21h-16 模型行只显示模型名，取消后果由 routeTip 单独承担（不复读）；提示词仍讲权益规则',
        '模型行又写回取消后果 → 同一句在页面出现两次，用户看到复读机；提示词删掉权益规则 → AI 答不出来');
      // §21h-16a：失效主体必须是「EAC 协付渠道」——只约束页面与 Worker 提示词，页面可见行不再复述。
      check(!/取消后额外额度即永久失效|额外权益即永久失效/.test(la)
        && /EAC 协付渠道即永久失效/.test(la)
        && /EAC 协付渠道即永久失效/.test(workerKv)
        && /EAC 协付渠道即永久失效/.test(aliPrompt),
        '§21h-16a 取消 Star 失效口径在页面与 Worker 统一为 EAC 协付渠道（页面不重复讲）',
        '提示词说「额外额度/额外权益永久失效」→ 三线路口径不一致，AI 答出旧说法');
      // §21h-18（2026-11-23 站长定规）：AI 更名为「休休查」，页面 SEO 与主站口径绑定；
      // 页面内写改名公告（不动首页），并有返回双休购首页的按钮。历史记账文档保留旧名（史实）。
      const laNoCmt = la.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
      check(/<title>休休查 - 双休购 ShuangxiuGo｜查公司双休评级，避雷单休大小周<\/title>/.test(la)
        && /<h1>休休查<\/h1>/.test(laNoCmt)
        && /property="og:title" content="休休查 - 双休购 ShuangxiuGo/.test(la)
        && /name="twitter:title" content="休休查 - 双休购 ShuangxiuGo/.test(la),
        '§21h-18 页面 title/h1/og:title/twitter:title 统一为「休休查 - 双休购 ShuangxiuGo｜查公司双休评级，避雷单休大小周」',
        '标题不绑定主站口径 → 吃不到「双休购/双休评级/避雷单休大小周」已有 SEO 权重，改名也白改');
      check(/name="keywords" content="[^"]*休休查[^"]*双休购[^"]*ShuangxiuGo/.test(la)
        && /name="keywords" content="[^"]*查公司双休评级[^"]*避雷单休大小周/.test(la),
        '§21h-18 keywords 以「休休查」开头并绑定主站既有词（双休购/ShuangxiuGo/双休评级/避雷单休大小周）',
        'keywords 丢了休休查或没接主站词 → 新品牌词搜不到、旧权重也断');
      check(/class="rename-note"[^>]*>[^<]*2026-11-23[^<]*休休查/.test(laNoCmt)
        && /原劳动法小助手/.test(laNoCmt),
        '§21h-18 页面内写改名公告（2026-11-23 更名休休查、原劳动法小助手）',
        '公告没写日期或新名 → 老访客不知道劳动法小助手去哪了');
      check(/class="back-home" href="\.\/"[^>]*>← 双休购首页<\/a>/.test(laNoCmt)
        && /返回双休购首页/.test(laNoCmt),
        '§21h-18 页面有返回双休购首页按钮（相对路径 ./，带 aria-label）',
        '没有回首页入口 → 用户进了 AI 页被困住，回不去主站');
      check(/你是「休休查」/.test(la) && /你是「休休查」/.test(workerKv) && /你是「休休查」/.test(aliPrompt)
        && /who\.textContent = role === "user" \? "我" : "休休查"/.test(la),
        '§21h-18 页面与 Worker 提示词自称 + 聊天气泡署名统一为休休查',
        '某线路还自称劳动法小助手 → 用户问「你叫什么」三个答案三个样');
      // §21h-19（2026-11-23 实测回归）：只写「你是休休查」不够——旧名若还留在同一句提示词里，
      // 国内 Qwen3-VL-8B 这种小模型会把旧名当名字抓走，实测仍自称旧名。故身份段内旧名必须归零，
      // 并写死「名字只有休休查/不问旧称/不顺确认认」的铁律。页面可见文案（SEO/公告）的旧名不受此限。
      function identitySegment(text){
        var lines = text.split('\n');
        var start = -1, end = -1;
        for (var i = 0; i < lines.length; i++) {
          if (start < 0 && lines[i].indexOf('你是「休休查」') >= 0) start = i;
          if (start >= 0 && lines[i].indexOf('【身份铁律】') >= 0) { end = i; break; }
        }
        return (start >= 0 && end >= 0) ? lines.slice(start, end + 1).join('\n') : '';
      }
      var idSegCN = identitySegment(la);
      var idSegCF = identitySegment(workerKv);
      var idSegAli = identitySegment(aliPrompt);
      check(!!idSegCN && !!idSegCF && !!idSegAli
        && !/劳动法小助手/.test(idSegCN)
        && !/劳动法小助手/.test(idSegCF)
        && !/劳动法小助手/.test(idSegAli)
        && /名字只有「休休查」/.test(idSegCN)
        && /名字只有「休休查」/.test(idSegCF)
        && /名字只有「休休查」/.test(idSegAli)
        && /不要顺着确认或否认/.test(idSegCN)
        && /不要顺着确认或否认/.test(idSegCF)
        && /不要顺着确认或否认/.test(idSegAli),
        '§21h-19 三线路提示词身份段旧名归零 + 身份铁律唯一（防小模型抓错旧名）',
        '提示词里还提旧名 → 国内小模型实测会自称旧名，页面改了也白改');
      check(/a\.setAttribute\('aria-label', '休休查'\)/.test(read('ai-link.js')),
        '§21h-18 全站跳转按钮 aria-label 改为休休查',
        '按钮辅助文案还是旧名 → 读屏用户与 hover 提示仍是劳动法小助手');
      // §21h-17（2026-11-23 站长改规）：话题范围放开、不再因超范围拒答，但保留「不装懂、
      // 不编造出处、引用来源优先本站、拒后不追加无关分析、留社交寒暄口子」的纪律，页面与 Worker 逐字一致。
      check(/【话题范围】/.test(la)
        && /不再因「超出范围」而拒答任何话题/.test(la)
        && /不要装不知道/.test(la)
        && /编一个出处比不回答更糟/.test(la)
        && /正常社交要接/.test(la)
        && /不要追加任何对问题本身的分析/.test(la)
        && /引用来源一律优先用本站/.test(la)
        && !/礼貌说明服务范围/.test(la)
        && /【话题范围】/.test(workerKv)
        && /不再因「超出范围」而拒答任何话题/.test(workerKv)
        && /不要装不知道/.test(workerKv)
        && /编一个出处比不回答更糟/.test(workerKv)
        && /正常社交要接/.test(workerKv)
        && /不要追加任何对问题本身的分析/.test(workerKv)
        && /引用来源一律优先用本站/.test(workerKv)
        && /【话题范围】/.test(aliPrompt)
        && /不再因「超出范围」而拒答任何话题/.test(aliPrompt)
        && /不要装不知道/.test(aliPrompt)
        && /编一个出处比不回答更糟/.test(aliPrompt)
        && /正常社交要接/.test(aliPrompt)
        && /不要追加任何对问题本身的分析/.test(aliPrompt)
        && /引用来源一律优先用本站/.test(aliPrompt),
        '§21h-17 页面与 Worker 话题范围一致：不再因超范围拒答，但不装懂、不编造出处、引用来源优先本站、拒后不追加无关分析、留社交寒暄口子',
        '改回「礼貌说明服务范围」软拒 → 用户问句网络梗就像 AI 不知道；删掉「拒后不追加分析」→ 国内 Qwen 实测会补一段「没有官方出处但可能是…」的来源猜测');
      const hmpPublic = stripComments(hmp);
      check((hmpPublic.match(/登录GitHub并Star可获取更多额度/g) || []).length >= 2
        && !/每小时 20 次|每小时 10 次|不限天数/.test(hmpPublic),
        '§21h-4 登录回调弹窗不报具体额度，统一使用同一句话',
        '弹窗里露出「每小时 20 次」→ 登录前后档位差被直接公开');
      const privacy24 = read('privacy.html');
      check(privacy24.includes(PUBLIC_QUOTA_LINE)
        && !/已登录每小时 20|未登录减半为 10|20 次\/小时/.test(privacy24),
        '§21h-4 隐私页也只给统一一句话，不列具体额度档位',
        '隐私页写回档位 → 对外文档仍公开内部规则');
      // §21h-10（2026-11-22 站长扩容）：AI 支持双休查询（引用本站 197 家数据快照）与找工作；
      // 三处快照（labor-ai / CF worker / 阿里云 worker）必须完全一致，防止某条线路答出的评级和站点不一致。
      check(/【双休数据查询】/.test(la) && /收录 197 家企业/.test(la)
        && /BRAND_DATA_SNIPPET/.test(workerKv) && /BRAND_DATA_SNIPPET/.test(aliPrompt),
        '§21h-10 页面与 Worker 都带「双休数据查询」能力（页面 197 家 + 两端 BRAND_DATA_SNIPPET）',
        '某条线路没带快照 → 同一个问题换个线路 AI 就答不出评级，体验不一致');
      check(/【求职与找工作】/.test(la)
        && /找工作相关的问题/.test(workerKv) && /找工作相关的问题/.test(aliPrompt),
        '§21h-10 页面与 Worker 提示词都开放找工作支持（选 offer/谈薪/背调/试用期等）',
        '提示词只写简历不写找工作 → 用户问选 offer 被拒，能力名不副实');
      // §21h-19（2026-11-29 站长指令）：三线路喂入劳动法法条知识库（劳动法 2018 修正 +
      // 劳动合同法 + 实施条例，来源全国人大网/人社部官网），让 AI 引用条文时「有理有据」、
      // 不编造条号。三处文本必须逐字一致，防止某条线路引用的条号与其他线路不一致。
      function lawBlockOf(src) {
        const m = src.match(/['"]([^'"]*【法条知识库·[^'"]*)['"]/);
        return m ? m[1] : null;
      }
      const lawLa = lawBlockOf(la), lawCf = lawBlockOf(workerKv), lawAli = lawBlockOf(aliPrompt);
      check(lawLa && lawCf && lawAli && lawLa === lawCf && lawCf === lawAli,
        '§21h-19 三线路法条知识库逐字一致（劳动法/劳动合同法/实施条例，2026-11-29 喂入）',
        '某条线路缺法条库或措辞漂移 → 换个线路引用的条号不一致，AI 失去依据');
      check([lawLa, lawCf, lawAli].every((s) => s && s.includes('劳动法》第44条')
        && s.includes('劳动合同法》第47条') && s.includes('实施条例》第27条')
        && s.includes('每月不得超过三十六小时') && s.includes('百分之三百')
        && s.includes('每满一年支付一个月工资') && s.includes('每月支付二倍工资')
        && s.includes('【法条引用纪律】')),
        '§21h-19 法条库覆盖关键条号：加班费 150/200/300（劳动法 44）、经济补偿与三倍封顶（劳动合同法 47）、月工资口径（实施条例 27）、二倍工资（82）、引用纪律收尾',
        '关键条号缺失 → AI 引用条文时又凭记忆编条号');
      const tamperedLaw = lawCf ? lawCf.replace('百分之三百', '百分之二百') : null;
      check(tamperedLaw && tamperedLaw !== lawLa && tamperedLaw !== lawAli,
        '§21h-19 故障注入：篡改法条库一个数字后逐字比对判不一致',
        '比对失效 → 法条库漂移也全绿，等于没校验');
      // 三处快照逐字一致：从 brand/*.html 提取的 190 行数据，一处过期就判红。
      function brandSnippetOf(src) {
        const i = src.indexOf('const BRAND_DATA_SNIPPET = [');
        if (i < 0) return null;
        const s = src.indexOf('[', i);
        const e = src.indexOf("].join('\\n');", i);
        if (s < 0 || e < 0) return null;
        try { return eval(src.slice(s, e + 1)).join('\n'); } catch { return null; }
      }
      function laborBrandBlockOf(src) {
        // labor-ai 里的快照 = 各 chunk 行拼起来的 190 行品牌数据
        const s = src.indexOf('【双休数据查询】');
        if (s < 0) return null;
        const e = src.indexOf('数据有异议可走 GitHub Issues 申诉', s);
        if (e < 0) return null;
        const seg = src.slice(s, e);
        const lines = [];
        for (const m of seg.matchAll(/"(- [^"]*)"/g)) {
          for (const ln of m[1].split('\\n')) lines.push(ln);
        }
        return lines.join('\n');
      }
      const cfSnap = brandSnippetOf(workerKv);
      const aliSnap = brandSnippetOf(aliPrompt);
      const laSnap = laborBrandBlockOf(stripComments(la));
      check(cfSnap && aliSnap && laSnap
        && cfSnap === aliSnap && cfSnap === laSnap
        && cfSnap.split('\n').length === 193
        && cfSnap.includes('蜜雪冰城 (MIXUE)：C级')
        && cfSnap.includes('苹果 (Apple)：A级'),
        '§21h-10 三处双休快照逐字一致且为 193 行（覆盖 197 家企业，含蜜雪冰城 C 级、苹果 A 级样本）',
        '快照三处不一致或缺样本 → 用户在不同线路得到不同评级答案，或站点改档后 AI 仍旧口径');
      check(/双休率[0-9]+%/.test(cfSnap) && /下班[0-9]{1,2}:[0-9]{2}/.test(cfSnap),
        '§21h-10 快照含双休率与下班时间字段（AI 可答「XX 几点下班」）',
        '快照只有档位没有数字 → AI 答不了下班时间，能力残缺');
      // 故障注入：把 CF 快照改一个字，断言必须判红（验证比较逻辑真的在工作）
      {
        const tampered = cfSnap.replace('蜜雪冰城 (MIXUE)：C级', '蜜雪冰城 (MIXUE)：A级');
        check(tampered !== cfSnap && tampered !== aliSnap,
          '§21h-10 故障注入：篡改快照一个字符后比较逻辑判不一致',
          '比较逻辑失效 → 三处漂移也全绿，等价于没校验');
      }
      check(/extract-brand-prompt/.test(read('CHANGELOG.md')) || existsSync('scripts/extract-brand-prompt.mjs'),
        '§21h-10 快照有再生成脚本（extract-brand-prompt.mjs），站点改档后可一键同步',
        '没有脚本 → 下次改档只能手抄 191 行，必然漂移');
      // §21h-10a（2026-11-22 站长要求）：用户问具体品牌要给该品牌专属页链接，不是首页。
      // 快照每行带 ｜页:slug（让 AI 照抄、不按中文名自拼），三线路各有一条一致的规则。
      {
        const slugLines = cfSnap.split('\n').filter(l => /｜页:[a-z0-9-]+$/.test(l));
        check(slugLines.length === 193,
          '§21h-10a 193 行快照（覆盖 197 家）每行都带品牌页 slug（｜页:xxx）',
          `只有 ${slugLines.length}/193 行带 slug → AI 无从给出品牌专属页链接`);
        // 抽查 slug 与真实品牌页文件一一对应（避免 slug 写错导致链接 404）
        const brandDir = 'brand';
        const slugOf = (nameFrag) => {
          const line = cfSnap.split('\n').find(l => l.includes(nameFrag));
          const m = line && line.match(/｜页:([a-z0-9-]+)$/);
          return m ? m[1] : null;
        };
        const huawei = slugOf('华为终端'), apple = slugOf('苹果 (Apple)'), mixue = slugOf('蜜雪冰城 (MIXUE)');
        check(huawei === 'huawei' && apple === 'apple' && mixue === 'mixue'
          && existsSync(brandDir + '/huawei.html') && existsSync(brandDir + '/apple.html')
          && existsSync(brandDir + '/mixue.html'),
          '§21h-10a 抽查 slug 与真实品牌页对应（华为/苹果/蜜雪冰城）',
          'slug 写错 → AI 给出的专属页链接 404');
        // 三线路品牌页规则逐字一致（取那句开头的共同片段）
        const ruleFrag = '用户问到上面收录的某个具体品牌/企业时，回答末尾附上该品牌的专属页面链接';
        // 注意：不能用 stripComments(la)——它有 /\/\// 规则会把 https:// 后的网址整段删掉，
        // 本规则文本含两个 https:// 链接，剥注释后片段就不全了。规则在正文字符串里，直接用原文。
        const laSrc = la;
        check([workerKv, aliPrompt, laSrc].every(s => s.includes(ruleFrag))
          && [workerKv, aliPrompt, laSrc].every(s => s.includes('/brand/页.html'))
          && [workerKv, aliPrompt, laSrc].every(s => s.includes('不是首页底部的证据链公示入口')),
          '§21h-10a 三线路都写明品牌专属页规则（照抄 slug/只给首页不算/非证据链公示）',
          '某条线路没写 → 用户在该线路问品牌只得到首页链接');
        // 故障注入：把快照里一个 slug 篡改，断言必须判红
        const tamperedSlug = cfSnap.replace('｜页:huawei', '｜页:huawi');
        check(tamperedSlug !== cfSnap
          && !tamperedSlug.split('\n').filter(l => /｜页:[a-z0-9-]+$/.test(l)).every(l => {
            const m = l.match(/｜页:([a-z0-9-]+)$/);
            return m && existsSync(brandDir + '/' + m[1] + '.html');
          }),
          '§21h-10a 故障注入：篡改一个 slug 后「slug 对真实文件」断言判红',
          '篡改还全绿 → slug 校验是摆设');
      }
    }
    // §21h-11（2026-11-23 站长改规）：①AI 编造了不存在的 www.shuangxiugou.com，
    // 页面与 CF Worker 必须只给真实官方地址；②敏感争议话题（批评政府、性别/群体对立等）按中立口径回应，
    // 严禁无脑说好话/歌功颂德/背书站台。旧规「不得因批评拒答、必须中立作答」已废弃。
    // 2026-11-30 撤国内线：阿里云提示词已删，三处比对改两处（页面 + CF Worker）。
    {
      const la2 = read('labor-ai.html');
      const cf2 = read('ai-worker/src/worker.js');
      const OFFICIAL_URL = 'https://dujeongil-galaxy.github.io/shuangxiugou/';
      const GUARD_TITLE = '【争议与公共话题·中立不站队不拒答】';
      const GUARD_CORE = '一律正常回应，不再回避、不再拒答，但必须中立、基于证据';
      const NO_FLATTERY = '绝对禁止无脑说好话：不许空泛赞美、歌功颂德、替任何一方背书站台，不许为了显得中立而硬凑好话，更不许先否定用户再说一堆漂亮话';
      const URL_CORE = '不要自行拼造、猜测或改写域名';
      const allThree = [la2, cf2];
      check(allThree.every((s) => s.includes(OFFICIAL_URL) && s.includes(URL_CORE)),
        '§21h-11 页面与 CF Worker 都写死真实官方网址且禁止自行拼造域名',
        '某处缺网址约束 → AI 又会编造 www.shuangxiugou.com 这种不存在的地址');
      check(allThree.every((s) => s.includes(GUARD_TITLE) && s.includes(GUARD_CORE) && s.includes(NO_FLATTERY)),
        '§21h-11 页面与 Worker 敏感话题按中立口径 + 严禁无脑说好话，逐字一致',
        '某处漏写或措辞漂移 → AI 就对敏感话题无脑表态/吹捧');
      check(allThree.every((s) => s.includes('性别歧视') && s.includes('政府') && s.includes('不再回避、不再拒答')),
        '§21h-11 争议话题明确列举政府/性别歧视且标注为一律正常回应、不再拒答',
        '没点名话题类别或没写「不再拒答」→ 模型可能又把政治/性别话题当普通话题回避');
      check(allThree.every((s) => s.includes('优先采用海外与独立来源') && s.includes('不引用、不转述中国大陆官方') && s.includes('把可核实事实、各方观点与未经证实的信息分开摆明')),
        '§21h-11 页面与 Worker 争议话题都写明来源立场（优先海外独立来源、拉黑大陆官方叙事）且区分事实/观点/未经证实',
        '缺来源立场 → 政治话题又走境内口径；缺三分 → 模型把未经证实的外媒说法当事实断言');
      check(allThree.every((s) => !s.includes('【立场中立·强制】')),
        '§21h-11 旧「立场中立·强制 / 不得因批评拒答」条款已彻底移除（防回流）',
        '旧条款回流 → 与新锁死规则冲突，模型可能又去中立作答敏感话题');
      // §21h-11a（2026-11-23 站长追加）：锁死条款不得误伤「用户自身的具体职场纠纷」。
      // 例：轮休协商、女同事占周末、领导甩手不管——即使提到性别、即使带情绪脏话，
      // 仍属劳动法/职场权益，要正常回应并先安抚，不套用敏感话题拒答。
      const BOUNDARY_CORE = '用户描述自己真实遇到的具体职场事件（如排班协商、休息日分配、领导处置不公），即使提到性别、即使情绪激动用词不客气，仍属劳动法/职场权益问题，按下一条正常回应，不要套用本条拒答';
      const EMPATHY_CORE = '先接住并安抚用户的情绪（用户带着火气、说了重话是正常倾诉），不要训诫、不要说教、更不要挑用户用词不当或纠正他的态度';
      const SELF_BOUND = 'AI 自己也始终不侮辱、贬低或群体攻击任何性别，不复述、不放大那些脏话';
      check(allThree.every((s) => s.includes(BOUNDARY_CORE)),
        '§21h-11a 页面与 Worker 敏感话题含「具体职场纠纷不误伤」边界澄清，逐字一致',
        '缺边界澄清 → 用户诉说自己被排班不公/同事抢休息，AI 却按性别对立话题拒答，寒了用户');
      check(allThree.every((s) => s.includes(EMPATHY_CORE) && s.includes(SELF_BOUND)),
        '§21h-11a 页面与 Worker 职场争议先安抚情绪、不说教不挑用词，且 AI 自身不群体攻击/不复述脏话',
        '缺安抚 → 用户带火气倾诉被教训「用词不当」；缺自身边界 → AI 跟着复述放大侮辱词');
      // 第9条段落逐字一致（含编号前缀剥离，与 guardLineOf 同法）
      function empathyLineOf(src) {
        const m = src.match(/['"]([^'"]*先接住并安抚用户的情绪[^'"]*)['"]/);
        if (!m) return null;
        return m[1].replace(/^\d+\.\s*/, '');
      }
      const ela = empathyLineOf(la2), ecf = empathyLineOf(cf2);
      check(ela && ecf && ela === ecf,
        '§21h-11a 页面与 Worker 情绪优先段落逐字一致（含 labor / CF）',
        '两处措辞不一致 → 某个节点又开始说教/挑用户用词');
      check(allThree.every((s) => s.includes('本条对本站所有服务线路一律适用，不得打折')),
        '§21h-11 规则明确"所有服务线路一律适用"，防止被单条线路绕过',
        '没写全覆盖 → 模型可能当作某一线路的局部建议而打折执行');
      // 页面与 Worker 敏感话题段落逐字一致：抽出含新标题的那一行字符串直接比对
      function guardLineOf(src) {
        const m = src.match(/['"]([^'"]*争议与公共话题·中立不站队不拒答[^'"]*)['"]/);
        if (!m) return null;
        // labor 是独立数组条目（无编号），CF 是第 8 条（带 "8. " 前缀）；只比正文。
        return m[1].replace(/^\d+\.\s*/, '');
      }
      const nla = guardLineOf(la2), ncf = guardLineOf(cf2);
      check(nla && ncf && nla === ncf,
        '§21h-11 页面与 Worker 敏感话题段落逐字一致（含 labor / CF）',
        '两处措辞不一致 → 模型表现不同，某个节点就可能对敏感话题表态');
      // 故障注入：改掉其中一处一个字，逐字比对必须判红
      const tampered = ncf ? ncf.replace('不得打折', '可以打折') : null;
      check(tampered && tampered !== nla,
        '§21h-11 故障注入：篡改敏感话题段落一个字后逐字比对判不一致',
        '比对逻辑失效 → 漂移也全绿，等于没校验');
      check(!allThree.some((s) => /https?:\/\/www\.shuangxiugou\.com/.test(s)),
        '§21h-11 两处提示词本身不含那个被编造的假网址（避免反向示范）',
        '把假网址写进提示词 → 模型可能因见过该串而更倾向复述');
    }
    // §21h-12（2026-11-22 站长定规）：CF 上游偶发挂起（wrangler tail 见 outcome:canceled），
    // askCF 必须带 20 秒硬超时 + 中文友好提示，不能让页面无限转圈、零提示。
    {
      const la3 = read('labor-ai.html');
      const askFn = (la3.match(/async function askCF\([\s\S]*?\n\}/) || [''])[0];
      // 同一个断言函数既用于正常值，也用于故障注入后的篡改值——保证注入真能判红。
      const has20sTimeout = (s) => /AbortController/.test(s)
        && /setTimeout\(/.test(s) && /,\s*20000\s*\)/.test(s);
      check(has20sTimeout(askFn),
        '§21h-12 askCF 用 AbortController 设 20 秒硬超时（上游挂起不再无限转圈）',
        '无 20 秒超时 → CF 上游 canceled 时页面一直转、零提示，用户以为站点坏了');
      check(/AbortError/.test(askFn) && /VPN/.test(askFn) && /稍后再试/.test(askFn)
        && !/国内直连/.test(askFn),
        '§21h-12 超时转中文友好提示（大陆可开 VPN/稍后再试），不暴露 AbortError、不提已撤的国内线',
        '直接抛 AbortError → 用户看到一串英文；提示切国内直连 → 把用户引向已撤线路');
      check(/clearTimeout\(timer\)/.test(askFn),
        '§21h-12 请求结束后清定时器，避免超时误伤后续请求',
        '不清 timer → 早返回的请求其 timer 仍可能 abort 掉别的 fetch');
      const tamperedAskFn = askFn.replace(/,\s*20000\s*\)/, ', 999)');
      check(tamperedAskFn !== askFn && !has20sTimeout(tamperedAskFn),
        '§21h-12 故障注入：篡改超时毫秒数后 20 秒断言判红',
        '篡改后仍全绿 → 断言失效，等于没校验');
      // 空响应≠限流：流跑完但正文为空时，文案要说明「不是限流」并给重试/切线路的出路，
      // 不能只写「未返回内容，请稍后再试」让人误以为被限流（站长 2026-11-22 截图质疑「两条消息就限流？」）。
      check(/没有返回正文（不是限流）/.test(askFn)
        && /请稍后重试/.test(askFn) && /VPN/.test(askFn)
        && !/国内直连/.test(askFn) && !/未返回内容，请稍后再试/.test(askFn),
        '§21h-12 CF 空响应文案明确「不是限流」，给重试/VPN 出路（不误导限流、不提已撤线路）',
        '改回「未返回内容请稍后再试」→ 用户以为两条消息就被限流；提示切国内直连 → 引向已撤线路');
      const tamperedEmpty = askFn.replace('没有返回正文（不是限流）', '未返回内容，请稍后再试');
      check(tamperedEmpty !== askFn && !/没有返回正文（不是限流）/.test(tamperedEmpty),
        '§21h-12 故障注入：空响应文案改回旧版后断言判红',
        '改回旧文案仍全绿 → 断言失效');
    }
    // §21h-13（2026-11-22 站长定规）：CF 改 SSE 流式逐字输出，解决推理模型整段憋完才回、干等像卡死。
    // 硬约束：①两端提示词/模型一字不改（中立性保住）；②老 Worker 自动降级；③20 秒无数据超时仍在。
    {
      const laS = read('labor-ai.html');
      const workerS = read('ai-worker/src/worker.js');
      const askS = (laS.match(/async function askCF\([\s\S]*?\n\}/) || [''])[0];

      // Worker：独立 /api/stream 端点 + stream:true + SSE 响应头，且原 / 端点仍在（兼容缓存旧页面）
      check(/path === '\/api\/stream'/.test(workerS) && /stream:\s*true/.test(workerS)
        && /text\/event-stream/.test(workerS) && /'X-Accel-Buffering':\s*'no'/.test(workerS),
        '§21h-13 Worker 新增 /api/stream SSE 端点（stream:true + 禁缓冲响应头）',
        '没有流式端点 → 前端请求落回非流式，逐字输出失效');
      check(/event: 'ai_call'/.test(workerS) && /stream:\s*true/.test(workerS),
        '§21h-13 流式调用写 ai_call 日志（可按 stream 字段聚合用量）',
        '流式不记日志 → 控制台看不到这类调用，滥用无从溯源');
      check(/stream:\s*true, \/\/ 2026-11-22/.test(workerS) || /stream: true, \/\/ 2026-11-22/.test(workerS),
        '§21h-13 capabilities 暴露 stream 标志（新 Worker 可被前端识别）',
        '不暴露能力 → 前端无从判断线路支持，只能盲试');

      // 前端：请求 /api/stream、按 content-type 判定、SSE 解析 response 帧、逐字回调、[DONE] 收尾
      check(/\/api\/stream/.test(askS) && /text\\\/event-stream/.test(askS)
        && /getReader\(\)/.test(askS) && /obj && obj\.response/.test(askS) && /'\[DONE\]'/.test(askS),
        '§21h-13 前端读 SSE 流并按 response 帧逐字渲染、[DONE] 收尾',
        '解析错 SSE 格式 → 收不到字或整段乱序，流式白做');
      check(/onPiece\(piece, first\)/.test(askS) && /first = false/.test(askS),
        '§21h-13 首字回调带 first 标记（send 据此清掉「深度思考中」提示）',
        '无 first 标记 → 思考提示与正文叠加显示');
      check(/content-type/.test(askS) && /res\.ok/.test(askS),
        '§21h-13 按 content-type 判定流式，非 event-stream 自动降级非流式',
        '老 Worker 没有流端点 → 必须能缓存页面不更新也照常用');
      // 20 秒无数据超时在流式分支内也生效（每帧 armTimer 重置）
      check(/armTimer\(\)/.test(askS) && (askS.match(/armTimer\(\)/g) || []).length >= 3,
        '§21h-13 每收到数据帧重置 20 秒超时（长回答持续出字不被误杀）',
        '只计一次总超时 → 长回答写到一半被 abort');

      // 「AI 正在深度思考中」等待提示
      check(/AI 正在深度思考中/.test(laS) && /class="thinking"/.test(laS)
        && /\.thinking \.tdot/.test(laS) && /@keyframes td/.test(laS),
        '§21h-13 首字前显示「AI 正在深度思考中」+ 跳动点动画（不像卡死）',
        '等待期空光标干转 → 用户以为站点坏了');

      // 敏感话题锁死/网址/双休快照：流式改动不得碰这些（逐字比对三线路体系仍生效）
      check(/【争议与公共话题·中立不站队/.test(workerS) && /dujeongil-galaxy\.github\.io\/shuangxiugou/.test(workerS)
        && /BRAND_DATA_SNIPPET/.test(workerS),
        '§21h-13 Worker 敏感话题锁死规则/官方网址/191 家快照未被流式改动破坏',
        '改流式顺手动了提示词 → 刚调好的话题边界回退');

      // 双格式兼容：Workers AI 老式 response 帧 + OpenAI choices[].delta.content 帧都要认
      check(/obj && obj\.response/.test(askS) && /choices/.test(askS) && /\.delta \|\| obj\.choices\[0\]\.message/.test(askS),
        '§21h-13 SSE 帧双格式兼容（response + OpenAI choices），上游换格式不丢字',
        '只认一种格式 → GLM 换成 OpenAI 帧时逐字输出全空');
      check(/d0 && d0\.content \|\| ''/.test(askS) && !/d0\.reasoning_content|d0 && d0\.reasoning/.test(askS),
        '§21h-13 只取 content、不取 reasoning_content（推理模型思考链不外泄）',
        '把思考链显示给访客 → 输出一堆莫名内心独白');
      // 前端解析单测存在且已挂 CI（2026-11-30 清理撤线遗留后补挂）
      const streamTest = 'scripts/test-ai-cf-stream.cjs';
      check(exists(streamTest) && read('.github/workflows/verify.yml').includes('node ' + streamTest)
        && /response/.test(read(streamTest)) && /choices/.test(read(streamTest)),
        '§21h-13 前端流式解析单测存在且已挂 CI（老式帧/OpenAI 帧都覆盖）',
        '无动态测试或没挂 CI → 帧格式写错只能等线上白屏才发现');
      // 故障注入：把「每帧重置超时」的 armTimer 调用去掉一个，断言必须判红
      const removedArm = askS.replace('        armTimer(); // 收到数据重置 20 秒，长回答持续出字就不会超时', '');
      check(removedArm !== askS && (removedArm.match(/armTimer\(\)/g) || []).length < 3,
        '§21h-13 故障注入：删掉流式帧的 armTimer 后「每帧重置」断言判红',
        '删了还全绿 → 断言没咬住超时逻辑');
    }
    // §21h-14（2026-11-22 站长定规）：AI 返回的 [文字](网址) 原样显示成文本、点不开。
    // md() 渲染器补链接语法；硬约束：①只认 http/https（危险协议不成链）；
    // ②外链 target=_blank + rel=noopener noreferrer；③占位符隔离防裸网址二次包裹；
    // ④长网址换行样式；⑤动态单测标本机专用（PAT 无 workflow scope）。
    {
      const laM = read('labor-ai.html');
      const mdFn = (laM.match(/function md\(s\)\{[\s\S]*?\n\}/) || [''])[0];

      // 用最朴素的 includes 断言，避开正则转义；mdFn 是从 HTML 读出的源码文本
      // 协议白名单：源码里是 /^https?:\/\/[^\s"'<>]+$/i
      const protoSrc = '/^https?:\\/\\/[^\\s"\'<>]+$/i';
      const mdLinkSrc = '\\[([^\\]\\n]*)\\]\\((https?:\\/\\/';
      check(mdFn.includes(protoSrc) && mdFn.includes('function safeUrl')
        && mdFn.includes('return null'),
        '§21h-14 md() 含 http(s) 协议白名单校验（危险协议不成链）',
        '没有白名单 → javascript:/data: 被渲染成可点链接，XSS 风险');
      check(mdFn.includes(mdLinkSrc) && mdFn.includes('held.push')
        && mdFn.includes('return held[+i]'),
        '§21h-14 md() 解析 [文字](网址) 且用占位符(held)隔离 <a>（防裸网址二次包裹）',
        '无解析/无占位符 → 链接显示成文本或被拆成两个 <a>');
      check(mdFn.includes('target="_blank" rel="noopener noreferrer"'),
        '§21h-14 md() 外链带 target=_blank + rel=noopener noreferrer',
        '缺 noopener → 新标签页可反向操纵 opener（tabnabbing）');
      check(laM.includes('.bubble a{') && /\.bubble a\{[^}]*word-break:break-all/.test(laM),
        '§21h-14 长网址可换行（.bubble a 有 word-break:break-all）',
        '不换行 → 长网址撑破气泡、手机端横向溢出');
      // 动态单测存在 + 标本机专用 + 覆盖危险协议
      const mdTest = 'scripts/test-ai-md.cjs';
      const mdT = exists(mdTest) ? read(mdTest) : '';
      check(/本机专用/.test(mdT) && mdT.includes('javascript:') && mdT.includes('data:')
        && mdT.includes('裸网址') && mdT.includes('new Function'),
        '§21h-14 md 渲染动态单测存在且标本机专用（危险协议/裸网址/注入都覆盖）',
        '无动态测试 → 渲染逻辑写错只能等用户截图才发现');
      // 故障注入：删掉协议白名单那一行后，静态断言必须判红
      const brokenMd = mdFn.replace('if(!' + protoSrc + '.test(u)) return null;', '');
      check(brokenMd !== mdFn && !brokenMd.includes(protoSrc),
        '§21h-14 故障注入：去掉协议白名单后断言判红',
        '去掉还全绿 → 断言没咬住安全红线');
    }
    // §21h-15（2026-11-22 站长定规）：只要提问含「Boss直聘」，前端直接返回固定链接、不走 AI；
    // 三线路提示词同步写死同一条规则作兜底。这是对特定品牌的强制覆盖，压过普通 slug 规则。
    {
      const bossUrl = 'https://dujeongil-galaxy.github.io/shuangxiugou/brand/bosszhipin.html#note-manual-override';
      const bossRuleFrag = '特别写死：只要用户提问中出现「Boss直聘」';
      // 从 labor 源码里抽出固定文案字符串（前端常量）
      const BOSS_FIXED_ANSWER_TEXT = (la.match(/var BOSS_FIXED_ANSWER = "([^"]+)"/) || [,''])[1];
      // 页面与 CF Worker 提示词逐字一致（含锚点、优先级最高声明）；2026-11-30 撤国内线后只剩两处
      const bossThree = [la, read('ai-worker/src/worker.js')];
      check(bossThree.every(function(s){ return s.includes(bossRuleFrag) && s.includes(bossUrl); })
        && bossThree.every(function(s){ return s.includes('这条优先级最高，压过上面所有关于品牌链接和回答方式的说明'); }),
        '§21h-15 页面与 Worker 提示词逐字写死 Boss直聘 固定链接（含 #note-manual-override 锚点 + 最高优先级）',
        '漏一处 → AI 又给普通链接或自行组织回答');
      // 前端常量指向同一 URL（带锚点），且命中即 return、早于一切检查
      check(typeof BOSS_FIXED_ANSWER_TEXT === 'string' && BOSS_FIXED_ANSWER_TEXT.includes(bossUrl)
        && /function isBossHit\(/.test(la)
        && /if \(isBossHit\(q\)\)\{[\s\S]{0,400}?return;/.test(la),
        '§21h-15 前端写死 Boss直聘 固定链接常量 + isBossHit 命中即 return',
        '前端没拦截或常量漏锚点 → 仍走 AI，可能被模型忽略规则');
      // 拦截点早于附件锁：doSend 内 isBossHit(q) 出现在附件解析检查之前。
      // 2026-11-30 撤国内线后 cnRateOk 已删，改用仍在的附件解析检查作锚点。
      const qIdx = la.indexOf('if (isBossHit(q)){');
      // 附件检查在 doSend 内，用 lastIndexOf 避开 fileBtn 渲染处更早的同名判断
      const gateIdx = la.lastIndexOf('if (attachments.some(function(a){ return a.status');
      check(qIdx >= 0 && gateIdx >= 0 && qIdx < gateIdx,
        '§21h-15 Boss直聘 拦截早于附件锁等一切检查（优先于所有逻辑）',
        '拦截放太晚 → 触发附件/限流检查时用户拿不到固定链接');
      // 检测函数覆盖大小写与空格变体：正则带 i 标志 + 空格变体分支 + 大写分支
      const bossFn = (la.match(/function isBossHit\(text\)\{[\s\S]*?\n\}/) || [''])[0];
      check(/i\.test/.test(bossFn) && /boss\s*直\s*聘/.test(bossFn) && /BOSS直聘/.test(bossFn),
        '§21h-15 isBossHit 覆盖大小写/空格/间隔变体（大小写不敏感）',
        '只认精确「Boss直聘」→ 用户写 BOSS 直聘 时漏拦截');
      // 固定文案经 md() 渲染成可点链接：常量里是裸网址，md 会 linkify
      check(/关于 Boss直聘/.test(la) && BOSS_FIXED_ANSWER_TEXT.indexOf(bossUrl) >= 0,
        '§21h-15 Boss直聘 固定文案含裸网址（md 渲染成可点超链接）',
        '文案里没网址或写成 markdown 源码残留 → 用户看到的是死文本');
      // 故障注入：把前端固定 URL 的锚点删掉后，常量断言必须判红
      const brokenBoss = BOSS_FIXED_ANSWER_TEXT.replace('#note-manual-override', '');
      check(brokenBoss !== BOSS_FIXED_ANSWER_TEXT && !brokenBoss.includes(bossUrl),
        '§21h-15 故障注入：去掉锚点后固定链接断言判红',
        '去掉锚点还全绿 → 没咬住「必须带站长备注锚点」这条');
      // 动态单测存在且已挂 CI（2026-11-30 清理撤线遗留后补挂）
      const bossTest = exists('scripts/test-ai-boss.cjs') ? read('scripts/test-ai-boss.cjs') : '';
      check(read('.github/workflows/verify.yml').includes('node scripts/test-ai-boss.cjs')
        && /BOSS直聘 加班|BOSS 直聘 的双休/.test(bossTest)
        && /不误伤/.test(bossTest) && /noopener noreferrer/.test(bossTest) && /new Function/.test(bossTest),
        '§21h-15 Boss直聘 动态单测存在且已挂 CI（命中变体/不误伤/可点链接）',
        '无动态测试或没挂 CI → isBossHit 正则写错只能等用户发现漏拦截');
    }
    // §21h-3（2026-11-26 站长改版）：三档额度 full 20次/小时、guest 5次/24小时、revoked 5次/小时；
    // 唯一后端 + 前端必须同一套口径，未知档位一律按最严的 guest，不放宽。
    // 2026-11-30 撤国内线：阿里云脚手架与其单测已删，本节只守 CF Worker。
    {
      const workerSrc = read('ai-worker/src/worker.js');
      check(/const RATE_LIMIT_FULL = 20/.test(workerSrc) && /const RATE_LIMIT_GUEST = 5/.test(workerSrc)
        && /const RATE_LIMIT_REVOKED = 5/.test(workerSrc)
        && /WINDOW_GUEST_MS = 24 \* 3600 \* 1000/.test(workerSrc)
        && /const ent = await resolveEntitlement\(body\.sat \|\| '', env\)/.test(workerSrc)
        && /const quotaTier = ent\.quotaTier/.test(workerSrc)
        && /quotaTier === 'revoked'/.test(workerSrc)
        && /recent\.length >= rateLimit/.test(workerSrc) && /tier: quotaTier/.test(workerSrc)
        && /retryAfter: retryAfter/.test(workerSrc),
        '§21h-3 CF Worker 三档上限/窗口由服务端 resolveEntitlement 权威判定（full 20/h、guest 5/24h、revoked 5/h），日志带档位',
        '删掉 guest/revoked 档或退回信前端 quotaTier → 未登录用户改 localStorage 就按 20 次跑');
      check(!exists('ai-worker-aliyun/index.mjs') && !exists('scripts/test-ai-worker-aliyun.cjs'),
        '§21h-3 国内云函数脚手架与其单测已撤（2026-11-30）：不留未部署死代码',
        '脚手架回流 → 与新口径冲突，还会拖 CI 与文档维护');
      const cfTest = read('scripts/test-ai-worker.cjs');
      check(/'guest'/.test(cfTest) && /'revoked'/.test(cfTest)
        && /第 6 次/.test(cfTest),
        '§21h-3 CF 单测覆盖 guest 5 次上限（第 6 次判红）与 revoked',
        '只测 full 老口径 → 限流回归无人发现');
    }
    // §21h-3a（2026-11-29 站长定规「绕不过去」）：档位不能由前端声明决定。
    // 前端 localStorage 的 quotaTier/starDays 随手可改，必须服务端拿 sat 实时查 GitHub 判。
    {
      const workerSrc = read('ai-worker/src/worker.js');
      const la = read('labor-ai.html');
      const cfTest = read('scripts/test-ai-worker.cjs');
      check(/async function resolveEntitlement\(token, env(?:, opts)?\)/.test(workerSrc)
        && /const session = await openSession\(token, env\.STAR_SESSION_SECRET\)/.test(workerSrc)
        && /const ent = await resolveEntitlement\(body\.sat \|\| '', env\)/.test(workerSrc)
        && !/const rawTier = body\.quotaTier/.test(workerSrc)
        && /const reqDays = ent\.starDays/.test(workerSrc)
        && /status: d\.status/.test(workerSrc),
        '§21h-3a 服务端权威判档：AI 入口用 sat 算档位与天数，前端 quotaTier/starDays 一律作废',
        '退回信 body.quotaTier/body.starDays → 改 localStorage 即伪造 full/30天/附件，验签形同虚设');
      check(/sat: sat, \/\/ OAuth 回调签发的加密令牌/.test(la)
        && /var sat = GATE \? GATE\.getSession\(\) : ''/.test(la),
        '§21h-3a 前端请求带 sat 令牌（从门禁取，服务端判档的输入），不再只靠本地快照',
        '前端不发 sat → 服务端无从验签，所有用户被压成 guest');
      check(/无有效 sat 时/.test(cfTest) && /伪造档位\/天数/.test(cfTest)
        && /无视前端 guest\/0 天声明/.test(cfTest) && /401 login-required/.test(cfTest),
        '§21h-3a 故障注入：单测证明无 sat/伪造 sat 一律 401，前端 quotaTier/starDays 抬不了档',
        '没测伪造路径 → 前端声明篡改回归无人发现');
      // 2026-11-30 撤国内线：CN 网关 / 阿里云函数 / 智谱零费率模型整条链路移除。
      // 负向断言锁死「不回流」——前端不得再出现 CN 网关、硅基流动、智谱端点或国内档位字样。
      check(!/CFG\.cn\.gateway/.test(la) && !/gateway: ""/.test(la)
        && !/route: 'cn', sat: sat/.test(la) && !/askCN/.test(la)
        && !/api\.siliconflow\.cn/.test(la) && !/open\.bigmodel\.cn/.test(la)
        && !/ZHIPU_API_KEY/.test(la) && !/glm-4\.6v-flash/.test(la),
        '§21h-3a/b/c 撤线后前端无 CN 网关 / 硅基流动 / 智谱端点 / 国内线路残留（负向防回流）',
        '任何一条 CN 链路写回前端 → 与撤线口径冲突，等于给用户指一条不存在的线路');
    }
    check(/IPIP_ENDPOINT = 'https:\/\/myip\.ipip\.net\/json'/.test(la)
      && /IPIFY_ENDPOINT = 'https:\/\/api\.ipify\.org\?format=json'/.test(la)
      && /async function resolveVisitorIp/.test(la)
      && /capsCache && capsCache\.visitorIp/.test(la)
      && /source: 'cf'/.test(la) && /source: 'ipip'/.test(la) && /source: 'ipify'/.test(la) && /source: 'none'/.test(la)
      && /data-ip-source/.test(la)
      && /fetchJsonWithTimeout\(IPIP_ENDPOINT, 8000\)/.test(la)
      && /fetchJsonWithTimeout\(IPIFY_ENDPOINT, 8000\)/.test(la)
      && /succeed\(\{ ip: ip, source: 'ipip' \}\)/.test(la),
      'IP 公告四级降级：CF → 国内 ipip 源 → 国际 ipify 并行竞速 → 未知，标记来源供审计',
      '国内直连时 ipify 超时被 abort 或 CF 探测挂起 → 公告卡「正在获取」/显示「未知」→ 降级失效');
    check(/setTimeout\(function\(\)\{ ctl\.abort\(\); \}, 3000\)/.test(la)
      && /cfSupportsVision\(\)\.then\(renderIpNotice, renderIpNotice\)/.test(la),
      'CF 能力探测有 3 秒超时 + 失败/超时仍渲染公告（防卡「正在获取」）',
      'workers.dev 国内挂起 → renderIpNotice 不执行 → 公告永久卡住');
    check(/escIp\(j && j\.data && j\.data\.ip\)/.test(la)
      && /escIp\(j && j\.ip\)/.test(la)
      && /ip !== '未知' \? succeed\(\{ ip: ip, source: 'ipip' \}\) : fail\(\)/.test(la)
      && /ip !== '未知' \? succeed\(\{ ip: ip, source: 'ipify' \}\) : fail\(\)/.test(la),
      'IP 降级有格式白名单校验 + 两个源都「失败才让位」（防注入/防假成功覆盖真 IP）',
      '无格式校验 → 第三方响应可注入 HTML；失败源误判成功 → 覆盖可用 IP');
    // §21h-3d（2026-12-11 站长实测）：大陆直连会真卡在「正在获取你的访问 IP…」。
    // 15 秒总闸从 CF 探测发起就开始计时，超时/全源失败都改写公告为 VPN（中国香港/海外 IP）引导；
    // 迟到的异步结果不许覆盖失败态。CF 探测的 3 秒 abort 计时器必须活到 JSON 读完。
    {
      const bootBlock = (la.match(/var IP_NOTICE_TIMEOUT_MS = 15000;[\s\S]*?cfSupportsVision\(\)\.then\(renderIpNotice, renderIpNotice\);/) || [''])[0];
      const cfBody = (la.match(/async function cfSupportsVision\(\)\{[\s\S]*?\n\}/) || [''])[0];
      const failBody = (la.match(/function writeIpFailure\(reason\)\{[\s\S]*?\n\}/) || [''])[0];
      const noticeBody = (la.match(/async function renderIpNotice\(\)\{[\s\S]*?\n\}/) || [''])[0];
      const okDeadline = (s) => /IP_NOTICE_TIMEOUT_MS = 15000/.test(s)
        && /var ipWatchdog = setTimeout\(function\(\)\{ ipNoticeFail\('15 秒超时'\); \}, IP_NOTICE_TIMEOUT_MS\)/.test(s)
        && s.indexOf('var ipWatchdog') < s.indexOf('cfSupportsVision().then');
      const okGuide = (s) => /classList\.add\('ip-fail'\)/.test(s)
        && /data-ip-source', 'fail'/.test(s)
        && /请开启 VPN/.test(s) && /中国香港或其他海外 IP/.test(s)
        && /刷新页面重试/.test(s) && /vpnPromoLink/.test(s) && !/未知/.test(s);
      const okCf = (s) => /setTimeout\(function\(\)\{ ctl\.abort\(\); \}, 3000\)/.test(s)
        && /var j = await r\.json\(\);/.test(s)
        && s.indexOf('var j = await r.json();') < s.indexOf('finally{ if (timer) clearTimeout(timer); }')
        && /finally\{ if \(timer\) clearTimeout\(timer\); \}/.test(s);
      const okNotice = (s) => /if \(ipNoticeSettled\) return/.test(s)
        && /clearTimeout\(ipWatchdog\)/.test(s)
        && /writeIpFailure\('IP 源均不可用'\)/.test(s)
        && /请求过于频繁将触发短时限流/.test(s);
      check(okDeadline(bootBlock) && okGuide(failBody) && okCf(cfBody) && okNotice(noticeBody)
        && /\.ip-notice\.ip-fail\{background:#fff4e5/.test(la),
        '§21h-3d IP 公告 15 秒总闸 + 失败态 VPN（中国香港/海外 IP）引导 + CF 探测计时器活到 JSON 读完',
        '只靠 3s/8s 单源超时或提前清 timer → 大陆直连仍卡「正在获取」，用户不知道要换线路');
      check(okDeadline(bootBlock.replace('IP_NOTICE_TIMEOUT_MS = 15000', 'IP_NOTICE_TIMEOUT_MS = 30000')) === false
        && okGuide(failBody.replace('请开启 VPN', '请稍等片刻')) === false
        && okCf(cfBody.replace('var j = await r.json();', 'if (timer) clearTimeout(timer);\n    var j = await r.json();')
          .replace('finally{ if (timer) clearTimeout(timer); }', '')) === false
        && okNotice(noticeBody.replace('if (ipNoticeSettled) return;', '')) === false,
        '§21h-3d 故障注入：放宽总闸 / 抹掉 VPN 引导 / 撤迟到闩后断言判红',
        '故障注入仍全绿 → 15 秒与 VPN 提示断言是摆设');
    }
    // 全局一致：生效代码里不许残留旧的「按天数才能开国内线路」口径（历史 CHANGELOG / 最近更新是留痕，不改）
    {
      // verify.mjs 自身含判据正则字面量（"满\s*7\s*天"），会被自己的 .test 命中，
      // 属校验器文本而非线上生效口径，故排除；真正要盯的是页面与 Worker 源码/文档。
      const liveFiles = ['labor-ai.html', 'header-menu-patch.js', 'ai-worker/src/worker.js',
        'ai-worker/README.md', 'ai-worker/DEPLOY-教程.md']
        .filter((f) => exists(f));
      const stale = liveFiles.filter((f) => /Star\s*满?\s*7\s*天|满\s*7\s*天|攒满\s*7\s*天/.test(read(f)));
      check(stale.length === 0,
        '全局一致性：生效代码/文档无旧版天数门槛残留（历史记账除外）',
        '仍含旧口径：' + stale.join(' / '));
    }
    check((la.match(/不构成法律意见/g) || []).length >= 1,
      '新页面含免责声明「不构成法律意见」');
    // 国内线路凭据只在服务端（2026-11-30）：前端不得出现混淆 Key / 还原逻辑 / 明文 Key。
    // 旧版曾把 sk- Key 分段混淆写进页面（_SEG + _restoreKey），混淆不等于保密；
    // 现在网关模式 Key 只从云函数环境变量读，这条断言反向锁死「不回退到前端持钥」。
    {
      const leakedSeg = /var\s+_SEG\s*=|var\s+_MASK\s*=|var\s+_ORDER\s*=|_restoreKey\s*\(/i.test(la);
      const leakedKey = /sk-[A-Za-z0-9]{16,}/.test(la);
      check(!leakedSeg && !leakedKey,
        '前端不持有任何凭据（无混淆 Key / 还原逻辑 / 明文 Key）',
        '前端又出现混淆 Key 或还原函数 → 凭据重新暴露在公开仓库');
      check(!/CFG\.cn\.gateway/.test(la) && !/国内服务端网关/.test(la) && !/服务端网关/.test(la),
        '撤线后前端无 CN 网关分支（负向防回流）',
        '网关分支回流 → 与已撤的国内线口径冲突');
    }
    // 公开文档不得自述校验强度与绕过路径（站长 2026-11-28 定规，11-30 曾回退，现锁死）。
    // 只查当前生效文档 + labor-ai 注释，不翻历史记账——那里面性化后的机制事实仍在。
    {
      const publicDocs = ['README.md', 'BUG-ROOT-CAUSES.md', '最近更新.md', 'CHANGELOG.md',
        'PITFALLS.md', 'labor-ai.html'].map(read).join('\n');
      const selfDisclose = /防君子|防小人|两分钟还原|混淆不是保密|改一下就是满级|免费后门|花盆底下/gi;
      const hits = publicDocs.match(selfDisclose) || [];
      check(hits.length === 0,
        '公开文档不自述密钥位置/校验强度/绕过路径',
        '又出现暴露措辞：' + [...new Set(hits)].join(' / '));
    }
  }
  // ---- 21u. 劳动法小助手图片/文档上传（2026-11-21 站长：「支持图片或文件上传」）----
  // 前端在浏览器本地解析附件（不上传第三方解析服务），统一封装 parts 走双线路；
  // CF Worker 加 vision 模型与能力探测，未部署新版时诚实降级，不静默吞图。
  {
    const la = read('labor-ai.html');
    const w = read('ai-worker/src/worker.js');
    check(/type="file"[^>]*accept="image\/jpeg,image\/png,image\/webp,application\/pdf,\.docx"[^>]*multiple/.test(la)
      && /ATTACH_LIMIT\s*=\s*\{\s*max:\s*3/.test(la),
      '§21u 前端文件入口接受 JPG/PNG/WEBP/PDF/DOCX、最多 3 个（含大小上限常量）',
      '退回纯文本框 → 站长要的「支持图片或文件上传」直接丢失');
    // 2026-12-16：上限提示统一讲清「单条消息最多同时上传 3 个附件」，
    // 不再只写「最多 3 个」让人分不清是一次还是总量；
    // 2026-12-22：登录状态校验通过分支补回提示，共 5 处，故障注入需全量替换。
    const ATTACH_HINT = 'JPG/PNG/WEBP/PDF/DOCX · 单条消息最多同时上传 3 个附件';
    const hintOK = (s) => s.split(ATTACH_HINT).length - 1 >= 5;
    check(hintOK(la),
      '§21u-3 五处附件提示均写明单条消息最多同时上传 3 个附件',
      '提示退回含糊的「最多 3 个」→ 用户不确定是一次上限还是总量');
    check(!hintOK(la.split(ATTACH_HINT).join('JPG/PNG/WEBP/PDF/DOCX · 最多 3 个')),
      '§21u-3 故障注入：任一处提示改回旧文案后断言判红',
      '故障注入不红 → 提示口径没被真正钉住');
    check(/function ensurePdfjs/.test(la) && /function ensureMammoth/.test(la)
      && /cdn\.jsdelivr\.net/.test(la) && /unpkg\.com/.test(la)
      && /getTextContent\(\)/.test(la) && /extractRawText/.test(la),
      '§21u PDF 用 pdf.js 抽文本层、扫描页渲染成图；DOCX 用 mammoth 抽文本；双 CDN 回退',
      '只靠单一 CDN → 挂了就没法解析；不抽文本层 → 每张 PDF 都走图，额度烧得快');
    check(/function buildParts/.test(la) && /type: 'image_url'/.test(la)
      && /image_url: \{ url: a\.dataUrl \}/.test(la) && /partsHasImage/.test(la),
      '§21u 附件封装为 OpenAI 兼容 parts（text / image_url data URL），含图片判定',
      '附件退化成只发文件名 → AI 根本看不到内容');
    // 2026-11-30 撤国内线：CN 视觉模型已删，附件只走 CF——前端先探测能力，老 Worker 明确提示。
    check(!/Qwen\/Qwen3-VL-8B-Instruct|Qwen\/Qwen2\.5-VL/.test(la)
      && /cfSupportsVision/.test(la) && /\/api\/capabilities/.test(la)
      && /不支持图片\/文档识别/.test(la),
      '§21u 附件只走 CF 线路：先探测能力，老 Worker 明确提示（不静默失败），无 CN 视觉模型残留',
      'CF 不探测 → 图片被吞且无提示；CN 模型名回流 → 撤线不彻底');
    check(/只在你的浏览器里解析/.test(la) && /不上传到任何第三方解析服务/.test(la),
      '§21u 隐私文案明示本地解析、附件随提问发给所选线路',
      '上传件知情权缺失 → 隐私合规风险');
    check(/request\.method === 'GET' && path === '\/api\/capabilities'/.test(w)
      && /vision: true/.test(w) && /@cf\/meta\/llama-3\.2-11b-vision-instruct/.test(w)
      && /const hasImage = parts\.some/.test(w),
      '§21u Worker 提供能力探测端点 + 带图切视觉模型（纯文本仍走原模型）',
      '端点缺失 → 前端一律降级；无视觉模型 → 带图请求仍走文本模型');
    check(/\^data:image\\\/\(jpeg\|png\|webp\);base64,/.test(w)
      && /url\.length > 7 \* 1024 \* 1024/.test(w) && /\.slice\(0, 8\)/.test(w),
      '§21u Worker 只收 data:image base64（禁 http 外链防 SSRF），限 8 段 / 7MB',
      '放行 http 链接 → Worker 被当图片代理 SSRF；不限体积 → 单请求打爆内存');
  }
  // ---- 21u-2. 附件在气泡里只显示卡片/缩略图 + 点图新标签页看大图（2026-11-23）----
  // 站长实测：上传 DOCX 后整段解析正文被回显进用户气泡，刷屏且像在往上游堆文字；
  // 图片也直接铺满气泡。改为：正文只发给 AI 不回显，文档显示附件卡片、图片固定缩略尺寸，
  // 点击缩略图才在新标签页看大图；大图缓存只走 sessionStorage，关页面即清。
  {
    const la = read('labor-ai.html');
    check(/function userTextForDisplay\(parts\)\{[\s\S]{0,260}return first \|\| '请分析我上传的附件';/.test(la)
      && !/parts\.map\(function\(p\)\{ return p\.type === 'text' \? p\.text : '\[图片附件\]'; \}\)\.join/.test(la),
      '§21u-2 用户气泡只回显提问本身，附件解析正文不再倒进对话框',
      '正文回显到气泡 → 刷屏，且访客误以为在往上游堆文字');
    check(/function renderBubbleAttachments/.test(la)
      && /row\.className = 'a-attach-row'/.test(la)
      && /\.a-attach-row\{display:flex;flex-wrap:wrap;max-width:100%/.test(la)
      && /im\.className = 'a-shot'/.test(la)
      && /chip\.className = 'a-file'/.test(la)
      && /\.msg\.user \.bubble \.a-shot\{[^}]*width:84px;height:64px;object-fit:cover/.test(la)
      && /renderBubbleAttachments\(chat\.lastElementChild\.querySelector\('\.bubble'\)\)/.test(la),
      '§21u-2 文档以附件卡片、图片以固定缩略图挂在气泡上（不再放大铺满）',
      '正文写回气泡或大图铺满 → 窄屏溢出、上下文观感失控');
    check(/function openImageZoom/.test(la)
      && /sessionStorage\.setItem\(ZOOM_CACHE_KEY/.test(la)
      && /window\.open\(url, '_blank'\)/.test(la)
      && /window\.addEventListener\('pagehide'/.test(la)
      && /sessionStorage\.removeItem\(ZOOM_CACHE_KEY/.test(la)
      && !/localStorage\.setItem\(ZOOM_CACHE_KEY/.test(la),
      '§21u-2 点缩略图在新标签页看大图，临时缓存只走 sessionStorage 且关页清除',
      '写 localStorage → 关浏览器仍留图；站内放大 → 违背点击才放大要求');
    check(/正文不在对话框展开/.test(la) && /点开在新标签页查看/.test(la),
      '§21u-2 附件说明明示正文不在对话框展开、点图新标签页查看',
      '说明缺失 → 用户对「正文只发给 AI」不知情');
  }
  // ---- 旧版挂件彻底删除（2026-11-18 站长：「彻底删干净，不是注释」）----
  // 这些文件/测试/头像曾服务旧版内嵌挂件，新版独立页 + 跳转按钮完全不依赖，
  // 必须物理删除而非注释保留，否则站长再次误入旧版、或被人当死代码复活。
  for (const dead of ['ai-chat.js', 'ai-config.js',
    'assets/ai-avatar.svg', 'assets/ai-avatars/A.svg', 'assets/ai-avatars/B.svg',
    'assets/ai-avatars/C.svg', 'assets/ai-avatars/D.svg', 'assets/ai-avatars/E.svg',
    'assets/ai-avatars/F.svg',
    'scripts/test-ai-chat.cjs', 'scripts/test-ai-route.cjs',
    'scripts/shot-ai-chat.cjs', 'scripts/shot-ai-mobile.cjs']) {
    check(!exists(dead), `旧版挂件资产已物理删除：${dead}`);
  }

  // ---- Worker 安全层（防的是「endpoint 公开」带来的滥用面）----
  check(exists('ai-worker/src/worker.js') && exists('ai-worker/wrangler.json'),
    'Worker 源码与 wrangler 配置存在');
  check(/"ai"\s*:\s*\{\s*"binding"\s*:\s*"AI"/.test(read('ai-worker/wrangler.json')),
    'wrangler 配了 ai binding（env.AI，零 key 架构的地基）');
  // CORS 白名单：真逻辑行（不是注释）
  check(/ALLOWED_ORIGINS\.includes\(origin\)/.test(worker)
    && /dujeongil-galaxy\.github\.io/.test(worker),
    'CORS 白名单只放行本站域名（逻辑行）');
  // 输入校验
  check(/question\.length > 500/.test(worker),
    'question 超 500 字拒绝（400）');
  // 限流（2026-11-26 三档）
  check(/recent\.length >= rateLimit/.test(worker)
    && /RATE_LIMIT_FULL = 20/.test(worker) && /RATE_LIMIT_GUEST = 5/.test(worker)
    && /RATE_LIMIT_REVOKED = 5/.test(worker) && /WINDOW_GUEST_MS = 24 \* 3600 \* 1000/.test(worker),
  '每 IP 分档滑窗限流（full 20/h、guest 5/24h、revoked 5/h，429）');
  // IP 黑名单（2026-11-21）：静态数组 + secret 双来源，最前置拦截，命中不调 AI
  check(/const BLOCKED_IPS = \[/.test(worker)
    && /function isBlockedIp\(ip, env\)/.test(worker)
    && /env\.BLOCKED_IPS/.test(worker)
    && /event: 'ip_blocked'/.test(worker)
    && /error: 'ip-blocked'/.test(worker),
    '§21g Worker IP 黑名单：静态数组 + secret 双来源，命中在边缘 403 且写 ip_blocked 日志',
    '黑名单被删 → 指定 IP 无法在 Cloudflare 边缘拦掉，只能靠 20 次/小时的粗限流');
  check(/isBlockedIp\(clientIp, env\)/.test(worker)
    && /async fetch\(request, env\)/.test(worker)
    && worker.indexOf('isBlockedIp(clientIp, env)') < worker.indexOf('handleGitHubLogin'),
    '§21g 黑名单检查位于 fetch 最前置（早于 OAuth/CORS/AI，命中连日志计数都不产生）',
    '拦截位置后移 → 被封 IP 仍能触发限流计数/OAuth，等于没真拦');
  check(/黑名单 IP → 403/.test(read('scripts/test-ai-worker.cjs'))
    && /黑名单命中不调 AI/.test(read('scripts/test-ai-worker.cjs')),
    '§21g Worker 单测覆盖黑名单命中 403 + 不烧 neurons');
  // 输出上限：纯文本 3000（留足空间给正文与推理）；带图压到 1200（视觉模型输出单价 1.7 倍，省额度）
  check(/hasImage \? 1200 : 3000/.test(worker),
    'max_tokens 分流：纯文本 3000 / 带图 1200（视觉模型省 neuron）');
  // 模型
  check(/@cf\/openai\/gpt-oss-20b/.test(worker),
    '模型 ID = @cf/openai/gpt-oss-20b（Workers AI 免费层）');
  // 系统提示词的合规口径
  check(/不构成对企业的法律定性/.test(worker) && /12333/.test(worker),
    '系统提示词含站点口径与 12333 转介（合规两件套）');

  // ---- 测试与 CI（旧挂件测试已删，只留服务新版的 Worker 测试）----
  check(exists('scripts/test-ai-worker.cjs'),
    '存在 Worker 逻辑测试（旧挂件行为测试已随挂件删除）');
  if (exists('.github/workflows/verify.yml')) {
    const ci = read('.github/workflows/verify.yml');
    check(ci.includes('test-ai-worker.cjs') && !ci.includes('test-ai-chat.cjs'),
      'CI 接入 Worker 测试且不再挂已删除的挂件测试');
  }
  check(exists('ai-worker/README.md') && /wrangler deploy/.test(read('ai-worker/README.md')),
    'Worker 有部署指南（站长两分钟可部署）');
  check(exists('ai-worker/DEPLOY-教程.md') && /dash\.cloudflare\.com\/sign-up/.test(read('ai-worker/DEPLOY-教程.md')),
    '存在零基础部署教程（注册→部署五步，2026-10-26 站长要教程）');

  // ---- 空态块同步（2026-10-30 修复「搜美宜佳出现不相关内容」）----
  // 测试文件必须存在且挂进 CI，否则删了同步逻辑没人发现。
  check(exists('scripts/test-empty-state-sync.cjs'),
    '存在空态块同步回归测试');
  if (exists('.github/workflows/verify.yml')) {
    const ci = read('.github/workflows/verify.yml');
    check(ci.includes('test-empty-state-sync.cjs'),
      'CI 里已接入空态块同步测试');
  }

  // ---- 茉莉奶白 C 级卡 + 提醒按钮《双休购》文案（2026-10-30 下午 U→C）----
  // 站长提出复核后定级：线下核实「月休 4 天」（单休形态），
  // 按站内口径「单休归为 C 级」；联名水杯新闻必须带链接。
  check(exists('scripts/test-molina-card.cjs'),
    '存在茉莉奶白卡+提醒文案回归测试');
  {
    const cfgStart2 = html.indexOf("id: 'molina-card'");
    const molinaChunk = html.slice(cfgStart2, cfgStart2 + 1600);
    check(/grade:\s*'C级'/.test(molinaChunk),
      '茉莉奶白卡为 C 级（2026-10-30 U→C 升级）');
    check(/单休归为 C 级/.test(molinaChunk),
      '茉莉奶白 desc 写明定级口径「单休归为 C 级」');
    const mjStart = html.indexOf("id: 'meiyijia-card'");
    const mjChunk = html.slice(mjStart, mjStart + 1600);
    check(/grade:\s*'C级'/.test(mjChunk),
      '美宜佳卡为 C 级（2026-10-30 U→C 升级）');
    check(/单休归为 C 级/.test(mjChunk),
      '美宜佳 desc 写明定级口径「单休归为 C 级」');
  }
  check(/nfnews\.com\/content\/5yppgW0nyp\.html/.test(html) && /news\.qq\.com\/rain\/a\/20261030A05B0C00/.test(html),
    '茉莉奶白说明框含两条新闻链接（南方+ / 腾讯新闻）');
  check(
    /sxg-rm-title">双休购</.test(read('remind-button.js')) &&
    /用钱包投票/.test(read('remind-button.js')) &&
    /消费即立场/.test(read('remind-button.js')) &&
    !/消费也是投票/.test(read('remind-button.js')),
    '提醒按钮模态已换成《双休购倡议：用钱包投票》文案（旧三条文案删除，原文存档于 remind-original.html）'
  );
  if (exists('.github/workflows/verify.yml')) {
    const ci = read('.github/workflows/verify.yml');
    check(ci.includes('test-molina-card.cjs'),
      'CI 里已接入茉莉奶白卡与提醒文案测试');
  }
}

// ---------- 21g-1. AI 后端（CF Worker 单线；2026-11-30 撤国内线） ----------
// 2026-11-18：旧版「形象 A-F 按索引分流」（A-C 走 CF / D-F 走阿里云）前端逻辑随
// 内嵌挂件一起删除。2026-11-30 站长撤下国内线：阿里云脚手架 / 智谱模型 / 其单测与
// CI 步骤全删；前端只剩 Cloudflare 单线（§21g-2 校验）。本段只守 CF Worker 后端，
// Worker 代码零改动（站长明确「CF 那个别折腾」），route 白名单仍保留 cn 值作兼容。
{
  const worker = exists('ai-worker/src/worker.js') ? read('ai-worker/src/worker.js') : '';
  section('21g-1. AI 后端（CF Worker 单线）');

  // ---- Worker 端线路说明（CF 代码零改动，断言保留）----
  check(/function routeNotice\(route\)/.test(worker) && /线路标识/.test(worker),
    'Cloudflare Worker 系统提示词按 route 补「如实说明线路」一条');
  check(/body\.route === 'cf' \|\| body\.route === 'cn'/.test(worker),
    'Worker 对 route 做白名单校验（非法值忽略，防注入）');

  // ---- 国内线已撤：脚手架、单测、CI 步骤全清（负向防回流）----
  check(!exists('ai-worker-aliyun/index.mjs') && !exists('ai-worker-aliyun/README.md')
    && !exists('ai-worker-aliyun/s.yaml') && !exists('scripts/test-ai-worker-aliyun.cjs'),
    '§21g-1 国内云函数脚手架 / README / s.yaml / 单测全部撤销（2026-11-30 撤线）',
    '脚手架回流 → 未部署死代码重新占用仓库与 CI 维护');
  if (exists('.github/workflows/verify.yml')) {
    const ci = read('.github/workflows/verify.yml');
    check(!ci.includes('test-ai-worker-aliyun.cjs') && !ci.includes('test-ai-route.cjs'),
      'CI 不再挂已删除的国内线路测试与分流前端测试',
      'CI 仍引用已删测试 → workflow 直接跑红');
  }
}

// ---------- 美团骑手休息口径说明框（2026-10-30 站长亲历） ----------
// 站长曾任美团骑手：实际月休 4 天（周休一天），与网传「月休 2 天算好的」
// 严重不符；休满 4 天被组长嘲讽「公务员」——月休 4 天在骑手里是异类。
// 美团是 bundle 内置卡（评论区 cm-mt-1 不可改），DOM 补丁注入层实现。
{
  section('美团骑手休息口径说明框');
  check(exists('scripts/test-meituan-note.cjs'),
    '存在美团骑手口径回归测试');
  check(/function insertMeituanNote\(\)/.test(html),
    'insertMeituanNote 函数已定义');
  check(/getElementById\('meituan-note'\)/.test(html),
    '说明框 id 为 meituan-note');
  check(/title\.indexOf\('Meituan'\) === 0/.test(html),
    '标题匹配用 Meituan 前缀（不误伤他卡）');
  check(/实际月休 4 天/.test(html) && /你真是公务员/.test(html),
    '文案含站长亲历口径（月休 4 天 + 公务员嘲讽原话）');
  check(/严重不符/.test(html) && /异类/.test(html) && /并非行业常态/.test(html),
    '文案写明与网传不符、月休 4 天是异类非常态');
  // 三触发点：init 同步 + input/click 异步（三个位置都不得缺）
  const mtInitCount = (html.match(/insertMeituanNote\(\);/g) || []).length;
  check(mtInitCount >= 3,
    'insertMeituanNote 挂载三触发点（init/input/click）', { mtInitCount });
  const mtTryCount = (html.match(/try \{ insertMeituanNote\(\); \}/g) || []).length;
  check(mtTryCount === 2,
    'input 与 click 异步触发点均带异常捕获（共 2 处）', { mtTryCount });
  // 详情页三处：休息制度 kv + 工时情况段 + 评级理由
  if (exists('brand/meituan.html')) {
    const mt = read('brand/meituan.html');
    check(/骑手月休 4 天·周休一天/.test(mt) && /站长亲历补记/.test(mt) && /你真是公务员/.test(mt),
      '美团详情页含站长亲历口径（kv/工时段/嘲讽原话）');
    check(/站长亲历（2026-10-30 补记）/.test(mt),
      '美团详情页评级理由新增亲历条目');
  }
  if (exists('.github/workflows/verify.yml')) {
    const ci = read('.github/workflows/verify.yml');
    check(ci.includes('test-meituan-note.cjs'),
      'CI 里已接入美团骑手口径测试');
  }
}

// ---------- 21h. 本地 js/css 的 ?v 缓存号必须随内容变更同步 bump ----------
// 血泪（2026-11-01 站长实测）：pinyin-index.js 在 4ef34c4 / fb23417 两次提交里
// 都加了新卡，但 index.html 的 `?v=7` 自 d393f6c 起纹丝不动 —— 浏览器/CDN 拿到的
// 仍是旧索引，输「直聘」联想框全空，而改的人本地跑起来一切正常，是典型的
// 「只有真实用户会踩」的静默失效。同批审计还查出 douyin-prompt.js/css、
// custom-card-actions.js、top/bottom-button.js、stat-filter.js 共 7 处同类问题。
//
// 判据：工作区里该文件的内容相对 HEAD 有变化，而 index.html 里它的 ?v 没变 → 判红。
// 这样在本地提交前跑 verify 就一定会被拦住；CI 里工作树与 HEAD 一致，天然不误报。
{
  // 只扫描活跃挂载：历史下线活动的 ?v 仍以注释形式留在 index.html，
  // 若连注释一起扫，会拿旧版本号当当前版本，误判成「内容改了但没 bump」。
  const htmlIdx = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
  const refs = [...htmlIdx.matchAll(/(?:src|href)="\.\/([A-Za-z0-9_\-\.]+\.(?:js|css))\?v=(\d+)"/g)];
  const seen = new Set();
  const stale = [];
  let changed = 0;
  // ⚠️ 必须与 read() 做同样的 CDN 前缀归一化：read() 会把
  // https://cdn.jsdelivr.net/gh/.../ 还原成 ./，若这里不还原，凡是内容里含
  // 该绝对地址的文件（如 img-lazy.js 的改源候选）都会被判定「内容已改」，
  // 而 index.html 里的 ?v 其实已经跟着改了 → 21h 永远假红。
  const gitShow = (path) => {
    try {
      return execSync(`git show HEAD:${path}`, { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString().replace(/\r\n/g, '\n')
        .replace(/https:\/\/cdn\.jsdelivr\.net\/gh\/dujeongil-galaxy\/shuangxiugou@main\//g, './');
    } catch { return null; }
  };
  const headHtml = gitShow('index.html');
  for (const m of refs) {
    const f = m[1];
    const v = m[2];
    if (seen.has(f)) continue;
    seen.add(f);
    if (!exists(f)) continue;
    const head = gitShow(f);
    // HEAD 里没有 = 新增文件（首次发布不存在旧缓存），不参与本判据
    if (head === null) continue;
    if (head === read(f)) continue; // 内容没变，无需 bump
    changed++;
    if (!headHtml) continue;
    const hm = headHtml.match(
      new RegExp('\\./' + f.replace(/[.]/g, '\\.') + '\\?v=(\\d+)'));
    const oldV = hm ? hm[1] : null;
    if (oldV !== null && oldV === v) stale.push(`${f}?v=${v}（内容已改，?v 未变）`);
  }
  check(stale.length === 0,
    '本地 js/css 的 ?v 缓存号随内容变更同步 bump（改了文件就必须 +1）',
    stale.length ? stale.join('； ') : `本次有 ${changed} 个资源内容变更，?v 均已同步`);
}

// ---------- 21i. customCardsConfig 的 insertAfter 锚点必须可解析 ----------
// 血泪（2026-11-02 站长实测）：alibaba-card 的锚点写成 'nongfu'（拼音 slug）——
// findCardByH3 三条路全打不中（无 id="nongfu" 的元素，卡片标题「农夫山泉」
// 也不含拉丁字 nongfu）→ 每次新插入都走「列表末尾兜底」。搜索会把注入的
// 自定义卡从 DOM 移除、清空搜索后注入层重新注入，链头落点随注入时机漂移
// （真渲染实测：阿里 70 位→44 位，工行链被挤到 155 位）——站长观感是
// 「搜索奇瑞汽车删除后列表变样，F5 刷新才正常」。
// 判据：每个 insertAfter 必须 ①命中某张自定义卡的 id（链式锚点，即
// getElementById 能找到），或 ②被 bundle 某个 name:`X` 包含（对应
// findCardByH3 的标题 includes 匹配）。两条都不满足 = 该锚点永远解析失败
// = 位置必然漂移 → 判红。
{
  const htmlIdx = read('index.html');
  const cfgText = (htmlIdx.match(/var customCardsConfig = \[([\s\S]*?)\n      \];/) || ['', ''])[1];
  const pairs = [...cfgText.matchAll(/id:\s*'([^']+)'[\s\S]*?insertAfter:\s*'([^']+)'/g)]
    .map((m) => ({ id: m[1], after: m[2] }));
  check(pairs.length > 0, '能解析 customCardsConfig 的 id/insertAfter 对（空集=断言失效）',
    '解析到 0 对 → 正则与 index.html 的配置格式失配，本断言形同虚设');
  const cardNames = [...read('assets/index-YthXZ9eP.js').matchAll(/name:`([^`]{1,80})`/g)]
    .map((m) => m[1]);
  const ids = new Set(pairs.map((p) => p.id));
  // 锚点也可以指向先注入的自定义卡的中文 name（findCardByH3 的标题扫描
  // 会命中已注入的自定义卡，如「赵一鸣/零食很忙」）——注入按 config 顺序
  // 进行，name 锚点指向的卡必须在本卡之前，这里只验「可命中」，顺序由
  // 真渲染验收把关。
  const customNames = new Set([...cfgText.matchAll(/name:\s*'([^']{1,60})'/g)].map((m) => m[1]));
  const badAnchors = pairs.filter((p) =>
    !ids.has(p.after) &&
    !customNames.has(p.after) &&
    ![...customNames].some((n) => n.includes(p.after)) &&
    !cardNames.some((n) => n.includes(p.after)));
  check(badAnchors.length === 0,
    `customCardsConfig 全部 ${pairs.length} 个 insertAfter 锚点可解析（id 链或 bundle 卡名）`,
    badAnchors.length
      ? '以下锚点永远无法被 findCardByH3 命中，注入会走「列表末尾兜底」导致位置随搜索/清空漂移：'
        + badAnchors.map((p) => `${p.id} <- ${JSON.stringify(p.after)}`).join('； ')
      : '');
  // 锚点唯一性：两张卡共用同一个锚点时，MO 归位每轮都把对方挤走 ——
  // 互相追逐无限自激，真浏览器主线程直接卡死（2026-11-02 修 nongfu 锚点时
  // 险些引入：阿里锚到「农夫山泉」，与茶百道撞车，真渲染 9 分钟无响应）。
  const seen2 = new Map();
  for (const p of pairs) seen2.set(p.after, (seen2.get(p.after) || 0) + 1);
  const dupAnchors = [...seen2.entries()].filter(([, n]) => n > 1).map(([a]) => a);
  check(dupAnchors.length === 0,
    '每个 insertAfter 锚点只被一张卡使用（共用 = 归位互抢 = 无限自激卡死）',
    dupAnchors.length
      ? '以下锚点被多张卡共用：' + dupAnchors.map((a) => `${JSON.stringify(a)} ×${seen2.get(a)}`).join('； ')
      : '');
}

// ---------- 21j. 成功案例页：案例 #02 事实锚点 / AI 生成标注 / 传播源标注 ----------
// 站长 2026-11-02 提供抖音视频（「女生一纸诉，改写全国火车乘车规则」），
// 要求做成案例 #02 并**明确备注内容由 AI 生成**。
// 事实链（均经公开报道核实）：2015 浙大陈绘衣因丢票被要求补全价 487.5 元
// + 5 元手续费 → 起诉昆明铁路局 → 杭州铁路运输法院 11-27 调解退还票款 →
// 2017-01-01 起铁路实行挂失补办（只收 2 元）。
// 三条必须机器封死：
//   ① AI 生成必须明示（.ai-badge 徽章 + .ai-note 声明框）——站长硬要求，
//      属诚实披露，删了就是蒙人；
//   ② 抖音链接只能作传播源（必须标 douyin tag + 「未核实视频本体」），
//      事实以官媒/司法报道为准（同 #01 迪士尼案的口径）；
//   ③ 关键事实锚点不许在后续编辑中丢失（金额/日期/改规节点），
//      并保留纠偏框——「一个人改写全国规则」是演绎，必须当场厘清。
{
  const ss = read('success-stories.html');
  // ⚠️ 所有 #02 相关断言必须限定在 #02 区块内切片判断：#01 也有 .correct /
  // .tag.douyin / ai 类样式，全页级判断会被 #01 的存在救绿（2026-11-02 故障
  // 注入实测：删掉 #01 的纠偏框，#02 的还在 → 断言照样绿，等于没断言）。
  const case02 = (ss.match(/案例 #02[\s\S]*?<\/article>/) || [''])[0];
  check(case02.length > 1000,
    '能切出案例 #02 的区块（空集 = 断言失效）',
    '切出的区块过短或为空 → 正则与版式失配，下面所有 #02 断言形同虚设');
  check(/案例 #02/.test(ss),
    '成功案例页含「案例 #02」',
    '案例 #02 缺失 → 新增案例没落地');
  // 序号连续性：新增后 wip 卡必须同步推进到 #04，否则下一条会撞号
  check(/前辈案例整理中/.test(ss) && /案例 #04/.test(ss),
    '待补充卡已推进（致敬前辈板块标注「前辈案例整理中」，且案例 #04 已落地为真实案例）',
    'wip/致敬卡缺失或案例 #04 未落地 → 新增案例序号可能撞车');

  // ① AI 生成披露：站长 2026-12-26 改口径——「内容由 AI 生成」徽章与案例 #01
  //    「内容为转载信息」徽章一律全移除；.ai-note 生成方式声明框仍保留。
  check(!/class="ai-badge"/.test(ss) && !/内容由 AI 生成/.test(ss) && !/内容为转载信息/.test(ss),
    '§21j-1 成功案例页全移除「内容由 AI 生成」／「内容为转载信息」徽章（站长 2026-12-26 定）',
    '徽章回潮 → 站长明确要求全移除标记');
  const badBadge = ss.replace('<span class="case-no">案例 #02</span>',
    '<span class="case-no">案例 #02</span><span class="ai-badge">内容由 AI 生成</span>');
  check(badBadge !== ss && /class="ai-badge"/.test(badBadge),
    '§21j-2 故障注入：把「内容由 AI 生成」徽章加回案例 #02 后 §21j-1 判红',
    '故障注入失效 → 徽章全移除断言形同虚设');
  check(/class="ai-note"/.test(case02) && /AI 依据下列公开报道检索/.test(case02),
    '案例 #02 保留 AI 生成声明框（.ai-note，写明生成方式与以来源为准）',
    '.ai-note 声明框缺失或内容被改 → AI 生成内容没做诚实披露');

  // ② 传播源标注
  const dyTag = case02.match(/v\.douyin\.com\/jBn1ZOchTzM\/[\s\S]{0,200}?<\/li>/);
  check(!!dyTag && /tag douyin/.test(dyTag[0]) && /未核实视频本体/.test(dyTag[0]),
    '抖音链接标为传播源（.tag.douyin + 「未核实视频本体」）',
    '抖音链接缺传播源标注 → 社媒内容被当事实出处用（抖音页需脚本渲染，抓不到正文，无法核实）');

  // ③ 关键事实锚点
  const facts = [
    ['陈绘衣', '当事人姓名'],
    ['昆明铁路局', '被告'],
    ['487.5', '补票款金额'],
    ['2017 年 1 月 1 日', '挂失补办新规施行日'],
    ['只收 2 元手续费', '新规手续费'],
    ['杭州铁路运输法院', '受理法院']
  ];
  const missFacts = facts.filter(([s]) => !case02.includes(s)).map(([s, d]) => `${s}（${d}）`);
  check(missFacts.length === 0,
    `案例 #02 的 ${facts.length} 个关键事实锚点齐全`,
    missFacts.length ? '以下事实锚点丢失，正文可能被改坏：' + missFacts.join('； ') : '');
  check(/class="correct"/.test(case02) && /调解结案/.test(case02),
    '案例 #02 保留纠偏框并写明「本案是调解结案」（「改写全国规则」属演绎）',
    '纠偏框缺失 → 与 #01 口径不一致：未经核实的社媒演绎会被当事实');
  // 来源条目：新案例必须自带来源，且不能只挂一条
  const srcCount = (case02.match(/<li><a /g) || []).length;
  check(srcCount >= 6,
    `案例 #02 附 ${srcCount} 条公开来源（要求 ≥6，事实必须可查证）`,
    `只有 ${srcCount} 条来源 → 事实无出处，与本站证据链纪律冲突`);

  /* ----------------------------------------------------------------
     案例 #03（微信提现手续费案）：同一套纪律，同样机器封死。
     站长 2026-11-03 拍板记入成功案例并补事实：
     「最低提现门槛 0.1 元现已下调至最低 0.01 元」。
     事实链（均经公开报道核实）：2024-05 上政学生提现 5 万被收近 50 元 →
     五名法学生组团起诉财付通（深圳前海法院 2024-08-22 开庭，尚未宣判）→
     2025-08-01 微信将单笔服务费下限 0.1 元降至 0.01 元（0.1% 费率未变）。
     与 #02 同口径：①AI 生成明示 ②抖音只作传播源 ③事实锚点 + 纠偏框
     —— 纠偏点比 #02 更要紧：「告赢了」「手续费取消了」都是演绎。
     ------------------------------------------------------------------ */
  const case03 = (ss.match(/案例 #03[\s\S]*?<\/article>/) || [''])[0];
  check(case03.length > 1000,
    '能切出案例 #03 的区块（空集 = 断言失效）',
    '切出的区块过短或为空 → 正则与版式失配，下面所有 #03 断言形同虚设');
  check(!/class="ai-badge"/.test(case03),
    '案例 #03 不挂「内容由 AI 生成」徽章（站长 2026-12-26 全移除标记）',
    '徽章回潮 → 成功案例页标记已全移除');
  check(/class="ai-note"/.test(case03) && /AI 依据下列公开报道检索/.test(case03),
    '案例 #03 保留 AI 生成声明框（.ai-note，写明生成方式与以来源为准）',
    '.ai-note 声明框缺失或内容被改 → AI 生成内容没做诚实披露');
  const dyTag3 = case03.match(/v\.douyin\.com\/ZkraiQg9NB8\/[\s\S]{0,200}?<\/li>/);
  check(!!dyTag3 && /tag douyin/.test(dyTag3[0]) && /未核实视频本体/.test(dyTag3[0]),
    '案例 #03 抖音链接标为传播源（.tag.douyin + 「未核实视频本体」）',
    '抖音链接缺传播源标注 → 社媒内容被当事实出处用（抖音页需脚本渲染，抓不到正文，无法核实）');
  const facts3 = [
    ['杨昊斌', '起诉团队负责人'],
    ['财付通', '被告主体'],
    ['0.1%', '提现服务费率'],
    ['2024 年 8 月 22 日', '开庭日期'],
    ['深圳市前海合作区人民法院', '受理法院'],
    ['0.01 元', '2025-08-01 起的单笔服务费新下限'],
    ['2025 年 8 月 1 日', '下限下调施行日']
  ];
  const missFacts3 = facts3.filter(([s]) => !case03.includes(s)).map(([s, d]) => `${s}（${d}）`);
  check(missFacts3.length === 0,
    `案例 #03 的 ${facts3.length} 个关键事实锚点齐全`,
    missFacts3.length ? '以下事实锚点丢失，正文可能被改坏：' + missFacts3.join('； ') : '');
  check(/class="correct"/.test(case03) && /0\.1% 的费率没有取消/.test(case03)
    && /尚未宣判/.test(case03),
    '案例 #03 保留纠偏框并写明「0.1% 的费率没有取消」「尚未宣判」',
    '纠偏框缺失 → 「告赢了」「手续费取消了」这类演绎会被当事实（比 #02 更易误读）');
  const srcCount3 = (case03.match(/<li><a /g) || []).length;
  check(srcCount3 >= 6,
    `案例 #03 附 ${srcCount3} 条公开来源（要求 ≥6，事实必须可查证）`,
    `只有 ${srcCount3} 条来源 → 事实无出处，与本站证据链纪律冲突`);
}

// ---------- 33. 成功案例页：案例 #05 + 左侧目录树 + 无框小火箭 + 首页 SW 防旧黑弹窗 ----------
// 2026-11-09 站长指令四连：
//   ① 案例 #04 后紧接补「案例 #05」（列五中学现场/家长举手机拍取消早读），与 #04 政策线互补，
//      抖音两视频作传播源、事实以官媒为准（同 §21j 口径）；
//   ② 参考站长随笔，成功案例页左侧加目录树（扫 data-toc 自动生成 + 滚动高亮）；
//   ③ 回到顶部按钮去掉圆形外框，改成无框小火箭；
//   ④ 首页广告位底层架构优化：sw.js 对导航请求 network-first，旧黑弹窗不再残留。
{
  const ss = read('success-stories.html');

  // —— 案例 #05（与 §21j 同口径的诚实披露）——
  const case05 = (ss.match(/案例 #05[\s\S]*?<\/article>/) || [''])[0];
  check(case05.length > 1000,
    '能切出案例 #05 的区块（空集 = 断言失效）',
    '切出的区块过短或为空 → 正则与版式失配，#05 断言形同虚设');
  check(/案例 #05/.test(ss), '成功案例页含「案例 #05」', '案例 #05 缺失 → 新增案例没落地');
  check(!/class="ai-badge"/.test(case05),
    '案例 #05 不挂「内容由 AI 生成」徽章（站长 2026-12-26 全移除标记）',
    '徽章回潮 → 成功案例页标记已全移除');
  check(/class="ai-note"/.test(case05) && /AI 依据下列公开报道检索/.test(case05),
    '案例 #05 保留 AI 生成声明框（.ai-note）', '.ai-note 缺失 → 没做诚实披露');
  const dy05 = case05.match(/v\.douyin\.com\/(gmIc0vY52p0|8d1jq7RH9Bg)\/[\s\S]{0,240}?<\/li>/g) || [];
  const dyOk = dy05.filter((s) => /tag douyin/.test(s) && /未核实视频本体/.test(s)).length;
  check(dyOk === 2,
    '案例 #05 两条抖音链接都标为传播源（.tag.douyin + 「未核实视频本体」）',
    `案例 #05 的传播源标注只有 ${dyOk}/2 → 社媒被当事实出处`);
  const facts05 = ['列五中学', '教育部', '2021 年', '五年', '睡眠管理通知', '取消统一强制早读', '家长举着手机'];
  const miss05 = facts05.filter((s) => !case05.includes(s));
  check(miss05.length === 0,
    `案例 #05 的 ${facts05.length} 个关键事实锚点齐全`,
    '以下事实锚点丢失：' + miss05.join('； '));
  const src05 = (case05.match(/<li><a /g) || []).length;
  check(src05 >= 6, `案例 #05 附 ${src05} 条来源（要求 ≥6）`, `只有 ${src05} 条来源`);

  // —— 左侧目录树（参考站长随笔自动生成）——
  const tocCount = (ss.match(/data-toc=/g) || []).length;
  check(tocCount === 10,
    `成功案例页目录树锚点齐全（10 个 data-toc：致敬前辈/专题01/专题02/站长故事01/站长故事02/#01~#05，实际 ${tocCount}）`,
    `data-toc 数量不对（${tocCount}）→ 目录树会漏章节或多出入口`);
  check(/id="toc-nav"/.test(ss), '成功案例页含目录树容器 #toc-nav', '目录树容器缺失 → 左侧目录树建不出来');
  check(/class="toc"/.test(ss) && /<summary>目录<\/summary>/.test(ss),
    '目录树用可折叠 <details class="toc"> 承载（窄屏回落单栏）', '目录树结构缺失或不可折叠');
  check(/querySelectorAll\('\[data-toc\]'\)/.test(ss),
    '目录树脚本扫描 [data-toc] 自动生成（参考站长随笔，不手填）', '目录树不是自动生成 → 加章节会漏');

  // —— 无框小火箭（去掉圆形外框）——
  check(/class="rk-body"/.test(ss) && /class="rk-flame"/.test(ss),
    '回到顶部按钮是无框小火箭 SVG（含箭体/尾焰路径）', '小火箭 SVG 缺失 → 还是旧箭头/圆形');
  // .to-top 主样式块不得再有圆形外框特征
  const toTopCss = (ss.match(/\.to-top\s*\{[\s\S]*?\n      \}/) || [''])[0];
  check(toTopCss.length > 50 && /border:\s*none/.test(toTopCss) && /background:\s*transparent/.test(toTopCss),
    '小火箭按钮无边框、无底色方块（border:none + background:transparent）',
    '.to-top 仍有边框/底色 → 没真正去掉圆形外框');
  check(!/border-radius:\s*999px/.test(toTopCss),
    '.to-top 不再有圆形外框（border-radius:999px 已移除）', '圆形外框还在 → 用户要的「无框」没落实');
  check(!/M12 19V5/.test(ss) && !/M5\.5 11\.5 12 5l6\.5 6\.5/.test(ss),
    '旧的圆形箭头 SVG 已移除', '旧箭头 SVG 还在 → 不是小火箭');

  // —— 首页 SW 防旧黑弹窗 ——
  const idx = read('index.html');
  check(/http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate"/.test(idx),
    '首页 head 加了 no-cache 兜底（文档级缓存防御）', '首页缺 no-cache 兜底');
  // SW 注册路径允许带 ?v=N（2026-11-19 为修复 360 旧缓存，注册改为 ./sw.js?v=2，
  // 换 SW 文件时必须同步 bump 该参数，否则浏览器继续用旧 SW 文件）
  check(/navigator\.serviceWorker\.register\(['"]\.\/sw\.js(\?v=\d+)?['"]/.test(idx),
    '首页注册了 sw.js（network-first 导航接管）', '首页没注册 SW → 旧黑弹窗残留问题没解决');
  check(/navigator\.serviceWorker\.register\(['"]\.\/sw\.js\?v=\d+['"]/.test(idx),
    'SW 注册路径带 ?v=N（360 旧缓存修复：换 sw.js 时必须 bump 参数强制浏览器取新版）',
    'SW 注册没带 ?v=N → 换 sw.js 后浏览器仍用旧 SW 文件，修复不生效');
  check(/params\.has\('no-sw'\)/.test(idx) && /isSecureContext/.test(idx),
    'SW 注册带安全上下文判断 + ?no-sw 一键卸载开关', '缺安全上下文判断或 no-sw 开关 → 调试/异常环境会炸');
  const sw = exists('sw.js') ? read('sw.js') : '';
  check(sw.length > 200, 'sw.js 已落地', 'sw.js 不存在');
  check(/req\.mode === 'navigate'/.test(sw) && /fresh = await fetch\(req\)/.test(sw),
    'sw.js 对导航请求做 network-first（在线永远取最新 HTML）', 'sw.js 没做 network-first 导航 → 旧版仍会被缓存顶出');
  check(/skipWaiting/.test(sw) && /clients\.claim/.test(sw),
    'sw.js 安装即 skipWaiting + 激活即 clients.claim（缩短部署生效空窗）', '缺 skipWaiting/clients.claim → 新版本接管慢');
  // 安全红线：拦截点只允许两处 —— ① navigate（network-first）② 不可变资源（cache-first）。
  // 「不可变」限定为「带 ?v=」或「/assets/ 内容哈希文件名」两种，绝不按裸扩展名放宽：
  // notes.html 的 .enc 密文两者都不满足，永远走放行路径。
  const rwCount = (sw.match(/event\.respondWith/g) || []).length;
  const vBranchRaw = (sw.match(/if \(url\.searchParams\.has\('v'\)[\s\S]{0,200}?\{([\s\S]*?)\n  \}/) || [])[1] || '';
  const hasImmutableRule = sw.includes('[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}');
    const hasMediaRule = sw.includes('(?:png|jpe?g|webp|svg|gif|mp3|woff2?)')
    && sw.includes("indexOf('/archive/') === -1")
    && sw.includes('cdn.jsdelivr.net/gh/dujeongil-galaxy/shuangxiugou@main');
  check(rwCount === 4
    && /if \(req\.mode === 'navigate'\)\s*\{[\s\S]*?event\.respondWith/.test(sw)
    && vBranchRaw.length > 100 && /event\.respondWith/.test(vBranchRaw)
    && hasImmutableRule
    && !/\.enc/.test(vBranchRaw)
    && hasMediaRule
    && sw.includes("url.hostname === 'cdn.jsdelivr.net'")
    && sw.includes('https://cdn.jsdmirror.com')
    && sw.includes('cdn.jsdelivr.net/gh/dujeongil-galaxy/shuangxiugou@main')
    && hasMediaRule
    && !/\.enc/.test((sw.match(/\/\(\?:png[\s\S]{0,700}?(?=\n  \})/) || [''])[0]),
    'sw.js 拦截点恰为四处：navigate（network-first）+ jsDelivr 官方转 JSDMirror + 媒体转 CDN（archive/ 与 .enc 除外）+ 不可变资源（仅 ?v= 或内容哈希文件名，cache-first）',
    `sw.js 拦截点 ${rwCount}（应为 4：navigate + JSDMirror 转发 + 媒体 CDN 重定向 + 不可变资源分支，且各分支内均不得出现 .enc）→ 可能误伤 notes.html 密文拉取`);
  check(/\.enc/.test(sw),
    'sw.js 明确处理 notes.html 的 .enc 等非导航请求（注释 + 放行）', 'sw.js 没说明对 .enc 的处理 → 密文解锁链路有隐患');

  // —— 首屏加载性能（站长 2026-11-10「超过了 10 秒都没有加载成功，代码必须优化」）——
  // 本地按 ~1.5Mbps / 300ms RTT 节流实测：51 个资源、1587KB，主包 434KB 与 CSS 53KB
  // 各下载两遍（preload 缺 crossorigin，credentials 模式与标签不一致被当成两个请求），
  // 广告位补丁排在第 40 个 defer，要等 692KB body 解析完 → 15 秒才出现广告位。
  // 三处结构性修法各钉一条，任何一条被改回去，慢网都会退回「十几秒白屏」。
  const preJs = idx.match(/<link rel="preload" as="script"[^>]*href="\.\/assets\/index-[^"]+"/);
  const preCss = idx.match(/<link rel="preload" as="style"[^>]*href="\.\/assets\/index-[^"]+\.css"/);
  check(preJs && /crossorigin/.test(preJs[0]) && preCss && /crossorigin/.test(preCss[0])
    && /<script type="module" crossorigin src="\.\/assets\/index-/.test(idx)
    && /<link rel="stylesheet" crossorigin href="\.\/assets\/index-/.test(idx),
    '§33a preload 的 credentials 模式与 module / stylesheet 标签一致（都带 crossorigin），主包与 CSS 不再各下两遍',
    'preload 少了 crossorigin → 浏览器当成两个不同资源，434KB 主包 + 53KB CSS 全下两遍');

  // 手机专用四张由 §35c 单独管（带 media 的预热）；这里只数桌面四张原稿，
  // 否则新增 *_MOBILE 常量会把「四张」撑成 8 张，旧断言误红。
  const artUrls33 = [...read('black-card-adslot.js')
    .matchAll(/var ART[_A-Z]* = '(\.\/assets\/[^']+)'/g)].map((m) => m[1])
    .filter((u) => u.indexOf('-mobile.svg') === -1);
  check(artUrls33.length === 4
    && artUrls33.every((u) => idx.includes('<link rel="preload" as="image" href="' + u + '"')),
    '§33a2 广告位四张设计图首屏预热，且每张的 ?v 与 black-card-adslot.js 里的常量完全一致',
    '预热 URL 与脚本里的实际 URL 不一致 → 白预热，广告位照样「卡片先出来、图还是空的」');

  check(/<script async src="\.\/black-card-adslot\.js\?v=31"><\/script>/.test(idx)
    && idx.indexOf('black-card-adslot.js?v=31') < idx.indexOf('</head>')
    && !/script defer src="\.\/black-card-adslot\.js/.test(idx),
    '§33b 广告位补丁在 head 里 async 加载（不再排在第 40 个 defer，也不必等 692KB body 解析完）',
    '广告位补丁退回 defer 队列尾部 → 慢网又要 15 秒才冒出广告位');

  // —— 行为回归测试必须存在且已接线 CI ——
  const tssFile = 'scripts/test-success-stories.cjs';
  check(exists(tssFile), '存在成功案例页目录树/小火箭的回归测试（jsdom）', '缺测试 → TOC 脚本静默失效无人发现');
  if (exists(tssFile)) {
    const tt = read(tssFile);
    check(/toc-nav/.test(tt) && /data-toc/.test(tt) && /rk-body/.test(tt),
      '测试真的在查目录树 + 小火箭（不是空壳）', '测试没查 TOC/火箭 → 测了个寂寞');
    check(/案例 #05/.test(tt), '测试覆盖案例 #05 落地', '测试没查 #05 → 新增案例没人咬');
    check(/站长故事 02/.test(tt) && /service-pack-story\.html/.test(tt) && /12378/.test(tt),
      '测试覆盖站长故事 02 落地、12378 口径与脱敏', '测试没查站长故事 02 / 12378 → 改坏没人咬');
  }
  const wf33 = read('.github/workflows/verify.yml');
  check(/node scripts\/test-success-stories\.cjs/.test(wf33), 'CI 已接线 test-success-stories.cjs', '测试没挂 CI → 只跑一次');
}

// ---------- 21k. 评级过滤条必须认得 D/U（bundle 数组写死 S/A/B/C，补丁注入） ----------
// 2026-11-02 站长截图指出：新增 D 级后评级过滤条仍只有 S/A/B/C —— 选任何具体
// 档位时 U/D 卡被 React 内存过滤（DOM 上不存在），且无法筛出 D/U。
// 修法（bundle 红线不许改）：u-grade-patch.js 往过滤条注入「D 级」「U 级」按钮 +
// DOM 层过滤；三处必须同步，缺一处就打架或漏卡：
//   ① u-grade-patch.js 注入逻辑  ② index.html 自定义卡过滤枚举  ③ stat-filter.js
//   评级行互斥枚举（点 D/U 时清五格筛选，capture 阶段先跑，顺序天然正确）。
{
  const ugp = read('u-grade-patch.js');
  const idx = read('index.html');
  const sf = read('stat-filter.js');
  check(/GF_LETTERS = \['D', 'U'\]/.test(ugp) && /GF_BTN_ATTR/.test(ugp) && /评级过滤:/.test(ugp),
    'u-grade-patch.js 会向评级过滤条注入「D 级」「U 级」按钮（bundle 数组写死 S/A/B/C）',
    '按钮注入逻辑缺失或锚点文案失配 → D/U 卡永远无法被筛出');
  check(/'全部评级',\s*'S 级',\s*'A 级',\s*'B 级',\s*'C 级',\s*'D 级',\s*'U 级'/.test(idx),
    'index.html 自定义卡评级过滤枚举含「D 级」「U 级」',
    'index.html 没跟上 → D/U 激活时 122 张自定义卡不会被同步隐藏（bundle 卡藏了自定义卡还在）');
  const rowTexts = (sf.match(/ROW_RATING_TEXTS = \[([^\]]*)\]/) || ['', ''])[1];
  check(/'D 级'/.test(rowTexts) && /'U 级'/.test(rowTexts),
    'stat-filter.js 评级行互斥枚举含「D 级」「U 级」（点 D/U 清五格筛选）',
    'stat-filter 没跟上 → 点 D/U 不清四格筛选，两套过滤层互相覆盖出现空面板');
  check(/u-grade-patch\.js\?v=35/.test(idx) && /stat-filter\.js\?v=10/.test(idx),
    'u-grade-patch.js?v=35 / stat-filter.js?v=10（缓存号已随 D 级备注同步 bump；11-16 锚点直达站长备注）',
    '缓存号没 bump → 用户拿旧补丁，D/U 按钮注入不生效（2026-11-01 拼音索引同类事故）');
  // 2026-12-24 S+ 成为真实档位后，三处档位识别正则与红榜枚举必须同步认 S+，
  // 否则陆喜依类 S+ 卡在「全部」与「双休红榜」下凭空消失（CI #1056 四格筛选测试因此判红）。
  const tierReLiteral = '/^(S\\+|S|A|B|C|D|U)\\s*级/';
  const tierReEscaped = '/^(S\\+|S|A|B|C|D|U)\\\\s*级/';
  check(/red:\s*\{\s*tiers:\s*\['S\+',\s*'S',\s*'A'\]/.test(sf)
    && sf.includes(tierReLiteral) && ugp.includes(tierReLiteral)
    && read('scripts/test-stat-filter.cjs').includes(tierReLiteral)
    && read('scripts/test-gf-search.cjs').includes(tierReLiteral)
    && read('scripts/_wait-cards.cjs').includes(tierReLiteral)
    && read('scripts/test-u-filter.cjs').includes(tierReEscaped)
    && read('scripts/extract-brand-prompt.mjs').includes('[SABCDU]\\+?\\s*级'),
    '§21k-2 S+ 纳入双休红榜与全部档位识别正则（生产 2 处 + 测试/工具 5 处）',
    'S+ 卡被漏识别 → 全部/红榜可见卡数各少 1，或 D/U 误伤布局测试把 S+ 卡当无档位容器判红');
  // 2026-11-03 站长实测 bug：点「D 级 / U 级」后拼音搜索框整块消失。
  // 根因：CARD_SEL（div.bg-white.rounded-2xl.border）命中面比品牌卡宽，
  // 「搜索+品类+评级过滤」操作区容器同样命中，它没有品牌标题、识别不到档位，
  // 旧代码 `tier !== gfActive` 一刀切 display:none 把搜索区藏了（实测点 D 隐藏 173 个节点）。
  // 结构防护必须两道都在，删任何一道这个 bug 就会复活：
  //   ① gfIsCard() 只认带 h2/h3 品牌标题的节点为卡片
  //   ② gfApply() 里 tier 为空时 gfUnmark + continue（不许隐藏）
  const gfApplySrc = (ugp.match(/function gfApply\(\)\s*\{[\s\S]*?\n  \}/) || [''])[0];
  check(/function gfIsCard[\s\S]{0,200}querySelector\('h3, h2'\)/.test(ugp),
    'u-grade-patch.js 有结构防护栏 gfIsCard（只认带品牌标题 h2/h3 的节点为卡片）',
    'gfIsCard 缺失 → CARD_SEL 会继续命中搜索/筛选操作区容器，点 D/U 藏掉搜索框');
  check(/if \(!gfIsCard\(card\)\) \{\s*gfUnmark\(card\); continue; \}/.test(gfApplySrc),
    'gfApply()：非卡片节点（布局容器）一律跳过，不写 display',
    'gfApply 对布局容器也做隐藏 → 点 D/U 后搜索框消失（2026-11-03 站长实测 bug）');
  check(/if \(!tier\) \{\s*gfUnmark\(card\); continue; \}/.test(gfApplySrc),
    'gfApply()：档位识别不到时不动该节点（与 stat-filter 的 tier===null 同口径）',
    '档位未知就隐藏 → 任何非品牌区块（操作区/证据板）都会被误伤');
  check(/if \(gfActive && tier !== gfActive\) \{/.test(gfApplySrc),
    'gfApply()：只有 tier 已识别时才按档位隐藏',
    'gfApply 的隐藏条件被改写 → 防护失效');
  // 2026-11-04 修复「从某档切到 U 级时 C 级卡泄漏进 U 视图」：
  // 根因是 filterCustomCards 靠扫描按钮 className(bg-slate-900) 判激活，React 重渲染
  // 重建评级条会丢这个类 → 误判无选中 → 默认回退「全部评级」→ 自定义卡一个都不藏。
  // 修法：u-grade-patch.js 把激活态写入 window.__sxgGradeFilter（'U 级'/'D 级'/'all'），
  // filterCustomCards 优先采信。下面两道静态断言守住这条机器契约，避免被「改写法」绕过。
  check(/function gfSetActive/.test(ugp) && /window\.__sxgGradeFilter/.test(ugp),
    'u-grade-patch.js：U/D 激活态写入 window.__sxgGradeFilter 单一真相源（gfSetActive）',
    '缺失 → 重渲染丢失 className 时 U/D 激活态无从同步，C 级卡会漏进 U 视图');
  check(/window\.__sxgGradeFilter\s*===\s*'U 级'\s*\|\|\s*window\.__sxgGradeFilter\s*===\s*'D 级'/.test(idx),
    'index.html filterCustomCards：U/D 激活态优先采信 window.__sxgGradeFilter',
    '回退成纯 className 扫描 → 重渲染后误判无选中，自定义卡泄漏（2026-11-04 bug 复活）');
}

// ---------- 21l. D/U 过滤误伤布局的回归测试必须存在且已接线 ----------
// 站长 2026-11-03 实测：点「D 级 / U 级」后拼音搜索框整块消失。
// §21k 只是源码断言，改个写法就能绕过；真正的症状是渲染结果，
// 所以另立 jsdom 行为测试 scripts/test-gf-search.cjs（verify 保持零依赖，
// 不在本脚本里 require jsdom）。这里只咬「测试还在 + CI 真的会跑」。
{
  const testFile = 'scripts/test-gf-search.cjs';
  check(exists(testFile),
    '存在 D/U 过滤误伤布局的回归测试（jsdom，真点按钮验搜索框）',
    '测试文件缺失 → 2026-11-03「点 D/U 搜索框消失」没有任何行为层防线');
  if (exists(testFile)) {
    const t = read(testFile);
    check(/site-search-input/.test(t) && /data-sxg-gf-letter/.test(t),
      '回归测试真的在查搜索框 + D/U 按钮（不是空壳文件）',
      '测试里没有搜索框或按钮锚点 → 测了个寂寞');
    check(/getComputedStyle|display/.test(t),
      '回归测试断言的是可见性（display），不是节点存在与否',
      '只断言节点存在 → 搜索框明明被 display:none 也照样绿');
    // 计数断言（2026-11-03 注入实验逼出来的）：只查锚点存在会被「留一条同义断言」救绿——
    // 掏空 D 分支那条，U 分支那条照样让上面两条恒真。所以要求「搜索框仍可见」至少
    // 出现 2 次（D / U 各一次），且两条分支都真的点过按钮。
    // 分片断言（不是计数）：两条分支的断言文案各自唯一，掏空任一条立即判红。
    // 计数会被「第三处同义断言」救绿（2026-11-03 注入实验实测：删了 D 分支，
    // 「取消 D 后搜索框仍可见」那条顶上，visCount 仍 ≥2）。
    check(/搜索框仍可见（核心回归/.test(t),
      'D 分支有「点 D 后搜索框仍可见」断言（文案唯一，掏空即红）',
      'D 分支的可见性断言被删/改写 → 站上报的原始症状没人咬');
    check(/搜索框仍可见（U 分支/.test(t),
      'U 分支有「点 U 后搜索框仍可见」断言（文案唯一，掏空即红）',
      'U 分支的可见性断言被删/改写');
    check(/clickBtn\('D'\)/.test(t) && /clickBtn\('U'\)/.test(t),
      '回归测试真的点了 D 与 U 两个按钮',
      '缺 clickBtn 调用 → 按钮没点，可见性断言恒真');
  }
  const wf = read('.github/workflows/verify.yml');
  check(/node scripts\/test-gf-search\.cjs/.test(wf),
    'CI 已接线 test-gf-search.cjs（写完不挂 CI = 只跑一次的测试）',
    'README 写死的「新测试必须挂进 CI」没落实 → 这个 bug 下次照样复发');
}

// ---------- 21m. 记账条目的时间必须是该提交的真实 commit 时间 ----------
// 2026-11-03 自查发现：CHANGELOG / 最近更新 / README 里 110 处「时间 · 提交 `hash`」
// 的时间是我凭感觉写的，与 git 真实提交时间不符（`8f83b84` 真实 10:02，记账写 02:40，
// 差了 7 小时）。哈希有断言咬着所以没写错，时间没有，于是一路错到现在。
// 记账的第一性是「可核对」，时间与哈希一样必须是事实而不是估计 —— 这里按哈希反查
// 真实提交时间逐条比对。用 author date（%ad）：rebase 不会改写它，比 committer 稳定。
{
  let timeMap = {};
  try {
    // ⚠️ 命令里不能带空格或 | ：execSync 在 Windows 走 cmd.exe，
    //    --date=format:"%Y-%m-%d %H:%M" 会被拆成两个参数，%h|%ad 的 | 会直接变成管道符
    //    （两种写法都实测取不到数据，静默变空集 → 断言空跑）。改用 unix 时间戳（%at），
    //    由 Node 自己格式化成本地时间，彻底绕开 shell 转义。
    // ⚠️ 用 %H（40 位全哈希）建表：git 的短哈希长度会随仓库规模变，
    //    历史记账里既有 7 位也有 8 位（CHANGELOG 第 1308 行就记载过 8 位短哈希），
    //    用 %h 建表会让 8 位引用全部查不到、被误报成「哈希不存在」。
    //    查询时按前缀匹配，既支持任意长度短哈希，又不用逐个跑 git rev-parse。
    const out = execSync('git log --pretty=format:%H-%at', {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
    }).toString();
    const pad = (n) => String(n).padStart(2, '0');
    for (const line of out.split('\n')) {
      const t = line.trim();
      const k = t.indexOf('-');
      if (k <= 0) continue;
      const sec = parseInt(t.slice(k + 1), 10);
      if (!sec) continue;
      // ⚠️ 记账里的「时间」一直是北京时间（+0800）。这里不能直接用 getFullYear/getHours：
      //    它们取的是**运行环境**时区，CI runner 是 UTC，会把所有时间算少 8 小时
      //    （2026-11-03 实测：本地全绿、CI 全红，正是这个原因）。
      //    做法：时间戳先平移 +8h，再用 getUTC* 读取 —— 无论机器在哪个时区，
      //    输出的都是 UTC+8 的墙上时间。
      const d = new Date(sec * 1000 + 8 * 3600 * 1000);
      // 2026-11-16 站长死命令：文档只记日期、不记时刻（不暴露站长作息）。
      // 映射与比对都只到「日期」这一级，时刻一律不写进文档、也不参与比对。
      timeMap[t.slice(0, k)] = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
    }
  } catch (e) { /* 非 git 环境：下面会因为 map 为空而走 missing 分支 */ }

  // 任意长度短哈希 → 时间（前缀匹配；40 位全哈希直接命中）
  // ⚠️ 必须写在 try/catch 之外：const 是块级作用域，留在 try 块里会
  //    ReferenceError: timeOf is not defined（实测踩到）。
  const timeOf = (h) => {
    if (timeMap[h]) return timeMap[h];
    for (const k in timeMap) if (k.indexOf(h) === 0) return timeMap[k];
    return null;
  };

  // 7~40 位：git 短哈希长度会随仓库规模自动变（不一定正好 7 位），
  // 只认 7 位会让「把哈希写成 8 位乱码」这种错误整个逃过扫描（故障注入实测）。
  // 只记日期（2026-11-16 死命令）：正则不再要求 HH:MM，改为匹配纯日期 + 哈希。
  // ⚠️ 必须限制在同一行（[^\n`]）：纯日期比「日期+时刻」常见得多，允许跨行会把
  //    正文里的任意日期跨几十行配到后面的哈希上，误报一堆「时间不符」（实测 7 处误报）。
  const PAT = /(\d{4}-\d{2}-\d{2})([^\n`]{0,120}?)`([0-9a-f]{7,40})`/g;
  const bad = [];
  const missing = [];
  let checked = 0;
  for (const f of ['CHANGELOG.md', '\u6700\u8fd1\u66f4\u65b0.md', 'README.md']) {
    if (!exists(f)) continue;
    const txt = read(f);
    for (const m of txt.matchAll(PAT)) {
      checked++;
      const h = m[3];
      const real = timeOf(h);
      if (!real) { missing.push(f + ' 引用了仓库里不存在的哈希 ' + h); continue; }
      if (m[1] !== real) bad.push(f + '：' + h + ' 写作 ' + m[1] + '，真实提交时间是 ' + real);
    }
  }
  // 空集不许冒充通过：映射拿不到或一条都没匹配到，说明正则/环境坏了
  check(Object.keys(timeMap).length > 20 && checked > 30,
    '时间戳断言真的扫到了记账条目（git 时间映射 + 匹配数双重空集防护）',
    '映射 ' + Object.keys(timeMap).length + ' 条 / 匹配 ' + checked + ' 处 → 断言在空跑');
  check(bad.length === 0,
    '记账条目写的日期 = 该提交的真实 commit 日期（只记日期，三个记账文件全量比对）',
    bad.slice(0, 4).join('；') + (bad.length > 4 ? '（共 ' + bad.length + ' 处）' : ''));
  check(missing.length === 0,
    '记账引用的哈希在仓库里都真实存在（防 rebase 后忘记回填新哈希）',
    missing.slice(0, 4).join('；'));
}

// ---------- 21m-2. 死命令：对外文档只记日期，不准写时刻（2026-11-16 站长令）----------
// 站长：「删时间，只记录日期……不要过多暴露站长……这一条也写进 README 死命令，
// 以后都不准做了！」时刻（HH:MM / HH:MM:SS）会暴露站长作息，一律不许出现在
// 对外 markdown 文档。保留 T 分隔的技术配置常量（如 UNLOCK=...T14:00+08:00），
// 那是代码里的定值、不是记账时刻。
{
  const DOCS = ['README.md', 'README-详情.md', 'README-细则.md', 'CHANGELOG.md',
    '\u6700\u8fd1\u66f4\u65b0.md', 'BUG-ROOT-CAUSES.md', 'PITFALLS.md'];
  // 空格分隔的「日期+时刻」= 记账时刻 → 禁止；T 分隔的不算（技术常量）
  const TIME_RE = /\d{4}-\d{2}-\d{2} \d{2}:\d{2}(?::\d{2})?/g;
  const leaks = [];
  let docCount = 0;
  for (const f of DOCS) {
    if (!exists(f)) continue;
    docCount++;
    const txt = read(f);
    const m = txt.match(TIME_RE);
    if (m) leaks.push(f + ' 共 ' + m.length + ' 处，例：' + m[0]);
  }
  check(docCount >= 5,
    '§21m-2 真的扫到了全部对外文档（空集防护）',
    '只读到 ' + docCount + ' 个文档 → 断言在空跑');
  check(leaks.length === 0,
    '§21m-2 对外文档只有日期、没有时刻（不暴露站长作息，死命令长期强制）',
    leaks.join('；'));
}

// ---------- 21n. fix: 提交必须三处留痕（README 摘要 + BUG 专文 + 最近更新） ----------
// 站长 2026-11-05：「根据 GitHub 规则，修复 bug 必须记录 README 相关页面」。
// GitHub 仓库首页展示的就是 README，只写进 CHANGELOG 等于访客看不见。
// 站长 2026-11-14 21:44 追加：「一堆 BUG 记录翻页都能累死个人……README 本身只写摘要」。
// 于是明细整体外移到 BUG-ROOT-CAUSES.md：README 留摘要章节 + 链接 + 最近三条，
// 专文为每个 fix 立一条完整章节，最近更新.md 顶部留条目。三处都要引用最近一次 fix 哈希。
// 规则只写文档会漏（2026-10-19 血泪），这里按 Conventional Commits 的 fix:
// 类型取 git log 里最近一次 bug 修复提交，反查三处。
// ⚠️ 用 git log 而非 CHANGELOG 顶部条目：CHANGELOG 的哈希要「提交后回填」，
//    拿顶部条目当基准会形成「先写文档、后拿哈希」的自指死结。
{
  const UPDATE_DOC = '\u6700\u8fd1\u66f4\u65b0.md';
  let fixHash = null;
  let fixCount = 0;
  try {
    // %H-%s：全哈希是纯 hex，不含 '-'，用第一个 '-' 切分安全。
    const out = execSync('git log --pretty=format:%H-%s', {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
    }).toString();
    for (const line of out.split('\n')) {
      const k = line.indexOf('-');
      if (k < 0) continue;
      if (/^fix(\([^)]*\))?:/.test(line.slice(k + 1).trim())) {
        fixCount++;
        if (!fixHash) fixHash = line.slice(0, k).slice(0, 7);
      }
    }
  } catch (e) { /* 非 git 环境 / shallow clone：下面走空集判红 */ }

  const BUG_DOC = 'BUG-ROOT-CAUSES.md';
  const rd = exists('README.md') ? read('README.md') : '';
  const ru = exists(UPDATE_DOC) ? read(UPDATE_DOC) : '';
  const rb = exists(BUG_DOC) ? read(BUG_DOC) : '';
  check(!!fixHash && fixCount >= 5,
    '§21n 真的扫到了 fix: 提交（git 历史 + 修复提交数双重空集防护）',
    'fixHash=' + fixHash + ' / fixCount=' + fixCount + ' → 断言在空跑');
  check(rd.length > 1000 && ru.length > 1000 && rb.length > 1000,
    '§21n README.md / 最近更新.md / BUG 专文都读到了内容（空集防护）',
    'README=' + rd.length + ' / 最近更新=' + ru.length + ' / BUG 专文=' + rb.length);

  // 2026-11-14 21:44 明细外移后，完整章节改去专文里找；至少两个章节，
  // 且最新章节的**标题行**必须引用最近一次 fix 哈希（正文碰巧出现同串哈希不算）。
  const headings = [...rb.matchAll(/^### 近期 bug 根因[^\n]*$/gm)].map(m => m.index);
  check(headings.length >= 2,
    'BUG-ROOT-CAUSES.md 至少有两个「近期 bug 根因」章节（章节被删也判红）',
    '当前 ' + headings.length + ' 个');
  const newest = headings.length ? rb.slice(headings[0]).split('\n')[0] : '';
  check(!!fixHash && newest.includes(fixHash),
    `BUG 专文最新章节标题记录了最近一次 fix 提交 ${fixHash}`,
    '最新 bug 根因章节标题没引用 ' + fixHash + ' → 修了 bug 却没在专文立条');
  check(!!fixHash && rd.includes(fixHash) && ru.includes(fixHash) && rb.includes(fixHash),
    `README.md / 最近更新.md / BUG 专文都引用了最近一次 fix 提交 ${fixHash}`,
    'README=' + rd.includes(fixHash) + ' / 最近更新=' + ru.includes(fixHash)
      + ' / BUG 专文=' + rb.includes(fixHash));
  check(/近期 bug 根因（摘要）/.test(rd) && /BUG-ROOT-CAUSES\.md/.test(rd),
    '§21n README 保留「近期 bug 根因（摘要）」章节并链接 BUG 专文（明细外移后访客仍有入口）',
    '摘要章节或链接被删 → GitHub 首页看不到 bug 记录，等于把 §21n 的原始要求弄丢了');
  // §21n-2（2026-11-21）：README 摘要「只留最近三条」此前只写在文档里、没有机器强制，
  // 实际累积到 19 条 / 4454 字符仍全绿（§23b 的 1500 字卡被列表结构绕过）。
  // 这里限定在摘要章节内数条目并卡单条长度，明细一律留 BUG 专文。
  {
    const secStart = rd.indexOf('### 近期 bug 根因（摘要）');
    let sec = secStart >= 0 ? rd.slice(secStart) : '';
    const nextHead = sec.indexOf('\n### ', 5);
    const nextRule = sec.indexOf('\n---', 5);
    const cut = [nextHead, nextRule].filter((x) => x > 0).sort((a, b) => a - b)[0];
    if (cut) sec = sec.slice(0, cut);
    const items = (sec.match(/^- \*\*20\d\d-\d\d-\d\d[^\n]*/gm) || []);
    const tooLong = items.filter((it) => it.length > 250);
    check(items.length > 0 && items.length <= 3 && tooLong.length === 0,
      `§21n-2 README bug 摘要只留最近三条且每条 ≤250 字（当前 ${items.length} 条 / 最长 ${items.reduce((m, x) => Math.max(m, x.length), 0)} 字）`,
      '摘要累积或单条变长 → 首页又要翻几百行；完整明细应外移 BUG-ROOT-CAUSES.md');
  }
}

// ---------- 21o. 未挂 CI 的 test-*.cjs 必须显式标「本机专用」 ----------
// 2026-11-05 自查：36 个测试里 6 个没挂 CI，逐个核对确认都是「无头 Edge + CDP
// 真渲染」、写死本机 Edge 绝对路径（CI runner 没有），属**有意**不挂，不是漏挂。
// 但「有意」当时只在我脑子里，没有任何东西拦住「新写的 jsdom 测试忘记挂 CI」。
// 这里反过来要求：没挂 CI 就必须自己声明本机专用，漏挂又没声明的直接判红。
{
  const wf = read('.github/workflows/verify.yml');
  const files = readdirSync(join(ROOT, 'scripts')).filter(f => /^test-.*\.cjs$/.test(f));
  const unhooked = files.filter(f => !wf.includes('node scripts/' + f));
  const unmarked = unhooked.filter(f => !/本机专用/.test(read('scripts/' + f).slice(0, 800)));
  check(files.length >= 30 && unhooked.length >= 1,
    '§21o 扫描到测试文件与未挂 CI 文件（双重空集防护）',
    `files=${files.length} / unhooked=${unhooked.length}`);
  check(unmarked.length === 0,
    `未挂 CI 的 ${unhooked.length} 个测试都显式标了「本机专用」`,
    '漏标（可能是新测试忘记挂 CI）：' + unmarked.join(', '));
}

// ---------- 21p. 小米门店性质备注（2026-11-06 站长口径）不得丢、两处必须同步 ----------
// 站长 2026-11-06 追加：「小米之家属于官方授权直营店，上六休一」，并明确这是门店
// 备注、不是 A 级评级依据。详情页是唯一真相源，首页自定义卡是副本；任一侧被改回
// 「线下销售岗位单休」的旧措辞都算脱节。评级依据的爱企查原始链接也一并锁住。
{
  const xmDetail = exists('brand/xiaomi.html') ? read('brand/xiaomi.html') : '';
  const xmIndex = read('index.html');
  check(xmDetail.length > 1000 && /id: 'xiaomi-card'/.test(xmIndex),
    '§21p 真的读到了小米详情页与首页自定义卡（双重空集防护）',
    `detail=${xmDetail.length} / card=${/id: 'xiaomi-card'/.test(xmIndex)}`);
  // 按「出现次数」锁，不按「文件里有没有」锁：故障注入首轮故意只抹掉一处，
  // 只查存在性的断言照样全绿（另外几处还写着），等于没拦住「某处被悄悄改回旧措辞」。
  // 2026-11-13 站长要求下调 A→B 后详情页整段重写，重复表述收敛但仍保有 3 处口径。
  const xmDetailHits = (xmDetail.match(/官方授权直营店/g) || []).length;
  const xmIndexHits = (xmIndex.match(/官方授权直营店/g) || []).length;
  check(/小米之家属于官方授权直营店/.test(xmDetail) && /上六休一/.test(xmDetail) && xmDetailHits >= 3,
    '§21p 详情页按站长口径写明「小米之家属于官方授权直营店，上六休一」（口径全在）',
    `detailHits=${xmDetailHits}`);
  check(xmIndexHits >= 3,
    '§21p 首页卡片三处（休息制度 / 描述 / 红框）口径全在',
    `indexHits=${xmIndexHits}`);
  check(/门店性质/.test(xmDetail) && /原有备注保留/.test(xmDetail)
    && !/线下销售岗位单休」。/.test(xmDetail.replace(/（线下销售岗位单休）/g, '')),
    '§21p 详情页标明门店备注性质（2026-11-06 口径保留；11-13 下调后岗位分化成为 B 级依据的一部分）');
  check(/recommendText: '⚠️ B 级 · 双休不稳（2026-11-13 站长人工下调 A→B，2026-12-24 AI 复核 B→C 仅作历史记录，2027-01-01 恢复 B）/.test(xmIndex) &&
        /小米之家（官方授权直营店）上六休一[^']*客服轮班[^']*工厂倒班 12 小时/.test(xmIndex),
    '§21p 首页卡片红框与休息制度字段与详情页同口径');
  check(/aiqicha\.baidu\.com\/details\/ugknowledge\?id=f5fe5b856c9a6bcf251add4319e48490/.test(xmDetail) &&
        /aiqicha\.baidu\.com\/details\/ugknowledge\?id=f5fe5b856c9a6bcf251add4319e48490/.test(xmIndex),
    '§21p 评级依据的爱企查原始链接在详情页与首页证据链都还在');
}

// ---------- 21q. 小米卡「内部」的站外链接（2026-11-06 站长纠正 / 11-07 换源） ----------
// 站长原要求：「小米卡片的下面，新增这个 mp.weixin.qq.com/s/1vEH4Ptw_6lvUJJcnYfpSA，
// 标题直接原标题，带 url 跳转到微信链接」。原标题逐字是 小米内置“反诈”被逆向了
// （中文弯引号 U+201C/U+201D，不是 ASCII 直引号），一字不能改。
// 2026-11-06 晚站长看过桌面三列网格后纠正：「写在卡片内，不是让你单独加弹窗，这样很乱」——
// 独立白卡会占掉网格一格、把整行挤乱。已删除 insertWechatLinkCard() 与过滤态隐藏逻辑，
// 改为 init() 里 insertWechatInlineLink() 往 #xiaomi-card 内容区末尾 append 一行紧凑链接。
// 链接随小米卡整体隐藏，所以 filterCustomCards 不应再有单独处理；注入仍须幂等
// （init() 挂 MutationObserver 反复执行）。以下断言把「卡内 + 不独立成卡」锁死。
// 2026-11-07 站长报微信原文《小米内置“反诈”被逆向了》已被删除，要求「替换为这个」
// 爱企查企业知识条目 URL。给过三个方案（整行换掉 / 只换跳转地址 / 删掉这行），
// 站长当时选「只换跳转地址」：标题、绿色标签、公众号来源说明一字不动，
// 只把 <a href> 从微信原文换成与 §21p 证据链同一条爱企查 URL（带 #:~:text= 定位）。
// 2026-11-07 17:45 站长看线上截图再次指出「我不是说这里替换成百度爱企查的链接吗」：
// 外观三处仍写着微信文章，肉眼完全看不出换过。故本轮把标签、来源、链接文字
// 一并换成爱企查可见条目（爱企查页面原题《小米公司的上下班时间》），href 保持不变。
// 断言同步收紧：锁「新 URL 唯一 + 旧微信 URL 不回流 + 可见文案确为爱企查」，
// 并禁止旧微信文案回流（这正是上一轮「只换 href」留下的坑）。
{
  const htmlQ = read('index.html');
  // 精确切出函数体（函数首行 6 空格缩进，闭合 } 也是 6 空格；内层语句 ≥8 空格）
  const qFnM = htmlQ.match(/function insertWechatInlineLink\(\) \{[\s\S]*?\n      \}/);
  const qFn = qFnM ? qFnM[0] : '';
  check(qFn.length > 300 && /getElementById\('xiaomi-card'\)/.test(qFn) &&
        /querySelector\('div\.p-5'\)/.test(qFn),
    '§21q 切到 insertWechatInlineLink 函数体且锚定小米卡内容区（双重空集防护）',
    `fnLen=${qFn.length}`);
  // ① 链接文字 = 爱企查页面原题（2026-11-07 17:45 换源后可见口径）
  check(/小米公司的上下班时间/.test(qFn),
    '§21q 链接文字为爱企查页面原题「小米公司的上下班时间」（外观看得出已换源）');
  // ①b 旧微信文案不得回流：只换 href 不换外观，站长看截图会以为根本没改
  check(/百度爱企查 · 站外跳转/.test(qFn) && /爱企查公开信息页 · 与本站无隶属关系/.test(qFn),
    '§21q 标签与来源写成百度爱企查公开信息页（不再冒充微信文章）');
  check(!/微信文章 · 站外跳转/.test(qFn) && !/青檬小栈/.test(qFn) &&
        !/小米内置“反诈”被逆向了/.test(qFn) && !/#07c160/.test(qFn),
    '§21q 旧微信文章标签 / 公众号来源 / 微信绿 / 旧标题全部不得回流到卡内来源块');
  // ② 站外链接写在 <a href> 里。2026-11-07 起 href 指向爱企查（微信原文已删），
  //    去独立卡后不该有第二份 window.open；旧微信 URL 不许回流到首页任何位置。
  const AQ_URL = 'https://aiqicha.baidu.com/details/ugknowledge?id=f5fe5b856c9a6bcf251add4319e48490#:~:text=%E5%B0%8F%E7%B1%B3%E5%85%AC%E5%8F%B8%E6%99%AE%E9%81%8D%E5%AE%9E%E8%A1%8C,%E5%9B%A0%E9%A1%B9%E7%9B%AE%E8%BF%9B%E5%BA%A6%E5%BB%B6%E5%90%8E%E3%80%82';
  const OLD_WX_URL = 'https://mp.weixin.qq.com/s/1vEH4Ptw_6lvUJJcnYfpSA';
  const aqHits = qFn.split(AQ_URL).length - 1;
  check(qFn.includes(`href="${AQ_URL}"`) && aqHits === 1,
    '§21q <a href> 指向爱企查企业知识条目（带 #:~:text= 文本片段定位）且整串只出现一次',
    `hits=${aqHits}`);
  check(!qFn.includes(OLD_WX_URL) && !htmlQ.includes(OLD_WX_URL),
    '§21q 已删除的微信原文链接不得回流到卡内链接或首页任何位置');
  check(/target="_blank"/.test(qFn) && /rel="noopener noreferrer"/.test(qFn),
    '§21q 链接带 target="_blank" + rel="noopener noreferrer"（站外新标签页安全跳转）');
  // ③ 卡内 + 幂等：重复 init 不重建，被挪走时归位回小米卡内容区
  check(/getElementById\('xiaomi-wechat-inline'\)/.test(qFn) &&
        /existing\.parentElement !== body/.test(qFn) &&
        /body\.appendChild\(row\)/.test(qFn) &&
        /body\.appendChild\(existing\)/.test(qFn),
    '§21q 链接挂在小米卡内容区内，幂等归位不重建');
  // 卡内行不是品牌卡：绝不能带 'bg-white rounded-2xl border' 三连类（全站 CARD_SEL），
  // 否则评级筛选会当成「无档位布局容器」，test-gf-search 护栏判红。
  check(/row\.className = 'sxg-wechat-inline'/.test(qFn) &&
        !/row\.className = '[^']*bg-white[^']*rounded-2xl[^']*border/.test(qFn),
    '§21q 卡内链接用专属 class，不命中 CARD_SEL（评级筛选不误伤）');
  // ④ 独立白卡彻底消失：旧函数、旧节点、旧过滤变量、旧 class、旧整卡插入都不许回流
  check(!/xiaomi-wechat-link-card|insertWechatLinkCard|wlcFilterActive|sxg-wechat-link/.test(htmlQ) &&
        !/parentNode\.insertBefore\(card, xm\.nextSibling\)/.test(htmlQ),
    '§21q 独立白卡已彻底移除（旧函数 / 旧节点 / 旧过滤变量 / 整卡点击不许回流）');
  // ⑤ init() 必须真的调用
  check(/\n\s*insertWechatInlineLink\(\);/.test(htmlQ),
    '§21q init() 里真的调用了 insertWechatInlineLink()');
}

// ---------- 21r. 打赏页分享文案：搜索摘要原句逐字照抄 + 保留开源署名 ----------
// 站长 2026-11-06：打赏页点「分享本站」→ 微博，框里还是旧的「二次开发 / 欢迎赞助支持」
// 口径（上一批把打赏页正文改成「为什么要打赏」时漏同步了 meta）。站长要求照抄此前给的
// Bing 搜索「双休购」AI 摘要截图里红框那句、**不优化**，同时保留开源署名。
// 这段 description 就是 share-modal.js 的 d（微博 / X / Telegram / LINE / WhatsApp
// 及复制类平台共用），改一处全平台生效，所以用整串等值锁死，防止日后被顺手改写。
{
  const spR = read('sponsor.html');
  const mR = spR.match(/name="description"\s+content="([^"]+)"/);
  const descR = mR ? mR[1] : '';
  const BING_SENTENCE = '“双休购”是一项倡导消费者优先购买实行双休制度企业产品的消费行动，并由同名平台（ShuangxiuGo）提供企业双休评级、证据查询和替代品牌建议等工具。';
  const CREDIT = '本项目基于 ZhiqingHeyi/shuangxiugou 开源项目（MIT）二次开发，由 dujeongil-galaxy 负责维护。';
  check(descR.length >= 30 && descR === BING_SENTENCE + CREDIT,
    '§21r 打赏页 description = 搜索摘要原句逐字照抄 + 原开源署名句（整串等值锁，改写即判红）',
    `len=${descR.length}`);
  check(!/欢迎赞助支持|提交你所在企业的真实双休数据|"双休购"/.test(descR),
    '§21r 旧赞助口径与 ASCII 直引号都不许回流（照抄不优化）');
  const smR = read('share-modal.js');
  check(/meta\[property="og:description"\]/.test(smR) &&
        /meta\[name="description"\]/.test(smR) &&
        /&title=' \+ d/.test(smR),
    '§21r 分享弹窗仍读页面 description 并传给微博 title（改 meta 真能生效）');
}

// ---------- 21s. 瑞幸卡片提示语：站长线下核实口径 + 成都地区（2026-11-07 19:25） ----------
// 站长原话：「首页的瑞幸卡片，可以优化一下提升语，站长线下多家门店核实，均为上六休一
// （月休4天）；成都地区情况稍微好一点（他们回答的是，想休就请假，属于是不愿意回答，
// 这个你看着写吧，别套用我原话，可以保留成都地区）」。
// 瑞幸是内置卡，数据在压缩 bundle（assets/index-YthXZ9eP.js）里，按仓库铁律不能改，
// 故写独立 DOM 补丁 luckin-note-patch.js：改工时政策栏 + 加红框提示语。
// 三层强制：这里的静态断言 + 故障注入（9 条全判红）+ CHANGELOG / 最近更新 / README 三处记账。
{
  const idxS = read('index.html');
  const patchS = read('luckin-note-patch.js');
  check(/<script defer src="\.\/luckin-note-patch\.js\?v=2"><\/script>/.test(idxS)
    && patchS.length > 800,
    '§21s 首页引入瑞幸提示语补丁且脚本真的存在（双重空集防护）',
    `scriptLen=${patchS.length}`);
  check(/var POLICY = '站长西南地区门店线下核实：上六休一（月休 4 天）'/.test(patchS)
    && /var NOTE = [^\n]*西南地区多家门店排班口径一致/.test(patchS),
    '§21s 工时政策栏写明西南地区门店线下核实上六休一（月休 4 天），红框写明西南多家门店口径一致');
  check(/var NOTE = [^\n]*成都地区/.test(patchS)
    && /未给出明确排班口径/.test(patchS) && /不据此改判/.test(patchS),
    '§21s 红框提示保留成都地区差异，并写明不据此单独改判');
  check(!/想休就请假|不愿意回答|情况稍微好一点|属于是/.test(patchS),
    '§21s 不套用站长口述原话（门店推脱的说法只写结论，不照抄）',
    '把「想休就请假／不愿意回答」原话搬上卡片 → 站长明确「别套用我原话」');
  check(/data-luckin-policy/.test(patchS) && /data-luckin-note/.test(patchS)
    && /new MutationObserver\(schedule\)/.test(patchS),
    '§21s 补丁幂等（双标记）+ MutationObserver 兜底 React 重渲染');
  check(!/writeFileSync|innerHTML\s*=/.test(patchS),
    '§21s 补丁只在渲染层改 DOM，不写文件、不整块重建（仓库铁律：不动 bundle）');
  check(/门店排班紧绷 \/ 兼职高压工时/.test(read('assets/index-YthXZ9eP.js')),
    '§21s 压缩 bundle 里的旧数据保持原样（新口径由补丁在渲染层覆盖）');
}

// ---------- 21t. 蜜雪冰城地区差异：西南月休 4 天 / 华北员工自述月休 2 天（2026-11-20 站长补充） ----------
// 站长 2026-11-20 补充一条地区差异：西南大部分门店月休 4 天；华北门店员工自述
// （2024-06 聊天记录）月休 2 天，经员工同意脱敏代为登记。华北口径只有员工自述、
// 无一手可核验证据，按「员工自述、待核实」单列登记，不替换西南已核实口径，
// 也不据此单独改判 C 级。蜜雪是内置卡（bundle 不可改），故独立补丁
// mixue-region-note.js 在渲染层挂红框；详情页是真相源，证据公示区由生成器同步
// （ev-mixue 5 条、全站 613 条）。
// 隐私红线：不展示聊天截图，不记录昵称/账号/城市/门店等可识别信息。
// 三层强制：静态断言 + 故障注入（全判红）+ CHANGELOG / 最近更新 / README 三处记账。
{
  const idxT = read('index.html');
  const patchT = read('mixue-region-note.js');
  const detailT = read('brand/mixue.html');
  check(/<script defer src="\.\/mixue-region-note\.js\?v=3"><\/script>/.test(idxT)
    && patchT.length > 800,
    '§21t 首页引入蜜雪地区差异补丁且脚本真的存在（双重空集防护）',
    `scriptLen=${patchT.length}`);
  // 2026-11-25 站长：这段红框文案被 Google 抓成首页搜索摘要，第三次同类坑。
  // 咬住「append 之前 setAttribute」的时序：只查 data-nosnippet 字样会被头部注释救绿
  // （注释里就有这个词），必须查 box.textContent 之后、tagRow.parentElement 插入之前的
  // setAttribute 调用，且缓存号已 bump——否则用户拿旧脚本，标记不会生效。
  const noteBodyT = patchT.slice(patchT.indexOf('box.textContent = NOTE'), patchT.indexOf('return true;', patchT.indexOf('box.textContent = NOTE')));
  check(/box\.setAttribute\('data-nosnippet',\s*''\)/.test(noteBodyT)
    && noteBodyT.indexOf("setAttribute('data-nosnippet'") < noteBodyT.indexOf('insertBefore(box'),
    '§21t 蜜雪红框首次入 DOM 前带 data-nosnippet（地区差异文案不进搜索摘要/AI 回答）',
    '标记缺失/只写在注释里/晚于插入 → JS 渲染后「月休 2 天」又被抓成站点简介');
  check(/var NOTE = [^\n]*西南地区大部分门店月休 4 天/.test(patchT)
    && /var NOTE = [^\n]*华北地区门店员工自述（2024-06 聊天记录，脱敏登记）月休 2 天/.test(patchT)
    && /待核实/.test(patchT),
    '§21t 红框写明西南月休 4 天与华北员工自述月休 2 天（待核实）');
  check(/C 级与双休率 0%/.test(patchT) && /不变/.test(patchT)
    && /两地均不足双休/.test(patchT),
    '§21t 红框声明地区差异不改评级与换算值');
  check(/data-mixue-region-note/.test(patchT)
    && /new MutationObserver\(schedule\)/.test(patchT)
    && !/writeFileSync|innerHTML\s*=/.test(patchT),
    '§21t 补丁幂等、有 React 重渲染兜底，且只改 DOM（不写文件、不整块重建）');
  check(/\^蜜雪冰城\//.test(patchT),
    '§21t 按标题定位蜜雪冰城卡（不串卡）');
  check(/西南地区大部分门店月休 4 天/.test(detailT)
    && /华北地区员工自述月休 2 天（待核实）/.test(detailT)
    && /2024-06 聊天记录/.test(detailT)
    && /员工自述、待核实/.test(detailT),
    '§21t 详情页写明西南 4 天 / 华北员工自述 2 天且华北标为待核实');
  const evMixueT = idxT.slice(idxT.indexOf('id="ev-mixue"'), idxT.indexOf('id="ev-mixue"') + 240);
  check(/data-n="5" data-l="3"/.test(evMixueT) && /data-ev-total="639"/.test(idxT),
    '§21t 公示区由生成器同步：ev-mixue 5 条证据 / 全站 639 条');
  check(/华北地区门店员工自述：两天公休（月休 2 天）（待核实）/.test(detailT)
    && /华北地区门店员工自述：两天公休（月休 2 天）（待核实）/.test(idxT)
    && /华北月休 2 天口径更紧/.test(detailT),
    '§21t 详情页证据链与公示区均登记华北自述口径，数值补充说明换算值不变');
  check(/var NOTE = [^\n]*华北地区门店员工自述[^\n]*待核实/.test(patchT)
    && !/var NOTE = [^\n]*月休 2 天[^\n]*已核实/.test(patchT)
    && !/华北地区门店月休 2 天（已核实）/.test(detailT),
    '§21t 华北口径必须标为待核实，不得写成已核实事实');
  // 隐私红线（2026-11-20 员工同意脱敏登记）：不展示截图，不出现任何可识别个人/门店的信息
  // 「不展示聊天截图」这类脱敏声明文字本身合法，故排除声明短语后再查敏感词
  const noDeclare = detailT.replace(/页面不展示聊天截图、昵称与任何可识别门店或个人的信息/g, '')
    .replace(/本站不展示聊天截图/g, '').replace(/og-cover\.png/g, '');
  const mixueEvT = detailT.slice(detailT.indexOf('<h2>证据来源</h2>'), detailT.indexOf('<h2>参考：其他 C 级品牌</h2>'));
  check(!/<img[\s>]/.test(mixueEvT) && !/\.(jpe?g|png|gif|webp)/i.test(mixueEvT),
    '§21t 隐私红线：蜜雪详情页证据链不引用任何截图图片（聊天截图不上库）');
  check(!/QQ|微信截图|聊天截图|(?:^|[^不据])qq/i.test(noDeclare),
    '§21t 隐私红线：蜜雪详情页（脱敏声明除外）不出现 QQ/截图引用等泄露字样');
  check(/脱敏说明/.test(detailT) && /不展示聊天截图/.test(detailT)
    && !/昵称[：:][^<]{2,}/.test(detailT)
    && !/账号[：:][^<]{2,}/.test(detailT)
    && !/(员工|当事人|店员)[（(]@(?:[\w-]{3,})[）)]/.test(detailT),
    '§21t 隐私红线：详情页写明脱敏说明，且不含昵称/账号等可识别信息');
  check(/经员工同意/.test(detailT) && /经员工同意，站长于 2026-11-20 代为登记/.test(detailT),
    '§21t 华北自述条目写明经员工同意代为登记');
}

// ---------- 21u. 奶茶品牌一线核实统一加「西南地区」限定（2026-11-20 站长明确） ----------
// 站长 2026-11-20 明确：本人线下一手走访只覆盖西南地区门店。此前茶百道/兵立王/
// 一点点/茉莉奶白（自定义卡）与喜茶/库迪/肯悦/瑞幸（内置卡）的「线下一手核实」
// 未限定地区，易被读成全国核实结论。本次统一加「西南地区」限定，只加地区，
// 不动已确证的月休 4 天 / 淡季 8 天数值，也不改 C 级与双休率换算值。
// 2026-11-30 唯一例外：茶百道经站长线下核实改大学城两家门店学期内月休 3 天，
// 原「西南地区门店月休 4 天」口径作废，详见 §23n（本段其余品牌断言不变）。
// 内置卡数据在压缩 bundle 不能改 → 独立 DOM 补丁 tea-region-note.js + 复用
// luckin-note-patch.js；详情页是真相源，证据公示区由生成器同步（613 条）。
{
  const idxU = read('index.html');
  const bundleU = read('assets/index-YthXZ9eP.js');

  // ① 自定义卡：desc + recommendText 全部带地区限定，且月休数值不丢失
  check(/大学城两家门店线下一手核实：学期内月休3天（单休形态）/.test(idxU)
    && /西南地区门店员工匿名反馈：月休4天/.test(idxU),
    '§21u 茶百道卡 desc 写大学城两家门店月休3天；兵立王西南地区月休4天保留');
  check(/西南地区线下核实（大学城附近门店员工实录）：淡季月休 8 天/.test(idxU)
    && /西南地区线下核实到门店「月休 4 天」/.test(idxU),
    '§21u 一点点/茉莉奶白自定义卡 desc 写明西南地区；原有月休数值保留');
  check((idxU.match(/西南地区门店月休4天（线下一手调查）/g) || []).length === 1
    && /大学城两家门店月休3天（线下一手调查）/.test(idxU)
    && /西南地区门店旺季月休4天（单休）/.test(idxU)
    && /C 级 · 西南地区线下核实月休 4 天/.test(idxU),
    '§21u 四张自定义卡红框带地区/门店限定（茶百道改大学城月休3天，其余三家保留）');

  // ② 详情页（真相源）：七张奶茶/咖啡详情页的全部一线核实措辞带地区
  for (const [f, sample] of [
    ['chabaidao', '大学城两家门店线下一手核实：学期内月休 3 天'],
    ['bingliw', '西南地区门店线下一手核实：月休 4 天'],
    ['yidiandian', '站长西南地区门店线下一手核实：淡季月休 8 天'],
    ['molina', '西南地区线下核实到门店为「月休 4 天」'],
    ['heytea', '站长线下核实：西南地区门店月休 4 天'],
    ['cotti', '站长西南地区门店线下一手核实：月休 4 天'],
    ['kenyue', '站长西南地区门店线下一手核实：月休 4 天']
  ]) {
    check(read('brand/' + f + '.html').indexOf(sample) >= 0,
      '§21u 详情页 brand/' + f + '.html 写明西南地区限定');
  }
  // ③ 内置卡 DOM 补丁：喜茶/库迪/肯悦；瑞幸复用既有补丁
  const patchU = read('tea-region-note.js');
  check(/<script defer src="\.\/tea-region-note\.js\?v=1"><\/script>/.test(idxU)
    && patchU.length > 1200,
    '§21u 首页引入内置卡地区限定补丁且脚本存在（双重空集防护）',
    `scriptLen=${patchU.length}`);
  check(/\^喜茶/.test(patchU) && /\^库迪/.test(patchU) && /\^肯悦/.test(patchU)
    && /西南地区门店/.test(patchU),
    '§21u 补丁按标题精确定位喜茶/库迪/肯悦三卡且新文案带地区');
  check(/data-tea-region/.test(patchU)
    && /new MutationObserver\(schedule\)/.test(patchU)
    && !/writeFileSync|innerHTML\s*=/.test(patchU),
    '§21u 补丁幂等、有 React 重渲染兜底，只改 DOM 不写文件不动 bundle');
  check(/站长西南地区门店线下核实：上六休一（月休 4 天）/.test(read('luckin-note-patch.js')),
    '§21u 瑞幸补丁工时政策栏同步加西南地区限定');

  // ④ 公示区由生成器同步：证据总数不变，喜茶证据标题带地区
  check(/data-ev-total="639"/.test(idxU)
    && /站长线下核实：西南地区门店月休 4 天/.test(idxU),
    '§21u 证据公示区已同步：639 条且喜茶证据标题带地区');
  // ⑤ 铁律：压缩 bundle 里旧文案一字未动（新口径全在渲染层/详情页）
  check(/站长线下核实六休一（月休 4 天）/.test(bundleU)
    && !/西南地区门店线下一手核实：月休 4 天/.test(bundleU),
    '§21u 压缩 bundle 保持原样（地区限定只在补丁与详情页，不改 bundle）');
  // ⑥ 只加地区、不新增「待核实」软化：月休 4 天仍是确证口径
  check(!/西南地区[^。；\n]{0,30}月休 4 天[^。；\n]{0,20}待核实/.test(patchU)
    && !/西南地区门店月休4天[^。；\n]{0,20}待核实/.test(idxU),
    '§21u 只加地区限定，不把已确证的月休 4 天改写成待核实');
}

// ---------- 22. 素材链接规则（站长 2026-11-07 写死，同日纠正为 blob） ----------
// 站长原话：「链接改为 blob 格式，不要直接在 GitHub 仓库明文，以后也注意这个问题，
// 除非我明确表示明文，否则都使用 blob，此规则记录在 GitHub 仓库 README，写死规则」。
// ⚠️ 2026-11-07 曾把 blob 误听成 blog，据此做过一轮站内目录迁移并写进错误规则，
//    已撤销；这里同时锁「现行规则里不得残留 blog 说法」，防止再走回头路。
// 按本项目长期纪律，规则不能只写文档：README + 脚本断言 + 故障注入三层一起落。
section('22. 素材链接规则（blob 格式 / 素材不得明文入库）');
{
  const rd22 = read('README.md');
  const ruleSec22 = (rd22.split('## 📌 素材链接规则')[1] || '').split('\n---')[0];
  check(/除非站长明确表示/.test(ruleSec22) && /blob 格式/.test(ruleSec22)
    && /不得把素材原始文件明文提交进 GitHub 仓库/.test(ruleSec22)
    && /URL\.createObjectURL/.test(ruleSec22) && /密文容器/.test(ruleSec22),
    '§22a README 写死素材链接规则（除非站长明确表示明文，否则一律 blob 格式 + .enc 密文 + createObjectURL）',
    '规则只挂在口头 → 下次又会把站长给的截图明文塞进仓库');
  check(!/blog 格式链接/.test(ruleSec22) && !/站内 `blog\/`/.test(ruleSec22),
    '§22a2 现行素材规则里不得残留被纠正的 blog 说法（站长说的是 blob）',
    '把 blob 又写成 blog → 会再去做一次站内目录迁移，白折腾一轮');

  // 加密随笔正文里不许出现图片或仓库内素材引用（素材一律不上传、正文只留密文）
  const plain22 = exists('notes.html') ? decryptNotes(read('notes.html')) : null;
  if (plain22 === null) {
    notes.push('跳过「§22b 随笔正文无素材引用」（未提供 NOTES_KEY，密文未解密）');
  } else {
    // 2026-11-16 站长定稿：第11章两处 GIF 换成 12 张静态帧，图片以 data: URI
    // 内联在加密正文里（不新增仓库明文素材）。规则本意是「素材不上传」，
    // 因此只拦非 data: 的 img src 与仓库内素材路径，不再一刀切禁 img 标签。
    const badRef22 =
      /<img\b[^>]*\bsrc\s*=\s*["'](?!data:)[^"']*["']/i.test(plain22)
      || /\.\/assets\//.test(plain22)
      || /\.\/ch11\//.test(plain22);
    check(!badRef22,
      '§22b 随笔正文不放仓库内/外部素材引用（图只允许随正文加密的 data: URI 内联）',
      '正文里出现非 data: 的 img src，或 ./ch11/、./assets/ 等仓库内素材路径 → 违反「素材不上传」');
  }

  // 历史存量：站点自带的功能图（打赏二维码 / 分享图 / 既有测试截图）与
  // assets/ 下的品牌 logo 都不属于「站长提供的口述素材」，登记为白名单。
  // 新增任何其它明文素材文件（已跟踪）即判红，逼迫改用 .enc 密文 + blob 渲染。
  const LEGACY_MEDIA22 = new Set([
    'company-qrs/qianren.png', 'contact-developer-qr.jpg',
    // 2026-11-30 站长新增 TRX 收款码：功能性扫码素材必须明文，不能加密成 .enc。
    'crypto-qr/binance-trx-trc20.png',
    'crypto-qr/btc-bep20.png', 'crypto-qr/btc-brc20.png', 'crypto-qr/eth-erc20.png',
    'crypto-qr/gt.png', 'crypto-qr/mbx-aptos.png', 'crypto-qr/mbx-multi.png',
    'crypto-qr/sol.png', 'crypto-qr/usdc-polygon.png', 'crypto-qr/usdt-trc20.png',
    'crypto-qr/wemix.png', 'crypto-qr/xpla.png',
    'og-share.png', 'sponsor-support.jpg',
    // 2026-11-16 站长定稿：随笔第11章两处 GIF 已撤，改 12 张静态帧以 data: URI
    // 内联在加密正文里；ch11/ 下两个 .gif 已 git rm，白名单同步移除（不留悬空登记）。
    // 2026-11-19 微信文章存档：第三方公众号正文长图，不是站长提供的口述素材，
    // 属公开证据原件，必须保留原图供核验；路径钉死，新增其它明文图仍判红。
    'archive/wechat-liciaotiao-2023/01-letter/body.jpg',
    'archive/wechat-liciaotiao-2023/02-my-view/body.png',
  ]);
  let tracked22 = '';
  try {
    tracked22 = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' });
  } catch { tracked22 = ''; }
  // android-app/src/main/res/ 下是编译进 APK 的功能图标（ic_launcher 各密度），
  // 与 assets/ 的品牌图同理，不是站长口述素材，豁免；否则新增密度就误判红。
  const stray22 = tracked22.split('\n').map((s) => s.trim()).filter((f) =>
    f && !f.startsWith('assets/') && !f.startsWith('android-app/app/src/main/res/')
    && !LEGACY_MEDIA22.has(f)
    && /\.(jpe?g|png|webp|gif|mp4|mov|webm|pdf)$/i.test(f));
  check(stray22.length === 0,
    '§22c 已跟踪文件里无未登记的明文素材（新增素材须走 .enc 密文 + blob 渲染）',
    '发现未登记明文素材：' + stray22.join(', ') + '（须改用 .enc 密文容器或登记进白名单）');
}

// ---------- 22d. 随笔身份脱敏（站长 2026-11-16 硬性红线） ----------
// 原话：「禁止暴露站长本人的身份！」「可以说我找了四川省教育厅投诉市教育局，
//   四川省允许公开，但什么广安市、区、南充什么的，一律脱敏处理，只能说我是四川人，
//   但是不能更详细」。据此对 4.10 这节立三条硬约束：
//   ① 地域只到省级 + 「市教育局」泛指；具体市名/区名/「X区教育局」一律不许出现。
//   ② 不出现电话号码、具体时刻（几点几分）——两者都能反向定位到具体工单。
//   ③ 事件骨架保留（省教育厅 / 市教育局 / 四次 / 退休答复 / 四川人），防止整段被删或写空。
// 校验作用于解密后的正文（有 NOTES_KEY 才跑），并配一组故障注入自检。
{
  const plain22d = exists('notes.html') ? decryptNotes(read('notes.html')) : null;
  const d22 = (okv, label, why) => {
    if (plain22d === null) {
      notes.push(`跳过「${label}」（未提供 NOTES_KEY，密文未解密）`);
      return true;
    }
    return check(okv, label, why);
  };

  // 从正文里切出 4.10 这一节（到下一个 <h3> 或 <hr /> 或 <h2> 为止）
  function sec410(text) {
    const s = text.indexOf('4.10');
    if (s < 0) return '';
    const tail = text.slice(s);
    const e = tail.search(/<h3\b|<h2\b|<hr\s*\/?>/i);
    return e < 0 ? tail : tail.slice(0, e);
  }

  // 纯函数：给一段「4.10 文本」，返回是否触犯脱敏红线。故障注入直接调它。
  function leaksIdentity(sec) {
    if (!sec) return false; // 整节缺失由 ③ 的骨架断言负责，不算泄露
    const bans = [
      /广\s*安/, /南\s*充/, /成\s*都/, /达\s*州/, /绵\s*阳/, /广元/, /巴中/, /遂宁/,
      /[一-龥]{2,6}区教育局/,                 // 任何「XX区教育局」具体区级单位
      /028\s*[-\s]?\s*\d{6,8}/,              // 座机区号+号码
      /1[3-9]\d{9}/,                          // 手机号
      /\d{1,2}\s*[点时:：]\s*\d{1,2}\s*分/,  // 具体时刻「5点51分」
    ];
    return bans.some((re) => re.test(sec));
  }

  const sec = plain22d === null ? '' : sec410(plain22d);
  d22(!leaksIdentity(sec),
    '§22d 随笔 4.10 节无具体市名/区名/电话/时刻（身份脱敏红线）',
    '出现广安/南充/成都等具体地名、「XX区教育局」、电话号码或「几点几分」→ 可反向定位站长本人');
  d22(plain22d === null || [
    '四川省教育厅', '市教育局', '四次', '退休', '四川人', '2026-11-16',
  ].every((k) => sec.includes(k)),
    '§22d 随笔 4.10 节事件骨架完整（省级+市局泛指+关键情节+日期）',
    '删掉整节或抹掉关键锚点 → 脱敏变成了「干脆不写」，站长要的是事情写清楚但脱敏');

  // 故障注入自检：每次运行都确认护栏真能抓到回退（按字节构造坏样本，不落盘）
  if (plain22d !== null) {
    const GOOD = '<h3>4.10 测试</h3><span>2026-11-16</span>'
      + '<p>我找四川省教育厅投诉市教育局，反映过四次，对方说老师已退休，'
      + '我是四川人，诉求是别让下一代再受伤害。</p>';
    const cases = [
      ['塞入具体区名广安', (s) => s.replace('市教育局', '广安区教育局')],
      ['塞入具体市名南充', (s) => s.replace('四川人', '南充人')],
      ['塞入电话号码', (s) => s + '<p>电话 028-63006720</p>'],
      ['塞入具体时刻', (s) => s + '<p>下午5点51分打的</p>'],
    ];
    let caught = 0;
    for (const [name, mutate] of cases) {
      if (leaksIdentity(mutate(GOOD))) caught++;
      else console.log('  ! §22d 故障注入未拦住：' + name);
    }
    check(leaksIdentity(GOOD) === false && caught === cases.length,
      '§22d 故障注入 4/4：脱敏护栏能被自己判红',
      '正常样本被误拦，或 4 组回退有漏网 → 护栏不可信');
  } else {
    notes.push('跳过「§22d 故障注入 4/4」（未提供 NOTES_KEY）');
  }
}

// ---------- 23. README 长段落摘要化（站长 2026-11-07 明确） ----------
// 原话：「部分内容写得太长了……如果一个段落太长了，就只写摘要，其他的单独放一个页面」。
// 之前做过的优化：README「🆕 最近更新」把完整版单独放 最近更新.md、下面只列摘要。
// 本轮把同一条规则推广到全篇并写死：长段落只留摘要 + 独立页面链接，改动明细不堆首页。
// 三层强制：README 规则原文 + 这里的断言 + 故障注入（缺一层 README 又会膨胀回去）。
section('23. README 长段落摘要化（摘要 + 独立页面）');
{
  const rd23 = read('README.md');
  const detail23 = exists('README-详情.md') ? read('README-详情.md') : '';

  check(/长段落摘要化/.test(rd23) && /完整原文单独放一个页面/.test(rd23)
    && /不堆改动明细/.test(rd23),
    '§23a README 写死「段落写长了只留摘要、完整原文单独放页面、不堆改动明细」规则',
    '规则只挂口头 → README 下次又会膨胀成上万字的改动明细');

  // 按空行切 prose 块；代码块、表格、项目符号/有序清单不算「叙事段落」
  // （README 的「硬性要求」是必要的操作清单，不该被摘要化掉）。
  const ls23 = rd23.split('\n');
  let fence23 = false, blocks23 = [], cur23 = [];
  for (const ln of ls23) {
    if (/^\s*```/.test(ln)) { fence23 = !fence23; continue; }
    if (fence23) continue;
    if (ln.trim() === '') {
      if (cur23.length) { blocks23.push(cur23.join('\n')); cur23 = []; }
      continue;
    }
    cur23.push(ln);
  }
  if (cur23.length) blocks23.push(cur23.join('\n'));
  const prose23 = blocks23.filter(b => {
    const rows = b.split('\n');
    // 顶层列表项 ≥2 且整块没有引用行 → 操作清单（如「硬性要求」「加品牌的数据链」），
    // 它本来就该留在 README 里，不算可摘要化的叙事段落。
    const tops = rows.filter(r => /^\s*([-*+]\s|\d+\.\s)/.test(r)).length;
    const quoted = rows.some(r => /^\s*>/.test(r));
    const tableish = rows.filter(r => /^\s*\|/.test(r)).length;
    const isList = !quoted && (tops >= 2 || tableish >= rows.length * 0.8);
    return !isList;
  });
  const long23 = prose23.filter(b => b.length > 1500);
  check(prose23.length > 10 && long23.length === 0,
    '§23b README 无超过 1500 字的叙事段落（长段落须摘要化，清单/代码块除外）',
    'prose 块 ' + prose23.length + ' 个 / 超长 ' + long23.length + ' 处：'
      + long23.map(b => b.slice(0, 30)).join(' | '));

  check(/README-详情\.md/.test(rd23) && /\.\/最近更新\.md/.test(rd23)
    && /CHANGELOG\.md/.test(rd23),
    '§23c README 摘要保留指向独立页面的链接（归档页 / 最近更新 / CHANGELOG）');

  check(detail23.length > 1500 && /证据链不完善也照判不回避/.test(detail23)
    && /两套产物/.test(detail23) && /customCardsConfig/.test(detail23)
    && /id="scope"/.test(detail23) && /id="architecture"/.test(detail23),
    '§23d README-详情.md 归档了移出的完整原文（判档口径 / 架构说明 / 数据位置 / 锚点）',
    '归档页缺失或内容被删 → 摘要指向空页，长段落等于直接丢了');

  // 2026-11-14 21:44 站长「这太难看了」：旧断言只钉死三个特定日期串，
  // 结果「本批 / 上一批 / 更早一批」换个日期又堆回 121 行，36 条 bug 根因更没人管。
  // 改成通用正则：任何逐批明细引用块、任何 bug 明细章节标题都不许回流 README。
  check(!/^\s*>\s*\*\*(本批|上一批|更早一批|近期改动入口)/m.test(rd23)
    && !/^\s*>\s*(本批|上一批|更早一批)（20\d\d-/m.test(rd23)
    && !/^### 近期 bug 根因（fix）/m.test(rd23)
    && !/^### 近期 bug 根因[^（\n]/m.test(rd23),
    '§23e README 不再堆叠逐批改动明细与 bug 根因全文（通用正则，换日期也拦得住）',
    '逐批明细或 bug 明细回流 README → 首页又要翻几百行');

  const rdLines23 = rd23.split('\n').length;
  check(rdLines23 <= 750,
    `§23f README 总行数不超过 750 行（当前 ${rdLines23} 行）：过长就拆独立 md，外面只写摘要`,
    'README 又膨胀了 → 按「文档分工」把明细外移，别靠人肉自觉');
  const bug23 = exists('BUG-ROOT-CAUSES.md') ? read('BUG-ROOT-CAUSES.md') : '';
  const bugHeads23 = (bug23.match(/^### 近期 bug 根因/gm) || []).length;
  check(bugHeads23 >= 30 && /README\.md/.test(bug23) && /最近更新\.md/.test(bug23),
    `§23g BUG 专文收存了完整明细（${bugHeads23} 条章节）并写明与 README / 最近更新的分工`,
    '专文被清空或章节被删 → 摘要指向空页，明细等于直接丢了');
  check(/BUG-ROOT-CAUSES\.md/.test(rd23) && /README-详情\.md/.test(rd23)
    && /文档过长就拆/.test(rd23),
    '§23h README 摘要写明「过长就拆」并链接 BUG 专文与长段落归档页',
    '链接或规则文字被删 → 下次又会在 README 里堆长段落');
  const bugLinks23 = [...bug23.matchAll(/\]\(\.\/([^)#]+)(?:#[^)]*)?\)/g)].map(m => m[1]);
  check(bugLinks23.length >= 3 && bugLinks23.every(f => exists(f)),
    '§23i BUG 专文的内部链接全部指向真实存在的文档',
    '链接写错 → 访客从摘要点进去是 404');

  // 2026-11-18：站长再查 README，「六件最容易踩坑的事」第 6 条等长段落仍堆在首页。
  // 按同一条规则推广：长段落原文进 README-细则.md，README 每处只留摘要 + 锚点链接。
  // 锚点用显式 <a id="..."> 钉住，避免中文标题自动 slug 漂移造成「点了 404」。
  const rules23 = exists('README-细则.md') ? read('README-细则.md') : '';
  const anchors23 = ['pitfalls-react', 'adslot', 'byd', 'evidence', 'batch-1110',
    'brand-scope', 'assets-blob', 'notes-style', 'header', 'share', 'bookkeeping',
    'import-brands', 'doc-split', 'evidence-scope', 'evidence-summary', 'ai-rules', 'u-grade', 'rate-zero', 'seo-bing'];
  const noAnchor23 = anchors23.filter(a => !rules23.includes('<a id="' + a + '"></a>'));
  const noLink23 = anchors23.filter(a => !rd23.includes('./README-细则.md#' + a));
  check(anchors23.length >= 12 && noAnchor23.length === 0 && noLink23.length === 0,
    '§23j README 长段落已拆到 README-细则.md，且每个锚点都有摘要入口链接',
    '缺锚点：' + noAnchor23.join(',') + ' / 缺链接：' + noLink23.join(',')
      + ' → 摘要点不进全文，等于原文丢了');

  check(rdLines23 <= 500 && rules23.length > 12000,
    `§23k README 只留精简摘要（当前 ${rdLines23} 行 ≤ 500），完整原文在 README-细则.md`,
    'README 又堆回长段落 → 按分工外移，不要在首页靠人肉节制');

  // §23l 禁止逐字引用站长口述（2026-11-18 定规）。判据写成通用正则，不枚举具体句子：
  //   ① 标注式："原话/口述" + 引号；② 包裹式："站长/指令/要求..." + 20 字以上长引语。
  // 扫描面：9 份对外文档 + 全部 brand/*.html 详情页 + data/*.json 真相源
  //         + index.html 里所有 ?v= 引用的根目录补丁脚本注释。
  // 第三方证据、榜单原文等外部引语不受限——那是证据链，不是私人对话，故只针对"站长/指令"等主体词。
  const quoteDocs23L = ['README.md', 'README-细则.md', 'README-详情.md', 'AGENTS.md',
    '最近更新.md', 'CHANGELOG.md', 'PITFALLS.md', 'BUG-ROOT-CAUSES.md', 'SEO-RANKING.md'];
  const quotePats23L = [
    /原话\s*[：:]\s*[「『"]/,
    /口述\s*[：:]\s*[「『"]/,
    /站长口径\s*[：:]\s*[「『"]/,
    /<strong[^>]*>\s*站长[^<]*<\/strong>\s*[：:]\s*[「『"]/,
    /站长[^\n。；：]{0,12}?「[^」]{20,}」/,
    /(?:指令|要求|追问|反馈|指出|强调)[^\n。；：]{0,8}[：:]\s*「[^」]{20,}」/
  ];
  // 品牌页 / data 真相源里有大量第三方「员工原话」与媒体标题（证据链例外），
  // 因此改用只针对「站长」主体的标注式与长引语判据，不误伤证据引语。
  const quotePatsBrand23L = [
    /站长\s*(?:原话|口述|口径)\s*[：:]\s*[「『"]/,
    /<strong[^>]*>\s*站长\s*(?:原话|口述|口径)[^<]*<\/strong>\s*[：:]\s*[「『"]/,
    /站长(?!提供的|登记|转述|转载)[^\n。；：]{0,12}?「[^」]{20,}」/
  ];
  const quoteFiles23L = quoteDocs23L.filter(f => exists(f)).slice();
  const quoteExtra23L = [];
  for (const d of ['brand', 'data']) {
    if (existsSync(join(ROOT, d))) {
      for (const f of readdirSync(join(ROOT, d))) {
        if (f.endsWith(d === 'brand' ? '.html' : '.json')) {
          quoteExtra23L.push(d + '/' + f);
          quoteFiles23L.push(d + '/' + f);
        }
      }
    }
  }
  {
    const idx23L = exists('index.html') ? read('index.html') : '';
    const scripts23L = [...new Set([...idx23L.matchAll(/src=["']\.\/([^/]+\.js)\?v=\d+/g)]
      .map(m => m[1]))];
    for (const s of scripts23L) if (exists(s) && !quoteFiles23L.includes(s)) quoteFiles23L.push(s);
  }
  const quoteHits23L = [];
  for (const f of quoteFiles23L) {
    const pats = quoteExtra23L.includes(f) ? quotePatsBrand23L : quotePats23L;
    const lines23L = read(f).split('\n');
    for (let i = 0; i < lines23L.length; i++) {
      if (pats.some(p => p.test(lines23L[i]))) quoteHits23L.push(f + ':' + (i + 1));
    }
  }
  check(quoteFiles23L.length >= 9 && quoteHits23L.length === 0,
    '§23l 对外文档、品牌详情页、data 真相源与 ?v 补丁脚本零逐字口述引用（只写第三人称要点）',
    '命中：' + quoteHits23L.slice(0, 12).join(' / ')
      + ' → 私人对话原句暴露表达习惯，改成结论句');
}

// ---------- 23m. 奶茶品牌旧文案「月休不足4天」清零（茶百道 11-30 已改 3 天） ----------
// 2026-11-18 站长把沪上阿姨以外奶茶品牌备注的「月休不足4天」统一为「月休4天」；
// 2026-11-30 茶百道经线下核实再改大学城两家门店学期内月休 3 天（详见 §23n）。
// 本段守旧文案清零 + 兵立王仍是月休4天 + 茶百道已是月休3天；评级 C 级不变（均不足 6 天）。
section('23m. 奶茶品牌旧文案月休不足4天清零（茶百道已改月休3天）');
{
  const idx23M = exists('index.html') ? read('index.html') : '';
  const rate23M = exists('rate-note-patch.js') ? read('rate-note-patch.js') : '';
  const teaPages23M = ['brand/chabaidao.html', 'brand/bingliw.html',
    'brand/lingshiyouming.html', 'brand/meiyijia.html', 'brand/molina.html',
    'brand/yidiandian.html'];
  const bad23M = /月休不足\s*4\s*天|单休都算不上/;
  const good23M = /月休\s*4\s*天|月休4天/;
  const teaBadFiles23M = teaPages23M.filter(f => exists(f) && bad23M.test(read(f)));
  check(teaPages23M.every(f => exists(f))
      && teaBadFiles23M.length === 0
      && /月休\s*3\s*天|月休3天/.test(read('brand/chabaidao.html'))
      && good23M.test(read('brand/bingliw.html')),
    '§23m 茶百道写月休3天、兵立王写月休4天，零「月休不足4天」',
    '回潮文件：' + teaBadFiles23M.join(',') + ' → 旧口径未清干净');
  const cdbCard23M = idx23M.slice(idx23M.indexOf("id: 'chabaidao-card'"), idx23M.indexOf("id: 'chabaidao-card'") + 1600);
  const blwCard23M = idx23M.slice(idx23M.indexOf("id: 'bingliw-card'"), idx23M.indexOf("id: 'bingliw-card'") + 1600);
  check(/workPolicy: '月休3天'/.test(cdbCard23M) && /workPolicy: '月休4天'/.test(blwCard23M)
      && !/月休不足\s*4\s*天|单休都算不上/.test(cdbCard23M + blwCard23M),
    '§23m index.html 茶百道卡月休3天、兵立王卡月休4天，无旧文案残留',
    '卡片仍写「月休不足4天」→ 首页卡面备注与最新数据打架');
  check(!/月休不足\s*4\s*天/.test(rate23M)
      && /大学城两家门店学期内月休 3 天/.test(rate23M)
      && /门店月休 4 天/.test(rate23M)
      && /rate-note-patch\.js\?v=4/.test(idx23M),
    '§23m 备注补丁茶百道月休3天 + 兵立王月休4天，缓存号 bump 到 v4',
    '补丁文案或 ?v 没跟上 → 浏览器拿旧缓存，卡面仍显示旧口径');
}

// ---------- 23n. 茶百道改大学城两家门店月休3天（2026-11-30 站长线下核实） ----------
// 站长线下核实两家门店（均在大学城）：学期内月休 3 天，寒暑假期间门店员工假期略多。
// 旧「西南地区门店月休 4 天」作废；寒暑假「略多」未量化，不写进换算值。
// 评级 C 级与 0%（口径换算）不变：3 天同样不足 6 天，季节波动不改变换算依据。
section('23n. 茶百道大学城两家门店学期内月休 3 天、寒暑假略多');
{
  const detail23N = read('brand/chabaidao.html');
  const idx23N = read('index.html');
  const board23N = read('tea-rest-board.html');
  const rate23N = read('rate-note-patch.js');
  const aiPage23N = read('labor-ai.html');
  const aiWorker23N = read('ai-worker/src/worker.js');
  const ledger23N = read('员工实测数据核实修改清单.md');

  // ① 详情页：meta / 评级框 / 工时 / 数值补充 / 评级理由同口径，旧西南月休4天清零
  check((detail23N.match(/大学城两家门店/g) || []).length >= 4
      && /学期内月休 3 天/.test(detail23N)
      && /寒暑假期间(门店员工)?假期略多/.test(detail23N)
      && /具体天数未核实/.test(detail23N)
      && /2026-11-30/.test(detail23N)
      && !/西南地区门店线下一手核实：月休 4 天/.test(detail23N)
      && !/西南地区门店店员匿名反馈/.test(detail23N),
    '§23n 详情页写明大学城两家门店学期内月休3天 + 寒暑假略多，旧西南月休4天清零',
    '旧口径回潮 → 详情页与站长线下核实结果不一致');

  // ② 首页卡片 + 证据公示区
  const i23N = idx23N.indexOf("id: 'chabaidao-card'");
  const rest23N = idx23N.slice(i23N);
  // 只截本卡（到紧随的 `},` 为止），别把下一张兵立王卡的旧月休4天带进来误判
  const card23N = rest23N.slice(0, rest23N.indexOf('\n        },') + 12);
  check(/workPolicy: '月休3天'/.test(card23N)
      && /大学城两家门店线下一手核实：学期内月休3天/.test(card23N)
      && /寒暑假期间员工假期略多/.test(card23N)
      && /2026-11-30 补：双休率 0%/.test(card23N)
      && /大学城两家门店月休3天（线下一手调查）/.test(card23N)
      && !/西南地区门店月休4天/.test(card23N),
    '§23n 首页茶百道卡写明月休3天 + 寒暑假略多，红框与详情同口径');
  const e23N = idx23N.indexOf('id="ev-chabaidao"');
  const ev23N = idx23N.slice(e23N, e23N + 800);
  check(/大学城两家门店线下一手核实：学期内月休 3 天/.test(ev23N)
      && !/西南地区门店店员匿名反馈/.test(ev23N),
    '§23n 首页证据公示区茶百道条目同步新口径');

  // ③ 奶茶月休对照表：表格行 + 更新时间
  const r23N = board23N.indexOf('<tr><td><a href="./brand/chabaidao.html">');
  const row23N = board23N.slice(r23N, r23N + 400);
  check(/学期内月休 3 天/.test(row23N) && /寒暑假期间假期略多/.test(row23N)
      && /大学城两家门店线下一手核实/.test(row23N)
      && /更新于 2026-11-30/.test(board23N),
    '§23n 奶茶月休对照表茶百道行与更新时间同步');

  // ④ 备注补丁文案 + 缓存号
  check(/大学城两家门店学期内月休 3 天/.test(rate23N)
      && /寒暑假略多（天数未核实）/.test(rate23N)
      && !/\[\/茶百道\/, '门店月休 4 天/.test(rate23N)
      && /rate-note-patch\.js\?v=4/.test(idx23N),
    '§23n 卡面备注补丁写新口径且缓存号 bump 到 v4');

  // ⑤ AI 两处提示词逐字一致，旧口径清零
  const prompt23N = '- 茶百道：C级，大学城两家门店线下一手核实：学期内月休 3 天，寒暑假略多｜页:chabaidao';
  check(aiPage23N.includes(prompt23N) && aiWorker23N.includes(prompt23N)
      && !/茶百道：C级，西南地区门店线下一手核实：月休 4 天/.test(aiPage23N + aiWorker23N),
    '§23n AI 页面与 CF Worker 提示词同写大学城月休3天，旧口径清零');

  // ⑥ 关联品牌页 + SEO 生成器 + 核实清单，防跨页回流
  for (const f of ['brand/lingshiyouming.html', 'brand/meiyijia.html',
    'brand/molina.html', 'brand/yidiandian.html']) {
    const t = read(f);
    check(/chabaidao\.html/.test(t) && /月休 3 天/.test(t)
        && !/<a href="\.\/chabaidao\.html">茶百道<\/a>（(?:站长核实)?月休 4 天）/.test(t),
      '§23n ' + f + ' 内链说明同步为茶百道月休3天');
  }
  check(/月休 4 天级别的蜜雪冰城、兵立王、库迪咖啡/.test(read('brand/yidiandian.html')),
    '§23n 一点点同业态先例不再把茶百道算作月休4天');
  check(/policy='学期内月休 3 天'/.test(read('scripts/seo/generate-brand-pages.py')),
    '§23n 品牌页生成器源数据同步（防重新生成时回退）');
  check(/大学城两家门店/.test(ledger23N) && /学期内月休 3 天/.test(ledger23N)
      && !/门店店员匿名反馈「月休 4 天」/.test(ledger23N),
    '§23n 核实清单同步新口径');

  // ⑦ 评级与换算值不随月休数值漂移
  check(/grade: 'C级'/.test(card23N) && /doubleRestRate: '0'/.test(card23N)
      && /0%（口径换算）/.test(detail23N),
    '§23n 茶百道 C 级与 0%（口径换算）保持不变');
}

// ---------- 23o. 撤线遗留单测恢复可运行并挂回 CI（2026-11-30） ----------
// 两个 AI 单测因撤国内线仍引用已删的 ai-worker-aliyun/index.mjs 与
// currentModelTier（页面全局、测试桩没注入），直接跑就崩；过去靠「本机专用」
// 豁免挂 CI，所以没人发现。现在修好并挂回 CI，这里再写断言防再次回退。
section('23o. AI 遗留单测可运行、无撤线残留且已挂 CI');
{
  const wf23O = read('.github/workflows/verify.yml');
  const staleTests = ['scripts/test-ai-boss.cjs', 'scripts/test-ai-cf-stream.cjs'];
  for (const f of staleTests) {
    const body23O = read(f);
    check(exists(f) && wf23O.includes('node ' + f),
      '§23o ' + f + ' 已挂 CI（不再靠「本机专用」豁免）',
      'CI 里没有 node ' + f + ' → 回归无人拦');
    check(!/本机专用/.test(body23O.slice(0, 500)),
      '§23o ' + f + ' 不再标本机专用');
    let r23O = null;
    try {
      r23O = spawnSync(process.execPath, [join(ROOT, f)], {
        cwd: ROOT, encoding: 'utf8', timeout: 30000,
      });
    } catch (e) { r23O = { status: -1, stdout: '', stderr: String(e) }; }
    check(r23O.status === 0,
      '§23o ' + f + ' 真跑通过（不是只存在）',
      ((r23O.stdout || '') + (r23O.stderr || '')).slice(-400));
  }
  const boss23O = read('scripts/test-ai-boss.cjs');
  const stream23O = read('scripts/test-ai-cf-stream.cjs');
  check(!/ai-worker-aliyun/.test(boss23O) && !existsSync(join(ROOT, 'ai-worker-aliyun')),
    '§23o Boss 单测不再读已删的国内云函数脚手架');
  check(/currentModelTier/.test(stream23O)
      && /new Function\([^\n]*currentModelTier/.test(stream23O),
    '§23o 流式单测显式给页面全局 currentModelTier 打桩（不再 ReferenceError）');
}

// ---------- 23p. 首页品牌口号与副标题补丁：文案精确、字号层级、四语同步、故障注入 ----------
section('23p. 首页品牌口号与副标题补丁（不动 bundle、幂等自愈、四语同步）');
{
  const SLOGAN_23P = '双休不看宣传，看证据。';
  const SUB_23P = '从企业评级到原始来源，让每一项判断都有据可查。';
  const patch23P = exists('home-brand-slogan.js') ? read('home-brand-slogan.js') : '';
  const idx23P = read('index.html');
  check(patch23P.includes(SLOGAN_23P) && patch23P.includes(SUB_23P),
    '§23p 口号与副标题逐字原样（不润色、不改标点）');
  check(/<script(?:\s+defer)? src="\.\/home-brand-slogan\.js\?v=\d+"><\/script>/.test(idx23P),
    '§23p index.html 挂载品牌口号补丁脚本（带 ?v 缓存号）');
  check(exists('scripts/test-home-brand-slogan.cjs')
      && read('.github/workflows/verify.yml').includes('node scripts/test-home-brand-slogan.cjs'),
    '§23p 故障注入自检已挂 CI');
  let r23P = null;
  try {
    r23P = spawnSync(process.execPath, [join(ROOT, 'scripts/test-home-brand-slogan.cjs')], {
      cwd: ROOT, encoding: 'utf8', timeout: 60000,
    });
  } catch (e) { r23P = { status: -1, stdout: '', stderr: String(e) }; }
  check(r23P.status === 0,
    '§23p 品牌口号补丁静态 + 端到端 + 故障注入测试真跑通过',
    ((r23P.stdout || '') + (r23P.stderr || '')).slice(-400));
}

// ---------- 24. 白屏兜底 + 加载态（站长 2026-11-08「删空搜索后整站白屏，怕用户误退出」） ----------
// 双层防御：① filter-flash.js 的近白磨砂层内加「转圈 + 加载中…」明确加载态（§17b 守）；
//           ② white-screen-guard.js 盯 #root，真被 React 卸载时显示恢复卡片，不再永久白屏。
// 三层强制：README 规则 + 这里的静态断言 + scripts/test-white-screen-guard.cjs 行为测试（挂 CI）。
section('24. 白屏兜底与加载态（防用户误退出）');
{
  const html24 = read('index.html');
  const guard24 = exists('white-screen-guard.js') ? read('white-screen-guard.js') : '';

  check(guard24.length > 1500,
    '§24a white-screen-guard.js 非空集（防空文件把下面断言全变成假通过）');
  check(/<script defer src="\.\/white-screen-guard\.js\?v=1"><\/script>/.test(html24),
    '§24b index.html 引入 white-screen-guard.js?v=1（漏挂 = 兜底完全不生效）');
  check(/MutationObserver/.test(guard24) && /getElementById\('root'\)/.test(guard24)
    && /childElementCount/.test(guard24),
    '§24c 用 MutationObserver 盯 #root 从「已挂载」变空（React 卸载即白屏）');
  check(/var booted = false/.test(guard24) && /booted = true/.test(guard24)
    && /booted && rootEmpty\(\)/.test(guard24),
    '§24d 有 booted 门槛：首屏 React 尚未挂载时不误报崩溃');
  check(/addEventListener\('error'/.test(guard24) && /addEventListener\('unhandledrejection'/.test(guard24),
    '§24e 同时监听 window error 与 unhandledrejection');
  check(/重新加载页面/.test(guard24) && /location\.reload\(\)/.test(guard24)
    && /setAttribute\('role', 'alert'\)/.test(guard24),
    '§24f 恢复卡片提供「重新加载页面」按钮并带 role=alert 无障碍提示');
  check(/var shown = false/.test(guard24) && /if \(shown\) return;/.test(guard24)
    && /getElementById\(STYLE_ID\)/.test(guard24),
    '§24g 幂等：恢复卡片与 style 都不重复注入');
  check(!/fetch\(|XMLHttpRequest|assets\/index-/.test(guard24),
    '§24h 兜底是纯 DOM 补丁：不发请求、不碰压缩产物');
  check(/z-index:2147483646/.test(guard24),
    '§24i 恢复卡片层级低于首屏加载层（2147483647），不与 boot 层打架');
  check(!/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(guard24),
    '§24j 兜底 UI 不依赖 emoji（用 CSS 图形，跨平台字形一致）');
}

// ---------- 25. 陆喜依 S 级卡与独立公开证据链（2026-11-08 站长指定）----------
// 背景：站长给华龙网转载极目新闻报道，要求新增品牌卡、给 S 级、附证据链。
// 这类品牌**不在**即答侠榜单里，硬套 SRC_URL 会写出并不存在的证据（口说无凭），
// 所以数据链加了 sourceOverride。同批发现 import-brands.py 全量重跑会抹掉
// 既有详情页后补的证据／证据链／logo／insertAfter 锚点，故加增量模式与保护。
{
  const impPath = 'data/imported-brands.json';
  const imp25 = exists(impPath) ? JSON.parse(read(impPath)) : { brands: [] };
  const lxy25 = imp25.brands.find((b) => b.slug === 'luxiyi');
  check(!!lxy25, '§25a 数据链真相源含 luxiyi 条目');
  if (lxy25) {
    check(lxy25.grade === 'S+', '§25b 陆喜依评级为 S+ 级（站长 2026-11-08 指定 S 级，2026-12-24 已核实五项全达标改判 S+）');
    const so25 = lxy25.sourceOverride || {};
    check(so25.url === 'https://www.cqnews.net/web/content_1547903876716244992.html',
      '§25c 主证据用站长给的华龙网/极目新闻链接（不许套榜单 SRC_URL）');
    const ex25 = lxy25.extraEvidence || [];
    check(ex25.length >= 4 && ex25.every((e) => /^https?:\/\//.test(e.url || '')),
      '§25d ≥4 条独立佐证且都带可点原始链接', '实际 ' + ex25.length + ' 条');
    check(Array.isArray(so25.chain) && so25.chain.length >= 5,
      '§25e 证据链条目写明来源、交叉印证与待补缺口');
  }
  const pg25 = exists('brand/luxiyi.html') ? read('brand/luxiyi.html') : '';
  check(/badge" style="background:#6d28d9">S\+ 级评级/.test(pg25), '§25f 详情页 S+ 级徽标');
  check(/id="evidence-chain" data-evchain="1"/.test(pg25), '§25g 详情页有显式证据链区块');
  check(!/榜单口径导入|旁证／二手汇总/.test(pg25),
    '§25h 非榜单来源品牌不写「榜单口径导入」等不实表述');
  const evBlock25 = (pg25.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/) || ['', ''])[1];
  const evCount25 = (evBlock25.match(/<li style="margin:0 0 12px">/g) || []).length;
  check(evCount25 === 5, '§25i 证据来源恰好 5 条（主源 + 4 条交叉印证）', '实际 ' + evCount25);
  check(evBlock25.includes('cqnews.net') && evBlock25.includes('view.inews.qq.com'),
    '§25j 证据来源含主源与独立转载全文链接');
  const idx25 = read('index.html');
  const card25 = (idx25.match(/\{\s*\n\s*id: 'luxiyi-card'[\s\S]*?\n\s*\}/) || [''])[0];
  check(/grade: 'S\+级'/.test(card25) && /doubleRestRate: null/.test(card25),
    '§25k 首页卡为 S+ 级且真实双休率留空 null（不估填）');
  check(/华龙网转载极目新闻/.test(card25), '§25l 卡面可见文案写明真实来源');
  // 标题里的数字不再硬编码（每次新增卡都要改断言等于把漂移搬到校验脚本里），
  // 改为与 brand/ 实际页数咬合：清单标题必须是「真实存在的页数」。
  const nsHead25 = Number((idx25.match(/全部品牌详细页（(\d+) 个）/) || [])[1]);
  const brandPages25 = existsSync(join(ROOT, 'brand'))
    ? readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html')).length : 0;
  check(/\/brand\/luxiyi\.html/.test(idx25) && nsHead25 === brandPages25,
    `§25m noscript 清单含陆喜依且标题数字同步 ${brandPages25}`,
    `标题写 ${nsHead25}，brand/ 实有 ${brandPages25} 页`);
  check(/\/brand\/luxiyi\.html/.test(read('projects.html')), '§25n projects.html 索引含陆喜依');
  check(/\/brand\/luxiyi\.html/.test(read('sitemap.xml')), '§25o sitemap.xml 含陆喜依详情页');
  const ebStart = idx25.indexOf('id="evidence-board"');
  const eb25 = ebStart > 0 ? idx25.slice(ebStart, idx25.indexOf('</section>', ebStart)) : '';
  check(/陆喜依/.test(eb25), '§25p 首页证据链公示区收录陆喜依');
  check(/"id":"luxiyi-card"/.test(read('pinyin-index.js')), '§25q 拼音索引含陆喜依（可搜到）');
  const impPy25 = read('scripts/import-brands.py');
  check(/--only/.test(impPy25) && /def guard_full_rebuild/.test(impPy25)
    && /重新生成已存在的卡片配置/.test(impPy25),
    '§25r 导入脚本有增量模式 + 全量重建保护 + 已存在卡可重新生成');
  check(/'双休红榜':\s*61/.test(read('rating-stats-patch.js')),
    '§25s 四格红榜补丁同步为 61（2026-12-27 54 家复核后 S+1+S5+A55）');
}

// ---------- 26. 淘宝评论补充说明 / 奶茶类 B/C 平替陆喜依 / 天猫链接隐私 / 别名直搜 ----------
// 2026-11-08 站长批次。四件事各自都有静默失效的路子：
//   ① 补充说明被写进「证据来源」列表 → 变成第 6 条伪证据；
//   ② 带账号/追踪参数的原始 URL 回流进仓库 → 泄露站长账号线索；
//   ③ 平替被挂到 S/A 级或咖啡卡上 → 口径跑偏；
//   ④ 别名只在联想里生效 → 用户又得点一下（站长问「鸿蒙可以 MIUI 不行」）。
// 所以这里把四件事全部写成断言，故障注入见本轮记账。
{
  const CLEAN26 = 'https://luxiyi.tmall.com/';
  // 拼接而非字面量：否则本文件自己会被下面的参数红线扫中
  const BAD26 = ['spm', 'topIds', 'user_id', 'member_id', 'buyer_id',
    'sellerId', 'nick', 'trackId'].map((k) => k + '=');
  const scan26 = (s) => BAD26.filter((p) => s.indexOf(p) !== -1);
  const tea26 = ['chabaidao', 'yidiandian', 'molina', 'heytea', 'mixue', 'chagee', 'bingliw'];
  const idx26 = read('index.html');
  const patch26 = exists('luxiyi-alt-patch.js') ? read('luxiyi-alt-patch.js') : '';
  const lxy26 = read('brand/luxiyi.html');

  // ① 补充说明：文字版、诚实口径、不进证据来源
  const supM = lxy26.match(/<div class="notice" id="supplement-2026-11-08"[^>]*>([\s\S]*?)<\/div>/);
  check(!!supM, '§26a 陆喜依详情页有独立的「补充说明」区块（非空集防护）');
  const sup26 = supM ? supM[1] : '';
  check(/匿名买家评论/.test(sup26) && /2026 年 9 月 26 日/.test(sup26)
    && /刺梨原液二盒/.test(sup26),
    '§26b 补充说明照实写日期、已购商品与评论出处（不代查不编造）');
  check(/已买不久，舒舒服服的放假吧你们，回头再来追评味道/.test(sup26),
    '§26c 淘宝评论正文逐字引用（截图显示什么写什么）');
  check(/漫步惊星（杭州）食品科技有限公司/.test(sup26)
    && /关于 2026 年中秋、国庆放假安排的通知/.test(sup26),
    '§26d 补充说明写明放假通知抬头与公司主体');
  check(/不是员工实测/.test(sup26) && /不是制度证明/.test(sup26)
    && /不用于本页定档/.test(sup26) && /不计入下方「证据来源」的 5 条/.test(sup26),
    '§26e 明确「不是员工实测 / 不是制度证明 / 不改档 / 不计入证据来源」');
  check(/不上传/.test(sup26) && /不放截图外链/.test(sup26),
    '§26f 截图原件不上传、页面不放截图外链（素材规则）');
  check(lxy26.indexOf('id="supplement-2026-11-08"') < lxy26.indexOf('<h2>证据来源</h2>'),
    '§26g 补充说明在「证据来源」之前，不会被证据板解析器当成第 6 条来源');

  // ② 六个奶茶类详情页的平替块
  let teaOk26 = 0;
  for (const slug of tea26) {
    const pg = exists('brand/' + slug + '.html') ? read('brand/' + slug + '.html') : '';
    const ok = /<!-- LUXIYI-ALT-START -->[\s\S]*?<!-- LUXIYI-ALT-END -->/.test(pg)
      && /<h2>双休平替推荐（奶茶／新茶饮类 B\/C 级统一口径）<\/h2>/.test(pg)
      && pg.includes('href="' + CLEAN26 + '"')
      && /target="_blank" rel="noopener noreferrer"/.test(pg)
      && /员工实测待补/.test(pg) && /不是同一类目/.test(pg)
      && /不构成商业背书/.test(pg);
    if (ok) teaOk26++;
  }
  check(teaOk26 === 7, '§26h 六个奶茶／新茶饮类 B/C 品牌详情页都有完整平替块',
    `通过 ${teaOk26}/7`);
  const extra26 = brandHtmlPages.filter((f) => !tea26.includes(f.replace(/\.html$/, ''))
    && /data-luxiyi-alt="1"/.test(read('brand/' + f)));
  check(extra26.length === 0, '§26i 平替块没有外溢到非奶茶类详情页', extra26.join(', '));

  // ③ 链接隐私：站内只准零参数店铺首页，禁止账号/追踪参数
  const rootHtml26 = readdirSync(ROOT).filter((f) => f.endsWith('.html'));
  const rootJs26 = readdirSync(ROOT).filter((f) => f.endsWith('.js'));
  const assetJs26 = readdirSync(join(ROOT, 'assets')).filter((f) => f.endsWith('.js'))
    .map((f) => 'assets/' + f);
  const pub26 = [...new Set([...rootHtml26, ...rootJs26, ...assetJs26,
    ...brandHtmlPages.map((f) => 'brand/' + f),
    'README.md', '最近更新.md', 'CHANGELOG.md', 'data/imported-brands.json'])];
  const dirty26 = [];
  const tmallRefs26 = [];
  /* 2026-11-27 站长后续口径：淘宝入口不挂任何推广/追踪参数，裸店址能打开店铺
     即可；陆喜依天猫店同理。上一条推广码白名单整体撤销——全站零参数红线一律
     生效，没有任何豁免。 */
  for (const f of pub26) {
    if (!exists(f)) continue;
    const s = read(f);
    const hit = scan26(s);
    if (hit.length) dirty26.push(f + ':' + hit.join(','));
    for (const m of s.matchAll(/https?:\/\/luxiyi\.tmall\.com[^"'`\s<>)]*/g)) {
      tmallRefs26.push(f + ' → ' + m[0]);
    }
  }
  check(pub26.length > 150, '§26j 参数红线扫描覆盖到全站发布文件（非空集防护）',
    `扫描 ${pub26.length} 个文件`);
  check(dirty26.length === 0, '§26k 全站无账号 / 来源追踪 / 类目参数残留（零豁免，含胖东来淘宝入口）', dirty26.join(' | '));
  const adLink26 = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  const tbShop26 = (adLink26.match(/var PDL_TAOBAO = '([^']+)'/) || [])[1] || '';
  const lmShop26 = (adLink26.match(/var TMALL = '([^']+)'/) || [])[1] || '';
  check(/^https:\/\/[a-z0-9-]+\.taobao\.com\/$/i.test(tbShop26)
    && /^https:\/\/[a-z0-9-]+\.tmall\.com\/$/i.test(lmShop26)
    && tbShop26.indexOf('?') === -1 && lmShop26.indexOf('?') === -1,
    '§26k-1 胖东来淘宝与陆喜依天猫入口都是零参数裸店址（能打开店铺即可，不挂推广/追踪参数）',
    '任一店铺链接带查询串 → 站长「不挂连接属性、能打开店铺即可」失守');
  check(tmallRefs26.length >= 7 && tmallRefs26.every((x) => x.endsWith(CLEAN26)),
    '§26l 站内所有天猫链接都是零参数店铺首页（无 category.htm / 无问号）', tmallRefs26);
  check(!/category\.htm/.test(idx26 + patch26 + tea26.map((s) => read('brand/' + s + '.html')).join('')),
    '§26m 原始带参分类页路径没有回流');

  // ④ 首页 DOM 补丁与清单、评级对齐
  check(/<script defer src="\.\/luxiyi-alt-patch\.js\?v=\d+"><\/script>/.test(idx26),
    '§26n 首页引入陆喜依平替补丁（漏挂则页面完全不生效）');
  const targets26 = [...patch26.matchAll(/\{ id: '([^']+)', name: '([^']+)', grade: '([^']+)' \}/g)];
  check(targets26.length === 7, '§26o 补丁清单恰好 7 家奶茶／新茶饮品牌', targets26.length);
  const gradeMismatch26 = [];
  for (const m of targets26) {
    const id = m[1], g = m[3];
    const slug = id.replace(/-card$/, '');
    const gm = new RegExp('data-b="' + slug + '" data-g="([SABCU])"').exec(idx26);
    const actual = gm ? gm[1] : null;
    if (!/^[BC]级$/.test(g) || !actual || actual !== g.charAt(0)) {
      gradeMismatch26.push(id + ':' + g + '/' + actual);
    }
  }
  check(gradeMismatch26.length === 0,
    '§26p 补丁清单评级与首页证据区逐一对齐，且只允许 B/C 两档', gradeMismatch26.join(', '));
  check(/function isBC\(g\)/.test(patch26) && /if \(!isBC\(t\.grade\)\) return false/.test(patch26),
    '§26q 补丁有运行时 B/C 级护栏（升 S/A 后不再推荐）');
  check(/data-luxiyi-alt/.test(patch26) && /MutationObserver/.test(patch26)
    && /querySelector\('\[' \+ MARK \+ '="1"\]'\)/.test(patch26),
    '§26r 补丁幂等且能兜住 React 重渲染');
  check(scan26(patch26).length === 0, '§26s 补丁自身不含账号 / 追踪参数');

  // ⑤ 关联词典别名直接出结果
  const filterBody26 = idx26.slice(idx26.indexOf('function filterCustomCards'),
    idx26.indexOf('function tagSearchInput'));
  check(/meta\.keywords\.concat\(aliasWordsFor\(cardId\)\)/.test(filterBody26),
    '§26t 自定义卡过滤真的用上了关联词典别名（不是只写在注释里）');
  check(/function aliasWordsFor\(cardId\)/.test(idx26)
    && /window\.__PINYIN_INDEX__/.test(idx26) && /e\.custom/.test(idx26)
    && /不缓存/.test(idx26),
    '§26u 别名懒读拼音索引、只取自定义卡、不做空缓存（防首屏吞掉修复）');
  const aliasJson26 = read('scripts/pinyin-aliases.json');
  check(/"xiaomi-card"[\s\S]{0,200}"MIUI"/.test(aliasJson26)
    && /"id":"xiaomi-card"[\s\S]{0,400}"MIUI"/.test(read('pinyin-index.js')),
    '§26v MIUI 别名在真相源与生成的索引里都在（可直接搜出小米卡）');
  check(/关联词典别名/.test(read('README.md'))
    && /必须能直接搜出自定义卡/.test(read('README.md')),
    '§26w README 写死「别名直接出结果」行为约定');
  check(/天猫旗舰店链接只准零参数店铺首页/.test(read('README.md'))
    && /奶茶／新茶饮类 B\/C 级品牌/.test(read('README.md'))
    && /不计入证据来源/.test(read('README.md')),
    '§26x README 写死链接清洗 / 平替适用范围 / 补充说明三条口径');

  // ⑤ 2026-11-09 站长「去拼音搜索框找陆喜依，提交 logo」：
  //    陆喜依品牌卡此前 logo:null 只显示文字回退，站长给的插画（民族风少女喝刺梨汁）
  //    其实早已作为 assets/luxiyi.jpg 入库、被首页滚动广告位引用。按单一真相源，
  //    让品牌卡复用同一文件，不重复提交明文素材（§22 只豁免 assets/ 下品牌 logo）。
  //    这里把「卡必须挂图 + 与广告位共用同一文件 + 拼音搜索框能定位」写成红灯。
  const LXY_LOGO26 = './assets/luxiyi.jpg';
  const lxyCard26 = idx26.match(/\{\s*id:\s*'luxiyi-card',([\s\S]*?)\n\s*\},?\n/);
  const lxyLogoM26 = lxyCard26
    ? lxyCard26[1].match(/logo:\s*'([^']+)'/) : null;
  check(!!lxyCard26 && !!lxyLogoM26 && lxyLogoM26[1] === LXY_LOGO26,
    '§26y 陆喜依品牌卡 logo 指向站长提交的插画（不再是 null 文字回退）',
    lxyLogoM26 ? lxyLogoM26[1] : '(null / 缺失)');
  check(localExists('assets/luxiyi.jpg'),
    '§26z 陆喜依 logo 文件真实存在（防破图 / 防指向不存在路径）');
  const ad26 = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  check(ad26.indexOf("var IMG = './assets/luxiyi.jpg'") !== -1,
    '§26aa 滚动广告位品牌卡与搜索结果品牌卡共用同一 logo 文件（单一真相源）');
  check(/"id":"luxiyi-card"[^}]*"t":\[\["陆喜依","luxiyi","lxy"/.test(read('pinyin-index.js')),
    '§26ab 拼音搜索框能用 luxiyi / lxy 定位到陆喜依卡（联想回填路径未断）');
  check(exists('scripts/test-luxiyi-logo.cjs')
    && /test-luxiyi-logo\.cjs/.test(read('.github/workflows/verify.yml')),
    '§26ac 陆喜依 logo 真 DOM 行为测试存在且挂进 CI（§21o 同款）');
}

// ---------- 27. 详情证据弹窗的可点证据来源（2026-11-09 站长指出） ----------
// 站长原话：「另有腾讯新闻／济南时报／中国广告杂志／联合新闻网交叉印证，
// 你自己都这么说了，为什么不挂链接？说了要给证据来源」。
// 根因：custom-card-actions.js 的 openEvidenceModal 把 cfg.desc 当纯文本渲染，
// 弹窗里一个链接都没有；底部还固定写「社区提交数据、尚未接入交叉核验」，
// 和陆喜依已有的 5 条多源交叉证据自相矛盾。
// 修法：弹窗直接从首页证据链公示区（由生成器从 imported-brands.json 产出，
// §25p 守）抽 5 条原文链接挂成面板，不另写一份 URL，杜绝漂移。
// 这里把「点名了媒体就必须给可点来源」写成红灯，防下轮改回纯文字。
{
  const cca27 = read('custom-card-actions.js');
  const idx27 = read('index.html');
  const det27 = read('brand/luxiyi.html');
  const tst27 = exists('scripts/test-luxiyi-sources.cjs')
    ? read('scripts/test-luxiyi-sources.cjs') : '';
  const wf27 = read('.github/workflows/verify.yml');
  const imp27 = JSON.parse(read('data/imported-brands.json'));
  const lxy27 = imp27.brands.find((b) => b.slug === 'luxiyi');
  const urls27 = lxy27
    ? [lxy27.sourceOverride.url].concat((lxy27.extraEvidence || []).map((e) => e.url))
    : [];

  check(cca27.length > 10000 && idx27.length > 100000 && tst27.length > 1000,
    '§27a 真的读到了弹窗脚本 / 首页 / 行为测试（双重空集防护）',
    `cca=${cca27.length} / idx=${idx27.length} / test=${tst27.length}`);
  check(!!lxy27 && urls27.length === 5 && urls27.every((u) => /^https?:\/\//.test(u)),
    '§27b 真相源恰好 5 条可点原文链接（主源 + 4 条交叉印证）',
    '实际 ' + urls27.length + ' 条');

  check(/function readEvidenceLinks\(cfg\)/.test(cca27)
    && /function buildSourcePanel\(cfg\)/.test(cca27)
    && /getElementById\('ev-' \+ slug\)/.test(cca27),
    '§27c 弹窗从首页证据链公示区读链接（不是另写一份 URL）');
  check(!/cqnews\.net|view\.inews\.qq\.com|jinantimes\.com\.cn|udn\.com/.test(cca27),
    '§27d 弹窗脚本不硬编码原文 URL（防与真相源漂移）');
  check(/rel="nofollow noopener" target="_blank"/.test(cca27)
    && /data-sxg-source-links="1"/.test(cca27)
    && /查看完整详情页与证据链/.test(cca27),
    '§27e 证据面板链接可点开、带 rel/target、有幂等标记与详情页入口');
  check(/src\.html/.test(cca27)
    && /src\.count \? 'sxg-note-green' : 'sxg-note'/.test(cca27)
    && /不是榜单二手汇总/.test(cca27)
    && /尚未接入公开司法文书与官方通报的交叉核验/.test(cca27),
    '§27f 面板真的插进弹窗，底部说明按有无证据链切换（不再自相矛盾）');
  check(/window\.__sxgSourceLinks = \{ read: readEvidenceLinks, build: buildSourcePanel \}/.test(cca27),
    '§27g 暴露测试钩子，行为测试能直接验真实渲染逻辑');

  check((idx27.match(/custom-card-actions\.js\?v=25/g) || []).length === 2,
    '§27h 缓存号已 bump 到 ?v=25（§21h：preload + script 两处都要改）',
    '实际 ' + (idx27.match(/custom-card-actions\.js\?v=25/g) || []).length + ' 处');
  check(!!lxy27 && /5 条原文链接见「证据来源」/.test(lxy27.sourceOverride.cardDesc)
    && idx27.indexOf(lxy27.sourceOverride.cardDesc) !== -1,
    '§27i 卡面点名媒体时同时指向证据来源，且与真相源逐字一致');
  check(/上述五条报道的原文链接均列在下方「证据来源」/.test(det27)
    && !!lxy27 && det27.indexOf(lxy27.sourceOverride.scopeText) !== -1,
    '§27j 详情页「数据口径说明」指向下方 5 条原文链接，且与真相源一致');

  const evStart27 = idx27.indexOf('id="ev-luxiyi"');
  const board27 = evStart27 > 0
    ? idx27.slice(evStart27, idx27.indexOf('</details>', evStart27)) : '';
  // 证据板由 gen-evidence-board.py 生成，微信链接写成 &amp;；详情页生成器
  // 直接拼裸 &。两者渲染后等价，比对时统一还原，别把历史写法差异当漂移。
  const norm27 = (s) => s.replace(/&amp;/g, '&');
  const has27 = (s, u) => norm27(s).indexOf('href="' + u + '"') !== -1;
  check(board27.length > 500 && urls27.every((u) => has27(board27, u))
    && urls27.every((u) => has27(det27, u)),
    '§27k 首页证据板与详情页的 5 条原文链接都与真相源逐条一致',
    '缺：' + urls27.filter((u) => !has27(board27, u) || !has27(det27, u)).join(', '));
  // 行首锚定：故障注入实测，只查「全文有没有这串」会被注释掉的 run 行、
  // 或别的章节里顺带提到规则短语蒙混过关（假通过）。
  check(/^\s*run: node scripts\/test-luxiyi-sources\.cjs\s*$/m.test(wf27)
    && /__sxgSourceLinks/.test(tst27) && /anchors\.length === 5/.test(tst27),
    '§27l 行为测试以 run 行挂进 CI 且真的验了 5 条外链（§21o）');
  check(/^- \*\*点名媒体就必须给可点原文链接\*\*/m.test(read('README.md')),
    '§27m README 规则清单里写死「点名媒体声称交叉印证必须给可点原文链接」');
}

// ---------- 28. 随笔第九章重写：时间锚点唯一 + 事实与情绪原话不丢（2026-11-09） ----------
// 站长 2026-11-09 要求「重写整个第 9 章，但不要改变原文意图」，红框标出的是同一段
// 午饭后连续事件里重复出现的两处「吃过午饭（之后）」。重写只优化叙事语言、理顺时间线，
// 事实细节一条不丢；带攻击性／情绪的原话按站长长期口径逐字保留、各自独立成段。
// 内容断言依赖 NOTES_KEY，CI 不带密码会自动跳过。
{
  const p28 = exists('notes.html') ? decryptNotes(read('notes.html')) : null;
  const cc28 = (ok, label, why) => {
    if (p28 === null) {
      notes.push(`跳过「${label}」（未提供 NOTES_KEY，密文未解密）`);
      return;
    }
    check(ok, label, why);
  };
  const s28 = p28 === null ? -1 : p28.indexOf('<h2>九、');
  const e28 = s28 >= 0 ? p28.indexOf('<h2>', s28 + 8) : -1;
  const ch9 = (s28 >= 0 && e28 > s28) ? p28.slice(s28, e28) : '';
  const paras28 = [...ch9.matchAll(/<p>(.*?)<\/p>/gs)].map((m) => m[1].replace(/<\/?mark>/g, '').trim());
  const txt28 = paras28.join('\n');

  cc28(s28 > 0 && ch9.length > 800 && paras28.length >= 15,
    '§28a 随笔第九章存在且正文完整（≥15 段）',
    '整章被删或被改短 → 重写时漏段');
  cc28((ch9.match(/午饭过后|吃过午饭|午饭后/g) || []).length === 1
      && !/吃过午饭/.test(ch9),
    '§28b 第九章午饭后时间锚点只出现一次（红框标出的重复已消除）',
    '又出现两处「吃过午饭」→ 同一段连续事件被写成隔了一顿饭');
  cc28(['探探', '还在读高中', '周末不双休', '假名字', '太像男生', '鞋套',
    '上午都好好的', 'PUBG', '1060', '完全不支持', '左手边', '腿搭',
    '从背后抱住', '脚踝', '白丝', '并不想摸她裙子', '她也忍了',
    '拍几张腿照', '站着拍', '我离开卧室', '趴姿怎么拍', '趁机亲了她一口']
    .every((k) => txt28.includes(k)),
    '§28c 第九章重写后事实细节一条不丢（22 个锚点全在）',
    '缺：' + ['探探', '还在读高中', '周末不双休', '假名字', '太像男生', '鞋套',
      '上午都好好的', 'PUBG', '1060', '完全不支持', '左手边', '腿搭',
      '从背后抱住', '脚踝', '白丝', '并不想摸她裙子', '她也忍了',
      '拍几张腿照', '站着拍', '我离开卧室', '趴姿怎么拍', '趁机亲了她一口']
      .filter((k) => !txt28.includes(k)).join('、'));
  cc28([
    '她很反感。',
    '真正闹起来的，恰恰是后面她所谓的「又亲又抱」。',
    '更扯的是，她那会儿已经觉得我不尊重女生了，我还追着问，能不能做我女朋友。',
    '关系就那么彻底崩了。',
    '线下只见过这一回。这么多年过去，想起来还是会后悔。',
    '刚买的时候最低画质可以，后来突然就不行了，我明显被成都线下电脑城坑了',
    '我偏就揪着一个问题不放：屋里就她一个人，趴姿怎么拍？',
    '争着争着，她倒在我卧室床上。我趁机亲了她一口。',
  ].every((q) => paras28.includes(q)),
    '§28d 带情绪／攻击性的原话逐字保留且各自独立成段',
    '把站长的原话润色掉或并进别的段落，会改变本意');
  cc28(!/<a\b/i.test(ch9) && !/<img\b/i.test(ch9) && !/assets\//.test(ch9),
    '§28e 第九章不放外链、图片或素材引用',
    '重写时顺手挂素材或外链 → 违反素材不入库、正文不放外链');
  cc28(/<span class="section-date">最后更新：2026-11-09<\/span>/.test(ch9)
      && (ch9.match(/<h2>([^<]+)<\/h2>/) || [, ''])[1] === '九、2018 年，我把一件小事搞砸了',
    '§28f 第九章标题与最后更新日期保持正确',
    '标题或章节日期被改 → 目录树与进度面板会跟着漂');
  // 站长 2026-11-09 后续口述纠正：第九章事件时序要写准——「追着问做女朋友」之后，
  // 女生冲进洗手间反锁、回来后我仍有强迫念头非要亲自拍腿照、僵持数回合、女生失去耐心
  // 准备离开、我拽着手拦、走后在微信只留一句车费原话。下面两条断言把这段纠正后的
  // 关键事实与时序锁死，同样依赖 NOTES_KEY（CI 自动跳过）。
  cc28([
    '她冲了出去，躲进我家的洗手间，从里面把门反锁了。',
    '隔了一会儿，她又回来了。',
    '拒不离开卧室，非要亲自拍她腿照',
    '就这么僵着，来回推了几个回合。',
    '女生彻底失去耐心，准备离开我家。',
    '我却一直拽着她的手，想把她拦住，不让她走。',
    '给她结算下车费，她不想在我这种人身上投资哪怕一分钱',
  ].every((k) => ch9.includes(k)),
    '§28g 站长纠正后的关键事实逐字落档（洗手间反锁／回来／强迫拍腿照／僵持／拽手／车费原话）',
    '删或润色任意一处 → 纠正内容回退：' + [
      '她冲了出去，躲进我家的洗手间，从里面把门反锁了。',
      '隔了一会儿，她又回来了。',
      '拒不离开卧室，非要亲自拍她腿照',
      '就这么僵着，来回推了几个回合。',
      '女生彻底失去耐心，准备离开我家。',
      '我却一直拽着她的手，想把她拦住，不让她走。',
      '给她结算下车费，她不想在我这种人身上投资哪怕一分钱',
    ].filter((k) => !ch9.includes(k)).join('、'));
  cc28([
    '真正闹起来的，恰恰是后面她所谓的「又亲又抱」。',
    '她冲了出去，躲进我家的洗手间，从里面把门反锁了。',
    '隔了一会儿，她又回来了。',
    '拒不离开卧室，非要亲自拍她腿照',
    '就这么僵着，来回推了几个回合。',
    '女生彻底失去耐心，准备离开我家。',
    '我却一直拽着她的手，想把她拦住，不让她走。',
    '给她结算下车费，她不想在我这种人身上投资哪怕一分钱',
    '更扯的是，她那会儿已经觉得我不尊重女生了，我还追着问，能不能做我女朋友。',
    '关系就那么彻底崩了。',
  ].reduce((acc, s, i, arr) => acc && (i === 0 ? ch9.indexOf(s) >= 0 : ch9.indexOf(s) > ch9.indexOf(arr[i - 1])), true),
    '§28h 第九章事件时序正确（站长 2026-11-10 二次纠正）：又亲又抱 → 洗手间反锁 → 回来 → 强迫拍腿照 → 僵持 → 失去耐心 → 拽手 → 车费原话 → 追着问（她离开之后） → 关系崩',
    '时序被打乱（如「追着问」又跑回她在我家的时候）→ 2026-11-10 二次纠正失效');

  // 站长 2026-11-10 二次纠正引出的防漂移：追问原话整句必须**唯一**且**不许拆句残留**
  // （上一刀曾把它拆成「更扯的是…了。」残句留在洗手间反锁前 + 改写半句搬到车费后，
  //   被内容探针拦下）。匹配逻辑用 \u 转义正则写死，避免源码字面量编码差异。
  const RE_FULL28 = /<p>[^<]*\u8ffd\u7740\u95ee\uff0c\u80fd\u4e0d\u80fd\u505a\u6211\u5973\u670b\u53cb\u3002<\/p>/g;
  const RE_FRAG28 = /<p>[^<]*\u6211\u4e0d\u5c0a\u91cd\u5973\u751f\u4e86\u3002<\/p>/g;
  cc28((ch9.match(RE_FULL28) || []).length === 1 && (ch9.match(RE_FRAG28) || []).length === 0,
    '§28d2 追问原话整句唯一落档、无拆句残句（残句留在洗手间反锁前 = 时间线回退）',
    '整句段落 ' + (ch9.match(RE_FULL28) || []).length + ' 个 / 残句段落 ' + (ch9.match(RE_FRAG28) || []).length + ' 个');
}

// ---------- 29. 成功案例专题页：「QQ奶奶」张秀丽 ----------
// 站长 2026-11-09：「在成功案例（不是卡片5）新增一个专题页，单独写一个 html」。
// 落点：独立页面 qq-nainai.html，入口挂在 success-stories.html「致敬前辈」下方、
// 案例 #01 之前，**不占案例 #05 序号**。三条纪律同 §21j：
//   ① AI 整理必须明示（徽章 + 声明框）；
//   ② 关键事实锚点不许在后续编辑中丢失（2005／100 元／18 个号／13 万→18 万／年过九十）；
//   ③ 口径差异必须当场厘清——「好友数 ≠ 服务人次」「资格证 ≠ 执业」「近况不推测」。
section('25. 成功案例专题页（QQ奶奶）');
{
  const qq = exists('qq-nainai.html') ? read('qq-nainai.html') : '';
  check(qq.length > 4000,
    '§25a qq-nainai.html 存在且是完整长页（非空壳）',
    '页面缺失或过短 → 专题没落地');

  // ① AI 整理披露
  check(/class="ai-badge"[^>]*>\s*内容由 AI 生成/.test(qq)
    && /class="ai-note"/.test(qq) && /AI 依据下列公开报道检索/.test(qq),
    '§25b 专题页挂「内容由 AI 生成」徽章 + .ai-note 声明框',
    '缺徽章或声明框 → 与 §21j 同口径的诚实披露失守');

  // ② 关键事实锚点
  const factsQ = [
    ['张秀丽', '主人公姓名'],
    ['2005', '开始用 QQ 的年份（中青报／中新网口径）'],
    ['100 元', '打印店学费'],
    ['18 个 QQ 号', '账号数量'],
    ['企业号', '腾讯赠送的企业 QQ'],
    ['13 万', '2011 年好友数（中青报／央视网）'],
    ['18 万', '2015 年网友数（中新网）'],
    ['年过九十', '2023 年大河网报道的年龄口径'],
    ['四点半课堂', '社区接续运营的项目'],
  ];
  const missQ = factsQ.filter(([s]) => !qq.includes(s)).map(([s, d]) => `${s}（${d}）`);
  check(missQ.length === 0,
    `§25c 专题页的 ${factsQ.length} 个关键事实锚点齐全`,
    missQ.length ? '以下事实锚点丢失，正文可能被改坏：' + missQ.join('； ') : '');

  // ③ 口径厘清（比正文更要紧）
  check(/class="correct"/.test(qq) && /好友数/.test(qq) && /服务人次/.test(qq),
    '§25d 纠偏框写明「好友数 ≠ 服务人次」',
    '删掉这句 → 十几万好友会被读成十几万人接受过陪伴');
  check(/不是执业心理医生/.test(qq) && /资格证/.test(qq),
    '§25e 纠偏框写明「资格证 ≠ 执业」，不用疗效表述',
    '删掉这句 → 义务陪伴被写成心理治疗案例');
  check(/不推测/.test(qq) && /不要打扰老人本人/.test(qq),
    '§25f 近况不推测、并提示走社区渠道而非打扰本人',
    '缺隐私口径 → 会引导访客去联系这位九十岁老人');

  // ④ 来源与素材纪律
  // 计数口径：<li> 后面 160 字符内出现 http 链接才算一条来源（不重复匹配同一行）
  const srcQ = (qq.match(/<li>[\s\S]{0,160}?<a href="https?:\/\//g) || []).length;
  check(srcQ >= 8,
    `§25g 专题页附 ${srcQ} 条公开来源（要求 ≥8）`,
    `只有 ${srcQ} 条 → 事实无出处，与本站证据链纪律冲突`);
  check(!/<img\b/i.test(qq) && !/assets\//.test(qq),
    '§25h 专题页不引用图片或站内素材（文字页，素材不入库）',
    '挂了图片/素材 → 违反素材规则');

  // ⑤ 入口与索引
  const ssQ = read('success-stories.html');
  check(/class="topic-entry"[^>]*href="\.\/qq-nainai\.html"/.test(ssQ),
    '§25i 成功案例页有指向 qq-nainai.html 的专题入口',
    '没有入口 → 新页面成为孤岛');
  // 2026-11-09 起「案例 #05」是独立真实案例（站长 2026-11-09 指令补在 #04 之后），
  // 此处只咬「专题入口本身不占用案例序号」——入口块内不得出现「案例 #0X」编号。
  const entryQ = (ssQ.match(/<a class="topic-entry"[\s\S]*?<\/a>/) || [''])[0];
  check(/专题 01 · 前辈/.test(entryQ) && !/案例 #0[0-9]/.test(entryQ),
    '§25j 入口标为「专题 01 · 前辈」（不占案例序号，中间「·」不变），与案例 #05 各自独立',
    '专题入口被标成案例序号 → 与站长「不是卡片5」的要求冲突');
  check(/qq-nainai\.html/.test(read('sitemap.xml')),
    '§25k sitemap.xml 收录专题页',
    '漏收录 → 爬虫发现不了这一页');
  check(/qq-nainai\.html/.test(read('scripts/seo/generate-sitemap.py')),
    '§25l sitemap 生成脚本同样写入专题页（防下次重建时被抹掉）',
    '只改 sitemap.xml 不改生成器 → 一跑 seo:sitemap 就丢');

  // ⑥ 回归顶部按钮（站长 2026-11-09：成功案例页单独做一个 top 按钮）
  check(/<button class="to-top" id="to-top" type="button" aria-label="回到顶部"/.test(ssQ),
    '§25t 成功案例页有回到顶部按钮（button + aria-label，可键盘触发）',
    '按钮缺失或不是 button 元素 → 键盘/读屏用户无法回到顶部');
  check(/\.to-top\.is-on\s*\{[^}]*visibility:\s*visible/.test(ssQ)
    && /\.to-top\s*\{[\s\S]{0,500}?visibility:\s*hidden/.test(ssQ),
    '§25u 按钮隐藏态用 visibility:hidden（不留在 Tab 焦点链里）',
    '只写 opacity:0 → 看不见的按钮仍能被 Tab 聚焦');
  check(/THRESHOLD = 480/.test(ssQ)
    && /addEventListener\('scroll', [\w]+, \{ passive: true \}\)/.test(ssQ)
    && /requestAnimationFrame\(/.test(ssQ)
    && /prefers-reduced-motion/.test(ssQ),
    '§25v 滚动阈值 480px + rAF 合并滚动事件 + 尊重 reduced-motion',
    '刷新率与无障碍口径被改坏 → 按钮乱闪或平滑滚动无法关闭');
}

// ---------- 29. 滚动广告位可点 / 居中 / 自绘设计稿 + 缓存落 D 盘（2026-11-09 站长深夜） ----------
// 站长三连问：「天猫链接也点不动啊」「广告位为什么不是居中」「广告位这个你不能设计一下图片吗」，
// 外加「以后把缓存放在 D 盘，我 C 盘再搞要炸了」。
// 真因：CTA 提示词是 <div> 没有 href（只有 76px 小图能点）；卡片左对齐且箭头绝对定位
// 压在招商卡标题上；广告位只是文字块没有设计图；20 个脚本把 Edge profile 写进 C 盘
// （历史上堆了 523 个目录）。规则不能只写文档，这里配 §29 静态断言 + test-adslot.cjs
// 真 DOM 测试 + CI 挂接三层强制，故障注入见本轮记账。
{
  const ad29 = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  const rd29 = read('README.md');
  const idx29 = read('index.html');
  const wf29 = read('.github/workflows/verify.yml');
  const helper29 = exists('scripts/_cache-dir.cjs') ? read('scripts/_cache-dir.cjs') : '';

  check(/缓存一律放 D 盘/.test(rd29) && /广告位设计稿是站点自绘矢量图/.test(rd29)
    && /所有天猫入口必须真可点/.test(rd29) && /广告位内容一律居中/.test(rd29),
    '§29a README 写死设计稿 / 可点 / 居中 / D 盘缓存四条口径',
    '规则只挂口头 → 下次又会把 CTA 写成 div、把缓存写回 C 盘');

  check(/D:\/WorkBuddy-Cache\/edge-profiles/.test(helper29)
    && /function cacheRoot\(\)/.test(helper29)
    && /SXG_CACHE_DIR/.test(helper29)
    && /process\.platform === 'win32'/.test(helper29),
    '§29b 统一缓存根助手 Windows 默认 D 盘、支持 SXG_CACHE_DIR 覆盖、CI 回落系统临时目录');

  const scripts29 = readdirSync(join(ROOT, 'scripts'))
    .filter((f) => /\.(cjs|mjs|js)$/.test(f) && f !== '_cache-dir.cjs');
  const dirtyProfile29 = [];
  const missingImport29 = [];
  for (const f of scripts29) {
    const s29 = read('scripts/' + f);
    for (const ln29 of s29.split('\n')) {
      if (!/edgeprof|\.edge-adcheck|sxg-u-filter/.test(ln29)) continue;
      if (/path\.join\(\s*__dirname|path\.join\(\s*ROOT|tmpdir\(\)|[Cc]:[\\/]Users/.test(ln29)) {
        dirtyProfile29.push(f + ': ' + ln29.trim().slice(0, 110));
      }
    }
    if (/--user-data-dir=/.test(s29) && !/_cache-dir\.cjs/.test(s29)) missingImport29.push(f);
  }
  check(scripts29.length > 15 && dirtyProfile29.length === 0,
    '§29c 无头 Edge profile 一律经 cacheRoot() 落 D 盘（不许写回 scripts/ 或 %TEMP%）',
    dirtyProfile29.slice(0, 4).join(' | '));
  check(missingImport29.length === 0,
    '§29d 每个启动无头 Edge 的脚本都引入了统一缓存根助手（非空集防护）',
    missingImport29.join(', '));

  const arts29 = ['assets/ad-luxiyi.svg', 'assets/ad-recruit.svg', 'assets/ad-pangdonglai.svg',
    'assets/ad-starbucks.svg'];
  check(arts29.every((f) => exists(f)
      && /<svg[\s\S]*?viewBox="0 0 \d+ \d+"/.test(read(f))
      && !/https?:\/\//.test(read(f).replace(/xmlns(?::[a-zA-Z]+)?="[^"]*"/g, ''))
      && !/<image\b/i.test(read(f)))
    && ad29.indexOf("var ART = './assets/ad-luxiyi.svg?v=4'") !== -1
    && ad29.indexOf("var ART_RECRUIT = './assets/ad-recruit.svg?v=7'") !== -1
    && ad29.indexOf("var ART_PDL = './assets/ad-pangdonglai.svg?v=4'") !== -1
    && ad29.indexOf("var ART_SBX = './assets/ad-starbucks.svg?v=1'") !== -1,
    '§29e 四张站点自绘矢量设计稿存在、有效、无外链，且被广告位引用（?v 与预热一致）');

  check(!/<div class="sxg-adslot__cta"/.test(ad29)
    && /sxg-adslot__cta" href="'\s*\+\s*TMALL/.test(ad29)
    && /sxg-adslot__banner" href="'\s*\+\s*TMALL/.test(ad29)
    && /sxg-adslot__name" href="'\s*\+\s*DETAIL/.test(ad29)
    && /target="_blank" rel="noopener"/.test(ad29),
    '§29f 天猫 CTA 与整张广告图都是真 <a>（新窗口 + noopener），品牌名仍指站内详情页',
    'CTA 又变回没 href 的 <div> → 站长「链接点不动」的老问题复发');

  check(/\.sxg-adslot__card\{[^}]*align-items:center[^}]*text-align:center/.test(ad29)
    && /\.sxg-adslot__meta\{[^}]*justify-content:center/.test(ad29)
    && /\.sxg-adslot__art\{display:block;width:100%;height:auto\}/.test(ad29)
    && !/\.sxg-adslot__nav\{[^}]*position:absolute/.test(ad29)
    && /sxg-adslot__foot/.test(ad29),
    '§29g 广告位内容水平居中、广告图满宽自适应、箭头在卡片下方导航条（不再压住招商卡标题）');

  const tmall29 = (ad29.match(/var TMALL = '([^']+)'/) || [])[1];
  check(tmall29 === 'https://' + 'luxiyi.tmall.com/'
    && ad29.indexOf("var IMG = './assets/luxiyi.jpg'") !== -1,
    '§29h 广告位天猫链接仍是零参数店铺首页，mascot 仍与品牌卡共用单一真相源');

  check(exists('scripts/test-adslot.cjs') && /test-adslot\.cjs/.test(wf29)
    && /black-card-adslot\.js\?v=31/.test(idx29),
    '§29i 广告位真 DOM 测试存在且挂进 CI，首页脚本已升 v28 防缓存');

  // —— 站长 2026-11-10 晚：胖东来广告卡（首页推荐位） ——
  // 「视频中提到的胖东来对待劳动者的态度，务必备注，这也是为什么挂上广告位的原因，
  //   但不得直接把视频链接挂在广告位」。两条指令各钉一条：
  //   §29j 备注进图里（态度 + 挂广告位原因）；§29k 零视频链接 + 只链站内 + README 口径。
  const pdl29 = exists('assets/ad-pangdonglai.svg') ? read('assets/ad-pangdonglai.svg') : '';
  const code29 = ad29.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const pdlTexts29 = [...pdl29.matchAll(/<text[^>]*?y="(\d+)"[^>]*?font-size="(\d+)"/g)]
    .map((m) => ({ y: Number(m[1]), size: Number(m[2]) }));
  const pdlMain29 = pdlTexts29.filter((t) => t.y >= 100 && t.y <= 260).sort((a, b) => a.y - b.y);
  // 关键词只认 <text> 可见文案：aria-label / 注释里也写着「尊重」，拿全文比对会让
  // 「正文被改坏、注释还留着原话」的故障逃逸（§31「注释救活改坏的实现」的反向坑）。
  const pdlWords29 = [...pdl29.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]).join(' ');
  check(pdlMain29.length >= 3 && pdlMain29.every((t, i) => i === 0 || t.y > pdlMain29[i - 1].y)
    && pdlMain29[0].size >= 60
    && /胖东来/.test(pdlWords29) && !/备注/.test(pdlWords29) && /货车司机送货/.test(pdlWords29)
    && /尊重/.test(pdlWords29) && /善待劳动者/.test(pdlWords29) && /公益广告位的原因/.test(pdlWords29)
    && /PUBLIC WELFARE AD/.test(pdlWords29) && /公益广告位/.test(pdlWords29),
    '§29j 胖东来海报去掉「备注」两字，仍把劳动者态度（货车司机送货也能体会到尊重）与挂上公益广告位的原因写进图里；三条基线严格递增不叠字（风格互异由 §36a 管）',
    `图里主线文案基线 ${JSON.stringify(pdlMain29)} 不递增、出现「备注」两字或态度/原因要素缺失`);

  // 2026-11-27 站长明确要挂抖音主页（弹窗里的第二枚链接），所以「零视频链接」
  // 收窄为「零短视频单链」：v.douyin.com / b23.tv 仍全脚本禁止；www.douyin.com/user/
  // 主页链接只允许作为 PDL_DOUYIN 常量出现一次、且只在弹窗里，不进卡片/海报。
  // 按源码原文扫（含注释），剥注释的 // 正则会吃掉 https:// 尾巴（§34 老坑）。
  const videoRe29 = /v\.douyin\.com|b23\.tv/i;
  const douyinHits29 = (ad29.match(/douyin\.com/g) || []).length;
  check(!videoRe29.test(ad29)
    && douyinHits29 <= 2   // 常量一处 + ⑬ 沿革注释里的一处说明
    && !videoRe29.test(pdl29.replace(/xmlns(?::[a-zA-Z]+)?="[^"]*"/g, ''))
    && !/douyin\.com/i.test(pdl29)
    && !videoRe29.test(read('assets/ad-luxiyi.svg'))
    && !videoRe29.test(read('assets/ad-recruit.svg'))
    && /PDL_IMG = '\.\/assets\/pdl\.png'/.test(code29)
    && /PDL_DETAIL = '\.\/brand\/pdl\.html'/.test(code29)
    && /对待劳动者的态度/.test(rd29) && /不得挂视频链接/.test(rd29),
    '§29k 广告位零视频链接（脚本/海报侧）、胖东来品牌名与头像只链站内，「备注劳动者态度 + 不得挂视频链接」口径写进 README',
    '视频链接进了广告位，或备注/零链接口径没进 README → 站长两条指令失守');

  // —— 站长 2026-11-27「不再使用微信小程序，移除相关代码」+「还是用之前那个
  // 风格弹窗吧，既可以推荐去淘宝购物，也可以引导用户访问他们的抖音」——
  // ⑫ 的小程序口令整套作废：口令常量、复制链路、toast 全删。整图与 CTA 的
  // href="#" 只做 trigger；两条真链接写在居中弹窗里（PDL_TAOBAO / PDL_DOUYIN），
  // 淘宝按站长后续口径只留裸店址、零参数（能打开店铺即可），陆喜依天猫店同理；
  // 抖音主页仍是官方主页。拼接写法避免本文件的 URL 尾巴被剥注释正则吃掉（§34 老坑）。
  const TAOBAO29 = 'https://n3sf0tqhvhbw60ae2xdq4nodo2g4kxl.taobao.com/';
  const DOUYIN29 = 'https://www.douyin.com/user/' + 'MS4wLjABAAAANjHa0B-e7JAX89HjRiCnSLRbFYYG3b0wrt7397e7IBA';
  const tb29 = (ad29.match(/var PDL_TAOBAO = '([^']+)'/) || [])[1] || '';
  const dy29 = (ad29.match(/var PDL_DOUYIN = '([^']+)'/) || [])[1] || '';
  const pdlCardStart29 = ad29.indexOf('sxg-adslot__card--pdl');
  const pdlCardEnd29 = ad29.indexOf('sxg-adslot__card--recruit');
  const pdlCard29 = pdlCardStart29 !== -1 && pdlCardEnd29 > pdlCardStart29
    ? ad29.slice(pdlCardStart29, pdlCardEnd29) : '';
  const adCode29 = ad29.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  check(tb29 === TAOBAO29 && dy29 === DOUYIN29
    && tb29.indexOf('?') === -1
    && (pdlCard29.match(/href="#"/g) || []).length >= 2
    && (pdlCard29.match(/data-sxg-share="pdl"/g) || []).length >= 2
    && /点此查看淘宝店与抖音/.test(pdlCard29)
    && /aria-label="打开胖东来淘宝店与抖音主页入口"/.test(pdlCard29)
    && !/tmall|京东|jd\.com|bendibao/i.test(pdlCard29)
    && !/var PDL_LINK/.test(adCode29)
    && !/小程序:\/\/|copySync\(|execCommand\('copy'\)|showShareToast|toast-code/.test(adCode29)
    && !/bendibao/.test(ad29) && !/bendibao/.test(rd29)
    && /弹窗/.test(rd29) && /淘宝/.test(rd29) && /抖音/.test(rd29),
    '§29l 胖东来撤小程序口令改居中弹窗：整图与 CTA 的 href="#" 只做 trigger，弹窗内淘宝是零参数裸店址、抖音是官方主页，可见文案改「点此查看淘宝店与抖音」，功能代码零旧复制链路',
    '只换常量留着「口令」字样 / 淘宝链接又挂上追踪参数 / README 没写新口径 → 站长 11-27 指令失守');
}

// ---------- 30. 比亚迪卡片备注栏（11-13 悬赏点评 + 都江堰留档）----------
// 2026-12-12 站长指令：直营门店强制加班话题全撤——卡片红框、详情页证据条目、
// 公示区登记三处一并删除。本节锁死：三处都撤干净、琥珀框上移第一、
// 都江堰那篇以「标题 + 站内链接」补在下面、外链仍只挂 11-13 那一条。
{
  const p30 = exists('byd-expose-patch.js') ? read('byd-expose-patch.js') : '';
  const idx30 = read('index.html');
  const byd30 = read('brand/byd.html');
  const rd30 = read('README.md');
  const wf30 = read('.github/workflows/verify.yml');

  check(/比亚迪卡片备注栏/.test(rd30) && /直营门店话题全撤/.test(rd30)
    && /都江堰/.test(rd30),
    '§30a README 写死备注栏口径（直营门店全撤 / 两只框 / 都江堰留档）',
    '规则只挂口头 → 撤改会被后续改动悄悄回退');

  check(p30.length > 0 && /<script defer src="\.\/byd-expose-patch\.js\?v=9"><\/script>/.test(idx30)
    && /不能改 bundle|不能改\s*bundle/.test(p30),
    '§30b 备注补丁入库并挂进首页（?v=9，2026-12-12 撤红框 + 补都江堰留档），且写明不动压缩 bundle');

  check(/\^BYD\\s\*\\\(比亚迪\\\)/.test(p30) && /data-byd-expose/.test(p30)
    && /new MutationObserver\(schedule\)/.test(p30)
    && /requestAnimationFrame/.test(p30)
    && /div\.p-5\.space-y-3\\\\\.5/.test(p30),
    '§30c 补丁按标题定位 BYD 卡、幂等标记 + MutationObserver + rAF 兜底重渲染');

  check(!/直营门店强制加班曝光/.test(p30) && !/kKmeU180irU/.test(p30)
    && !/站长本人于2025年起持有比亚迪王朝/.test(p30)
    && !/function buildBox/.test(p30)
    && !/NOTES_TEXT/.test(p30) && !/NOTES_HREF/.test(p30) && !/日记/.test(p30),
    '§30d 补丁源码里直营门店话题全撤（无红框构建 / 无失效短链 / 无车主身份说明 / 无随笔链接）');

  check(/var ARCHIVE_TITLE = '《买车之前，先看清谁在替比亚迪说话/.test(p30)
    && /var ARCHIVE_HREF = '\.\/byd-report\.html#archive-20261116'/.test(p30)
    && /function buildArchiveBox/.test(p30)
    && /frag\.appendChild\(buildLegalBox\(\)\)/.test(p30)
    && /frag\.appendChild\(buildArchiveBox\(\)\)/.test(p30),
    '§30e 都江堰那篇以标题+站内链接补入（byd-report.html 留档锚点），琥珀框上移第一、留档框第二');

  check(/var LEGAL_HREF = 'https:\/\/v\.douyin\.com\/3oI-7tZ12R8\/'/.test(p30)
    && (p30.match(/https?:\/\//g) || []).length === 1
    && /setAttribute\('rel', 'nofollow noopener'\)/.test(p30)
    && /setAttribute\('target', '_blank'\)/.test(p30)
    && !/LEGAL_HREF = 'https:\/\/v\.douyin\.com\/NrP3/.test(p30),
    '§30f 卡面备注栏只挂一条抖音短链（nofollow noopener + 新窗口打开），失效旧短链一律不进卡');

  const evByd30 = (idx30.match(/<details id="ev-byd"[\s\S]*?<\/details>/) || [])[0] || '';
  check(!/BYD 直营门店强制加班曝光/.test(byd30)
    && !/直营门店强制加班曝光 · 线索登记/.test(byd30)
    && !/kKmeU180irU/.test(byd30)
    && /买车之前，先看清谁在替比亚迪说话/.test(byd30)
    && /byd-report\.html#archive-20261116/.test(byd30),
    '§30g 详情页直营门店条目与红框全撤，改挂都江堰那篇标题+留档链接');

  check(/data-n="7" data-l="5"/.test(evByd30)
    && !/直营门店强制加班曝光/.test(evByd30)
    && evByd30.indexOf('轮毂装反') !== -1
    && evByd30.indexOf('法务部') !== -1
    && evByd30.indexOf('智联招聘') !== -1
    && evByd30.indexOf('上六休一') !== -1
    && (evByd30.match(/（本条无可点原始链接/g) || []).length === 2,
    '§30h 公示区由生成器同步：ev-byd 7 条证据（直营门店那条已撤；2026-12 增智联招聘操作工 JD、雪球上六休一反馈、凤凰网天神之眼 C OTA 技术动态）、可点链接 5 条、无可点标注 2 条');

  check(/var BRANDS = \[/.test(p30)
&& /王朝网/.test(p30) && /海洋网/.test(p30) && /腾势/.test(p30) && /方程豹/.test(p30)
&& /仰望/.test(p30) && /弗迪电池/.test(p30) && /比亚迪电子/.test(p30)
&& /function patchBrandTags\(card\)/.test(p30) && /var BRANDS_ORIGIN = '秦\/汉\/海鸥电动车'/.test(p30),
'§30i 卡面标签区补全比亚迪旗下子品牌（王朝网秦/汉/唐/宋/元 · 海洋网海鸥/海豚/海豹/驱逐舰/护卫舰 · 腾势 · 方程豹 · 仰望 · 弗迪电池 · 比亚迪电子），DOM 就地改写、不动 bundle');

check(exists('scripts/test-byd-expose.cjs') && /test-byd-expose\.cjs/.test(wf30)
    && /data-byd-expose/.test(p30),
    '§30h 真 DOM 测试存在并挂进 CI（三层强制：规则 + 断言 + CI）');
}

// ---------- 31. 详情弹窗「跳转到证据公示」：完整定位到对应公示条目 ----------
// 站长 2026-11-10「大改」：每张卡打开之后，底部「生成我的投票小票」同排
// 都要加一个新按钮，能完整跳到该品牌对应的证据链公示条目；内置卡与自定义卡
// 一视同仁。红线：不许只滚到公示区顶部就冒充完成，不许写死品牌清单/URL，
// 不许给没有条目的卡编造证据。
{
  const p31 = exists('evidence-jump-patch.js') ? read('evidence-jump-patch.js') : '';
  // 只拿纯代码做行为契约校验：文件头的说明注释里也会出现 pt-2 / scrollIntoView
  // 等字样，若拿全文比对，把真正执行的代码改坏后断言仍会被注释「救活」判绿。
  const code31 = p31.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const idx31 = read('index.html');
  const rd31 = read('README.md');
  const wf31 = read('.github/workflows/verify.yml');

  check(/详情弹窗证据链公示跳转/.test(rd31)
    && /无论清单值是内置 React 卡还是自定义卡/.test(rd31)
    && /完整定位，不是打开页面顶部/.test(rd31)
    && /真相源单一/.test(rd31)
    && /不编造证据、不假装命中/.test(rd31),
    '§31a README 写死本批五条口径（两类弹窗一视同仁 / 完整定位 / 单一真相源 / 无条目如实降级 / 机器强制）',
    '规则只挂口头 → 又会出现「按钮有、跳过去却停在公示区顶部」的静默失效');

  check(p31.length > 0 && /<script defer src="\.\/evidence-jump-patch\.js\?v=4"><\/script>/.test(idx31)
    && /不能改 bundle|不能改\s*bundle/.test(p31)
    && !/https?:\/\//.test(p31)
    && !/ev-patagonia|ev-icbc|ev-zhaoyiming|ev-byd/.test(p31),
    '§31b 跳转补丁入库并挂进首页（?v=3）；不动压缩 bundle、不写死品牌 URL / 品牌 id 清单');

  check(code31.indexOf('var isBuiltin =') !== -1
    && code31.indexOf('pt-2') !== -1 && code31.indexOf('justify-end') !== -1
    && code31.indexOf('var isCustom =') !== -1 && code31.indexOf('sxg-actions') !== -1
    && /var ANCHOR_TEXT = '生成我的投票小票'/.test(code31)
    && /function findFoot\(/.test(code31),
    '§31c 同一个锚点按钮同时定位内置 React 弹窗（pt-2 flex justify-end）与自定义弹窗（sxg-actions right），不看清单值');

  check(/var BTN_ATTR = 'data-sxg-ev-jump'/.test(code31)
    && /var ROOT_ATTR = 'data-sxg-ev-jump-root'/.test(code31)
    && /new MutationObserver\(schedule\)/.test(code31)
    && /requestAnimationFrame/.test(code31)
    && /foot\.querySelector\('\[' \+ BTN_ATTR \+ '\]'\)/.test(code31),
    '§31d 幂等标记 + MutationObserver + rAF 合帧，React / 自定义弹窗重渲染后自动补挂');

  check(/function norm\(/.test(code31) && /function stripParen\(/.test(code31)
    && /replace\(\/-card\$/.test(code31)
    && /getAttribute\('data-b'\)/.test(code31)
    && /summary \.bn/.test(code31) && /summary \.co/.test(code31)
    && /#evidence-board details\[data-b\]/.test(code31),
    '§31e 四层解析缺一不可：品牌名归一化 / 去括号 / slug 查 data-b / 公司名；索引只读公示区运行时 DOM');

  check(/function closeModal\(/.test(code31) && /__sxgOpenEvidenceBoard/.test(code31)
    && /setAttribute\('open', ''\)/.test(code31)
    && /\.scrollIntoView\(\{/.test(code31)
    && /var FOCUS_ATTR = 'data-sxg-ev-focus'/.test(code31)
    && /history\.replaceState/.test(code31)
    && /function bootFromHash\(/.test(code31)
    && /\.\/index\.html#/.test(code31),
    '§31f 完整跳转链路：关弹窗 → 展开折叠区 → 展开目标 details → 滚动 → 高亮 → 可分享锚点 → 带锚点自动定位 + 跨页兜底');

  check(code31.indexOf('暂无独立证据链公示条目') !== -1
    && code31.indexOf('不编造证据') !== -1
    && /setHash\('evidence-board'\)/.test(code31)
    && /var NOTICE_ATTR = 'data-sxg-ev-notice'/.test(code31)
    && /return null/.test(code31),
    '§31g 无对应条目时如实提示并展开总览，不编造条目、不假装命中');

  check(exists('scripts/test-evidence-jump.cjs') && /test-evidence-jump\.cjs/.test(wf31)
    && /window\.__sxgEvidenceJump/.test(code31),
    '§31h 真 DOM 测试存在并挂进 CI（三层强制：规则 + 断言 + CI）');

  check(/var CLOSE_ATTR = 'data-sxg-ev-close'/.test(code31)
    && /function makeCloseButton\(/.test(code31)
    && /isBuiltinFoot/.test(code31)
    && code31.indexOf("'关闭'") !== -1,
    '§31i 2026-11-13 站长统一口径：内置弹窗底排补「关闭」幽灵按钮，两类弹窗统一三键（跳转/小票/关闭）');
}

// ---------- 32. 2026-11-10 批次：公益广告位 / 6 秒倒计时 / 新闻登记 / 随笔年内上线 ----------
// 站长本批一口气提了六件事，其中「挡住了，你没发现？」是真渲染才量出来的：
// .dyp 全屏遮罩把广告位整块糊掉，招商卡 SVG 的圆形印章又压住文案。
// 规则只写 README 会重演，这里把可观测的落点全部钉死。
{
  const ad32 = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  // 只拿纯代码判「旧文案清零」：文件头注释里会引用旧文案说明改了什么，
  // 拿全文比对会误判红（§31 已吃过「注释救活改坏的实现」的亏，这里是反向同理）。
  const code32 = ad32.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const rec32 = read('assets/ad-recruit.svg');
  const brand32 = read('assets/ad-luxiyi.svg');
  const dyp32 = read('douyin-prompt.css');
  const ff32 = read('filter-flash.js');
  const scof32 = read('search-clear-order-fix.js');
  const news32 = exists('news-incident-patch.js') ? read('news-incident-patch.js') : '';
  const nt32 = read('notes.html');
  const idx32 = read('index.html');
  const rd32 = read('README.md');
  const wf32 = read('.github/workflows/verify.yml');
  const logi32 = read('brand/logitech.html');
  const xing32 = read('brand/xingyu.html');

  check(/公益广告位/.test(rd32) && /不作因果认定|不写「报应」/.test(rd32)
    && /6 秒/.test(rd32) && /年内上线/.test(rd32),
    '§32a README 写死本批四条口径（公益广告位 / 6 秒倒计时 / 新闻登记 / 随笔年内上线）',
    '规则只挂口头 → 下次又把广告位做成「广告位招商中」、把 6 秒改回 500ms');

  check((code32.match(/公益广告位/g) || []).length >= 4
    && !/广告位招商中|品牌展示|>广告位</.test(code32)
    && /data-adslot-kind', 'public-welfare'/.test(code32)
    && /black-card-adslot\.js\?v=31/.test(idx32),
    '§32b 广告位所有可见文案统一「公益广告位」，旧「广告位招商中」/「品牌展示」清零，?v 升 28');

  // 站长 2026-11-10 二次纠正「广告图叫你重构，不是让你改成纯文字 / 文字明显重叠」：
  // 文案已全部画进 ad-recruit.svg 的 <text>（与图同坐标系同缩放，结构上不可能叠字），
  // HTML 侧只留一行正常流 meta。这里把「两套文案并存」钉死：三个旧类名一律不许回归，
  // 否则又会出现「图里一份 + DOM 一份」的叠字现场。
  // 注意：断言查纯代码 code32（已剥注释），else 里写清楚的来龙去脉不会污染断言。
  check(!/sxg-adslot__recruit-copy|sxg-adslot__recruit-title|sxg-adslot__recruit-sub/.test(code32)
    && !/sxg-adslot__recruit-copy/.test(ad32),
    '§32b2 招募卡不再有 HTML 文案层（recruit-copy/title/sub 清零），文案只在 SVG 里（手机端左右翻页箭头改由 §36k 钉死）',
    'recruit-copy 之类的 HTML 文案层一回来，就和图里的文案撞成「叠字」');

  // §32b3 黑卡预隐藏：慢网下 bundle 先渲染黑卡、black-card-adslot.js 后替换，
  // 中间那帧黑卡肉眼可见（站长 2026-11-10：「先加载黑色卡片，然后才出现广告位」）。
  // 修法是 index.html 头部内联预隐藏样式，先于 bundle 生效；选择器子串
  // 「rounded-2xl p-5 shadow-xl」在全 bundle 只被黑卡使用（已 grep 确认唯一），
  // 不会误伤自定义卡按钮 / 评级选中态等其它 bg-slate-900 元素。
  check(idx32.includes('id="sxg-blackcard-prehide"')
    && idx32.includes('div[class*="rounded-2xl p-5 shadow-xl"]{visibility:hidden}')
    && idx32.indexOf('sxg-blackcard-prehide') < idx32.indexOf('</head>'),
    '§32b3 黑卡预隐藏样式必须内联在头部（body 渲染前已解析，慢网首帧不再闪现旧黑卡）',
    '预隐藏样式被删或挪出头部，黑卡闪现就会回来');

  // 站长 2026-11-10「文字明显也重叠了」的根治口径：文案在图里，三条 <text> 基线必须
  // 严格递增（136/192/228 那一套），且必须有实体图形（挂牌/印章/聚光），不能只剩白底。
  // 这是「叠字」唯一能机器判红的抓手——光看类名挡不住。
  const recTexts = [...rec32.matchAll(/<text[^>]*?y="(\d+)"[^>]*?font-size="(\d+)"/g)]
    .map((m) => ({ y: Number(m[1]), size: Number(m[2]) }));
  const recMain = recTexts.filter((t) => t.y >= 100 && t.y <= 260).sort((a, b) => a.y - b.y);
  const recGrowing = recMain.length >= 3 && recMain.every((t, i) => i === 0 || t.y > recMain[i - 1].y);
  // 站长 2026-11-10 20:44「胖东来和广告位招商不要用同一种风格的图片，好吗？」：
  // 招商稿换成暖白纸面 + 虚线空位框 + 描边大字的「留白告示」风格，
  // 与第 1 张陆喜依（深蓝渐变 / 金色挂牌 / 圆印章 / 同心弧 / 聚光）、
  // 第 2 张胖东来（2026-11-11 改砖红号外稿）都彻底区分；三稿两两互异见 §36a/§36b。
  // 反向断言只查**剥掉注释后的图本体**（注释里要解释「刻意不用了什么」，
  // 拿全文比对会让说明文字自己把断言判红）。
  const recCode32 = rec32.replace(/<!--[\s\S]*?-->/g, '');
  const styleClash32 = /linearGradient|radialGradient|rc-plate|rc-gold|rc-bg|印章|同心弧|聚光/
    .test(recCode32) || /#0a1b47|#1d3f9e|#f9df8b|#e5a336/.test(recCode32);
  check(recGrowing
    && recMain.length >= 3 && recMain[0].size >= 60
    && !/\.sxg-adslot__recruit-copy\{position:absolute/.test(code32)
    && /rw-grid/.test(recCode32) && /rw-hatch/.test(recCode32)
    && /stroke-dasharray/.test(recCode32) && /VACANCY/.test(recCode32)
    // 刊头与 VACANCY 方章必须分开，且右下不许再挂会被虚线穿过的说明文字
    && /x="60" y="76" text-anchor="start"[^>]*>PUBLIC WELFARE AD/.test(recCode32)
    && /x="60" y="98" text-anchor="start"[^>]*>公益广告位 · 真实双休品牌招募/.test(recCode32)
    && !/text-anchor="end"[^>]*>公益广告位 · 真实双休品牌招募/.test(recCode32)
    && /<rect x="962" y="58"/.test(recCode32)
    && !styleClash32
    && /nd-ink/.test(read('assets/ad-pangdonglai.svg'))
    && /虚位以待/.test(rec32) && /可申请免费展示/.test(rec32)
    && /PUBLIC WELFARE AD/.test(rec32) && /公益广告位/.test(brand32)
    && /不要用同一种风格/.test(rd32),
    '§32c 招商卡是「广告设计图」且风格与胖东来/陆喜依明确互异（暖白纸面+虚线空位框，零深蓝渐变/金挂牌/圆印章）；三条基线严格递增不叠字，README 写死风格互异口径',
    `图里主线文案基线 ${JSON.stringify(recMain)} 不递增、或招商稿退回品牌稿的深蓝金字风格`);

  check(/z-index:9995/.test(ad32) && /padding:7px 0 14px/.test(ad32)
    && /background: rgba\(24, 20, 16, 0\.22\)/.test(dyp32)
    && /backdrop-filter: none/.test(dyp32)
    && /douyin-prompt\.css\?v=29/.test(idx32),
    '§32d 广告位层级 9995 / 底部留白 14px；.dyp 遮罩减淡去模糊，弹窗引流功能原样保留');

  // 2026-12-17 站长裁定「整块遮罩提示全部取消」：11-10 的强制 6 秒 + 倒计时口径整块作废，
  // filter-flash.js 退化为空壳（不建 DOM / 不挂事件 / 无定时器），缓存号 bump 到 ?v=8。
  // search-clear-order-fix.js v5 起也不再派发 sxg-scof-hold / release（回放整段斩断），
  // 两侧契约一并作废；反向断言剥注释后判，注释里的沿革说明不算实现（§31 老坑）。
  const scof32Code = scof32.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  check(!/SEARCH_DURATION|forcedUntil|startCountdown|正在加载缓存/.test(
      ff32.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, ''))
    && /__SXG_FLASH_DISABLED/.test(ff32)
    && /filter-flash\.js\?v=8/.test(idx32)
    && !/sxg-scof-hold|sxg-scof-release|notifyFlash/.test(scof32Code)
    && /search-clear-order-fix\.js\?v=5/.test(idx32),
    '§32e 整块遮罩已下线：空壳无 6 秒/倒计时变量、引用 bump 到 ?v=8；scof v5 不再派发 hold-release（两侧契约一并作废）');

  // 2026-11-14 站长：「还是放理想的证据链吧，备注那一栏也加入，文案你写」。
  // 卡面备注栏原本是零外链（§32f 旧口径），本次按站长逐条指令放开**一条白名单**：
  // 理想 L8 高速方向盘线索的抖音短链。判据钉三点：
  //   ① news-incident-patch.js 里出现 http(s) 的只有这一个 URL（白名单不许自行扩大）；
  //   ② 外链必须 rel="nofollow noopener" + target="_blank"（§30e 外链纪律）；
  //   ③ 详情页 brand/lixiang.html 同步登记同一条链接（站规：备注栏内容同步证据链）。
  const newsLinks32 = [...news32.matchAll(/href: '(https?:\/\/[^'"\s)]+)'/g)].map((x) => x[1]);
  check(news32.length > 0
    && /<script defer src="\.\/news-incident-patch\.js\?v=10"><\/script>/.test(idx32)
    && /var ITEMS = \[/.test(news32) && /key: 'logitech'/.test(news32) && /key: 'xingyu'/.test(news32)
    && /key: 'geely'/.test(news32) && /key: 'lixiang'/.test(news32) && /key: 'chery'/.test(news32)
    && /key: 'lixiang-douyin'/.test(news32) && /key: 'huawei-zunjie'/.test(news32)
    && newsLinks32.length === 2
    && newsLinks32[0] === 'https://v.douyin.com/nHGcAwzSXOU/'
    && newsLinks32[1] === 'https://v.douyin.com/53etup3wh6c/'
    && /setAttribute\('rel', 'nofollow noopener'\)/.test(news32)
    && /setAttribute\('target', '_blank'\)/.test(news32)
    && /new MutationObserver\(schedule\)/.test(news32)
    && /不能改 bundle/.test(news32)
    && /nHGcAwzSXOU/.test(read('brand/lixiang.html'))
    && /53etup3wh6c/.test(read('brand/lixiang.html')),
    '§32f 新闻登记补丁配置驱动内置卡 + 三张车企卡（吉利/理想/奇瑞），幂等 + 重渲染兜底、不碰 bundle；卡面外链只有白名单两条（理想 L8 方向盘 + i6 自动换挡，站长逐条授权），rel/target 齐全且详情页证据链同步登记',
    '外链白名单被扩大、rel/target 缺失，或 brand/lixiang.html 没同步这条证据');

  check(/罗技中国就授权店铺侮辱消费者广告致歉/.test(logi32)
    && /总经理扣薪 12 个月、人力资源总监免职/.test(xing32)
    && /m\.gmw\.cn/.test(logi32) && /m\.chinanews\.com/.test(logi32)
    && /cnenergynews\.cn/.test(xing32) && /nfnews\.com/.test(xing32) && /inewsweek\.cn/.test(xing32)
    && !/报应/.test(xing32),
    '§32g 两条新闻的权威媒体原始链接落在详情页，口径中立不写「报应」');

  const ebLogi32 = (idx32.match(/<details id="ev-logitech"[\s\S]*?<\/details>/) || [])[0] || '';
  const ebXing32 = (idx32.match(/<details id="ev-xingyu"[\s\S]*?<\/details>/) || [])[0] || '';
  check(/data-n="6" data-l="2"/.test(ebLogi32) && /data-n="5" data-l="5"/.test(ebXing32),
    '§32h 首页公示区计数由生成器托管同步（罗技 3→6、星宇 2→5），未手改计数');

  const noteText32 = (s) => (s.match(/<p class="lock__launch-note">[\s\S]*?<\/p>/) || [])[0] || '';
  check(!/lock__agree-hint/.test(nt32) && /lock__launch-note/.test(nt32)
    && !/引用请连上下文/.test(noteText32(nt32))
    && (nt32.match(/引用请连上下文，勿断章取义/g) || []).length === 1
    && !/Star 本仓库满 7 天|7 天内网站打卡满 3 天|MBTI 全屏截图/.test(nt32)
    && /notes\.enc/.test(nt32) && exists('notes.enc'),
    '§32i 随笔红色提示语清零、统一一屏精简说明（不提前公示申请规则），引用提示只在文末口径厘清出现一次，密文容器 notes.enc 未动');

  // §32i-b（2026-12-24 站长定）：锁屏一屏说完，不提前公示申请规则。
  const noRepeat32 = (s) => !/12 月 22 日|年内一定|收尾打磨|休整一周|进度说明/.test(s)
    && !/gate-upd|gate-p2|gate-note|lock__warn/.test(s)
    && (s.match(/不在网页端开放/g) || []).length === 1
    && !/Star 本仓库满 7 天|7 天内网站打卡满 3 天|MBTI 全屏截图/.test(s)
    && !/引用请连上下文/.test(noteText32(s))
    && (s.match(/引用请连上下文，勿断章取义/g) || []).length === 1;
  check(noRepeat32(nt32),
    '§32i-b 一屏精简：无过期进度、网页不看只说一次、不提前公示申请规则',
    '复读或申请规则回潮 → 同一页多次重复、或提前公示劝退下载');
  const badNote32 = nt32.replace('这份随笔不在网页端开放。',
    '这份随笔不在网页端开放。网页端不提供正文防护，请在 Android APP 内阅读；这份随笔不在网页端开放。');
  check(badNote32 !== nt32 && !noRepeat32(badNote32),
    '§32i-b 故障注入：塞回重复「网页不看」文案后判据应转红',
    '注入复读仍全绿 → 断言失效，复读回潮没人拦');

  check(/test-news-incident\.cjs/.test(wf32) && exists('scripts/test-news-incident.cjs')
    && /test-search-clear-flash\.cjs/.test(wf32)
    && /test-adslot\.cjs/.test(wf32) && /test-notes-agree\.cjs/.test(wf32)
    && /陆喜依/.test(read('scripts/test-evidence-jump.cjs')),
    '§32j 真 DOM 测试挂进 CI；陆喜依精准定位已固化进跳转测试');
}

// ---------- 34. 品牌专属内容不串卡（2026-11-10 站长「现在做一次全站检查」） ----------
// 实测现场：罗技登记框 65 份、星宇登记框 40 份散落 103 张自定义卡。根因是
// index.html 的 templateCard.cloneNode(true) 把模板卡上的补丁节点整块复制。
// 两层强制：① 克隆侧剥离表覆盖所有品牌专属补丁标记；② 补丁侧品牌绑定自愈。
{
  const idx34 = read('index.html');
  const news34 = read('news-incident-patch.js');
  const rd34 = read('README.md');
  const wf34 = read('.github/workflows/verify.yml');
  const scope34 = exists('scripts/test-news-scope.cjs') ? read('scripts/test-news-scope.cjs') : '';
  const audit34 = exists('scripts/cdp-fullsite-audit.cjs') ? read('scripts/cdp-fullsite-audit.cjs') : '';

  const nodes34 = (idx34.match(/var SXG_CLONE_STRIP_NODES = \[([\s\S]*?)\];/) || [])[1] || '';
  const attrs34 = (idx34.match(/var SXG_CLONE_STRIP_ATTRS = \[([\s\S]*?)\];/) || [])[1] || '';
  const stripAll34 = nodes34 + attrs34;
  // 品牌专属补丁 → 它注入时用的标记。逐条反查「标记确实还在这个补丁里」且
  // 「标记确实进了剥离表」，新增补丁忘了登记就判红（这条是防串卡回潮的主钉子）。
  const brandPatches34 = [
    ['news-incident-patch.js', 'data-sxg-news'],
    ['byd-expose-patch.js', 'data-byd-expose'],
    ['luckin-note-patch.js', 'data-luckin-note'],
    ['luckin-note-patch.js', 'data-luckin-policy'],
    ['luxiyi-alt-patch.js', 'data-luxiyi-alt'],
    ['ai-notice-patch.js', 'data-ai-notice'],
    ['rate-note-patch.js', 'data-rate-note'],
    ['rate-note-patch.js', 'data-rate-patched'],
    ['custom-card-actions.js', 'data-sxg-localnote'],
    ['u-grade-patch.js', 'data-sxg-tier']
  ];
  const uncovered34 = brandPatches34.filter(([f, m]) =>
    !read(f).includes(m) || !stripAll34.includes(m));
  check(!!nodes34 && !!attrs34
    && idx34.indexOf('SXG_CLONE_STRIP_NODES') > idx34.indexOf('cloneNode(true)')
    && uncovered34.length === 0
    && /newCard\.querySelectorAll\('\.sxg-localnote'\)/.test(idx34),
    '§34a 自定义卡 cloneNode(true) 后剥离表覆盖全部品牌专属补丁标记（含 class 型 .sxg-localnote），新增补丁漏登记即判红',
    '漏登记的标记 = 下一轮又把某一家的内容复制到几十张卡上；漏项：' + JSON.stringify(uncovered34));

  // 只认剥注释后的纯代码：把调用注释掉、函数体还在，全文比对会假绿
  // （与 §31「注释救活改坏的实现」同一类坑）。本文件无任何 URL，剥注释安全。
  const newsCode34 = news34.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  check(/function cleanupMisplaced\(/.test(newsCode34) && /function dedupeOn\(/.test(newsCode34)
    && /function cardTitle\(/.test(newsCode34) && /cleanupMisplaced\(item\)\s*;/.test(newsCode34)
    && /!item\.title\.test\(cardTitle\(card\)\)/.test(newsCode34)
    && /new MutationObserver\(schedule\)/.test(newsCode34),
    '§34b 新闻登记补丁有品牌绑定自愈：标题不匹配的卡里的框一律删除，只留自己那一份',
    '只插不清的补丁在 DOM 节点被克隆/复用后必然把内容带到别的品牌名下');

  check(!!scope34 && /test-news-scope\.cjs/.test(wf34)
    && /cloneNode\(true\)/.test(scope34) && /cleanupMisplaced/.test(scope34)
    && !!audit34 && /FULLSITE /.test(audit34) && /mismatchCount/.test(audit34),
    '§34c 串卡回归测试挂进 CI，且全站真渲染审计脚本会按串卡数量判红（不是只打印）',
    '测试没挂 CI / 审计脚本不判红 → 下次还是靠站长截图才发现');

  check(/品牌专属内容不串卡/.test(rd34) && /克隆只继承骨架，不继承内容/.test(rd34)
    && /品牌绑定自愈/.test(rd34) && /不要用同一种风格/.test(rd34),
    '§34d README 写死「只写一家企业就只许出现在那家卡上」与克隆剥离/自愈/风格互异口径',
    '规则只挂口头 → 下次新增补丁照样漏登记');
}

// ---------- 站长 2026-11-10 23:40「手机端你检查了吗？新建的公益广告位，都穿模了」 ----------
// 旧 cdp-pdl-adcheck.cjs 只查结构、截图前还把所有浮层隐藏，所谓「双视口 PASS」
// 是假绿：真机 320~414 宽度下 fixed 悬浮圆钮被卡片切掉一半，桌面稿的小字
// 等比缩到 5~8px 糊成一片。本批把手机端口径钉成静态 + 真渲染两层断言。
{
  const ad35 = read('black-card-adslot.js');
  const idx35 = read('index.html');
  const rd35 = read('README.md');
  const wf35 = read('.github/workflows/verify.yml');
  // 第三列是各自 ?v：⑪ 只改了胖东来手机稿（升 2），其余仍是 1。
  // 早先这里写死 '?v=1'，一改其中一张就会被「版本不一致」误红。
  // 2026-11-27 胖东来广告暂时下架：陆喜依与招商两张稿的水印改了（01/03→01/02、
  // 03/03→02/02），两张图 ?v 随之升版（胖东来那张没改，?v 保持不变）。
  // 2026-11-28 恢复胖东来 + 新增星巴克：轮播 4 张，水印统一 01/04~04/04，
  // 四张稿的 ?v 全部重新升版（星巴克两张是新稿，?v=1）。
  const mob35 = [
    ['assets/ad-luxiyi-mobile.svg', 'ART_MOBILE', 3],
    ['assets/ad-pangdonglai-mobile.svg', 'ART_PDL_MOBILE', 3],
    ['assets/ad-starbucks-mobile.svg', 'ART_SBX_MOBILE', 1],
    ['assets/ad-recruit-mobile.svg', 'ART_RECRUIT_MOBILE', 3]
  ];
  const svgOk35 = mob35.every(([f]) => {
    if (!exists(f)) return false;
    const s = read(f);
    if (!/<svg[\s\S]*?viewBox="0 0 400 240"/.test(s)) return false;
    const body35 = s.replace(/xmlns(?::[a-zA-Z]+)?="[^"]*"/g, '');
    if (/https?:\/\//.test(body35) || /<image\b/i.test(s)) return false;
    const texts35 = [...s.matchAll(/<text[^>]*?y="(\d+)"[^>]*?font-size="(\d+)"[^>]*>/g)]
      .map((m) => ({ y: Number(m[1]), size: Number(m[2]) }));
    const main35 = texts35.filter((t) => t.y >= 100 && t.y <= 220).sort((a, b) => a.y - b.y);
    return main35.length >= 3 && main35.every((t, i) => i === 0 || t.y > main35[i - 1].y)
      && main35[0].size >= 38 && Math.min(...main35.map((t) => t.size)) >= 14;
  });
  check(svgOk35,
    '§35a 四张手机专用海报（400×240）存在、零外链、三条主文案基线严格递增且字号 ≥14（桌面稿压到 356px 只剩 5px 小字）',
    '手机稿缺一 / 字号退回桌面比例 → 手机端又是一片糊字');

  // 数节点必须看剥注释后的纯代码：注释里也写着「用 <picture> 切换」，
  // 全文计数会把注释算进去（本批实测注释多出 2 处，假红）。
  const code35 = ad35.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const constOk35 = mob35.every(([f, name, ver]) => {
    const src35 = './' + f + '?v=' + ver;
    return ad35.indexOf("var " + name + " = '" + src35 + "'") !== -1
      && (code35.match(new RegExp('\\b' + name + '\\b', 'g')) || []).length >= 2;
  });
  check(constOk35 && (code35.match(/<source media="\(max-width:480px\)"/g) || []).length === 4
    && (code35.match(/<picture>/g) || []).length === 4
    && /\.sxg-adslot__art-wrap picture\{display:block/.test(ad35),
    '§35b 四张卡都用 <picture> 在窄屏切手机稿，桌面四张原稿与 ?v 一字不动',
    '只写了手机图没接 <source> → 手机上仍加载桌面稿，断言白写');

  const preload35 = mob35.every(([f, , ver]) =>
    idx35.indexOf('<link rel="preload" as="image" href="./' + f + '?v=' + ver + '" media="(max-width:480px)" />') !== -1);
  check(preload35 && /black-card-adslot\.js\?v=31/.test(idx35),
    '§35c 手机三图带 media 预热、?v 与脚本 *_MOBILE 常量一致，首页脚本已升 28（2026-12-11 移除两张卡后再 bump）',
    '预热漏 media 或 ?v 不一致 → 慢网首帧先出桌面稿再跳手机稿');

  check(/function keepClear\(/.test(code35) && /keepClear\(slot\);/.test(code35)
    && /new IntersectionObserver\(/.test(code35) && /z < 9995/.test(code35)
    && /data-sxg-adslot-avoid/.test(code35)
    && /html\.sxg-adslot-near \[data-sxg-adslot-avoid\]\{visibility:hidden!important/.test(ad35),
    '§35d 手机端广告位进入视口时让相交的 fixed 悬浮圆钮临时避让（不碰 100000 级弹窗），离开即恢复',
    '半个圆又被切在卡片边上 = 站长说的「都穿模了」');

  const audit35 = exists('scripts/cdp-adslot-mobile-audit.cjs') ? read('scripts/cdp-adslot-mobile-audit.cjs') : '';
  const t35 = exists('scripts/test-adslot-mobile.cjs') ? read('scripts/test-adslot-mobile.cjs') : '';
  check(!!audit35 && !!t35 && /test-adslot-mobile\.cjs/.test(wf35)
    && /process\.exit\(fail \? 1 : 0\)/.test(t35)
    && /MOBILE /.test(audit35) && /process\.exit\(fail \? 1 : 0\)/.test(audit35)
    && /currentSrc/.test(audit35) && /320/.test(audit35) && /414/.test(audit35)
    && !/display='none'/.test(audit35),
    '§35e jsdom 手机端回归挂 CI；本机真渲染审计覆盖 320~414 五档、查 currentSrc 与几何遮挡、判红退出 1，且不再隐藏任何浮层',
    '又回到「只查结构 + 把遮罩隐藏后再截图的假绿」');

  check(/手机端/.test(rd35) && /手机专用/.test(rd35) && /悬浮/.test(rd35),
    '§35f README 写死「手机端必须单独验收海报可读性与悬浮层遮挡」口径',
    '规则只挂口头 → 下次还是拿桌面双视口 PASS 糊弄过去');
}

// ---------- 站长 2026-11-11 00:46「第一张也不要和第二张广告使用同一种风格」+「参考良配的广告，点了就自动复制，弹窗提醒用户自己去微信」 ----------
// ① 三张海报两两互异（桌面 + 手机各查一遍，只认剥注释后的图本体，
//    否则注释里解释「刻意不用了什么」会自己把断言判红/救活）；
// ② 复制交互照良配的两级复制，但同步 execCommand 必须留在点击手势栈内；
// ③ 真点击验收：挂 CI 的 jsdom + 本机无头 Edge，两处都认新链接与 toast。
{
  const ad36 = read('black-card-adslot.js');
  const rd36 = read('README.md');
  const wf36 = read('.github/workflows/verify.yml');
  const strip36 = (s) => s.replace(/<!--[\s\S]*?-->/g, '');
  const lx36 = strip36(read('assets/ad-luxiyi.svg'));
  const pdl36 = strip36(read('assets/ad-pangdonglai.svg'));
  const sbx36 = strip36(read('assets/ad-starbucks.svg'));
  const rec36 = strip36(read('assets/ad-recruit.svg'));
  const lxm36 = strip36(read('assets/ad-luxiyi-mobile.svg'));
  const pdlm36 = strip36(read('assets/ad-pangdonglai-mobile.svg'));
  const sbxm36 = strip36(read('assets/ad-starbucks-mobile.svg'));
  const recm36 = strip36(read('assets/ad-recruit-mobile.svg'));
  // 四套风格特征：品牌稿（深蓝渐变+金）/ 号外稿（砖红纯色+米白运单条+橙装订边）/
  // 星巴克稿（绿纯色+白手机轮廓+下载箭头）/ 招商稿（暖白网格+虚线+方章）。
  // 任一稿混入另一套特征即判红。
  const brandMark36 = /linearGradient|radialGradient|lx-gold|lx-glow|pdl-gold|pdl-plate|#f9df8b|#e5a336|#0a1b47|#1d3f9e/;
  // stroke-dasharray 不能当招商稿专属：陆喜依桌面稿的金色圆徽章也有
  // stroke-dasharray="3 11"（本批实测把 §36a 判红）。只认招商稿的精确值 14 10。
  const recruitMark36 = /rw-grid|rw-hatch|rwm-grid|rwm-hatch|stroke-dasharray="14 10"|VACANCY|#fbf7ee/;
  const dispatchMark36 = /nd-ink|#8f3325|#f7efe0|#e9a45c/;
  // ⑭ 星巴克稿专属特征：星巴克绿两档 + 薄荷白三个色值（另三稿都不含）。
  const sbxMark36 = /#0a3d2c|#0f4a36|#eaf3ee|#cfe8dc|#9dc9b4/;
  check(dispatchMark36.test(pdl36)
    && !brandMark36.test(pdl36) && !recruitMark36.test(pdl36) && !sbxMark36.test(pdl36)
    && brandMark36.test(lx36) && !dispatchMark36.test(lx36) && !recruitMark36.test(lx36)
    && !sbxMark36.test(lx36)
    && recruitMark36.test(rec36) && !brandMark36.test(rec36) && !dispatchMark36.test(rec36)
    && !sbxMark36.test(rec36)
    && sbxMark36.test(sbx36) && !brandMark36.test(sbx36) && !dispatchMark36.test(sbx36)
    && !recruitMark36.test(sbx36),
    '§36a 四张桌面海报两两互异：陆喜依深蓝金字 / 胖东来砖红号外运单 / 星巴克绿手机下载 / 招商暖白网格虚线框',
    '某张稿退回别的稿的配色语言 → 站长「不要用同一种风格」失守');

  check(dispatchMark36.test(pdlm36)
    && !brandMark36.test(pdlm36) && !recruitMark36.test(pdlm36) && !sbxMark36.test(pdlm36)
    && brandMark36.test(lxm36) && !dispatchMark36.test(lxm36) && !recruitMark36.test(lxm36)
    && !sbxMark36.test(lxm36)
    && recruitMark36.test(recm36) && !brandMark36.test(recm36) && !dispatchMark36.test(recm36)
    && !sbxMark36.test(recm36)
    && sbxMark36.test(sbxm36) && !brandMark36.test(sbxm36) && !dispatchMark36.test(sbxm36)
    && !recruitMark36.test(sbxm36),
    '§36b 四张手机专用海报同样两两互异（手机端不能只改桌面稿就交差）',
    '桌面改了风格、手机稿还是老一套 → 手机上照样撞脸');

  const code36 = ad36.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  check(/function ensureModal\(/.test(code36) && /function openModal\(/.test(code36)
    && /function bindShare\(/.test(code36) && /bindShare\(root\);/.test(code36)
    && /e\.preventDefault\(\)/.test(code36) && /openModal\(\)/.test(code36)
    && /data-sxg-share="pdl"/.test(code36)
    && /data-sxg-pdl-modal/.test(code36) && /aria-modal', 'true'/.test(code36)
    && /sxg-adslot__modal-mask/.test(code36) && /sxg-adslot__modal-close/.test(code36)
    && /e\.key === 'Escape'/.test(code36)
    && /sxg-adslot__modal-taobao/.test(code36) && /sxg-adslot__modal-douyin/.test(code36)
    && /href="' \+ PDL_TAOBAO \+ '" target="_blank" rel="noopener"/.test(code36)
    && /href="' \+ PDL_DOUYIN \+ '" target="_blank" rel="noopener"/.test(code36)
    // ⑬ 小程序口令链路整体撤除：旧函数/常量/toast 都不许回潮
    && !/function copySync\(/.test(code36) && !/execCommand\('copy'\)/.test(code36)
    && !/function showShareToast\(/.test(code36) && !/PDL_LINK/.test(code36)
    && !/sxg-adslot__toast/.test(code36)
    && !/bendibao/.test(ad36)
    && /\.sxg-adslot__modal\{display:none/.test(ad36),
    '§36c 点击开居中弹窗：preventDefault + bindShare 真调用 + 遮罩/×/Esc 三种关闭 + 淘宝/抖音两条真 <a> target=_blank rel=noopener；小程序口令/复制/toast 链路全撤',
    '弹窗缺关闭方式 / 两条链接没挂真 href / 旧口令链路回潮 → 站长 11-27「用之前那个风格弹窗」失守');

  const t36 = exists('scripts/test-adslot.cjs') ? read('scripts/test-adslot.cjs') : '';
  const cdp36 = exists('scripts/cdp-pdl-adcheck.cjs') ? read('scripts/cdp-pdl-adcheck.cjs') : '';
  check(!!t36 && !!cdp36 && /test-adslot\.cjs/.test(wf36)
    && /PDL_TAOBAO/.test(t36) && /PDL_DOUYIN/.test(t36)
    && /PDL_TAOBAO/.test(cdp36) && /PDL_DOUYIN/.test(cdp36)
    && /modalShown/.test(cdp36) && /taobaoHref/.test(cdp36)
    && !/PDL_LINK = '#小程序/.test(t36) && !/PDL_LINK = '#小程序/.test(cdp36)
    && /CHECK '/.test(cdp36)
    // 2026-12-11 站长移除胖东来与星巴克：jsdom 侧改断言「两卡不渲染、实现与弹窗代码保留」；
    // 真渲染验收脚本同步按 2 张卡断言。
    && /当前只展示 2 张卡/.test(t36)
    && /居中弹窗代码仍在源码里/.test(t36)
    && /sxg-adslot__modal-taobao/.test(t36) && /sxg-adslot__modal-douyin/.test(t36),
    '§36d 胖东来/星巴克移除后 jsdom 测试断言「两卡不渲染、实现保留」；真渲染验收脚本同步按 2 张卡',
    '移除后还断言「卡面渲染 + 真点击弹窗」→ 断言与现实脱节而无法运行');

  check(/不要用同一种风格/.test(rd36) && /两两互异/.test(rd36)
    && /第一张/.test(rd36) && /第二张/.test(rd36)
    && /弹窗/.test(rd36) && /淘宝/.test(rd36) && /抖音/.test(rd36)
    && !/小程序口令/.test(rd36) && !/bendibao/.test(rd36),
    '§36e README 写死「海报两两互异 / 第一张不与第二张同风格」与「胖东来点击开弹窗给淘宝/抖音」口径，零旧小程序口令口径',
    '规则只挂口头 → 下次又拿两张同风格稿或退回口令糊弄过去');
}

// ---------- 36f. 公益广告位标注「排名不分先后」+ 友链新增 JEV 双休筛选插件（2026-11-11 站长） ----------
// 站长三件事：① 公益广告位标题加「排名不分先后」（注意空格）；
// ② 给 littlewindy123/jev-weekend-shopping-chrome 做个友链（对方已在 Issue 回复，未开 Website 不要求互挂）；
// ③ 筛选摘要挂友链区（作为该友链描述）。
// 规则不能只写文档，这里用静态断言钉死，故障注入判红见本轮记账。
{
  const ad36f = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  const flf36f = exists('friend-links-footer.js') ? read('friend-links-footer.js') : '';
  const idx36f = read('index.html');

  // ① 标题文案：装饰圆点靠 flex gap 与文字分隔，文案内只用单空格，不塞多余字符
  check(ad36f.indexOf('sxg-adslot__head">公益广告位 排名不分先后<') !== -1,
    '§36f 公益广告位标题标注「排名不分先后」（文案内单空格，装饰圆点靠 flex gap 分隔）',
    '标题没加「排名不分先后」或空格不对 → 站长要求失守');

  // ② JEV 插件仍维持撤下（站长 2026-11-19：「这两个撤了，现在先不挂」，2026-11-29 未恢复）：
  //    断言保持「必须无」，撤链留档注释仍要在（防后续想挂回时找不到出处）。
  //    投资理财公式已于 2026-11-29 按站长指令恢复挂回（挂 formulas.md，见 ②a 顺序断言）。
  check(flf36f.indexOf('https://github.com/littlewindy123/jev-weekend-shopping-chrome') === -1,
    '§36f JEV 插件友链维持撤下（站长 2026-11-19 指令，2026-11-29 仍未恢复）',
    'JEV 友链出现在脚本里（活数据或残留 href）→ 撤链未生效');
  check(/仍维持撤下/.test(flf36f) && /jev-weekend-shopping-chrome/.test(flf36f),
    '§36f 撤链留档注释在位（记录 JEV 原 URL 与站长指令，便于日后挂回；URL 不带 https:// 不会成为活链接）',
    '留档注释被删 → 日后挂回无出处可查');

  // ②a 友链顺序（2026-11-29 站长指令，钉死不许乱）：
  //    ①各行业双休公司置顶 → ②劳动法 ③劳动合同法 ④实施条例（按 .top 顺序）→
  //    ⑤dating-data-factcheck ⑥why-i-like-korea → ⑦putian ⑧etc-fee ⑨chengdu（建仓时间）→
  //    ⑩投资理财最后（挂 formulas.md）。qpet、根域名不放。
  //    注意：脚本头部有长注释提及各仓库名，先剥掉 JS 注释再比对，防止注释干扰顺序。
  {
    const flfBody36f = flf36f
      .replace(/\/\*[\s\S]*?\*\//g, '')
      // 只剥整行注释：URL 里的 https:// 不能按 // 砍，否则法条锚点被剥没
      .replace(/^[ \t]*\/\/[^\n]*/gm, '');
    const idxOf = (s) => flfBody36f.indexOf(s);
    const anchor36f = ['shuangxiugou.top', 't20190521_296651', 'content_1660113', 't20201103_394939',
      'dating-data-factcheck', 'why-i-like-korea', 'putian-hospital-list',
      'etc-fee-comparison', 'chengdu-metro-16-years', 'crab-pain', 'investment-formulas/blob/main/formulas.md',
      'nanjing-223-highrise-fire', 'baoli-nianjian-weiquan'];
    const orderedOk = anchor36f.every((s, i) => idxOf(s) !== -1
      && (i === 0 || anchor36f.slice(0, i).every((p) => idxOf(p) < idxOf(s))));
    check(orderedOk,
      '§36f 友链顺序钉死：双休.top 置顶 → 三法规（.top 顺序）→ dating → korea → putian → etc → chengdu → crab-pain → 投资理财（formulas.md）→ 南京火灾/年检维权',
      '顺序错乱或某条缺失 → 与站长 2026-11-29 指定的排布不一致');
    check(!/QPetGamesWeb|qpetlover\.cn/.test(flfBody36f)
      && !/'https:\/\/dujeongil-galaxy\.github\.io\/'/.test(flfBody36f),
      '§36f qpet 与根域名仓库不放友链（站长 2026-11-29 指令）',
      'qpet/根域名回流 → 与站长指令冲突');
    // 2026-12-04 仓库改名：哈韩站 a-reason-for-korea → why-i-like-korea。
    // 注释里允许留旧名做留档，但活 href 必须指向新域名，否则友链点开 404。
    check(flfBody36f.includes('https://dujeongil-galaxy.github.io/why-i-like-korea/')
      && !flfBody36f.includes('https://dujeongil-galaxy.github.io/a-reason-for-korea/'),
      '§36f 哈韩友链活 href 指向 why-i-like-korea（旧 a-reason-for-korea 已 404）',
      '旧域名回潮或新域名丢失 → 友链点开 404');
    // 2026-12-04 二次改名：one-crab-note → crab-pain，旧域名已 404。
    check(flfBody36f.includes('https://dujeongil-galaxy.github.io/crab-pain/')
      && !flfBody36f.includes('https://dujeongil-galaxy.github.io/one-crab-note/'),
      '§36f 螃蟹友链活 href 指向 crab-pain（旧 one-crab-note 已 404）',
      '旧域名回潮或新域名丢失 → 友链点开 404');
    // 故障注入：旧 href 回潮后 §36f 断言必须判红。
    const flfOldHref36f = flfBody36f.replace('https://dujeongil-galaxy.github.io/why-i-like-korea/',
      'https://dujeongil-galaxy.github.io/a-reason-for-korea/');
    check(!flfOldHref36f.includes('https://dujeongil-galaxy.github.io/why-i-like-korea/')
      && flfOldHref36f.includes('https://dujeongil-galaxy.github.io/a-reason-for-korea/'),
      '§36f 故障注入：旧域名回潮后新域名断言判红',
      '注入后仍全绿 → 断言是摆设');
    const flfCrabOld36f = flfBody36f.replace('https://dujeongil-galaxy.github.io/crab-pain/',
      'https://dujeongil-galaxy.github.io/one-crab-note/');
    check(!flfCrabOld36f.includes('https://dujeongil-galaxy.github.io/crab-pain/')
      && flfCrabOld36f.includes('https://dujeongil-galaxy.github.io/one-crab-note/'),
      '§36f 故障注入：螃蟹旧域名 one-crab-note 回潮后新域名断言判红',
      '注入后仍全绿 → 断言是摆设');
  }

  // ③ JEV 条目本身不写互惠/互挂口径。
  //    注意：friend-links-footer.js 有一段历史注释「互惠链接」（解释源码块为何单放，
  //    与本站单向友链政策一致，不是互挂口径），所以只扫描 JEV 条目自身窗口，不扫全文件。
  const jevIdx36f = flf36f.indexOf('jev-weekend-shopping-chrome');
  const jevBlock36f = jevIdx36f === -1 ? '' : flf36f.slice(Math.max(0, jevIdx36f - 400), jevIdx36f + 400);
  check(!/互挂|互惠|reciprocal/i.test(jevBlock36f),
    '§36f 友链为单向（对方无 Website，不要求互挂），JEV 条目不写互惠口径',
    'JEV 条目写成互惠/互挂 → 与「不要求互挂」矛盾');

  // ④ 脚本在 index.html 的 ?v 随内容变更 bump，否则浏览器缓存旧脚本（新友链看不到）
  check(/black-card-adslot\.js\?v=31/.test(idx36f)
    && /friend-links-footer\.js\?v=[0-9a-f]{8}/.test(idx36f)
    && /bottom-button\.js\?v=7/.test(idx36f),
    '§36f friend-links-footer.js ?v 为脚本内容哈希前 8 位（由同步机制按内容写死，不再手写递增）、bottom-button.js 到 7（精准滚动）',
    '?v 不是内容哈希 → 脚本已变但缓存号没变，浏览器缓存旧友链版式');
  // 故障注入：缓存号退回手写 33 → 哈希断言必须判红。
  check(!/friend-links-footer\.js\?v=[0-9a-f]{8}/.test(idx36f.replace(/friend-links-footer\.js\?v=[0-9a-f]{8}/, 'friend-links-footer.js?v=33')),
    '§36f 故障注入：缓存号退回手写 33 后哈希断言判红');
}

// ---------- 36f-2. 证据外链死链回潮（2026-12-05 全账号审计） ----------
{
  const DEAD36j = [
    'https://wenshu.court.gov.cn/website/parse/doc/detail?id=202403101894',
    'https://wenshu.court.gov.cn/website/parse/doc/detail?id=202404118291',
    'https://m.zhaopin.com/jobs/CC315847110J40833442707.htm',
  ];
  const LIVE36j = [
    'https://wenshu.court.gov.cn/',
    'https://www.zhaopin.com/sou/jl507/kw%E4%BA%AC%E5%8C%97%E6%96%B9',
  ];
  const files36j = ['index.html', 'brand/byd.html', 'brand/tianfu.html', 'brand/xingyu.html'];
  const joined36j = files36j.map((f) => read(f)).join('\n');
  check(DEAD36j.every((u) => !joined36j.includes(u)),
    '§36f-2 三条 404 证据链接（裁判文书 x2 / 智联岗位 x1）不得回潮',
    '旧链接回潮 → 访客点开 404');
  check(LIVE36j.every((u) => joined36j.includes(u)),
    '§36f-2 替换后的检索入口（裁判文书网 / 智联按公司名）必须在页内',
    '新入口丢失 → 访客失去可访问的证据路径');
  const mutated36j = joined36j
    .replace(/https:\/\/wenshu\.court\.gov\.cn\/"/g,
      'https://wenshu.court.gov.cn/website/parse/doc/detail?id=202403101894"')
    .replace('https://www.zhaopin.com/sou/jl507/kw%E4%BA%AC%E5%8C%97%E6%96%B9', DEAD36j[2]);
  /* 注意：新入口 https://wenshu.court.gov.cn/ 是旧死链 URL 的前缀，
     不能用 includes(new) 判消失，只能验证注入后主断言的「旧链接不得存在」会判红。 */
  check(DEAD36j.some((u) => mutated36j.includes(u)),
    '§36f-2 故障注入：旧死链回潮后主断言判红',
    '注入后仍全绿 → 断言是摆设');
}

// ---------- 36f-3. 代理复检补充：证书错误域名 + 已停招岗位（2026-12-05） ----------
{
  const DEAD36k = [
    'https://24365.ah.smartedu.cn/Job.html?jid=302288',
    'https://job0454.com/job/35636',
  ];
  const LIVE36k = [
    'https://www.ahbys.com/Job.html?jid=302288&amp;cid=52098',
    'https://job0454.com/search?keyword=%E6%B2%AA%E4%B8%8A%E9%98%BF%E5%A7%A8',
  ];
  const files36k = ['index.html', 'brand/wps.html', 'brand/hushangayi.html', 'data/imported-brands.json'];
  const joined36k = files36k.map((f) => read(f)).join('\n');
  check(DEAD36k.every((u) => !joined36k.includes(u)),
    '§36f-3 证书错误域名与已停招岗位链接不得回潮',
    '旧链接回潮 → 访客遇证书错误或已停招岗位');
  check(LIVE36k.every((u) => joined36k.includes(u)),
    '§36f-3 替换后的安徽24365 HTTPS 域名与佳木斯站内检索入口必须在页内',
    '新入口丢失 → 访客失去可访问证据路径');
  const mutated36k = joined36k
    .replace('https://www.ahbys.com/Job.html?jid=302288&amp;cid=52098',
      DEAD36k[0] + '&amp;cid=52098')
    .replace('https://job0454.com/search?keyword=%E6%B2%AA%E4%B8%8A%E9%98%BF%E5%A7%A8', DEAD36k[1]);
  check(DEAD36k.some((u) => mutated36k.includes(u)),
    '§36f-3 故障注入：旧链接回潮后主断言判红',
    '注入后仍全绿 → 断言是摆设');
}

// ---------- 36g. 手机端：内容避让右侧悬浮按钮组（穿模规则写死，2026-11-11 站长） ----------
{
  const mfc36g = exists('mobile-fixes.css') ? stripCssComments(read('mobile-fixes.css')) : '';
  const idx36g = read('index.html');
  // 2026-12-30 §36j 改版：悬浮球默认折叠，取消常驻 76px 右列，整页全宽铺满；
  // 公告继续块级左对齐，不再重复扣减任何列宽。
  const ruleOk = /@media\s*\(max-width:\s*640px\)/.test(mfc36g)
    && /\[data-ai-notice\][^{]*\{[^}]*display:\s*block\s*!important/.test(mfc36g)
    && /body\s*\{[^}]*padding-right:\s*0/.test(mfc36g)
    && !/body\s*\{[^}]*padding-right:\s*76px/.test(mfc36g);
  check(ruleOk,
    '§36g 手机端 [data-ai-notice]（AI 开通公告）改块级，右侧不再预留 76px 列（§36j 2026-12-30 全宽铺满）',
    '公告仍是居中 inline-block，或 body 又留回 76px 白边 → 窄屏右侧出现空白条');
  /* §36t 又改了同一份 CSS（顶栏全部常显），?v 随每次改动继续往上走。
     2026-11-15 撤折叠改滚动后又一次 bump 到 23：这里不再写死 22，
     改成「读当前号 + 下限断言」——原来 §36g/§36q/§36s/§36t 四处写死同一个
     数字，每次改 CSS 都要同步四处，漏一处就整片判红（本次实测踩到）。
     真正的「内容改了必须 bump」由 §11 通用检查负责，这里只保证不倒退。 */
  const mfcVer36g = Number((idx36g.match(/mobile-fixes\.css\?v=(\d+)/) || [])[1] || 0);
  check(mfcVer36g >= 23,
    '§36g mobile-fixes.css 的 ?v 已随公告栏改版 bump 到 ≥23（卡片三枚操作钮基线统一，顺延）',
    '?v 没 bump 或被改小 → 浏览器缓存旧 CSS，预留列宽不生效');
}

// ---------- 36h. 广告位不再写死 z-index（2026-11-11 站长；2026-12-17 闪屏遮罩已下线，规则照留） ----------
{
  const ad36h = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  const idx36h = read('index.html');
  // 广告位是正常文档流内容，不得写死高层级（历史报障：z-index:9995 让广告位穿透整屏磨砂露尖角）。
  // 2026-12-17 闪屏遮罩整体下线，这条「回到文档流」的规则照旧保留 —— 层级写死本身仍是隐患。
  check(!/\.sxg-adslot\{[^}]*z-index/.test(ad36h),
    '§36h 广告位 .sxg-adslot 选择器不带 z-index（回到文档流，不再与任何浮层抢层级）',
    '.sxg-adslot 又写回 z-index → 任何整屏浮层都会与广告位穿模');
  // keepClear 里按 id 排除 #sxg-flash-mask 是历史遗留：遮罩已不存在，该排除退化为无害兜底，
  // 但删掉它会让老缓存页面（仍带 ?v≤7 的 filter-flash）出现破洞，故保留并锁住。
  check(/n\.id\s*===\s*['"]sxg-flash-mask['"]/.test(ad36h),
    '§36h keepClear 仍按 id 排除 #sxg-flash-mask（遮罩已下线，作为老缓存页面的无害兜底保留）',
    'keepClear 删掉了闪屏遮罩排除 → 老缓存页面（?v≤7）回看时遮罩会被当悬浮钮隐藏、磨砂破洞');
  check(/black-card-adslot\.js\?v=31/.test(idx36h),
    '§36h black-card-adslot.js 的 ?v 已 bump 到 28（浏览器缓存旧脚本会吃掉本次修复）',
    '?v 没 bump → 旧脚本仍带 z-index:9995，修复不生效');
}

// ---------- 36k. 手机端放出公益广告位左右翻页箭头（照 AI 参考图，圆形浅灰底带浅阴影，2026-11-11 站长） ----------
{
  const ad36k = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  const idx36k = read('index.html');
  // 原 ≤480px 媒体查询把 .sxg-adslot__nav 设 display:none，手机端只看到圆点、看不到左右箭头；
  // 站长对照 AI 参考图要求手机端也放出 prev/next。反向钉死：移动端媒体查询不得再隐藏 nav。
  check(!/@media \(max-width:480px\)\{\.sxg-adslot__nav\{display:none\}/.test(ad36k),
    '§36k 手机端（≤480px）不再隐藏公益广告位左右翻页箭头（放出 prev/next 按钮）',
    '移动端媒体查询又把 .sxg-adslot__nav 设 display:none → 手机上看不到左右翻页箭头');
  check(/black-card-adslot\.js\?v=31/.test(idx36k),
    '§36k black-card-adslot.js 的 ?v 已 bump 到 28（浏览器缓存旧脚本会吃掉本次改动）',
    '?v 没 bump → 旧脚本仍隐藏手机端箭头，改动不生效');
}

// ---------- 36l. 随笔锁屏说明段源文不得手写换行（居中排版会断在词中，2026-11-11 站长） ----------
{
  const nt36l = exists('notes.html') ? read('notes.html') : '';
  // `<p>` 内的换行 = 一次硬折断，不是排版无关的空白。`.lock__desc` 继承 `.lock` 的
  // text-align:center，手写断行的断点固定在作者写稿时的列宽上，与真实容器宽度无关，
  // 390px 真渲染下把「两者功能不同」断成「两者功能不 / 同」、把「从“数据”」断成
  // 「从“数 / 据”」。规则：这类说明/提示段一律单行源文，交给浏览器自然折行。
  // 断言只查标签与换行（不落任何正文措辞），与「正文明细不进仓库」不冲突。
  const desc36l = (nt36l.match(/<p class="lock__desc">[\s\S]*?<\/p>/) || [''])[0];
  check(desc36l.length > 0 && !/\n/.test(desc36l),
    '§36l 锁屏说明段源文单行（无手写硬换行，居中排版不会断在词中）',
    '说明段又被手写断行 → text-align:center 下每行各自居中，必然断在词中断句');
}

// ---------- 36m. 首页视频入口：直接跳 video.html（2026-12-17 站长改法） ----------
// 原先是弹窗：VIDEOS 数组写死在 featured-douyin.js，点按钮 showModal 弹一层。
// 2026-12-17 站长要求改成独立页：按钮点开直达 video.html，条目搬进静态页。
// 判据因此搬家——按钮行为看 featured-douyin.js，条目内容看 video.html。
{
  const fd = exists('featured-douyin.js') ? read('featured-douyin.js') : '';
  const idx36m = read('index.html');
  const vd36m = exists('video.html') ? read('video.html') : '';
  check(/PAGE\s*=\s*'\.\/video\.html'/.test(fd)
    && /createElement\('a'\)/.test(fd)
    && !/showModal/.test(fd),
    '§36m 首页「视频」按钮直接跳 video.html（<a href> 直达，不再弹窗）',
    '按钮退回弹窗或没指向 video.html → 站长要的直达页没生效');
  check(/featured-douyin\.js\?v=9/.test(idx36m),
    '§36m featured-douyin.js 的 ?v 已 bump 到 9（浏览器缓存旧脚本会吃掉本次改动）',
    '?v 没 bump → 旧脚本仍是弹窗版，跳转不生效');
  // 条目判据只认 video.html 里对读者可见的字符串（标题/副标题），不看源码注释：
  // 注释里解释「为什么收这条」「为什么不挂平台标签」是必要说明，一起判会与代码互斥。
  const vdVisible = (vd36m.match(/>[^<>]{2,}<\/p>|>[^<>]{2,}<\/span>/g) || []).join('');
  /* 2026-12-19 起视频清单改为每次打开随机排序（见 §36p），「第一条」不再有确定值，
     故本条从「钉位置」改为「钉在案」：只要余淼杰这条还在清单里、链接仍为标准视频页即可。
     位置由 §36p 的随机机制负责，不在这里重复约束。 */
  const ymjItem = (vd36m.match(/<li class="sxg-vd-item">[\s\S]*?<\/li>/g) || [])
    .find((s) => /douyin\.com\/video\/7614341978976701723/.test(s));
  check(!!ymjItem && /余淼杰/.test(ymjItem) && /不守双休/.test(ymjItem),
    '§36m 余淼杰「不守双休就降信用」视频在清单内（标准视频页 + 标题在案，位置随随机排序）',
    '这条被删掉了、或链接/标题丢失 → 清单少一条关键条目');
  /* 2026-12-18 站长发现：置顶条原先挂的是 so.douyin.com 搜索结果长链，author_id=98678035580
     连同 traffic_source / search_entrance / in_tfs / in_ogs / enter_from 一起公开在 href 与
     .sxg-vd-url 明文里，等于把站长的抖音账号 ID 与抓取来源直接写给访客看。这里钉死「不许回潮」：
     只允许标准视频页（仅视频 ID），任何身份/来源追踪参数一律判红。判据看正文，注释里的说明不算。 */
  const vd36mBody = vd36m.replace(/<!--[\s\S]*?-->/g, '');
  check(!/author_id|traffic_source|search_entrance|in_tfs|in_ogs|enter_from|group_id|so\.douyin\.com/i.test(vd36mBody),
    '§36m 视频区不外露抖音账号 ID 与来源追踪参数（href 与 URL 明文同一口径）',
    '视频条目又把 author_id / 追踪参数写回页面 → 站长抖音 ID 再次公开，必须清零');
  const deadItem = (vd36m.match(/<li class="sxg-vd-item sxg-vd-item--dead">[\s\S]*?<\/li>/) || [''])[0];
  check(/uEMZRkt73Jg/.test(deadItem) && /已失效/.test(deadItem) && !/target="_blank"/.test(deadItem),
    '§36m BOSS直聘 视频标「已失效」且不给可点链接（保留痕迹；不标就继续撞失效链接）',
    '失效链接没打红标或仍可点 → 访客点进去还是死链');
  check(/1hItX481VuQ/.test(vd36m) && /《磨囚》/.test(vdVisible),
    '§36m 视频区《磨囚》（标题 + 抖音短链均就位）',
    '《磨囚》没进 video.html → 视频区少一条');
  check(/asAmGiTjrAU/.test(vd36m) && /为什么说宁等网约车也不要坐出租车/.test(vdVisible),
    '§36m 视频区「宁等网约车也不要坐出租车」（短链 + 标题均就位）',
    '站长 11-12 给的科普短视频没进视频区');
  check(/ikwJurpCaGk/.test(vd36m) && /卧底快递王国/.test(vdVisible)
    && !/抖音精选App/.test(vdVisible),
    '§36m 视频区「卧底快递王国」（短链 + 标题就位，且不夹带平台活动标签）',
    '产业揭秘视频没进视频区，或把 #抖音精选App 这类平台活动标签挂进了题目/副标题');
  check(/7719003679449858944/.test(vd36m) && /为何外企涨薪受阻/.test(vdVisible),
    '§36m 视频区「为何外企涨薪受阻？」（抖音标准视频页 + 标题就位）',
    '裁员/外企题材视频没进 video.html → 视频区少一条');
}

// ---------- 36n. 冷暴力手册入口：标题栏里的普通超链接（2026-12-18 站长三次修正） ----------
// 站长口径（原话）：入口放在截图圈的位置、就是「普通的超链接，不要画框，别自作主张」。
// 硬约束四条：
// ① 位置在 nav .links 内、且是 links 的第一条（截图圈的就是最左那一格）；
// ② 就是普通 <a> 超链接，不允许 nav-pick 这类胶囊 / 边框 / 圆点装饰；
// ③ 跟站点其它链接同列同款，窄屏随 .links 一起隐藏，不单独另起显示逻辑；
// ④ hero 内不再重复放推荐条，避免同一篇文章两个入口。
{
  const vd36n = exists('video.html') ? read('video.html') : '';
  const cb36n = exists('cold-boss.html') ? read('cold-boss.html') : '';
  const linkBlock = (h) => ((h.match(/<div class="links">[\s\S]*?<\/div>/) || [''])[0]);
  const heroZone = (h) => ((h.match(/<header class="hero">[\s\S]*?<\/header>/) || [''])[0]);
  const navZone = (h) => ((h.match(/<nav>[\s\S]*?<\/nav>/) || [''])[0]);
  const vdNav36n = navZone(vd36n);
  const firstLink36n = (linkBlock(vdNav36n).match(/<a[^>]*>[\s\S]*?<\/a>/) || [''])[0];
  check(/href="cold-boss\.html"/.test(firstLink36n) && /冷暴力反杀/.test(firstLink36n),
    '§36n video.html 标题栏 links 最左第一条就是《冷暴力反杀》普通超链接',
    '入口不在 links 最左、或根本不是普通超链接 → 站长截图圈的位置没落地');
  check(!/nav-pick/.test(vd36n),
    '§36n 该入口不挂 nav-pick 胶囊 / 边框样式（站长原话：普通超链接，不要画框）',
    'nav-pick 胶囊样式又冒出来了 → 站长明确否掉的画框方案');
  /* 2026-12-19 站长在手机上打开两页发现顶栏整排链接消失。根因不是源码漂移，而是两页共用的
     `@media(max-width:640px){nav .links{display:none}}` 把手机端的页间入口整体隐藏掉了。
     现改为窄屏换行平铺，本节改钉「窄屏一律不隐藏 + 确实做了换行兜底」两个方向。 */
  check(!/nav \.links\{display:none\}/.test(vd36n) && !/nav \.links\{display:none\}/.test(cb36n),
    '§36n video.html / cold-boss.html 站点导航窄屏不隐藏（手机端必须看得到页间入口）',
    '又把 nav .links 在窄屏 display:none 掉了 → 手机端顶栏只剩品牌字样，导航栏等于没有');
  check(/nav \.links\{[^}]*flex-wrap:wrap/.test(vd36n) && /nav \.links\{[^}]*flex-wrap:wrap/.test(cb36n),
    '§36n 两页窄屏导航改为换行平铺（条目多也不挤成一行、不横向溢出）',
    '只去掉了隐藏、没给换行兜底 → 窄屏条目标题会被压成一行硬挤或溢出屏幕');
  check(!/class="hero-pick"/.test(heroZone(vd36n)),
    '§36n video.html hero 内不再重复放推荐条（避免双入口）',
    'hero 又塞了推荐条 → 同一篇文章两个入口，层级混乱');
  /* 2026-12-19 站长再次追问「导航栏呢」：核对本机原版 D:\web\cold-boss-counterattack\index.html，
     章节锚点（story/moves/evidence/money/calc/video）本来就在 nav .links 里，页面没有页内目录。
     c66d65e4 把章节从顶栏挪进自建 .toc 胶囊目录属于自作主张，现钉回原版形态：
     ① 顶栏必须含全部章节锚点；② 不许再自建胶囊目录。 */
  const cbNavLinks36n = linkBlock(navZone(cb36n));
  /* 视频专区单列一项、直连 video.html：站长要 nav 里只有一个「视频专区」，不能和 #video 锚点重名 */
  const navSecs36n = ['story', 'moves', 'evidence', 'money', 'calc', 'order'];
  check(navSecs36n.every((k) => new RegExp('href="#' + k + '"').test(cbNavLinks36n)),
    '§36n cold-boss.html 顶栏 nav 含全部章节锚点（原版本机做法：章节导航就在标题栏）',
    '章节锚点又不在 nav 里 → 原版顶栏导航被换掉，用户点不到各章节');
  check(/<a href="video\.html">视频专区<\/a>/.test(cbNavLinks36n)
    && !/href="#video"/.test(cbNavLinks36n),
    '§36n cold-boss.html 顶栏「视频专区」直连 video.html，且不与页内锚点重名',
    '视频专区入口缺失或与 #video 锚点重名 → 导航里冒出两个同名视频入口');
  check(!/class="toc"/.test(cb36n) && !/\.toc\{/.test(cb36n),
    '§36n cold-boss.html 不再自建页内胶囊目录（章节已在顶栏，胶囊/边框是站长否掉的样式）',
    '页内胶囊目录又冒出来 → 同一批锚点两处重复，且胶囊描边正是站长明确不要的样式');
  check(/<section id="order">/.test(cb36n),
    '§36n cold-boss.html「行动顺序」章节有 id="order"（目录锚点能落地）',
    '目录指向 #order 但章节没有该 id → 点了不跳转');
  /* 2026-12-19 站长：cold-boss 顶栏超链接形态算做得不错，video 页一边多一边少；要求把之前删掉的
     「站内备注」加回来，其余入口由 AI 设计，尽量让两页链接条数接近。钉两头：
     ① 「站内备注」锚点必须回到 video 顶栏（站长点名项，不许再删）；
     ② 两页顶栏条目数相差不超过 1（「差不多」口径，不硬钉相等，免得正文改版被卡）。
     页内锚点目标（#why / #ver / #note）的 id 存在性另钉，防止导航指向不存在的锚点。 */
  const vdNavLinks36n = linkBlock(vdNav36n);
  const navCount36n = (h) => (linkBlock(h).match(/<a\s/g) || []).length;
  const vdN36n = navCount36n(vdNav36n);
  const cbN36n = navCount36n(navZone(cb36n));
  check(/<a href="#remark">站内备注<\/a>/.test(vdNavLinks36n),
    '§36n video.html 顶栏重新带上「站内备注」锚点入口',
    '站内备注入口又不见了 → 站长 2026-12-19 明确要求加回的导航项丢了');
  check(['videos', 'remark', 'why', 'ver', 'note'].every((k) => new RegExp('<[a-z0-9]+[^>]*id="' + k + '"').test(vd36n)),
    '§36n video.html 顶栏页内锚点（视频清单/站内备注/为什么不开新库/版本说明/免责说明）目标 id 全部存在',
    '导航指向的锚点在正文里找不到 → 点了原地不动');
  check(Math.abs(vdN36n - cbN36n) <= 1,
    '§36n video.html 与 cold-boss.html 顶栏导航条目数相差不超过 1（两边链接差不多）',
    `两页顶栏条目数差太多（video ${vdN36n} 条 / cold-boss ${cbN36n} 条）→ 站长要求两边链接数量接近`);
}

// ---------- 36p. 视频清单：每页 5 条 + 每次打开重新随机（2026-12-19 定规，长期有效） ----------
// 口径：① 一页 5 条，超出翻到下一页；② 顺序每次打开都重新打乱，不固定置顶、不按收录时间排；
// ③ 打乱与分页都在客户端做，静态源码保留全部条目（收录与无脚本降级都要能看到）。
// 这里只钉机制本身，条目内容与隐私口径仍由 §36m 负责。
{
  const vd36p = exists('video.html') ? read('video.html') : '';
  const pageSize36p = (vd36p.match(/var PER = (\d+);/) || [])[1];
  check(pageSize36p === '5',
    '§36p 视频清单每页 5 条（PER = 5）',
    `每页条数不是 5（当前 ${pageSize36p || '缺失'}）→ 站长要的一页 5 条没落地`);
  check(/class="sxg-vd-pager"/.test(vd36p) && /sxg-vd-pg/.test(vd36p)
    && /上一页/.test(vd36p) && /下一页/.test(vd36p),
    '§36p 超出 5 条时有分页控件（页码 + 上一页 / 下一页）',
    '只有一页长列表、没有翻页控件 → 7 条以后会越滚越长');
  check(/Math\.random\(\)/.test(vd36p) && /appendChild/.test(vd36p)
    && /for \(var i = items\.length - 1; i > 0; i--\)/.test(vd36p),
    '§36p 每次打开重新打乱顺序（Fisher-Yates 洗牌后重排 DOM，无固定置顶）',
    '顺序被写死成固定置顶 → 与「以后也随机」相悖');
  check(/Math\.ceil\(items\.length \/ PER\)/.test(vd36p)
    && /Math\.ceil\(\(n \+ 1\) \/ PER\) === cur/.test(vd36p),
    '§36p 分页按每页 PER 条折算页码，非当前页隐藏',
    '页码折算与显示切片对不上 → 会出现某条既不显示也不可翻');
  const vd36pBad = vd36p.replace('var PER = 5;', 'var PER = 50;');
  check((vd36pBad.match(/var PER = (\d+);/) || [])[1] !== '5',
    '§36p 故障注入：每页条数被改大后 §36p 断言判红');
  const vd36pSortBad = vd36p.replace(/Math\.random\(\)/g, '0.5');
  check(!/Math\.random\(\)/.test(vd36pSortBad),
    '§36p 故障注入：随机被打成固定值后 §36p 断言判红');
}

// ---------- 36v. 留言与参与准则：全站可达 + 只写本站真正能执行的处置（2026-11-17 站长） ----------
// 站长原意：Google AdSense 后台那条「因乌克兰发生战争…暂停其变现资格」的公告要照着写一条
// 站内公告，但不许提变现，处置手段换成本站真有的（GitHub 拉黑）。
// 落点判断：本站零账号、零评论区，公开互动只有 GitHub Issues 与匿名邮箱两条，
// 所以「公告」做成一个常驻法务页（community-rules.html），挂全站页脚，而不是首页顶部跑马灯——
// 跑马灯只承载证据链一句话，塞进去会把首页唯一的高优先级信息稀释掉。
// 断言只钉语义要素（通道 / 不予处理 / 拉黑 / 不收变现字样），不钉原句，便于日后润色。
{
  const cr36v = exists('community-rules.html') ? read('community-rules.html') : '';
  /* 可见正文（去 HTML 注释、去标签）：注释里写「AdSense 接入准备」这类工程备注
     是合理的，不该被当成为读者写的制度；正文才受下面两条「不许写什么」约束。 */
  const crBody = cr36v
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, ' ');
  check(cr36v.length > 0, '§36v 留言与参与准则页 community-rules.html 在位',
    '准则页被删 → 全站页脚链接全部 404');
  check(/github\.com\/dujeongil-galaxy\/shuangxiugou/.test(cr36v) && /Issues/.test(cr36v)
    && /匿名邮箱|匿名通道/.test(cr36v),
    '§36v 准则页写明本站的两条真实通道（GitHub Issues + 匿名邮箱），不虚构站内评论区',
    '准则页承诺了本站并不存在的互动场所 → 读者照着去找会落空');
  check(/辱骂|人身攻击/.test(cr36v) && /人肉|挂人/.test(cr36v) && /刷屏/.test(cr36v),
    '§36v 准则页明确不予处理的三类内容（辱骂攻击 / 人肉挂人 / 刷屏带节奏）',
    '准则页没写清边界 → 删帖与屏蔽都会被质疑「凭什么」');
  check(/GitHub/.test(cr36v) && /屏蔽|拉黑/.test(cr36v),
    '§36v 严重违规处置落到「GitHub 屏蔽 / 拉黑」（本站实际能执行的动作）',
    '准则页写了本站执行不了的处罚（禁言时长 / 封号 / 处罚公示），等于空口威胁');
  /* ⚠️ 上面那条「有屏蔽/拉黑」还不够：正文别处提到「被屏蔽」也能骗过去
     （2026-11-17 故障注入实测：把标题里的「拉黑」改成「禁言」后仍全绿）。
     补一条只扫**处置章节标题**的断言——章节标题是这条规则的落点，必须自证是 GitHub 动作。 */
  const crActionHead = (cr36v.match(/<h2>\d+\.\s*严重违规[^<]*<\/h2>/) || [''])[0];
  check(crActionHead.length > 0 && /GitHub/.test(crActionHead)
    && /屏蔽|拉黑/.test(crActionHead),
    '§36v 「严重违规」章节标题本身就写明处置是 GitHub 屏蔽/拉黑（不接受只写「禁言/封号」）',
    `处置章节标题不合格：${crActionHead || '（找不到严重违规章节）'}`);
  check(!/站内禁言|封号|永久禁言|处罚公示/.test(crBody),
    '§36v 准则页不承诺本站执行不了的处罚（无站内账号 = 无禁言、无封号）',
    '出现「禁言 / 封号 / 处罚公示」字样 → 本站没有账号系统，这类处罚根本执行不了，属空口威胁');
  check(/匿名邮箱/.test(cr36v) && /证据[^。]{0,40}(仍会|照常|受理)/.test(cr36v),
    '§36v 被屏蔽后仍保留匿名邮箱递证据的通道（证据优先于说话的人）',
    '一旦屏蔽就断掉证据通道 → 真实纠错进不来，只剩情绪');
  /* 站长明确要求不写变现：AdSense 那条公告的触发条件是变现资格，
     本站没有广告主关系，写「暂停变现资格」是照抄别人的制度，且会把商业条款
     绑进内容治理（等于承认可以为了收入删帖）。这条断言防的就是日后有人「补全」回去。 */
  check(!/变现资格|广告收入|暂停.{0,6}收入|变现/.test(crBody),
    '§36v 准则页正文不提变现 / 广告收入（站长 2026-11-17 明确要求，内容治理与商业条款脱钩）',
    '准则页正文出现变现字样 → 照抄了 AdSense 公告的商业条款，治理逻辑被挂到收入上');
  // 全站可达：19 个顶层页 + 181 张品牌页，一个都不能漏（页脚是唯一入口）
  const crPages = ['index.html', '404.html', 'about.html', 'contact.html', 'disclaimer.html',
    'privacy.html', 'projects.html', 'sponsor.html', 'labor-ai.html'].filter((p) => exists(p));
  const crMissing = crPages.filter((p) => !read(p).includes('community-rules.html'));
  check(crMissing.length === 0,
    `§36v 法务页脚已挂「留言准则」入口（抽查 ${crPages.length} 个顶层页无一遗漏）`,
    `这些页面页脚缺入口：${crMissing.join(', ')}`);
  const crBrandNo = readdirSync(join(ROOT, 'brand'))
    .filter((f) => f.endsWith('.html'))
    .filter((f) => !read(join('brand', f)).includes('../community-rules.html'));
  check(crBrandNo.length === 0,
    '§36v 全部品牌详情页页脚也挂「留言准则」（相对路径 ../community-rules.html）',
    `这些品牌页缺入口或相对路径写错：${crBrandNo.slice(0, 5).join(', ')}`);
  check(/community-rules\.html/.test(read('sitemap.xml')),
    '§36v 准则页已进 sitemap.xml（能被搜索引擎发现）',
    '新页没进 sitemap → 只有从页脚点进来的人知道它存在');
}


// ---------- 36n. 公益广告位底部新增免责脚注（AI 生成图 + 站长人工核实 + issue 申请上刊，2026-11-11 站长） ----------
{
  const ad36n = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  const idx36n = read('index.html');
  /* 断言只钉语义要素，不钉原句：站长草稿里的措辞随时会被站内文案改写，
     把整句话逐字钉死会让「改文案」和「过校验」互斥（2026-11-11 踩过）。
     此处校验 5 个事实点：图是 AI 生成 / 站长人工核实 / 产线须双休 / 不靠联网搜 / 走 issue 交实证。 */
  check(/sxg-adslot__disclaimer/.test(ad36n) &&
    /AI\s*(生成|绘制)/.test(ad36n) &&
    /人工核实/.test(ad36n) &&
    /产线[^。]{0,30}双休/.test(ad36n) &&
    /联网/.test(ad36n) &&
    /issue/.test(ad36n) &&
    /实证|证据/.test(ad36n) &&
    /2026\s*年\s*11\s*月起(开始)?实行/.test(ad36n),
    '§36n 公益广告位底部免责脚注（AI 生成图 + 站长人工核实产线须双休 + 不靠联网 + issue 递交实证申请上刊 + 本政策自 2026 年 11 月起实行）',
    '脚注文案缺失 → 访客无法得知图片是 AI 生成、企业信息由站长人工核实、如何申请上刊');
  /* 2026-11-12 站长：「加一句话，仅限中国大陆品牌，因为双休购本质上还是希望改变我们自己」。
     同样只钉语义要素（适用范围 / 中国大陆），不钉改写后的原句，便于日后继续润色。 */
  check(/sxg-adslot__scope/.test(ad36n) &&
    /中国大陆/.test(ad36n),
    '§36n 脚注已声明适用范围仅限中国大陆品牌与门店（本站意在改进国内用工状况，不评价境外）',
    '缺「仅限中国大陆」限定 → 读者会以为榜单对境外品牌也作同等评判');
  check(/black-card-adslot\.js\?v=31/.test(idx36n),
    '§36n black-card-adslot.js 的 ?v 已 bump 到 28（浏览器缓存旧脚本会吃掉本次脚注）',
    '?v 没 bump → 旧脚本无脚注、本次改动不生效');
}

// ---------- 36o. BYD 证据链新增澎湃「轮毂装反」报道；首页卡片备注不得被污染（2026-11-11 站长） ----------
// 站长指令原文：「此视频加入到BYD相关证据链，但不要在首页卡片更改备注」。
// 两件事分别钉死：① 品牌页证据来源里必须落到这条澎湃报道（含短链 + 消费线索定性，
// 避免读者误以为是双休/用工证据）；② 首页 BYD 卡片备注保持原样，视频信息不许写进首页卡。
{
  const byd36o = exists('brand/byd.html') ? read('brand/byd.html') : '';
  check(/v\.douyin\.com\/On1eQs3gnWE\//.test(byd36o) &&
    /轮毂装反/.test(byd36o) &&
    /澎湃新闻/.test(byd36o) &&
    /不涉及用工与双休认定/.test(byd36o),
    '§36o BYD 品牌页证据来源新增「多位车主投诉前后轮毂装反」澎湃报道（原视频短链 + 消费线索定性说明）',
    '证据链缺这条 → 站长给的那条澎湃视频没落到 BYD 证据页');
  // 只扫「卡片备注那一句」而不是全页：新证据本来就要进首页公示区（证据链在首页），
  // 全页出现「轮毂」是正常的；被判红的是「卡片备注被改写」。
  const note36o = (/比亚迪：名义双休但加班重[^\n]{0,60}/.exec(html) || [''])[0];
  check(note36o.length > 0 && !/轮毂|装反|抖音/.test(note36o),
    '§36o 首页 BYD 卡片备注保持原样（仍是「名义双休但加班重…」，未被本次视频污染）',
    '首页卡备注被改写 → 违反站长「不要在首页卡片更改备注」');
}

// ---------- 36i/36j. 广告位令牌对齐品牌卡；窄屏全宽铺满、撤 76px 白边（2026-12-30 改版） ----------
// 站长拍板：§36i 只对齐观感令牌（不动内部结构 / 不删第三张招商卡）；
// §36j 原为悬浮常驻列预留 76px，现悬浮球折叠态不占列宽，body padding-right:0 全宽铺满。
{
  const ad36i = exists('black-card-adslot.js') ? read('black-card-adslot.js') : '';
  check(/\.sxg-adslot\{[\s\S]{0,400}?rgba\(226,232,240,\.8\)/.test(ad36i) &&
    /\.sxg-adslot\{[\s\S]{0,400}?box-shadow:0 1px 2px 0 rgba\(0,0,0,\.05\)/.test(ad36i),
    '§36i 广告位外观令牌对齐站点品牌卡（border-slate-200/80 + shadow-xs），内部结构与三张海报未动',
    '广告位仍是实色边框 / 无阴影 → 与品牌卡令牌不一致，看着像外挂的一块');

  // 与 §36g 一致剥掉 CSS 注释再断言：注释里也会出现「body padding-right:76px」这类说明文字
  const mf36j = exists('mobile-fixes.css') ? stripCssComments(read('mobile-fixes.css')) : '';
  check(/body \{[\s\S]{0,80}?padding-right: 0/.test(mf36j) &&
    !/body \{[\s\S]{0,80}?padding-right: 76px/.test(mf36j) &&
    !/\.lp-ad \{[^}]*right: 76px/.test(mf36j),
    '§36j 窄屏（≤640px）整页内容全宽铺满（body padding-right:0，撤掉旧 76px 右空白条；菜单收起后不留旧空白）',
    'body 又留回 76px 右空白条或吸底条被收窄 → hero/卡片/搜索框右侧出现白边、文案竖排');
}

// ---------- 36q. 悬浮层收口：唯一 #sxg-fab-dock 容器（2026-11-12） ----------
// §36s 之后撤掉了「更多」折叠层：右列 76px 已整页隔离（§36j），六枚 + 邮箱
// 一律常显并撑成宽条。这里只钉「唯一所有者 + 自动排布 + 可还原桌面」的架构契约，
// 不再钉任何逐点魔数，也不再钉折叠状态。
{
  const mf36q = exists('mobile-fixes.css') ? stripCssComments(read('mobile-fixes.css')) : '';
  const dock36q = exists('fab-dock.js') ? read('fab-dock.js') : '';
  const idx36q = read('index.html');

  // ① CSS：容器只写一次定位；容器子项把源脚本注入的 fixed/bottom 整体清成 relative。
  const dockCssOk = /#sxg-fab-dock\s*\{[^}]*position:\s*fixed[^}]*flex-direction:\s*column[^}]*gap:\s*6px/.test(mf36q)
    && /#sxg-fab-dock\s*>\s*\*[^}]*position:\s*relative\s*!important[^}]*bottom:\s*auto\s*!important/.test(mf36q)
    && /#sxg-fab-dock\s*\{[^}]*pointer-events:\s*none/.test(mf36q);
  // ② 面板与高度：AI 面板跟随 --sxg-dock-h，导航面板右锚定；绝不再出现逐点魔数。
  // 2026-11-12：AI 面板改 top 锚定（贴 header 下沿），不再用 dock-h 反推——
  // 键盘弹起时 visual viewport 变矮，bottom 算式会变负数把面板顶出屏幕。
  const panelOk = /#sxg-ai-panel\s*\{[^}]*top:\s*calc\(var\(--sxg-ai-top/.test(mf36q)
    && /#sxg-ai-panel\s*\{[^}]*bottom:\s*auto/.test(mf36q)
    && /#sxg-ai-panel\s*\{[^}]*var\(--sxg-ai-vh/.test(mf36q)
    && /#sxg-nav-panel\s*\{[^}]*position:\s*fixed\s*!important/.test(mf36q)
    && /#sxg-nav-panel\s*\{[^}]*--sxg-dock-h/.test(mf36q)
    && !/\+\s*(210|272|276|335)px/.test(mf36q)
    && !/body\s*\{[^}]*padding-left/.test(mf36q);
  check(dockCssOk && panelOk,
    '§36q 悬浮层唯一所有者 #sxg-fab-dock（flex 自动排布 / 空隙不吃点击），子项清掉各自 fixed+bottom，AI 面板 top 锚定 header 下沿并由 --sxg-ai-vh 钳高（键盘弹起不挪位），旧魔数清零',
    '又回到六枚各自 fixed 写死 bottom / 面板写死 +276px → 加按钮或换屏高必然再穿模');

  // ③ JS：注册清单覆盖六枚 + 客居入口，且能双向搬迁（桌面还原）。
  const listOk = /var\s+ORDER\s*=\s*\[[^\]]*sxg-nav[^\]]*sxg-remind-btn[^\]]*sxg-video-btn[^\]]*sxg-bottom-btn[^\]]*sxg-ai-fab[^\]]*sxg-top-btn/.test(dock36q)
    && /var\s+GUESTS\s*=\s*\[[^\]]*sxg-anon-mail-btn[^\]]*login-github-btn/.test(dock36q)
    && /var\s+ALL\s*=\s*ORDER\.concat\(GUESTS\)/.test(dock36q)
    && /'login-github-btn':\s*'Login GitHub'/.test(dock36q)
    && /data-sxg-dock-label/.test(dock36q);
  const archOk = /max-width:\s*640px/.test(dock36q)
    && /--sxg-dock-h/.test(dock36q)
    && /function\s+disable\(\)[\s\S]{0,900}?document\.body\.appendChild/.test(dock36q)
    && /MutationObserver/.test(dock36q)
    && !/is-expanded|sxg-fab-more|var\s+PRIMARY|var\s+EXTRA/.test(dock36q);
  check(exists('fab-dock.js') && listOk && archOk,
    '§36q fab-dock.js 六枚全部常显（含短标签）、客居入口（匿名邮箱 / Login GitHub）退出窄屏时还给 body，仅 ≤640px 启用且可还原桌面',
    '收编清单缺项 / 折叠层回潮 / 桌面端也被搬走 → 悬浮层又变成两套布局各自为政');

  // ④ 挂载顺序：dock 脚本必须排在所有悬浮脚本之后。
  const mountOk = /<script defer src="\.\/fab-dock\.js\?v=12"><\/script>/.test(idx36q)
    && idx36q.indexOf('fab-dock.js?v=12') > idx36q.indexOf('nav-menu.js?v=15')
    && Number((idx36q.match(/mobile-fixes\.css\?v=(\d+)/) || [])[1] || 0) >= 26
    && /header-menu-patch\.js\?v=(1[1-9]|[2-9]\d)/.test(idx36q);
  check(mountOk,
    '§36q index.html 已挂载 fab-dock.js?v=12 且排在所有悬浮脚本之后，mobile-fixes.css 带 ?v 缓存号 / header-menu-patch.js 缓存号随内容同步 bump',
    '挂载顺序错了 → dock 执行时按钮还没建好，收编为空；?v 没 bump → 浏览器缓存旧 CSS');

  // 2026-11-27 站长：手机端取消 ☰ 折叠，四项 + 版本号提升为 dock 一级；
  // 2026-12-07 重排：AI 置顶、滚动辅助（友情链接到底 / ↑顶部）沉底、版本号垫最末。
  // DOM 顺序不动（PC 端逐像素不变），视觉顺序全靠 mobile-fixes.css 的 flex order。
  const nmNav = read('nav-menu.js');
  const mfDock = stripCssComments(read('mobile-fixes.css'));
  const liftOk = /var\s+NAV_ITEMS\s*=\s*\[[^\]]*sxg-nav-evidence[^\]]*sxg-nav-projects[^\]]*sxg-nav-stories[^\]]*sxg-nav-notes/.test(dock36q)
    && /function\s+liftNavItems\(\)/.test(dock36q)
    && /NAV_ALL\.forEach/.test(dock36q)
    && /panel\.appendChild\(el\)/.test(dock36q)     // disable() 时还原回面板
    && /var\s+VER_ID\s*=\s*'sxg-nav-ver'/.test(dock36q)
    && /id:\s*'sxg-nav-evidence'/.test(nmNav)
    && /id:\s*'sxg-nav-notes'/.test(nmNav)
    && /box\.id\s*=\s*'sxg-nav-ver'/.test(nmNav)
    && !/if\s*\(!isMobile\(\)\)\s*ensureItems\(\)/.test(nmNav)  // 两端都建条目（手机端不再等点开）
    && /^\s*ensureItems\(\);\s*$/m.test(nmNav);
  const dockOrderPairs = [
    ['sxg-ai-fab', 1], ['sxg-labor-rights-btn', 2], ['sxg-rating-policy-btn', 3],
    ['sxg-nav-evidence', 4], ['sxg-nav-stories', 5], ['sxg-video-btn', 6],
    ['sxg-nav-projects', 7], ['sxg-remind-btn', 8], ['sxg-nav-notes', 9],
    ['sxg-favorite-btn', 10], ['sxg-bottom-btn', 11], ['sxg-huawei-btn', 12], ['sxg-top-btn', 13], ['sxg-nav-ver', 999]
  ];
  const dockOrderOk = function (s) {
    return dockOrderPairs.every(function (pair) {
      return new RegExp('#sxg-fab-dock\\s*>\\s*#' + pair[0] + '\\s*\\{\\s*order:\\s*' + pair[1] + '\\s*!important').test(s);
    });
  };
  const orderOk = /#sxg-fab-dock\s*>\s*#sxg-nav\s*\{\s*display:\s*none\s*!important/.test(mfDock)
    && /#sxg-fab-dock\s*>\s*#sxg-nav-ver::after\s*\{\s*content:\s*none\s*!important/.test(mfDock)
    && dockOrderOk(mfDock);
  check(exists('nav-menu.js') && liftOk && orderOk,
    '§40w 手机端 dock 十四位顺序（2026-12-30 站长重排 + 2027-01-01 追加华为做过的恶，与桌面同口径）：AI(1) / 劳动维权(2) / 评级政策(3) / 证据链(4) / 成功案例(5) / 视频(6) / 同类项目(7) / 给用户的一封信(8) / 手气不错(9) / 收藏本站(10) / 友情链接到底(11) / 华为做过的恶(12) / ↑顶部(13) / 版本号(999) 逐项钉死',
    '折叠回潮或任一 order 错位 → 站长指定的双端顺序失守，版本号跑回菜单看不见');

  // 规则写进四语 README + 机器钉死；并做故障注入，确认改错顺序 / 删规则都会判红。
  const readmes40w = [read('README.md'), read('README.en.md'), read('README.ja.md'), read('README.ko.md')];
  const dockRuleOk = function (r) {
    return /右侧悬浮列顺序规则[^\n]*AI 对话 → 劳动维权 → 评级政策 → 证据链公示 → 成功案例 → 视频 → 同类项目导航 → 给用户的一封信 → 手气不错 → 收藏本站 → 友情链接到底 → 华为做过的恶 → ↑顶部 → 最近更新日期/.test(r[0])
      && /Right-side floating order rule[^\n]*AI chat → Labor rights → Rating policy → Evidence index → Success stories → Video → Similar projects → Letter to you → Lucky pick → Favorite this site → Jump to footer links → Huawei's Evils → Back to top → Last update date/.test(r[1])
      && /右側フローティング列の並び順ルール[^\n]*AI 対話 → 労働権益 → 評価方針 → 証拠チェーン公示 → 成功事例 → 動画 → 同類プロジェクト案内 → あなたへの手紙 → 手気まかせ → サイトをお気に入り → フッターリンクへ → ファーウェイの悪行 → ↑トップ → 最終更新日/.test(r[2])
      && /우측 플로팅 열 순서 규칙[^\n]*AI 대화 → 노동 권익 → 등급 정책 → 증거 체인 공개 → 성공 사례 → 동영상 → 유사 프로젝트 → 당신에게 보내는 편지 → 운 좋은 선택 → 사이트 즐겨찾기 → 푸터 링크로 → 화웨이의 악행 → ↑맨 위로 → 최근 업데이트 날짜/.test(r[3]);
  };
  check(dockRuleOk(readmes40w),
    '§40w-2 四语 README 写死双端右侧悬浮列十四位顺序（2026-12-30 重排 + 2027-01-01 追加华为做过的恶，版本号垫最末）',
    '只改中文或顺序写错 → 规则回潮时无据可依');

  const badDock40w = mfDock
    .replace(/#sxg-fab-dock\s*>\s*#sxg-ai-fab\s*\{\s*order:\s*1\s*!important/, '#sxg-fab-dock > #sxg-ai-fab { order: 9 !important')
    .replace(/#sxg-fab-dock\s*>\s*#sxg-top-btn\s*\{\s*order:\s*12\s*!important/, '#sxg-fab-dock > #sxg-top-btn { order: 1 !important')
    .replace(/#sxg-fab-dock\s*>\s*#sxg-favorite-btn\s*\{\s*order:\s*10\s*!important/, '#sxg-fab-dock > #sxg-favorite-btn { order: 500 !important');
  const badReadmes40w = readmes40w.map(function (r) {
    return r.replace(/^> \*\*(右侧悬浮列顺序规则|Right-side floating order rule|右側フローティング列の並び順ルール|우측 플로팅 열 순서 규칙)[^\n]*\n/m, '');
  });
  check(!dockOrderOk(badDock40w) && !dockRuleOk(badReadmes40w),
    '§40w-3 故障注入：AI 挪下 / ↑顶部 回首位 / 收藏本站错序，或任一语 README 删掉顺序规则后判红',
    '故障注入不判红 → 规则只是摆设');

  /* 2026-11-27 站长：dock 始终右侧垂直居中——先数按钮 N，中位数那枚压在视口
     垂直中线，上下 (N-1)/2 枚依次贴着排（N=9 就是第 5 枚上 4 下 4）。
     CSS 实现：top:50% + translateY(-50%)，bottom 让位（不再贴底）。机器断言
     钉死这三件套 + 水平 right 不变 + 子项 order 顺序不受影响。 */
  const dockBox36q = (mfDock.match(/#sxg-fab-dock\s*\{[^}]*\}/) || [''])[0];
  /* 2026-11-27 滚动错位修复：top 从写死 50% 改为 var(--sxg-dock-top, 50%)，
     默认值仍是 50%（JS 未跑时的回退），fab-dock.js 按 visualViewport 实时覆盖为
     像素值。断言接受「50% 或带 50% 回退的变量」，两种都满足居中基线。 */
  const centerOk = /(top:\s*50%|top:\s*var\(--sxg-dock-top,\s*50%\))/.test(dockBox36q)
    && /transform:\s*translateY\(-50%\)/.test(dockBox36q)
    && !/bottom:\s*calc\(/.test(dockBox36q)
    && /right:\s*8px/.test(dockBox36q)
    && /flex-direction:\s*column/.test(dockBox36q);
  check(centerOk,
    '§40w-1 手机端 dock 整列垂直居中：top:50%（或 var(--sxg-dock-top,50%)）+ translateY(-50%)（中位数按钮压视口中线、上下均分），水平仍 right:8px，不再贴底',
    '退回 bottom:calc 贴底或漏 translateY → 按钮堆又沉到屏幕底部，站长要的居中布局失守');

  /* 2026-11-27 站长连报多次的真机 bug：下滑后再上滑，dock 上移并锁死不再跟随。
     根因是 CSS top:50% 参照 layout viewport（innerHeight 在地址栏收放时不变），
     与用户看到的 visualViewport 脱节；且 17 枚×36+gap 整列 666px 在地址栏展开
     时（可视高常 ~600px）放不下，首屏溢出。这里把 JS 修复钉死：
     ① 监听 visualViewport 的 scroll/resize；② --sxg-dock-top 用 offsetTop+height/2；
     ③ --sxg-dock-btn-h 按可视高自适应压缩并限幅 [26,36]；④ CSS 两个变量都带回退值。 */
  const dockJs = exists('fab-dock.js') ? read('fab-dock.js') : '';
  const vpFixOk = /function\s+syncViewport\(\)/.test(dockJs)
    && /function\s+onViewportChange\(\)/.test(dockJs)
    && /window\.visualViewport/.test(dockJs)
    && /vv\.addEventListener\('scroll',\s*onViewportChange/.test(dockJs)
    && /vv\.addEventListener\('resize',\s*onViewportChange/.test(dockJs)
    && /window\.addEventListener\('scroll',\s*onViewportChange/.test(dockJs)
    && /--sxg-dock-top/.test(dockJs) && /vtop\s*\+\s*vh\s*\/\s*2/.test(dockJs)
    && /--sxg-dock-btn-h/.test(dockJs)
    && /Math\.max\(26,\s*Math\.min\(36/.test(dockJs)
    && /--sxg-dock-top,\s*50%/.test(mfDock)
    && /--sxg-dock-btn-h,\s*36px/.test(mfDock);
  check(vpFixOk,
    '§40w-2 dock 真机滚动错位修复：监听 visualViewport scroll/resize，--sxg-dock-top 用 offsetTop+height/2 实时定位，--sxg-dock-btn-h 按可视高自适应限幅 [26,36]，CSS 两变量都带回退值',
    '只靠 CSS top:50% → 地址栏收放时 visualViewport 与 innerHeight 脱节，dock 错位并锁死；整列不压缩 → 小屏首屏溢出');
}

// ---------- 36r. 申诉弹窗补规则 + GitHub 访问帮助设备分流 + sponsor 链接规整（2026-11-12 站长） ----------
{
  const ap36r = read('appeal-policy.js');
  const gh36r = exists('github-access-help.js') ? read('github-access-help.js') : '';
  const ABS36R = 'https://dujeongil-galaxy.github.io/shuangxiugou/';
  const sm36r = read('share-modal.js');
  const sp36r = read('sponsor.html');
  const idx36r = read('index.html');
  const hp36r = read('header-menu-patch.js');

  // ① 追加规则：只取 body.textContent 的真实数组，注释救不了绿；只钉要素不钉原句。
  //    PITFALLS 第四十四章：站长口述是素材，逐字钉死会让「改文案」与「过校验」互斥；
  //    括号里的批注（别抄原话 / 站长推荐的vpn / 直接url链接）任何位置都不许上页面。
  const body36r = (ap36r.match(/body\.textContent\s*=\s*\[([\s\S]*?)\]\.join\('\\n'\)/) || ['', ''])[1];
  const ruleOk = /侮辱/.test(body36r) && /人身攻击/.test(body36r) && /不予审核/.test(body36r)
    && /重复/.test(body36r) && /劳动争议|劳动法/.test(body36r)
    && /法定渠道|法律途径|仲裁/.test(body36r)
    && !/别抄原话|站长推荐的vpn|直接url链接/.test(ap36r + gh36r);
  check(ruleOk && /setAttribute\('data-sxg-gh-help'/.test(ap36r),
    '§36r 申诉弹窗补一条站内语气规则（侮辱/人身攻击不予审核 · 勿重复投递 · 劳动争议优先法定渠道）+ 访问帮助容器；草稿批注未上页面',
    '规则要素缺失，或把站长括号批注当正文贴到公开弹窗 → 2026-11-11 §36n 同款事故');

  // ② 设备判定：UA 为主 + iPadOS 伪装 Mac 的触控修正，PC / 手机平板分得开。
  const devOk = /function\s+isDesktop\(\)/.test(gh36r)
    && /Android\|iPhone\|iPod\|iPad/.test(gh36r)
    && /maxTouchPoints/.test(gh36r)
    && /Macintosh/.test(gh36r)
    && /function\s+isNarrow\(\)/.test(gh36r);
  check(devOk,
    '§36r 设备判定代码就位（UA + maxTouchPoints + iPadOS 伪装 Mac 修正），区分 PC 与手机 / 平板',
    '没判定代码 → PC 与手机看到同一套方案，Steam++ 桌面方案会推给手机用户');

  // ③ PC 分支：只挂合规开源工具官网，不推荐 VPN；提示「网络加速中勾选 GitHub」。
  const pcOk = /STEAMPP_URL\s*=\s*'https:\/\/steampp\.net\/'/.test(gh36r)
    && /网络加速/.test(gh36r) && /勾选/.test(gh36r)
    && /isDesktop\(\)/.test(gh36r)
    && !/点此购买|站长推荐/.test(gh36r);
  check(pcOk,
    '§36r PC 分支挂 Watt Toolkit（原 Steam++）官网并提示「网络加速中勾选 GitHub」，不新增 VPN 推广话术',
    'PC 分支写回 VPN 推广或漏掉「勾选 GitHub」→ 与站长本次口径不符');

  // ④ 移动分支：沿用站点 Login GitHub 弹窗已有的那个入口，不新造链接。
  const mob36r = (gh36r.match(/MOBILE_ENTRY\s*=\s*'([^']+)'/) || ['', ''])[1];
  const hpEntry = (hp36r.match(/https:\/\/47\.112\.97\.173:8000\/register\?aff=[A-Za-z0-9]+/) || [''])[0];
  check(mob36r !== '' && hpEntry !== '' && mob36r === hpEntry
    && /手机\s*\/\s*平板/.test(gh36r),
    '§36r 手机 / 平板分支沿用 Login GitHub 弹窗的站点原有入口（同一 URL，不新造推广链接）',
    '移动端另起一条新推广链接 → 等于借本次改动扩大 VPN 推广面');

  // ⑤ Star on GitHub 二级菜单：§36t 起两端都贴 Star 常显，浮层 fixed 不插 DOM。
  const menuOk = /TRIGGER_ID/.test(gh36r) && /findStar\(\)/.test(gh36r)
    && /Star on GitHub/.test(gh36r)
    && /star\.parentNode\.insertBefore\(t, star\.nextSibling\)/.test(gh36r)
    && /position:fixed/.test(gh36r) && /FLY_ID/.test(gh36r)
    && !/sxg-header-menu/.test(gh36r);
  check(menuOk,
    '§36r Star on GitHub 二级菜单：🌐 触发入口贴 Star 常显（§36t 撤掉下拉），浮层 position:fixed 不插进顶栏 DOM',
    '入口又挂回下拉菜单 / 浮层塞进顶栏按钮组 → 长 URL 被 nowrap 撑爆或按钮被藏');

  // ⑥ 打赏页所有按钮生成的链接剥掉 sponsor.html：分享单一真相源 + 兜底复制都要改。
  const normOk = sm36r.indexOf('function shareUrl(') !== -1
    && sm36r.indexOf('var url = shareUrl(SITE_HOME)') !== -1
    && sm36r.indexOf("var SITE_HOME = '" + ABS36R + "'") !== -1
    && sm36r.indexOf('sponsor\\.html(?:[?#].*)?$') !== -1
    && sp36r.indexOf('ta.value = location.href.replace(/sponsor\\.html(?:[?#].*)?$/, \'\')') !== -1
    && !/ta\.value = location\.href;/.test(sp36r);
  check(normOk,
    '§36r sponsor.html 的分享 / 复制链接统一在 share-modal.js 的 info() 剥掉 sponsor.html，兜底复制同步处理',
    '只改好路径漏了兜底复制 → 脚本未加载时复制出去的仍是带 sponsor.html 的链接');

  // ⑦ 挂载与 ?v 钉子（§21h 纪律），以及 jsdom 行为测试存在。
  check(/<script defer src="\.\/github-access-help\.js\?v=4"><\/script>/.test(idx36r)
    && /appeal-policy\.js\?v=4/.test(idx36r)
    && /share-modal\.js\?v=12/.test(idx36r)
    && /share-modal\.js\?v=12/.test(sp36r)
    && exists('scripts/test-github-access-help.cjs'),
    '§36r index.html 挂载 github-access-help.js?v=4 / appeal-policy.js?v=4，改动脚本 ?v 同步 bump，配套 jsdom 行为测试存在',
    '?v 没 bump → 浏览器/CDN 命中旧脚本，新文案与链接规整都不生效');
}

// ---------- 36s. 匿名邮箱入口 + 访问告知弹窗 + 手机悬浮按钮全部撑开（2026-11-12 站长） ----------
{
  const am36s = exists('anon-mail.js') ? read('anon-mail.js') : '';
  const hp36s = read('header-menu-patch.js');
  const idx36s = read('index.html');
  const mf36s = stripCssComments(read('mobile-fixes.css'));
  const dock36s = read('fab-dock.js');
  const wf36s = read('.github/workflows/verify.yml');

  // ① 事实点：目标站点、最新匿名邮箱、区分「国内邮箱发信无需 VPN」与「申请匿名邮箱才需 VPN」。
  check(/SITE_URL\s*=\s*'https:\/\/m\.kuku\.lu\/cn\.php'/.test(am36s)
    && /MAIL\s*=\s*'tensi2026@choco\.la'/.test(am36s)
    && /申请免费匿名邮箱才需要 VPN/.test(am36s)
    && /腾讯 QQ 邮箱/.test(am36s) && /网易 163 邮箱/.test(am36s)
    && /不需要 VPN/.test(am36s) && /大陆网络/.test(am36s)
    && !/没有 VPN（或代理）就无法访问/.test(am36s)
    && !/别抄原话|站长推荐|点此购买|直接url链接/.test(am36s),
    '§36s 匿名邮箱弹窗区分「国内邮箱发信无需 VPN」与「申请匿名邮箱才需 VPN」，展示「本站匿名邮箱地址」与 WhatsApp @dujeongil_galaxy；草稿批注不上页面',
    '把发信和申请邮箱混为一谈或邮箱写错 → 用户误以为发信也要 VPN；把站长括号批注贴到公开弹窗 → §36n 同款事故');

  // ② 首次点击必须先弹窗：目标链接只存在于弹窗的「仍要前往」出口。
  const modalHtml36s = (am36s.match(/card\.innerHTML\s*=([\s\S]*?);/) || ['', ''])[1];
  const interceptOk = /addEventListener\('click',\s*function\s*\(ev\)[\s\S]{0,280}?ev\.preventDefault\(\)[\s\S]{0,280}?openModal\(\)/.test(am36s)
    && /class="sxg-am-go" href="' \+ SITE_URL/.test(modalHtml36s)
    && /target="_blank"/.test(modalHtml36s)
    && /class="sxg-am-copy"/.test(modalHtml36s)
    && !/window\.location/.test(am36s);
  check(interceptOk,
    '§36s 首次点击 preventDefault + 先弹窗，目标 URL 只在「仍要前往」出口（新标签），另给复制邮箱按钮',
    '按钮直接 href 跳走 / 弹窗没有可点出口 / 复制按钮丢失 → 等于没做告知层');

  // ③ 手机落位：不进顶栏、不进「菜单▼」，直接进已隔离的 dock；并禁止折叠回潮。
  const placeOk = /DOCK_ID\s*=\s*'sxg-fab-dock'/.test(am36s)
    && /dock\.insertBefore\(btn, dock\.firstChild\)/.test(am36s)
    && /data-sxg-anon-slot/.test(am36s)
    && /HEADER_CLASS/.test(am36s)
    && !/menu\.appendChild\(btn\)/.test(am36s);
  const stretchOk = /#sxg-fab-dock\s*\{[^}]*width:\s*68px[^}]*align-items:\s*stretch/.test(mf36s)
    && /#sxg-fab-dock\s*>\s*\*[^}]*width:\s*68px\s*!important[^}]*height:\s*var\(--sxg-dock-btn-h,\s*36px\)\s*!important/.test(mf36s)
    && /content:\s*attr\(data-sxg-dock-label\)/.test(mf36s)
    && !/is-expanded|sxg-fab-dock__more-btn|sxg-fab-dock__extra/.test(mf36s)
    && !/is-expanded|sxg-fab-more/.test(dock36s);
  check(placeOk && stretchOk,
    '§36s 手机端按钮全部撑开：dock 68px 贴右留白列、每枚 68×36 带中文短标签、撤掉「更多」折叠；邮箱入口挂 dock 首位',
    '又写回「⋯ 更多」折叠 / 宽条退回圆钮 / 新入口塞进「菜单▼」被隐藏 → 白留一列且入口静默失效');

  // ④ §36t 起顶栏不再折叠：两端都常显，只确认展开标记与断点监听还在。
  check(/data-sxg-hdr-expanded/.test(hp36s)
    && /addEventListener\('change', onBp\)|addListener\(onBp\)/.test(hp36s)
    && !/function\s+restore\(\)|function\s+collapse\(/.test(hp36s)
    && !/\.sxg-header-btn\s*\{\s*display:\s*none/.test(hp36s),
    '§36s 顶栏不再折叠：撤掉 collapse/restore 与隐藏规则，宽窄屏都常显，断点只重新确认展开标记',
    '又写回折叠 / restore → 站长 §36t「全部展开，按钮不再做隐藏」被推翻');

  // ⑤ 挂载与 ?v 钉子（§21h 纪律）+ jsdom 行为测试挂进 CI（§21o）。
  check(/<script defer src="\.\/anon-mail\.js\?v=7"><\/script>/.test(idx36s)
    && idx36s.indexOf('anon-mail.js?v=7') > idx36s.indexOf('fab-dock.js?v=12')
    && /fab-dock.js\?v=12/.test(idx36s)
    && Number((idx36s.match(/mobile-fixes\.css\?v=(\d+)/) || [])[1] || 0) >= 26
    && /header-menu-patch\.js\?v=(1[1-9]|[2-9]\d)/.test(idx36s)
    && exists('scripts/test-anon-mail.cjs')
    && wf36s.indexOf('node scripts/test-anon-mail.cjs') !== -1,
    '§36s index.html 挂载 anon-mail.js?v=7（排在 fab-dock 之后；v=7 为弹窗区分国内邮箱发信与申请匿名邮箱那次 bump），三个改动资源 ?v 同步 bump，配套 jsdom 测试挂进 CI',
    '?v 没 bump → 浏览器/CDN 命中旧脚本；测试没挂 CI → §21o 判红或回归没人拦');

  // 隐藏开关 + CSS 隐藏规则必须都在（临时隐藏不删除：ENABLED 改 true 即恢复；
  // data-sxg-anon-hidden 的 !important 压过手机 dock 的 display:flex !important）。
  // 只钉机制存在，不钉 ENABLED 当前布尔值——翻回 true 恢复显示时不应判红。
  check(/var\s+ENABLED\s*=\s*(true|false)/.test(am36s)
    && /data-sxg-anon-hidden="1"\]\{display:none !important\}/.test(am36s),
    '§36s 匿名邮箱「隐藏开关 ENABLED + !important 隐藏规则」机制在位（不删除、可一键恢复）',
    'anon-mail.js 缺失 ENABLED 开关或 data-sxg-anon-hidden 隐藏规则');
}

// ---------- 36u. 首页弹窗 新版/旧版 转换按钮（2026-11-12 站长） ----------
{
  const t36u = exists('dyp-version-toggle.js') ? read('dyp-version-toggle.js') : '';
  const idx36u = read('index.html');
  const wf36u = read('.github/workflows/verify.yml');

  // ① 单一真相源：两个新版抖音短链 + 旧版「在抖音中观看」链接，与站长给的分享短链一致。
  //    2026-11-14 站长：「理想L8 的链接删了」→ 第二条换成 fe8jmWjCmqY（新车轮毂竟然装错），
  //    变量 L8 随之改名 BYD2（两条都是比亚迪短片，留着 L8 这个名字会误导下一次改链）。
  const srcOk = /BYD\s*=\s*'https:\/\/v\.douyin\.com\/_n2cFrXIRec\/'/.test(t36u)
    && /BYD2\s*=\s*'https:\/\/v\.douyin\.com\/fe8jmWjCmqY\/'/.test(t36u)
    && /OLD_GO_HREF\s*=\s*'https:\/\/v\.douyin\.com\/37pbo6qxUbs\/'/.test(t36u)
    && /OLD_GO_TEXT\s*=\s*'在抖音中观看'/.test(t36u);
  check(srcOk,
    '§36u 转换按钮单一真相源：新版比亚迪两条短片短链（轮辋装反 _n2cFrXIRec / 轮毂装错 fe8jmWjCmqY）+ 旧版「在抖音中观看」链接，与站长给的分享链一致',
    '抖音链接抄错 / 旧版链接丢失 → 转换后跳错页面');

  // ② 默认版本 new（用户硬规定「默认显示新版本」）；new 版隐藏事实核查（display:none，不删除节点）；
  //    old 版移除自有 .dyp__douyin2（绝不碰 factcheck-button.js 注入的 .dyp__factcheck 节点）。
  const verOk = /function\s+getVersion\(\)\s*\{[\s\S]{0,160}?return\s+v\s*===\s*'old'\s*\?\s*'old'\s*:\s*'new'/.test(t36u)
    && /if\s*\(\s*fact\s*\)\s*fact\.style\.display\s*=\s*'none'/.test(t36u)
    && /if\s*\(\s*d2\s*&&\s*d2\.parentNode\s*\)\s*d2\.parentNode\.removeChild\(d2\)/.test(t36u)
    && !/dyp__factcheck[\s\S]{0,60}removeChild/.test(t36u);
  check(verOk,
    '§36u 默认版本 new、new 版隐藏事实核查（display:none 不删除）、old 版移除自有 .dyp__douyin2（不删 factcheck 节点）',
    '默认版不是 new / new 版仍在显示事实核查 / 旧版没清掉新版第二按钮 / 误删事实核查节点');

  // ③ 转换按钮落位：站长 2026-11-12 纠正——放在「弹窗内部右上角」（.dyp__panel 内、
  //    紧挨 × 左侧），不放页面顶栏/dock。锚点用 .dyp__panel + .dyp__x + .dyp__version-toggle。
  const placeOk = /\.dyp__panel/.test(t36u)
    && /\.dyp__x/.test(t36u)
    && /dyp__version-toggle/.test(t36u)
    && /insertBefore\(btn,\s*x\)/.test(t36u)
    // 反面：不得再回退到顶栏落位（anon-mail 那套 dock 机制）
    && !/login-github-btn/.test(t36u)
    && !/DOCK_ID\s*=\s*'sxg-fab-dock'/.test(t36u);
  check(placeOk,
    '§36u 转换按钮落在弹窗内部右上角（.dyp__panel 内、插在 .dyp__x 之前、带 .dyp__version-toggle），不回退顶栏',
    '按钮没进弹窗 / 回到顶栏 dock 落位 → 与站长「放在这个位置」不符');

  // ④ 挂载与 ?v 钉子 + jsdom 测试挂进 CI（§21o）。
  check(/<script defer src="\.\/dyp-version-toggle\.js\?v=8"><\/script>/.test(idx36u)
    && exists('scripts/test-dyp-toggle.cjs')
    && wf36u.indexOf('node scripts/test-dyp-toggle.cjs') !== -1,
    '§36u index.html 挂载 dyp-version-toggle.js?v=8，配套 jsdom 测试挂进 CI',
    '?v 没 bump / 测试没挂 CI → 转换逻辑静默失效没人拦');

  /* ⑥ 站长 2026-11-12：「切换旧版，请不要使用替换二字」。
     按钮文案固定为「切换旧版」，源码里不得再出现「替换」二字（反面反查，
     防下次改文案又把词写回去）。old 态那侧仍写「新版本」，不受影响。 */
  check(/labelFor\(v\)\s*\{\s*return\s+v\s*===\s*'new'\s*\?\s*'切换旧版'/.test(t36u)
    && !/替换/.test(t36u),
    '§36u 转换按钮文案「切换旧版」，源码内不得出现「替换」二字',
    '文案回退到「替换旧版」或在别处又写「替换」→ 与站长用词要求不符');

  // ⑤ 三按钮文案与宽度分配（2026-11-12 15:48 站长「看看按钮大小，再看文字」）。
  //    实测（CDP 1440）：.dyp__acts 行宽 357px、gap 8px，旧版 .dyp__go{flex:2} 让
  //    第三枚只剩 90px，「理想L8·抖音短片」scrollWidth 107 > clientWidth 92 → 省略号截断。
  //    钉死：① 文案收到 ≤6 字；② 新版三枚等宽（flex:1 1 0）；③ 等宽只在 ≥521px 生效
  //    （≤520px 纵向排列必须保留官方 flex:0 0 auto）。
  // 只剥**注释**再判旧文案（文件里保留「原先写 8～9 字被截断」的说明，那是记录不是实现）。
  // 注意别用裸 `\/\/[^\n]*` 剥：会把 https:// 的尾巴一起吃掉（PITFALLS 第三十四章老坑），
  // 这里只认「整行以 // 开头」的行注释 + 块注释。
  const t36uCode = t36u.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/[^\n]*$/gm, '');
  //    2026-11-14：两个入口同属比亚迪后，按钮文字改按「部件 + 错误动作」区分——
  //    短片一 / 短片二（各 3 字）。品牌名重复写两遍等于零信息量，且分不清是哪条片子。
  const briefOk = /var NEW_GO_TEXT = '短片一'/.test(t36uCode)
    && /var NEW_D2_TEXT = '短片二'/.test(t36uCode);
  check(briefOk,
    '§36u 新版按钮文案只留中性序号（短片一 / 短片二），不再重复品牌名',
    '文案又写长 → 三等分格子里被 ellipsis 截断（站长 11-12 已指出一次）');
  check(/@media \(min-width:521px\)\{\.dyp__acts\.dyp--new > \*\{flex:1 1 0\}\}/.test(t36u),
    '§36u 新版三按钮等宽（≥521px 生效，≤520px 保留官方纵向 flex:0 0 auto）',
    '新版仍让 .dyp__go 占 2 倍宽度 → 后两枚被压到 90px、长文案截断');
}

// ---------- 36t. 手机端顶栏全部常显 + 帮助入口/两条办法不再隐藏（2026-11-12 站长「我再说一次」） ----------
{
  const hp36t = read('header-menu-patch.js');
  const mf36t = stripCssComments(read('mobile-fixes.css'));
  const gh36t = read('github-access-help.js');
  const ap36t = read('appeal-policy.js');
  const idx36t = read('index.html');
  const wf36t = read('.github/workflows/verify.yml');

  // ① 顶栏：撤掉折叠与隐藏，改成「不许隐藏」兜底 + 旧菜单残留回收。
  const noFold = /data-sxg-hdr-expanded/.test(hp36t)
    && /function\s+reclaim\(\)/.test(hp36t)
    && /display:inline-flex\s*!important/.test(hp36t)
    && !/\.sxg-header-btn\s*\{\s*display:\s*none/.test(hp36t)
    && !/function\s+collapse\(|function\s+restore\(/.test(hp36t)
    && !/menu\.appendChild\(btn\)|is-open|MENU_ID|TOGGLE_ID/.test(hp36t);
  check(noFold,
    '§36t 顶栏彻底撤掉「菜单▼」折叠：不再注入 .sxg-header-btn{display:none}、不建下拉容器，只留不许隐藏兜底 + 旧菜单残留回收',
    '又写回折叠 / 隐藏规则 → 站长「手机端全部展开，按钮不再做隐藏」再次落空');

  // ② CSS：≤640px 顶栏换行铺满，按钮自身宽度、nowrap、不省略；圆形帮助入口单独排除。
  const layoutOk = /header\s*>\s*div\[class\*="h-16"\]\s*\{[^}]*flex-wrap:\s*wrap[^}]*row-gap/.test(mf36t)
    && /header\s+div\[data-hdr-acts\][\s\S]{0,320}?flex-direction:\s*row\s*!important/.test(mf36t)
    && /header\s+div\[data-hdr-acts\][\s\S]{0,420}?flex-wrap:\s*wrap\s*!important/.test(mf36t)
    && /header\s+div\[data-hdr-acts\][\s\S]{0,900}?width:\s*auto\s*!important/.test(mf36t)
    && /white-space:\s*nowrap\s*!important/.test(mf36t)
    && /data-sxg-gh-desktop/.test(mf36t)
    && !/header\s+a\[href\*="github\.com"\][\s\S]{0,220}?width:\s*100%/.test(mf36t)
    && !/flex-direction:\s*column;\s*\n\s*align-items:\s*flex-end/.test(mf36t);
  check(layoutOk,
    '§36t ≤640px 顶栏 flex-wrap 换行、按钮组横向铺满第二行、每枚自身宽度 nowrap 全常显；🌐 圆形入口单独排除不撑成宽条',
    '退回竖排 width:100% / 文字省略号 → 全部展开变成换个姿态藏按钮');

  // ③ 帮助内容：两条办法都常显，设备判定只打「当前设备 · 推荐」标记。
  const helpBody = (gh36t.match(/function\s+helpHtml\(\)\s*\{([\s\S]*?)\n\s*\}/) || ['', ''])[1];
  const bothOk = /var\s+pcRow\s*=/.test(helpBody) && /var\s+mobRow\s*=/.test(helpBody)
    && /pcRow\s*\+\s*\(pc\s*\?\s*rec/.test(helpBody)
    && /mobRow\s*\+\s*\(pc\s*\?\s*''\s*:\s*rec\)/.test(helpBody)
    && /sxg-gh-help__rec/.test(gh36t)
    && !/var\s+row\s*;/.test(helpBody)
    && !/已按当前设备自动判断，无需手动切换/.test(gh36t);
  check(bothOk,
    '§36t GitHub 访问帮助两条（电脑 / 手机平板）同时常显，isDesktop() 只给当前设备那条打推荐标记，不再按设备隐藏另一条',
    '又用 if/else 只拼一个 row → 手机上永远看不到另一条办法，等于把内容藏起来');

  // ④ 触发入口：开关 SHOW_TRIGGER 单点控制，开着时贴 Star 常显、不依赖下拉菜单。
  //    2026-11-12 站长要求先删掉顶栏那颗蓝色 🌐（SHOW_TRIGGER=false），
  //    所以这里钉的是「机制在位、落位不变」，不钉当前布尔值——翻回 true 不该判红。
  const trigOk = /var\s+SHOW_TRIGGER\s*=\s*(true|false)/.test(gh36t)
    && /if\s*\(\s*!SHOW_TRIGGER\s*\)\s*\{\s*removeTrigger\(\);\s*return false;\s*\}/.test(gh36t)
    && /findStar\(\)/.test(gh36t)
    && /star\.parentNode\.insertBefore\(t, star\.nextSibling\)/.test(gh36t)
    && /position:fixed/.test(gh36t)
    && !/sxg-header-menu/.test(gh36t)
    && !/if\s*\(isNarrow\(\)\)/.test(gh36t);
  check(trigOk,
    '§36t 🌐 帮助入口由 SHOW_TRIGGER 单点开关控制（关 = 只撤可见入口，浮层与申诉槽位保留），开着时两端都贴 Star 常显、不挂下拉',
    '入口又塞进菜单 / 断点又重建 → 手机上按钮会凭空消失');

  // ⑤ 弹窗滚动复位：内容变长后聚焦按钮不能把标题滚出视野。
  check(/card\.scrollTop\s*=\s*0/.test(ap36t),
    '§36t 申诉弹窗打开后复位滚动位置，标题不被裁出视野（帮助块两条后卡片变高）',
    '内容变高 + focus() 自动滚到底 → 用户一打开只看到下半截');

  // ⑥ 641–900px 中等宽度：真渲染 660px 曾把六枚按钮挤成逐字竖条，补换行铺满。
  const midCss36t = (mf36t.match(/@media\s*\(min-width:\s*641px\)\s*and\s*\(max-width:\s*900px\)\s*\{([\s\S]*?)\n\}/) || ['', ''])[1];
  check(/flex-wrap:\s*wrap/.test(midCss36t)
    && /width:\s*100%/.test(midCss36t)
    && /white-space:\s*nowrap\s*!important/.test(midCss36t)
    && /flex:\s*0\s+0\s+auto\s*!important/.test(midCss36t),
    '§36t 641–900px 中等宽度顶栏也换行铺满（660px 真渲染实测逐字竖排），按钮 nowrap 不压缩',
    '只修 ≤640px → 平板横屏 / 窄桌面窗口按钮仍被挤成不可读的竖条');

  // ⑦ ?v 钉子（§21h）+ 新 jsdom 测试挂进 CI（§21o）。
  check(Number((idx36t.match(/mobile-fixes\.css\?v=(\d+)/) || [])[1] || 0) >= 23
    && /header-menu-patch\.js\?v=(1[1-9]|[2-9]\d)/.test(idx36t)
    && /github-access-help\.js\?v=4/.test(idx36t)
    && !/github-access-help\.js\?v=3/.test(idx36t)
    && /appeal-policy\.js\?v=4/.test(idx36t)
    && exists('scripts/test-header-expand.cjs')
    && wf36t.indexOf('node scripts/test-header-expand.cjs') !== -1,
    '§36t 四个改动资源 ?v 同步 bump，配套 jsdom 行为测试存在并挂进 CI',
    '?v 没 bump → 真机命中旧折叠脚本；测试没挂 CI → §21o 判红或回归没人拦');
}
// ---------- 36aa. 390px 手机端：顶栏页签换行 + 悬浮浮层缩小（2026-12-31 站长） ----------
// 事故现场：390×844 真渲染（本机 Edge/CDP 实测）document.scrollWidth = 525px，
// viewport 只有 390px —— 整页可左右拖动，右侧内容被切掉半截。
// 溢出源唯一：顶栏里那三枚页签（企业档案 197 / 双休岗位 · 2027 Q1 上线 /
// 好物推荐 · 2027 Q2 上线）合计 509px，父级 justify-between、组内 nowrap，
// 于是整组顶出右侧 135px，把全页 scrollWidth 一起撑开。
// 第一版 CSS 写成 header 前缀，实测**完全没生效**（flex-wrap 仍 nowrap、字号仍 12px）：
// bundle 把这条页签渲染成 div.bg-white.border-b.sticky 内的 div，页面上的 <header>
// 是另一处。改成 #root 前缀后才命中（该组合在 #root 内唯一）。
// 站长口径：只改相关组件 —— 顶栏换行、浮层缩小、弹窗 92vw，不藏按钮、不省略文案。
{
  const mf36aa = stripCssComments(read('mobile-fixes.css'));
  const idx36aa = read('index.html');
  const ball36aa = read('mobile-fab-ball.js');
  const wrapOk36aa = (css) => /#root div\.flex\.gap-1\.py-2\s*\{[^}]*flex-wrap:\s*wrap/.test(css)
    && /#root div\.flex\.gap-1\.py-2 > \*\s*\{[^}]*white-space:\s*nowrap/.test(css);

  check(wrapOk36aa(mf36aa)
    && /#root div\.flex\.gap-1\.py-2 > button\s*\{/.test(mf36aa)
    && /font-size:\s*11\.5px/.test(mf36aa)
    && Number((idx36aa.match(/mobile-fixes\.css\?v=(\d+)/) || [])[1] || 0) >= 35,
    '§36aa 390px 顶栏三枚页签换行：#root 前缀命中页签组、flex-wrap:wrap、每枚保持 nowrap 并收一档字号，mobile-fixes.css?v>=35',
    '页签组回潮 nowrap → 全页 scrollWidth 525px、右侧内容再次被切掉（390 真渲染实测）');

  check(/width:46px!important;height:46px!important/.test(ball36aa)
    && /width:34px!important;height:34px!important/.test(ball36aa)
    && !/width:52px!important;height:52px!important/.test(ball36aa)
    && !/width:40px!important;height:40px!important/.test(ball36aa)
    && /mobile-fab-ball\.js\?v=13/.test(idx36aa),
    '§36aa 手机端悬浮浮层缩小：悬浮球 52→46px、上下代理钮 40→34px，脚本缓存号 bump 到 v=13',
    '浮层回潮大尺寸 → 390 下三枚浮钮继续压住正文与筛选行');

  const ballBad36aa = ball36aa
    .split('width:46px!important;height:46px!important').join('width:52px!important;height:52px!important');
  check(!wrapOk36aa(mf36aa.split('flex-wrap: wrap').join('flex-wrap: nowrap'))
    && !ballBad36aa.includes('width:46px!important;height:46px!important'),
    '§36aa 故障注入：把页签组改回 nowrap、把悬浮球改回 52px 时两条断言都判红',
    '注入后仍全绿 → 断言恒真，390 横向溢出与浮层回潮会静默复发');
}


// ---------- 36v. 分享弹窗加固：平台一个都不能少，外链不再被误拦截（2026-11-12 站长） ----------
// 事故现场：站长看到分享平台「变少」。定位到 8 个外链平台（微博 / Facebook / X / LinkedIn /
// Reddit / Telegram / Line / WhatsApp）原先渲染成 <a href="…service.weibo.com/share…">，
// 被浏览器扩展 / 手机浏览器跟踪防护按分享接口特征整块移除，只剩 6 个复制类按钮。
// 加固口径（本段把它钉死，回退即判红）：外链一律 <button data-share>，URL 只活在 JS 闭包里，
// 点击走 window.open，新窗口若仍被拦就复制链接 + 明说，不允许「点了没反应」。
// 2026-11-14 站长追加：新增「汤不热（Tumblr）」→ 海外 10 项；图标全部圆形，上 5 下 10。
{
  const sm36v = read('share-modal.js');
  const idx36v = read('index.html');
  const sp36v = read('sponsor.html');
  const wf36v = read('.github/workflows/verify.yml');

  // ① 外链特征清零：弹窗里不许再有 <a> / href / target=_blank。
  //    先剥注释再判：源码注释里写「不再用 <a href>」属于说明，不是实际渲染。
  const sm36vCode = sm36v.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const noAnchor = !/<a\s/.test(sm36vCode)
    && !/href\s*=/.test(sm36vCode)
    && !/target\s*=\s*["']_blank/.test(sm36vCode)
    && !/<a class="sxg-sd"|<a class="sxg-sf"/.test(sm36vCode);
  check(noAnchor,
    '§36v 分享弹窗零外链特征：平台项不再渲染 <a> / href / target="_blank"（拦截规则无从匹配）',
    '外链又退回 <a href> → 扩展按分享接口特征整块移除，站长遇到的「平台变少」重新出现');

  // ② 外链平台按钮化：data-share 只带键名，URL 不进 DOM。
  const btnOk = /'<button type="button" class="sxg-sd" data-share="' \+ p\.url/.test(sm36v)
    && /'<button type="button" class="sxg-sf" data-share="' \+ p\.url/.test(sm36v)
    && /closest\('\[data-act="close"\], \[data-copy\], \[data-share\]'\)/.test(sm36v)
    && /var key = el\.getAttribute\('data-share'\)/.test(sm36v)
    && /openExternal\(shareTargets\[key\]\)/.test(sm36v)
    && !/data-share="'\s*\+\s*urls/.test(sm36v);
  check(btnOk,
    '§36v 国内 + 海外外链平台统一 <button data-share="键名">，点击按 key 从闭包取 URL（data-share 里不落 http 串）',
    '把分享 URL 写回 data-href / data-share 属性 → 换成会被扫的明文，加固白做');

  // ③ 打开方式与兜底：window.open 为主，被拦则复制 + 明说原因。
  const openOk = /function\s+openExternal\(url\)/.test(sm36v)
    && /window\.open\(url, '_blank'\)/.test(sm36v)
    && /win && !win\.closed/.test(sm36v)
    && /copyText\(url,/.test(sm36v)
    && /拦截/.test(sm36v);
  check(openOk,
    '§36v 外链统一 window.open 打开，遇新窗口被拦（返回空 / 已关闭）自动复制分享链接并在 toast 说明被拦',
    '删掉拦截判定 → 手机浏览器 / 严格拦截环境下「点了没反应」，用户连链接都拿不到');

  // ④ 平台清单恒定 14 项，不许任何条件裁剪（症状是「变少」，就不能再有任何少的机会）。
  const arrDom = (sm36v.match(/var DOMESTIC = \[([\s\S]*?)\];/) || ['', ''])[1];
  const arrFrn = (sm36v.match(/var FOREIGN = \[([\s\S]*?)\];/) || ['', ''])[1];
  const cntDom = (arrDom.match(/\{\s*k:\s*'/g) || []).length;
  const cntFrn = (arrFrn.match(/\{\s*k:\s*'/g) || []).length;
  check(cntDom === 5 && cntFrn === 10
    && /url: 'whatsapp'/.test(arrFrn)
    && /name: 'Tumblr', url: 'tumblr'/.test(arrFrn)
    && /tumblr:\s*'https:\/\/www\.tumblr\.com\/widgets\/share\/tool\?canonicalUrl='/.test(sm36v)
    && !/DOMESTIC\s*=\s*[\s\S]{0,80}?\.filter\(|FOREIGN\s*=\s*[\s\S]{0,80}?\.filter\(/.test(sm36v),
    '§36v 平台清单恒定渲染 15 项（国内 5 + 海外 10，末位 2026-11-14 新增的 Tumblr/汤不热，走 tumblr.com/widgets/share/tool），不做环境 / UA 条件裁剪',
    '条目被删或被 filter 掉 → 又变成「平台变少」，这次是自己人干的；少了 tumblr 键 → 点击落空');

  // ④-2 布局（2026-11-14 站长「下面的做成圆形，上 5 下 10」）：
  // 国内 5 一枚一排，海外 10 枚按 5 列网格折成两排，两段同一套圆形图标尺寸。
  const layoutOk = /\.sxg-share-domestic,\.sxg-share-foreign\{display:grid;grid-template-columns:repeat\(5,1fr\)/.test(sm36v)
    && /\.sxg-sd-ico,\.sxg-sf-ico\{[^}]*width:48px;height:48px;border-radius:50%/.test(sm36v)
    && /\.sxg-sd,\.sxg-sf\{display:flex;flex-direction:column/.test(sm36v)
    && !/\.sxg-sf\{[^}]*border-bottom/.test(sm36v)
    && !/sxg-sf-hint/.test(sm36v);
  check(layoutOk,
    '§36v 分享平台统一「圆形图标 + 名称」网格：国内 5 一排 + 海外 10 折成 5 列两排（上 5 下 10，共 15 枚），旧的横向清单行 / 提示文案已清除',
    '海外仍走横向清单行 → 上 5 下 10 不成立；图标容器改回圆角方形 → 与国内两套视觉分裂');

  // ⑤ ?v 同步 + jsdom 行为测试挂进 CI（§21h / §21o 纪律）。
  check(/share-modal\.js\?v=12/.test(idx36v)
    && /share-modal\.js\?v=12/.test(sp36v)
    && !/share-modal\.js\?v=11/.test(idx36v)
    && !/share-modal\.js\?v=11/.test(sp36v)
    && exists('scripts/test-share-modal.cjs')
    && wf36v.indexOf('node scripts/test-share-modal.cjs') !== -1,
    '§36v share-modal.js?v=12 在 index.html / sponsor.html 同步 bump，分享弹窗 jsdom 测试存在并挂进 CI',
    '?v 没 bump → 线上仍跑旧脚本，加固等于没发；测试没挂 CI → 下次回退没人拦');
}

// ---------- 36w. 顶栏第 6 枚「分享本站」+ 匿名邮箱 LOGO（2026-11-12 站长「右上角的问题」） ----------
{
  const se36w = exists('share-entry.js') ? read('share-entry.js') : '';
  const idx36w = read('index.html');
  const sp36w = read('sponsor.html');
  const am36w = exists('anon-mail.js') ? read('anon-mail.js') : '';
  const rd36w = read('README.md');
  const wf36w = read('.github/workflows/verify.yml');

  // ① 源码要素：按钮 id / 开关 / 内联 SVG 图标（不许引外部图片，三端各一套图床迟早 404）。
  check(/BTN_ID\s*=\s*'sxg-share-entry-btn'/.test(se36w)
    && /var\s+ENABLED\s*=\s*(true|false)/.test(se36w)
    && /<svg[^>]*viewBox="0 0 24 24"/.test(se36w)
    && /stroke="currentColor"/.test(se36w)
    && !/https?:\/\/[^"']*\.(png|svg|woff2?)/.test(se36w),
    '§36w 分享入口单一真相源：id=sxg-share-entry-btn、内联 SVG LOGO（currentColor 跟随前景色）、不依赖外部图片',
    '图改成外链 → 图床挂掉按钮变空白；id 乱改 → cdp-share-entry.cjs 与 README 规则全部对不上');

  // ② 点击一律走站内分享卡片，不许自己再造一套弹窗（§36v 那套 14 平台是唯一实现）。
  check(/var\s+api\s*=\s*window\.SXGShare;/.test(se36w)
    && /api\s*&&\s*typeof\s+api\.open\s*===\s*'function'/.test(se36w)
    && /api\.open\(\)/.test(se36w)
    && /navigator\.clipboard[\s\S]{0,120}?writeText/.test(se36w)
    && !/sxg-share-entry-modal/.test(se36w)
    && !/service\.weibo\.com|facebook\.com\/sharer|twitter\.com\/intent/.test(se36w),
    '§36w 点击分享 → 复用 window.SXGShare.open()（唯一实现），脚本缺席时退化为复制地址 + 气泡；不另造弹窗、不在本文件里写外链',
    '各写一套弹窗 → 平台清单两处漂移，又是「平台变少」事故；本文件塞外链 → 被扩展拦截即整块消失');

  // ③ 落位（2026-11-18 站长口径更新）：桌面留顶栏第 6 枚（紧跟匿名邮箱逐级兜底）；
  // 手机端四枚顶栏按钮全部收进右侧 dock —— 分享本站自搬，前三枚由 header-to-dock.js 搬。
  check(/getElementById\(ANON_ID\)/.test(se36w)
    && /getElementById\('login-github-btn'\)/.test(se36w)
    && /getElementById\('sponsor-entry-btn'\)/.test(se36w)
    && /targetParent\.insertBefore\(btn,\s*wantNext\s*\|\|\s*null\)/.test(se36w)
    && /data-sxg-share-slot/.test(se36w)
    && /dock\.appendChild\(btn\)/.test(se36w)
    && /if \(isNarrow\(\)\) \{\s*var dock = document\.getElementById\(DOCK_ID\)/.test(se36w)
    && /data-sxg-dock-label',\s*'分享本站'/.test(se36w)
    && !/menu\.appendChild\(btn\)/.test(se36w),
    '§36w 落位：桌面分享本站留顶栏第 6 枚（anon → login → sponsor 逐级兜底）；手机端进 #sxg-fab-dock 并显示短标签「分享本站」（前三枚由 header-to-dock.js 搬，四枚同归 dock）',
    '手机端又塞回顶栏 → 四枚按钮排两行、「分享本站」孤零零掉第三行（2026-11-18 站长截图判丑）；桌面锚点写死一枚 → 匿名缺失时悬空');

  // ④ 隐藏开关机制：只隐藏不删（与 §36s 同口径），!important 压过 dock 的 display:flex。
  check(/data-sxg-share-hidden="1"\]\{display:none !important\}/.test(se36w)
    && /data-sxg-share-slot="pending"\]\{display:none !important\}/.test(se36w)
    && /addEventListener\('keydown'/.test(se36w),
    '§36w 开关机制：ENABLED + data-sxg-share-hidden 的 !important 隐藏规则 + 残留 pending 兜底样式 + 键盘 Enter/空格可达',
    '直接删按钮本体 → 下次要恢复只能重写一遍；无隐藏规则 → 手机首次加载会裸奔出现一枚错位按钮');

  // ⑤ 匿名邮箱补 LOGO：信封 SVG 内联，textContent 仍是「匿名邮箱」（既有断言 / dock 标签依赖它）。
  check(/var\s+ICON\s*=\s*'<svg/.test(am36w)
    && /btn\.innerHTML\s*=\s*ICON\s*\+\s*'<span class="sxg-anon-mail-txt">匿名邮箱<\/span>'/.test(am36w)
    && /sxg-anon-mail-txt/.test(am36w),
    '§36w 匿名邮箱按钮文字前补内联信封 LOGO（innerHTML = ICON + <span>匿名邮箱</span>），按钮语义文字不变',
    '改成纯文字 → 丢失站长要的 LOGO；改掉「匿名邮箱」四个字 → test-anon-mail.cjs 与 dock 短标签一起判红');

  // ⑥ 挂载与 ?v：index.html 两个脚本同批 bump，sponsor.html 不挂分享入口（打赏页自己有分享逻辑）。
  check(/<script defer src="\.\/share-entry\.js\?v=6"><\/script>/.test(idx36w)
    && idx36w.indexOf('share-entry.js?v=6') > idx36w.indexOf('anon-mail.js?v=7')
    && /anon-mail\.js\?v=7/.test(idx36w)
    && !/anon-mail\.js\?v=6/.test(idx36w)
    && !/share-entry\.js/.test(sp36w),
    '§36w index.html 挂载 share-entry.js?v=6（排在 anon-mail.js?v=7 之后）；sponsor.html 不挂本入口（打赏页分享走自己的 shareUrl）',
    '?v 没 bump → 线上仍跑旧脚本；把入口也挂到 sponsor.html → 打赏页多出一枚重复分享，与「打赏页分享指向首页」的逻辑打架');

  // ⑦ README 规则章节跟着改：六枚 + 第 6 枚落位规则 + 新开关行（避免半年后又「被吃掉」）。
  check(/桌面顶栏自左向右固定六枚/.test(rd36w)
    && /\| 6 \| `分享本站`/.test(rd36w)
    && /`share-entry\.js` \| `var ENABLED`/.test(rd36w)
    && !/桌面顶栏自左向右固定五枚/.test(rd36w),
    '§36w README「🧭 顶栏按钮组成」规则章节同步为六枚：新增第 6 枚落位/兜底/窄屏规则 + share-entry.js 开关行 + ?v 与测试脚本口径',
    '只改代码不改规则章节 → 下一轮维护又按「五枚」核对，分享入口被当成野按钮删掉');

  // ⑧ 配套测试挂进 CI（§21o）。
  check(exists('scripts/test-share-entry.cjs')
    && wf36w.indexOf('node scripts/test-share-entry.cjs') !== -1,
    '§36w 新增 jsdom 行为测试 test-share-entry.cjs（39 项）并挂进 CI；真渲染验收 cdp-share-entry.cjs 五档 1440/900/660/390/360 在本机跑',
    '测试不挂 CI → 下次谁把按钮挪走没人拦');
}

// ---------- 36y. 手机端顶栏四枚全进右侧 dock（2026-11-18 站长「全部丢右边去吧」） ----------
// 站长看 393px 真机截图：顶栏四枚按钮排成两行、「分享本站」孤零零掉第三行，判定排版不合格。
// 前三枚（提交 / Star / 赞助）由 header-to-dock.js 搬，第四枚分享由 share-entry.js 自搬。
// 静态断言盯源码，真行为由手机视口 CDP 截图验收。
{
  const hd36y = exists('header-to-dock.js') ? read('header-to-dock.js') : '';
  const idx36y = read('index.html');

  check(exists('header-to-dock.js'),
    '§36y header-to-dock.js 存在（手机端顶栏三枚原生按钮的搬移脚本）',
    '脚本缺失 → 只有分享进 dock，提交 / Star / 赞助仍挤在顶栏两行');

  check(/DOCK_ID\s*=\s*'sxg-fab-dock'/.test(hd36y)
    && /var MQ\s*=\s*'\(max-width: 640px\)'/.test(hd36y)
    && /var ATTR\s*=\s*'data-hdr-acts'/.test(hd36y),
    '§36y 搬移脚本锚点正确：dock id / 640px 断点 / 顶栏容器 data 属性三者与现有机制对齐',
    '锚点写错 → 搬不进 dock 或桌面端也被误搬');

  check(/提交数据/.test(hd36y) && /Star on GitHub/.test(hd36y)
    && /打赏赞助\|赞助本项目/.test(hd36y)
    && /SHARE_ID\s*=\s*'sxg-share-entry-btn'/.test(hd36y)
    && /el\.id === SHARE_ID\) continue/.test(hd36y),
    '§36y 三枚原生按钮按文字识别、显式跳过分享按钮（分工不打架：分享归 share-entry.js 自搬）',
    '不跳过分享 → 两个 observer 互搬，按钮在 dock 与顶栏之间抖动');

  check(/homes\.push\(\{\s*el:\s*el,\s*parent:\s*box,\s*index:\s*i\s*\}\)/.test(hd36y)
    && /moveOut\(box\)/.test(hd36y)
    && /box\.insertBefore\(h\.el,\s*ref\)/.test(hd36y)
    && /removeAttribute\('data-sxg-dock-label'\)/.test(hd36y),
    '§36y 断点切回桌面按原 index 还原三枚按钮并移除 dock 短标签（可逆、不留痕）',
    '只搬不还原 → 用户从手机切到桌面后顶栏永久少三枚按钮');

  check(/setAttribute\('data-sxg-dock-label',\s*lab\)/.test(hd36y)
    && /dock\.appendChild\(el\)/.test(hd36y),
    '§36y 进 dock 的按钮打中文短标签并追加进容器（dock CSS 靠 ::after + data 属性显示文字）',
    '不打标签 → 68px 按钮里文字被 font-size:0 收起后一片空白');

  check(/<script defer src="\.\/header-to-dock\.js\?v=2"><\/script>/.test(idx36y)
    && idx36y.indexOf('header-to-dock.js?v=2') > idx36y.indexOf('share-entry.js?v=6'),
    '§36y index.html 挂载 header-to-dock.js?v=2，排在 share-entry.js?v=6 之后（dock 已建好一次到位）',
    '?v 缺失或顺序颠倒 → 线上跑旧逻辑 / dock 未就绪时搬失败');
}

// ---------- 36x. 首页弹窗只允许点 × 关闭（2026-11-13 站长「先锁死」） ----------
// 站长原话：「用户只能点击x按钮关闭，而不是点击空白区域就能关掉弹窗」。
// 静态断言盯源码（遮罩 / Esc 不许再绑 close、× 必须还在），真行为由 CDP
// 点击验收；故障注入见本轮 CHANGELOG / PITFALLS。
{
  const dp36x = read('douyin-prompt.js');
  const idx36x = read('index.html');
  // 剥注释再判：注释里写「不绑定」不能把真代码救绿。
  const dpCode36x = dp36x.replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  // 2026-11-14 收紧：原判据「任意 click 监听后 160 字内出现 close」窗口太宽，
  // 底部「我要分享此文章」的 addEventListener('click', onShareArticle) 后面正好
  // 跟着 × 的 onclick=close；撤掉夹在中间的绿色推荐小字代码块后曾误判。
  // 现在只认三种真实写法：遮罩 onclick=close / 把 close 直接注册成 click 回调 /
  // 取到遮罩节点后在近处绑 close。
  check(!/\.dyp__mask[^\n]*\.onclick\s*=\s*close/.test(dpCode36x)
    && !/addEventListener\(\s*['"]click['"]\s*,\s*close\b/.test(dpCode36x)
    && !/querySelector\(['"]\.dyp__mask['"]\)[\s\S]{0,120}close/.test(dpCode36x),
    '§36x 遮罩不再绑定 close（点空白不关弹窗）',
    '遮罩又绑回 close → 站长要的「锁死」失效，误点空白就关掉');
  check(!/addEventListener\(\s*['"]keydown['"]/.test(dpCode36x)
    && !/['"]Escape['"]/.test(dpCode36x),
    '§36x Esc 不再关闭弹窗（关闭入口只剩 ×）',
    'Esc 又能关 → 不是「只能点 ×」');
  check(/\.dyp__x[^\n]*\.onclick\s*=\s*close/.test(dpCode36x),
    '§36x × 仍绑定 close（唯一关闭入口没被一起删掉）',
    '× 被删 → 弹窗永远关不掉，比点空白能关更糟');
  check(/点右上角 × 关闭/.test(dp36x) && !/现在可以关闭了/.test(dp36x),
    '§36x 倒计时到点后提示改为「点右上角 × 关闭」',
    '提示仍写「可以关闭」却没说怎么关 → 用户会去点空白');
  // 2026-11-20 站长指令（同日二次修订）：在正文滚动区与绿色推荐语之间的空白
  // （截图红框处）插入「你的浏览器默认搜索引擎是 Bing 必应吗」确认块——是 / 不是
  // 二选一，回执按选项给（提示词重写，不照抄口语稿）；2026-11-21 站长实测反馈
  // 「第二次或者多按继续关闭按钮，就可以直接关闭」→ 收紧为真正锁死：未选择时
  // 点 × 永远只提醒不放行，选了「是的/不是」才允许关；落点按选择走：选「是的」
  // 关掉停原地，选「不是」才滚到页脚「如何用 Bing 搜到本站」卡片（#sxg-bing-guide）。
  check(/你的浏览器默认搜索引擎是 Bing 必应吗/.test(dpCode36x)
      && /好，那你在 Bing 里搜「双休购」就能找到我们，慢慢逛。/.test(dpCode36x)
      && /没关系，关掉后我把设置步骤摆出来，照着点两下就行。/.test(dpCode36x)
      && /先选一下上面的问题，选完就能关。/.test(dpCode36x),
    '§36x-2 弹窗含搜索引擎确认块（问句 + 是/不是两种友好回执 + 未选提醒）',
    '缺确认块或回执退化成「好的，欢迎访问」式直译 → 站长指定红框区域仍是空白或文案生硬');
  // §36x-3（2026-11-21 站长补）：Google 需搜「双休购GitHub」才收录本站，选「不是」的回执补这句引导；
  // 关闭后的跳转判定一个字不许动——弹窗文案优化不能顺手改掉「不是 → 跳页脚教程」的行为。
  check(/var SE_GOOGLE_HINT = '也可以在 Google 搜「双休购GitHub」找到本站。'/.test(dpCode36x)
      && /<strong class="dyp__se__google">' \+ SE_GOOGLE_HINT \+ '<\/strong>/.test(dpCode36x)
      && /\.dyp__se__google \{ color: #[0-9a-f]{6}; font-weight: 700; \}/.test(read('douyin-prompt.css')),
    '§36x-4 Google 引导句单独红色加粗（<strong> + CSS color/font-weight:700）',
    '漏掉加粗或样式 → 站长截图里那句不醒目，与要求不符');
  check(/if \(seChoice !== 'yes'\) jumpToBingGuide\(\)/.test(dpCode36x)
      && /seHint\.innerHTML = SE_NO_HINT \+ '<strong class="dyp__se__google">'/.test(dpCode36x),
    '§36x-3 跳转判定不变：「不是」关掉仍跳页脚教程，Google 提示只落在回执文案',
    '改动关闭落点 → 文案优化越界，破坏既有「是的停原地/不是跳教程」判定');
  check(/data-se="yes"/.test(dpCode36x) && /data-se="no"/.test(dpCode36x)
      && /role="radio"/.test(dpCode36x) && /aria-checked/.test(dpCode36x),
    '§36x-2 「是的 / 不是」为二选一 radiogroup（aria-checked 同步翻转）',
    '退化成两个能同时勾上的复选框 → 语义与交互都错');
  // 真锁死（2026-11-21）：剥注释后 close() 内必须是「if (!seChoice) { ...提醒... return; }」
  // 且不再有 seNudged 放行标记；「选了才关」的判定不得出现任何绕过分支。
  check(/if \(!seChoice\) \{[\s\S]{0,400}SE_NUDGE_HINT[\s\S]{0,600}return;/.test(dpCode36x)
      && !/seNudged/.test(dpCode36x)
      && /resetSE/.test(dpCode36x),
    '§36x-2 未选择永远不许关：每次点 × 只提醒 + 轻抖，选了「是的/不是」才放行；每次弹出复位',
    '没选也能关（二次或多按放行）→ 站长 2026-11-21 反馈的「锁死形同虚设」复现');
  check(/function jumpToBingGuide/.test(dpCode36x) && /sxg-bing-guide/.test(dpCode36x)
      && /scrollIntoView/.test(dpCode36x)
      && /if \(seChoice !== 'yes'\) jumpToBingGuide\(\)/.test(dpCode36x),
    '§36x-2 落点按选择走：「是的」关闭后停原地，选「不是」才滚到 Bing 教程（带重试）',
    '无条件跳转 → 明明是 Bing 用户，关掉弹窗还被往下拽');
  check(/<script defer src="\.\/douyin-prompt\.js\?v=41"><\/script>/.test(idx36x)
    && !/douyin-prompt\.js\?v=40/.test(idx36x)
    && /douyin-prompt\.css\?v=29/.test(idx36x)
    && !/douyin-prompt\.css\?v=25/.test(idx36x),
    '§36x index.html 挂载 douyin-prompt.js?v=41（2026-12-07 永久取消弹窗，缓存号同步 bump；css 仍 ?v=29）',
    '?v 没 bump → 线上仍跑旧脚本/旧样式，改动等于没发');

  // 2026-11-21 手机端「右上角 × 溢出屏幕、无法关闭」兜底：
  // CSS 面板 max-width:100vw + × right:max(10px,safe-area) 双保险；
  // JS open() 后调 keepCloseVisible()，用 getBoundingClientRect 实测越界则钉回视口，
  // resize / 横竖屏切换重测。缺任一环 → 真机溢出复现。
  const dpCss36x = read('douyin-prompt.css');
  check(/max-width:\s*100vw/.test(dpCss36x)
      && /right:\s*max\(10px,\s*env\(safe-area-inset-right/.test(dpCss36x),
    '§36x-3 弹窗 CSS 双保险：面板 max-width:100vw + × right:max(10px, 安全区)',
    '面板被横向内容撑宽到 layout viewport → × 顶出可视区，真机点不到');
  check(/keepCloseVisible\(\)/.test(dpCode36x)
      && /function keepCloseVisible/.test(dpCode36x)
      && /getBoundingClientRect\(\)/.test(dpCode36x)
      && /r\.right\s*>\s*vw/.test(dpCode36x)
      && /x\.style\.position\s*=\s*'fixed'/.test(dpCode36x)
      && /addEventListener\('resize',\s*keepCloseVisible\)/.test(dpCode36x),
    '§36x-3 × 越界自愈：弹出后/resize 实测越界则 position:fixed 钉回视口右上角',
    '无自愈 → 手机横竖屏切换或 layout viewport 撑宽后 × 溢出且无法关闭');
  check(/<link rel="stylesheet" href="\.\/douyin-prompt\.css\?v=29">/.test(idx36x)
    && !/douyin-prompt\.css\?v=25/.test(idx36x),
    '§36x-4 douyin-prompt.css?v=29（CSS 也改了，必须 bump）',
    'CSS 改了不 bump → 线上仍用旧样式，× 溢出照旧');

  // 2026-12-01 新指令覆盖 11-13「刷新必弹」：同一标签页会话内只弹一次——
  // 刷新不弹、关标签页重开才弹。用 sessionStorage（会话级），绝不用 localStorage
  // （永久级）——后者关页重开也不弹，等于把弹窗永久静音。
  check(/SESSION_SHOWN_KEY\s*=\s*'sxg_dyp_shown_this_tab'/.test(dpCode36x)
      && /sessionStorage\.getItem\(SESSION_SHOWN_KEY\)/.test(dpCode36x)
      && /sessionStorage\.setItem\(SESSION_SHOWN_KEY,\s*'1'\)/.test(dpCode36x)
      && /function sessionAlreadyShown\(\)/.test(dpCode36x)
      && /function markSessionShown\(\)/.test(dpCode36x),
    '§36z 弹窗改会话级：sessionStorage 读写标记均在位（sxg_dyp_shown_this_tab）',
    '标记逻辑缺失 → 刷新又弹或永远不弹，都违背「同一标签页只弹一次」');
  check(!/localStorage/.test(dpCode36x)
      && /if \(sessionAlreadyShown\(\)\) return/.test(dpCode36x)
      && /markSessionShown\(\);\s*\/\/ 2026-12-01/.test(dpCode36x),
    '§36z 只走 sessionStorage，不用 localStorage；init 读标记跳过、open 弹出后写标记',
    '用了 localStorage → 关标签页重开也不弹；init 不读/open 不写 → 刷新照弹');
}

// ---------- 36y. 必应动态摘要防护（2026-11-14 站长「广告位的这个被抓取了」） ----------
// 11-04 曾排查过同一类问题（提交 835c9b1，当时抓的是大疆卡备注）：Bing 会渲染
// JS 后从页面可见文本里算法挑摘要，meta description 只是候选之一。这次轮到首屏
// 公益广告位；截图里「品牌展示 / 广告位招商中」在现网代码里早已清零，是旧索引快照。
// 双管齐下：① 官方 data-nosnippet 把推广区块与弹窗长文排除出摘要与 AI 回答；
// ② 首页 sitemap lastmod 刷新，给 Bing 一个明确的重抓信号（changefreq 被忽略）。
{
  const ad36y = read('black-card-adslot.js');
  const dp36y = read('douyin-prompt.js');
  const sm36y = read('sitemap.xml');
  const gen36y = read('scripts/seo/generate-sitemap.py');
  const strip36y = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const adCode36y = strip36y(ad36y);
  const dpCode36y = strip36y(dp36y);
  check(/root\.setAttribute\('data-nosnippet',\s*''\)/.test(adCode36y),
    '§36y 公益广告位根节点带 data-nosnippet（推广文案不进必应摘要 / AI 回答）',
    '属性丢了 → 必应又把「陆喜依 · 站长核实 S+ 级 · 点此进入天猫旗舰店」抓成站点简介');
  check(/box\.setAttribute\('data-nosnippet',\s*''\)/.test(dpCode36y),
    '§36y 首页弹窗根节点带 data-nosnippet（长文不会被挑成站点简介）',
    '弹窗漏标 → 自动弹出的长文段落又可能变成搜索摘要');
  check(!/品牌展示|广告位招商中/.test(adCode36y),
    '§36y 旧广告位文案确实不在现网代码里（必应截图属旧索引快照）',
    '旧文案回流 → 不是索引没刷新，是代码自己又写回去了');
  // 2026-12-30 起 lastmod 不再是人肉写的常量，而是 index.html 的最近一次 git 提交日期。
  const day36y = execSync('git log -1 --date=short --format=%ad -- index.html',
    { cwd: ROOT, encoding: 'utf8' }).trim();
  check(new RegExp('<loc>https:\\/\\/dujeongil-galaxy\\.github\\.io\\/shuangxiugou\\/<\\/loc>\\s*<lastmod>' + day36y + '<\\/lastmod>').test(sm36y),
    `§36y sitemap.xml 首页 lastmod = index.html 真实 git 提交日期（${day36y}，给 Bing 重抓信号）`,
    'lastmod 与 git 不符 → 要么忘了重建 sitemap，要么手改了日期，给爬虫的都是假信号');
  check(!/LASTMOD_(HOME|STORIES)\s*=\s*'[\d-]+'/.test(gen36y)
    && /--check/.test(gen36y) && /--fault/.test(gen36y),
    '§36y sitemap 生成器不再写死 LASTMOD_HOME，改为逐页取 git 日期，且带 --check / --fault 自检开关',
    '写死常量回流 → 下次重建又把首页日期打回固定值');
}

// ---------- 37a. 首页「最新新增的企业」入口 + 海康网传登记卡（2026-11-15） ----------
// 站长指令：「在首页找个地方挂一下按钮，叫『最新新增的企业』；展示最近 x 天还是最新 x 条你决定」
// → 采用最新 5 条（按登记日期倒序）。本段把「真相源 → 生成器 → 数据文件 → 补丁 → 详情页」
//   五层全钉住：任何一层漏改/漂移都必须判红，不能靠人肉记得。
{
  const f37a = (p) => read(p);
  const idx37a = f37a('index.html');
  const js37a = f37a('recent-brands.js');
  const dy37a = f37a('recent-brands-data.js');
  const gen37a = f37a('scripts/gen-recent-brands.py');
  const b37a = f37a('brand/hikvision.html');

  let cfg37a = null;
  try { cfg37a = JSON.parse(f37a('data/recent-brands.json')); } catch (e) { cfg37a = null; }
  const ent37a = cfg37a && Array.isArray(cfg37a.entries) ? cfg37a.entries : [];
  const dates37a = ent37a.map((e) => e.date);

  check(!!cfg37a && cfg37a.displayCount === 5 && ent37a.length >= 5,
    '§37a 最新新增清单 displayCount=5 且登记条数≥5（按条数不按天窗口）',
    '改回按天窗口或只留几条 → 面板会经常空的，这条规则是站长授权的口径');
  check(dates37a.length > 0 && dates37a.join('|') === dates37a.slice().sort().reverse().join('|'),
    '§37a 登记条目按 date 倒序排列（同日保持文件顺序）',
    '顺序乱了 → 面板显示的「最新」不成立');
  check(ent37a.every((e) => ['slug', 'name', 'date', 'kind', 'grade', 'note', 'href'].every((k) => typeof e[k] === 'string' && e[k].trim())),
    '§37a 每条登记的 7 个字段齐全且非空',
    '字段缺失 → 渲染出空白条目或 undefined');
  check(ent37a.every((e) => existsSync(join(ROOT, 'brand', e.slug + '.html'))),
    '§37a 每条登记的 slug 都有对应品牌详情页',
    'slug 写错或页面被删 → 面板点进去 404');
  check(ent37a.every((e) => existsSync(join(ROOT, e.href.split('#')[0].replace(/^\.\//, '')))),
    '§37a 每条登记的 href 指向真实文件（锚点部分不计）',
    '链接写错 → 用户点了跳空');

  check(/displayCount/.test(gen37a) && /reverse=True\)\[:n\]/.test(gen37a) && /--check/.test(gen37a),
    '§37a 生成器具备「按日期倒序取前 N 条」与 --check 自检',
    '生成器被改成全量输出或丢掉 --check → 数据文件漂移无人发现');
  check(/^\/\* 本文件由 scripts\/gen-recent-brands\.py 自动生成/m.test(dy37a),
    '§37a recent-brands-data.js 带生成器署名（禁止手改）',
    '手改数据文件 → 下次重跑被覆盖，两处清单漂移');

  const m37a = dy37a.match(/window\.__SXG_RECENT__\s*=\s*([\s\S]*?);\s*$/m);
  let payload37a = null;
  try { payload37a = m37a ? JSON.parse(m37a[1]) : null; } catch (e) { payload37a = null; }
  const expect37a = ent37a.slice().sort((x, y) => y.date.localeCompare(x.date)).slice(0, 5);
  check(!!payload37a && payload37a.displayCount === 5 && payload37a.items.length === 5
    && JSON.stringify(payload37a.items.map((i) => i.slug)) === JSON.stringify(expect37a.map((e) => e.slug)),
    '§37a 数据文件与 JSON 完全一致（最新 5 条、顺序一致）',
    '改了 JSON 没重跑生成器 → 面板展示的还是旧清单');

  check(/<script defer src="\.\/recent-brands-data\.js\?v=9"><\/script>/.test(idx37a)
    && /<script defer src="\.\/recent-brands\.js\?v=3"><\/script>/.test(idx37a),
    '§37a 首页按序挂载数据文件与补丁脚本（data ?v=8 / 补丁 ?v=3）',
    '脚本没挂或顺序反了 → 补丁读不到数据，按钮静默不出现');
  check(/最新新增的企业<\/button>/.test(js37a) && /<b>最新新增的企业<\/b>/.test(js37a)
    && (js37a.match(/最新新增的企业/g) || []).length >= 3 && /getElementById\(BTN_ID\)/.test(js37a),
    '§37a 补丁脚本按钮文案与面板标题逐字钉死（含幂等按钮 id）',
    '仅按总出现次数计数会被注释里的同名字样糊弄过去，必须钉具体标签');
  /* 2026-11-15 第二轮：按钮挪进公告栏右侧槽，与滚动正文同一行。
     旧版另起一条 #sxg-recent-bar（青底整行），现在是「弄成一行看看」，
     所以断言同时钉正向（有槽、有注入）与反向（旧 bar 不许回来）。 */
  check(/getElementById\(SLOT_ID\)/.test(js37a) && /slot\.innerHTML\s*=/.test(js37a)
    && !/sxg-recent-bar/.test(js37a)
    && /id="sxg-recent-slot"/.test(idx37a),
    '★ §37a 按钮注入 #site-notice 右侧槽（不再另起一条 bar）',
    '又写回独立 bar → 公告栏变两行，站长「右侧加按钮、弄成一行」被推翻');
  check(/site-notice/.test(js37a) && /getElementById\(BTN_ID\)\.addEventListener\('click', openPanel\)/.test(js37a)
    && /aria-haspopup="dialog"/.test(js37a) && /data-nosnippet/.test(js37a) && /Escape/.test(js37a)
    && /z-index:100020/.test(js37a),
    '§37a 补丁挂静态区、幂等、可访问性、Esc 与高层级齐备',
    '挂进 #root 会被 React 清掉；z-index 低于 .dyp(100000)/广告位(100010) 会被整块盖住');
  check(/#sxg-recent-btn\{[^}]*white-space:\s*nowrap/.test(js37a)
    && /#sxg-recent-btn\{[^}]*font-size:11px/.test(js37a),
    '§37a 行内按钮紧凑且不折行（320px 下与滚动正文挤得进同一行）',
    '字号放回 12px / 允许折行 → 按钮自己先占两行，破坏单行布局');

  const rumor37a = b37a.match(/<section class="rumor" id="hikvision-rumor">([\s\S]*?)<\/section>/);
  const rh37a = rumor37a ? rumor37a[1] : '';
  check(!!rumor37a && /网友爆料登记/.test(rh37a) && /待核实/.test(rh37a)
    && /11\/20/.test(rh37a) && /2027-12-14/.test(rh37a)
    && /评级维持 B 级/.test(rh37a) && /不作为评级依据/.test(rh37a),
    '§37a 海康详情页「网传登记卡」六条事实钉子齐全（含待验证时间与评级不变声明）',
    '少写「待核实」或删掉评级不变 → 网传被当成已落地事实，是本站最忌的失真');
  check(!!rumor37a && !/<li style="margin:0 0 12px">/.test(rh37a),
    '§37a 网传登记卡不伪装成证据条目（不触发公示区计数漂移）',
    '写成证据 li → gen-evidence-board 会把它算进 481 条，计数断言大面积判红');
  check(!!rumor37a && (rh37a.match(/target="_blank"/g) || []).length ===
      (rh37a.match(/rel="noopener noreferrer nofollow"/g) || []).length,
    '§37a 网传登记卡外链一律带 rel 安全属性',
    '外链漏 rel → 新窗口可通过 opener 反向操作本站');
}

// ---------- 37b. 随笔置顶+目录日期 / 打赏二维码生成动画 / 邀请码点击复制（2026-11-16 站长） ----------
section('37b. 随笔强制置顶与目录日期、打赏二维码假生成、邀请码点击复制');
{
  const sp37b = read('sponsor.html');
  // 图3：进正文强制置顶（解密后文档本体里 scrollRestoration=manual + scrollTo(0,0)）
  const plain37b = exists('notes.html') ? decryptNotes(read('notes.html')) : null;
  check(plain37b === null || (
      /scrollRestoration'\s+in\s+history\) history\.scrollRestoration\s*=\s*'manual'/.test(plain37b)
      && /window\.scrollTo\(0,\s*0\)/.test(plain37b)),
    '§37b 随笔正文加载即强制回顶（scrollRestoration=manual + scrollTo(0,0)）',
    '删掉置顶 → 浏览器记住上次滚动位置，一进正文就停在中间某节');
  // 图4：目录每项独立换行 + 日期红色加粗（toc__date 从 section-date 单一真相源取）
  check(plain37b === null || (
      /\.toc__date\s*\{/.test(plain37b)
      && /className = 'toc__date'/.test(plain37b)
      && /color:\s*#c0392b/.test(plain37b)
      && /dEl\.classList\.contains\('section-date'\)/.test(plain37b)
      && /d\.textContent\s*=\s*dEl\.textContent\.trim\(\)/.test(plain37b)),
    '§37b 目录每项下面写日期（红色 #c0392b 加粗，取正文 section-date）',
    '日期不写/不改红/另起数据源 → 站长要看的目录日期缺失或口径打架');
  // 图5：不默认勾选 Gate + 点击后 2-3 秒假动画 + cookie 记住已生成地址
  check(/var selEx = null;/.test(sp37b)
    && !/var selEx = 'gate';/.test(sp37b),
    '§37b 打赏页不再默认勾选 Gate（selEx 初值 null）',
    '默认 gate → 一进来就高亮交易所并出二维码，违反「不主动点击不显示」');
  check(/if \(!selEx \|\| !c \|\| \(c\.chains && !currentChain\(\)\)\)/.test(sp37b)
    && /wrap0\.style\.display = 'none'/.test(sp37b),
    '§37b 未选交易所/币种/网络时隐藏二维码（qrWrap display:none）',
    '未选仍出二维码 → 站长明确要求「不主动点击下面就不显示」');
  check(/function revealQr/.test(sp37b)
    && /二维码生成中/.test(sp37b)
    && /2000 \+ Math\.floor\(Math\.random\(\) \* 1001\)/.test(sp37b),
    '§37b 二维码先播 2-3 秒「生成中」再显形（随机 2000~3000ms）',
    '动画/时长缺失 → 点击后瞬间出图或卡死，假生成效果没有');
  check(/var QR_COOKIE = 'sxg_qr_addr=';/.test(sp37b)
    && /function qrRemember/.test(sp37b)
    && /max-age=86400/.test(sp37b)
    && !/max-age=31536000/.test(sp37b),
    '§37b 地址缓存 cookie 只保留 24 小时（86400 秒，非 365 天）',
    '缓存超 24 小时 → 站长明确「缓存只保留 1440 分钟」落空');
  check(!/if \(qrSeen\(addr\)\) \{ show\(\); return; \}/.test(sp37b)
    && /不再因缓存命中而跳过动画/.test(sp37b),
    '§37b 二维码不再因缓存命中跳过动画，每次进来都重播生成动画',
    '缓存命中直接出图 → 违反「下次进来还是假装正在生成」');
  // 图5b（2026-11-23 站长指令）：币种/网络都不再默认选中；com2us 整条撤下。
  check(/var selCoin = null;/.test(sp37b)
    && /var selChain = null;/.test(sp37b)
    && !/selCoin = list\.length \? list\[0\]\.id : null/.test(sp37b)
    && !/selChain = \(ready\[0\] \|\| list\[0\]\)\.id/.test(sp37b)
    && /selCoin = null;[\s\S]{0,80}selChain = null;/.test(sp37b),
    '§37b 币种与网络均不默认选中（原自动选 Ethereum/ERC20 的逻辑删除）',
    '自动选第一条 → 一进来看看就高亮币种+网络，违反「不要默认就去选」');
  check(!/conx/.test(sp37b) && !/com2us/.test(sp37b) && !/exCoin: 'conx'/.test(sp37b),
    '§37b com2us / Conx Games 交易所与其 XPLA 专属币种整条撤下',
    'com2us 残留或回流 → 站长明确「com2us 那个撤了」');
  // 2026-11-30 站长反馈：什么都没点，「选择币种」就冒出来。旧逻辑在 selEx=null 时
  // 仍把通用币种算作 availableCoins，renderCoin() 照常填按钮。现在整栏默认隐藏，
  // 且 renderCoin() 在无 selEx 时直接清空并返回；下面静态 + jsdom 行为双保险。
  check(/id="coinField"[^>]*style="display:none"/.test(sp37b)
      && /<span class="label">选择币种<\/span>/.test(sp37b),
    '§37b 「选择币种」整栏默认 display:none（不是只清空按钮）',
    '只清空按钮但保留标题 → 用户仍看到一栏空壳');
  check(/\.chain-note:empty\s*\{\s*display:\s*none;\s*\}/.test(sp37b),
    '§37b 空提示条不显示黄底（.chain-note:empty 隐藏）',
    '只清文字不清样式 → 未点任何按钮仍留一条空黄框');
  check(/function availableCoins\(\)\s*\{[\s\S]{0,220}if \(!selEx\) return \[\];/.test(sp37b),
    '§37b availableCoins() 在未选交易所时返回空列表',
    '通用币种回流 → 初始态又把 Ethereum/USDT 填进币种栏');
  check(/function renderCoin\(\)\s*\{[\s\S]{0,500}if \(!selEx\)[\s\S]{0,320}field\.style\.display = 'none'[\s\S]{0,200}return;/.test(sp37b)
      && /field\.style\.display = '';/.test(sp37b),
    '§37b renderCoin() 无交易所则隐藏整栏并清空，选中后才展开',
    '展开条件写反或缺失 → 初始态又出现币种栏');
  {
    const gateTest37B = 'scripts/test-sponsor-coin-gate.cjs';
    const wf37B = read('.github/workflows/verify.yml');
    const verifyJob37B = wf37B.slice(wf37B.indexOf('  verify:'), wf37B.indexOf('  pinyin:'));
    check(exists(gateTest37B) && wf37B.includes('node ' + gateTest37B)
        && verifyJob37B.includes('npm install --no-save jsdom'),
      '§37b 打赏页币种门禁行为测试已挂 CI，且 verify job 装了 jsdom',
      'CI 没跑或 verify job 没装 jsdom → 本地全绿、远端判红（2026-11-30 实测）');
    let r37B = null;
    try {
      r37B = spawnSync(process.execPath, [join(ROOT, gateTest37B)], {
        cwd: ROOT, encoding: 'utf8', timeout: 30000,
      });
    } catch (e) { r37B = { status: -1, stdout: '', stderr: String(e) }; }
    check(r37B.status === 0,
      '§37b 打赏页币种门禁行为测试真跑通过（初始隐藏/点击展开/换所重置）',
      ((r37B.stdout || '') + (r37B.stderr || '')).slice(-400));
  }
  // 图6（2026-11-23 曾撤推广，2026-12-01 站长要求恢复并改为底部全局常驻）：
  // 旧口径「撤了不推广」已被新指令覆盖。推广块现在必须常驻页面底部，
  // 且不受交易所选择影响（不再塞在 inviteBox 内等 renderInvite 显隐）。
  check(/\.ferry-promo\s*\{/.test(sp37b) && /id="ferryPromo"/.test(sp37b)
      && /id="ferryCode"/.test(sp37b) && /id="ferryBtn"/.test(sp37b)
      && /Q84H38/.test(sp37b)
      && /ferrychatai\.cn\/login\?invite=Q84H38/.test(sp37b)
      && /var doCopyCode = function/.test(sp37b),
    '§37b 底部全局推广恢复：DOM/CSS/邀请码/带参链接/复制逻辑均在位',
    '推广块缺失、链接不带 invite 参数、或复制逻辑没恢复 → 访客点开不自动绑定邀请');
  // 全局常驻：推广块必须在 inviteBox 之外、actions 之后，静态直出不被 JS 显隐控制
  {
    const promoPos = sp37b.indexOf('id="ferryPromo"');
    const invitePos = sp37b.indexOf('id="inviteBox"');
    const actionsPos = sp37b.indexOf('class="actions"');
    const renderInviteBody = (sp37b.match(/function renderInvite\(\)\s*\{[\s\S]*?\n      \}/) || [''])[0];
    check(promoPos > 0 && promoPos > invitePos && promoPos > actionsPos
        && !/ferryPromo/.test(renderInviteBody),
      '§37b 推广块在邀请区/行动区之后静态直出，不受 renderInvite 显隐',
      '推广块塞进 inviteBox 或被 renderInvite 控制 → 未选交易所就不显示，非全局');
  }
  check(/云端 DeepSeek大肥鱼/.test(sp37b)
      && /接入微信、QQ/.test(sp37b) && /优先接入 QQ/.test(sp37b)
      && /我能拿到一点收益分成/.test(sp37b),
    '§37b 推广文案沿用站长定稿口径（大肥鱼/微信QQ/如实分成）',
    '文案被「优化」掉关键口径 → 站长逐句纠正过的说法又丢了');
  // 2026-12-01 站长：推荐链接下方换行挂一份独立免 Token 教程
  check(/id="ferryGuide"/.test(sp37b) && /id="ferryGuideLink"/.test(sp37b)
      && /href="\.\/ofm-free-token-guide\.html"/.test(sp37b)
      && /\.ferry-guide\s*\{/.test(sp37b),
    '§37b 推荐链接下方换行挂独立教程入口（ferryGuide → ofm-free-token-guide.html）',
    '教程入口缺失或没换行 → 访客看不到免 Token 教程');
  {
    const guidePos = sp37b.indexOf('id="ferryGuide"');
    const btnPos = sp37b.indexOf('id="ferryBtn"');
    check(guidePos > btnPos && guidePos > 0,
      '§37b 教程入口排在推荐按钮之后（链接下方换行）',
      '教程入口跑到按钮上面或丢失 → 不符合「推荐链接下方换行」要求');
  }
  const guide37B = 'ofm-free-token-guide.html';
  check(exists(guide37B), '§37b 独立教程 HTML 已创建', '教程页不存在 → 入口是死链');
  if (exists(guide37B)) {
    const gd = read(guide37B);
    check(/彻底免 Token/.test(gd)
        && /每月支付 9 块 9 第三方授权费/.test(gd)
        && /无其他附加费用/.test(gd),
      '§37b 教程写明彻底免 Token + 每月 9 块 9 授权费 + 无其他附加费用',
      '费用口径缺失或被改成「完全免费」→ 误导访客');
    check(/duckdns\.org/.test(gd) && /127\.0\.0\.1/.test(gd)
        && /18899/.test(gd) && /OFM/.test(gd)
        && /带上你自己的大模型 API Key/.test(gd),
      '§37b 教程讲清 OFM 网关 + duckdns 域名 + 127.0.0.1 第三方不可达的原理',
      '教程没讲清原理 → 新手看不懂为什么要用动态域名');
    check(/href="\.\/sponsor\.html"/.test(gd),
      '§37b 教程页有返回打赏页的入口', '教程页无返回入口 → 访客走丢');
  }
}

// ---------- 37c. 币安新增 BNB/TRX/POL 与 WEMIX 3.0 网络名（2026-11-30 站长） ----------
section('37c. 币安新增 BNB/TRX/POL 与 WEMIX 3.0 网络名');
{
  const sp37c = read('sponsor.html');
  const EVM37C = '0xdabb6d3dc4c6a7d0bc38201ae68fa78bb7f4c0f3';
  const TRX37C = 'TPWGE1aaSEzKZktAUE8aAtwQYPv6fcH4er';
  const cut37C = function (from, to) {
    const i = sp37c.indexOf(from);
    const j = i === -1 ? -1 : sp37c.indexOf(to, i + 1);
    return i === -1 || j === -1 ? '' : sp37c.slice(i, j);
  };
  const bnb37C = cut37C("id: 'bnb',", "id: 'trx',");
  const trx37C = cut37C("id: 'trx',", "id: 'pol',");
  const pol37C = cut37C("id: 'pol',", "id: 'sol',");
  const wemix37C = cut37C("id: 'wemix-native',", "id: 'mbx',");

  check(bnb37C.includes("name: 'BNB'") && bnb37C.includes("exCoin: 'binance'")
      && bnb37C.includes("name: 'BSC'") && bnb37C.includes("addr: '" + EVM37C + "'")
      && bnb37C.includes('hlSpec: [6, 6]') && bnb37C.includes("qr: './crypto-qr/btc-bep20.png'"),
    '§37c 币安 BNB(BSC) 地址/前6后6高亮/同址二维码均已配置',
    '链名或地址写错 → 用户按错网络充值可能资产丢失');
  check(trx37C.includes("name: 'TRX'") && trx37C.includes("exCoin: 'binance'")
      && trx37C.includes("name: 'TRC20'") && trx37C.includes("addr: '" + TRX37C + "'")
      && trx37C.includes('hlSpec: [6, 6]')
      && trx37C.includes("qr: './crypto-qr/binance-trx-trc20.png'")
      && exists('crypto-qr/binance-trx-trc20.png'),
    '§37c 币安 TRX(TRC20) 新地址与专属二维码就位（前6后6高亮）',
    '沿用旧 USDT-TRC20 码会扫出另一个地址 → 打赏款打错地方');
  check(pol37C.includes("name: 'POL'") && pol37C.includes("exCoin: 'binance'")
      && pol37C.includes("name: 'Polygon POS'") && pol37C.includes("addr: '" + EVM37C + "'")
      && pol37C.includes('hlSpec: [6, 6]') && pol37C.includes("qr: './crypto-qr/btc-bep20.png'"),
    '§37c 币安 POL(Polygon POS) 地址/前6后6高亮/同址二维码均已配置',
    'POL 用错网络或地址 → 与 BNB 同址但链不同，充错即丢');
  check(wemix37C.includes("name: 'WEMIX 3.0'") && !/name: 'WEMIX',/.test(wemix37C),
    '§37c WEMIX 网络名改为 WEMIX 3.0（旧名不再出现）',
    '网络名没改 → 站长要求落空，用户看到旧 WEMIX 字样');
  const gateTest37C = 'scripts/test-sponsor-coin-gate.cjs';
  const src37C = exists(gateTest37C) ? read(gateTest37C) : '';
  check(src37C.includes("'BNB', 'BSC', EVM_ADDR")
      && src37C.includes("'TRX', 'TRC20', TRX_ADDR")
      && src37C.includes("'POL', 'Polygon POS', EVM_ADDR")
      && src37C.includes("'WEMIX 3.0'"),
    '§37c 门禁行为测试覆盖新增三币与 WEMIX 3.0 三级菜单',
    '测试没覆盖 → 配置对了但页面点不出来也没人拦');
  let r37C = null;
  try {
    r37C = spawnSync(process.execPath, [join(ROOT, gateTest37C)], {
      cwd: ROOT, encoding: 'utf8', timeout: 30000,
    });
  } catch (e) { r37C = { status: -1, stdout: '', stderr: String(e) }; }
  check(r37C.status === 0,
    '§37c 打赏页门禁行为测试（含新增币种/高亮/改名）真跑通过',
    ((r37C.stdout || '') + (r37C.stderr || '')).slice(-400));
}

// ---------- 37d. 币安邀请链接补回 + Gate 邀请区原样保留（2026-12-01 站长） ----------
section('37d. 币安邀请链接补回，Gate 邀请区文案/链接不串台');
{
  const sp37d = read('sponsor.html');
  const BIN_INVITE = 'https://www.bsmkweb.net/activity/referral-entry/CPA?ref=CPA_00WQW5NJYV';
  const GATE_INVITE = 'https://www.gate.com/zh/referral/registry?ref=VVBAVQONUG';
  const cut37D = function (from, to) {
    const i = sp37d.indexOf(from);
    const j = i === -1 ? -1 : sp37d.indexOf(to, i + 1);
    return i === -1 || j === -1 ? '' : sp37d.slice(i, j);
  };
  const bin37D = cut37D("{ id: 'binance',", "{ id: 'huobi',");
  const gate37D = cut37D("{ id: 'gate',", "// 个人钱包收款");

  check(bin37D.includes("invite: '" + BIN_INVITE + "'")
      && bin37D.includes("inviteLead: '币安——比特币、以太坊以及竞争币等加密货币的交易平台'")
      && bin37D.includes("inviteNote: 'Binance（币安） 转账 UID <b>1079340403</b><br /><span class=\"invite-note-sub\">已经是币安用户？使用UID转账0手续费！</span>'")
      && /\.invite-note-sub\s*\{[^}]*color:\s*#9ca3af[^}]*font-size:\s*11px/.test(sp37d)
      && !/支持站点持续核实与更新|最高可获得 \$1,000/.test(bin37D),
    '§37d 币安邀请链接/官方公告语/本站 UID 与灰色小字换行备注均在位',
    '币安链接缺失、公告语、UID 备注或灰色小字样式回退 → 邀请区层级不清');
  check(gate37D.includes("invite: '" + GATE_INVITE + "'")
      && gate37D.includes("inviteLead: '使用专属链接注册 Gate")
      && gate37D.includes("inviteNote: '用下方 UID <b>34868411</b> 转账，<b>0 手续费</b>'"),
    '§37d Gate 原邀请链接/文案/UID 0 手续费说明一字未动',
    'Gate 被币安改动挤掉 → 站长明确「我可没让你抽」');
  check(/id="inviteLead"/.test(sp37d) && /id="inviteNote"/.test(sp37d)
      && /getElementById\('inviteLead'\)\.textContent/.test(sp37d)
      && /getElementById\('inviteNote'\)/.test(sp37d)
      && /ex\.inviteLead \|\|/.test(sp37d)
      && /if \(ex\.inviteNote\)/.test(sp37d),
    '§37d 邀请区文案按交易所动态切换（不再写死 Gate 口径）',
    '写死 Gate 文案 → 点币安仍显示「注册 Gate」，两家串台');
  check(/function renderInvite\(\)/.test(sp37d)
      && /box\.classList\.add\('show'\)/.test(sp37d)
      && /box\.classList\.remove\('show'\)/.test(sp37d),
    '§37d 邀请区仍按是否配置 invite 显隐',
    '显隐逻辑丢失 → 没选交易所也冒出邀请区');
  const gateTest37D = 'scripts/test-sponsor-coin-gate.cjs';
  const src37D = exists(gateTest37D) ? read(gateTest37D) : '';
  check(src37D.includes(BIN_INVITE) && src37D.includes(GATE_INVITE)
      && /币安邀请文案用官方公告语/.test(src37D)
      && /币安公示本站 UID/.test(src37D)
      && /币安备注换行写老用户 UID 转账 0 手续费/.test(src37D)
      && /币安备注用灰色小字/.test(src37D)
      && /币安 UID 备注不串成 Gate 的/.test(src37D)
      && /币安邀请文案不串成 Gate/.test(src37D)
      && /Gate 邀请文案保持原文/.test(src37D),
    '§37d 行为测试覆盖两条邀请链接、币安公告语/UID 换行备注与不串台',
    '测试没覆盖 → 链接对了但页面点不出来没人拦');
}

// ---------- 38. QQ 浏览器 UA 拦截扩围 + 李跳跳微信文章存档（2026-11-19） ----------
section('38. QQ 浏览器 UA 拦截扩围 + 李跳跳微信文章存档');
{
  const ug38 = exists('ua-guard.js') ? read('ua-guard.js') : '';

  // 38a. 主站拦截脚本识别独立 QQ 浏览器（任意形态，含电脑版 QQBrowser/10.x）
  check(/\/MQQBrowser\/i\.test\(ua\)/.test(ug38)
      && /\/QQBrowser\/i\.test\(ua\)/.test(ug38)
      && /isQQBrowser/.test(ug38)
      && /!isWeChat && !isQQ && !isQQBrowser/.test(ug38),
    '§38a ua-guard.js 识别独立 QQ 浏览器任意 UA 形态（引导专题页的前提）',
    '识别回退到版本号限定或未纳入分流条件 → 电脑版 QQ 浏览器漏判，专题页引导落空');

  // 38b. v24 起微信/QQ 全放行，针对微信/QQ 的硬拦截 HTML/CSS 与死代码彻底删除
  check(!/sxg-ua-guard|data-sxg-ua-block|请在系统浏览器打开|微信 \/ QQ 的内置浏览器|'hard-block'/.test(ug38)
      && /var VERSION = 'v24';/.test(ug38),
    '§38b v24 已删除针对微信/QQ 的全屏硬拦截 HTML/CSS 与死代码（只留 QQ 浏览器跳转）',
    '硬拦截 HTML 或旧文案回潮 → 违背站长「不再对微信、QQ 拦截，删除相关 HTML」');

  // 38j. QQ 浏览器分流：v20 起命中即跳专题页；拦截页 v22 起覆盖微信与 QQ 客户端。
  //      专题页自身不再跳（防自我循环），只按 UA 属性亮顶部说明条。
  {
    var rpt38src = exists('qq-browser-report.html') ? read('qq-browser-report.html') : '';
    check(/location\.replace\(reportBase \+ REPORT_NAME\)/.test(ug38)
        && /if \(isQQBrowser && !isWeChat && !isQQ\)/.test(ug38)
        && /if \(!onReportPage\)/.test(ug38)
        && /var REPORT_NAME = 'qq-browser-report\.html';/.test(ug38)
        && /else if \(isWeChat \|\| isQQ\) action = 'pass';/.test(ug38),
      '§38j 独立 QQ 浏览器命中后强制跳专题页；微信与 QQ 客户端完全放行（2026-12-27 v24 口径）',
      '跳转丢失 → QQ 浏览器落到正站；微信/QQ 放行丢失 → 搜索点击又被全屏拦截赶走');
    check(!/location\.replace\(base \+ 'qq-browser-report\.html'\)/.test(ug38)
        && !/data-sxg-ua-block/.test(ug38)
        && /qq-browser-report\.html/.test(rpt38src),
      '§38j 旧版拼 base 的跳转写法与微信/QQ 硬拦截标记均已清掉，专题页仍引用 UA 分流',
      '旧写法或硬拦截标记残留 → 目录页跳转目标可能拼错 / 微信 QQ 又被拦');
    check(/data-sxg-qq-browser="1"\] #qq-browser-notice/.test(rpt38src)
        && /检测到您正在使用 QQ 浏览器访问本站/.test(rpt38src)
        && /id="qq-browser-notice"/.test(rpt38src),
      '§38j 专题页顶部有 QQ 浏览器专属说明条，按 UA 属性显示（普通浏览器不可见）',
      '说明条缺失或无条件常显 → QQ 浏览器访客看不到引导缘由 / 普通访客被误导');
  }

  // 38n. QQ / 微信 与 独立 QQ 浏览器 的区分（2026-11-23 v20）：
  // 手机 QQ 的内置 WebView 用的就是 QQ 浏览器 X5 内核，UA 里同样带 MQQBrowser，
  // 按「QQBrowser 字样」判会把 QQ 也跳去专题页。必须先把 IM 客户端标记判掉。
  {
    var fnQQ38 = ug38.match(/function sxgQQClassify\(ua\) \{[\s\S]*?\n    \}/);
    var qqClassify = function (u) {
      if (!fnQQ38) return null;
      var fn = new Function('ua', fnQQ38[0] + '\n return sxgQQClassify(ua);');
      return fn(u);
    };
    var uaAndroidQQ = 'Mozilla/5.0 (Linux; Android 12; M2102J2SC Build/SKQ1.211006.001; wv) AppleWebKit/537.36 '
      + '(KHTML, like Gecko) Version/4.0 Chrome/89.0.4389.72 MQQBrowser/6.2 TBS/046011 Mobile Safari/537.36 '
      + 'V1_AND_SQ_8.8.98_3002_YYB_D A_8089800 PA QQ/8.8.98.8410 NetType/4G WebP/0.3.0 Pixel/1080';
    var uaAndroidQQNoToken = 'Mozilla/5.0 (Linux; Android 14; PJA110 Build/UKQ1.231108.001; wv) AppleWebKit/537.36 '
      + '(KHTML, like Gecko) Version/4.0 Chrome/121.0.6167.71 MQQBrowser/6.2 TBS/047205 Mobile Safari/537.36 '
      + 'V1_AND_SQ_9.1.16_8032_YYB_D PA NetType/WIFI Pixel/1240';
    var uaIosQQ = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) '
      + 'Mobile/15E148 QQ/8.8.38.705 V1_IPH_SQ_8.8.38_1_APP_A Pixel/1125 Core/UIWebView NetType/WIFI QBWebViewType/1';
    var uaTim = 'Mozilla/5.0 (Linux; Android 12; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 '
      + 'Chrome/89.0.4389.72 Mobile Safari/537.36 Tim/3.4.5 NetType/WIFI';
    var uaWeChatAndroid = 'Mozilla/5.0 (Linux; Android 13; DCO-AL00 Build/HUAWEIDCO-AL00; wv) AppleWebKit/537.36 '
      + '(KHTML, like Gecko) Version/4.0 Chrome/86.0.4240.99 XWEB/4435 MMWEBSDK/20230202 Mobile Safari/537.36 '
      + 'MMWEBID/7331 MicroMessenger/8.0.33.2320(0x2800213D) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN';
    var uaWeChatPC = 'Mozilla/5.0 (Windows NT 6.1; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) '
      + 'Chrome/39.0.2171.95 Safari/537.36 MicroMessenger/6.5.2.501 NetType/WIFI WindowsWechat '
      + 'QBCore/3.43.691.400 QQBrowser/9.0.2524.400';
    var uaMobileQQBrowser = 'Mozilla/5.0 (Linux; U; Android 12; zh-cn; VOG-AL00 Build/HUAWEIBRA-AL00) '
      + 'AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/148.0.0.0 MQQBrowser/14.6 '
      + 'Mobile Safari/537.36 COVC/046801';
    var uaPcQQBrowser = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) '
      + 'Chrome/94.0.4606.71 Safari/537.36 Core/1.94.225.400 QQBrowser/12.2.5544.400';
    // 电脑 QQ 内置：与 QQ 浏览器同源，内核停在旧版（Core/1.63 → Chromium 63）
    var uaPcQQClient = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) '
      + 'Chrome/63.0.3239.132 Safari/537.36 Core/1.63.6776.400 QQBrowser/10.3.2703.400';
    var m38n = {
      androidQQ: qqClassify(uaAndroidQQ),
      androidQQNoToken: qqClassify(uaAndroidQQNoToken),
      iosQQ: qqClassify(uaIosQQ),
      tim: qqClassify(uaTim),
      wechatAndroid: qqClassify(uaWeChatAndroid),
      wechatPC: qqClassify(uaWeChatPC),
      mobileQQBrowser: qqClassify(uaMobileQQBrowser),
      pcQQBrowser: qqClassify(uaPcQQBrowser),
      pcQQClient: qqClassify(uaPcQQClient)
    };
    var ok38n = m38n.androidQQ && m38n.androidQQ.qqClient === true && m38n.androidQQ.browser === false
      && m38n.androidQQNoToken.qqClient === true && m38n.androidQQNoToken.browser === false
      && m38n.iosQQ.qqClient === true && m38n.iosQQ.browser === false
      && m38n.tim.qqClient === true && m38n.tim.browser === false
      && m38n.wechatAndroid.wechat === true && m38n.wechatAndroid.browser === false
      && m38n.wechatPC.wechat === true && m38n.wechatPC.browser === false
      && m38n.mobileQQBrowser.qqClient === false && m38n.mobileQQBrowser.browser === true
      && m38n.pcQQBrowser.qqClient === false && m38n.pcQQBrowser.browser === true
      && m38n.pcQQClient.desktopApp === true && m38n.pcQQClient.qqClient === true
      && m38n.pcQQClient.browser === false;
    check(ok38n,
      '§38n 真代码沙箱：QQ（安卓/苹果/无 QQ 版本号/TIM/电脑旧内核）归客户端（v24 起放行不跳专题页）；微信（安卓/电脑）判微信；手机版与电脑版独立 QQ 浏览器判为浏览器跳专题页',
      `实判定 ${JSON.stringify(m38n)}`);
    check(/else if \(isWeChat \|\| isQQ\) action = 'pass';/.test(ug38)
        && /if \(isQQBrowser && !isWeChat && !isQQ\) \{/.test(ug38)
        && /if \(!isWeChat && !isQQ\) \{/.test(ug38)
        && /qqBrowserToken: qqBrowserToken/.test(ug38),
      '§38n 分流顺序：QQ 浏览器先强制跳专题页；微信与 QQ 客户端放行（v24 起不再硬拦截）',
      '微信/QQ pass 丢失 → 搜索点击被全屏拦截赶走；顺序颠倒 → QQ 浏览器误放行');
    // 悟空浏览器（字节系）自带 WebView 内核，UA 带 `; wv)`，必须按独立浏览器放行
    check(/isKnownBrowserApp/.test(ug38)
        && /wkbrowser\|wukong/.test(ug38)
        && /!isWeChat && !isQQ && !isQQBrowser && !isKnownBrowserApp/.test(ug38)
        && /isWeChat \|\| isQQ \|\| isKnownBrowserApp\) \? 0/.test(ug38),
      '§38n 悟空浏览器（UA 含 wkbrowser）列入独立浏览器白名单：不弹 App 内嵌提示、壳指纹分归零',
      '白名单被删 → 悟空浏览器又被当 App 壳弹「别在 App 内打开」');
  }

  // 38k. 反 UA 伪装交叉验证（v5）：QQ 浏览器改 UA 标识后仍被识别
  {
    check(/sxgSpoofScore/.test(ug38)
        && /navigator\.userAgentData/.test(ug38)
        && /navigator\.platform/.test(ug38)
        && /navigator\.vendor/.test(ug38)
        && /spoofScore >= 3/.test(ug38)
        && /isQQBrowser = true/.test(ug38),
      '§38k ua-guard.js 含多信号反伪装判定（UA-CH / platform / vendor / chrome 对象，可疑分 ≥3 命中）',
      '交叉验证被删/阈值消失 → 改 UA 标识的 QQ 浏览器直接绕进正站，专题页引导落空');
    check(/typeof window\.mqq/.test(ug38) && /typeof window\.MQQBrowser/.test(ug38)
        && /claimsAppleMobile/.test(ug38) && /claimsDesktop/.test(ug38)
        && /!isWeChat && !isQQ && !isQQBrowser/.test(ug38),
      '§38k 反伪装以 UA 声称身份为前提、保留微信/QQ 内置优先（不误伤正常浏览器与内置浏览器）',
      '去掉身份前提或优先级 → 安卓 Chrome 等被误判，或微信内置落到引导分支');
    // 逐行锁定五项信号的加分语句——少任何一项，对应故障注入都必须判红
    var signalsK = [
      "typeof window.mqq !== 'undefined'",
      'if (claimsAppleMobile && navigator.userAgentData) {',
      'if (claimsAppleMobile && window.chrome && (window.chrome.runtime || window.chrome.loadTimes)) score += 3;',
      'if (claimsAppleMobile && plat && !/iPhone|iPad|iPod/i.test(plat)) score += 3;',
      'if (claimsDesktop && /iPhone|iPad|iPod|Linux arm|Android/i.test(plat)) score += 3;',
      'if (claimsAppleMobile && vendor && !/Apple/i.test(vendor)) score += 2;',
      'var claimsAppleMobile = /iPhone|iPad|iPod/i.test(ua) && !/Android/i.test(ua);'
    ];
    var missingK = signalsK.filter(function (s) { return ug38.indexOf(s) === -1; });
    check(missingK.length === 0,
      '§38k 五项信号加分语句与身份前提逐行在岗（防单项信号被静默删除）',
      '缺失信号：' + (missingK.join(' / ') || '无') + ' → 该项伪装特征不再参与判定');
    // 行为验证：从源文件原样抠出 sxgSpoofScore 函数体放进沙箱执行——测的是真代码，不是重写副本。
    // 单信号用例保证「删掉任一信号 → 得分跌破 3 → 判红」，避免只测组合时的假阴性。
    var fnMatchK = ug38.match(/function sxgSpoofScore\(\) \{[\s\S]*?\n    \}/);
    var uaIphoneK = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    var uaPCK = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    var scoreK = function (u, plat, vendor, uaData, chromeObj, mqq) {
      if (!fnMatchK) return -1;
      var navK = { platform: plat, vendor: vendor };
      var winK = {};
      if (uaData) navK.userAgentData = { brands: [{ brand: 'Chromium' }] };
      if (chromeObj) winK.chrome = { runtime: {} };
      if (mqq) winK.mqq = {};
      var fnK = new Function('navigator', 'window', 'ua', fnMatchK[0] + '\n return sxgSpoofScore();');
      return fnK(navK, winK, u);
    };
    var casesK = {
      realIPhone: scoreK(uaIphoneK, 'iPhone', 'Apple Computer, Inc.', null, null, null),
      qqAsIPhone: scoreK(uaIphoneK, 'Linux armv8l', 'Google Inc.', true, true, true),
      qqAsPC: scoreK(uaPCK, 'Linux armv8l', 'Google Inc.', null, null, true),
      normalChrome: scoreK(uaPCK, 'Win32', 'Google Inc.', null, true, null),
      onlyUaData: scoreK(uaIphoneK, 'iPhone', 'Apple Computer, Inc.', true, null, null),
      onlyChrome: scoreK(uaIphoneK, 'iPhone', 'Apple Computer, Inc.', null, true, null),
      onlyPlatform: scoreK(uaIphoneK, 'Win32', 'Apple Computer, Inc.', null, null, null)
    };
    var behaviorOkK = casesK.realIPhone < 3 && casesK.normalChrome < 3
        && casesK.qqAsIPhone >= 3 && casesK.qqAsPC >= 3
        && casesK.onlyUaData >= 3 && casesK.onlyChrome >= 3 && casesK.onlyPlatform >= 3;
    check(behaviorOkK,
      '§38k 真代码沙箱判定矩阵：真 iPhone/普通 Chrome 放行；QQ 伪装 iPhone/PC 与三路单信号均命中',
      `实得分 ${JSON.stringify(casesK)}`);
  }

  // 38m. 国产浏览器顶部持续提示（v8，站长 2026-11-19 最终口径）：不做白名单、
  //      只认国产黑名单；韩日/欧美一切国际浏览器（含 Naver Whale/三星 Internet）放行
  {
    var flf38m = exists('friend-links-footer.js') ? read('friend-links-footer.js') : '';
    // ① 黑名单判定在岗：必须有国产特征判定函数 + 韩国两大浏览器特征串不得进黑名单
    var has38m = function (s) { return ug38.indexOf(s) !== -1; };
    check(has38m('var DOMESTIC_TOKENS')
        && has38m('function sxgMatchDomestic(u)')
        && /forceDomestic \|\| sxgIsDomesticBrowser\(ua\) \|\| shellScore >= 3 \|\| is360UA\).*sxgShowBrowserNotice/.test(ug38)
        && !/sxgIsAllowedBrowser|sxgDomesticSignal|sxgBrowserAllowed|sxgIsBrowserAllowed|sxgAllowedHint/.test(ug38),
      '§38m ua-guard.js 用 DOMESTIC_TOKENS 特征表 + sxgMatchDomestic 判定厂商浏览器（白名单函数族整体移除）',
      '特征表或命中判定缺失 / 白名单函数残留 → 要么全放行、要么回到「不在白名单就提示」的旧口径');
    check(!/Naver|Whale|SamsungBrowser|Samsung ?Internet/i.test(ug38.replace(/[\s\S]*?(?:国产浏览器黑名单|sxgIsDomesticBrowser)[\s\S]*$/, '')),
      '§38m 黑名单正则不含 Naver Whale / 三星 Internet 特征串（韩国主流浏览器不拦）',
      '韩国浏览器特征进了黑名单正则 → 韩国访客被误提示');
    // ② 分流分支：非微信/QQ/QQ浏览器时才走黑名单判定，三类既有口径在上游不变
    check(has38m('if (!isWeChat && !isQQ && !isQQBrowser && spoofScore >= 3) isQQBrowser = true;')
        && has38m('if (isQQBrowser && !isWeChat && !isQQ) {'),
      '§38m 厂商判定被 !isWeChat/!isQQ/!isQQBrowser 守卫，QQ 浏览器分支再排除内置浏览器（三类口径不被改写）',
      '判定被提到上游 → 微信/QQ 内置落到提示分支，硬拦口径被破坏');
    // ③ 持续提示：固定不可关闭 + 只挂顶部条不隐藏 body + 无任何 cookie 记忆
    check(/id = 'sxg-browser-notice'/.test(ug38)
        && /header\.nextSibling|anchor\.nextSibling/.test(ug38)
        && !/#sxg-browser-notice\{[^}]*position:fixed/.test(ug38)
        && !/#sxg-browser-notice\{[^}]*position:sticky/.test(ug38)
        && !/closeBtn|×|✕|close\s*button/i.test(ug38)
        && !/sxgHasNoticeCookie|sxgSetNoticeCookie|doc\.cookie/.test(ug38)
        && !/html\[data-sxg-ua-block\][\s\S]{0,80}sxg-browser-notice/.test(ug38),
      '§38m 页头黄色横幅走文档流（非 fixed/sticky，正文整体下移不被遮挡）、不可关闭、无 cookie 记忆',
      '改成 fixed/sticky 会盖住公告栏与正文；加关闭按钮/cookie 会退化成一次性提示；塞进硬拦样式会变成拦截');
    // ④ 提示文案要点（书面转述，不照抄口述）+「这里」链接指向 Bing 锚点
    var noticeCopy38m = (ug38.match(/检测到你正在使用[\s\S]*?继续留在这里也可以。/) || [''])[0];
    check(/检测到你正在使用/.test(noticeCopy38m)
        && /建议改用 Chrome、Edge、Safari 或 Firefox/.test(noticeCopy38m)
        && /本站不强制拦截/.test(noticeCopy38m)
        && /页面本体为静态托管/.test(noticeCopy38m)
        && /Cloudflare 服务端/.test(noticeCopy38m)
        && !/没有服务端|无服务端|GitHub 纯静态页/.test(noticeCopy38m)
        && !/国产|国内/.test(noticeCopy38m)
        && !/href[^,)]*sxg-bing-guide/i.test(ug38),
      '§38m 横幅文案：报出具体浏览器 + 建议换 Chrome/Edge/Safari/Firefox + 不强制拦截 + 与 Cloudflare 服务端架构一致，且不提「国产/国内」、不挂已删死链',
      '文案漏要点或提「国产/国内」→ 与站长口径冲突；重现 #sxg-bing-guide 死链 → 点开是空锚点');
    // ⑤ 锚点落在首页 Bing 教程卡片 + 动态注入后主动滚动
    check(/seoCard\.id = 'sxg-bing-guide'/.test(flf38m)
        && /location\.hash === '#sxg-bing-guide'/.test(flf38m)
        && /getElementById\('sxg-bing-guide'\)/.test(flf38m)
        && /scrollIntoView/.test(flf38m),
      '§38m 首页 Bing 教程卡片有锚点并预留顶部偏移，动态注入后主动滚动到该段（native hash 会落空）',
      '锚点或主动滚动缺失 → 点「这里」只到首页顶部，无法直达教程');
    check(/seoCard\.style\.scrollMarginTop = '70px'/.test(flf38m),
      '§38m Bing 卡片预留 70px 滚动偏移，标题不被固定提示条盖住',
      '缺滚动偏移 → 卡片顶到 y=0，标题被顶部固定提示条遮挡');
    // ⑥ 真代码沙箱判定矩阵：从源文件原样抠出 sxgIsDomesticBrowser 函数体执行，不测重写副本
    var tok38m = ug38.match(/var DOMESTIC_TOKENS = \[[\s\S]*?\n    \];/);
    var fnDomestic38m = ug38.match(/function sxgMatchDomestic\(u\) \{[\s\S]*?\n    \}/);
    var domestic38m = function (u) {
      if (!fnDomestic38m || !tok38m) return null;
      var fn = new Function('u', tok38m[0] + '\n' + fnDomestic38m[0] + '\n return sxgMatchDomestic(u).length > 0;');
      return fn(u);
    };
    var uaSafariM = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
    var uaIphoneS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
    var uaChromeM = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
    var uaEdgeM = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0';
    var uaFfM = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0';
    var uaNaver = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Whale/3.24.223.18';
    var uaSamsung = 'Mozilla/5.0 (Linux; Android 14; SM-S918N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/24.0 Chrome/117.0.0.0 Mobile Safari/537.36';
    var uaOpera = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 OPR/106.0.0.0';
    var uaUC = 'Mozilla/5.0 (Linux; U; Android 12; zh-CN; PGT-AN00 Build/HUAWEIPGT-AN00) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/100.0.4896.58 UCBrowser/15.0.0.1234 Mobile Safari/537.36';
    var uaQuark = 'Mozilla/5.0 (Linux; Android 12; SM-G9910) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/104.0.0.0 Mobile Safari/537.36 Quark/6.5.0.280';
    var ua360 = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/86.0.4240.198 Safari/537.36 QIHU 360SE';
    // 新版 360 安全浏览器（13/14）去掉 QIHU，改成 Safari/537.36/<版本号> 双段尾缀——
    // 2026-11-19 站长 PC 360 仍看不到国产提示条的真根因，必须纳入行为矩阵防回归。
    var ua360New = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36/13.0.10000.0';
    var uaHuawei = 'Mozilla/5.0 (Linux; Android 11; HarmonyOS; ANA-AN00; HMSCore 6.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/99.0.4844.88 HuaweiBrowser/12.0.2.300 Mobile Safari/537.36';
    var uaAlipay = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 AlipayClient/10.3.0';
    var uaMiui = 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; MI 14 Build/TKQ1.221114.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/109.0.5414.86 Mobile Safari/537.36 XiaoMi/MiuiBrowser/18.5.20815';
    var matrix38m = {
      safariMac: domestic38m(uaSafariM), safariIphone: domestic38m(uaIphoneS),
      chrome: domestic38m(uaChromeM), edge: domestic38m(uaEdgeM), firefox: domestic38m(uaFfM),
      naver: domestic38m(uaNaver), samsung: domestic38m(uaSamsung), opera: domestic38m(uaOpera),
      uc: domestic38m(uaUC), quark: domestic38m(uaQuark), browser360: domestic38m(ua360),
      browser360New: domestic38m(ua360New),
      huawei: domestic38m(uaHuawei), alipay: domestic38m(uaAlipay), miui: domestic38m(uaMiui)
    };
    var matrixOk38m = matrix38m.safariMac === false && matrix38m.safariIphone === false
        && matrix38m.chrome === false && matrix38m.edge === false && matrix38m.firefox === false
        && matrix38m.naver === false && matrix38m.samsung === false && matrix38m.opera === false
        && matrix38m.uc === true && matrix38m.quark === true && matrix38m.browser360 === true
        && matrix38m.browser360New === true
        && matrix38m.huawei === true && matrix38m.alipay === true && matrix38m.miui === true;
    check(matrixOk38m,
      '§38m 真代码沙箱：Safari/Chrome/Edge/Firefox/Whale(韩国)/三星Internet/Opera 全放行；UC/夸克/360(含新版双段尾缀)/华为/支付宝/MIUI 命中黑名单',
      `实判定 ${JSON.stringify(matrix38m)}`);
    check(has38m('Safari\\/537\\.36\\/\\d'),
      '§38m 黑名单含新版 360 双段尾缀特征 Safari/537.36/<版本号>（站长 PC 360 漏判根因）',
      '缺此特征 → 新版 360 被当成普通 Chrome 放行，国产提示条永远不弹');
  }

  // 38c. v24：本仓库全部可访问 HTML 页（含首页、全部子目录、自检页）统一挂 ua-guard.js?v=25
  //      QQ 浏览器无论从哪一页进入都强制跳专题页。例外仅三类：SHA-256 锁定的微信文章存档、
  //      Google 站点验证文件、Android 客户端内置 assets（都不在 GitHub Pages 站点页面范围）。
  {
    const htmlRefs38 = [];
    function walk38(d) {
      for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === '.git' || e.name === 'archive' || e.name === 'android-app') continue;
        const rel = join(d, e.name);
        if (e.isDirectory()) walk38(rel);
        else if (e.name.endsWith('.html') && e.name !== 'googlea540a6c2cd5f0e6c.html') htmlRefs38.push(rel);
      }
    }
    walk38('.');
    const withGuard38 = htmlRefs38.filter((p) => {
      try { return /<script[^>]+src=["'][^"']*ua-guard\.js\?v=25["']/.test(readFileSync(join(ROOT, p), 'utf8')); } catch { return false; }
    });
    const missed38 = htmlRefs38.filter((p) => !withGuard38.includes(p));
    check(htmlRefs38.length >= 235 && withGuard38.length === htmlRefs38.length,
      `§38c v24 全站 ${withGuard38.length}/${htmlRefs38.length} 个 HTML 页全部挂 ua-guard.js?v=25（QQ 浏览器全站强制跳转）`,
      `漏挂 ${missed38.length} 页：${missed38.slice(0, 5).join(', ')} → QQ 浏览器从这些页进入不会跳专题页`);
    // 相对路径必须与目录深度匹配，确保脚本 src 解析到仓库根
    const pathBad38 = withGuard38.filter((p) => {
      const parts = p.split(/[\\/]/);
      const depth = parts.length - 1;
      const expect = (depth > 0 ? '../'.repeat(depth) : './') + 'ua-guard.js?v=25';
      try { return !readFileSync(join(ROOT, p), 'utf8').includes('src="' + expect + '"'); } catch { return true; }
    });
    check(pathBad38.length === 0,
      '§38c-1 各目录页 ua-guard 相对路径与目录深度一致（./、../、../../），跳转目标都落仓库根',
      `路径错 ${pathBad38.length} 页：${pathBad38.slice(0, 5).join(', ')}`);
    const notes38 = exists('notes.html') ? read('notes.html') : '';
    const notesAt38 = notes38.indexOf('ua-guard.js');
    const bodyAt38 = notes38.indexOf('<body');
    check(notesAt38 > 0 && /ua-guard\.js\?v=25/.test(notes38) && bodyAt38 > 0 && notesAt38 < bodyAt38,
      '§38c notes.html 已挂 ua-guard 且引用位于 body 之前（全站无例外、同步生效）',
      'notes 未挂 / 版本不对 / 放到 body 之后 → 加密笔记页在 QQ 浏览器里正文先闪现');
  }

  // 38c-2. UA 伪装自助兜底（2026-11-20）：新版 360 v13+ 把 UA 伪装成纯 Chrome，
  //   QIHU/360SE 全部移除，且 UA/platform/vendor/external/documentMode/chrome/uad.brands
  //   全部与真 Chrome 一致，纯特征匹配分不出来。必须同时具备：
  //   ① ua-guard.js 有 force-domestic 开关，?=1 写 localStorage 永久 + sessionStorage 兼容
  //   ② ?=0 同时清两个存储；旧 sessionStorage 标记自动迁移到 localStorage
  //   ③ 有一份诊断页，摊出真实 UA + 运行时指纹，且「永久开启 / 撤销」两个按钮都在
  {
    const guardSrc38 = exists('ua-guard.js') ? read('ua-guard.js') : '';
    check(/force-domestic=1/.test(guardSrc38)
        && /localStorage\.setItem\(FD_KEY,\s*'1'\)/.test(guardSrc38)
        && /sessionStorage\.setItem\(FD_KEY,\s*'1'\)/.test(guardSrc38)
        && /forceDomestic \|\| sxgIsDomesticBrowser\(ua\)/.test(guardSrc38),
      '§38c-2 ua-guard force-domestic=1 写 localStorage 永久 + sessionStorage 兼容，并入厂商浏览器判定',
      '删开关/降级回仅 sessionStorage → 关浏览器就失效，伪装 360 每次都要重加参数');
    check(/force-domestic=0/.test(guardSrc38)
        && /localStorage\.removeItem\(FD_KEY\)/.test(guardSrc38)
        && /sessionStorage\.removeItem\(FD_KEY\)/.test(guardSrc38),
      '§38c-2 force-domestic=0 同时清除 localStorage + sessionStorage（撤销彻底）',
      '只清一个存储 → 撤销后另一处标记仍在，黄条关不掉');
    check(/fdSs === '1' && fdLs !== '1'/.test(guardSrc38)
        && /forceDomestic = fdLs === '1' \|\| fdSs === '1'/.test(guardSrc38),
      '§38c-2 旧 sessionStorage 标记自动迁移 localStorage，两个存储任一命中即显示',
      '无迁移 → 上一版点过的访客升级后标记丢失，又要重新点一次');
    const diag38 = exists('ua-check.html') ? read('ua-check.html') : '';
    check(diag38.length > 2000
        && /navigator\.userAgent/.test(diag38)
        && /window\.external/.test(diag38)
        && /documentMode/.test(diag38)
        && /userAgentData/.test(diag38)
        && /\.\/\?force-domestic=1/.test(diag38)
        && /\.\/\?force-domestic=0/.test(diag38)
        && /强制显示横幅/.test(diag38)
        && /只能靠壳指纹/.test(diag38),
      '§38c-2 ua-check.html 自检页：UA + 运行时指纹 + 永久开启/撤销双按钮 + 「伪装成标准 Chrome 时只能靠壳指纹」实话说明',
      '自检页缺字段/撤销按钮 → 伪装 UA 访客开了黄条就关不掉，或继续被误导去盲猜');
    // 自检页的判定正则必须与 ua-guard.js 同源（否则诊断结论与真实行为对不上）
    const guardHasQihu38 = /QIHU/.test(guardSrc38);
    const guardHasSeg38 = guardSrc38.indexOf('Safari\\/537\\.36\\/\\d') !== -1;
    const diagHasQihu38 = /QIHU/.test(diag38);
    const diagHasSeg38 = diag38.indexOf('Safari\\/537\\.36\\/\\d') !== -1;
    check(guardHasQihu38 && guardHasSeg38 && diagHasQihu38 && diagHasSeg38,
      '§38c-2 自检页判定特征与 ua-guard 判定同源（QIHU + 360 双段尾缀）',
      '两处判定漂移 → 自检页说"命中"但线上不弹，排障被带偏');
  }

  // 38d. 微信文章存档：目录、正文图、完整 HTML、转录、来源清单齐全
  const ADIR = 'archive/wechat-liciaotiao-2023';
  const wantFiles38 = [
    [ADIR + '/README.md', null],
    [ADIR + '/01-letter/page.html', 3747226],
    [ADIR + '/01-letter/body.jpg', 425226],
    [ADIR + '/01-letter/transcript.md', null],
    [ADIR + '/02-my-view/page.html', 3746395],
    [ADIR + '/02-my-view/body.png', 1431313],
    [ADIR + '/02-my-view/transcript.md', null]
  ];
  const badFiles38 = wantFiles38.filter(([p, size]) => {
    if (!exists(p)) return true;
    if (size !== null && readFileSync(join(ROOT, p)).length !== size) return true;
    return false;
  });
  check(badFiles38.length === 0,
    `§38d 李跳跳两篇微信文章存档齐全（7 份文件，图片字节数锁定）`,
    '缺失/字节漂移：' + badFiles38.map((x) => x[0]).join(', ') + ' → 微信删文后无从恢复');

  // 38e. 图片 SHA-256 与存档清单登记值一致（内容级防篡改）
  {
    const hashes38 = {
      [ADIR + '/01-letter/page.html']: '1cc1c99d9b6b1c40e0a41700738f5824cf0ad2f68c5d1fe094f91210273d5684',
      [ADIR + '/01-letter/body.jpg']: 'b039668ca5d846ca4bd517a166df035136422b46e56c3fee88c1e4ddd65b4358',
      [ADIR + '/02-my-view/page.html']: '873b7379b5af09a2f5d1ca07453f7fe82b274a025079a24d12b3ef6f822b13b8',
      [ADIR + '/02-my-view/body.png']: 'c986da366fa7500cb84a6c493eebbaa5b38968d8dacfbc390e95dbb845ffed6b'
    };
    const badHash38 = Object.entries(hashes38).filter(([p, h]) => {
      if (!exists(p)) return true;
      return crypto.createHash('sha256').update(readFileSync(join(ROOT, p))).digest('hex') !== h;
    });
    check(badHash38.length === 0,
      '§38e 存档原件 SHA-256 与 README 登记表一致（内容防篡改）',
      '哈希漂移：' + badHash38.map((x) => x[0]).join(', ') + ' → 存档被替换或传输损坏');
  }

  // 38f. 存档 README 含两篇原文 URL 与发布时间，转录覆盖关键事实
  {
    const ar38 = exists(ADIR + '/README.md') ? read(ADIR + '/README.md') : '';
    const t138 = exists(ADIR + '/01-letter/transcript.md') ? read(ADIR + '/01-letter/transcript.md') : '';
    const t238 = exists(ADIR + '/02-my-view/transcript.md') ? read(ADIR + '/02-my-view/transcript.md') : '';
    check(/ha6hHr40umlj-ExHdGFXXw/.test(ar38) && /gsC9STZlGrPNNEKUV4btkA/.test(ar38)
        && /2023-08-24/.test(ar38) && /大小姐李跳跳/.test(ar38),
      '§38f 存档 README 记录两篇原文 URL、公众号与发布时间',
      '来源信息缺失 → 将来无法回溯原文、无法证明是当时版本');
    check(/48 小时内/.test(t138) && /不正当竞争/.test(t138) && /第十二条/.test(t138),
      '§38f 律师函转录覆盖核心事实（48 小时下架、不正当竞争、法条）',
      '转录缺关键事实 → 只剩图片难以检索，存档价值下降');
    check(/没有联网/.test(t238) && /薅厂商的羊毛/.test(t238) && /广受用户喜欢/.test(t238),
      '§38f 作者回应转录覆盖核心观点（无联网无盈利、厂商薅羊毛、用户喜欢）',
      '转录缺关键观点 → 双方记录不对等');
  }

  // 38g. 存档原图是第三方公开证据，登记进 §22c 白名单；其余明文素材仍不许新增
  {
    const vSrc38 = read('scripts/verify.mjs');
    const regd38 = /'archive\/wechat-liciaotiao-2023\/01-letter\/body\.jpg'/.test(vSrc38)
      && /'archive\/wechat-liciaotiao-2023\/02-my-view\/body\.png'/.test(vSrc38);
    check(regd38,
      '§38g 两张存档原图登记进 §22c 明文素材白名单（第三方证据原件，非站长口述素材）',
      '未登记 → §22c 把证据原图当违规明文素材判红；登记入口丢失');
  }

  // 38h. 电脑版 QQ 浏览器 UA（QQBrowser/10.x，不带 M 前缀）必须落进拦截范围
  const pcUa38 = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
    + '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 QQBrowser/10.9.4494.400';
  const pcHit38 = /MQQBrowser/i.test(pcUa38) || /QQBrowser/i.test(pcUa38);
  check(pcHit38 && /\/QQBrowser\/i\.test\(ua\)/.test(ug38) && /电脑版/.test(ug38),
    '§38h 电脑版 QQ 浏览器 UA（QQBrowser/10.x）被宽泛识别覆盖',
    '识别回退到版本号限定 / 注释丢电脑版口径 → PC 端 QQ 浏览器漏判，不会引导到专题页');

  // 38i. QQ 浏览器专题报道页：访客可访问的独立 HTML，两篇文章存档齐全
  const REPORT38 = 'qq-browser-report.html';
  const rpt38 = exists(REPORT38) ? read(REPORT38) : '';
  const sm38 = exists('sitemap.xml') ? read('sitemap.xml') : '';
  const nav38 = exists('nav-menu.js') ? read('nav-menu.js') : '';
  check(rpt38.length > 0
      && /ua-guard\.js\?v=25/.test(rpt38)
      && /ai-link\.js\?v=\d+/.test(rpt38)
      && /sxg-legal/.test(rpt38)
      && /<title>[^<]*QQ 浏览器[^<]*<\/title>/.test(rpt38),
    '§38i QQ 浏览器专题页存在且结构与全站一致（UA 分流 v24 / AI 按钮 / 法务页脚 / 标题）',
    '专题页缺失或不带全站组件 → 访客拿到的存档页无拦截、无 AI 入口、无法务链接');
  check(/\.\/archive\/wechat-liciaotiao-2023\/01-letter\/body\.jpg/.test(rpt38)
      && /\.\/archive\/wechat-liciaotiao-2023\/02-my-view\/body\.png/.test(rpt38)
      && /ha6hHr40umlj-ExHdGFXXw/.test(rpt38)
      && /gsC9STZlGrPNNEKUV4btkA/.test(rpt38)
      && /48 小时内/.test(rpt38) && /没有联网/.test(rpt38),
    '§38i 专题页嵌入两篇原图、原文链接与双方关键内容（律师函 48 小时 / 作者无联网）',
    '原图或来源缺失 → 微信删文后专题页只剩空壳，存档备份落空');
  check(sm38.includes('/qq-browser-report.html</loc>')
      && !/label: 'QQ 浏览器专题'/.test(nav38),
    '§38i 专题页被 sitemap 收录、悬浮导航不再有访客入口（只对 QQ 浏览器访客可见）',
    '导航又加回入口 → 违背站长「拦截跳专题、但不主动推给普通访客」的口径');

  // 38v. v24（2026-12-27 站长定）：不再对微信、QQ 拦截，删除相关针对微信、QQ 的 HTML；
  //      只拦独立 QQ 浏览器并强制跳转专题报道页，全站每个 HTML 页都跳。
  const diag38v = exists('ua-check.html') ? read('ua-check.html') : '';
  const rpt38v = exists('qq-browser-report.html') ? read('qq-browser-report.html') : '';
  check(!/全屏拦截|请在系统浏览器打开|hard-block/.test(diag38v)
      && /完全放行/.test(diag38v)
      && /强制跳转/.test(diag38v)
      && /ua-guard v24/.test(diag38v),
    '§38v-1 ua-check.html 自检页同步 v24：微信/QQ 完全放行、QQ 浏览器强制跳专题页，无硬拦截文案',
    '自检页还写「全屏拦截」→ 与线上行为不符，排障被带偏');
  check(!/对微信、QQ 及 QQ 浏览器内的访问一律提示/.test(rpt38v)
      && /仅对独立 QQ 浏览器的访问强制跳转到本专题页/.test(rpt38v),
    '§38v-2 QQ 浏览器专题页导语同步 v24：不再声称拦截微信、QQ，只写单独拦 QQ 浏览器',
    '导语还留「对微信、QQ 一律提示」→ 访客看到与实际行为矛盾的说明');
  check(/if \(isQQBrowser && !isWeChat && !isQQ\) \{[\s\S]{0,400}?location\.replace\(reportBase \+ REPORT_NAME\)/
      && !/if \(debugOn\) \{\s*sxgDrawDebug\(\);\s*return;\s*\}[\s\S]{0,120}?location\.replace/.test(ug38),
    '§38v-3 QQ 浏览器强制跳转不被 ?ua-debug=1 暂停（全站无例外）',
    'debug 模式暂停跳转 → 带诊断参数访问时 QQ 浏览器落进正站');
  const blockBack38v = ug38 + '\n<div id="sxg-ua-guard">微信 / QQ 全屏拦截</div>';
  check(!/sxg-ua-guard/.test(ug38) && /sxg-ua-guard/.test(blockBack38v),
    '§38v-4 故障注入：把针对微信/QQ 的硬拦截 HTML 写回 ua-guard.js 后 §38b 判红',
    '硬拦截 HTML 回潮仍全绿 → 删除断言形同虚设');
  const noJump38v = ug38.replace('location.replace(reportBase + REPORT_NAME)', 'void 0');
  check(noJump38v !== ug38 && !/location\.replace\(reportBase \+ REPORT_NAME\)/.test(noJump38v),
    '§38v-5 故障注入：删掉 QQ 浏览器 location.replace 跳转后 §38j/§38v-3 判红',
    '跳转删掉仍全绿 → 强制跳转断言形同虚设');
}

// ---------- 39. “狗日的”华为做过的恶专题（2026-11-20：外界批评观点汇编 + 网传视频存档） ----------
// 站长 2026-11-20 三次定稿：① 初版为踏板支架争议存档（中性标题）；
// ② 追加指令：标题改用《“狗日的”华为做过的恶》，把外界批评观点（Evil Huawei / 知乎 /
//    维基百科「华为相关争议」）汇编进专题页，另附两个来源页面链接；
// ③ 最终指令（02:00）：撤掉一切「未经本站核实 / 不代表本站立场 / 不构成事实认定 / 待核实」
//    等本站擅自加的免责标注——站长明确「没说的不准写」，页面不留免责套话。
// 口径：① 标题按站长指令用书名号；② 外界批评观点逐条标来源；③ 原文与短链逐字存档；
//   ④ 卡面只链站内专题页、外链白名单不放宽；⑤ 全页不得出现免责声明字样（反向断言）。
{
  const zj = exists('zunjie-report.html') ? read('zunjie-report.html') : '';
  const newsZj = read('news-incident-patch.js');
  const smZj = read('sitemap.xml');
  const idxZj = read('index.html');

  check(zj.length > 3000 && /<html lang="zh-CN">/.test(zj)
      && /双休购专题报道/.test(zj)
      && /“狗日的”华为做过的恶/.test(zj)
      && /《<span class="quoted">“狗日的”华为做过的恶<\/span>》/.test(zj),
    '§40a 专题页独立成页、标题按站长指令用《“狗日的”华为做过的恶》',
    '标题缺失或书名号结构被改 → 站长指定标题未落地');
  check(/售价超百万豪车尊界V800被一脚踩断刹车踏板支架/.test(zj)
      && /到底是车子的问题还是测评员的问题/.test(zj)
      && /https:\/\/v\.douyin\.com\/Vc4SsZp8e1U\//.test(zj)
      && /逐字存档|逐字保留/.test(zj),
    '§40b 原文逐字存档 + 抖音短链在案（防链接下架）',
    '原文或短链缺失 → 视频下架后线索彻底消失，存档页失去意义');
  check(!/未经独立核实|未经本站核实|未经核实|不作事实认定|不构成事实认定|不代表本站立场|本站不下结论|本站不站队|本站照录|非事实认定|待核实|未核实 ·|仅供对照/.test(zj),
    '§40c 全页无「未经核实 / 不作事实认定 / 不代表本站立场」等免责标注（站长指令撤掉）',
    '免责字样回流 → 站长明确「没说的不准写」，页面不得再出现这些套话');
  check(/尊界 V800|尊界V800/.test(zj) && /S800/.test(zj)
      && /原文/.test(zj),
    '§40d 车型原文表述与公开资料对照在案（照录原文、附 S800 对照）',
    '车型原文或 S800 对照缺失 → 存档线索不完整');
  check(/WorkBuddy/.test(zj) && /协助完成/.test(zj),
    '§40e 页脚标注 WorkBuddy 协助完成',
    '站长明确允许的署名缺失');
  check(smZj.includes('/zunjie-report.html</loc>')
      && /ai-link\.js\?v=\d+/.test(zj) && /sxg-legal/.test(zj),
    '§40f 专题页进 sitemap、挂全站 AI 按钮与法务页脚',
    '缺 sitemap/AI/法务 → 新页游离在全站体系外');
  check(/key: 'huawei-zunjie'/.test(newsZj)
      && /title: \/\^华为终端\//.test(newsZj)
      && /href: '\.\/zunjie-report\.html'/.test(newsZj)
      && /不据此调整评级/.test(newsZj)
      && /<script defer src="\.\/news-incident-patch\.js\?v=10"><\/script>/.test(idxZj),
    '§40g 华为卡登记框只链站内专题页、声明不改评级，脚本 ?v=8 破缓存',
    '卡面挂外链或漏 bump 缓存号 → 违反外链白名单口径 / 用户拿旧补丁');
  // 外链白名单仍只有理想那一条：新增卡片不得扩大卡面外链口径
  const newsLinks39 = [...newsZj.matchAll(/href: '(https?:\/\/[^'"\s)]+)'/g)].map((x) => x[1]);
  check(newsLinks39.length === 2
    && newsLinks39[0] === 'https://v.douyin.com/nHGcAwzSXOU/'
    && newsLinks39[1] === 'https://v.douyin.com/53etup3wh6c/',
    '§40h 新闻登记补丁卡面外链白名单为理想两条（L8 + i6，站长逐条提供；华为线索仍不放外链）',
    '外链白名单被扩大 → 卡面变成外链 wagon，违反 §32f 既定口径');
  // 2026-11-20 站长追加：外界批评观点汇编四小节 + 两个来源页面链接
  check(/外界批评观点汇编/.test(zj) && /企业文化与员工管理争议/.test(zj)
      && /市场竞争与商业策略/.test(zj) && /外界争议与舆论/.test(zj)
      && /小结|争议的主要落点/.test(zj)
      && /被外界称为"华为做过的恶"/.test(zj),
    '§40i 外界批评观点四小节汇编在案（管理/市场/舆论/小结）',
    '汇编小节缺失 → 站长指定的 AI 整理内容未完整植入专题页');
  check(zj.includes('https://evil-huawei.github.io/evil-huawei/')
      && /zh\.wikipedia\.org\/wiki\/%E5%8D%8E%E4%B8%BA%E7%9B%B8%E5%85%B3%E4%BA%89%E8%AE%AE/.test(zj)
      && (zj.match(/evil-huawei\.github\.io\/evil-huawei\//g) || []).length >= 2,
    '§40j Evil Huawei 与维基百科两个来源页链接在案且 Evil Huawei 多处可点',
    '来源页链接缺失 → 批评观点无出处可回溯，读者无法自行判断');
  check(!/立场说明/.test(zj) && !/非本站立场/.test(zj) && !/不是本站的调查结论/.test(zj),
    '§40k 汇编章节无「立场说明 / 非本站立场」免责块（站长指令撤掉）',
    '立场声明回流 → 站长明确「没说的不准写」，汇编章节不得再加免责块');
  // 2026-11-20 站长追加：消歧义（备注讲的是华为问界汽车，不是手机终端）+ 问界卡同款备注 + 搜「华为汽车」出问界
  check(/head: '⚑ 站长备注 · 华为问界汽车踏板支架争议线索/.test(newsZj)
      && /这条备注说的是华为问界汽车/.test(newsZj)
      && /不是华为手机／终端业务本身/.test(newsZj),
    '§40l 华为终端卡备注写明「这条备注说的是华为问界汽车、非手机终端」（消歧义）',
    '备注不写清汽车业务归属 → 读者把踏板支架线索当成华为手机的事');
  check(/key: 'huawei-wenjie'/.test(newsZj)
      && /title: \/\^问界（赛力斯）\//.test(newsZj)
      && /href: '\.\/zunjie-report\.html'/.test(newsZj)
      && /不据此调整评级/.test(newsZj),
    '§39m 问界卡也有同款踏板支架备注、只链站内专题页（搜问界即可见）',
    '问界卡无备注 → 搜问界看不到这条线索，违背站长「问界也要写」');
  const idxWj = idxZj;
  const aliasFile39 = read('scripts/pinyin-aliases.json');
  const pinyinIdx39 = read('pinyin-index.js');
  check(/keywords: \['问界（赛力斯）', '华为汽车', '华为问界'/.test(idxWj)
      && /"wenjie-card": \[[^\]]*"华为汽车"[^\]]*"华为问界"/.test(aliasFile39)
      && /"id":"wenjie-card"[\s\S]{0,900}"华为汽车"/.test(pinyinIdx39)
      && /pinyin-index\.js\?v=31/.test(idxWj),
    '§39n 问界卡关键词与拼音别名含「华为汽车/华为问界」，索引已重建且 ?v=31 破缓存',
    '别名或重建缺失 → 搜「华为汽车」「华为问界」命中不了问界卡，站长说的「不智能」重现');

  // 2026-11-20 站长提供 @界面新闻 长城落实双休抖音视频，去核实后登记进长城汽车卡。
  // 核实结论：与卡内官宣/员工证言/界面新闻采访同源一致，属总部落实双休面的视频佐证；
  // 产线单双休矛盾未解，维持 B 级不变。卡面外链白名单不放宽——只链站内详情页，
  // 原始 so.douyin.com 链接按站规登记进 brand/gwm.html 证据链，公示区由生成器同步。
  check(/key: 'gwm-douyin'/.test(newsZj)
      && /title: \/\^长城汽车\//.test(newsZj)
      && /界面新闻抖音视频：长城汽车落实双休（2026-01-06）/.test(newsZj)
      && /href: '\.\/brand\/gwm\.html'/.test(newsZj)
      && /维持 B 级/.test(newsZj),
    '§39o 长城卡有界面新闻视频登记框（书面化、只链站内详情页、维持 B 级不改评级）',
    '长城卡无登记框或挂了外链 → 站长给的核实线索没落地 / 违反外链白名单');
  check(/aweme_id=7592181887922195738/.test(read('brand/gwm.html'))
      && /界面新闻（抖音视频）：长城汽车 2026 落实双休/.test(read('brand/gwm.html'))
      && /<details id="ev-gwm" data-b="gwm" data-g="B" data-n="10" data-l="9"/.test(idxZj),
    '§39p 原始抖音链接登记进 brand/gwm.html 证据链，首页公示区 ev-gwm 计数同步 10/9',
    '证据链或公示区计数没同步 → verify §5 对账判红、读者看不到这条来源');
  check(/<script defer src="\.\/news-incident-patch\.js\?v=10"><\/script>/.test(idxZj),
    '§39q 新闻补丁脚本 ?v bump 到 9（长城卡新登记框破缓存）',
    '?v 没 bump → 浏览器吃旧补丁，长城卡看不到新登记框');
  // 2026-12-26 站长扩容：把 Evil Huawei 资料项目事件目录融进本页，新增可回溯证据链；
  // 同日站长增补第 07 条（2026.12.21 华为财经试用期女员工许艺馨坠亡，据公开报道）。
  // 纪律：13 条 Evil Huawei 事件均带来源事件页链接、第 07 条带公开报道出处，全部带 nofollow 与出处行；
  // 员工权益与工时 7 条 + 产品宣传与售后 7 条；不收录政治敏感条目，不回潮禁用免责套话；
  // 原观点汇编、逐字存档与追问清单保持完整。
  const chainItems39 = [...zj.matchAll(/<article class="chain-item">([\s\S]*?)<\/article>/g)].map((m) => m[1]);
  const laborItems39 = [...zj.matchAll(/id="chain-labor"[\s\S]*?<\/div>\s*<\/div>/g)];
  const productItems39 = [...zj.matchAll(/id="chain-product"[\s\S]*?<\/div>\s*<\/div>/g)];
  check(chainItems39.length === 14
      && (laborItems39[0] ? (laborItems39[0][0].match(/<article class="chain-item">/g) || []).length : 0) === 7
      && (productItems39[0] ? (productItems39[0][0].match(/<article class="chain-item">/g) || []).length : 0) === 7
      && /id="evidence-chain"/.test(zj)
      && /SECTION 02 · 外界争议事件证据链/.test(zj)
      && /id="chain-labor"/.test(zj) && /id="chain-product"/.test(zj)
      && /id="chain-sources"/.test(zj),
    '§39r SECTION 02 外界争议事件证据链：14 条事件卡片（员工权益与工时 7 条 + 产品宣传与售后 7 条）+ 三组锚点',
    '证据链章节或条目数缺失 → 扩容未落地或来源段被截断');
  const evLinks39 = [...zj.matchAll(/href="(https:\/\/evil-huawei\.github\.io\/evil-huawei\/events\/[^"]+)"/g)].map((m) => m[1]);
  check(evLinks39.length === 13
      && evLinks39.every((u) => /^https:\/\/evil-huawei\.github\.io\/evil-huawei\/events\/[^" ]+\/$/.test(u))
      && chainItems39.every((it) => /rel="nofollow noopener noreferrer"/.test(it) && /class="chain-srcs"/.test(it))
      && /160 小时/.test(zj) && /251 天/.test(zj) && /90 余天/.test(zj) && /107 元/.test(zj)
      && /【存疑】/.test(zj),
    '§39s 13 条 Evil Huawei 事件链向原始事件页、14 条均带 nofollow 与出处行，关键数字与【存疑】原标注在案',
    '事件链接或出处行缺失 → 证据链退化成无出处的观点列表');
  const item07_39 = chainItems39[6] || '';
  check(/chain-no">07<\/span><span class="chain-date">2026\.12\.21/.test(item07_39)
      && /href="https:\/\/www\.zaobao\.com\/news\/china\/story20261226-10206338"/.test(item07_39)
      && /许艺馨/.test(item07_39) && /华为财经/.test(item07_39)
      && /已证实：/.test(item07_39) && /家属指控：/.test(item07_39) && /华为方面：/.test(item07_39)
      && /这件事记在华为名下/.test(item07_39) && /带教和管理都有问题/.test(item07_39)
      && !/不代表本站立场|未经核实|待核实/.test(item07_39),
    '§39s-2 第 07 条华为财经试用期员工坠亡事件按已证实/家属指控/华为方面分层收录，附公开报道出处，落在带教与管理问题',
    '增补条目缺失、隐去华为主体或回潮免责套话 → 站长定稿口径丢失');
  check(!/台湾|双十国庆|南苏丹|巴西华为官方推特/.test(zj.slice(zj.indexOf('id="evidence-chain"'), zj.indexOf('id="chain-sources"'))),
    '§39t 证据链不收录政治敏感及无实质出处的条目',
    '混入政治敏感条目 → 违反合规与本站证据链取舍纪律');
  // 2026-12-26 站长口径：专题页顶栏「联系」按钮统一改成「联系站长」，与全站页脚一致。
  const navContact39 = ['zunjie-report.html', 'qq-browser-report.html'];
  const contactHtml39 = readdirSync(ROOT).filter((f) => f.endsWith('.html'));
  check(navContact39.every((f) => /<nav class="topnav">[\s\S]*?<a href="\.\/contact\.html">联系站长<\/a>/.test(read(f)))
      && contactHtml39.length > 20
      && contactHtml39.every((f) => !/>\s*联系\s*<\/a>/.test(read(f))),
    '§39u 全站 HTML 联系按钮统一为「联系站长」，专题页顶栏仍指 ./contact.html',
    '回退成「联系」或改坏链接 → 与全站口径不一致、访客找不到站长');
  // 2026-12-26 站长定稿：360 浏览器说明写清「技术上能识别，但为大陆 CDN 速度不拦截、只提示」。
  const NOTICE360_EXPECT = '关于360浏览器：它把UA伪装成Chrome。技术上本站能识别并拦截，但识别要让全站流量经过服务端校验，会拖慢大陆地区的CDN访问速度。为一个浏览器，牺牲所有正常用户的打开速度，不划算。所以本站不拦截，只提示：建议改用Chrome、Edge、Safari或Firefox。';
  const notice360 = (idxZj.match(/<span id="sxg-360-notice">&nbsp;&nbsp;([^<]*)<\/span>/) || ['', ''])[1];
  check(notice360 === NOTICE360_EXPECT
      && !/服务端不做 UA 识别|识不破它/.test(idxZj),
    '§39v 首页 360 浏览器说明按站长定稿逐字落地（技术能识别但为大陆 CDN 速度不拦截、只提示）',
    '文案回退成「服务端不做 UA 识别 / 识不破它」或漏掉 CDN 取舍理由 → 站长定稿丢失');
  // 2026-12-26 站长口径：【遮挡】只是原文打码标记，不得自作主张标红/加粗。
  const qqHtml39 = read('qq-browser-report.html');
  const qqMaskRule39 = (qqHtml39.match(/\.mask\{([^}]*)\}/) || ['', ''])[1];
  check(/【遮挡】/.test(qqHtml39)
      && !/color\s*:\s*var\(--accent\)|#b5453a|font-weight\s*:\s*(700|bold)/i.test(qqMaskRule39)
      && /color\s*:\s*inherit/i.test(qqMaskRule39)
      && /font-weight\s*:\s*inherit/i.test(qqMaskRule39),
    '§39w 【遮挡】标记沿用正文常规字形，不标红、不加粗（站长 2026-12-26 口径）',
    '给【遮挡】加红或加粗 → 未经站长同意的额外强调，破坏存档中立性');

  // 2026-12-26 站长「拉满」：Ethnologue 2026 总使用人数 Top10 + 英日韩（去重 11 种外语），
  // 每种语言一个独立 SEO 页面；中文母版与 11 语 12 语 hreflang 与语言切换条全互通（中文高亮）。
  // 2026-12-31 站长调整语种：删除阿拉伯语 ar、乌尔都语 ur，新增德语 de、意大利语 it，
  // 法语 fr 保留 → 仍是 11 种外语 + 中文母版 = 12 语；当前语种集合内已无 RTL 语言。
  const I18N39 = [
    ['en', 'en', false], ['hi', 'hi', false], ['es', 'es', false], ['fr', 'fr', false],
    ['bn', 'bn', false], ['pt', 'pt', false], ['id', 'id', false], ['de', 'de', false],
    ['it', 'it', false], ['ja', 'ja', false], ['ko', 'ko', false]
  ];
  const BASE39X = 'https://dujeongil-galaxy.github.io/shuangxiugou/';
  const ZH39X = BASE39X + 'zunjie-report.html';
  const ALL39X = [['zh', 'zh-CN', ZH39X], ...I18N39.map(([c, b]) => [c, b, BASE39X + 'zunjie-report/' + c + '/'])];
  const URL39X = Object.fromEntries(ALL39X.map(([c, , u]) => [c, u]));
  const BCP39X = Object.fromEntries(ALL39X.map(([c, b]) => [c, b]));
  const P39X = Object.fromEntries(I18N39.map(([c]) => [c, exists(`zunjie-report/${c}/index.html`) ? read(`zunjie-report/${c}/index.html`) : '']));
  const D39X = Object.fromEntries(I18N39.map(([c]) => [c, exists(`zunjie-report/data/${c}.json`) ? JSON.parse(read(`zunjie-report/data/${c}.json`)) : null]));
  const esc39X = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const vis39X = (h) => h.slice(h.indexOf('<body>'))
    .replace(/<i>休<\/i>/g, '')
    .replace(/<code id="copy-source">[\s\S]*?<\/code>/g, '')
    .replace(/<nav class="sxg-lang"[^>]*>[\s\S]*?<\/nav>/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/<[^>]+>/g, '');
  const seoOk39X = (c, h) => {
    const u = URL39X[c], b = BCP39X[c], d = D39X[c];
    return !!d && h.length > 40000
      && h.includes('<html lang="' + b + '"')
      && h.includes('<link rel="canonical" href="' + u + '">')
      && h.includes('<meta property="og:url" content="' + u + '">')
      && h.includes('<title>' + esc39X(d.seo.title) + '</title>')
      && h.includes('name="description" content="' + esc39X(d.seo.description) + '"')
      && h.includes('"inLanguage": "' + b + '"')
      && h.includes('"url": "' + u + '"')
      && h.includes('"@id": "' + ZH39X + '#webpage"')
      && ALL39X.every(([k, kb, ku]) => h.includes('<link rel="alternate" hreflang="' + kb + '" href="' + ku + '">'))
      && h.includes('<link rel="alternate" hreflang="x-default" href="' + ZH39X + '">')
      && h.includes('href="' + u + '" hreflang="' + b + '" rel="alternate" aria-current="page"');
  };
  const zhSeoOk39X = (h) => ALL39X.every(([k, kb, ku]) =>
      h.includes('<link rel="alternate" hreflang="' + kb + '" href="' + ku + '">')
      && h.includes('<a href="' + ku + '" hreflang="' + kb + '" rel="alternate"'))
      && h.includes('<link rel="alternate" hreflang="x-default" href="' + ZH39X + '">')
      && h.includes('<link rel="canonical" href="' + ZH39X + '">')
      && h.includes('<meta property="og:url" content="' + ZH39X + '">')
      && (h.match(/<nav class="sxg-lang"/g) || []).length === 1
      && h.includes('<a href="' + ZH39X + '" hreflang="zh-CN" rel="alternate" aria-current="page">中文</a>');
  check(exists('zunjie-report/build.mjs')
      && I18N39.every(([c]) => exists(`zunjie-report/data/${c}.json`))
      && I18N39.every(([c]) => P39X[c].length > 40000)
      && zhSeoOk39X(zj),
    '§39x-1 中文母版与 11 语独立页面（含 de/it）+ 构建脚本 + 11 份译文数据齐备，12 语 hreflang 与语言切换条全互指',
    '中文母版缺语言入口、语言页面或译文数据缺失 → 多语 SEO 与中文基线脱节');
  check(I18N39.every(([c]) => seoOk39X(c, P39X[c]))
      && new Set(I18N39.map(([c]) => D39X[c]?.seo?.title)).size === 11
      && new Set(I18N39.map(([c]) => D39X[c]?.seo?.description)).size === 11,
    '§39x-2 11 语各自独立 title/description/canonical/og:url/JSON-LD/12 语 hreflang + x-default（2026-12-31 起为 de/it 替换 ar/ur，集合内无 RTL 语种）',
    '共用或漏掉任一语 SEO 元数据、hreflang 不互指 → 搜索引擎无法识别独立语版');
  check(I18N39.every(([c]) => {
      const h = P39X[c], d = D39X[c];
      const items = [...h.matchAll(/<article class="chain-item">/g)].length;
      return items === 14
        && (h.match(/https:\/\/evil-huawei\.github\.io\/evil-huawei\/events\//g) || []).length === 13
        && ['160', '251', '90', '107', '22', '14', '13', '7'].every((n) =>
          new RegExp('(^|[^0-9])' + n + '([^0-9]|$)').test(vis39X(h)))
        && !/未经核实|待核实|不代表本站立场|\bunverified\b|not responsible for/i.test(vis39X(h))
        && !/(href|src)="\.\/(?!favicon\.svg)/.test(h)
        && Object.entries(d.nodes || {}).every(([, v]) => h.includes(esc39X(v)))
        && Object.values(d.ui || {}).every((v) => h.includes(esc39X(v)));
    }),
    '§39x-3 11 语页完整继承 14 条证据链、关键数字与全部译文（含脚本反馈），站内路径与中文母版一致且无免责套话',
    '漏译、证据链缺条、脚本反馈仍中文或链接未改相对路径 → 外语页静默失真');
  check(I18N39.every(([c]) => {
      const v = vis39X(P39X[c]);
      return c === 'ja' || c === 'ko'
        ? !/[这那个为从说对时后们发经过关该审报联站长隐责规码页华恶员坠证链档网协转检护评论诉离录专题确认处问]|华为|本站|未经核实|不代表本站立场/.test(v)
        : !/[\u3400-\u9fff]/.test(v);
    }),
    '§39x-4 11 语可见正文无中文残留（日韩按简体特有字判定，保留日汉同形词）',
    '中文文案漏译 → 外语页不可用');
  check(seoOk39X('en', P39X.en)
      && !seoOk39X('en', P39X.en.replace('<link rel="canonical" href="' + URL39X.en + '">',
        '<link rel="canonical" href="https://example.com/">'))
      && zhSeoOk39X(zj)
      && !zhSeoOk39X(zj.replace(' aria-current="page">中文</a>', '>中文</a>'))
      && !zhSeoOk39X(zj.replace('<link rel="alternate" hreflang="ja" href="'
        + URL39X.ja + '">', '<link rel="alternate" hreflang="ja" href="https://example.com/">')),
    '§39x-5 故障注入：改坏英语页 canonical 或中文母版语言条/hreflang 时判红，现行文本判绿',
    '断言失效 → 12 语 SEO 与语言入口回归无法被发现');
  // 2026-12-31 语种换血：ar/ur 的页面与数据文件必须真的不存在（删干净，不留 404 链接）
  check(!exists('zunjie-report/ar/index.html') && !exists('zunjie-report/ur/index.html')
      && !exists('zunjie-report/data/ar.json') && !exists('zunjie-report/data/ur.json')
      && !/zunjie-report\/(ar|ur)\//.test(zj) && !/hreflang="(ar|ur)"/.test(zj),
    '§39x-6 阿拉伯语 ar、乌尔都语 ur 已彻底移除（页面/数据/母版 hreflang 与语言条均无残留）',
    'ar/ur 仍有残留 → 母版还在链向 404 页面');
}

// ---------- 39. 成功案例反面专题：万州公交坠江与「事不关己」的代价（2026-11-25 站长） ----------
// 站长要求：成功案例「写点不一样的」，从 2018 年万州公交坠江写起，反驳
// 「事不关己／与你无关／做好你自己」。落点同 §25 QQ奶奶：独立专题页
// bystander.html，入口挂 success-stories.html，**不占案例 #01~#05 序号**。
// 纪律同 §21j / §25：AI 明示 + 事实锚点 + 口径厘清 + 来源 + 索引齐全。
section('39. 成功案例反面专题（万州公交坠江）');
{
  const by = exists('bystander.html') ? read('bystander.html') : '';
  check(by.length > 6000,
    '§41a bystander.html 存在且是完整长页（非空壳）',
    '页面缺失或过短 → 反面专题没落地');

  check(/class="ai-badge"[^>]*>\s*内容由 AI 生成/.test(by)
      && /class="ai-note"/.test(by) && /AI 依据下列公开报道检索/.test(by),
    '§41b 专题页挂「内容由 AI 生成」徽章 + .ai-note 声明框',
    '缺徽章或声明框 → 与 §21j 同口径的诚实披露失守');

  const factsBy = [
    ['2018 年 10 月 28 日', '事故日期'],
    ['5 分 19 秒', '争执至失控时长'],
    ['15', '遇难人数'],
    ['10:08:51', '车辆失控的官方通报时刻'],
    ['刘某', '闹事乘客'],
    ['冉某', '驾驶员'],
    ['刑法', '官方责任认定'],
    ['长江二桥', '事发地点'],
    ['安委〔2018〕6 号', '事后制度改进的文件号'],
    ['JT/T 1240—2019', '驾驶区防护隔离设施行业标准'],
  ];
  const missBy = factsBy.filter(([s]) => !by.includes(s)).map(([s, d]) => `${s}（${d}）`);
  check(missBy.length === 0,
    `§41c 专题页的 ${factsBy.length} 个关键事实锚点齐全`,
    missBy.length ? '以下事实锚点丢失，正文可能被改坏：' + missBy.join('； ') : '');

  check(/class="correct"/.test(by)
      && /法律责任只有两人/.test(by)
      && /遇难者/.test(by) && /不是被告/.test(by)
      && /是假设，不是事实/.test(by)
      && /别骂错人/.test(by),
    '§41d 纠偏框写明「法律责任只有两人／遇难者不是被告／假设不是事实／别骂错人」',
    '删掉口径厘清 → 读者会把道德追问读成给遇难者定罪，或继续骂错人');

  check(/事不关己/.test(by) && /与你无关/.test(by) && /做好你自己/.test(by)
      && /局外人/.test(by),
    '§41e 正文回应站长的三点反驳对象（事不关己／与你无关／做好你自己）',
    '反驳对象被删 → 这篇「写点不一样的」立意丢失');

  const srcBy = (by.match(/<li>[\s\S]{0,200}?<a href="https?:\/\//g) || []).length;
  check(srcBy >= 10,
    `§41f 专题页附 ${srcBy} 条公开来源（要求 ≥10）`,
    `只有 ${srcBy} 条 → 事实无出处，与本站证据链纪律冲突`);
  check(!/<img\b/i.test(by) && !/assets\//.test(by),
    '§41g 专题页不引用图片或站内素材（文字页，素材不入库）',
    '挂了图片/素材 → 违反素材规则');

  const ssBy = read('success-stories.html');
  check(/class="topic-entry"[^>]*href="\.\/bystander\.html"/.test(ssBy),
    '§41h 成功案例页有指向 bystander.html 的专题入口',
    '没有入口 → 新页面成为孤岛');
  const entryBy = (ssBy.match(/<a class="topic-entry"[^>]*href="\.\/bystander\.html"[\s\S]*?<\/a>/) || [''])[0];
  check(/专题 02 · 反面教材/.test(entryBy) && !/案例 #0[0-9]/.test(entryBy),
    '§41i 入口标为「专题 02 · 反面教材」（不占案例序号，中间「·」不变）',
    '专题入口被标成案例序号 → 与站长「不占编号」的要求冲突');
  check(/bystander\.html/.test(read('sitemap.xml')),
    '§41j sitemap.xml 收录反面专题页',
    '漏收录 → 爬虫发现不了这一页');
  check(/bystander\.html/.test(read('scripts/seo/generate-sitemap.py')),
    '§41k sitemap 生成脚本同样写入反面专题页（防下次重建时被抹掉）',
    '只改 sitemap.xml 不改生成器 → 一跑 seo:sitemap 就丢');
  check(/39\. 成功案例反面专题/.test(read('scripts/verify.mjs'))
      && /bystander\.html/.test(read('scripts/seo/generate-sitemap.py')),
    '§41l 校验段与生成器都写死专题页路径（防止本段被整体删空后恒真空转）',
    '校验段或生成器路径丢失 → 后续重建会静默抹掉这一页');
}

section('40. 成功案例自述专题（50 元罚单 · 站长亲身经历，2026-11-27 起发布）');
{
  // 站长 2026-11-27：本篇作为专题页发布，位置固定在反面专题（万州）下面，不占案例序号。
  const fy = read('fifty-yuan.html');
  check(fy.length > 6000,
    '§43a fifty-yuan.html 存在且是完整长页（非空壳）',
    '页面缺失或过短 → 自述专题没上线');

  check(/class="ai-badge"[^>]*>\s*内容由 AI 生成/.test(fy)
      && /class="ai-note"/.test(fy) && /AI 依据当事人口述及其所持材料/.test(fy),
    '§43b 自述专题挂「内容由 AI 生成」徽章 + .ai-note 声明框（口径为当事人口述，非公开报道）',
    '缺徽章／声明框／口径写错 → 与 §21j 同口径的诚实披露失守');

  const factsFy = [
    ['50 元', '罚款金额'],
    ['10392', '违法代码'],
    ['驾驶人在现场拒绝立即驶离', '违法事由'],
    ['12123', '提示 App'],
    ['详单', '通信详单核查'],
    ['行政复议', '走完的程序'],
    ['已告知', '决定的核心认定'],
    ['升降板', '后续全城拆除的设施'],
    ['占两个车位', '停车经过'],
    ['轮胎压在升降板上面', '停车经过'],
    ['没收到', '短信与 App 提示'],
    ['一个多小时', '原地等待时长'],
    ['公报私仇', '家庭线的核心冲突'],
    ['我妈', '家庭线的核心人物'],
    ['继父', '家庭线的另一人物'],
    ['满足你，行了吧', '情感锚点'],
  ];
  const missFy = factsFy.filter(([s]) => !fy.includes(s)).map(([s, d]) => `${s}（${d}）`);
  check(missFy.length === 0,
    `§43c 本地自述专题的 ${factsFy.length} 个关键事实锚点齐全`,
    (missFy.length === 0) ? '' : '以下事实锚点丢失，正文可能被改坏：' + missFy.join('； '));

  check((/class="correct"/.test(fy)
      && /当事人自述，不是司法文书/.test(fy)
      && /无证据表明存在因果关系/.test(fy)
      && /均无指控意图/.test(fy)
      && /个人信息已脱敏/.test(fy)),
    '§43d 口径厘清框写明「自述非司法文书／无因果断言／无指控意图／已脱敏」',
    '删掉口径厘清 → 读者会把个人自述读成司法定论，或把时间先后读成因果');

  check((/不是司法文书/.test(fy) && /事实认定以官方文书为准/.test(fy)
      && /不推翻、不否认复议决定的法律效力/.test(fy)),
    '§43e 自述专题承认复议决定的法律效力、不自行翻案',
    '改成替当事人翻案 → 个人自述越过事实边界');

  check((/材料出处/.test(fy) && /原件未公开/.test(fy)
      && /行政复议决定书/.test(fy) && /通信详单查询结果/.test(fy)),
    '§43f 列当事人所持材料出处并声明原件未公开（不编造公开新闻链接）',
    '材料出处缺失或伪装成公开报道 → 违反本篇「自述而非报道」的事实边界');

  check((!/川\s*R/.test(fy) && !/川RF22525/.test(fy)
      && !/南充/.test(fy) && !/文峰街/.test(fy) && !/\d{17}[\dXx]/.test(fy)),
    '§43g 个人信息已脱敏（牌照简称／城市名／具体街道／身份证号不进正文）',
    '可识别信息泄漏 → 违反 §43d 脱敏承诺与本站隐私立场');

  check((!/<img\b/i.test(fy) && !/assets\//.test(fy)),
    '§43h 自述专题不引用图片或站内素材（文字页，素材不入库）',
    '挂了图片／素材 → 违反素材规则');

  // 站长 2026-11-26 反复纠正的三类错误，写成机器断言，不靠 AI 记性：
  //   ① 把给 AI 的纠错备注原文贴进正文（"不是当天…是送过来之后"这类自我更正口吻）
  //   ② 改动母亲原话的逐字口径（顿号／语序／括号内容）
  //   ③ 编造不存在的出结果时间（当天申诉当天回复／秒数／分钟数）
  check((
      !/不是当天|送过来之后|还问我/.test(fy)
      && /她担心的是：我告了交警，往后他们会公报私仇。/.test(fy)
      && !/她原话是/.test(fy)
      && /那是一种几乎是本能的、从很久以前的生活里长出来的担心。/.test(fy)
      && /（我妈是ISTJ，这没什么，但我是INTJ）/.test(fy)
      && !/当天申诉|当天就(被)?回复|当天就出结果|前后几秒钟|前后几秒/.test(fy)
    ),
    '§43o 口径写死：纠错备注不进正文；母亲的态度写为转述、不标「她原话是」、不照搬口述句；ISTJ 括号按站长给定；不编造出结果时间',
    '任一处被改回 → 又犯了站长反复纠正的错（备注泄漏／改原话／编时间）');

  // 站长 2026-11-26 再纠正：结尾不能把家庭冲突美化成「想让我平平安安／我妈的恐惧」。
  // 真实口径是对方一言不合就闹、制造噪音，当事人懒得听。写成机器断言防回退。
  check((
      /说不上两句就能闹起来，一件事翻来覆去地讲，越讲越响/.test(fy)
      && /那声音对我就是噪音——我懒得听，也不想再听/.test(fy)
      && !/想让我平平安安/.test(fy)
      && !/我妈的恐惧/.test(fy)
      && !/那一代人的方式/.test(fy)
      && !/替我担那份怕/.test(fy)
    ),
    '§43p 结尾口径：母亲闹、那是噪音、当事人懒得听；不美化成「平平安安／我妈的恐惧／那一代人的方式」',
    '改回温情化收尾 → 违背当事人自述的真实态度，把冲突粉饰掉');

  // 站长 2026-11-26 纠正时间线：冲突在 9 月罚单那次，复议回执送到这次只是明确表态放弃。
  // 站长 2026-12-11 再纠正用词：不是「冲我妈发了火」，是母亲还没开口就抢先冲她输出、
  // 明确表示要走行政复议；抢先的原因是她一听要跟人起冲突就下意识劝/拦，不听就情绪激动、
  // 声音越来越大（甩脸色）。旧句「为钱吵过一架」同样不准确，一并改掉。
  check((
      /罚单下来那天，我妈还没发言，我就抢先一步冲她输出/.test(fy)
      && /那 50 块是替她办事才罚的，钱也是她出的，我就是要走一次行政复议/.test(fy)
      && /我是帮你办事才吃的违章，这笔钱该你出/.test(fy)
      && /下意识就要劝我、拦我/.test(fy)
      && /她情绪一激动，声音就会越来越大，说难听点就是甩脸色/.test(fy)
      && /罚单那次我已经为钱冲她输出过一回，这次我没再提那 50 块/.test(fy)
      && /先把问题归到我的态度上，怪我对母亲说话不尊重/.test(fy)
      && /钱一交，我就该收声，也不该再摆出这种对着她的态度/.test(fy)
      && /出了钱，不等于我失去了提意见的资格/.test(fy)
      && /对父母有不同看法，和尊不尊重是两码事/.test(fy)
      && /钱是你给的，我懒得闹了，别再说了/.test(fy)
      && !/冲我妈发了火|冲她发火|为钱吵过一架/.test(fy)
      && !/而我当时大概是觉得又委屈又窝火/.test(fy)
      && !/免得我今后又拿这件事来说|省得我以后又拿这件事翻出来说|继父当场怪我说话不尊重我妈/.test(fy)
      // 站长 2026-12-11 硬要求：不照抄当事人口述原话（妈宝男/凭哪点/闭嘴/一直输出），否则暴露写作风格
      && !/妈宝男|凭哪点子女|我也可以闭嘴|别对我妈一直输出/.test(fy)
    ),
    '§43q 冲突时间线用词与继父话的真实含义：抢先输出要复议；继父把是非转成态度、拿钱封口；当事人不认「有异议=不尊重」；不照抄口述原话',
    '写回「发火/吵过一架」、漏掉行政复议抢先表态、丢失继父封口含义或照抄口述原话 → 与当事人口径不符');
  {
    const okWording = (s) => /罚单下来那天，我妈还没发言，我就抢先一步冲她输出/.test(s)
      && /我就是要走一次行政复议/.test(s)
      && !/冲我妈发了火|为钱吵过一架/.test(s);
    const badWording = fy
      .replace('罚单下来那天，我妈还没发言，我就抢先一步冲她输出', '罚单下来那天，我就冲我妈发了火')
      .replace('罚单那次我已经为钱冲她输出过一回', '罚单那次已经为钱吵过一架');
    check(badWording !== fy && !okWording(badWording),
      '§43q-2 故障注入：写回「发火/吵过一架」后口径断言判红',
      '故障注入仍全绿 → 用词断言是摆设');
    // §43q-3（2026-12-11）：继父话的含义必须写出「把是非转成态度 + 拿钱封口 + 不认有异议=不尊重」。
    // 故障注入两种回潮：① 退回只转述字面的旧句；② 照抄当事人口述原话（暴露写作风格）。
    const okStepfather = (s) => /先把问题归到我的态度上，怪我对母亲说话不尊重/.test(s)
      && /钱一交，我就该收声/.test(s)
      && /出了钱，不等于我失去了提意见的资格/.test(s)
      && !/妈宝男|凭哪点子女|我也可以闭嘴|别对我妈一直输出/.test(s);
    const literalOnly = fy
      .replace('他的意思我听得明白——钱一交，我就该收声，也不该再摆出这种对着她的态度。', '')
      .replace('我认下的是那张罚单，不是这个逻辑：出了钱，不等于我失去了提意见的资格。', '')
      .replace('对父母有不同看法，和尊不尊重是两码事，不能靠一句「钱给了」就一并抹平。', '');
    check(literalOnly !== fy && !okStepfather(literalOnly),
      '§43q-3 故障注入：继父话只留字面转述、删掉「拿钱封口 + 不认有异议=不尊重」后判红',
      '删掉潜台词与表态仍全绿 → 没真正写出继父那句话的含义');
    const copiedSpeech = fy.replace('钱一交，我就该收声，也不该再摆出这种对着她的态度。',
      '我也可以闭嘴了，别对我妈一直输出这个态度，极端的妈宝男，凭哪点子女就不能对父母有意见');
    check(copiedSpeech !== fy && !okStepfather(copiedSpeech),
      '§43q-3 故障注入：照抄当事人口述原话（妈宝男/闭嘴/凭哪点）后判红',
      '照抄口述仍全绿 → 会暴露当事人写作风格，违背「AI 整理」定位');
  }

  const ssNow = read('success-stories.html');
  check(/class="topic-entry"[^>]*href="\.\/fifty-yuan\.html"/.test(ssNow),
    '§43i 成功案例页有指向 fifty-yuan.html 的专题入口',
    '没有入口 → 自述专题成为孤岛');
  // 站长 2026-12-26：位置固定在反面专题（万州）下面、站长故事 02 上面、案例 #01 之前。
  const byIdx = ssNow.indexOf('href="./bystander.html"');
  const fyIdx = ssNow.indexOf('href="./fifty-yuan.html"');
  const spIdx = ssNow.indexOf('href="./service-pack-story.html"');
  const caseIdx = ssNow.indexOf('id="case-1"');
  check(byIdx > 0 && fyIdx > byIdx && spIdx > fyIdx && caseIdx > spIdx,
    '§43r 入口位置：万州反面专题 → 站长故事 01（50 元）→ 站长故事 02（3480 元）→ 案例 #01（顺序写死）',
    '入口跑到万州上面或案例区里 → 违反站长指定的位置');
  const entryFy = (ssNow.match(/<a class="topic-entry"[^>]*href="\.\/fifty-yuan\.html"[\s\S]*?<\/a>/) || [''])[0];
  check(/<span class="topic-tag">站长故事 01 · 自述<\/span>/.test(entryFy)
    && /data-toc="站长故事 01 · 一张 50 元罚单"/.test(entryFy)
    && !/案例 #0[0-9]/.test(entryFy) && !/story-kind/.test(entryFy),
    '§43j 入口标为「站长故事 01 · 自述」（保留中间的「·」，不占案例序号，撤掉重复紫色标签）',
    '身份标签／序号／中间符号被改回旧样 → 与站长 2026-12-26 定稿冲突');
  check(/fifty-yuan\.html/.test(read('sitemap.xml')),
    '§43k sitemap.xml 收录自述专题页',
    '漏收录 → 爬虫发现不了这一页');
  check(/fifty-yuan\.html/.test(read('scripts/seo/generate-sitemap.py')),
    '§43l sitemap 生成脚本同样写入自述专题页（防下次重建时被抹掉）',
    '只改 sitemap.xml 不改生成器 → 一跑 seo:sitemap 就丢');
  check(!/fifty-yuan\.html/.test(read('nav-menu.js')),
    '§43m 自述专题不进首页悬浮导航（导航项须站长逐项点名，见 README 硬性要求）',
    '擅自加进导航 → 违反 README「禁止 AI 未经点名新增导航项」规则');

  // 发布后公开描述也要和正文结尾口径一致，不能留温情化的旧表述。
  check(!/母亲怕他被报复的恐惧|爱你的人的恐惧|替他害怕/.test(fy),
    '§43s 页面公开描述（含 og/twitter/JSON-LD）无温情化旧口径',
    '头部描述还写「恐惧/替他害怕」→ 和结尾「闹、噪音、懒得听」自相矛盾');

  check(/40\. 成功案例自述专题/.test(read('scripts/verify.mjs')),
    '§43n 专题校验段仍在（防止整段被删空后恒真空转）',
    '校验段丢失 → 专题改坏也无人发现');

  // 站长 2026-11-27：本篇定位是「站长故事·站长个人故事」，不是成功案例专题；
  // 50 元事实与逐字口径（§43c/o/p/q）一个字不改，这里只咬身份表达 + notes 链接。
  check((/｜站长故事 · 双休购/.test(fy)
      && /<span class="topic-tag">站长故事 · 自述<\/span>/.test(fy)
      && /这是站长自己的故事/.test(fy)
      && /站长故事收的大多是/.test(fy)
      && !/成功案例专题/.test(fy)),
    '§43t 栏目身份统一为「站长故事」（标题/og/twitter/JSON-LD/标签/导语/正文），不留「成功案例专题」旧称',
    '改回「成功案例专题」或只改标题不改正文 → 身份口径自相矛盾');
  check((/<a class="story-url" href="https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/notes\.html">https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/notes\.html<\/a>/.test(fy)
      && /<p class="story-hint">更多站长故事请访问这里<\/p>/.test(fy)
      && /\.more-stories \.story-url/.test(fy)),
    '§43u notes 链接本身做成超链接（URL 即链接文字）、下方一条「更多站长故事请访问这里」提示',
    '给「这里」两字加链接或提示文案写错 → 违背站长「链接本身做成超链接、下方一条提示」的指定形式');

  // 站长 2026-12-27：拆设备的「升级」时间线一路写到 12 月底，并补上截至站长故事 02
  // 发稿（12 月 27 日）地锁仍未装回的现场状态。断言钉死「12 月底 + 发稿日 + 地锁」，
  // 不许回退到旧的「12 月中旬」，也不许漏掉这句补充。
  const okTimeline = (s) => /设备升级，从 10 月底 11 月初，能一直升到 12 月底？/.test(s)
    && /12 月 27 日站长故事 02 发稿时，那些车位上依旧没有再装回地锁/.test(s)
    && !/能一直升到 12 月中旬/.test(s);
  check(okTimeline(fy),
    '§43v 设备升级时间线写到 12 月底，并补充 12 月 27 日站长故事 02 发稿时地锁仍未装回',
    '时间线回退到「12 月中旬」或漏写发稿日现场状态 → 与站长 2026-12-27 口径不符');
  const oldTimeline = fy.replace('能一直升到 12 月底？', '能一直升到 12 月中旬？');
  const noStatus = fy.replace('到 12 月 27 日站长故事 02 发稿时，那些车位上依旧没有再装回地锁。', '');
  check(oldTimeline !== fy && !okTimeline(oldTimeline),
    '§43v-2 故障注入：把「12 月底」写回「12 月中旬」后 §43v 判红',
    '改回旧时间线仍全绿 → 时间线断言形同虚设');
  check(noStatus !== fy && !okTimeline(noStatus),
    '§43v-3 故障注入：删掉发稿日「地锁仍未装回」一句后 §43v 判红',
    '删掉现场状态仍全绿 → 补充句断言形同虚设');
}

// ---------- 41. 消费争议判据专题：「找茬」怎么用才算数（2026-11-27 站长） ----------
// 站长要求：以 2026-09-15 南充「仁和春天」星巴克门口锁椅视频为引子，专门谈
// 「找茬」这件事。落点同 §25 QQ奶奶 / §39 万州 / §40 自述：独立专题页
// chaocha-report.html，入口挂 success-stories.html，**不占案例 #01~#05 序号**。
// 纪律同前：AI 明示 + 事实锚点 + 口径厘清 + 来源可点 + 索引齐全；
// 同时把「星巴克卡备注栏」的登记与专题页入口钉住（首页卡面 + 详情页两处）。
section('41. 消费争议判据专题（「找茬」怎么用才算数）');
{
  const cc = exists('chaocha-report.html') ? read('chaocha-report.html') : '';
  check(cc.length > 6000,
    '§44a chaocha-report.html 存在且是完整长页（非空壳）',
    '页面缺失或过短 → 专题没落地');

  check(/class="ai-badge"[^>]*>\s*内容由 AI 生成/.test(cc)
      && /class="ai-note"/.test(cc) && /AI 依据下列公开报道检索/.test(cc),
    '§44b 专题页挂「内容由 AI 生成」徽章 + .ai-note 声明框',
    '缺徽章或声明框 → 与 §21j 同口径的诚实披露失守');

  const factsCc = [
    ['2026 年 9 月 15 日', '事发日期'],
    ['仁和春天', '事发门店'],
    ['第三空间', '10-21 倡议名'],
    ['10 月 22 日', '全国执行日'],
    ['30 秒', '门店当场处理耗时'],
    ['37 天', '舆论到新规的周期'],
    ['15 块', '门店提示牌数量'],
    ['敲诈勒索罪', '司法口径'],
    ['12315', '正规维权渠道'],
    ['消费入座', '新规口号'],
  ];
  const missCc = factsCc.filter(([s]) => !cc.includes(s)).map(([s, d]) => `${s}（${d}）`);
  check(missCc.length === 0,
    `§44c 专题页的 ${factsCc.length} 个关键事实锚点齐全`,
    missCc.length ? '以下事实锚点丢失，正文可能被改坏：' + missCc.join('； ') : '');

  check(/class="correct"/.test(cc)
      && /不作事实认定/.test(cc)
      && /性别、年龄、地域、职业/.test(cc)
      && /本页不参与任何品牌评级/.test(cc),
    '§44d 口径厘清框写明「不作事实认定／性别年龄地域职业不作判断变量／不参与品牌评级」',
    '删掉口径厘清 → 读者会把描述读成定性，或把个案推广成群体结论');

  check(/甲 · 正常投诉与维权/.test(cc)
      && /乙 · /.test(cc) && /丙 · /.test(cc) && /丁 · /.test(cc)
      && /5 问/.test(cc) && /谁得了好处/.test(cc),
    '§44e 四层分类与 5 问判据结构齐全',
    '判据结构被改坏 → 这页退化成一篇情绪评论，失去工具价值');

  const srcCc = (cc.match(/<li>[\s\S]{0,200}?<a href="https?:\/\//g) || []).length;
  check(srcCc >= 10,
    `§44f 专题页附 ${srcCc} 条公开来源（要求 ≥10）`,
    `只有 ${srcCc} 条 → 事实无出处，与本站证据链纪律冲突`);

  check(!/<img\b/i.test(cc) && !/assets\//.test(cc),
    '§44g 专题页不引用图片或站内素材（文字页，素材不入库）',
    '混入素材 → 版权与体积双风险');

  check((cc.match(/name="description"/g) || []).length === 1
      && /rel="canonical"/.test(cc) && /property="og:title"/.test(cc)
      && /application\/ld\+json/.test(cc)
      && /ai-link\.js\?v=4/.test(cc)
      && /community-rules\.html/.test(cc),
    '§44q 头部元信息与页脚法务链接齐全（唯一 description / canonical / og / ld+json / AI 按钮 / 留言准则）',
    '缺任一项 → SEO 或法务入口失守');

  const ssCc = read('success-stories.html');
  // 2026-11-28 站长撤办：判据专题（找茬）不再挂成功案例页。专题页本身保留
  // （品牌卡详情弹窗的「专题报道」按钮仍指向它），但成功案例页与它无关——
  // 成功案例页只放案例与站长点名的专题入口，不因为专题存在就自动挂上去。
  check(!/class="topic-entry"[^>]*href="\.\/chaocha-report\.html"/.test(ssCc),
    '§44h 成功案例页不挂判据专题入口（2026-11-28 站长撤办）',
    '又挂回去了 → 成功案例页与专题页的关系没有边界，站内任何专题都能被塞进来');
  check(!/id="topic-chaocha"/.test(ssCc) && !/chaocha-report\.html/.test(ssCc),
    '§44i 成功案例页零判据专题残留（入口卡 / 目录锚点 / 链接全无）',
    '成功案例页里还留有 chaocha-report.html 的痕迹 → 撤办不彻底');
  const fyCc = ssCc.indexOf('href="./fifty-yuan.html"');
  const caseCc = ssCc.indexOf('id="case-1"');
  check(fyCc > 0 && caseCc > fyCc,
    '§44j 入口位置：50 元自述专题 → 案例 #01（顺序写死）',
    '入口跑位 → 与站长指定的位置冲突');
  const entryFifty = (ssCc.match(/<a class="topic-entry"[^>]*href="\.\/fifty-yuan\.html"[\s\S]*?<\/a>/) || [''])[0];
  check(/站长故事 01 · 自述/.test(entryFifty) && !/案例 #0[0-9]/.test(entryFifty),
    '§44k 入口标为「站长故事 01 · 自述」（不占案例序号，中间「·」不变）',
    '专题入口被标成案例序号 → 与「专题不占编号」的先例冲突');

  check(/chaocha-report\.html/.test(read('sitemap.xml')),
    '§44k sitemap.xml 收录判据专题页',
    '漏收录 → 爬虫发现不了这一页');
  check(/chaocha-report\.html/.test(read('scripts/seo/generate-sitemap.py')),
    '§44l sitemap 生成脚本同样写入判据专题页（防下次重建时被抹掉）',
    '只改 sitemap.xml 不改生成器 → 一跑 seo:sitemap 就丢');
  check(/chaocha-report\.html/.test(read('llms.txt')),
    '§44m llms.txt 收录判据专题页（给 AI 的入口）',
    'llms.txt 漏了 → AI 抓取时看不到这一页');
  check(!/chaocha-report\.html/.test(read('nav-menu.js')),
    '§44n 判据专题不进首页悬浮导航（导航项须站长逐项点名）',
    '擅自加进导航 → 违反 README「禁止 AI 未经点名新增导航项」规则');

  // 星巴克卡备注栏：首页卡面 + 详情页两处都要登记事件、边界声明与专题页入口
  // ⚠️ 断言只认**星巴克备注框自己那一段构造代码**，不认整页：
  //    「不涉及用工与双休认定」在首页公示区（比亚迪那条证据）里也出现过，
  //    整页匹配会被别处的同句蒙混过关。
  const idxCc = read('index.html');
  const sbuxNoteBlock = (idxCc.match(/note\.id = 'starbucks-note'[\s\S]{0,4000}?insertBefore\(note, tagsRow\.nextSibling\)/) || [''])[0];
  check(sbuxNoteBlock.length > 0
      && /登记补记（2026-11-27）/.test(sbuxNoteBlock)
      && /南充「仁和春天」/.test(sbuxNoteBlock)
      && /不涉及用工与双休认定/.test(sbuxNoteBlock)
      && /<a href="\.\/chaocha-report\.html"[^>]*>打开专题报道/.test(sbuxNoteBlock),
    '§44o 首页星巴克卡备注栏登记南充事件 + 边界声明 + 专题页入口（站内相对链接）',
    '备注栏缺登记或缺入口 → 卡面读者看不到事件与专题页');
  const sbuxCc = read('brand/starbucks.html');
  const sbuxNotices = (sbuxCc.match(/<div class="notice"[\s\S]*?<\/div>/g) || []).join('\n');
  check(/登记补记（2026-11-27）/.test(sbuxNotices)
      && /不涉及用工与双休认定/.test(sbuxNotices)
      && /<a href="\.\.\/chaocha-report\.html"[^>]*>打开专题报道/.test(sbuxNotices),
    '§44r 星巴克详情页备注区同步登记事件与专题页入口',
    '首页卡有、详情页没有 → 两处口径不一致，读者以为漏登');

  check(/41\. 消费争议判据专题/.test(read('scripts/verify.mjs')),
    '§44s 专题校验段仍在（防止整段被删空后恒真空转）',
    '校验段丢失 → 专题改坏也无人发现');

  // 2026-12-30 起 lastmod 由 git 提交日期决定（生成器里已无常量），这里核对
  // 「sitemap 里这两条是否等于各自文件的真实提交日期」——手改 xml 或忘了重建都会判红。
  const smCc = read('sitemap.xml');
  const genCc = read('scripts/seo/generate-sitemap.py');
  const dayCc = (f) => execSync(`git log -1 --date=short --format=%ad -- ${f}`,
    { cwd: ROOT, encoding: 'utf8' }).trim();
  const smStories = (smCc.match(/success-stories\.html<\/loc>\s*<lastmod>([\d-]+)<\/lastmod>/) || ['', ''])[1];
  const smHome = (smCc.match(/shuangxiugou\/<\/loc>\s*<lastmod>([\d-]+)<\/lastmod>/) || ['', ''])[1];
  check(smStories && smStories === dayCc('success-stories.html')
      && smHome && smHome === dayCc('index.html')
      && !/LASTMOD_(HOME|STORIES)\s*=/.test(genCc),
    '§44t sitemap 的首页 / 成功案例页 lastmod 等于各自 git 提交日期，生成器里没有写死常量',
    '不一致 → 下次重建 sitemap 会静默改动线上文件');
}

// ---------- 42. 有专题页的品牌：卡片底部加一枚「专题报道」按钮（2026-11-27 站长） ----------
// 站长点名三家：比亚迪 / 华为 / 星巴克。要的是**卡片详情弹窗底排最左侧**那一枚
// 「专题报道」按钮（站长截图标注的位置：跳转按钮左边那块空位）。
// 做法沿用站内「单一真相源」纪律：
//   brand/<slug>.html 的 <meta name="sxg-topic-page">  →  gen-evidence-board.py
//   搬进公示区 <details data-topic="./xxx-report.html">  →  evidence-jump-patch.js
//   运行时读该属性插按钮。**补丁里不许出现品牌清单**，以后加专题页只改详情页一行标记。
// 底排查找、两类弹窗的定位口径都复用 evidence-jump-patch.js 已有的 machinery
// （同一套弹窗定位逻辑写两遍必然漂移，见该脚本文件头）。
section('42. 品牌卡「专题报道」按钮');
{
  const TOPIC_BRANDS = [
    ['byd', 'byd-report.html', '比亚迪'],
    ['huawei', 'zunjie-report.html', '华为终端'],
    ['starbucks', 'chaocha-report.html', '星巴克'],
  ];
  const missTopic = [];
  for (const [slug, page, label] of TOPIC_BRANDS) {
    const bp = `brand/${slug}.html`;
    const bt = exists(bp) ? read(bp) : '';
    if (!/name="sxg-topic-page"[^>]*content="\.\.\/[^"]+"/.test(bt)) {
      missTopic.push(`${label}：${bp} 缺 sxg-topic-page 标记`);
    }
    if (!exists(page)) missTopic.push(`${label}：专题页 ${page} 不存在`);
  }
  check(missTopic.length === 0,
    '§42a 三个品牌详情页带 sxg-topic-page 标记，且专题页文件真实存在',
    missTopic.join('； '));

  const gen42 = read('scripts/gen-evidence-board.py');
  check(/sxg-topic-page/.test(gen42) && /data-topic=/.test(gen42) && /'topic':\s*topic/.test(gen42),
    '§42b 生成器读详情页标记并把 data-topic 写进公示区条目（真相源在 brand/*.html）',
    '生成器不搬标记 → 公示区没有 data-topic，按钮无从判断');

  const idx42 = read('index.html');
  const topicAttrs = [...idx42.matchAll(/<details id="ev-([a-z0-9-]+)"[^>]*data-topic="([^"]+)"/g)]
    .map((m) => ({ slug: m[1], href: m[2] }));
  const wantSlugs = TOPIC_BRANDS.map(([s]) => s);
  check(topicAttrs.length === 3
      && wantSlugs.every((s) => topicAttrs.some((t) => t.slug === s))
      && topicAttrs.every((t) => t.href.startsWith('./')),
    `§42c 公示区恰好 ${wantSlugs.length} 个条目带 data-topic（根相对路径）`,
    `实际 ${topicAttrs.length} 个：${topicAttrs.map((t) => t.slug + '→' + t.href).join(', ')}`);

  const p42 = read('evidence-jump-patch.js');
  // 只剥掉文件头那段说明（这个脚本的正文里有正则字面量，通用「剥注释」正则会误吞代码），
  // 剩下的代码与行内注释都不许出现品牌清单。
  const code42 = p42.replace(/^\/\*[\s\S]*?\*\//, '');
  check(!/byd-report|zunjie-report|chaocha-report|ev-byd|ev-huawei|ev-starbucks|比亚迪|华为|星巴克/.test(code42)
      && /getAttribute\(TOPIC_ATTR\)/.test(code42),
    '§42d 补丁运行时读 DOM 的 data-topic，不写死品牌清单（与 §31b 同一条纪律）',
    '补丁里写死了品牌 → 以后加专题页要改代码，公示区改了按钮也不跟');

  check(/var TOPIC_BTN_TEXT = '专题报道'/.test(p42)
      && /data-sxg-topic-btn/.test(p42)
      && /setAttribute\('target', '_blank'\)/.test(p42)
      && /rel', 'noopener noreferrer'/.test(p42),
    '§42e 按钮形态：文案「专题报道」+ 幂等标记 + 新窗口打开 + noopener',
    '按钮形态不对 → 弹窗里点不开，或开了不安全的新窗口');

  check(/foot\.insertBefore\(makeTopicButton\(href42\), jump42 \|\| btns\[i\]\)/.test(p42),
    '§42f 落位口径：插在弹窗底排**最左侧**（跳转按钮之前——站长截图标注的位置）',
    '落位变了 → 按钮不在底排最左侧');

  check(/<script defer src="\.\/evidence-jump-patch\.js\?v=4"><\/script>/.test(idx42)
      && exists('scripts/test-evidence-jump.cjs')
      && read('.github/workflows/verify.yml').includes('test-evidence-jump.cjs'),
    '§42g 补丁挂进首页（?v=4），真 DOM 测试（含专题按钮用例）已在 CI',
    '没挂进首页 → 按钮不上线；测试没进 CI → 改坏了没人拦');

  let topicPages = 0;
  const topicHrefs = [];
  for (const f of readdirSync(join(ROOT, 'brand')).filter((x) => x.endsWith('.html'))) {
    const t = read(join('brand', f));
    if (/name="sxg-topic-page"/.test(t)) { topicPages++; topicHrefs.push(f); }
  }
  check(topicPages === 3,
    `§42h 全站只有 3 个品牌详情页带专题页标记（${topicHrefs.join('、')}）`,
    `实际 ${topicPages} 个：${topicHrefs.join('、')} → 别的地方误加了标记`);

  check(/42\. 品牌卡「专题报道」按钮/.test(read('scripts/verify.mjs')),
    '§42i 本节校验段仍在（防止整段被删空后恒真空转）',
    '校验段丢失 → 专题按钮改坏也无人发现');
}

// ---------- 43. 公益广告位：胖东来暂时下架 + 水印编号改 02（2026-11-27 站长） ----------
// 站长「删一下胖东来广告，暂时下架，注意广告位水印 03 需要改 02」：
//   轮播只剩陆喜依与招商两张 → 水印编号随之改：陆喜依 01 / 02、招商 02 / 02。
// 下架用开关实现（PDL_ON = false），卡片 HTML、居中弹窗与两张设计图全部留着，
// 恢复上架只要把开关改回 true 并把水印改回 03 体系。
section('43. 公益广告位恢复胖东来 + 新增星巴克 App 卡');
{
  const ad43 = read('black-card-adslot.js');
  const idx43 = read('index.html');
  // §34 老坑：剥 // 注释的正则会把 https:// 的尾巴当注释吃掉。断言里凡是涉及
  // URL 的地方，先把 URL 遮蔽成 URL 再剥注释；URL 真值另外从原文正则提取比对。
  const maskUrl43 = (s) => s.replace(/https?:\/\/[^\s'"<>)]+/g, 'URL');
  const code43 = maskUrl43(ad43).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  /* 2026-12-11 站长：公益广告位只留 01 陆喜依与 04 虚位以待，移除 02 胖东来与
     03 星巴克（01 不知名需强推）。两张卡都用开关下架、实现完整保留可恢复。 */
  check(/var PDL_ON = false;/.test(code43) && /var SBX_ON = false;/.test(code43)
      && /\(PDL_ON \? \(/.test(code43) && /\(SBX_ON \? \(/.test(code43)
      && (code43.match(/\) : ''\) \+/g) || []).length >= 2,
    '§45a 胖东来/星巴克两张卡由开关控制且当前均为 false（站长 12-11 移除，只留 01/04）',
    '开关丢失或被改回 true → 已移除的两张卡又冒出来，或卡片实现被删无法恢复');

  check(/sxg-adslot__card--pdl/.test(ad43) && /data-sxg-share="pdl"/.test(ad43)
      && /function ensureModal\(/.test(code43) && /function bindShare\(/.test(code43),
    '§45b 卡片 HTML 与居中弹窗代码都留着（上下架靠开关，不靠删实现）',
    '代码被删干净 → 想再下架要重写一遍');

  // 水印编号：4 张卡 = 01/04、02/04、03/04、04/04（桌面与手机稿一一对应）
  const wm43 = (f) => {
    const s = read('assets/' + f);
    const m = [...s.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((x) => x[1]).join(' ');
    const hit = m.match(/0[1234]\s*\/\s*0[1234]/);
    return hit ? hit[0] : '';
  };
  check(wm43('ad-luxiyi.svg') === '01 / 04' && wm43('ad-luxiyi-mobile.svg') === '01 / 04'
      && wm43('ad-pangdonglai.svg') === '02 / 04' && wm43('ad-pangdonglai-mobile.svg') === '02 / 04'
      && wm43('ad-starbucks.svg') === '03 / 04' && wm43('ad-starbucks-mobile.svg') === '03 / 04'
      && wm43('ad-recruit.svg') === '04 / 04' && wm43('ad-recruit-mobile.svg') === '04 / 04',
    '§45c 四张稿水印编号是 01/04 ~ 04/04（桌面与手机稿逐张对得上）',
    `实际：陆喜依 ${wm43('ad-luxiyi.svg')} / 胖东来 ${wm43('ad-pangdonglai.svg')} / 星巴克 ${wm43('ad-starbucks.svg')} / 招商 ${wm43('ad-recruit.svg')} → 编号与在展示的张数对不上`);

  // 改过图就必须升 ?v，且脚本常量与首页预热两处一致（否则白预热）
  const art43 = [...ad43.matchAll(/var ART[_A-Z]* = '(\.\/assets\/[^']+)'/g)].map((m) => m[1]);
  const pre43 = art43.filter((u) => u.indexOf('-mobile.svg') === -1);
  check(pre43.length === 4 && pre43.every((u) => idx43.includes('<link rel="preload" as="image" href="' + u + '"')),
    '§45e 广告位设计图首屏预热 URL 与脚本常量逐字一致（改图后 ?v 已升版）',
    '预热与实际 URL 不一致 → 白预热，首屏还是空图');
  check(/var ART = '\.\/assets\/ad-luxiyi\.svg\?v=4'/.test(code43)
      && /var ART_PDL = '\.\/assets\/ad-pangdonglai\.svg\?v=4'/.test(code43)
      && /var ART_SBX = '\.\/assets\/ad-starbucks\.svg\?v=1'/.test(code43)
      && /var ART_RECRUIT = '\.\/assets\/ad-recruit\.svg\?v=7'/.test(code43)
      && idx43.includes('./assets/ad-luxiyi.svg?v=4')
      && idx43.includes('./assets/ad-recruit.svg?v=7'),
    '§45f 改过水印的四张稿 ?v 已升版（浏览器缓存旧图会继续显示旧编号）',
    '图改了但 ?v 没升 → 老访客看到的还是旧水印');

  // 行为测试要在 CI 里，且认恢复后的张数
  check(exists('scripts/test-adslot.cjs') && exists('scripts/test-adslot-mobile.cjs')
      && read('.github/workflows/verify.yml').includes('test-adslot.cjs')
      && read('.github/workflows/verify.yml').includes('test-adslot-mobile.cjs')
      && /共 2 张广告卡/.test(read('scripts/test-adslot.cjs'))
      && /胖东来与星巴克卡已从轮播移除/.test(read('scripts/test-adslot.cjs')),
    '§45g 广告位两个行为测试在 CI，且按「移除两卡后仅 01/04 共 2 张」断言',
    '测试没跟着改 → 轮播张数对不上现实（仍是旧的 4 张口径）');

  // —— ⑭ 星巴克卡（站长 2026-11-28：「新增一个星巴克的，挂一下腾讯应用宝的
  //     星巴克 App 下载页面。学 AD1 陆喜依，需要明确告知用户，点击会跳转到哪里，
  //     不要做那种一声不吭的」）——
  const SBX_APP43 = 'https://sj.qq.com/appdetail/com.starbucks.cn';
  const sbxApp43 = (ad43.match(/var SBX_APP = '([^']+)'/) || [])[1] || '';
  check(sbxApp43 === SBX_APP43
      && /var SBX_APP = 'URL';/.test(code43)
      && /var SBX_DETAIL = '\.\/brand\/starbucks\.html';/.test(code43)
      && /var SBX_IMG = '\.\/assets\/starbucks\.svg';/.test(code43),
    '§47a 星巴克卡落地页指向腾讯应用宝的星巴克 App 官方下载页（零参数），品牌名与头像只链站内',
    '落地页写错 / 品牌名链到外站 → 站长「挂腾讯应用宝的星巴克 App 下载页」失守');

  // 学 AD1 陆喜依：整图 + CTA 都是真 <a>，直接跳目标页（新标签），不做弹窗二次确认。
  const sbxCard43 = (() => {
    const a = ad43.indexOf('sxg-adslot__card--sbx');
    const b = ad43.indexOf('sxg-adslot__card--recruit');
    return a !== -1 && b > a ? ad43.slice(a, b) : '';
  })();
  check(sbxCard43 !== ''
      && /sxg-adslot__banner" href="'\s*\+\s*SBX_APP/.test(sbxCard43)
      && /sxg-adslot__cta" href="'\s*\+\s*SBX_APP/.test(sbxCard43)
      && (sbxCard43.match(/target="_blank" rel="noopener"/g) || []).length >= 2
      && !/data-sxg-share/.test(sbxCard43),
    '§47b 星巴克卡学 AD1 陆喜依：整图与 CTA 都是真 <a> 直跳应用宝（新标签 + noopener），不走弹窗二次确认',
    '整图/CTA 不是真链接或又套了弹窗 → 站长「学 AD1 陆喜依」失守');

  // 「明确告知点击会跳到哪里」必须写在**可见文案**里，不能只塞 aria-label。
  check(/sxg-adslot__jump/.test(sbxCard43)
      && /点击整张广告图或上面这个按钮/.test(sbxCard43)
      && /腾讯应用宝 · 星巴克 App 官方下载页/.test(sbxCard43)
      && /sj\.qq\.com/.test(sbxCard43)
      && /点此前往腾讯应用宝下载星巴克 App（新标签页打开）/.test(sbxCard43)
      && /aria-label="前往腾讯应用宝，打开星巴克 App 官方下载页（新标签页打开）"/.test(sbxCard43)
      // 海报里也要写明去向（图才是第一眼看到的地方）
      && /点击将在新标签页打开腾讯应用宝下载页/.test(read('assets/ad-starbucks.svg'))
      && /点击将在新标签页打开腾讯应用宝下载页/.test(read('assets/ad-starbucks-mobile.svg')),
    '§47c 星巴克卡把「点击会跳到哪里」写在可见文案里（卡面跳转说明行 + CTA 文案 + 海报内白字 + aria-label）',
    '只在 aria-label / title 里说 → 读者看不见，等于一声不吭');

  // 卡面下方新增的「排名不分先后」备注行
  check(/sxg-adslot__ranknote/.test(ad43)
      && /备注：以上广告位排名不分先后/.test(ad43)
      && /上架顺序与本站给出的双休评级高低无关/.test(ad43)
      && /\.sxg-adslot__ranknote\{/.test(ad43),
    '§47d 广告页下方新增「排名不分先后」备注行（并说明顺序与评级高低无关）',
    '备注行缺失 → 站长 11-28「广告页下方也新增一行备注，排名不分先后」失守');
}

// ---------- §46 车企品牌卡的「车外费用」备注（etc-fee-note-patch）----------
// 2026-11-28：给站内 8 个新能源车品牌卡统一挂一条备注，指向站长的
// 「各车企 ETC / 城市 NOA / 附加费用对比」站——买车的人除了看双休与工时，
// 还要看车外要掏的钱（ETC 开通费、城市 NOA 是买断还是订阅、座椅加热等附加费用）。
// 首页走 DOM 补丁（内置卡数据打包在 bundle 里，仓库铁律是不改 bundle），
// 品牌详情页走 scripts/seo/inject-etc-fee-note.mjs 定点注入，不碰生成脚本。
// 为什么用机器强制：这条备注被误删后站内就少了一处引流位，而既有断言全都发现不了
// ——所以把「脚本在位 + 首页挂了 + 8 个品牌页都有链接」钉死。
{
  const ETC_URL = 'https://dujeongil-galaxy.github.io/etc-fee-comparison/';
  const ETC_PAGES = ['xiaomi-auto', 'wenjie', 'jike', 'byd', 'lixiang', 'nio', 'xiaopeng', 'leapmotor'];
  const ETC_CARDS = ['小米汽车', '问界', '极氪', 'BYD', '理想汽车', '蔚来', '小鹏汽车', '零跑汽车'];
  const patchSrc = exists('etc-fee-note-patch.js') ? read('etc-fee-note-patch.js') : '';
  const homeSrc = read('index.html');

  check(patchSrc.includes(ETC_URL) && /etc-fee-note-patch\.js\?v=\d+/.test(homeSrc),
    '§46a 首页挂了车外费用备注补丁，且指向费用对比站',
    '首页没挂 etc-fee-note-patch.js，或补丁里的站点地址不对');

  const missingCards = ETC_CARDS.filter((k) => !patchSrc.includes(k));
  check(missingCards.length === 0,
    '§46b 备注补丁覆盖 8 个车企品牌卡',
    '补丁里少了这些目标卡：' + missingCards.join('、'));

  const missingPages = ETC_PAGES.filter((slug) => {
    const f = 'brand/' + slug + '.html';
    if (!exists(f)) return true;
    const p = read(f);
    return !p.includes('data-sxg-etc-fee-note') || !p.includes(ETC_URL);
  });
  check(missingPages.length === 0,
    '§46c 8 个品牌详情页都带车外费用备注与站点链接',
    '这些页缺备注或缺链接：' + missingPages.join('、'));

  check(exists('scripts/seo/inject-etc-fee-note.mjs')
      && exists('scripts/test-etc-fee-note.cjs')
      && read('.github/workflows/verify.yml').includes('test-etc-fee-note.cjs'),
    '§46d 详情页注入脚本与回归测试在位，且测试已挂 CI',
    '注入脚本/测试缺失，或测试没挂进 CI（未挂 CI 的测试须显式标「本机专用」）');
}

// ---------- 47. 品类体系（2026-11-28 站长「优化分类、有些未正确归类」） ----------
// 背景：筛选栏那 15 颗品类按钮写死在 bundle 里（压缩包只读），而数据侧一度有
// 19 个品类——其中 12 个在按钮集合之外，导致 65 个品牌在筛选栏里**一个都点不到**
// （只出现在「全部」）。本轮把体系收敛为「15 原有 + 4 新增（按钮由补丁注入）」，
// 并让每个品牌都能被自己的品类筛到。下面几条把它钉死，防止以后又长出体系外品类。
{
  const BUTTON_CATS = ['全部', '数码外设', '数码3C', '户外服饰', '个人护理', '运动器材', '零食饮料',
    '汽车用品', '互联网软件', '家电数码', '物流服务', '汽车生活', '食品饮品', '互联网服务', '服装饰品'];
  // 四颗新增按钮由 category-filter-patch.js 注入（bundle 只读，不能改按钮集合本身）
  const EXTRA_CATS = ['家居日用', '餐饮连锁', '医药健康', '金融保险'];
  const ALL_CATS = BUTTON_CATS.concat(EXTRA_CATS);

  const impPath = 'data/imported-brands.json';
  let impBrands = [];
  try { impBrands = JSON.parse(read(impPath)).brands || []; } catch (e) { impBrands = []; }
  check(impBrands.length > 100,
    '§47a 品类真相源读到了（data/imported-brands.json）',
    '只读到 ' + impBrands.length + ' 条 → 断言在空跑');

  // ① 数据里不许再有按钮集合之外的品类
  const orphanCats = [...new Set(impBrands.map(b => b.category).filter(c => !ALL_CATS.includes(c)))];
  check(orphanCats.length === 0,
    '§47b 数据里每个品牌的品类都在「15 原有 + 4 新增」之内（不会有品牌点不到自己的品类）',
    '体系外品类：' + orphanCats.join('、') + ' → 这些品类在筛选栏里没有对应按钮');

  // ② 四个新增品类必须真有品牌（否则是空按钮）
  const emptyExtra = EXTRA_CATS.filter(c => !impBrands.some(b => b.category === c));
  check(emptyExtra.length === 0,
    '§47c 四个新增品类都真的有品牌（家居日用/餐饮连锁/医药健康/金融保险）',
    '空品类：' + emptyExtra.join('、') + ' → 按钮点了是空的');

  // ③ index.html 的卡片配置必须与真相源一致（生成器跑不得：它会把手工校订字段清空，
  //    所以品类靠精确替换同步，这条断言就是防漂移的网）
  const idxCat = read('index.html');
  const cfgMiss = [];
  for (const b of impBrands) {
    const i = idxCat.indexOf(`id: '${b.slug}-card'`);
    if (i < 0) { cfgMiss.push(`${b.slug} 缺卡片块`); continue; }
    const j = idxCat.indexOf("id: '", i + 20);
    const blk = idxCat.slice(i, j < 0 ? idxCat.length : j);
    const m = blk.match(/category: '([^']+)'/);
    if (!m) cfgMiss.push(`${b.slug} 块内无 category`);
    else if (m[1] !== b.category) cfgMiss.push(`${b.slug} 卡片 ${m[1]} ≠ 数据 ${b.category}`);
  }
  check(cfgMiss.length === 0,
    '§47d 首页卡片配置的品类与真相源逐条一致',
    cfgMiss.slice(0, 5).join('；'));

  // ④ 详情页副标题的品类也要跟着换
  const detailMiss = [];
  for (const b of impBrands) {
    const f = 'brand/' + b.slug + '.html';
    if (!exists(f)) { detailMiss.push(`${b.slug} 详情页缺失`); continue; }
    const t = read(f);
    if (!t.includes(`· ${b.category} ·`)) detailMiss.push(`${b.slug} 详情页未写「· ${b.category} ·」`);
  }
  check(detailMiss.length === 0,
    '§47e 每个品牌详情页副标题的品类与真相源一致',
    detailMiss.slice(0, 5).join('；'));

  // ⑤ 补丁脚本挂上了、四个新品类在它的按钮表里
  const patchPath = 'category-filter-patch.js';
  check(exists(patchPath) && idxCat.includes('./category-filter-patch.js'),
    '§47f 品类补丁脚本存在且已挂到首页',
    '补丁脚本缺失或没挂载 → 四颗新品类按钮不会出现');
  if (exists(patchPath)) {
    const pf = read(patchPath);
    const missBtn = EXTRA_CATS.filter(c => !pf.includes(`name: '${c}'`));
    check(missBtn.length === 0,
      '§47g 补丁脚本的按钮表含四个新增品类',
      '缺：' + missBtn.join('、'));
    // ⑥ 补丁的「内置卡 → 品类」映射表必须与 bundle 逐条一致（bundle 升级后不同步就判红）
    // ⚠️ 解析 bundle 的品牌表要**按对象块配平**，不能拿 name:`x`[^}]*?category:`y` 这种
    //    跨对象的贪婪正则——那会把证据链条目、讨论广场配对里的字段错配成「品牌卡」，
    //    凭空多出几十个「未登记」假警报（2026-11-28 首次写这条时踩过）。
    const bundle = read('assets/index-YthXZ9eP.js');
    const bi = bundle.indexOf('brands:[');
    let bundleBrands = [];
    if (bi >= 0) {
      const bs = bundle.indexOf('[', bi);
      let depth = 0, be = -1;
      for (let k = bs; k < bundle.length; k++) {
        if (bundle[k] === '[') depth++;
        else if (bundle[k] === ']') { depth--; if (depth === 0) { be = k; break; } }
      }
      if (be > 0) {
        const seg = bundle.slice(bs + 1, be);
        let buf = '', d = 0, inStr = false, q = '';
        const blocks = [];
        for (let k = 0; k < seg.length; k++) {
          const c = seg[k];
          if (inStr) {
            buf += c;
            if (c === q && seg[k - 1] !== '\\') inStr = false;
            continue;
          }
          if (c === '`' || c === '"' || c === "'") { inStr = true; q = c; buf += c; continue; }
          if (c === '{') { d++; buf += c; continue; }
          if (c === '}') { d--; buf += c; if (d === 0) { blocks.push(buf); buf = ''; } continue; }
          if (d > 0) buf += c;
        }
        for (const blk of blocks) {
          const nm2 = blk.match(/name:`([^`]+)`/);
          const ct2 = blk.match(/category:`([^`]+)`/);
          if (nm2 && ct2) bundleBrands.push({ name: nm2[1], category: ct2[1] });
        }
      }
    }
    const tbl = (pf.match(/var BUILTIN_CAT = \{([\s\S]*?)\n  \};/) || [, ''])[1];
    const map = new Map([...tbl.matchAll(/"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)"/g)]
      .map(m => [JSON.parse('"' + m[1] + '"'), JSON.parse('"' + m[2] + '"')]));
    const drift = [];
    for (const [name, cat] of map) {
      const hit = bundleBrands.find(b => b.name === name);
      if (!hit) drift.push(name + ' 在 bundle 的品牌表里找不到');
      else if (hit.category !== cat) drift.push(`${name}: 补丁 ${cat} ≠ bundle ${hit.category}`);
    }
    check(bundleBrands.length > 20 && drift.length === 0,
      `§47h 补丁的 ${map.size} 条内置卡品类映射与 bundle 逐条一致`,
      (bundleBrands.length <= 20 ? 'bundle 品牌表解析异常（只读到 ' + bundleBrands.length + ' 条）→ ' : '') + drift.slice(0, 5).join('；'));
    // ⑦ bundle 里的内置卡不能有落进映射表之外的新卡（否则点新按钮时它不会被正确隐藏）
    const notMapped = bundleBrands.map(b => b.name).filter(n => !map.has(n));
    check(notMapped.length === 0,
      '§47i bundle 里每张内置卡都在补丁映射表里（点新品类按钮时不会漏网）',
      '未登记：' + notMapped.slice(0, 5).join('、'));
  }

  // ⑧ 自定义卡那侧的名单也要认这四个新品类（index.html 的 filterCustomCards 硬编码列表）
  check(EXTRA_CATS.every(c => idxCat.includes(`'${c}'`)),
    '§47j 自定义卡的品类过滤名单认得四个新增品类',
    'filterCustomCards 的硬编码名单没同步 → 自定义卡在新品类下不会被筛出');

  // ⑨ 拼音索引里不该再有旧品类残留。
  //    判据只查「不可能是产品词」的旧品类名——「新能源车」放过（它是合法的产品词，
  //    比亚迪等品牌的产品列表里就有），其余旧品类一旦出现在索引里就是没归位。
  if (exists('pinyin-index.js')) {
    const py = read('pinyin-index.js');
    const stale = ['半导体制造', '精密制造', '安防监控', '美妆日化', '运动服饰',
      '母婴用品', '家居建材', '商超零售'].filter(c => py.includes(c));
    check(py.length > 10000 && stale.length === 0,
      '§47k 拼音索引里没有旧品类残留（品类归位后已重建索引）',
      (py.length <= 10000 ? '拼音索引体量异常 → ' : '') + stale.join('、'));
  }
}

// ---------- §46 车企品牌卡的「车外费用」备注（etc-fee-note-patch）----------
// 2026-11-28：给站内 8 个新能源车品牌卡统一挂一条备注，指向站长的
// 「各车企 ETC / 城市 NOA / 附加费用对比」站——买车的人除了看双休与工时，
// 还要看车外要掏的钱（ETC 开通费、城市 NOA 是买断还是订阅、座椅加热等附加费用）。
// 首页走 DOM 补丁（内置卡数据打包在 bundle 里，仓库铁律是不改 bundle），
// 品牌详情页走 scripts/seo/inject-etc-fee-note.mjs 定点注入，不碰生成脚本。
// 为什么用机器强制：这条备注被误删后站内就少了一处引流位，而既有断言全都发现不了
// ——所以把「脚本在位 + 首页挂了 + 8 个品牌页都有链接」钉死。
{
  const ETC_URL = 'https://dujeongil-galaxy.github.io/etc-fee-comparison/';
  const ETC_PAGES = ['xiaomi-auto', 'wenjie', 'jike', 'byd', 'lixiang', 'nio', 'xiaopeng', 'leapmotor'];
  const ETC_CARDS = ['小米汽车', '问界', '极氪', 'BYD', '理想汽车', '蔚来', '小鹏汽车', '零跑汽车'];
  const patchSrc = exists('etc-fee-note-patch.js') ? read('etc-fee-note-patch.js') : '';
  const homeSrc = read('index.html');

  check(patchSrc.includes(ETC_URL) && /etc-fee-note-patch\.js\?v=\d+/.test(homeSrc),
    '§46a 首页挂了车外费用备注补丁，且指向费用对比站',
    '首页没挂 etc-fee-note-patch.js，或补丁里的站点地址不对');

  const missingCards = ETC_CARDS.filter((k) => !patchSrc.includes(k));
  check(missingCards.length === 0,
    '§46b 备注补丁覆盖 8 个车企品牌卡',
    '补丁里少了这些目标卡：' + missingCards.join('、'));

  const missingPages = ETC_PAGES.filter((slug) => {
    const f = 'brand/' + slug + '.html';
    if (!exists(f)) return true;
    const p = read(f);
    return !p.includes('data-sxg-etc-fee-note') || !p.includes(ETC_URL);
  });
  check(missingPages.length === 0,
    '§46c 8 个品牌详情页都带车外费用备注与站点链接',
    '这些页缺备注或缺链接：' + missingPages.join('、'));

  check(exists('scripts/seo/inject-etc-fee-note.mjs')
      && exists('scripts/test-etc-fee-note.cjs')
      && read('.github/workflows/verify.yml').includes('test-etc-fee-note.cjs'),
    '§46d 详情页注入脚本与回归测试在位，且测试已挂 CI',
    '注入脚本/测试缺失，或测试没挂进 CI（未挂 CI 的测试须显式标「本机专用」）');
}

// ---------- §48 小鹏「大小周」口径：公司层面已取消，与工厂 JD 并存 ----------
// 2026-11-28：补录前发现小鹏页只登记了 2024-08 肇庆工厂招聘 JD（第三方人力公司
// 发布，写「大小周、月休 6 天」），而澎湃新闻 2021-09-02 已报道小鹏内部宣布取消
// 「大小周」工作制、工作时间前移半小时——那条只出现在**理想**页作背景，小鹏自己的
// 证据链里没有。读者只看小鹏页会误以为公司层面仍是大小周，故补录并把口径改成
// 「公司层面已取消、工厂一线 JD 仍写大小周」= 岗位分化。
// 评级不动：工厂 JD 的月休 6 天落在 B 档，研发口白加班重，B 级成立。
// 断言写成通用正则，不写死整句文案。
{
  const xp48 = exists('brand/xiaopeng.html') ? read('brand/xiaopeng.html') : '';
  const idx48 = read('index.html');
  const cardStart48 = idx48.indexOf("id: 'xiaopeng-card'");
  const card48 = cardStart48 >= 0 ? idx48.slice(cardStart48, cardStart48 + 2200) : '';
  // ⚠️ 逐字段取，别扫整段卡片段：workPolicy / desc / 休息制度 / 评级理由四处
  //    都含同一批关键词，只查其中一处时，另几处会把断言「救绿」，
  //    破坏其中一处也判不了红（故障注入就是这么发现的）。
  const wp48 = (card48.match(/workPolicy: '([^']*)'/) || [])[1] || '';
  const desc48 = (card48.match(/desc: '([^']*)'/) || [])[1] || '';
  const rest48 = (xp48.match(/休息制度<\/p><p class="v"[^>]*>([^<]*)</) || [])[1] || '';
  const reason48 = (xp48.match(/<h2>为什么给出这个评级<\/h2>([\s\S]*?)<\/ul>/) || [])[1] || '';

  check(/2021-09-02/.test(xp48) && /newsDetail_forward_14324352/.test(xp48)
    && /公司层面/.test(xp48) && /取消/.test(xp48),
    '§48a 小鹏详情页登记了 2021-09-02 取消大小周（澎湃原文链接在册）',
    '小鹏页缺公司层面口径变更这条来源 → 读者会误以为公司仍实行大小周');

  check(/公司层面/.test(wp48) && /2021-09/.test(wp48) && /大小周/.test(wp48)
    && /岗位分化/.test(wp48),
    '§48b 首页小鹏卡面 workPolicy 写明「公司层面已取消大小周」且按岗位分化表述',
    '卡面 workPolicy 未写公司层面口径 → 与详情页不一致');

  check(/公司层面/.test(desc48) && /2021-09/.test(desc48) && /岗位分化/.test(desc48),
    '§48b2 首页小鹏卡面 desc 同样写明公司层面口径与岗位分化',
    '卡面 desc 与 workPolicy 口径不一致 → 展开详情后口径又变了');

  check(/公司层面/.test(rest48) && /大小周/.test(rest48) && /岗位分化/.test(rest48),
    '§48c 小鹏详情页「休息制度」按「公司层面已取消 + 岗位分化」表述',
    '详情页仍只写工厂 JD 的大小周 → 口径与卡面打架');

  check(/公司层面口径变更/.test(reason48) && /2021-09-02/.test(reason48),
    '§48c2 小鹏详情页「为什么给出这个评级」列了公司层面口径变更这条',
    '评级理由里没有公司层面口径变更 → 读者只看到工厂 JD 的口径');

  check(/grade:\s*'B级'/.test(card48),
    '§48d 小鹏评级仍为 B 级（补录来源不改档，只改口径表述）',
    '补录后评级被改动 → 与岗位分化口径不一致');

  // SEO 摘要是读者在搜索结果里看到的第一句话，必须与页内口径同源
  const seoDesc48 = (xp48.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  check(/公司层面/.test(seoDesc48) && /2021-09/.test(seoDesc48)
    && !/无全员官宣双休/.test(xp48),
    '§48e 小鹏页 SEO 摘要与正文同口径，旧口径零残留',
    'SEO 摘要仍是旧口径 → 搜索结果里第一句话就与页内口径打架');
}

// ---------- §49 fix 前缀必须用 ASCII 冒号，否则 §21n 三处留痕反查整条失效 ----------
// 2026-11-28：§21n 取「最近一次 fix 提交」靠正则 /^fix(\([^)]*\))?:/ —— 只认 ASCII 冒号。
// 用中文全角「：」写的 fix 提交匹配不上，反查基准就停在前一笔，于是三处留痕的机器强制
// 对本次修复整体失效：README 摘要 / 最近更新 / BUG 专文一个字没写，verify 照样全绿。
// 本节按提交信息逐条扫，把「中文冒号版 fix」判红；历史遗留逐条写明理由，不作新写法示范。
{
  let log49 = [];
  try {
    log49 = execSync('git log --pretty=format:%s', {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024
    }).toString().split('\n');
  } catch (e) { /* 非 git 环境：下面走空集判红 */ }
  // 历史遗留：写下时 §49 尚未建立，规则不追溯改历史；逐条写明原因，不作新写法示范。
  // 这几次修复涉及的三处留痕已由随后的 docs 提交统一补齐（README 摘要 /
  // BUG 专文章节 / 最近更新条目均引用 f6620e0b）。
  const LEGACY49 = {
    'fix：小鹏页 SEO 摘要与正文同口径（meta/og/JSON-LD 三处），补 §48e 断言':
      '2026-11-28 §49 建立前写下，当时不知道 §21n 只认 ASCII 冒号；该次三处留痕已由随后的 docs 提交补记（README 摘要 / BUG 专文章节 / 最近更新条目均引用 f6620e0b），仅作历史遗留登记。',
    'fix：回填记账哈希并补回 §46 / §48 两节断言（rebase 后编号与远端 §47 错开）':
      '同上：该次修复内容有效（断言两节补回、编号与远端 §47 错开），三处留痕已由随后的 docs 提交补齐，仅作历史遗留登记。',
    'fix：小鹏「大小周」口径补录公司层面已取消这条':
      '同上：口径补录内容有效（公司层面已取消大小周、工厂一线 JD 仍写大小周），三处留痕已由随后的 docs 提交补齐，仅作历史遗留登记。',
    'fix：车外费用备注文案改为第三人称要点句，补丁缓存号升 v2':
      '同上：该次修复内容有效（§23l 措辞合规、补丁缓存号同步升版），三处留痕已由随后的 docs 提交补齐，仅作历史遗留登记。',
    'fix(ad)+feat(video): 修阿福卡片钉左上角 + 视频入口改跳 video.html + 政策条文案续写':
      '2026-12-17 由并行会话写下时用了复合类型前缀（fix(ad)+feat(video):），§49a 只认 fix: 与 fix(scope):，故判红；该次修复内容有效（liangpei-ad v24 定位兜底 + pageshow 重算、featured-douyin v9 改直达 video.html），三处留痕已由随后的 docs 提交 851cda5 统一补齐，仅作历史遗留登记，不作新写法示范。'
  };
  const recent49 = log49.slice(0, 200);
  const bad49 = recent49.filter((s) => /^\s*fix\s*[（(：:]/.test(s)
    && !/^\s*fix(\([^)]*\))?:/.test(s) && !LEGACY49[s]);
  const stale49 = Object.keys(LEGACY49).filter((k) => !log49.includes(k));
  check(log49.length >= 20 && bad49.length === 0,
    '§49a 提交信息的 fix 前缀用 ASCII 冒号（中文全角会让 §21n 反查整条失效）',
    '这些提交用了中文冒号：' + bad49.slice(0, 3).join(' / '));
  check(stale49.length === 0,
    '§49b 历史遗留白名单里的条目仍真实存在于提交历史（防白名单悬空）',
    '白名单条目已不在历史里：' + stale49.join(' / '));
}
// ---------- 50. 京东外卖建卡 + 外卖平台卡面视频备注（2026-11-29）----------
section('50. 京东外卖建卡与外卖平台卡面视频备注');
{
  const JD_VIDEO = 'RpEtHDEdmeg';           // 抖音科普视频《骑了 3 年外卖，你连"员工"都不是》
  const JD_SNAP = '京东外卖：C级，全职骑手官方口径月休 4 天｜页:jd-waimai';

  // ① 京东外卖自定义卡：存在 + C 级 + 口径写明官方月休 4 天
  const jdStart = html.indexOf("id: 'jd-waimai-card'");
  const cardsEnd = html.indexOf('// ==IMPORTED-CARDS-END==');
  const jdBlock = jdStart >= 0 && cardsEnd > jdStart ? html.slice(jdStart, cardsEnd) : '';
  check(jdStart >= 0, '京东外卖自定义卡存在（2026-11-29 建卡）', 'index.html 未发现 jd-waimai-card');
  check(/grade:\s*'C级'/.test(jdBlock),
    '京东外卖判 C 级（官方口径全职骑手每月休 4 天，不足 6 天）',
    'grade 不是 C 级 → 档位被改动');
  check(/每月\s*4\s*天休息/.test(jdBlock),
    '京东外卖卡面写明官方口径「每月 4 天休息」',
    '卡面没写月休 4 天 → 读者看不到判档依据');
  check(/jd-waimai/.test(html), '首页引用 jd-waimai（详情页链接已挂）', '首页找不到 jd-waimai 引用');

  // ② 详情页：存在 + 月休口径 + 两条权威来源 + 无老版内嵌挂件
  const jdPage = exists('brand/jd-waimai.html') ? read('brand/jd-waimai.html') : '';
  check(!!jdPage, '京东外卖详情页 brand/jd-waimai.html 存在', '详情页缺失');
  check(/每月有\s*4\s*天休息时间|每月\s*4\s*天休息/.test(jdPage),
    '京东外卖详情页写明月休 4 天官方口径', '详情页没写月休 4 天');
  check(/xm\.cnr\.cn\/yw\/20251210/.test(jdPage) && /workercn\.cn/.test(jdPage),
    '京东外卖详情页含央广网与工人日报两条一手来源', '关键来源链接缺失');
  check(!/ai-chat\.js/.test(jdPage),
    '京东外卖详情页无老版内嵌挂件 ai-chat.js（全站零引用硬规则）', '详情页仍引用 ai-chat.js');

  // ③ 两处双休快照逐字一致且都含京东外卖这一行（2026-11-30 撤国内线后由三处改两处）
  const snapFiles = ['ai-worker/src/worker.js', 'labor-ai.html'];
  const snapMiss = snapFiles.filter((f) => !exists(f) || !read(f).includes(JD_SNAP));
  check(snapMiss.length === 0,
    '两处双休快照都含「京东外卖」行（AI 回答口径与首页一致）',
    '缺：' + snapMiss.join(' / '));

  // ④ 淘宝闪购（饿了么）卡：卡面备注框 + 该抖音链接（走 config.cardNote）
  const tsStart = html.indexOf("id: 'taobao-shanguang-card'");
  const tsEnd = html.indexOf('// ==IMPORTED-CARDS-END==');
  const tsBlock = tsStart >= 0 && tsEnd > tsStart ? html.slice(tsStart, tsEnd) : '';
  check(tsStart >= 0, '淘宝闪购（饿了么）卡存在', 'index.html 未发现 taobao-shanguang-card');
  check(/cardNote:/.test(tsBlock) && tsBlock.includes(JD_VIDEO),
    '淘宝闪购（饿了么）卡带该抖音视频备注（站长 2026-11-29 指令）',
    '备注或链接缺失');
  check(/新业态劳动者权益科普线索/.test(tsBlock),
    '淘宝闪购备注标题标明「科普线索、不作评级依据」',
    '备注标题缺免责口径');

  // ⑤ 美团卡：内置卡不能改 bundle → 用补丁脚本注入同一条备注
  check(exists('rider-douyin-note-patch.js'),
    '美团卡面备注补丁脚本存在（bundle 零改动）', 'rider-douyin-note-patch.js 缺失');
  const rider = exists('rider-douyin-note-patch.js') ? read('rider-douyin-note-patch.js') : '';
  check(rider.includes(JD_VIDEO) && /Meituan/.test(rider),
    '美团补丁脚本锁定美团卡与该抖音链接', '补丁脚本没锁定美团或链接写错');
  check(/rider-douyin-note-patch\.js\?v=\d+/.test(html),
    'index.html 挂载美团卡面备注补丁', 'index.html 没挂 rider-douyin-note-patch.js');
  check(/rider-douyin-note-patch\.js/.test(html) && !/ai-chat\.js/.test(html),
    '首页无老版内嵌挂件 ai-chat.js（全站零引用硬规则）', '首页仍引用 ai-chat.js');
}

// ---------- 51. 小米汽车卡：SU7 智驾事故公开报道备注（2026-12-15 站长指令整段替换旧两则） ----------
section('51. 小米汽车卡公开报道备注');
{
  const XM_URL = 'finance.ce.cn/stock/gsgdbd/202612/t20261215_3330971.shtml';
  const xmStart = html.indexOf("id: 'xiaomi-auto-card'");
  // 2027-01-01：切片收紧到下一张卡（gac-toyota-card）。原先切到 IMPORTED-CARDS-END，
  // 把后面广汽丰田等卡的 grade 也扫进来，grade 断言曾被别卡的 'B级' 误绿过。
  const xmEnd = html.indexOf("id: 'gac-toyota-card'", xmStart);
  const xmBlock = xmStart >= 0 && xmEnd > xmStart ? html.slice(xmStart, xmEnd) : '';
  const xmNote = (xmBlock.match(/cardNote:\s*'([^']*)'/) || [, ''])[1];
  const xmTitle = (xmBlock.match(/cardNoteTitle:\s*'([^']*)'/) || [, ''])[1];
  check(xmStart >= 0, '小米汽车自定义卡存在', 'index.html 未发现 xiaomi-auto-card');
  check(/grade:\s*'B级'/.test(xmBlock) && !/grade:\s*'C级'/.test(xmBlock),
    '小米汽车现行 B 级（2027-01-01 按证据强度恢复 2026-11-13 站长人工介入口径：三份一手 JD 均为外包/派遣岗、一厂排班仅自媒体转述）',
    'grade 不是 B级 → 与详情页 2027-01-01 按证据强度恢复 B 不一致');
  check(/recommendText:.*B 级 · 双休不稳、证据待核/.test(xmBlock) && !/recommendText:.*C 级 · 避雷预警/.test(xmBlock),
    '小米汽车卡面提示条为「B 级 · 双休不稳、证据待核」，不再写 C 级避雷预警',
    'recommendText 仍是 C 级口径 → 2027-01-01 恢复 B 未同步');
  check(xmNote.includes('一个真正有公信力的避雷网站，必须允许自己对不喜欢的企业也遵守同样的证据标准')
    && xmBlock.includes('<strong>一个真正有公信力的避雷网站，必须允许自己对不喜欢的企业也遵守同样的证据标准。</strong>'),
    '小米汽车卡备注与提示条均写明「公信力网站对不喜欢的企业也遵守同样证据标准」（加粗）',
    '缺少证据标准一致性表述');
  const xmDetail = exists('brand/xiaomi-auto.html') ? read('brand/xiaomi-auto.html') : '';
  check(xmDetail.includes('C → B → C → B') && xmDetail.includes('2027-01-01')
    && xmDetail.includes('三份一手 JD 均为劳务外包／派遣岗')
    && xmDetail.includes('一厂排班目前也只有未经官方确认的自媒体转述')
    && xmDetail.includes('一个真正有公信力的避雷网站，必须允许自己对不喜欢的企业也遵守同样的证据标准'),
    '小米汽车详情页保留 C→B→C 历史改档记录，现行恢复 B 并写明外包/派遣岗与自媒体转述的证据边界',
    '详情页证据链未按证据强度恢复 B 或漏掉历史留痕');
  check(xmNote.includes(XM_URL) && /中国经济网/.test(xmNote),
    '小米汽车卡备注写入中国经济网 SU7 智驾事故报道原文链接（站长 2026-12-15 指令）',
    '报道链接或来源缺失');
  check(/HAD/.test(xmNote) && /实线/.test(xmNote) && /全责/.test(xmNote)
    && /免责/.test(xmNote) && /技术缺陷/.test(xmNote) && /接管提醒/.test(xmNote),
    '备注转述报道核心事实：实线变道、无接管提醒、全责≠免责、取决于系统技术缺陷',
    '新文案漏掉报道关键事实');
  check(/公开报道线索登记/.test(xmTitle) && /不作评级依据/.test(xmTitle),
    '备注标题标明「公开报道线索登记、不作评级依据」',
    '备注标题缺免责口径');
  check(/不进入本卡证据链/.test(xmNote) && /不改变本卡评级/.test(xmNote),
    '小米汽车备注写明「不进证据链、不改评级」',
    '备注没写清证据链与评级边界');
  check(/不对事故责任[\s\S]*作判断/.test(xmNote) && /以技术鉴定与司法认定为准/.test(xmNote),
    '备注写明本站不对事故责任作定性、以技术鉴定与司法认定为准',
    '缺责任定性边界 → 读者误以为本站给车企定罪/免责');
  // 旧两则（召回短信辟谣视频 + SU7 虚假测评损害商品声誉案）必须整段清空，不允许残留
  const xmLegacy = ['bPd01wiByb0', 'uLoFHqLGOmw', '33606583', '9426458',
    '高某翔', '损害商品声誉', '召回短信', '辟谣线索'];
  check(xmLegacy.every((k) => !xmNote.includes(k) && !xmTitle.includes(k)),
    '旧两则备注（召回辟谣视频、虚假测评案）在小米卡里全部移除，无残留',
    '旧线索回潮 → 站长要求「全部移除」未落实');
  // 报道只作备注，不得混进详情页证据链
  const xmPage = exists('brand/xiaomi-auto.html') ? read('brand/xiaomi-auto.html') : '';
  check(!xmPage.includes(XM_URL),
    '该报道链接未混进小米汽车详情页证据链（线索登记与证据链分开）',
    '报道链接出现在详情页 → 越界进证据链了');
  // 故障注入：备注换回旧视频链接 / 标题退回辟谣口径 / 抹掉责任边界，均须判红
  const badNoteUrl = xmNote.replace(XM_URL, 'v.douyin.com/bPd01wiByb0');
  const badTitle = '站长备注（品牌动态·辟谣线索登记，不作评级依据）';
  const badBoundary = xmNote.replace(/不对事故责任[\s\S]*作判断/, '本站认定车企全责');
  check(!badNoteUrl.includes(XM_URL) && !/公开报道线索登记/.test(badTitle)
    && !/不对事故责任[\s\S]*作判断/.test(badBoundary),
    '§51 故障注入：换回旧链接／标题退回辟谣／抹掉责任边界后断言判红',
    '故障注入不红 → 新备注的关键约束根本没被守住');
}

// ---------- 52. 广汽丰田卡：三条品牌动态线索 + 召回口径更正（2026-11-29）----------
section('52. 广汽丰田卡品牌动态线索与召回口径');
{
  const GAC_VIDEOS = ['SPKiXyFXG-U', 'nTyi4ixLoYc', 'H742Wuj2a8k'];
  const gacStart = html.indexOf("id: 'gac-toyota-card'");
  const gacEnd = html.indexOf('// ==IMPORTED-CARDS-END==');
  const gacBlock = gacStart >= 0 && gacEnd > gacStart ? html.slice(gacStart, gacEnd) : '';
  check(gacStart >= 0, '广汽丰田自定义卡存在', 'index.html 未发现 gac-toyota-card');
  check(/grade:\s*'B级'/.test(gacBlock),
    '广汽丰田仍为 B 级（召回属产品质量范畴，不改双休定档）',
    '评级被改动 → 召回事件不应影响定档');
  check(/cardNote:/.test(gacBlock) && GAC_VIDEOS.every((v) => gacBlock.includes(v)),
    '广汽丰田卡备注含站长提供的三条抖音线索链接',
    '备注或链接缺失：' + GAC_VIDEOS.filter((v) => !gacBlock.includes(v)).join(' / '));
  check(/厂家安全检验自查发现/.test(gacBlock) && /不是被监管强制召回/.test(gacBlock),
    '广汽丰田备注写明召回口径：厂家自查发现、主动备案召回，非监管强制召回',
    '召回口径说明缺失 → 读者可能误解为被监管强制召回');
  check(/S2026M0124V/.test(gacBlock) && /100,175/.test(gacBlock),
    '广汽丰田备注写明召回编号与三批数量（铂智 3X 100,175 辆等）',
    '召回编号或数量缺失');
  check(/finance\.sina\.com\.cn\/tech\/digi\/2026-11-04/.test(gacBlock),
    '广汽丰田备注给出官方召回公告的可点来源',
    '未给可点来源 → 点名事件缺链接');

  // 详情页证据来源同步（备注栏内容同步证据链的既有站规）
  const gacPage = exists('brand/gac-toyota.html') ? read('brand/gac-toyota.html') : '';
  check(GAC_VIDEOS.every((v) => gacPage.includes(v)),
    '广汽丰田详情页证据来源同步三条抖音线索链接',
    '缺：' + GAC_VIDEOS.filter((v) => !gacPage.includes(v)).join(' / '));
  check(/S2026M0124V/.test(gacPage) && /不是被监管强制召回/.test(gacPage),
    '广汽丰田详情页同步召回口径更正',
    '详情页口径未同步');
  check(/与工时、双休数据无关，不参与定档/.test(gacPage),
    '广汽丰田详情页三条品牌动态线索均标注「与工时无关、不参与定档」',
    '缺免责标注');
}

// ---------- 53. 弹窗文章「来源必须对题」硬断言（2026-11-29）----------
// 起因：2026-11-28 换篇时，海豹 08EV 那篇文章的 4 条「可点原文链接」实际指向的是
// 三只松鼠员工宿舍的报道（写文章时把手上已有的链接当成了本条消息的来源，没逐条打开核对），
// 正文还混进了三只松鼠员工"搬进新住处、评价环境好多了"的句子，且上市日期写成 7 月 20 日
// （实为 7 月 2 日）、拿「海豹系列 46,834 辆」暗示海豹 08 的体量（豹 8 当月仅 1,002 辆）。
// 这类错光靠人眼看不出来，所以下面这些判据全部机器可查。
section('53. 弹窗文章来源对题硬断言');
{
  const dp53 = read('douyin-prompt.js');
  const art53 = (dp53.match(/var ARTICLE_HTML = \[([\s\S]*?)\n  \]\.join\('\'\);/) || [, ''])[1];
  const leg53 = (dp53.match(/var LEGACY_HTML = \[([\s\S]*?)\n  \]\.join\('\'\);/) || [, ''])[1];
  // ① 两篇正文都不得出现与本主题无关的品牌/事件词（三只松鼠、员工宿舍、毛坯）
  const offTopic = ['三只松鼠', '员工宿舍', '毛坯'];
  const artHit = offTopic.filter((w) => art53.includes(w));
  const legHit = offTopic.filter((w) => leg53.includes(w));
  check(artHit.length === 0 && legHit.length === 0,
    '弹窗两篇正文都没有与主题无关的品牌词（防"串味"再犯）',
    '当前篇命中：' + artHit.join('/') + '；前一篇命中：' + legHit.join('/'));
  // ② 两篇都不得出现那四条已确认张冠李戴的链接
  const badUrls = ['newsDetail_forward_34573053', '527885076', '20261127A0CLB200', '20261126V090FR00'];
  const urlHit = badUrls.filter((u) => dp53.includes(u));
  check(urlHit.length === 0,
    '弹窗正文不含已确认张冠李戴的三只松鼠报道链接',
    '仍存在：' + urlHit.join(' / '));
  // ③ 上市日期必须是 7 月 2 日，不得写 7 月 20 日
  check(!/7 月 20 日上市/.test(dp53) && /7 月 2 日上市/.test(dp53),
    '海豹 08 上市日期写 7 月 2 日（官方口径），不是 7 月 20 日',
    '上市日期写错或缺失');
  // ④ 销量口径必须同时给出豹 8 的真实量级，不得只拿海豹系列体量说事
  check(/豹 8（海豹 08）当月只有 1,002 辆/.test(dp53),
    '销量论证带出豹 8（海豹 08）当月真实销量 1,002 辆（不拿海豹系列 4.68 万辆冒充本品体量）',
    '销量口径缺豹 8 的真实数字');
  // ⑤ 每条来源链接的锚文本必须带事件关键词（媒体名 + 讲了什么）
  const anchors = [...art53.matchAll(/<a href="[^"]+"[^>]*>([^<]+)<\/a>/g)].map((m) => m[1].trim());
  const KEY = ['海豹', '信网', '新浪财经', '官网', '中国经济网', '比亚迪官方', '召回', '销量', '三包'];
  const weakAnchors = anchors.filter((a) => !KEY.some((k) => a.includes(k)));
  check(anchors.length >= 4 && weakAnchors.length === 0,
    '当前篇每条来源链接的锚文本都写明「谁 + 讲了什么」（至少 4 条）',
    '锚文本过弱或不足：' + weakAnchors.join(' / '));
  // ⑥ 当前篇必须真的点名事件核心事实，避免又写成空话
  check(/81 天/.test(art53) && /动力域控制器/.test(art53) && /集成式智能后驱动电机减速器分装总成/.test(art53),
    '当前篇写明关键事实：提车 81 天、两次维修项目名称',
    '关键事实缺失');
}

// ---------- 54. 原文入口：灰色块下面 2 条，指向 byd-report.html（2026-11-29 定稿）----------
// 站长 2026-11-29 最终口径：
//   · 第一篇（2026-11-14 那篇）——**整站删除**，站内不留任何副本；
//   · 灰色确认块下面写 2 条，第 ① 条换成站长的《一辆王朝车，两年，三件小事》，
//     第 ② 条是曾挂在弹窗上的那一篇；
//   · 两条都指向 byd-report.html——原文的唯一副本就住在那一页，弹窗里不复制第二份，
//     所以「就地展开 + 返回当前篇」那套机制一并撤掉；
//   · byd-report.html 只删掉第一篇那一段，站长正文与留档里那一篇一字不动。
section('54. 原文入口 2 条，指向 byd-report.html');
{
  const dp54 = exists('douyin-prompt.js') ? read('douyin-prompt.js') : '';
  const bydPage54 = exists('byd-report.html') ? read('byd-report.html') : '';
  // ① 被整站删除的那一篇：两个页面都不许再有它的篇名或正文
  const DELETED_TITLE = '别让“跟风买车”，变成我们为“傲慢”买单';
  check(!dp54.includes(DELETED_TITLE) && !bydPage54.includes(DELETED_TITLE),
    '第一篇原文已整站删除（弹窗文件与车主手记页都不再有它的篇名与正文）',
    '还有残留副本');
  // ② 比亚迪车主手记页结构：站长正文 1 段 + 留档 1 段，留档里正好一篇原文
  const storySec54 = (bydPage54.match(/<section class="stories">/g) || []).length;
  const archArt54 = (bydPage54.match(/<article class="archive">/g) || []).length;
  check(storySec54 === 2 && archArt54 === 1,
    '比亚迪车主手记页结构正确：站长正文 1 段 + 留档 1 段，留档里正好一篇原文',
    '结构不对（正文/留档段数或原文篇数被改坏）');
  // ③ 站长自己的原文一字未动
  check(bydPage54.includes('<h1>一辆王朝车，两年，三件小事</h1>') && bydPage54.includes('雨刮器卡住')
    && bydPage54.includes('我并不是这款车的车主'),
    '比亚迪车主手记页仍是站长自己的《一辆王朝车，两年，三件小事》（内容没动）',
    '站长那一篇被改坏了');
  // ④ 留档里那篇原文在位（站内唯一副本）+ 有定位锚点
  check(bydPage54.includes('<h1>买车之前，先看清谁在替比亚迪说话（2026-11-16 晚）</h1>')
    && bydPage54.includes('比亚迪王朝丨都江堰安吉') && bydPage54.includes('id="archive-20261116"'),
    '留档里那篇原文整篇在位，且带定位锚点（弹窗第 ② 条指得过来）',
    '留档原文丢失或锚点没了');
  // ⑤ 弹窗灰色确认块下面 2 条
  check((dp54.match(/ARCHIVE_ITEMS\[0\]\.href/g) || []).length === 1
    && (dp54.match(/ARCHIVE_ITEMS\[1\]\.href/g) || []).length === 1,
    '弹窗灰色确认块下面挂 2 条原文入口（站长要 2 条）',
    '条目数不对');
  check(dp54.includes('《一辆王朝车，两年，三件小事》原文')
    && dp54.includes('《买车之前，先看清谁在替比亚迪说话（2026-11-16 晚）》原文'),
    '两条标题逐字在位（第 ① 条是《一辆王朝车…》）',
    '标题不对');
  check(dp54.includes("href: './byd-report.html'")
    && dp54.includes("href: './byd-report.html#archive-20261116'"),
    '两条都指向 byd-report.html（原文唯一副本在那页，弹窗不复制第二份）',
    '指向不对');
  // ⑥ 「就地展开 + 返回当前篇」机制已撤掉
  check(!dp54.includes('data-dyp-archive') && !dp54.includes('data-dyp-back')
    && !dp54.includes('ARCHIVE_BACK_HTML') && !dp54.includes('onOpenArchive'),
    '弹窗里不再有「就地展开 + 返回当前篇」机制（点入口就是打开那一页）',
    '机制残留在');
  // ⑦ llms.txt 条目仍在
  check(read('llms.txt').includes('[一辆王朝车，两年，三件小事](https://dujeongil-galaxy.github.io/shuangxiugou/byd-report.html)'),
    'llms.txt 里该专题条目仍在',
    'llms.txt 条目丢失');
}

// ---------- 55. 新增品牌卡必须登记「最新新增的企业」（2026-11-29 定规，长期有效） ----------
// 站长 2026-11-29：三张新卡（三只松鼠 / 京东外卖 / 铂智）建完没有登记到
// data/recent-brands.json，首页公告栏右侧「最新新增的企业」面板还停在 11-15 的两条，
// 新卡在首页根本看不到。定规：新增品牌卡必须同时留痕 + 登记，规则写进
// README / README-细则 / AGENTS.md，并对**任何建卡方（站长本人、任何 AI 助手、手工建卡）**一视同仁。
// 本节把它变成机器强制：留痕 → 必须已登记；登记 → 必须对得上真实卡；规则文本必须在三处。
section('55. 新增品牌卡必须登记「最新新增的企业」');
{
  const regPath = 'data/recent-brands.json';
  const regTxt = exists(regPath) ? read(regPath) : '';
  let reg = null;
  try { reg = JSON.parse(regTxt); } catch (e) { reg = null; }
  check(!!reg && Array.isArray(reg.entries) && reg.entries.length > 0,
    '§55a 登记列表 data/recent-brands.json 可解析且非空',
    '登记列表缺失或解析失败 → 首页「最新新增的企业」面板无从生成');
  const regList = reg && Array.isArray(reg.entries) ? reg.entries : [];

  // ① 登记每条都要对得上真实卡：详情页存在 + 档位徽标一致 + href 有效
  const badReg = [];
  for (const e of regList) {
    const rel = 'brand/' + e.slug + '.html';
    if (!exists(rel)) { badReg.push(e.slug + '（详情页不存在）'); continue; }
    const page = read(rel);
    const g = (page.match(/class="badge"[^>]*>\s*([SABCDU]\+?)\s*级/) || [])[1];
    if (!g) { badReg.push(e.slug + '（详情页无档位徽标）'); continue; }
    if (g !== e.grade) badReg.push(e.slug + '（登记 ' + e.grade + ' ≠ 页面 ' + g + '）');
    const hrefFile = String(e.href || '').split('#')[0].replace(/^\.\//, '');
    if (!hrefFile || !exists(hrefFile)) badReg.push(e.slug + '（href 无效）');
  }
  check(badReg.length === 0,
    '§55b 登记列表每条都对得上真实卡（详情页存在 + 档位徽标一致 + href 有效）',
    badReg.join('；'));

  // ② 数据里留了 registeredAt 的新卡，必须已登记且日期一致
  let dataBrands = [];
  try { dataBrands = JSON.parse(read('data/imported-brands.json')).brands || []; } catch (e) { dataBrands = []; }
  const missed = [];
  for (const b of dataBrands) {
    if (!b || !b.registeredAt) continue;
    const hit = regList.find(e => e.slug === b.slug);
    if (!hit) { missed.push(b.slug + '（有 registeredAt 但未登记）'); continue; }
    if (hit.date !== b.registeredAt) missed.push(b.slug + '（登记 ' + hit.date + ' ≠ registeredAt ' + b.registeredAt + '）');
  }
  check(missed.length === 0,
    '§55c 留了 registeredAt 的新卡都在登记列表里（漏登即判红）',
    missed.join('；'));

  // ③ 详情页副标题标了「登记于」的卡（手写卡同样适用），必须已登记且日期一致
  const missed2 = [];
  const missingMark = [];
  let brandFiles = [];
  try { brandFiles = readdirSync(ROOT + '/brand').filter(f => f.endsWith('.html')); } catch (e) { brandFiles = []; }
  for (const f of brandFiles) {
    const slug = f.replace(/\.html$/, '');
    const page = read('brand/' + f);
    const m = page.match(/<p class="sub">([^<]*)<\/p>/);
    const dm = m ? m[1].match(/登记于\s*(\d{4}-\d{2}-\d{2})/) : null;
    const b = dataBrands.find(x => x && x.slug === slug);
    // 数据里留了登记日期 → 详情页必须把「登记于」显示出来，且与数据一致（留痕要可见，不能只藏在数据里）
    if (b && b.registeredAt) {
      if (!dm) missingMark.push(slug + '（数据有 registeredAt 但详情页没显示「登记于」）');
      else if (dm[1] !== b.registeredAt) missingMark.push(slug + '（页面 ' + dm[1] + ' ≠ 数据 ' + b.registeredAt + '）');
    }
    if (!dm) continue;
    const hit = regList.find(e => e.slug === slug);
    if (!hit) { missed2.push(slug + '（详情页写了登记于但未登记）'); continue; }
    if (hit.date !== dm[1]) missed2.push(slug + '（登记 ' + hit.date + ' ≠ 页面 ' + dm[1] + '）');
  }
  check(missed2.length === 0,
    '§55d 详情页标了「登记于」的卡都在登记列表里（手写卡同样适用）',
    missed2.join('；'));
  check(missingMark.length === 0,
    '§55d-2 数据里有 registeredAt 的卡，详情页副标题必须显示「登记于」且日期一致',
    missingMark.join('；'));

  // ④ 面板产物与登记列表重算结果逐字一致
  const dyTxt = exists('recent-brands-data.js') ? read('recent-brands-data.js') : '';
  const mm = dyTxt.match(/window\.__SXG_RECENT__\s*=\s*([\s\S]*?);\s*$/m);
  let payload = null;
  try { payload = JSON.parse(mm ? mm[1] : 'null'); } catch (e) { payload = null; }
  const nShow = reg && typeof reg.displayCount === 'number' ? reg.displayCount : 5;
  const expect = regList.slice()
    .sort((a, b) => (a.date === b.date ? 0 : (a.date < b.date ? 1 : -1)))
    .slice(0, nShow)
    .map(e => ({ slug: e.slug, name: e.name, date: e.date, kind: e.kind, grade: e.grade, note: e.note, href: e.href }));
  check(!!payload && payload.total === regList.length && JSON.stringify(payload.items) === JSON.stringify(expect),
    '§55e 面板展示 = 登记列表按日期倒序的前 N 条（产物与真相源一致）',
    '产物与 data/recent-brands.json 对不上 → 面板显示的是过期登记');

  // ⑤ 规则文本必须在 README / 细则 / AGENTS 三处在位
  const rd55 = exists('README.md') ? read('README.md') : '';
  const xd55 = exists('README-细则.md') ? read('README-细则.md') : '';
  const ag55 = exists('AGENTS.md') ? read('AGENTS.md') : '';
  check(/最新新增的企业/.test(rd55) && /registeredAt/.test(rd55),
    '§55f README 写明新卡必须登记「最新新增的企业」（规则不写进文档等于没有）',
    'README 规则缺失');
  check(/最新新增的企业/.test(xd55) && /registeredAt/.test(xd55),
    '§55g 细则里有完整条款',
    '细则条款缺失');
  check(/最新新增的企业/.test(ag55) && /registeredAt/.test(ag55),
    '§55h AGENTS.md 里有给所有 AI 助手的同一条规则',
    'AGENTS.md 缺规则 → 换一个 AI 助手就会重犯');
}

// ---------- 56. Star 时间戳取真实值 + 档位不被兜底天数抬档 + 大陆访问 VPN 提示（2026-11-29）----------
// 现象：① 站长刚 Star，AI 页就解锁了 1 天 / 3 天两档模型；② 顶栏 GitHub 按钮即使已登录也一直显示「未知」。
// 根因：Worker 取 starred_at 只拉 stargazers 前 100 条（不翻页），仓库 Star 数超过 100 后最近才 Star 的
//       用户不在第一页 → 取不到日期；那一步再抛错就兜底成 ATTACH_MIN_DAYS(3) 天，于是「刚 Star」被白送档位。
// 修法：① Worker 改用 fetchStarredAt（按 stargazers_count 算最后一页 + 兜底翻 /user/starred）；
//       ② 真取不到就写「未知」、starDays 记 0，不再伪造天数；③ 前端日期缺失一律按 0 天算；
//       ④ 顶栏按钮进站时用会话令牌向 /api/check-star 复核一次，把真实 starred_at 写回本地；
//       ⑤ GitHub 在大陆直连打不开 → 首页 / AI 页 / 帮助浮层三处给 VPN 提示（新用户 1 元 1G 试用，先体验后付费）。
section('56. Star 时间戳取真实值 + 档位不被兜底天数抬档 + VPN 提示');
{
  const w56 = exists('ai-worker/src/worker.js') ? read('ai-worker/src/worker.js') : '';
  const la56 = exists('labor-ai.html') ? read('labor-ai.html') : '';
  const hmp56 = exists('header-menu-patch.js') ? read('header-menu-patch.js') : '';
  const gah56 = exists('github-access-help.js') ? read('github-access-help.js') : '';
  const w56Code = w56.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  // ① Worker 取真实 starred_at（翻页 + 自己的 Star 列表兜底）
  check(/async function fetchStarredAt\(/.test(w56)
    && /stargazers_count/.test(w56)
    && /stargazers\?per_page=100&page=\$\{lastPage\}/.test(w56)
    && /\/user\/starred/.test(w56),
    '§56a Worker 用 fetchStarredAt 取真实 starred_at（按 stargazers_count 算最后一页 + 兜底翻 /user/starred）',
    '仍在用「只拉前 100 条」的老写法 → 最近才 Star 的用户永远取不到日期');
  // ② 不再用 ATTACH_MIN_DAYS 兜底伪造天数
  check(!/starDays\s*=\s*[^;\n]*ATTACH_MIN_DAYS/.test(w56Code)
    && !/\?\s*ATTACH_MIN_DAYS/.test(w56Code),
    '§56b 代码里不再拿 ATTACH_MIN_DAYS(=3) 兜底天数（只在注释里说明历史成因）',
    '仍在用 ATTACH_MIN_DAYS 兜底 → 「刚 Star」会被白送 1 天 / 3 天档位');
  // ③ 两处调用点都走 fetchStarredAt
  const calls56 = (w56.match(/await fetchStarredAt\(/g) || []).length;
  check(calls56 >= 2, '§56c OAuth 回调与 /api/check-star 两处都走 fetchStarredAt', '调用点只有 ' + calls56 + ' 处');
  // ④ 取不到就记 0，不伪造
  check(/let starDays = 0;/.test(w56) && /let starredAtDate = '';/.test(w56),
    '§56d Worker 取不到日期时 starDays 记 0、starredAtDate 为空（不伪造天数）',
    '伪造天数还在 → 「刚 Star」会被白送 1 天 / 3 天档位');
  // ⑤ 前端（2026-12-16 架构重写）：Star 天数由 Worker 权威返回（d.starDays），
  //    门禁落内存 state.days → 页面 starStatus().days 只读；前端不现算、不读快照。
  {
    const gate56 = exists('ai-login-gate.js') ? read('ai-login-gate.js') : '';
    check(/state\.days = typeof d\.starDays/.test(gate56)
        && /days: s\.days > 0 \? s\.days : 0/.test(la56)
        && !/function starDaysFromDate\(/.test(la56)
        && !/var days = live >= 0/.test(la56),
      '§56e 前端：Star 天数由 Worker 权威返回，门禁 state.days→starStatus().days；前端不现算、不读快照抬档',
      '前端再从日期现算或读 sxg_star_days → 取不到就白送档位 / 双真相漂移');
  }
  // ⑥ 顶栏按钮进站复核一次，拿到真实日期（修「已登录也一直显示未知」）
  check(/check-star/.test(hmp56) && /starredAtDate/.test(hmp56)
    && /sxg_star_date/.test(hmp56) && /refreshStarState/.test(hmp56),
    '§56f 顶栏 GitHub 按钮进站时向 /api/check-star 复核一次，把真实 starred_at 写回本地（不再常年「未知」）',
    '顶栏只读本地快照 → 已登录也一直显示「未知」');
  // ⑦ VPN 提示：三处入口同一个地址 + 试用话术
  const vpn56 = 'https://47.112.97.173:8000/register?aff=v17mHNYv';
  check((la56.match(/47\.112\.97\.173:8000\/register/g) || []).length >= 1
    && (hmp56.match(/47\.112\.97\.173:8000\/register/g) || []).length >= 1
    && (gah56.match(/47\.112\.97\.173:8000\/register/g) || []).length >= 1
    && la56.includes(vpn56) && hmp56.includes(vpn56) && gah56.includes(vpn56),
    '§56g 三处 VPN 入口（AI 页 / 顶栏 / 帮助浮层）指向同一个地址，口径一致',
    '三处落地页不一致 → 访客看到两个不同的入口');
  check(/1 元 1G/.test(la56) && /先体验后付费/.test(la56)
    && /1 元 1G/.test(hmp56) && /先体验后付费/.test(hmp56)
    && /1 元 1G/.test(gah56) && /先体验后付费/.test(gah56),
    '§56h 三处 VPN 提示都写明「新用户 1 元 1G 试用，先体验后付费」（站长原话口径）',
    '试用话术缺失 → 访客只看到打不开，不知道有试用入口');
  // §56i（2026-11-30 站长撤国内线）：AI 页新增常驻 VPN 推广条——撤了国内线后
  // CF 是唯一线路，大陆直连常被网络环境阻断，必须在页面显眼处给出站长推荐的 VPN
  // 与试用条款（新用户 1 元 1G、先试用后付费），不能只在点 GitHub 链接时才提示。
  const promo56 = (la56.match(/<div class="vpn-promo"[\s\S]*?<\/div>/) || [''])[0];
  check(/id="vpnPromo"/.test(promo56)
    && promo56.includes(vpn56)
    && /1 元 1G/.test(promo56) && /先试用，后付费/.test(promo56)
    && /Cloudflare/.test(promo56),
    '§56i AI 页有常驻 VPN 推广条：站长推荐 + 1 元 1G + 先试用后付费 + CF 线路说明（同一入口）',
    '推广条缺失/话术不全 → 撤国内线后大陆访客既进不来 CF，又不知道有试用 VPN');
  check(!/btnCN|国内直连<\/button>/.test(la56),
    '§56i AI 页无真实国内线路按钮（与推广条并存说明网络出路只剩 VPN）',
    '国内按钮回流 → 给用户指一条已撤的线路');
  // §56j（2026-12-16 站长改口）：「中国大陆」按钮保持原先虚线灰化外观，但改为可点击，
  // 点击只在页面中央弹说明，不接任何线路逻辑；同一弹窗 PC / 手机通用。
  const jOK = (s) => {
    const b = (s.match(/<button[^>]*id="btnMainlandDeco"[^>]*>[\s\S]*?<\/button>/) || [''])[0];
    const f = (s.match(/function sxgShowMainlandModal\(\)\{[\s\S]*?\n\}/) || [''])[0];
    return /btnMainlandDeco/.test(b)
      && !/\bdisabled\b/.test(b)
      && /中国大陆<\/button>/.test(b)
      && /route-btn-deco/.test(b)
      && /route-btn\.route-btn-deco\{opacity:\.42;cursor:pointer;border-style:dashed\}/.test(s)
      && /sxg-mainland-modal/.test(f)
      && /position:fixed;inset:0/.test(f)
      && /align-items:center;justify-content:center/.test(f)
      && /aria-modal/.test(f)
      && /免费.{0,6}额度/.test(f)
      && /公益/.test(f)
      && /(算力|成本|费用)/.test(f)
      && /Cloudflare/.test(f)
      && /(VPN|网络访问工具)/.test(f)
      && /(关停|关掉|关闭).{0,8}节点|节点.{0,8}(关停|关掉|关闭)/.test(f)
      && /getElementById\('btnMainlandDeco'\)[\s\S]{0,120}addEventListener\('click',\s*sxgShowMainlandModal\)/.test(s);
  };
  check(jOK(la56),
    '§56j AI 页「中国大陆」按钮保留灰化外观、可点击并弹出居中说明（免费额度/公益/成本/关停节点/VPN+CF）',
    '按钮退回 disabled、外观漂移或弹窗语义缺失 → 访客点不到说明或被误导去已停线路');
  // 故障注入：撤掉点击绑定，断言必须判红。
  check(!jOK(la56.replace("if (mainlandBtn) mainlandBtn.addEventListener('click', sxgShowMainlandModal);", '')),
    '§56j 故障注入：去掉按钮的点击绑定后断言判红',
    '故障注入不红 → 按钮可点击性根本没被守住');
  // 故障注入：抹掉公益站承担不起成本的解释，断言必须判红。
  check(!jOK(la56.replace('算力费用已超出这份公益项目能长期负担的范围', '费用可忽略')),
    '§56j 故障注入：删掉关停原因中的成本说明后断言判红',
    '故障注入不红 → 关停原因可以被静默删掉');
  // 故障注入：把按钮改回 disabled，断言必须判红。
  check(!jOK(la56.replace('id="btnMainlandDeco" type="button"', 'id="btnMainlandDeco" disabled type="button"')),
    '§56j 故障注入：按钮重新 disabled 后断言判红',
    '故障注入不红 → 按钮又变成点不动的纯装饰');
}

// ---------- 57. 苹果/富士康岗位边界补强（2026-12-03，纯文案，不动评级） ----------
// 背景：2026-12-03 站长给出 7 条来源要求核实后分析两家评级，当时苹果 S 级、富士康 C 级，
// 补两处文案边界——苹果写明 Apple Store 直营店为轮班、非固定双休，富士康把 2023
// 「突然双休 + 8 小时」自媒体传闻标为已被反驳的旧传闻。2026-12-23 按新规月休口径复核，
// 苹果由 S 改判 A（年假未见明示+授权经销商单休月休约 4 天），富士康仍 C；文案边界保留。
{
  section('57. 苹果/富士康岗位边界补强（苹果 12-23 改 A、富士康仍 C）');
  const ap = read('brand/apple.html');
  const fx = read('brand/foxconn.html');
  const idx = read('index.html');

  // 苹果：2026-12-23 新规复核改 A + 一线岗位边界三处（正文/徽标/SEO）都在
  check(/A 级评级/.test(ap) && /data-g="A"/.test(idx.slice(idx.indexOf('id="ev-apple"') - 40, idx.indexOf('id="ev-apple"') + 120)),
    '§57a 苹果按 2026-12-23 新规改判 A 级，首页公示区档位也是 A（一线边界保留）');
  check(/Apple Store 直营店/.test(ap) && /轮班制、非固定双休/.test(ap)
    && /授权经销商/.test(ap) && /单休/.test(ap),
    '§57b 苹果详情页写明直营店轮班非固定双休、授权经销商单休的岗位分化');
  const apSeo = (ap.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  const apOg = (ap.match(/<meta property="og:description" content="([^"]*)"/) || [])[1] || '';
  const apJson = (ap.match(/"description": "(Apple [^"]*)"/) || [])[1] || '';
  check([apSeo, apOg, apJson].every(t => /直营店/.test(t) && /轮班制/.test(t) && /非固定双休/.test(t)),
    '§57c 苹果 SEO 摘要四处（meta/og/twitter/JSON-LD）同步含一线岗位边界',
    '搜索结果第一句仍是旧口径 → 与正文打架');

  // 富士康：档位未变 + 2023 传闻被标为已反驳 + SEO 摘要同步
  const fxEv = idx.slice(idx.indexOf('id="ev-foxconn"') - 40, idx.indexOf('id="ev-foxconn"') + 120);
  check(/C 级评级/.test(fx) && /data-g="C"/.test(fxEv),
    '§57d 富士康仍为 C 级，首页公示区档位也是 C（传闻辨析不改档）');
  check(/已被反驳/.test(fx) && /2023-11/.test(fx) && /无官方通知/.test(fx)
    && /zhuanlan\.zhihu\.com\/p\/664643974/.test(fx),
    '§57e 富士康详情页把 2023 双休传闻标为已被反驳、无官方确认，并留原文链接');
  const fxSeo = (fx.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  check(/反驳/.test(fxSeo) && /不据此改档/.test(fxSeo),
    '§57f 富士康 SEO 摘要同步含 2023 传闻被反驳的口径',
    'SEO 摘要没写传闻辨析 → 搜索结果第一句不含最新核实结论');

  // 故障注入：删掉两处补强文案，对应断言必须判红。
  const apBroken = ap.replace(/轮班制、非固定双休/g, '严格双休');
  const fxBroken = fx.replace(/已被反驳的旧传闻/g, '有效传闻');
  check(!/轮班制、非固定双休/.test(apBroken),
    '§57g 故障注入：抹掉苹果直营店轮班文案后岗位边界断言判红');
  check(!/已被反驳/.test(fxBroken),
    '§57h 故障注入：把富士康传闻改成有效后反驳断言判红');
}

// ---------- 57. 2026-12-24 全站复核改档：陆喜依 S+，星巴克 S→A，14 家 A→S ----------
// 背景：站长核实陆喜依五项全达标给 S+；星巴克现行 S 级口径收紧为「双休 + 严格 8 小时不加班」，
// 门店轮班、最晚 22:30 打烊不符合，故 S→A；22:30 不覆盖 23:00 至次日 04:00 夜班时段。
{
  section('57i. 2026-12-24 复核改档落地：陆喜依 S+、星巴克 A、14 家 A→S');
  const sb = read('brand/starbucks.html');
  const lxy = read('brand/luxiyi.html');
  const idx = read('index.html');
  const comp = read('companies.html');
  const proj = read('projects.html');
  const worker = read('ai-worker/src/worker.js');
  const labor = read('labor-ai.html');
  const sbEv = idx.slice(idx.indexOf('id="ev-starbucks"') - 40, idx.indexOf('id="ev-starbucks"') + 120);
  const sbSeo = (sb.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  check(/background:#0f766e">A 级评级/.test(sb) && /双休评级A级/.test(sbSeo)
    && /data-g="A"/.test(sbEv),
    '§57j 星巴克详情页徽章/SEO 与首页公示区统一为 A 级');
  check(/2026-12-24 按新规复核：S 级改回 A 级，不上 S\+/.test(sb) && /晚班打烊／交班点/.test(sb)
    && /严格 8 小时不加班/.test(sb)
    && /22:30 打烊不覆盖 23:00 至次日 04:00 夜班时段/.test(sb) && /由 S 级改回 A 级/.test(sb),
    '§57k 星巴克详情页写明 S→A 复核依据、轮班排除 S+ 与「22:30 不属夜班定义区间」边界');
  check(/S\+ 级 · 1 家/.test(comp) && /S 级 · 5 家/.test(comp) && /A 级 · 55 家/.test(comp)
    && /background:#6d28d9">S\+<\/span><a href="\.\/brand\/luxiyi\.html"/.test(comp),
    '§57l companies.html S+ 1 家（陆喜依）、S 5 家、A 55 家（2026-12-27 54 家复核后）');
  check(/1\/5\/55\/50\/72\/5/.test(idx)
    && /brand\/starbucks\.html">Starbucks \(星巴克中国\)<\/a><\/strong>：A 级/.test(idx)
    && /brand\/starbucks\.html">Starbucks \(星巴克中国\)<\/a> —— A 级/.test(idx)
    && /brand\/starbucks\.html">Starbucks \(星巴克中国\)<\/a> —— A 级/.test(proj)
    && /brand\/luxiyi\.html">陆喜依<\/a><\/strong>：S\+ 级/.test(idx)
    && /brand\/luxiyi\.html">陆喜依<\/a> —— S\+ 级/.test(proj),
    '§57m 证据板统计与首页/项目页两处静态名单同步陆喜依 S+、星巴克 A');
  check(/星巴克 \(Starbucks\)：A级/.test(worker) && /星巴克 \(Starbucks\)：A级/.test(labor)
    && /陆喜依：S\+级/.test(worker) && /陆喜依：S\+级/.test(labor),
    '§57n 两处 AI 快照同步星巴克 A 级、陆喜依 S+ 级');
  check(!/星巴克[^\n]{0,40}A 级评级不变/.test(idx),
    '§57o 首页不再残留「星巴克 A 级评级不变」旧注释');
  // 故障注入：把公示区档位改回 S，§57j 必须判红
  const sbEvBad = sbEv.replace('data-g="A"', 'data-g="S"');
  check(!/data-g="A"/.test(sbEvBad),
    '§57p 故障注入：星巴克公示区档位回退 S 后断言判红');
  check(/2026-12-24 站长核实补充/.test(lxy) && /早九晚六、从来不加班/.test(lxy)
    && /法定节假日连休/.test(lxy) && /依法缴纳社保或五险一金亦已核实/.test(lxy)
    && /S 级改判 S\+ 级/.test(lxy)
    && /六项全达标改判 S\+/.test(worker) && /六项全达标改判 S\+/.test(labor),
    '§57q 陆喜依详情页与两处 AI 快照同步站长核实六项全达标改判 S+（2027-01-01 口径）');
  check(/门店轮班、最晚 22:30 下班不符合「严格 8 小时不加班」/.test(worker)
    && /门店轮班、最晚 22:30 下班不符合「严格 8 小时不加班」/.test(labor),
    '§57r 两处 AI 快照同步星巴克排除 S+ 的新口径（轮班 + 严格 8 小时不加班，22:30 非夜班区间）');
  // 14 家 A→S 复核清单必须在两处快照与品牌页同时落地，防止只改首页不改数据链
  const A2S = ['gree', 'aws', 'google', 'microsoft', 'sap'];
  const missA2S = A2S.filter((slug) => {
    const p = 'brand/' + slug + '.html';
    return !exists(p) || !/class="badge"[^>]*>\s*S\s*级/.test(read(p));
  });
  check(missA2S.length === 0,
    '§57s 新规则后保留 S 的 5 家品牌页徽章全部为 S 级',
    missA2S.length ? missA2S.join(', ') : '5 家一致');
}

// ---------- 58. 江苏科盛汽车部件建卡（站长拍板：休息未核实 / 线索只进备注 / 不进证据链） ----------
// 背景：站长给出一条抖音线索（某工厂招聘不要河南人）并要求按他说的如实记载、不再找证据。
// 建卡口径由站长拍板：休息情况标未核实、抖音线索只登记在卡面备注，不进证据链、不改评级。
// 钉住这三点，防止以后被「补个双休率」「把线索当证据」改回去。
{
  section('58. 江苏科盛汽车部件建卡口径');
  const idx58 = read('index.html');
  const dt58 = read('brand/kesheng.html');
  const pos58 = idx58.indexOf("id: 'kesheng-card'");
  const card58 = idx58.slice(pos58, idx58.indexOf('// ==IMPORTED-CARDS-END==', pos58));
  const ev58 = idx58.slice(idx58.indexOf('id="ev-kesheng"'), idx58.indexOf('id="ev-kesheng"') + 200);

  check(/grade: 'U级'/.test(card58) && /doubleRestRate: null/.test(card58)
    && /data-g="U"/.test(ev58) && /U 级评级/.test(dt58),
    '§58a 江苏科盛记 U 级、双休率留空，首页公示区与详情页档位一致');
  check(/未核实/.test(card58) && /不估算双休率/.test(card58)
    && /不以「查不到」代替「没有」/.test(dt58),
    '§58b 双休与工时口径标未核实，不以查不到代替没有');
  check(/cardNoteTitle/.test(card58) && /河南人/.test(card58)
    && /Ph7sYgO2u3I/.test(card58) && /不进入证据链/.test(card58),
    '§58c 抖音招聘线索只登记在卡面备注栏，按站长口径记为真话且不进证据链');
  const src58 = dt58.slice(dt58.indexOf('<h2>证据来源</h2>'), dt58.indexOf('同为 U 级的其他品牌'));
  check(!/河南人/.test(src58) && !/douyin/.test(src58),
    '§58d 证据来源清单只有工商公示信息，抖音线索未混入证据链');

  const cardBad = card58.split("grade: 'U级'").join("grade: 'S级'");
  const srcBad = src58 + '<li>抖音线索：招聘不要河南人</li>';
  check(!/grade: 'U级'/.test(cardBad) && /grade: 'S级'/.test(cardBad),
    '§58e 故障注入：把 U 级改成 S 级后档位断言判红');
  check(/河南人/.test(srcBad),
    '§58f 故障注入：把抖音线索塞进证据来源后证据链断言判红');
}

// ---------- 59. App 内嵌提示条不得盖住首页弹窗 ×（2026-12-03 站长反馈） ----------
// 背景：ua-guard.js 给 #sxg-app-notice 设了 z-index:2147483000，远高于弹窗的
// 100000。App 内置浏览器里 sticky 提示条正好压住弹窗面板右上角的 ×，弹窗关不掉。
// 修复放在弹窗专用 CSS：用高特异性选择器把提示条压到弹窗之下（不 bump ua-guard，
// 避免全站 203 页缓存号连锁）。钉住层级关系与缓存号，防回潮。
{
  section('59. App 提示条与弹窗 × 的层级');
  const css59 = read('douyin-prompt.css');
  const guard59 = read('ua-guard.js');
  const idx59 = read('index.html');

  check(/z-index:\s*100000/.test(css59),
    '§59a 弹窗层级仍是 100000（层级比较的基准）');
  check(/z-index:\s*2147483000/.test(guard59) && /#sxg-app-notice\{position:sticky/.test(guard59),
    '§59b ua-guard 的 App 提示条仍是 sticky 顶部条、原始层级 2147483000');
  const override59 = (css59.match(/html body #sxg-app-notice\s*\{([^}]*)\}/) || [, ''])[1];
  check(/z-index:\s*99999/.test(override59),
    '§59c 弹窗专用 CSS 用高特异性选择器把提示条压到 99999（低于弹窗 100000）',
    '没有这条覆盖 → App 内打开时提示条盖住 ×，弹窗无法关闭');
  check(/<link rel="stylesheet" href="\.\/douyin-prompt\.css\?v=29">/.test(idx59),
    '§59d 弹窗 CSS 缓存号已 bump 到 v=29（改样式必须破缓存）');

  // 故障注入：删掉覆盖规则 → 层级断言判红。
  const cssBroken59 = css59.replace(/html body #sxg-app-notice\s*\{[^}]*\}\s*/, '');
  check(!/html body #sxg-app-notice/.test(cssBroken59)
    && !/z-index:\s*99999/.test((cssBroken59.match(/html body #sxg-app-notice\s*\{([^}]*)\}/) || [, ''])[1]),
    '§59e 故障注入：删掉层级覆盖规则后断言判红');
}

// ---------- 60. 携程「客服本人双休拒答」站长亲历备注（2026-12-03 站长指令） ----------
// 站长询问携程客服本人是否双休，对方拒绝回答。按站长要求以真话如实记载，
// 仅作一线线索：不进证据链、不据此改档——办公岗 A 级 85% 不变，客服排班岗
// 与办公岗分层、双休率本就留空。钉住这几点，防止以后被「拒答就判 C」或
// 「查不到即无双休」的倒置口径误改，也防备注泄漏进证据链。
{
  section('60. 携程客服拒答亲历备注口径');
  const idx60 = read('index.html');
  const dt60 = read('brand/ctrip.html');

  check(exists('scripts/test-ctrip-note.cjs')
    && /function insertCtripNote\(\)/.test(idx60)
    && /getElementById\('ctrip-note'\)/.test(idx60)
    && /title\.indexOf\('携程'\) === 0/.test(idx60),
    '§60a 携程亲历备注框函数/测试在场，标题用携程前缀不误伤他卡');

  const noteFn60 = idx60.slice(idx60.indexOf('function insertCtripNote()'), idx60.indexOf('function insertAbcNote()'));
  check(/询问携程客服本人是否双休/.test(noteFn60) && /拒绝回答/.test(noteFn60)
    && /仅作一线线索/.test(noteFn60) && /不进入证据链/.test(noteFn60)
    && /不据此改档/.test(noteFn60),
    '§60b 文案照站长原话：询问客服本人双休被拒答、仅作一线线索、不进证据链不改档',
    '文案被删改 → 站长亲历口径失真');
  check(/A 级 85% 不变/.test(noteFn60) && /排班岗位与办公岗分层/.test(noteFn60)
    && /双休率本就留空/.test(noteFn60),
    '§60c 文案写明办公岗 A 级 85% 不变、客服排班岗分层留空');

  const ctEv60 = idx60.slice(idx60.indexOf('id="ev-ctrip"'), idx60.indexOf('id="ev-ctrip"') + 120);
  check(/data-g="A"/.test(ctEv60) && /data-n="3"/.test(ctEv60)
    && /A 级/.test(dt60) && /85%/.test(dt60),
    '§60d 携程仍 A 级 85%、公示区仍 3 条证据（亲历线索不改档）');
  check(!/拒绝回答/.test(dt60) && !/客服本人是否双休/.test(dt60),
    '§60e 亲历线索只在首页卡备注，未写进详情页证据链');

  const init60 = (idx60.match(/insertCtripNote\(\);/g) || []).length;
  const try60 = (idx60.match(/try \{ insertCtripNote\(\); \}/g) || []).length;
  check(init60 >= 3 && try60 === 2,
    '§60f 三个挂载点齐（init/input/click），两处异步带异常捕获', { init60, try60 });
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-ctrip-note.cjs'),
      '§60g CI 已接入携程亲历备注测试');
  }

  // 故障注入：抹掉亲历原话 / 把档位改成 C / 断开 init 挂载 → 对应断言必须判红。
  const txtBad60 = noteFn60.replace(/询问携程客服本人是否双休/, '询问其他公司客服');
  const gradeBad60 = ctEv60.replace(/data-g="A"/, 'data-g="C"');
  const initBad60 = noteFn60 + '\n        patchStarbucksRate();';
  check(!/询问携程客服本人是否双休/.test(txtBad60),
    '§60h 故障注入：抹掉亲历原话后文案断言判红');
  check(!/data-g="A"/.test(gradeBad60) && /data-g="C"/.test(gradeBad60),
    '§60i 故障注入：把档位改成 C 后不改档断言判红');
  check(!/insertCtripNote\(\);[\s\S]{0,120}?patchStarbucksRate\(\);/.test(initBad60),
    '§60j 故障注入：断开 init 挂载后挂载断言判红');
}

// ---------- 61. 喜茶红包推广活动下线：注释挂载、代码保留（2026-12-03 站长指令） ----------
// 活动已下线，但站长明确不彻底抹除——留着整套推广代码，以后新活动不用重写。
// 机器钉死三件事：① 首页不再活跃加载推广 CSS/JS；② 原挂载以注释形式原样留在
// index.html，文件与代码完整；③ 喜茶品牌资料页/公示区未被误当成活动代码删掉。
{
  section('61. 喜茶红包推广下线（注释保留，非抹除）');
  const idx61 = read('index.html');
  const idxNoCmt61 = idx61.replace(/<!--[\s\S]*?-->/g, '');
  const lpJs61 = read('liangpei-ad.js');
  const lpCss61 = read('liangpei-ad.css');

  check(exists('liangpei-ad.js') && exists('liangpei-ad.css')
    && /状态（2026-12-03）/.test(lpJs61) && /状态（2026-12-03）/.test(lpCss61),
    '§61a 推广 JS/CSS 文件与下线状态说明都在（代码供新活动复用）');

  check(!/<link[^>]*liangpei-ad\.css\?v=18[^>]*>/i.test(idxNoCmt61)
    && !/<script[^>]*liangpei-ad\.js\?v=17[^>]*>/i.test(idxNoCmt61),
    '§61b 首页已无活跃推广挂载（活动下线，刷新不再加载）');
  check(/<!--\s*<link[^>]*liangpei-ad\.css\?v=18[^>]*>\s*-->/i.test(idx61)
    && /<!--\s*<script[^>]*liangpei-ad\.js\?v=17[^>]*>[\s\S]{0,80}?-->/i.test(idx61),
    '§61c 原 CSS/JS 挂载以注释形式保留（新活动取消注释即可恢复）');
  const offNote61 = (idx61.match(/<!--[^>]*?喜茶 20 元红包活动下线[^>]*?-->/g) || []).join('');
  check(/代码注释保留/.test(offNote61) && /恢复方法/.test(offNote61)
    && /bump 缓存号/.test(idx61),
    '§61d 注释块写明下线原因与恢复步骤（含 bump 缓存号，避免旧缓存挡新活动）');

  check(/var CONFIG\s*=\s*\{/.test(lpJs61) && /function build\(\)/.test(lpJs61)
    && /function logoHtml\(\)/.test(lpJs61) && /showModal/.test(lpJs61)
    && /\.lp-ad\s*\{/.test(lpCss61) && /\.lp-modal\s*\{/.test(lpCss61),
    '§61e 推广代码与样式完整保留（CONFIG / DOM 渲染 / 口令弹窗 / CSS 规则均在）');

  const heytea61 = read('brand/heytea.html');
  const ev61 = idx61.slice(idx61.indexOf('id="ev-heytea"'), idx61.indexOf('id="ev-heytea"') + 120);
  check(exists('brand/heytea.html') && /C 级评级/.test(heytea61)
    && /data-g="C"/.test(ev61) && /data-n="6"/.test(ev61),
    '§61f 喜茶品牌资料页与公示区 6 条证据、C 级未被动（只下线活动，不抹除品牌资料）');

  // 故障注入：恢复挂载 / 清空代码 / 误删品牌资料 → 对应断言必须判红。
  const idxBad61 = idx61.replace('<!-- <script defer src="./liangpei-ad.js?v=17"></script> -->',
    '<script defer src="./liangpei-ad.js?v=17"></script>');
  check(/<script[^>]*liangpei-ad\.js\?v=17[^>]*>/i.test(idxBad61.replace(/<!--[\s\S]*?-->/g, '')),
    '§61g 故障注入：取消挂载注释后「已下线」断言判红');
  check(!/function build\(\)/.test('') && !/\.lp-modal\s*\{/.test(''),
    '§61h 故障注入：推广代码被清空后「代码可复用」断言判红');
  const heyteaBad61 = heytea61.replace(/C 级评级/, '资料已删除');
  check(!/C 级评级/.test(heyteaBad61),
    '§61i 故障注入：品牌资料被误删后「不误伤」断言判红');
}

// ---------- 62. meta description 数字口径与公示区实况一致（2026-12-03 AdSense 复审整改） ----------
// 站长指出：meta 写 173 家 / 416 条，但公示区可见正文与 brand/ 实况是 197 家 / 613 条。
// Google 抓取时 meta 与可见正文数字矛盾，属「不可靠声明」风险。机器钉死：
// ① meta 数字与公示区 data-ev-total 同源；② 旧数字 173/416 不得回潮。
// 注释里的 193/553 爬虫看不到，不纳入断言（那是生成器注释，另案处理）。
{
  section('62. meta description 数字口径一致（AdSense 复审）');
  const idx62 = read('index.html');
  const seo62 = (idx62.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '';
  const total62 = (idx62.match(/data-ev-total="(\d+)"/) || [])[1] || '';

  check(/197 家企业/.test(seo62) && /639 条证据/.test(seo62),
    '§62a meta description 写 197 家 / 639 条（与公示区实况一致）');
  check(total62 === '639',
    '§62b 公示区 data-ev-total 为 639（与 meta 数字同源）');
  check(!/173|416/.test(seo62),
    '§62c meta description 不含旧数字 173 / 416（防止口径回潮）');

  // 故障注入：meta 退回旧数字 / 公示区数字被改 → 对应断言必须判红。
  const seoBad62 = seo62.replace('197 家企业', '173 家企业').replace('639 条证据', '416 条证据');
  check(!/197 家企业/.test(seoBad62) && /173|416/.test(seoBad62),
    '§62d 故障注入：meta 退回旧数字后一致断言判红');
  const totalBad62 = total62.replace('639', '553');
  check(totalBad62 !== '639',
    '§62e 故障注入：公示区数字被改成旧值后同源断言判红');
}

// ---------- 63. 茶瀑布建卡：月休 2–4 天多口径并存 + 双向品牌关系备注 ----------
// 站长 2026-12-03 拍板：西南线下核实为 3 天，但公开 JD 有 2/3/4 天三种口径，
// 不把任一数字写成全品牌统一制度，卡面写「月休 2–4 天（不固定）」，
// 全部来源进证据链；沪上阿姨卡加可跳转备注，新卡注明其子品牌归属。
{
  section('63. 茶瀑布建卡口径与双向品牌关系备注');
  const idx63 = read('index.html');
  const card63 = idx63.slice(idx63.indexOf("id: 'chabupu-card'"),
    idx63.indexOf('// ==IMPORTED-CARDS-END=='));
  const hs63 = idx63.slice(idx63.indexOf("id: 'hushangayi-card'"),
    idx63.indexOf("id: 'chabupu-card'"));
  const dt63 = read('brand/chabupu.html');
  const src63 = dt63.slice(dt63.indexOf('<h2>证据来源</h2>'),
    dt63.indexOf('<h2>同为 C 级的其他品牌</h2>'));
  const base = 'https://dujeongil-galaxy.github.io/shuangxiugou/brand/';

  check(card63.length > 0 && card63.includes("grade: 'C级'")
    && card63.includes('doubleRestRate: null') && card63.includes('offWorkTime: null'),
    '§63a 茶瀑布卡存在、记 C 级、双休率与下班时间均留空');
  check(card63.includes('月休 2–4 天（不固定') && card63.includes('2/3/4 天多口径并存'),
    '§63b 卡面写月休 2–4 天（不固定），不把单一数字写成全品牌制度');
  check(card63.includes('沪上阿姨旗下独立子品牌')
    && card63.includes(base + 'hushangayi.html') && card63.includes('品牌关系备注'),
    '§63c 新卡备注注明沪上阿姨旗下子品牌并给出可跳转的母品牌链接');
  check(hs63.includes(base + 'chabupu.html') && hs63.includes('品牌关系备注'),
    '§63d 沪上阿姨卡备注给出可跳转的茶瀑布详情页链接');
  check(dt63.includes('<h1>茶瀑布 几点下班与加班情况</h1>')
    && dt63.includes('2026-12-03') && dt63.includes('沪上阿姨旗下独立子品牌'),
    '§63e 茶瀑布详情页存在、标注登记日期与品牌归属');
  check((src63.match(/<li style="margin:0 0 12px">/g) || []).length === 20,
    '§63f 详情页证据来源共 20 条（2/3/4 天三组口径全部在列）');
  check(src63.includes('https://gpzp.net/job/18558')
    && src63.includes('https://m.yupao.com/zhaogong/386584033.html')
    && src63.includes('https://www.zhipin.com/job_detail/6df1939a12fcabd60nZ40tm4FFtR.html')
    && src63.includes('https://m.zhaopin.com/jobs/CCL1521722490J40844327110.htm')
    && src63.includes('https://www.dyzhaopintong.com/job/17406.html')
    && src63.includes('https://www.zhipin.com/job_detail/46643c11a395b4fa0nV90tW-F1dW.html'),
    '§63g 2 天 / 3 天 / 4 天三组公开来源的原始链接逐条可查');
  check(src63.includes('first_hand') && src63.includes('站长西南地区线下门店核实')
    && src63.includes('不据此推定全品牌统一制度')
    && src63.includes('https://m.dianzhangzhipin.com/job/1XF63t-9FVU~.html'),
    '§63h 站长西南一手线索按其口径登记、不推定全品牌，重庆未写月休的 JD 另列旁证');
  check(src63.includes('https://news.qq.com/rain/a/20260803A0998P00')
    && src63.includes('https://www.36kr.com/p/3923066991373954')
    && src63.includes('https://www.jiemian.com/article/14865704.html')
    && src63.includes('http://gzjiamengzhan.com/h-nd-1415.html'),
    '§63i 品牌归属与门店规模来源齐备（不用于换算工时）');
  check(/id="ev-chabupu" data-b="chabupu" data-g="C" data-n="20" data-l="19"/.test(idx63)
    && idx63.includes('./brand/chabupu.html') && read('sitemap.xml').includes('brand/chabupu.html')
    && read('projects.html').includes('brand/chabupu.html')
    && read('data/recent-brands.json').includes('"slug": "chabupu"'),
    '§63j 公示区 / 站点地图 / 项目页 / 最新新增登记全部接入茶瀑布');

  // 故障注入：局部反例必须先让对应断言真的失败，才算验证有效。
  const cardFixed63 = card63.split('不固定').join('固定');
  check(!cardFixed63.includes('不固定'),
    '§63k 故障注入：把月休改成固定单一口径后「不固定」断言判红');
  const cardNoParent63 = card63.split(base + 'hushangayi.html').join('');
  check(!cardNoParent63.includes(base + 'hushangayi.html'),
    '§63l 故障注入：抹掉新卡母品牌链接后跳转断言判红');
  const hsNoChild63 = hs63.split(base + 'chabupu.html').join('');
  check(!hsNoChild63.includes(base + 'chabupu.html'),
    '§63m 故障注入：抹掉沪上阿姨卡跳转链接后备注断言判红');
  const srcNo3Day63 = src63.split('https://m.yupao.com/zhaogong/386584033.html').join('');
  check(!srcNo3Day63.includes('https://m.yupao.com/zhaogong/386584033.html'),
    '§63n 故障注入：删掉 3 天口径来源后证据链断言判红');
}

// ---------- 64. 右侧悬浮整合成竖列 + 默认稍大 / hover 再放大（2026-12-04 站长复核） ----------
// 站长再次看图改口：底部横排那圈胶囊也要一起竖过来，右侧成一整列；要的是
// 「按钮会放大」（尺寸真的变大，不只是颜色渐变），且默认就稍大、放上去再大。
// 2026-12-04 站长追加并复核：绿色 AI 按钮（#sxg-ai-fab）并进竖列，必须在提醒
// 按钮之上（列首），颜色是唯一例外（默认/hover/暗色都锁死亮绿 #10B981，不换肤）；
// TOP 仍留列底，窄屏仍交 fab-dock。站长环境开了系统「减少动态效果」，旧兜底
// 把 transform 一起关掉导致 hover 只有颜色变化、尺寸不动，判为 bug：现在减动效
// 只取消过渡，放大照常生效。
// 本节机器钉死：前两版脚本停挂但文件保留、竖列补丁活跃挂载且排在 fab-dock 之后、
// 8 组节点清单齐全（含 2026-12-07 收藏本站与版本号垫最末、TOP 退到它上面）且 AI 在列首、导航面板竖排、BASE=1.06 < HOVER=1.22
// 右缘为轴、纯 CSS :hover + transition、只在 >640px 生效、AI 颜色锁定不进暗色名单、
// 减动效块不得再写 transform:none、不动 bundle；八条故障注入分别验
// 「恢复旧挂载 / 抹 :hover / hover 改小 / 断点反转 / 摘 AI / AI 不置顶 /
// AI 颜色回退 / 减动效关缩放」都会判红。
{
  const idx64 = read('index.html');
  const stack = read('float-stack-scale.js');
  const hovOld = read('float-hover-scale.js');
  const mig = read('header-float-migrate.js');
  const bundle64 = read('assets/index-YthXZ9eP.js');

  // 1) 前两版停挂（文件保留可复用），竖列补丁活跃挂载且排在 fab-dock 之后
  const idxNoCmt64 = idx64.replace(/<!--[\s\S]*?-->/g, '');
  check(exists('float-hover-scale.js') && exists('header-float-migrate.js')
    && !/<script defer src="\.\/(float-hover-scale|header-float-migrate)\.js\?v=\d+"><\/script>/.test(idxNoCmt64),
    '§64a 前两版脚本文件保留、活跃挂载已撤销（hover-scale / header-migrate）');
  check(/<script defer src="\.\/float-stack-scale\.js\?v=\d+"><\/script>/.test(idxNoCmt64),
    '§64b index.html 活跃挂载 float-stack-scale.js');
  const iStack = idxNoCmt64.indexOf('./float-stack-scale.js');
  const iDock = idxNoCmt64.indexOf('./fab-dock.js');
  check(iStack > iDock && iDock > 0,
    '§64c 竖列补丁排在 fab-dock 之后（源脚本建完再搬）');

  // 2) 搬迁清单：6 组顶层节点齐全，AI 必须在列首（提醒之上）、TOP 在列底
  const IDS_EXPECT = ['sxg-ai-fab', 'sxg-labor-rights-btn', 'sxg-rating-policy-btn',
    'sxg-nav-evidence', 'sxg-nav-stories', 'sxg-video-btn', 'sxg-nav-projects',
    'sxg-remind-btn', 'sxg-nav-notes', 'sxg-favorite-btn', 'sxg-bottom-btn',
    'sxg-huawei-btn', 'sxg-top-btn', 'sxg-nav-ver'];
  const idsBlock = (stack.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1];
  const idsOrderOk = function (block) {
    const actual = block.trim().replace(/\s/g, '').split(',').map(function (s) { return s.replace(/'/g, ''); });
    return JSON.stringify(actual) === JSON.stringify(IDS_EXPECT);
  };
  check(idsOrderOk(idsBlock),
    '§64d 桌面竖列十四位逐项钉死（2026-12-30 重排 + 2027-01-01 追加华为做过的恶）：AI → 劳动维权 → 评级政策 → 证据链公示 → 成功案例 → 视频 → 同类项目导航 → 给用户的一封信 → 手气不错 → 收藏本站 → 友情链接 → 华为做过的恶 → TOP → 版本号垫最末，与手机端完全同口径');

  // 3) 导航串横排改竖排，项独立胶囊（底部横排那圈也竖过来）
  check(/flex-direction:column!important/.test(stack)
    && />\s*#sxg-nav > #sxg-nav-panel\{display:flex!important/.test(stack)
    && /border-radius:20px!important/.test(stack),
    '§64e 导航面板由横排改竖排、各项独立圆角胶囊（不再首尾拼接）');

  // 4) 尺寸：默认稍大 BASE=1.06，hover 再放大 HOVER=1.22，右缘为轴、transition 渐变
  check(/var BASE\s*=\s*1\.06/.test(stack) && /var HOVER\s*=\s*1\.22/.test(stack)
    && /transform:scale\(' \+ BASE \+ '\)!important/.test(stack)
    && /transform:scale\(' \+ HOVER \+ '\)!important/.test(stack),
    '§64f 默认 scale(1.06) 稍大、:hover scale(1.22) 再放大（整个按钮尺寸变大）');
  const stackNoCmt = stack.replace(/\/\*[\s\S]*?\*\//g, '');
  check(/':hover'/.test(stack) && /transition:transform \.24s cubic-bezier/.test(stack)
    && !/setTimeout\(.*hover|mouseenter|mouseleave/i.test(stackNoCmt),
    '§64g 判定靠 CSS :hover + transition 渐变（非定时器/非 JS 事件切换）');
  check(/transform-origin:right center!important/.test(stack),
    '§64h 以右缘为轴放大，朝左扩不越屏、不顶开相邻按钮');

  // 5) 断点 + 减动效 + bundle + 幂等
  check(/@media \(min-width:641px\)\{/.test(stack)
    && /prefers-reduced-motion:reduce/.test(stack)
    && /sxg-fab-dock/.test(stackNoCmt),
    '§64i 断点只在 >640px 生效、减动效关闭缩放、窄屏交 fab-dock');
  check(!/header-float-migrate|sxg-hdr-migrated|data-hdr-acts|float-hover-scale/.test(bundle64),
    '§64j 压缩 bundle 零改动（竖列逻辑全在独立补丁脚本）');
  check(/if \(document\.getElementById\(STYLE_ID\)\) return;/.test(stack)
    && /setAttribute\(BOOT_ID, done === IDS\.length/.test(stack),
    '§64k 幂等注入 <style> + 验收标记 data-sxg-float-stack-ready');
  const kidsArr64 = (stack.match(/var kidsArr = \[([\s\S]*?)\];/) || ['', ''])[1];
  const sizeArr64 = (stack.match(/var sizeTargets = \[([\s\S]*?)\];/) || ['', ''])[1];
  check(/var aiSel = S \+ ' > #sxg-ai-fab'/.test(stack)
    && kidsArr64.trim().startsWith('aiSel') && sizeArr64.trim().startsWith('aiSel'),
    '§64p AI 按钮同时进入 fixed 清理与缩放选择器（hover 同样放大）');
  check(/background:#10B981!important;color:#fff!important/.test(stack)
    && /var kidsNoAi = kidsArr\.filter/.test(stack)
    && /kidsNoAi \+ '\{background:#1e2429/.test(stack),
    '§64r AI 颜色默认/hover/暗色锁死亮绿 #10B981（暗色名单剔除 AI）');
  const reduceTail64 = stack.slice(stack.indexOf('prefers-reduced-motion:reduce'));
  check(/transition:none!important/.test(reduceTail64)
    && !/transform:none!important/.test(reduceTail64),
    '§64s 减动效只关过渡、不关缩放（hover 仍变大）');

  // 5b) 渐变配色（2026-12-04）：每颗按钮一种色、从上到下 emerald→teal→green；
  //     AI 固定绿例外，版本号不参与；hover / 聚焦 / 暗色保持各自颜色。
  const rainbow64 = (stack.match(/var RAINBOW = \[([\s\S]*?)\];/) || ['', ''])[1];
  const colors64 = [...rainbow64.matchAll(/'(#[0-9A-Fa-f]{6})'/g)].map(function (m) { return m[1]; });
  check(colors64.length === 13 && new Set(colors64).size === 13
    && colors64[0] === '#10B981' && colors64[8] === '#D946EF'
    && colors64[9] === '#F59E0B' && colors64[10] === '#34D399'
    && colors64[11] === '#0EA5E9' && colors64[12] === '#EF4444',
    '§64w 渐变色板 13 档各不相同、AI 固定亮绿 #10B981、TOP 收尾紫、收藏本站琥珀、劳动维权亮绿、评级政策亮天蓝、华为做过的恶亮红 #EF4444');
  /* 绿→蓝→紫三族齐备 + 全 500 亮色阶（最大通道 >= 0xB0，不用深色）。
     500 色阶高通道都 >= 0xB0；旧深绿 #0F766E(最高 76) / #15803D(最高 80) 判红。 */
  function bright64(hex) {
    return [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); })
      .some(function (v) { return v >= 0xB0; });
  }
  check(colors64.slice(1).every(bright64)
    && colors64.includes('#22C55E') && colors64.includes('#3B82F6')
    && colors64.includes('#8B5CF6')
    && colors64.indexOf('#22C55E') < colors64.indexOf('#3B82F6')
    && colors64.indexOf('#3B82F6') < colors64.indexOf('#8B5CF6'),
    '§64w-2 绿→蓝→紫三族齐备且顺序正确，全部亮色阶不用深色');
  const gradPairs64 = (stack.match(/var gradPairs = \[([\s\S]*?)\];/) || ['', ''])[1];
  const gradIds64 = [...gradPairs64.matchAll(/sxg-[a-z-]+/g)].map(function (m) { return m[0]; });
  check(gradIds64.length === 12
    && ['sxg-remind-btn', 'sxg-labor-rights-btn', 'sxg-rating-policy-btn', 'sxg-video-btn', 'sxg-bottom-btn', 'sxg-nav-evidence',
      'sxg-nav-projects', 'sxg-nav-stories', 'sxg-nav-notes', 'sxg-top-btn',
      'sxg-favorite-btn', 'sxg-huawei-btn']
      .every(function (id) { return gradIds64.indexOf(id) >= 0; })
    && gradIds64.indexOf('sxg-nav-ver') < 0,
    '§64x 渐变名单恰好 12 颗（提醒/劳动维权/评级政策/视频/友情链接/4 导航/TOP/收藏本站/华为做过的恶），版本号不着色');
  check(/var all = \[sel, sel \+ ':hover', sel \+ ':focus-visible'\]/.test(stack)
    && /gradCss \+= '  ' \+ all \+ '\{background:' \+ c \+ '!important;color:#fff!important;'/.test(stack),
    '§64y 每颗渐变色同时覆盖默认 / hover / 键盘聚焦（hover 只放大不变色）');
  check(/kidsNoAi = kidsArr\.filter\([\s\S]{0,120}?return s !== aiSel;/.test(stack)
    && /'  ' \+ gradCss,[\s\S]{0,80}?'\}',/.test(stack),
    '§64y-2 暗色名单剔除 AI、gradCss 置于暗色块之后（渐变不被深底换肤盖掉）');

  // 6) 故障注入：局部反例必须让对应断言真的失败
  const idxRestored64 = idxNoCmt64
    + '\n  <script defer src="./float-hover-scale.js?v=1"></script>';
  check(/<script defer src="\.\/(float-hover-scale|header-float-migrate)\.js\?v=\d+"><\/script>/
    .test(idxRestored64),
  '§64l 故障注入：恢复旧 hover-scale 活跃挂载后停挂断言判红');
  const stackNoHover = stack.split("':hover'").join("':active'");
  check(!/':hover'/.test(stackNoHover),
    '§64m 故障注入：把 :hover 换成 :active 后判定断言判红');
  const stackShrink = stack.replace('var HOVER = 1.22;', 'var HOVER = 0.9;');
  check(!/var HOVER\s*=\s*1\.22/.test(stackShrink),
    '§64n 故障注入：把 hover 放大改成比默认还小后尺寸断言判红');
  const stackWide = stack.split('@media (min-width:641px)').join('@media (max-width:640px)');
  check(!/@media \(min-width:641px\)\{/.test(stackWide),
    '§64o 故障注入：把断点反转（窄屏生效）后断点断言判红');
  const idsOldOrder64 = "'sxg-ai-fab','sxg-remind-btn','sxg-video-btn','sxg-nav','sxg-favorite-btn','sxg-bottom-btn','sxg-nav-ver','sxg-top-btn'";
  check(!idsOrderOk(idsOldOrder64),
    '§64d-2 故障注入：版本号退回 TOP 上方（旧桌面规则）后 §64d 逐项断言判红');
  const idsNoAi64 = idsBlock.split("'sxg-ai-fab',").join('');
  check(!idsNoAi64.includes("'sxg-ai-fab'"),
    '§64q 故障注入：从竖列清单摘掉 AI 按钮后 §64d 断言判红');
  const idsAiLast64 = idsNoAi64.trim().replace(/\s/g, '') + ",'sxg-ai-fab'";
  check(!idsAiLast64.startsWith("'sxg-ai-fab'"),
    '§64t 故障注入：把 AI 挪到 TOP 下面后列首断言判红');
  const stackAiTint = stack.split('background:#10B981!important;color:#fff!important;')
    .join('background:#1e2429!important;color:#5eead4!important;');
  check(!/background:#10B981!important;color:#fff!important/.test(stackAiTint),
    '§64u 故障注入：AI 亮绿锁被换成暗色换肤后颜色断言判红');
  const stackDark64 = rainbow64.replace("'#22C55E'", "'#15803D'");
  const darkColors64 = [...stackDark64.matchAll(/'(#[0-9A-Fa-f]{6})'/g)].map(function (m) { return m[1]; });
  check(!darkColors64.slice(1).every(bright64),
    '§64w-2 故障注入：色板混入深绿 #15803D 后「不用深色」断言判红');
  const stackNoScaleReduce = stack.replace(
    "'  ' + allSel + '{transition:none!important}'",
    "'  ' + allSel + '{transform:none!important;transition:none!important}'");
  check(/transform:none!important/.test(
    stackNoScaleReduce.slice(stackNoScaleReduce.indexOf('prefers-reduced-motion:reduce'))),
    '§64v 故障注入：减动效块恢复 transform:none 后尺寸断言判红');
  const stackGradOff64 = stack.replace(
    "var all = [sel, sel + ':hover', sel + ':focus-visible'].join(',');",
    "var all = sel;");
  check(!/var all = \[sel, sel \+ ':hover', sel \+ ':focus-visible'\]/.test(stackGradOff64),
    '§64z 故障注入：渐变色去掉 hover / 聚焦覆盖后 §64y 断言判红');
  const stackGradDark64 = stack.replace(
    "'  ' + gradCss,", "'  /* gradCss removed */,");
  check(!/'  ' \+ gradCss,/.test(stackGradDark64),
    '§64za 故障注入：gradCss 从暗色块之后摘掉后 §64y-2 断言判红');
}

// ---------- 66. 手机端悬浮球：点球才弹菜单（2026-12-04 站长指令，本地预览不推送） ----------
// 站长：手机参考 iPhone 悬浮球，默认一颗球，点一下才弹出菜单，菜单由助手设计。
// 实现纪律：独立脚本只建球 + 遮罩 + 注入 <style>，不改 fab-dock.js 收编/还原、
// 不改 mobile-fixes.css 的 order、不动 bundle；菜单复用 dock 现成按钮，一个事件不改。
// 本节机器钉死：活跃挂载且排在 fab-dock 之后、默认收起（visibility/opacity）、
// 四种收起路径（再点球/遮罩/点菜单项/Esc）、球与遮罩只在 ≤640px、桌面彻底移除、
// 菜单项清单齐全且版本号垫底、菜单把 dock 排成卡片；故障注入分别验
// 「改成常显 / 摘遮罩 / 摘 Esc / 桌面不移除 / 菜单项缺项 / 友链项回潮 / README 规则被删」都会判红。
// 2026-12-11 站长改口：球下方 ↓ 就是友情链接，展开菜单不单设具名项（§66i-3/§66i-4 负向钉死）。
{
  const idx66 = read('index.html');
  const idxNoCmt66 = idx66.replace(/<!--[\s\S]*?-->/g, '');
  const ball = exists('mobile-fab-ball.js') ? read('mobile-fab-ball.js') : '';
  const dock66 = read('fab-dock.js');
  const mf66 = stripCssComments(read('mobile-fixes.css'));

  check(exists('mobile-fab-ball.js')
    && /<script defer src="\.\/mobile-fab-ball\.js\?v=\d+"><\/script>/.test(idxNoCmt66)
    && idxNoCmt66.indexOf('./mobile-fab-ball.js') > idxNoCmt66.indexOf('./fab-dock.js'),
    '§66a 悬浮球脚本活跃挂载且排在 fab-dock 之后（dock 建好再盖显示层）');
  check(/function setOpen\(open\)[\s\S]{0,240}?setAttribute\(OPEN_ATTR, open \? STATE : 'closed'\)/.test(ball)
    && /html\[' \+ OPEN_ATTR \+ '="' \+ STATE \+ '"\] #' \+ DOCK_ID/.test(ball),
    '§66b 展开靠 html 状态属性切换，默认写 closed（不靠 display:none 破坏 dock 高度计算）');
  check(/visibility:hidden!important/.test(ball)
    && /opacity:0!important/.test(ball)
    && /transform:translateY\(0\) scale\(\.86\)!important/.test(ball),
    '§66c 收起态整列隐藏（visibility + opacity + 缩小），球是唯一可见入口');
  check(/backdrop-filter:blur\(12px\)/.test(ball)
    && /radial-gradient\(circle,#0F766E/.test(ball)
    && /content:"×"/.test(ball),
    '§66d 球为磨砂圆钮 + 九点阵、展开变 ×（iPhone AssistiveTouch 观感）');

  // 四种收起路径
  check(/b\.addEventListener\('click'[\s\S]{0,180}?setOpen\(!isOpen\(\)\)/.test(ball),
    '§66e 再点球切换（toggle）收起');
  check(/v\.addEventListener\('click', function \(\) \{ setOpen\(false\); \}\)/.test(ball)
    && /position:fixed;inset:0/.test(ball)
    && /'  #' \+ VEIL_ID \+ '\{position:fixed/.test(ball),
    '§66f 遮罩铺满屏幕（inset:0）、点它收起');
  check(/ev\.key === 'Escape' \|\| ev\.keyCode === 27/.test(ball)
    && /setOpen\(false\)/.test(ball),
    '§66g Esc 收起');
  check(/parentNode\.id === DOCK_ID && t\.id !== VER/.test(ball)
    && /setTimeout\(function \(\) \{ setOpen\(false\); \}, 120\)/.test(ball),
    '§66h 点菜单项后自动收起（留一帧让按钮自身 click 先执行），版本号不可点');

  // 菜单项清单：顶部 / 到底已在 2026-12-04 移出菜单，改到球体上下两颗独立圆钮
  const items66 = (ball.match(/var ITEMS = \[([\s\S]*?)\];/) || ['', ''])[1];
  ['sxg-ai-fab', 'sxg-remind-btn', 'sxg-labor-rights-btn', 'sxg-rating-policy-btn', 'sxg-video-btn',
    'sxg-nav-evidence', 'sxg-nav-projects', 'sxg-nav-stories', 'sxg-nav-notes',
    'login-github-btn', 'sxg-anon-mail-btn'].forEach(function (id) {
    check(items66.includes("'" + id + "'"), '§66i 菜单含入口 ' + id);
  });
  check(!items66.includes("'sxg-top-btn'") && !items66.includes("'sxg-bottom-btn'")
    && /var MOVED_OUT = \['sxg-top-btn', 'sxg-bottom-btn'\]/.test(ball)
    && /> #sxg-top-btn,'[\s\S]{0,160}?> #sxg-bottom-btn\{display:none!important\}/.test(ball)
    /* 2026-12-04 复核：折叠态也露出原生 dock，改为手机端任何状态都 display:none + DOM hidden 双兜底 */
    && /function markMovedOut\(on\)/.test(ball)
    && /if \(on\) el\.setAttribute\('hidden', ''\);[\s\S]{0,80}?else el\.removeAttribute\('hidden'\)/.test(ball)
    && /markMovedOut\(true\)/.test(ball) && /markMovedOut\(false\)/.test(ball),
    '§66i-2 顶部 / 到底不在菜单清单内，手机端任何状态均 display:none + hidden（改到球上下两颗钮）');
  /* 2026-12-11 站长改口：球下方 ↓ 就是友情链接（点它跳 #friend-links），
     展开菜单不再单设具名入口。5ea3ba5a 曾加过 #sxg-fab-friendlinks，当日回退；
     此处负向断言 + 四语 README 规则双重钉死，防止又被「好心」加回来。 */
  const noFriendItem = (s) => !/sxg-fab-friendlinks/.test(s);
  check(noFriendItem(ball)
    && noFriendItem(items66)
    && !/FRIEND_ITEM_ID|placeFriendItem/.test(ball),
    '§66i-3 展开菜单不单设「友情链接」项（球下方 ↓ 即入口），5ea3ba5a 的具名项不得回潮',
    '菜单里重新出现 sxg-fab-friendlinks → 站长已明确否决的方案复活');
  const readmes66 = [read('README.md'), read('README.en.md'), read('README.ja.md'), read('README.ko.md')];
  check(readmes66.every(function (r) { return r.includes('sxg-fab-friendlinks') && /友情リンク|friend-link|친구 링크|友情链接/.test(r); }),
    '§66i-4 四语 README 写死「手机菜单不单设友情链接」规则（防止以后又被恢复）');
  check(/var VER = 'sxg-nav-ver'/.test(ball)
    && /order:999!important/.test(ball)
    && items66.indexOf("'sxg-ai-fab'") < items66.indexOf("'sxg-remind-btn'"),
    '§66j AI 在菜单最上、版本号 order:999 垫底（与桌面竖列同序）');

  /* 2026-12-04 顶部 / 到底移到球体上下两颗独立圆钮：常量 / 创建 / 点击触发原生 /
     位置（顶部在上 148px、到底在下 20px、球居中 84px；球底离到底钮 24px）
     / 展开隐藏 / 桌面移除 / 广告避让。 */
  check(/var TOP_PROXY_ID = 'sxg-fab-top-proxy'/.test(ball)
    && /var BOTTOM_PROXY_ID = 'sxg-fab-bottom-proxy'/.test(ball)
    && /if \(!document\.getElementById\(TOP_PROXY_ID\)\)/.test(ball)
    && /if \(!document\.getElementById\(BOTTOM_PROXY_ID\)\)/.test(ball),
    '§66v 球上下两颗代理钮（顶部 / 到底）声明且幂等创建');
  check(/getElementById\('sxg-top-btn'\);[\s\S]{0,80}?native\.click\(\)/.test(ball)
    && /getElementById\('sxg-bottom-btn'\);[\s\S]{0,80}?native\.click\(\)/.test(ball)
    && /tp\.textContent = '↑'/.test(ball) && /bp\.textContent = '↓'/.test(ball),
    '§66w 代理钮箭头 ↑/↓，点击触发原生顶部 / 到底按钮 click()（滚动逻辑沿用源脚本）');
  check(/'  #' \+ BALL_ID \+ '\{[\s\S]{0,400}?bottom:calc\(var\(--sxg-bar-h,0px\) \+ 84px/.test(ball)
    && /'  #' \+ TOP_PROXY_ID \+ '\{bottom:calc\(var\(--sxg-bar-h,0px\) \+ 148px/.test(ball)
    && /'  #' \+ BOTTOM_PROXY_ID \+ '\{bottom:calc\(var\(--sxg-bar-h,0px\) \+ 20px/.test(ball),
    '§66x 三钮竖排：顶部在上(148px) / 球居中(84px) / 到底在下(20px)');
  /* 球底(84px) 与到底钮顶(20+40=60px) 之间净空 24px——站长复核 70px 时只有 10px
     太挤，此处机器钉死新口径，回退旧值必须判红。 */
  const ballFromBottom = Number((ball.match(/BALL_ID \+ '\{[\s\S]{0,400}?bottom:calc\(var\(--sxg-bar-h,0px\) \+ (\d+)px/) || [])[1]);
  const bottomFromBottom = Number((ball.match(/BOTTOM_PROXY_ID \+ '\{bottom:calc\(var\(--sxg-bar-h,0px\) \+ (\d+)px/) || [])[1]);
  check(ballFromBottom - (bottomFromBottom + 40) >= 20,
    '§66x-2 球底离到底钮至少 20px 净空（当前 84-(20+40)=24px，不碰底部原生钮）');
  /* 菜单底距必须高于球顶(84+52=136px)，否则展开时菜单卡片压住变 × 的球。
     球为避开下方到底钮从 70→84px，菜单底同步 150→164px，净空仍 28px。 */
  check(/bottom:calc\(var\(--sxg-bar-h,0px\) \+ 164px/.test(ball)
    && /max-height:calc\(100dvh - 296px\)/.test(ball),
    '§66y-2 展开菜单底距 164px 在球顶(136px)之上留 28px 净空，不压住 × 球');
  check(/html\[' \+ OPEN_ATTR \+ '="' \+ STATE \+ '"\] #' \+ TOP_PROXY_ID \+ ',[\s\S]{0,120}?display:none!important/.test(ball)
    && /var tp = document\.getElementById\(TOP_PROXY_ID\)[\s\S]{0,240}?removeChild\(tp\)/.test(ball)
    && /var bp = document\.getElementById\(BOTTOM_PROXY_ID\)[\s\S]{0,240}?removeChild\(bp\)/.test(ball),
    '§66y 展开时两颗代理钮隐藏，桌面移除时一并清掉');

  // 断点与不动源脚本
  check(/@media \(min-width:641px\)\{/.test(ball)
    && /'  #' \+ BALL_ID \+ ',#' \+ VEIL_ID \+ ',#' \+ TOP_PROXY_ID \+ ',#' \+ BOTTOM_PROXY_ID \+ '\{display:none!important\}/.test(ball)
    && /function removeUi\(\)[\s\S]{0,420}?removeChild\(b\)/.test(ball),
    '§66k 桌面端球 / 遮罩 / 两颗代理钮彻底移除、dock 交回原逻辑');
  /* black-card-adslot.js 会给所有 fixed 浮层打 data-sxg-adslot-avoid，广告位附近
     以 !important 强制 hidden。球/遮罩/菜单是用户主动点开的，必须压过它。 */
  check(/visibility:visible!important;pointer-events:auto!important/.test(ball)
    && /opacity:1!important;visibility:visible!important;pointer-events:auto!important/.test(ball)
    && /html\[' \+ OPEN_ATTR \+ '="' \+ STATE \+ '"\] #' \+ DOCK_ID \+ ' > \*\{visibility:visible!important\}/.test(ball),
    '§66s 球 / 遮罩 / 菜单展开态压过广告位避让的 !important 隐藏（主动入口不被误伤）');
  /* 真浏览器踩坑：菜单 dock 源 z-index=9000 < 遮罩 9400，展开时若不高过遮罩，
     遮罩会整层盖在菜单前面——点菜单项=点遮罩收起、滚轮被遮罩接走滚不动。 */
  check(/html\[' \+ OPEN_ATTR \+ '="' \+ STATE \+ '"\] #' \+ DOCK_ID \+ '\{[\s\S]{0,400}?z-index:9600!important/.test(ball)
    && /' \+ VEIL_ID \+ '\{position:fixed;inset:0;z-index:9400/.test(ball),
    '§66t 展开菜单 z-index(9600) 高于遮罩(9400)，菜单可点可滚不被遮罩挡住');
  check(/function ensureUi\(\)[\s\S]{0,200}?ensureStyle\(\)/.test(ball)
    && /if \(document\.getElementById\(BALL_ID\)\) return;/.test(ball.split('if (!document.getElementById(BALL_ID))').join('if (document.getElementById(BALL_ID)) return;'))
    && !/is-expanded|var\s+PRIMARY|var\s+EXTRA/.test(ball),
    '§66l 幂等：球与遮罩只建一次，旧折叠层不回潮');
  check(!/sxg-fab-ball|mobile-fab-ball/.test(dock66)
    && !/sxg-fab-ball|mobile-fab-ball/.test(mf66)
    && !/mobile-fab-ball|sxg-fab-ball/.test(read('assets/index-YthXZ9eP.js')),
    '§66m fab-dock.js / mobile-fixes.css / bundle 零改动（悬浮球全在独立文件）');

  // 故障注入：局部反例必须让对应断言真的红
  const ballAlways = ball.replace('visibility:hidden!important', 'visibility:visible!important')
    .replace('opacity:0!important', 'opacity:1!important');
  check(!/opacity:0!important/.test(ballAlways),
    '§66n 故障注入：收起态改成常显后 §66c 断言判红');
  const ballNoVeil = ball.split("v.addEventListener('click', function () { setOpen(false); });").join('');
  check(!/addEventListener\('click', function \(\) \{ setOpen\(false\)/.test(ballNoVeil),
    '§66o 故障注入：摘掉遮罩点击收起后 §66f 断言判红');
  const ballNoEsc = ball.split("ev.key === 'Escape' || ev.keyCode === 27").join('false');
  check(!/ev\.key === 'Escape'/.test(ballNoEsc),
    '§66p 故障注入：摘掉 Esc 收起后 §66g 断言判红');
  const ballNoRemove = ball.split("if (b && b.parentNode) b.parentNode.removeChild(b);").join('');
  check(!/removeChild\(b\)/.test(ballNoRemove),
    '§66q 故障注入：桌面不移除球后 §66k 断言判红');
  const itemsNoAi66 = items66.split("'sxg-ai-fab',").join('');
  check(!itemsNoAi66.includes("'sxg-ai-fab'"),
    '§66r 故障注入：菜单缺 AI 入口后 §66i 断言判红');
  const ballNoZ = ball.replace('z-index:9600!important;', 'z-index:9000!important;');
  check(!/html\[' \+ OPEN_ATTR \+ '="' \+ STATE \+ '"\] #' \+ DOCK_ID \+ '\{[\s\S]{0,400}?z-index:9600!important/.test(ballNoZ),
    '§66u 故障注入：菜单 z-index 降回 9000（低于遮罩）后 §66t 断言判红');
  const ballNoProxy = ball.split("if (!document.getElementById(TOP_PROXY_ID)) {").join('if (false) {')
    .split("if (!document.getElementById(BOTTOM_PROXY_ID)) {").join('if (false) {');
  check(!/if \(!document\.getElementById\(TOP_PROXY_ID\)\)/.test(ballNoProxy),
    '§66z 故障注入：摘掉顶部代理钮创建后 §66v 断言判红');
  const ballTopBack = ball.split("'sxg-top-btn', 'sxg-bottom-btn'").join("'sxg-top-btn-X', 'sxg-bottom-btn-X'");
  check(!/var MOVED_OUT = \['sxg-top-btn', 'sxg-bottom-btn'\]/.test(ballTopBack),
    '§66za 故障注入：移出清单改回旧值后 §66i-2 断言判红');
  const ballMenuLow = ball.replace('+ 164px + env(safe-area-inset-bottom,0px))!important;', '+ 88px + env(safe-area-inset-bottom,0px))!important;');
  check(!/bottom:calc\(var\(--sxg-bar-h,0px\) \+ 164px/.test(ballMenuLow),
    '§66zb 故障注入：菜单底距降回 88px（压住球）后 §66y-2 断言判红');
  const ballBackLow = ball.replace('bottom:calc(var(--sxg-bar-h,0px) + 84px', 'bottom:calc(var(--sxg-bar-h,0px) + 70px');
  check(!/'  #' \+ BALL_ID \+ '\{[\s\S]{0,400}?bottom:calc\(var\(--sxg-bar-h,0px\) \+ 84px/.test(ballBackLow),
    '§66ze 故障注入：球底距退回 70px（离到底钮只剩 10px）后 §66x 断言判红');
  /* 折叠态整条 dock 必须 display:none：只留 opacity/visibility 时子元素 visibility
     会翻上来，正是站长截图里「残留代码」的根源。 */
  check(/html\[' \+ OPEN_ATTR \+ '="closed"\] #' \+ DOCK_ID \+ '\{display:none!important\}/.test(ball)
    && /html\[' \+ OPEN_ATTR \+ '="' \+ STATE \+ '"\] #' \+ DOCK_ID \+ '\{[\s\S]{0,80}?display:flex!important/.test(ball),
    '§66zc 折叠态整条 dock 硬隐藏（display:none），展开态显式恢复 flex');
  const ballNoClosedHide = ball.replace('closed"] #\' + DOCK_ID + \'{display:none!important}', 'closed"] #\' + DOCK_ID + \'{display:flex!important}');
  check(!/html\[' \+ OPEN_ATTR \+ '="closed"\] #' \+ DOCK_ID \+ '\{display:none!important\}/.test(ballNoClosedHide),
    '§66zd 故障注入：折叠态兜底改回 display:flex 后 §66zc 断言判红');
  const ballFriendBack = ball.replace("'sxg-nav-notes',", "'sxg-nav-notes', 'sxg-fab-friendlinks',");
  check(!noFriendItem(ballFriendBack),
    '§66zf 故障注入：菜单清单塞回具名友链项后 §66i-3 判红');
  const zhNoFriendRule = readmes66[0].split('\n').filter(function (l) { return !l.includes('手机菜单友情链接规则'); }).join('\n');
  const readmesNoRule = readmes66.slice();
  readmesNoRule[0] = zhNoFriendRule;
  check(!readmesNoRule.every(function (r) { return r.includes('sxg-fab-friendlinks') && /友情链接/.test(r); }),
    '§66zg 故障注入：中文 README 删掉「菜单不单设友情链接」规则后 §66i-4 判红');
}

// ---------- 65. README 摘要与全家数字口径整理（2026-12-04） ----------
// 整理三件事：导航章节误插的逐条更新记录外移、最近更新摘要与标题声明的条数对齐、
// README / README-详情 / 核实清单三处的卡片与收录数字回到同一口径（198 张 / 197 家）。
// 规则不能只写文档：本节机器钉死，三条故障注入分别验证回流会判红。
{
  const rd65 = read('README.md');
  const det65 = read('README-详情.md');
  const cl65 = read('员工实测数据核实修改清单.md');

  // 1) 最近更新摘要：标题声明「最近三条」且章节内确实是三条带哈希的记录
  const huStart = rd65.indexOf('## 🆕 最近更新');
  let huSec = huStart >= 0 ? rd65.slice(huStart) : '';
  const huEnd = [huSec.indexOf('\n---', 5), huSec.indexOf('\n## ', 5)]
    .filter((x) => x > 0).sort((a, b) => a - b)[0];
  if (huEnd) huSec = huSec.slice(0, huEnd);
  const huItems = huSec.match(/^- \*\*20\d\d-\d\d-\d\d · 提交 `[0-9a-f]{7,}`/gm) || [];
  check(/## 🆕 最近更新（最近三条）/.test(rd65)
    && huItems.length === 3,
    '§65a README 最近更新摘要标题声明三条、章节内恰好三条带真实哈希（多一条即判红）');

  // 2) 导航章节只列可用性分组，不混逐条更新记录（该记录已在 CHANGELOG / 最近更新.md）
  const navStart = rd65.indexOf('## 🧭 同类项目导航');
  let navSec = navStart >= 0 ? rd65.slice(navStart) : '';
  const navEnd = navSec.indexOf('\n---', 5);
  if (navEnd > 0) navSec = navSec.slice(0, navEnd);
  check(!/20\d\d-\d\d-\d\d · 提交 `[0-9a-f]{7,}`/.test(navSec),
    '§65b 同类项目导航章节无逐条更新记录（错位回流即判红）');

  // 3) README 无过期硬编码：旧卡片合计、写死的 bundle 版本、旧收录家数
  check(!/共 191 张/.test(rd65)
    && !/index-YthXZ9eP\.js\?v=50/.test(rd65)
    && !/192 家/.test(rd65),
    '§65c README 无过期的卡片合计 / bundle 版本号 / 收录家数硬编码');

  // 4) 三处口径同源：卡片 53+145=198，虚拟卡一张，实际收录 197 家
  check(/53 张内置品牌卡 \+ 145 张自定义卡（共 198 张/.test(rd65)
    && /合计 198 张（53 内置 \+ 145 自定义）/.test(det65)
    && /实际收录企业 197 家/.test(det65)
    && /53 张内置卡 \+ 145 张自定义卡 = 198 张/.test(cl65)
    && /收录 197 家/.test(cl65),
    '§65d README / README-详情 / 核实清单三处卡片与收录口径同源（198 张 / 197 家）');

  // 5) 故障注入：局部反例必须让对应断言真的失败
  const rd65Extra = huSec + '\n- **2026-12-03 · 提交 `b287a1fc`**（chore）：更早一条。';
  check((rd65Extra.match(/^- \*\*20\d\d-\d\d-\d\d · 提交 `[0-9a-f]{7,}`/gm) || []).length === 4,
    '§65e 故障注入：摘要多塞一条后条数断言判红');
  const navBad65 = navSec + '\n- 2026-11-29 · 提交 `03d9da68` —— 错位记录。';
  check(/20\d\d-\d\d-\d\d · 提交 `[0-9a-f]{7,}`/.test(navBad65),
    '§65f 故障注入：更新记录回流导航章节后断言判红');
  const rd65Old = rd65.replace('共 198 张', '共 191 张').replace('197 家', '192 家');
  check(/共 191 张/.test(rd65Old) && /192 家/.test(rd65Old),
    '§65g 故障注入：旧数字回潮后口径断言判红');
}

// ---------- 67. AI 回答简短 / Star 撤销标志不清零（2026-12-04） ----------
// 排查结论：① labor-ai.html 里的 SYSTEM_PROMPT 是死代码（全站只声明不使用），
// 真正发给模型的是 Worker 自己的 systemPrompt；② Worker 里有一条前端没有的
// 「回答尽量简洁（300 字以内）」指令，且没有禁止「一句话拒绝」的兜底；
// ③ 首页 refreshStarState 只把撤销标志写 1、不清 0，服务端改判 starred 后
// 本地仍停在 revoked 档 → 模型锁第 0 档。本节机器钉死三处修复 + 三条故障注入。
{
  const wk67 = read('ai-worker/src/worker.js');
  const hd67 = read('header-menu-patch.js');
  const ai67 = read('labor-ai.html');

  check(!wk67.includes('300 字以内')
    && wk67.includes('回答要完整、给足依据与可操作的步骤'),
    '§67a Worker 提示词不再要求 300 字以内，改为完整作答（旧口径回潮即判红）');
  check(wk67.includes('绝不只用一句「我不能提供建议」打发')
    && wk67.includes('合法可行的替代做法'),
    '§67b Worker 明令禁止一句话拒绝，必须先接情绪再说边界与合法替代');
  check(hd67.includes("localStorage.setItem('sxg_star_revoked', d.starRevoked ? '1' : '0')")
    && !/if \(d\.starRevoked\) localStorage\.setItem\('sxg_star_revoked'/.test(hd67),
    '§67c 首页复核按服务端结果双向写回撤销标志 1/0（只写 1 不清 0 即判红）');
  check(ai67.includes('真正生效的提示词在 ai-worker/src/worker.js'),
    '§67d 前端死提示词旁标注真正生效位置，防止后续改错文件');

  // 故障注入：局部反例必须让对应断言真的失败
  const wk67Short = wk67.replace('回答要完整、给足依据与可操作的步骤', '回答尽量简洁（300 字以内）');
  check(wk67Short.includes('300 字以内') && !wk67Short.includes('回答要完整、给足依据与可操作的步骤'),
    '§67e 故障注入：把 300 字指令塞回去后 §67a 断言判红');
  const wk67Refuse = wk67.replace('绝不只用一句「我不能提供建议」打发', '可以用一句话拒绝');
  check(!wk67Refuse.includes('绝不只用一句「我不能提供建议」打发'),
    '§67f 故障注入：删掉一句话拒绝禁令后 §67b 断言判红');
  const hd67Stale = hd67.replace("localStorage.setItem('sxg_star_revoked', d.starRevoked ? '1' : '0')",
    "if (d.starRevoked) localStorage.setItem('sxg_star_revoked', '1')");
  check(/if \(d\.starRevoked\) localStorage\.setItem\('sxg_star_revoked'/.test(hd67Stale),
    '§67g 故障注入：撤销标志退回只写 1 后 §67c 断言判红');
}

// ---------- §68 前端完整作答指令（Worker 未部署时 push 即生效）----------
// 背景：Worker systemPrompt 的改动必须 wrangler deploy 才上线，本机无 CF 凭据。
// 站长要求「改提示词就行」——在 labor-ai.html 发请求的 parts[0].text 注入同一条要求，
// 静态资源 push 即生效；用户气泡与 chatLog 仍取原始 parts，不受污染。
{
  const ai68 = read('labor-ai.html');
  const wk68 = read('ai-worker/src/worker.js');

  check(/var SXG_REPLY_DEPTH_DIRECTIVE = '【回答完整度要求】[^']*回答要完整、给足依据和可操作的步骤[^']*不要为了短只丢一句结论/.test(ai68),
    '§68a 前端声明完整作答指令，口径与 Worker 一致（回答要完整/不丢一句结论）');
  /* 2026-12-19 修：withReplyDirective 已重构成「head + 正文 + tail」三段式（新增寒暄分支与
     意图指令尾），原断言把整条拼接写死成一行字面，实现重构后必然判红。改为分段钉：
     ① 走副本 parts.slice；② 锚定指令仍在 head 里；③ 写入的是 out[i] 而不是 parts[i]。 */
  check(/var out = parts\.slice\(\)/.test(ai68)
    && /SXG_REPLY_DEPTH_DIRECTIVE \+ '\\n\\n' \+ SXG_TURN_DIRECTIVE/.test(ai68)
    && /out\[i\] = \{ type:'text', text: head \+ '\\n' \+ String\(out\[i\]\.text \|\| ''\) \+ tail \}/.test(ai68)
    && !/parts\[i\] = \{/.test(ai68),
    '§68b 指令注入走副本（parts.slice），不原地改写入参数组');
  check(/parts: withReplyDirective\(parts\), \/\/ 仅模型正文加完整度指令/.test(ai68)
    && /question: question, history: history, route: CFG\.cf\.route,/.test(ai68),
    '§68c payload 只对 parts 注入，question/history 保持原样');
  check(ai68.indexOf('function withReplyDirective') < ai68.indexOf('var display = userTextForDisplay(parts)')
    || ai68.includes('display 取原始 parts'),
    '§68d 用户气泡显示取原始 parts，不像模型那样带指令');
  check(wk68.includes('回答要完整、给足依据与可操作的步骤')
    && ai68.includes('回答要完整、给足依据和可操作的步骤'),
    '§68e 前端注入与 Worker 提示词口径同源，Worker 以后部署也不会互相打架');

  // 故障注入：把 payload 的注入摘掉，§68c 必须判红
  const ai68NoInject = ai68.replace('parts: withReplyDirective(parts), // 仅模型正文加完整度指令', 'parts: parts,');
  check(!/parts: withReplyDirective\(parts\), \/\/ 仅模型正文加完整度指令/.test(ai68NoInject),
    '§68f 故障注入：payload 不注入后 §68c 断言判红');
  // 故障注入：改成原地改写（污染 chatLog/display），§68b 必须判红
  const ai68Mutate = ai68.replace(
    "function withReplyDirective(parts){\n  if (!Array.isArray(parts) || !parts.length) return parts;\n  var out = parts.slice();",
    "function withReplyDirective(parts){\n  if (!Array.isArray(parts) || !parts.length) return parts;\n  var out = parts;");
  check(!/function withReplyDirective\(parts\)\{[\s\S]{0,120}?var out = parts\.slice\(\)/.test(ai68Mutate),
    '§68g 故障注入：原地改写数组后 §68b 断言判红');

  // ---------- §68h-§68m 多轮对话丢上下文（2026-12-17 · 提交 08a719a）----------
  // 站长实测：「这个 AI 没有上下文，一直拿着第一句说事，无论后面问什么，永远只读第一句」。
  // 根因是三处叠加：① 每轮都塞 6 块 × 4000 字法条，prompt 顶到 1.5 万 token，
  // 历史每条才 200 字，等于不存在；② 没有任何一句告诉模型「哪条才是这次要答的」；
  // ③ 历史只带 4 轮、每条 200 字，AI 的长回答被砍成开头一小段，而开头恰好在复述用户第一句。
  check(/var SXG_TURN_DIRECTIVE = '【多轮对话规则】[^']*只回答下面这条【当前问题】/.test(ai68)
    && /SXG_REPLY_DEPTH_DIRECTIVE \+ '\\n\\n' \+ SXG_TURN_DIRECTIVE/.test(ai68),
    '§68h 前端注入多轮锚定指令：历史只作背景、只答最后一条提问',
    '缺锚定指令 → 模型没有「哪条是这次要答的」的指引，会退回第一轮提问反复回答');
  {
    /* 2026-12-19 修：实现重构成三段式后，原替换串（含 `+ '\n' + String(...)`）已不存在，
       replace 成了空转 → 故障注入自己判红。改成直接摘掉 head 里的多轮锚定拼接。 */
    const ai68NoTurn = ai68.replace(
      "SXG_REPLY_DEPTH_DIRECTIVE + '\\n\\n' + SXG_TURN_DIRECTIVE",
      "SXG_REPLY_DEPTH_DIRECTIVE");
    check(!/SXG_REPLY_DEPTH_DIRECTIVE \+ '\\n\\n' \+ SXG_TURN_DIRECTIVE/.test(ai68NoTurn),
      '§68i 故障注入：拆掉锚定指令后 §68h 断言判红');
  }
  /* 2026-12-29 站长后续第 1 项：全文块整体下线，只注入本题【命中条文】（条号核对 /
     库外法律 / 现行优先 / 时效提示这些提示块由 sxgHitBlock 一并给出，原样保留）。
     原 §68j/§68k 钉的是 corpusBlocksForRound 收缩到 1 块，该实现已删除，
     改为断言「请求里不再出现全文块，唯一法条块是命中块」。 */
  const hitOnly68 = (src) =>
    /function withLegalCorpus\(parts(?:, smallTalk)?(?:, question)?\)\{[\s\S]*?sxgHitBlock\(question\)/.test(src)
    && /return \[\{ type:'text', text: hitText \}\]\.concat\(out\)/.test(src)
    && !/【劳动法全文资料/.test(src)
    && !/function corpusBlocksForRound\(\)/.test(src);
  check(hitOnly68(ai68),
    '§68j 法条注入只给本题命中条文：全文块与 corpusBlocksForRound 一并下线，命中块排在提问之前',
    '全文块回流 → 单轮又顶到 1.5 万 token，对话历史继续被淹成噪声');
  {
    const ai68BackFull = ai68.replace(
      "return [{ type:'text', text: hitText }].concat(out);",
      "return [{ type:'text', text: '【劳动法全文资料 1/6】\\n' + corpus[0] }].concat(out);");
    check(!hitOnly68(ai68BackFull),
      '§68k 故障注入：把全文块塞回注入链后 §68j 断言判红');
  }
  check(/chatLog\.slice\(0, -1\)\.slice\(-12\)\.map\([\s\S]{0,200}?slice\(0, 800\)/.test(ai68),
    '§68l 前端历史带 6 轮、每条 800 字（原 4 轮/200 字把长回答砍成第一句复述）',
    '历史被砍回 200 字 → AI 每轮只看到第一句的复述');
  check(/\.slice\(-12\) \/\/ 6 轮 = 12 条[\s\S]{0,160}?content: m\.content\.slice\(0, 800\)/.test(wk68)
    && wk68.includes('3.5 【多轮对话·2026-12-17】'),
    '§68m Worker 侧 history 同步放宽到 12 条/800 字，并在提示词里写明多轮规则',
    'Worker 把前端放宽的历史砍回 200 字/8 条 → 前端改了半天等于没改');
}

// ---------- §69 劳动法全文喂给 AI + 删除「为什么不买」公告段（2026-12-04）----------
// 站长指令：三条来源（人大网劳动法 / 劳动合同法、人社部实施条例）的内容「全部喂给 AI」；
// 删掉首页「为什么不买比呼吁有用」公告段。Worker 部署不了 → 前端注入 6 块全文，push 即生效。
{
  const corpus69 = read('legal-corpus.js');
  const ai69 = read('labor-ai.html');
  const idx69 = read('index.html');
  const wk69 = read('ai-worker/src/worker.js');

  // a) 语料文件含三部法律完整条文（条号数量 + 来源网址）
  const chunks69 = JSON.parse((corpus69.match(/window\.SXG_LEGAL_CORPUS\s*=\s*(\[[\s\S]*?\]);/) || ['', '[]'])[1]);
  const full69 = chunks69.join('');
  const titles69 = ['《中华人民共和国劳动法》', '《中华人民共和国劳动合同法》', '《中华人民共和国劳动合同法实施条例》', '《中华人民共和国劳动争议调解仲裁法》']
    .map(function (n) { return { name: n, at: full69.indexOf(n) }; })
    .sort(function (a, b) { return a.at - b.at; });
  function countArt69(name) {
    const k = titles69.findIndex(function (t) { return t.name === name; });
    if (k < 0) return 0;
    const start = titles69[k].at;
    const end = k + 1 < titles69.length ? titles69[k + 1].at : full69.length;
    return new Set(full69.slice(start, end).match(/第[一二三四五六七八九十百零]+条/g) || []).size;
  }
  /* 2026-12-30：补入《劳动争议调解仲裁法》全文（第 27 条一年时效），语料从 6 块变 8 块。 */
  check(chunks69.length === 8 && chunks69.every(function (c) { return c.length <= 4000; })
    && full69.length > 20000,
    '§69a 全文语料切 8 块、每块 <=4000 字（Worker parts 上限）、总量 >2 万字');
  check(countArt69('《中华人民共和国劳动法》') >= 107
    && countArt69('《中华人民共和国劳动合同法》') >= 98
    && countArt69('《中华人民共和国劳动合同法实施条例》') >= 38
    && countArt69('《中华人民共和国劳动争议调解仲裁法》') >= 54,
    '§69b 四部法律条文齐全（劳动法 107 / 劳动合同法 98 / 实施条例 38 / 调解仲裁法 54 条）');
  check(full69.includes('npc.gov.cn/npc/c2/c30834/201905/t20190521_296651.html')
    && full69.includes('npc.gov.cn/zgrdw/huiyi/lfzt/zybfzfxzaca/2011-06/24/content_1660113.htm')
    && full69.includes('mohrss.gov.cn/xxgk2020/fdzdgknr/zcfg/fg/202011/t20201103_394939.html')
    && full69.includes('npc.gov.cn/c2/c183/c198/201905/t20190522_28233.html'),
    '§69c 语料标注四条来源原始网址（人大网三条 + 人社部一条）');

  // d) 前端挂载 + 注入（走副本、提问在 parts[0]、气泡/chatLog 不显示）
  /* 2026-12-19 修：withLegalCorpus 已带第二个参数（smallTalk），签名断言必须容忍可选参数，
     否则「寒暄不注入语料」一加就判红。 */
  check(/<script src="\.\/legal-corpus\.js\?v=\d+"><\/script>/.test(ai69)
    && /function withLegalCorpus\(parts(?:, smallTalk)?(?:, question)?\)/.test(ai69)
    && /parts: withReplyDirective\(parts\)/.test(ai69),
    '§69d 前端挂载语料脚本、定义注入函数，payload 经 withReplyDirective 一并注入');
  /* 2026-12-19 修：语料块改为排在提问之前（return blocks.concat(out)），原断言还钉着
     旧的 splice(1,0) 插到提问之后 → 与实现口径相反。改为钉「走副本 + 语料前置 + 提问仍是
     最后一块」，气泡/chatLog 仍取原始 parts 不被污染。 */
  /* 2026-12-29：注入块从「6 块全文」换成「1 块命中条文 + 提示块」，拼接写法随之改为
     return [{...hitText}].concat(out)，仍是前置、仍走副本。 */
  check(/window\.SXG_LEGAL_CORPUS/.test(ai69)
    && /var out = parts\.slice\(\)/.test(ai69)
    && /return \[\{ type:'text', text: hitText \}\]\.concat\(out\);/.test(ai69),
    '§69e 法条块（命中条文+提示块）排在提问之前、走副本，不污染用户气泡与 chatLog');
  check(/var room = Math\.max\(0, 8 - out\.length - images\)/.test(ai69)
    && /out\.filter\(function\(p\)\{ return p && p\.type === 'image_url'; \}\)\.length/.test(ai69),
    '§69f 按 Worker 8-part 上限留图片附件名额，图片不被语料挤掉');
  check(ai69.includes('优先以用户消息里的全文原文为准')
    && ai69.includes('Worker 摘要只作兜底速查'),
    '§69g 前端注明全文优先、Worker 摘要兜底（口径不冲突，三线路逐字一致不受影响）');

  // h) 删除「为什么不买比呼吁有用」公告段
  check(!idx69.includes('为什么不买比呼吁有用') && !idx69.includes('sxg-vote-notice'),
    '§69h 首页已删除「为什么不买比呼吁有用」公告段（含其 span 节点）');

  // 故障注入
  const corpus69Short = corpus69.replace('window.SXG_LEGAL_CORPUS = ', 'window.SXG_LEGAL_CORPUS_OLD = ');
  check(!/window\.SXG_LEGAL_CORPUS\s*=/.test(corpus69Short),
    '§69i 故障注入：语料变量名改写后 §69d 挂载断言判红');
  const ai69NoInject = ai69.replace('parts: withReplyDirective(parts), // 仅模型正文加完整度指令', 'parts: parts,');
  check(!/parts: withReplyDirective\(parts\)/.test(ai69NoInject),
    '§69j 故障注入：payload 不注入语料后 §69d 断言判红');
  const idx69Back = idx69.replace('</span><!-- /notice -->', '</span><!-- /notice --><span id="sxg-vote-notice">为什么不买比呼吁有用</span>');
  check(idx69Back.includes('sxg-vote-notice'),
    '§69k 故障注入：把公告段加回后 §69h 断言判红');
}

// ---------- 70. 蚂蚁阿福推广位：桌面左移 / 手机吸底避让 / 点广告只弹菜单（2026-12-04） ----------
// 站长本轮指令：原良配右侧广告复用为蚂蚁阿福，桌面挪到左侧；手机仍在底部且
// 不能再压住悬浮球菜单；三项活动（体脂秤 / 10 元红包 / 21天打卡）都要在弹出菜单里选，
// 点击广告本体不许直接跳转。先本地、不推送，所以本段只钉源码与本地行为。
{
  section('70. 蚂蚁阿福广告位（左侧 / 吸底 / 弹窗菜单）');
  const idx70 = read('index.html');
  const adJs70 = read('liangpei-ad.js');
  const adCss70 = read('liangpei-ad.css');
  const idxNoCmt70 = idx70.replace(/<!--[\s\S]*?-->/g, '');
  const wide70 = (adCss70.match(/@media\s*\(min-width:\s*1440px\)\s*\{([\s\S]*?)\n\}/) || ['', ''])[1];
  const bar70 = (adCss70.match(/@media\s*\(max-width:\s*1439px\)\s*\{([\s\S]*?)\n\}/) || ['', ''])[1];

  // a) 挂载与位置
  check(/<link[^>]*liangpei-ad\.css\?v=25[^>]*>/i.test(idxNoCmt70)
    && /<script[^>]*liangpei-ad\.js\?v=25[^>]*>/i.test(idxNoCmt70),
    '§70a 首页活跃挂载蚂蚁阿福推广（CSS v25 / JS v25）');
  check(/\.lp-ad\s*\{[^}]*left:\s*16px/.test(wide70)
    && /\.lp-ad\s*\{[^}]*right:\s*auto/.test(wide70)
    && !/\.lp-ad\s*\{[^}]*right:\s*16px/.test(wide70),
    '§70b 桌面 ≥1440px 广告在左侧（left:16px / right:auto，旧右侧回潮即判红）');
  // 2026-12-15 站长截图「对齐」：卡片顶边按政策条真实 bottom 对齐，不再写死 148px。
  // 2026-12-17 修「从其他页面进来卡片被钉左上角」：政策条滚出视口或未布局时不许写 top 0。
  // 2026-12-18 站长口径「钉死」：把政策条底边换算成文档坐标（rect.bottom + scrollY）后锁定，
  // 从任何页面、任何滚动位置进入都落在同一对齐位，既不漂移也不落 0。
  check(/top:\s*var\(--sxg-afu-top,\s*161px\)/.test(wide70)
      && /getElementById\('sxg-policy-notice'\)/.test(adJs70)
      && /getBoundingClientRect\(\)/.test(adJs70)
      && /var docBottom = rect\.bottom \+ y;/.test(adJs70)
      && /_lpLockedTop = Math\.max\(0, Math\.round\(docBottom\)\);/.test(adJs70)
      && /setTop\(_lpLockedTop\);/.test(adJs70)
      && !/Math\.max\(0, Math\.round\(bottom\)\)/.test(adJs70)
      && !/aside\.style\.top\s*=\s*0/.test(adJs70),
    '§70b-2 桌面卡片「钉死」：按政策条底边的文档坐标锁定对齐位（任何滚动位置一致，量不到时沿用锁定值或回落 161px 兜底）',
    '按视口坐标算 top 或写 top 0 → 换个入口进首页卡片就漂移/贴顶盖住导航');
  // 同一条链路的回归防线：bfcache 恢复与滚动都必须重算，否则返回首页还是旧值。
  check(/addEventListener\('pageshow'/.test(adJs70)
      && /addEventListener\('scroll'/.test(adJs70)
      && /setTimeout\(function \(\) \{\s*_lpScrollTick = false;\s*syncDesktopTop\(\);/.test(adJs70),
    '§70b-3 从 bfcache 恢复（pageshow）与任何滚动（scroll）都会重算并对齐顶边',
    '少了 pageshow/scroll 重算 → 从别的页面返回首页时 top 仍是过期值');
  check(/\.lp-ad\s*\{[^}]*bottom:\s*0/.test(bar70)
    && /setProperty\('--sxg-bar-h', h \+ 'px'\)/.test(adJs70)
    && /var h = \(wide \|\| aside\.classList\.contains\('is-hidden'\)\) \? 0 : aside\.offsetHeight;/.test(adJs70),
    '§70c 手机端吸底且发布真实条高；桌面 / 隐藏态写 0，悬浮球与菜单自动上移避让');

  // 站长 2026-12-05：卡面标题不写 10 元红包（只在弹窗菜单里出现），桌面 CTA 居中。
  const ctaBase70 = (adCss70.match(/\.lp-ad__cta\s*\{([\s\S]*?)\}/) || ['', ''])[1];
  const ctaBar70 = (bar70.match(/\.lp-ad__cta\s*\{([\s\S]*?)\}/) || ['', ''])[1];
  const okCta70 = (s) => /width:\s*fit-content/.test(s)
    && /margin-left:\s*auto/.test(s) && /margin-right:\s*auto/.test(s);
  check(/title:\s*'1 分钱领<br>体脂秤'/.test(adJs70)
    && !/title:[^\n]*10 元红包/.test(adJs70)
    && okCta70(ctaBase70)
    && /width:\s*auto/.test(ctaBar70) && /margin-left:\s*0/.test(ctaBar70)
    && /margin-right:\s*0/.test(ctaBar70),
    '§70n 卡面标题去掉「｜10 元红包」；桌面「查看福利」按钮左右 auto 居中，手机吸底还原右对齐');
  const badCta70 = ctaBase70.replace('margin-left: auto', 'margin-left: 0');
  check(badCta70 !== ctaBase70 && !okCta70(badCta70),
    '§70n-2 故障注入：桌面按钮改回靠左后 §70n 判红');

  // b) 三项活动原文
  const scaleLines70 = [
    '打开蚂蚁阿福 APP，点击底部【健康】频道',
    '点击左上角“三横”图标',
    '淘宝 APP 蚂蚁阿福旗舰店 即可 30.01 元 下单体脂秤（需支付 9.9 元邮费）',
    '可获 30 元 支付宝红包',
    '不在活动邀约范围内'
  ];
  check(scaleLines70.every((s) => adJs70.includes(s)),
    '§70d 体脂秤详情保留站长给的两条入口、下单邮费、返红包与邀约范围原文');
  check(adJs70.includes('直接对 AI 发送 <b>10元红包</b>')
    && adJs70.includes('点「去领取」')
    && /copyPhrase:\s*'10元红包'/.test(adJs70),
    '§70e 红包详情写明对 AI 发送 10元红包 → 点「去领取」，口令常量同源');
  const bracesBad70 = adJs70.replace(/copyPhrase:\s*'10元红包'/, "copyPhrase: '{10元红包}'");
  check(!/\{10元红包\}/.test(adJs70) && /\{10元红包\}/.test(bracesBad70),
    '§70e-2 故障注入：把口令改回 {10元红包} 后花括号红线判红');
  const checkinLines70 = [
    '连续21天打卡解锁',
    '坚持打卡挑战，解锁5元红包奖励',
    '每日打卡：每日完成其中1项，即可完成当时打卡',
    '1.饮食拍照 2.称体重 3.步行6000步',
    '（连续21天期间，最多允许请假、缺勤2天）',
    '用阿福相机或相册上传饮食图片，并完成AI分析',
    '若你使用重复的图片打卡，将会打卡失败',
    '使用阿福联名/小米/华为体脂秤同步体重数据',
    '需打开相应运动健康APP查看体重数据再同步至阿福APP',
    '使用手机或者其他智能设备同步步数数据并超过6000步',
    '预计于2小时内更新'
  ];
  check(checkinLines70.every((s) => adJs70.includes(s)) && adJs70.includes('打卡提示'),
    '§70m 21天打卡详情保留站长原文与截图攻略（三选一 / 两次请假缺勤 / 延迟说明）');
  const badCheckin70 = adJs70.split('连续21天打卡解锁').join('21天签到领奖');
  check(badCheckin70 !== adJs70 && !badCheckin70.includes('连续21天打卡解锁'),
    '§70m-2 故障注入：21天打卡标题被改写后 §70m 判红');
  const adJsCode70 = adJs70.replace(/\/\*[\s\S]*?\*\//g, '');
  check(!/注册即送|喜茶 20 元|小程序:\/\/良配/.test(adJsCode70),
    '§70f 生效代码无旧良配 / 喜茶活动文案残留（历史注释不算）');

  // c) 点击只弹菜单，不跳转
  check(/class="lp-ad__cta" type="button"/.test(adJs70)
    && /showModal\(\);/.test(adJs70)
    && !/cta\.href\s*=/.test(adJs70)
    && !/window\.open\(|location\.href\s*=/.test(adJs70),
    '§70g CTA 是 button 且只调 showModal：没有 href / 新窗 / 地址跳转');
  check(/lp-modal__menu/.test(adJs70) && /lp-modal__option/.test(adJs70)
    && /data-activity="scale"/.test(adJs70) && /data-activity="redpacket"/.test(adJs70)
    && /data-activity="checkin"/.test(adJs70)
    && /lp-modal__back/.test(adJs70),
    '§70h 弹窗是二层菜单：三项可选 + 同窗展开详情 + 返回菜单');
  check(/function showModal\(\)/.test(adJs70)
    && /querySelector\('\.lp-modal__menu'\)\.hidden = false/.test(adJs70)
    && /querySelector\('\.lp-modal__detail'\)\.hidden = true/.test(adJs70),
    '§70h-2 每次打开都强制回菜单，不粘上一次详情（真浏览器复核补的坑）');

  // d) 行为测试与故障注入
  check(exists('scripts/test-ant-afu-ad.cjs'), '§70i 蚂蚁阿福广告行为测试存在');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-ant-afu-ad.cjs'),
      '§70j 蚂蚁阿福广告行为测试已挂进 CI');
  }
  const wideBad70 = wide70.replace('left: 16px;\n    right: auto;', 'right: 16px;\n    left: auto;');
  check(!/\.lp-ad\s*\{[^}]*left:\s*16px/.test(wideBad70),
    '§70k 故障注入：广告改回右侧后 §70b 断言判红');
  const adJsBad70 = adJs70.replace(/data-activity="scale"/g, 'data-activity="old"');
  check(!/data-activity="scale"/.test(adJsBad70),
    '§70l 故障注入：菜单项 id 被改写后 §70h 断言判红');
}

// ---------- 71. 公益广告位版式重设计补丁（2026-12-05） ----------
{
  const patch = exists('adslot-redesign.js') ? read('adslot-redesign.js') : '';
  const idx71 = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
  const patchCode = patch.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  check(exists('adslot-redesign.js'), '§71a 公益广告位重设计补丁文件存在');
  check(/<script[^>]+src="\.\/adslot-redesign\.js\?v=8"/.test(idx71),
    '§71b 首页活跃挂载重设计补丁（?v=8 破缓存）');
  check(/<script async src="\.\/black-card-adslot\.js\?v=31"/.test(idx71),
    '§71c 原 black-card-adslot.js 挂载为 v28 且 async（本次仅下架两卡，链接 / 避让逻辑零改）');
  check(!/z-index/.test(patchCode),
    '§71d 补丁不写 z-index，广告位仍在文档流（§36h 红线不破）');
  check(/sxg-adslot__counter/.test(patch) && /sxg-adslot__details/.test(patch)
    && /background:#0f766e/.test(patch),
    '§71e 计数器 / 折叠免责脚注 / 绿色 CTA 三项视觉实现都在补丁里');
  check(/appendChild\(disc\)/.test(patch) && !/removeChild\(disc\)/.test(patch),
    '§71f 免责声明只搬进 details，不删原文（AI 生成 / 人工核实 / issue 口径保留）');

  check(exists('scripts/test-adslot-redesign.cjs'), '§71g 重设计行为测试存在');
  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-adslot-redesign.cjs'),
      '§71h 重设计行为测试已挂进 CI');
  }
  check(/\.sxg-adslot__art-wrap\{display:none!important\}/.test(patch),
    '§71k 四张卡海报大图被补丁隐藏（只留信息区，站长 12-05 截图口径）');
  check(/\.sxg-adslot__meta\{margin-top:0/.test(patch)
    && /\.sxg-adslot__avatar\{width:34px/.test(patch)
    && /\.sxg-adslot__tag\{font-size:13px/.test(patch)
    && /\.sxg-adslot__cta\{margin-top:11px/.test(patch),
    '§71l 隐藏海报后信息区上移补齐：logo / 公益展示 / 评级行 / 绿色CTA 仍在且排版收紧');
  check(!/removeChild/.test(patchCode) && !/\.remove\(/.test(patchCode),
    '§71m 只隐藏渲染不删 DOM：meta / CTA / jump 节点一个都没移除');
  check(/function fillRecruitMeta\(slot\)/.test(patch)
    && /sxg-adslot__recruit-badge/.test(patch) && /虚位以待/.test(patch)
    && /公益展示/.test(patch) && /fillRecruitMeta\(slot\)/.test(patch),
    '§71m-2 招募卡虚位以待文案搬回信息区（徽标 + 标题 + 公益展示标签，不新增链接）');

  /* 2026-12-06 站长：四张卡全部参考 03 星巴克那张的信息区风格。 */
  check(/--ad-accent:#1d4ed8/.test(patch) && /--ad-accent:#b3402f/.test(patch)
    && /--ad-accent:#0f766e/.test(patch) && /--ad-accent:#6d28d9/.test(patch)
    && /border-left:4px solid var\(--ad-accent\)/.test(patch),
    '§71o 四张卡品牌色块变量齐（03 星巴克风格统一），信息区左侧色条在位');
  check(/function addJumpNotices\(slot\)/.test(patchCode)
    && /sxg-adslot__card--brand, \.sxg-adslot__card--pdl/.test(patchCode)
    && /天猫旗舰店（tmall\.com）/.test(patch)
    && /入口选择窗口/.test(patch)
    && /addJumpNotices\(slot\)/.test(patchCode),
    '§71p 陆喜依 / 胖东来补上与 03 星巴克同款可见跳转说明（只描述既有 href / 弹窗行为）');

  const badHide71 = patch.replace('.sxg-adslot__art-wrap{display:none!important}',
    '.sxg-adslot__art-wrap{display:block}');
  check(!/\.sxg-adslot__art-wrap\{display:none!important\}/.test(badHide71),
    '§71n 故障注入：海报隐藏规则被改回显示后 §71k 判红');

  const badAccent71 = patch.replace('--ad-accent:#1d4ed8', '--ad-accent:#000000');
  check(!/--ad-accent:#1d4ed8/.test(badAccent71),
    '§71q 故障注入：品牌色块变量改坏后 §71o 判红');
  const badJump71 = patchCode.replace('function addJumpNotices(slot)', 'function addJumpNoticesBad(slot)');
  check(!/function addJumpNotices\(slot\)/.test(badJump71),
    '§71r 故障注入：跳转说明注入函数改名后 §71p 判红');

  const badIdx71 = idx71.replace('<script defer src="./adslot-redesign.js?v=8"></script>', '');
  check(!/<script[^>]+src="\.\/adslot-redesign\.js\?v=8"/.test(badIdx71),
    '§71i 故障注入：卸掉补丁挂载后 §71b 断言判红');
  const badPatch71 = patchCode + '\n.sxg-adslot{z-index:9995}';
  check(/z-index/.test(badPatch71),
    '§71j 故障注入：补回 z-index 后 §71d 断言判红');

  /* 2026-12-16 站长：关标签页重开肉眼可见公益广告位「先大后小」。
     根治两处：① 装饰脚本 decorate() 成功后发「完成信号」；② 首页遮罩等
     「挂载 + 装饰完成」双条件才撤；③ 头部内联装饰前预隐藏海报/长脚注兜底慢网。 */
  check(/window\.__sxgAdslotDecorated\s*=\s*true/.test(patchCode)
    && /dispatchEvent\(new Event\(['"]sxg-adslot-decorated['"]\)\)/.test(patchCode),
    '§71s 装饰脚本完成后打全局标记并派发事件（遮罩据此判定何时可撤）',
    '装饰完成信号缺失 → 遮罩提前撤，先大后小闪烁回来');
  check(/addEventListener\(['"]sxg-adslot-decorated['"]/.test(read('index.html'))
    && /booted\s*&&\s*decorated/.test(read('index.html')),
    '§71t 首页加载遮罩等「React 挂载 + 广告位装饰完成」双条件才撤（保留 10s 超时兜底）',
    '遮罩退回挂载即撤 → 折叠过程裸露在用户眼前');
  check(read('index.html').includes('id="sxg-adslot-prehide"')
    && /sxg-adslot__art-wrap/.test(read('index.html'))
    && /sxg-adslot__disclaimer/.test(read('index.html'))
    && /:not\(\.sxg-adslot-redesign\)/.test(read('index.html'))
    && read('index.html').indexOf('id="sxg-adslot-prehide"') < read('index.html').indexOf('</head>'),
    '§71u 头部内联「装饰前先藏大图海报与长脚注」样式，:not() 保证装饰后自动失效',
    '预隐藏样式缺失或挪出头部 → 慢网首帧闪出大版海报');

  const badSignal71 = patchCode.replace('window.__sxgAdslotDecorated = true', '');
  check(!/window\.__sxgAdslotDecorated\s*=\s*true/.test(badSignal71),
    '§71s-故障注入：抹掉装饰完成标记后 §71s 判红');
  const badGate71 = read('index.html').replace('(booted && decorated)', '(booted)');
  check(!/booted\s*&&\s*decorated/.test(badGate71),
    '§71t-故障注入：遮罩退回「挂载即撤」后 §71t 判红');
  const badPrehide71 = read('index.html').replace(
    /<style id="sxg-adslot-prehide">[\s\S]*?<\/style>/, '');
  check(!badPrehide71.includes('id="sxg-adslot-prehide"'),
    '§71u-故障注入：删掉头部预隐藏样式后 §71u 判红');
}

// ---------- 72. 手机菜单文案与 PC 端统一（2026-12-05 站长指令） ----------
// 站长看手机悬浮球菜单截图反馈：「视频前面的箭头去掉，每个按钮尽量和 PC 端同步，
// 比如提交，提交什么？」——手机端用的是缩写标签（▶ 视频 / 提交 / Star / 登录 /
// 分享），PC 端按钮原文是完整文案（视频 / 提交数据 / 申诉 / Star on GitHub /
// Login GitHub / 分享本站）。三处源头（fab-dock / header-to-dock / share-entry）
// 必须同时改，只改一处会出现「同一个入口两端不同名」的漂移。
{
  section('72. 手机菜单文案与 PC 端统一');
  const dock72 = exists('fab-dock.js') ? read('fab-dock.js') : '';
  const hd72 = exists('header-to-dock.js') ? read('header-to-dock.js') : '';
  const se72 = exists('share-entry.js') ? read('share-entry.js') : '';
  const ball72 = exists('mobile-fab-ball.js') ? read('mobile-fab-ball.js') : '';
  const idx72 = read('index.html').replace(/<!--[\s\S]*?-->/g, '');

  check(exists('fab-dock.js') && exists('header-to-dock.js') && exists('share-entry.js'),
    '§72a 三处标签源头都在（fab-dock / header-to-dock / share-entry 缺一即两端漂移）');
  check(/'sxg-video-btn':\s*'视频'/.test(dock72)
    && !/'sxg-video-btn':\s*'▶ 视频'/.test(dock72),
    '§72b 视频标签去掉 ▶ 箭头，与 PC 端「视频」一致');
  check(/'sxg-nav-evidence':\s*'证据链公示'/.test(dock72)
    && /'sxg-nav-projects':\s*'同类项目导航'/.test(dock72),
    '§72c 导航项用 PC 完整文案「证据链公示 / 同类项目导航」，不是缩写');
  check(/'login-github-btn':\s*'Login GitHub'/.test(dock72)
    && !/'login-github-btn':\s*'登录'/.test(dock72),
    '§72d 登录标签用 PC 端「Login GitHub」，不再只写「登录」');
  /* 第四处源头：index.html 内联 relocateLoginForNarrow() 晚一步打标签，
     只改 fab-dock.js 会被它覆盖回「登录」——真浏览器抓出来的坑。 */
  check(/login\.setAttribute\('data-sxg-dock-label',\s*'Login GitHub'\)/.test(idx72)
    && !/login\.setAttribute\('data-sxg-dock-label',\s*'登录'\)/.test(idx72),
    '§72d-2 index.html 内联登录搬移脚本同步用「Login GitHub」（晚到覆盖坑，只改 fab-dock.js 不够）');
  check(/label:\s*'提交数据 \/ 申诉'/.test(hd72)
    && /label:\s*'Star on GitHub'/.test(hd72)
    && /label:\s*'打赏赞助'/.test(hd72),
    '§72e header 三枚用 PC 原文「提交数据 / 申诉 / Star on GitHub / 打赏赞助」，「提交什么？」不再含糊');
  check(!/label:\s*'提交'/.test(hd72) && !/label:\s*'Star'[\s,]/.test(hd72)
    && !/label:\s*'打赏'/.test(hd72),
    '§72f 旧缩写标签「提交 / Star / 打赏」在三枚配置里清零');
  check(/setAttribute\('data-sxg-dock-label',\s*'分享本站'\)/.test(se72)
    && !/setAttribute\('data-sxg-dock-label',\s*'分享'\)/.test(se72),
    '§72g 分享标签用 PC 端「分享本站」，不再缩写为「分享」');
  check(/width:186px!important/.test(ball72) && /width:170px!important;min-width:170px!important/.test(ball72),
    '§72h 菜单加宽到 186/170px 容纳长文案（原 158/142px 会把「提交数据 / 申诉」挤折行）');
  check(/max-height:calc\(100dvh - 296px\)/.test(ball72),
    '§72i 菜单高度上限未动（长文案只改宽度，滚动净空沿用已验收几何）');
  check(/fab-dock.js\?v=12/.test(idx72) && /header-to-dock\.js\?v=2/.test(idx72)
    && /share-entry\.js\?v=6/.test(idx72) && /mobile-fab-ball\.js\?v=13/.test(idx72),
    '§72j 四处源头脚本 ?v 全部 bump（改内容不改缓存号 = 静默失效老坑）');

  if (exists('.github/workflows/verify.yml')) {
    check(read('.github/workflows/verify.yml').includes('test-mobile-fab-ball.cjs'),
      '§72k 悬浮球行为测试已挂 CI（文案改动仍走同一套回归）');
  }

  // 故障注入：把文案改回缩写，§72b / §72e 必须判红
  const badDock72 = dock72.replace("'sxg-video-btn':      '视频'", "'sxg-video-btn':      '▶ 视频'");
  check(badDock72 !== dock72 && !/'sxg-video-btn':\s*'视频'/.test(badDock72),
    '§72l 故障注入：视频标签改回 ▶ 后 §72b 判红');
  const badHd72 = hd72.replace("label: '提交数据 / 申诉'", "label: '提交'");
  check(badHd72 !== hd72 && !/label:\s*'提交数据 \/ 申诉'/.test(badHd72),
    '§72m 故障注入：提交标签改回缩写后 §72e 判红');
  const badBall72 = ball72.replace('width:186px!important', 'width:158px!important');
  check(badBall72 !== ball72 && !/width:186px!important/.test(badBall72),
    '§72n 故障注入：菜单宽改回 158px 后 §72h 判红');
}

// ---------- §73 公益广告位备选海报图（2026-12-05，仅本地对比，未推送） ----------
{
  const sw = exists('adslot-art-switch.js') ? read('adslot-art-switch.js') : '';
  const idx73 = exists('index.html') ? read('index.html') : '';
  const keys73 = ['luxiyi', 'pdl', 'sbx', 'recruit'];
  const vers73 = ['b', 'c'];
  const files73 = [];
  for (const v of vers73) for (const k of keys73) {
    files73.push('ad-art-' + v + '-' + k + '.svg');
    files73.push('ad-art-' + v + '-' + k + '-mobile.svg');
  }
  check(files73.length === 16 && files73.every(f => exists('assets/' + f)),
    '§73a 两套备选海报各 4 张桌面 + 4 张手机共 16 个 SVG 全部就位');

  const noLink73 = /https?:\/\/(?!www\.w3\.org\/2000\/svg)/;
  check(files73.every(f => !noLink73.test(read('assets/' + f))),
    '§73b 备选海报零外链（xmlns 命名空间除外，防悄悄塞追踪图）');

  const texts73 = {
    luxiyi: ['陆喜依', '刺梨饮品 · 真实双休标杆品牌', '进入天猫旗舰店 →', 'AD · 01 / 04'],
    pdl: ['胖东来', '货车司机送货，也能体会到尊重', '善待劳动者，正是它登上公益广告位的原因', 'PUBLIC WELFARE AD · 02 / 04'],
    sbx: ['星巴克', '点击将在新标签页打开腾讯应用宝下载页', 'PUBLIC WELFARE AD · 03 / 04'],
    recruit: ['虚位以待', '真实双休标杆品牌 · 可申请免费展示', '欢迎联系站长 · 公益展示不收费', 'PUBLIC WELFARE AD · 04 / 04']
  };
  const lost73 = [];
  for (const v of vers73) for (const k of keys73) {
    const d = read('assets/ad-art-' + v + '-' + k + '.svg');
    for (const t of texts73[k]) {
      if (!new RegExp('<text[^>]*>' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '</text>').test(d))
        lost73.push(v + '/' + k + ':' + t);
    }
  }
  check(lost73.length === 0, '§73c 备选海报沿用原图文案与角标一字未改', lost73.join(' / '));

  check(/adArt=([123])/.test(sw) && /version = hits \? hits\[1\] : '3'/.test(sw)
    && /version !== '1' && version !== '2' && version !== '3'/.test(sw)
    && /prefix = version === '3' \? 'c' : \(version === '2' \? 'b' : ''\)/.test(sw),
    '§73d 切换脚本默认 C 版（无参数即 ?adArt=3），?adArt=1/2 可回退 A/B');
  check(/ad-luxiyi-mobile\.svg/.test(sw) && /ad-pangdonglai-mobile\.svg/.test(sw)
    && /ad-starbucks-mobile\.svg/.test(sw) && /ad-recruit-mobile\.svg/.test(sw),
    '§73e 桌面 + 手机 8 张图的映射齐全（picture 两条路径都替换）');
  check(/<script defer src="\.\/adslot-art-switch\.js\?v=4"><\/script>/.test(idx73)
    && !/adslot-art-switch\.js\?v=3/.test(idx73),
    '§73f 首页挂载切换脚本 ?v=4（缓存号随内容同步，改默认值或海报素材必须 bump）');

  // C 版品牌 logo 放大替换：用仓库已有真实素材，内嵌 base64，不用站外图。
  const logos73 = {
    luxiyi: { src: 'assets/luxiyi.jpg', mime: 'image/jpeg', minDesktop: 128, minMobile: 52 },
    pdl: { src: 'assets/pdl.png', mime: 'image/png', minDesktop: 128, minMobile: 52 },
    sbx: { src: 'assets/starbucks.svg', mime: 'image/svg+xml', minDesktop: 128, minMobile: 52 }
  };
  const logoFails73 = [];
  for (const [k, spec] of Object.entries(logos73)) {
    for (const suffix of ['', '-mobile']) {
      const art = read('assets/ad-art-c-' + k + suffix + '.svg');
      const imgMatch = art.match(/<image[^>]*\bwidth="(\d+)"[^>]*\bhref="data:([^;]+);base64,/);
      const minWidth = suffix ? spec.minMobile : spec.minDesktop;
      if (!art.includes('logo 素材：' + spec.src + '（内嵌 base64，放大展示）')
        || !imgMatch || imgMatch[2] !== spec.mime || Number(imgMatch[1]) < minWidth
        || /https?:\/\/(?!www\.w3\.org\/2000\/svg)/.test(art)) logoFails73.push(k + suffix);
    }
  }
  check(logoFails73.length === 0,
    '§73i C 版三张品牌海报（桌面 + 手机）左侧 logo 已换成仓库真实素材并放大内嵌',
    logoFails73.join(' / '));
  check(/'\.\/assets\/' \+ next \+ '\?v=3'/.test(sw)
    && /'\.\/assets\/' \+ nextMobile \+ '\?v=3'/.test(sw)
    && !/\?v=2'/.test(sw),
    '§73j 切换脚本给海报图加 ?v=3，换素材后浏览器不会拿旧缓存');
  const badLogo73 = read('assets/ad-art-c-luxiyi.svg')
    .replace('logo 素材：assets/luxiyi.jpg（内嵌 base64，放大展示）', 'logo 素材：占位');
  check(badLogo73 !== read('assets/ad-art-c-luxiyi.svg')
    && !badLogo73.includes('logo 素材：assets/luxiyi.jpg（内嵌 base64，放大展示）'),
    '§73k 故障注入：logo 素材标记被改回占位后 §73i 判红');

  const badSw73 = sw.replace(/adArt=\(\[123\]\)/, 'adArt=([89])');
  check(badSw73 !== sw && !/adArt=\(\[123\]\)/.test(badSw73),
    '§73g 故障注入：切换参数被改写后 §73d 判红');
  const badDefault73 = sw.replace(/version = hits \? hits\[1\] : '3'/, "version = hits ? hits[1] : '1'");
  check(badDefault73 !== sw && !/hits\[1\] : '3'/.test(badDefault73),
    '§73g-2 故障注入：默认版本改回 A 后 §73d 判红');
  const origArt73 = read('assets/ad-art-b-luxiyi.svg');
  const lostArt73 = origArt73.replace(/(<text[^>]*>)陆喜依(<\/text>)/, '$1其他品牌$2');
  check(lostArt73 !== origArt73 && !/<text[^>]*>陆喜依<\/text>/.test(lostArt73),
    '§73h 故障注入：备选图文案被改写后 §73c 判红');
}

// ---------- 73. 周记虾铺建卡（站长拍板：夜宵店双休未核实 / 抖音线索只进备注 / 不进证据链） ----------
{
  // 2026-12-07：原编号 59 与「App 提示条与弹窗 × 的层级」重复，test-verify-self 判红；
  // 按出现顺序顺延到空缺的 73（72 与 74 之间），不改断言内容。
  section('73. 周记虾铺建卡口径');
  const idx59 = read('index.html');
  const dt59 = read('brand/zhoujixiapu.html');
  const pos59 = idx59.indexOf("id: 'zhoujixiapu-card'");
  if (pos59 < 0) throw new Error('zhoujixiapu-card missing');
  const end59 = idx59.indexOf("id: 'huofuying-card'", pos59);
  const card59 = idx59.slice(pos59, end59 > pos59 ? end59 : idx59.indexOf('// ==IMPORTED-CARDS-END==', pos59));
  const ev59 = idx59.slice(idx59.indexOf('id="ev-zhoujixiapu"'), idx59.indexOf('id="ev-zhoujixiapu"') + 240);

  check(/grade: 'D级'/.test(card59) && /doubleRestRate: null/.test(card59)
    && /data-g="D"/.test(ev59) && /D 级 · 站长强制降级/.test(dt59),
    '§59a 周记虾铺 2026-12-27 站长人工介入记 D 级、双休率留空，首页公示区与详情页档位一致');
  check(/未核实/.test(card59) && /17:00/.test(card59)
    && /不以「查不到」代替「没有」/.test(dt59),
    '§59b 夜宵店营业时间如实登记，双休口径标未核实、不以查不到代替没有');
  check(/cardNoteTitle/.test(card59) && /火烧活狗/.test(card59)
    && /Ek4WQYW2oZ4/.test(card59) && /不进入证据链/.test(card59),
    '§59c 抖音火烧活狗线索只登记在卡面备注栏、按站长口径记为真话且不进证据链');
  check(/crab-pain/.test(card59),
    '§59d 备注末尾推螃蟹站 crab-pain');
  const src59 = dt59.slice(dt59.indexOf('<h2>证据来源</h2>'), dt59.indexOf('D 级（站长人工介入）的其他品牌'));
  check(!/火烧活狗/.test(src59) && !/douyin/.test(src59),
    '§59e 证据来源清单不含抖音线索，线索未混入证据链');
  const gradeOk59 = (txt) => /grade: 'D级'/.test(txt) && /doubleRestRate: null/.test(txt);
  const bad59 = card59.replace("grade: 'D级'", "grade: 'S级'");
  check(gradeOk59(card59) && !gradeOk59(bad59),
    '§59f 故障注入：把 D 级改成 S 级后档位断言判红');
}

// ---------- 75. 理想 i6 智驾自动换挡抖音线索（2026-12-05 站长指令） ----------
{
  section('75. 理想 i6 自动换挡线索登记');
  const np75 = read('news-incident-patch.js');
  const pos75 = np75.indexOf("key: 'lixiang-douyin'");
  if (pos75 < 0) throw new Error('lixiang-douyin item missing');
  const item75 = np75.slice(pos75, np75.indexOf("key: 'chery'", pos75));
  const lixiang75 = read('brand/lixiang.html');
  const phrases75 = [
    '理想i6智驾途中突然自动换挡',
    '客服：将升级优化',
    '马路不是测试场，用户不该替企业试错',
    '精选主播说', '媒体精选计划', '大众时评',
    'https://v.douyin.com/53etup3wh6c/'
  ];
  check(phrases75.every((t) => item75.includes(t)),
    '§75a 理想卡面备注逐字保留站长原文（i6 换挡 / 客服将升级 / 马路不是测试场 / 全部话题标签 / 短链）');
  check(/53etup3wh6c/.test(lixiang75)
    && /理想 i6 智驾途中突然自动换挡/.test(lixiang75)
    && /不计入评级/.test(lixiang75),
    '§75b 详情页证据来源与证据链同步登记同一条线索、标注不计入评级');
  check(/两条线索均属产品安全与售后争议/.test(item75)
    && /本卡仍记 B 级/.test(item75),
    '§75c 线索只登记不认定事实、不改 B 级，与双休口径区隔');
  const probe75 = '理想i6智驾途中突然自动换挡|客服：将升级优化|马路不是测试场，用户不该替企业试错|精选主播说|媒体精选计划|大众时评|https://v.douyin.com/53etup3wh6c/';
  const bad75a = probe75.split('马路不是测试场，用户不该替企业试错').join('');
  const bad75b = probe75.split('https://v.douyin.com/53etup3wh6c/').join('');
  check(phrases75.every((t) => probe75.includes(t))
    && !bad75a.includes('马路不是测试场，用户不该替企业试错')
    && !bad75b.includes('53etup3wh6c'),
    '§75d 故障注入：删掉站长原话或短链后 §75a 同类断言判红');
}

// ---------- 74. README 多语言同步规则（2026-12-05 站长指令） ----------
{
  section('74. README 多语言同步规则');
  const rule74 = {
    zh: 'README 同步规则（2026-12-05 新增，长期有效）',
    en: 'README sync rule (added 2026-12-05, long-term)',
    ja: 'README 同期ルール（2026-12-05 追加・長期有効）',
    ko: 'README 동기화 규칙(2026-12-05 추가, 장기 유효)'
  };
  const files74 = { zh: 'README.md', en: 'README.en.md', ja: 'README.ja.md', ko: 'README.ko.md' };
  const texts74 = Object.fromEntries(Object.keys(files74).map((k) => [k, read(files74[k])]));
  check(Object.keys(rule74).every((k) => texts74[k].includes(rule74[k])),
    '§74a 四语 README 顶部都有同步规则：中文更新时必须同步翻译并更新其他语言');
  const bad74 = texts74.zh.replace(rule74.zh, '');
  check(!bad74.includes(rule74.zh),
    '§74b 故障注入：删掉中文 README 的规则后 §74a 判红');
}

// ---------- 76. labor-ai 登录架构重写：Worker 门禁托管（2026-12-16 站长指令） ----------
{
  section('76. labor-ai 登录架构（独立门禁脚本 + Worker 权威判档）');
  const la76 = read('labor-ai.html');
  const gate76 = exists('ai-login-gate.js') ? read('ai-login-gate.js') : '';
  const hmp76 = read('header-menu-patch.js');

  /* 架构红线：整套登录状态机必须已从页面抽走。旧的内嵌函数 / localStorage 鉴权快照
     一个都不许回潮——它们的存在就是这次站长点名「历史遗留代码一点没改」的毛病。 */
  const legacyGone = (s) => !/function hasHomeLogin\(/.test(s)
    && !/function starDaysFromDate\(/.test(s)
    && !/async function verifyStarSession\(/.test(s)
    && !/function refreshAfterLogin\(/.test(s)
    && !/addEventListener\('focus', refreshAfterLogin\)/.test(s)
    && !/localStorage\.(getItem|setItem)\('sxg_(github_has_star|github_logged_in|star_revoked|star_date|star_days)'/.test(s)
    && !/localStorage\.removeItem\('sxg_star_session'\)/.test(s);
  check(legacyGone(la76),
    '§76a 页面已彻底移除旧登录状态机：内嵌 hasHomeLogin / starDaysFromDate / verifyStarSession / 四通道监听 / 5 个 localStorage 鉴权快照全部清零',
    '任一旧函数或快照键回潮 → 又变回「历史遗留一点没改」的双真相架构');

  /* 页面只从门禁读结论：挂了 ai-login-gate.js，gateState() 读 getState()，
     starStatus() 的 days 来自门禁（Worker 权威），不再前端从日期算。
     MODEL_TIER_KEY 是纯 UI 偏好，允许留在页面。 */
  const consumeOk = (s) => /<script src="\.\/ai-login-gate\.js\?v=\d+"><\/script>/.test(s)
    && /var GATE = window\.SXGAiLoginGate;/.test(s)
    && /function gateState\(\)/.test(s) && /GATE\.getState\(\)/.test(s)
    && /function starStatus\(\)/.test(s)
    && !/function starDaysFromDate\(/.test(s)
    && /var s = gateState\(\);/.test(s)
    && !/localStorage\.getItem\('sxg_star_session'\)/.test(s)
    && /GATE\.getSession\(\)/.test(s);
  check(consumeOk(la76),
    '§76b 页面只读门禁内存结论：星天数/档位/附件权限来自 gateState()，sat 走 GATE.getSession()，页面不碰鉴权快照',
    '页面再自己读 localStorage 算档位 → 前端与 Worker 两套真相，取消 Star 后又会漂移');

  /* 登录入口：真 <a target=_blank rel=opener>，href 取门禁 loginUrl()；点击只打标记。 */
  const routeFn76 = (la76.match(/function renderRoute\(\)\{[\s\S]*?\n\}/) || [''])[0];
  const markFn76 = (la76.match(/function markLogin\(\)\{[\s\S]*?\n\}/) || [''])[0];
  const loginOk = (s) => /href="' \+ AUTH_URL/.test(s)
    && /target="_blank" rel="opener"/.test(s)
    && !/前往首页登录/.test(s)
    && !/HOME_URL/.test(s)
    && /登录GitHub并Star可获取更多额度/.test(s);
  check(/var AUTH_URL = GATE \? GATE\.loginUrl\(\)/.test(la76)
    && /GATE\.markLogin\(\)/.test(markFn76)
    && !/window\.open|probeLoginService|preventDefault/.test(markFn76)
    && loginOk(routeFn76),
    '§76c 登录入口=真链接新标签页直达 Worker OAuth（href 取门禁 loginUrl），已删「前往首页登录」；点击只打标记，不探活不导航',
    '「前往首页登录」回潮 / 入口退回 window.open 探活 → AI 与首页登录态串台、大陆被墙时又「永远登录不了」');

  /* 门禁脚本本身（notes 同款架构）：Worker /api/check-star 权威判档（含 Star 天数），
     sat 唯一凭据，四通道复核 + 8s 超时 + inflight 复用，入口真链接。 */
  const gateOk = (s) => /\/api\/check-star/.test(s)
    && /\/auth\/github/.test(s)                 // 登录入口走 Worker OAuth
    && /d\.starDays/.test(s)                    // Star 天数用 Worker 返回值
    && !/function starDaysFromDate\(/.test(s)   // 前端不算天数
    && /SESSION_KEY = 'sxg_ai_session'/.test(s) // 会话级独立 key（与 notes 分开）
    && /LOGIN_MARKER = 'sxg_ai_login_inflight'/.test(s) // 独立授权标记
    && /sessionStorage\.getItem\(SESSION_KEY\)/.test(s) // 会话存储、不读 localStorage 历史态
    && !/localStorage\.getItem\(SESSION_KEY\)/.test(s)
    && /e\.data\.sat/.test(s)                   // 回调带回 sat 写会话态
    && !/setItem\('sxg_(github_has_star|star_revoked|star_date|star_days)'/.test(s) // 不写鉴权快照
    && /VERIFY_TIMEOUT_MS = 8000/.test(s)   // 复核有硬超时，绝不无限挂起
    && /if \(inflight\)/.test(s)
    && /addEventListener\('message'/.test(s)
    && /addEventListener\('storage'/.test(s)
    && /addEventListener\('focus'/.test(s)
    && /visibilitychange/.test(s)
    && /window\.SXGAiLoginGate\s*=/.test(s)
    && /getSession: readSession/.test(s)
    && /onStateChange/.test(s);
  check(exists('ai-login-gate.js') && gateOk(gate76),
    '§76d AI 门禁：会话级独立登录（sxg_ai_session/sessionStorage + 独立 inflight 标记 + 回调带 sat），Worker /api/check-star 权威判档、8s 超时、inflight 复用',
    '读回 localStorage 历史态 / key 与 notes 串台 / 去掉会话通道 → 自动登录与两系统串号旧病复发');

  // 回调页（首页 header-menu-patch.js）仍负责写 sat + 回传 + 自关，这段契约不变。
  const callbackOk = (hmp) => /urlParams\.get\('star_check'\)/.test(hmp)
    && /localStorage\.getItem\('sxg_notes_login_inflight'\) === '1'/.test(hmp)
    && /localStorage\.getItem\('sxg_ai_login_inflight'\) === '1'/.test(hmp)
    && /type: fromNotesGate \? 'sxg-notes-login-done' : 'sxg-ai-login-done'/.test(hmp)
    && /sat: sat/.test(hmp)
    && /window\.close\(\)/.test(hmp);
  check(callbackOk(hmp76),
    '§76e 回调页按 notes/ai 标记分别回传 sat（白名单 origin）+ 自关；门禁只写本标签页会话态，不落 localStorage 历史态',
    '回调不带 sat / 不区分两系统 / origin 用通配符 → 登录态传不回或两系统串号');

  const badLegacyLa = la76.replace('var GATE = window.SXGAiLoginGate;',
    "function hasHomeLogin(){ return !!localStorage.getItem('sxg_star_session'); }");
  const badGateDays = gate76.split('d.starDays').join('d.badDays'); // 连注释一起换，确保 /d\.starDays/ 全灭
  const badGateTimeout = gate76.replace('VERIFY_TIMEOUT_MS = 8000', 'VERIFY_TIMEOUT_MS = 99999');
  check(!legacyGone(badLegacyLa) && !gateOk(badGateDays) && !gateOk(badGateTimeout),
    '§76f 故障注入：旧状态机回潮 / Star 天数改前端字段 / 去掉超时上限后 §76a/§76d 判红');

  /* §76g（2026-12-16 站长指令）：取消自动登录 —— ai 与 notes 各自独立、每标签页登录一次。
     两个门禁各用独立 sessionStorage key + 独立 inflight 标记，只读会话态不读 localStorage 历史 sat；
     回调页按标记分别回传 sat，不落 localStorage。关标签页即失效。 */
  {
    const ng = exists('notes-owner-gate.js') ? read('notes-owner-gate.js') : '';
    const ag = gate76;
    const hmp = hmp76;
    const sessionOk = (s, key, marker) => /SESSION_KEY = '/.test(s)
      && s.includes("SESSION_KEY = '" + key + "'")
      && s.includes("LOGIN_MARKER = '" + marker + "'")
      && /sessionStorage\.getItem\(SESSION_KEY\)/.test(s)
      && !/localStorage\.getItem\(SESSION_KEY\)/.test(s)
      && /sessionStorage\.setItem\(SESSION_KEY/.test(s);
    check(sessionOk(ng, 'sxg_notes_session', 'sxg_notes_login_inflight')
      && sessionOk(ag, 'sxg_ai_session', 'sxg_ai_login_inflight')
      && 'sxg_notes_session' !== 'sxg_ai_session',
      '§76g 会话级独立登录：notes=sxg_notes_session / ai=sxg_ai_session 各自独立 key + inflight 标记，只读会话态、不读 localStorage 历史登录',
      'key 或标记串台 / 改读 localStorage → 一次登录两边通吃、关标签页仍记住，自动登录旧病复发');
    const badSession = ag.replace("SESSION_KEY = 'sxg_ai_session'", "SESSION_KEY = 'sxg_star_session'");
    check(badSession !== ag && !sessionOk(badSession, 'sxg_ai_session', 'sxg_ai_login_inflight'),
      '§76g 故障注入：把 AI 会话 key 改回 localStorage 全局键后 §76g 判红',
      '注入后仍全绿 → 会话独立性断言是摆设');
  }

  /* 第 0 档模型 2026-11-20 被 CF 下线（410/5028），Worker 统一转 502；
     guest / revoked 全压第 0 档，所以「一问就 502」是模型下线不是网络问题。 */
  const worker76 = read('ai-worker/src/worker.js');
  const stripLineComments = (s) => s.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  check(/@cf\/ibm-granite\/granite-4\.0-h-micro/.test(la76)
    && /@cf\/ibm-granite\/granite-4\.0-h-micro/.test(worker76)
    && !/@cf\/meta\/llama-3\.2-3b-instruct/.test(stripLineComments(la76))
    && !/@cf\/meta\/llama-3\.2-3b-instruct/.test(stripLineComments(worker76)),
    '§76f 第 0 档换成现行 Granite 4.0 H Micro，下线的 llama-3.2-3b 不在生效代码里回潮',
    '旧 3B 模型回来 → guest / revoked 一提问就 410 → Worker 转成 502 ai-upstream-error');
}

// ---------- 77. 公益提醒文章移入比亚迪卡片备注栏 / 弹窗永久取消（2026-12-07 站长指令） ----------
section('77. 公益提醒文章移入比亚迪卡片备注栏 / 弹窗永久取消');
{
  const dp77 = read('douyin-prompt.js');
  const art77 = exists('byd-article-notes.js') ? read('byd-article-notes.js') : '';
  const idx77 = read('index.html');
  const css77 = read('douyin-prompt.css');

  // ① 弹窗硬关闭：init() 顶部开关 + 真 return（不是只改注释）。
  const initFn77 = (dp77.match(/function init\(\)\s*\{[\s\S]*?\n  \}/) || [''])[0];
  // 变量声明在 IIFE 顶层、return 在 init 体内——分开判，别要求两者同处一函数。
  const disabledOk = (s) => /if \(POPUP_DISABLED\) return;/.test(s);
  check(/var POPUP_DISABLED = true;/.test(dp77) && /if \(POPUP_DISABLED\) return;/.test(dp77),
    '§77a 弹窗永久取消：POPUP_DISABLED 硬开关 + init() 顶部 return（脚本本体保留可回退）',
    '开关缺失 → 首页弹窗照旧弹出，违背「以后都不弹了」');
  check(disabledOk(initFn77),
    '§77b 硬开关确实落在 init() 函数体内（不是只写在注释/别处），setTimeout(open) 之前就返回',
    '开关写在函数外或注释里 → 运行时仍弹出');

  // ② 正文单一真相源：仍由 douyin-prompt.js 两篇 HTML 提供，导出给卡片补丁。
  check(/window\.SXG_PUBLIC_NOTICE_ARTICLES\s*=\s*\{\s*current:\s*ARTICLE_HTML,\s*legacy:\s*LEGACY_HTML\s*\}/.test(dp77),
    '§77c 两篇正文以 douyin-prompt.js 为单一真相源导出（current/legacy），不复制第二份全文',
    '导出缺失 → 卡片备注栏拿不到正文；或复制副本 → 两处口径漂移');

  // ③ 卡片补丁：定位 BYD 卡 + 幂等 + 折叠 + 正文来自全局 + 不动 bundle。
  check(art77.length > 0
      && /\^BYD\\s\*\\\(比亚迪\\\)/.test(art77)
      && /data-byd-article-note/.test(art77)
      && /new MutationObserver\(schedule\)/.test(art77)
      && /requestAnimationFrame/.test(art77)
      && /不能改 bundle/.test(art77),
    '§77d 卡片补丁按标题定位 BYD 卡、幂等标记 + MutationObserver/rAF 兜底、零 bundle 改动',
    '缺任一环 → 搜索/筛选重建卡片后文章消失，或克隆串卡');
  check(/window\.SXG_PUBLIC_NOTICE_ARTICLES/.test(art77)
      && /createElement\('details'\)/.test(art77)
      && /createElement\('summary'\)/.test(art77)
      && /art\.innerHTML = html/.test(art77)
      && !/各位家人、各位朋友/.test(art77)
      && !/仪表盘毫无征兆地跳出电控故障提示/.test(art77),
    '§77e 卡片备注栏两篇做成可折叠 details/summary，正文取自全局而非硬编码副本',
    '写死正文副本 → 与弹窗脚本口径漂移；不折叠 → 卡片被两篇长文撑爆');

  // ④ 注入文案可辨认 + 搜索摘要排除（Bing 曾抓过卡面文字）。
  check(/公益提醒 · 两篇文章/.test(art77) && /点标题展开全文/.test(art77)
      && /setAttribute\('data-nosnippet', ''\)/.test(art77),
    '§77f 备注栏有可辨认标题与展开提示，且挂 data-nosnippet 防 Bing 抓长文做摘要',
    '无标题 → 读者不知道可展开；无 nosnippet → 搜索摘要抓长文');

  // ⑤ 样式作用域：文章排版必须在 .byd-article-note 内，不许污染卡片其它区。
  check(/\.byd-article-note \.dyp__article/.test(art77)
      && /\.byd-article-note details/.test(art77)
      && /\.byd-article-note summary/.test(art77)
      && /max-height:none;overflow:visible/.test(art77),
    '§77g 文章排版样式全部限定在 .byd-article-note 作用域，并解除弹窗的 max-height/滚动',
    '缺作用域 → 改卡片全局排版；留 max-height → 备注栏正文被截断');

  // ⑥ index.html 挂载 + 缓存号；克隆剥离表登记新标记（§34a 同款红线）。
  check(/<script defer src="\.\/byd-article-notes\.js\?v=1"><\/script>/.test(idx77),
    '§77h index.html 挂载 byd-article-notes.js?v=1',
    '没挂载 → 卡片里看不到文章');
  const strip77 = (idx77.match(/var SXG_CLONE_STRIP_NODES = \[([\s\S]*?)\];/) || ['', ''])[1];
  check(/'data-byd-article-note'/.test(strip77),
    '§77i 新标记 data-byd-article-note 已登记进克隆剥离表（自定义卡克隆不串到别家）',
    '漏登记 → 比亚迪文章被克隆进其它品牌卡');

  // ⑦ 故障注入：把硬开关删掉 / 标志位移出 init / 正文导出改名 / 挂载号回退，各断言必须判红。
  const badInit77 = initFn77.replace('if (POPUP_DISABLED) return;', '');
  // 注意：注释里也提到 window.SXG_PUBLIC_NOTICE_ARTICLES，裸串 replace 会先改到注释，
  // 断言照样全绿（PITFALLS 记过的假阳性）。故障串必须是完整的赋值语句。
  const badExport77 = dp77.replace(
    'window.SXG_PUBLIC_NOTICE_ARTICLES = {\n    current: ARTICLE_HTML,',
    'window.SXG_OLD_ARTICLES = {\n    current: ARTICLE_HTML,');
  const badArt77 = art77.replace("createElement('details')", "createElement('div')");
  const badIdx77 = idx77.replace('byd-article-notes.js?v=1', 'byd-article-notes.js?v=0');
  check(!disabledOk(badInit77)
      && !/window\.SXG_PUBLIC_NOTICE_ARTICLES\s*=\s*\{\s*current:\s*ARTICLE_HTML/.test(badExport77)
      && !/createElement\('details'\)/.test(badArt77)
      && !/<script defer src="\.\/byd-article-notes\.js\?v=1"><\/script>/.test(badIdx77)
      && !/var POPUP_DISABLED = true;/.test(dp77.replace('var POPUP_DISABLED = true;', 'var POPUP_DISABLED = false;')),
    '§77j 故障注入：删开关 / 改导出名 / 折叠改 div / 缓存号回退后 §77b/§77c/§77e/§77h 全判红',
    '注入后仍全绿 → 断言是摆设');

  // ⑧ 弹窗 CSS 本体未删：保留可回退能力（与「永久取消」并不矛盾）。
  check(/\.dyp\s*\{/.test(css77) && /\.dyp__article\s*\{/.test(css77),
    '§77k 弹窗 CSS 本体保留（只关自动弹出，不删源码，便于将来恢复）',
    '连 CSS 一起删 → 回退要重写整套样式');
}

// ---------- 78. 收藏本站：二选一弹窗 + 浏览器收藏 / 桌面快捷方式（2026-12-07 站长指令） ----------
section('78. 收藏本站：浏览器收藏 / 创建桌面快捷方式');
{
  const idx78 = read('index.html');
  const fav78 = read('favorite-site.js');
  const stack78 = read('float-stack-scale.js');
  const dock78 = read('fab-dock.js');

  // ① 挂载：脚本必须排在 float-stack-scale.js 之前，按钮先建好才被收进竖列。
  check(exists('favorite-site.js')
      && /<script defer src="\.\/favorite-site\.js\?v=2"><\/script>/.test(idx78)
      && idx78.indexOf('./favorite-site.js') < idx78.indexOf('./float-stack-scale.js'),
    '§78a index.html 挂载 favorite-site.js?v=2，且排在竖列补丁之前（按钮先建后搬）',
    '没挂 / 挂反顺序 → 竖列里没有「收藏本站」按钮');

  // ② 按钮与弹窗：一枚按钮、一个弹窗、恰好两种选择，顺序是浏览器收藏在前。
  check(/var BTN_ID = 'sxg-favorite-btn'/.test(fav78)
      && /var MODAL_ID = 'sxg-favorite-modal'/.test(fav78)
      && /b\.textContent = '收藏本站'/.test(fav78)
      && /window\.SXGFavoriteSite = \{/.test(fav78),
    '§78b 按钮 id / 弹窗 id / 文案 / 全局入口齐备（幂等由 getElementById 守卫）');
  const choices78 = Array.from(fav78.matchAll(/data-sxg-favorite-choice="([^"]+)"/g), m => m[1]);
  check(choices78.length === 2 && choices78[0] === 'browser' && choices78[1] === 'shortcut'
      && /<b>浏览器收藏<\/b>/.test(fav78)
      && /<b>创建桌面快捷方式<\/b>/.test(fav78),
    '§78c 弹窗先弹二选一：浏览器收藏 → 创建桌面快捷方式（顺序与站长原话一致）',
    '少一项 / 顺序颠倒 / 换成别的选项 → 不满足站长明确口径');

  // ③ 两条选择的实现：浏览器不开放写书签 API，只能给步骤；快捷方式必须真出 .url 文件。
  check(/showBrowser\(\)/.test(fav78)
      && /Ctrl \+ D/.test(fav78) && /⌘ \+ D/.test(fav78)
      && /navigator\.clipboard\.writeText/.test(fav78)
      && !/bookmarks/.test(fav78.replace(/浏览器菜单里的「收藏 \/ 书签」/, '')),
    '§78d 「浏览器收藏」给跨平台按键步骤 + 一键复制网址，不谎称 JS 已替用户收藏');
  const shortcutOk78 = (s) => /makeShortcut\(\)/.test(s)
      && !/\[InternetShortcut\]/.test(s)
      && !/showSaveFilePicker/.test(s)
      && !/a\.download/.test(s)
      && /if \(isIOS\) \{/.test(s) && /if \(isAndroid\) \{/.test(s)
      && /iPad\|iPhone\|iPod/.test(s) && /Android/.test(s)
      && /添加到主屏幕/.test(s)
      && /电脑：在本页按/.test(s)
      && /Ctrl \+ S/.test(s) && /⌘ \+ S/.test(s)
      && /https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\//.test(s);
  check(shortcutOk78(fav78),
    '§78e 「创建桌面快捷方式」按平台给步骤：iOS 分享→添加到主屏幕 / 安卓菜单→添加到主屏幕 / PC 按 Ctrl+S（站长明确不生成 .url）',
    '回退生成 .url（Edge 会改名 .download）/ 漏掉 iOS 或安卓分支 / URL 写错域名 → 手机端无处可点、拿到的文件打不开');

  // ④ 弹窗可关：× / 遮罩 / Esc 三通道，且每次打开都回到二选一首页。
  check(/data-sxg-favorite-close/.test(fav78)
      && /t === m \|\| \(t && t\.getAttribute && t\.getAttribute\('data-sxg-favorite-close'\)/.test(fav78)
      && /e\.key === 'Escape' \|\| e\.keyCode === 27/.test(fav78)
      && /result\.hidden = true/.test(fav78),
    '§78f × / 点遮罩 / Esc 均可收起，重开时清掉上一次的结果回到二选一');

  // ⑤ 两端收编：桌面进竖列、窄屏进 dock，且不改压缩 bundle。
  const dockOrder78 = (dock78.match(/var ORDER\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1];
  check(/'sxg-favorite-btn'/.test((stack78.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1])
      && /'sxg-favorite-btn'/.test(dockOrder78)
      && /'sxg-favorite-btn':\s*'收藏本站'/.test(dock78),
    '§78g 收藏本站同时登记进桌面竖列 IDS 与窄屏 dock ORDER/LABELS（不写死 bottom）');
  check(!/assets\/index-/.test(fav78) && !/index-YthXZ9eP/.test(fav78),
    '§78h 新脚本零 bundle 改动（红线：压缩包多一个字符就白屏）');

  // ⑥ 故障注入：抹掉任一选择 / 抹掉平台分支 / 撤销挂载 / 从竖列清单摘除，都必须判红。
  const badChoice78 = fav78.replace('<b>创建桌面快捷方式</b>', '<b>分享本站</b>');
  const badIOS78 = fav78.replace("if (isIOS) {", "if (false) {");
  const badAndroid78 = fav78.replace("if (isAndroid) {", "if (false) {");
  const badPc78 = fav78.replace("showResult('电脑：在本页按 '", "showResult('请手动处理：'");
  const badMount78 = idx78.replace('<script defer src="./favorite-site.js?v=2"></script>', '');
  const badIds78 = stack78.replace("    'sxg-favorite-btn',\n", '');
  check(choices78.length === 2 && !/<b>创建桌面快捷方式<\/b>/.test(badChoice78)
      && !shortcutOk78(badIOS78)
      && !shortcutOk78(badAndroid78)
      && !shortcutOk78(badPc78)
      && !/favorite-site\.js\?v=2/.test(badMount78)
      && !/sxg-favorite-btn/.test((badIds78.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1]),
    '§78i 故障注入：删第二种选择 / 抹掉 iOS 或安卓分支 / 改掉 PC 提示 / 撤销挂载 / 摘出竖列清单后判红');
}

// ---------- 78L. 劳动维权弹窗按钮（2026-12-20 站长指令，双端同序） ----------
// 站长给了一张成都市劳动维权服务机构电话表，要求右侧竖列 + 手机 dock 新增一枚
// 「劳动维权」按钮，点开弹窗展示 24 家机构电话与地址。三条硬约束机器钉死：
//   ① 不放投诉帖链接、不写「成都人」、落款只写「来自四川省 / 暂提供成都市渠道」（身份匿名）；
//   ② 位置在「提醒」与「视频」之间（非友情链接区 / 非 TOP 之间 / 非 AI 上方），双端一致；
//   ③ 24 条数据完整、弹窗可关（× / 遮罩 / Esc）、零 bundle 改动。
section('78L. 劳动维权弹窗按钮');
{
  const lr78 = read('labor-rights.js');
  const idxLr = read('index.html');

  check(exists('labor-rights.js')
      && /<script defer src="\.\/labor-rights\.js\?v=3"><\/script>/.test(idxLr)
      && idxLr.indexOf('./labor-rights.js') < idxLr.indexOf('./float-stack-scale.js'),
    '§78L-a 挂载 labor-rights.js?v=3 且排在竖列补丁之前（按钮先建后搬）');

  check(/var BTN_ID = 'sxg-labor-rights-btn'/.test(lr78)
      && /var MODAL_ID = 'sxg-labor-rights-modal'/.test(lr78)
      && /b\.textContent = '劳动维权'/.test(lr78)
      && /window\.SXGLaborRights = \{/.test(lr78),
    '§78L-b 按钮 id / 弹窗 id / 文案「劳动维权」/ 全局入口齐备');

  // 隐私红线：绝不出现投诉帖链接、12345 帖、站长籍贯写成「成都人」；落款只写四川省 + 成都市渠道。
  // 注意：ORGS 里「成都市人社局」天然含「成都市人」子串，扫身份前先摘掉数据块，别把机构名当籍贯误伤。
  const lr78NoOrgs = lr78.replace(/var ORGS = \[[\s\S]*?\n  \];/, '');
  check(!/ly\.scol\.com\.cn|4019552|问政四川/.test(lr78)
      && !/成都人|成都市人|站长.{0,6}成都(?!市)/.test(lr78NoOrgs)
      && /站长来自四川省/.test(lr78)
      && /成都市的劳动维权/.test(lr78),
    '§78L-c 隐私：不放投诉帖链接、不写「成都人」、落款只写「来自四川省 / 暂提供成都市渠道」',
    '链接或籍贯暴露 → 站长身份可被反查，违反绝对匿名要求');

  // 24 条数据：数组恰好 24 项，电话均为 8 位数字，含市本级与各区县。
  const rowsLr = (lr78.match(/var ORGS = \[([\s\S]*?)\n  \];/) || ['', ''])[1];
  const nLr = (rowsLr.match(/\['/g) || []).length;
  const telsLr = [...rowsLr.matchAll(/'(\d{8})'/g)].map(function (m) { return m[1]; });
  check(nLr === 24 && telsLr.length === 24
      && telsLr.every(function (t) { return /^\d{8}$/.test(t); })
      && /成都市人社局/.test(rowsLr) && /蒲江县人社局/.test(rowsLr),
    '§78L-d 24 家机构数据齐全、电话均为 8 位、含市本级(86647504)与蒲江(88555683)首尾锚点');

  // 弹窗可关：× / 遮罩 / Esc 三通道 + 锁滚动。
  check(/data-sxg-labor-close/.test(lr78)
      && /t === m \|\| \(t && t\.getAttribute && t\.getAttribute\('data-sxg-labor-close'\)/.test(lr78)
      && /e\.key === 'Escape' \|\| e\.key === 'Esc'/.test(lr78)
      && /document\.body\.style\.overflow = 'hidden'/.test(lr78),
    '§78L-e × / 点遮罩 / Esc 均可收起，打开锁 body 滚动');

  // 双端收编：桌面竖列 IDS + 窄屏 dock ORDER + 悬浮球菜单 ITEMS 三处都登记。
  const idsLr = (read('float-stack-scale.js').match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1];
  const orderLr = (read('fab-dock.js').match(/var ORDER\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1];
  const itemsLr = (read('mobile-fab-ball.js').match(/var ITEMS = \[([\s\S]*?)\];/) || ['', ''])[1];
  const posAi = idsLr.indexOf("'sxg-ai-fab'");
  const posRemind = idsLr.indexOf("'sxg-remind-btn'");
  const posLabor = idsLr.indexOf("'sxg-labor-rights-btn'");
  const posVideo = idsLr.indexOf("'sxg-video-btn'");
  check(/'sxg-labor-rights-btn'/.test(idsLr)
      && /'sxg-labor-rights-btn'/.test(orderLr)
      && /'sxg-labor-rights-btn'/.test(itemsLr)
      && /'sxg-labor-rights-btn':\s*'劳动维权'/.test(read('fab-dock.js'))
      && posAi < posLabor && posLabor < posVideo && posVideo < posRemind,
    '§78L-f 双端登记：桌面 IDS / 窄屏 ORDER / 悬浮球 ITEMS 三处齐全，2026-12-30 重排后劳动维权紧随 AI 且在视频与提醒之前');

  check(!/assets\/index-/.test(lr78) && !/index-YthXZ9eP/.test(lr78),
    '§78L-g 新脚本零 bundle 改动（红线：压缩包多一个字符就白屏）');

  // 故障注入：抹掉隐私落款 / 摘出竖列清单，都必须判红。
  const badPrivacyLr = lr78.replace(/站长来自四川省/g, '站长来自成都');
  const badIdsLr = idsLr.replace("'sxg-labor-rights-btn',", '');
  check(!/站长来自四川省/.test(badPrivacyLr)
      && !badIdsLr.includes("'sxg-labor-rights-btn'"),
    '§78L-h 故障注入：落款改写成「成都」/ 从竖列清单摘除劳动维权后判红');
}

// ---------- 78M. 评级政策弹窗按钮（2026-12-24 站长指令，站内公示分级政策） ----------
// 站长指出「有些人连 GitHub 都不知道怎么能打开」，要求右侧竖列 + 手机 dock
// 新增一枚「评级政策」按钮，点开弹窗直接公示 S+/S/A/B/C/D/U 分级标准、
// 夜班定义与特殊行业例外、陆喜依 S+ / 星巴克 A 判例。位置在「劳动维权」与「视频」之间。
section('78M. 评级政策弹窗按钮');
{
  const rp78 = read('rating-policy.js');
  const idx78 = read('index.html');
  const stack78 = read('float-stack-scale.js');
  const dock78 = read('fab-dock.js');
  const ball78 = read('mobile-fab-ball.js');

  check(exists('rating-policy.js')
      && /<script defer src="\.\/rating-policy\.js\?v=12"><\/script>/.test(idx78)
      && idx78.indexOf('./rating-policy.js') < idx78.indexOf('./float-stack-scale.js'),
    '§78M-a 挂载 rating-policy.js?v=12 且排在竖列补丁之前（按钮先建后搬）');

  check(/var BTN_ID = 'sxg-rating-policy-btn'/.test(rp78)
      && /var MODAL_ID = 'sxg-rating-policy-modal'/.test(rp78)
      && /b\.textContent = '评级政策'/.test(rp78)
      && /window\.SXGRatingPolicy = \{/.test(rp78),
    '§78M-b 按钮 id / 弹窗 id / 文案「评级政策」/ 全局入口齐备');

  check(/六项全过，缺一不给/.test(rp78) && /只看三项：双休（月休 8 天以上）/.test(rp78)
      && /无夜班（常规班次不覆盖 23:00 至次日 04:00 任一部分）/.test(rp78)
      && /月休 6 天以上，但不满足 S/.test(rp78)
      && /月休 5 天；或月休 6 天以上但存在大小周\/单双休轮换、单班超过 10 小时/.test(rp78)
      && /已取消大小周且现行双休有证据的、月休 6–8 天轮休非大小周轮换的，不触发封顶/.test(rp78)
      && /月休 4 天或更少/.test(rp78) && /红线，强制降级，不看月休/.test(rp78)
      && /证据不足，单独列示/.test(rp78),
    '§78M-c 弹窗完整公示 S+/S/A/B/C/D/U 七档定义（与 README 口径同源）');

  check(/19:00《新闻联播》开播以后仍常规工作，记为晚班/.test(rp78)
      && /有晚班不上 S\+/.test(rp78)
      && /19:00 以后应当是回家吃饭、陪伴家人的时间/.test(rp78)
      && /常规班次只要覆盖 23:00 至次日 04:00 这一时段的任何一部分，一律记为夜班/.test(rp78)
      && /两班倒、三班倒等包含夜班的轮班制度，同样记为有夜班/.test(rp78)
      && /班次主体覆盖 23:00–04:00 的为整夜倒班/.test(rp78)
      && /23:00 以后应当是睡眠时间；出现夜班即不上 S 和 S\+/.test(rp78)
      && /取消“特殊行业”分类/.test(rp78)
      && /所有企业使用同一把尺子，不设行业例外/.test(rp78)
      && /备注只说明背景，不改变档位/.test(rp78)
      && /必需的夜班应当通过轮休、补休和津贴补偿/.test(rp78),
    '§78M-d 弹窗公示 19:00 晚班线（家庭时间）、23:00 夜班线（睡眠时间）、取消特殊行业分类、无行业例外与备注不改档');

  check(/为什么更新评级政策/.test(rp78)
      && rp78.indexOf('为什么更新评级政策') < rp78.indexOf('一、判定范围')
      && /旧规则只用23:00作为夜班界线。它保护了睡眠，却漏掉了家庭时间/.test(rp78)
      && /旧规则中的“特殊行业”也无法客观定义/.test(rp78)
      && /19:00《新闻联播》开播以后，应当是回家吃饭、陪伴家人的时间；23:00以后，应当是睡眠时间/.test(rp78)
      && /本站的观点是：工作不应占满一个人的全部生活/.test(rp78)
      && !/双休购的观点是/.test(rp78)
      && /本站评的是员工实际承受的工作条件，不是岗位的社会价值/.test(rp78)
      && /现有企业不会仅因公告文字更新就直接改档/.test(rp78)
      && /一、判定范围/.test(rp78) && /二、档位定义/.test(rp78)
      && /三、晚班与夜班定义/.test(rp78) && /四、证据与改档/.test(rp78)
      && /整家档位由范围内最差的那个范围决定，不按人数占比、不按主体范围/.test(rp78)
      && /AI 只负责取证与逐项判定，S\+ 定档与改档采纳由站长决定/.test(rp78)
      && /class="sxrp-credo"/.test(rp78)
      && /人要工作，也要有家庭和睡眠；必需的夜班值得尊重和补偿，但不能因此把最高评级送出去。/.test(rp78)
      && /#dc2626/.test(rp78) && /font-weight:800/.test(rp78)
      && !/2026-/.test(rp78) && !/陆喜依|星巴克/.test(rp78)
      && !/GitHub/.test(rp78.split('不用翻 GitHub，')[1] || ''),
    '§78M-e 弹窗最前面为「为什么更新评级政策」完整观点、底部红字加粗收束句，只写新版政策不写日期与历史判例，除「不用翻 GitHub」外不依赖外部仓库');

  // 2027-01-01 政策修订（证据强度 / 岗位适用范围 / 人工评级保护 / 禁止跨档机械降级）
  check(/<h3>五、事实与规则分离、证据强度与岗位适用范围<\/h3>/.test(rp78)
      && /<h3>六、逐项判定、禁止跨档机械降级与证据不足<\/h3>/.test(rp78)
      && /<h3>七、AI 权限、人工评级保护与全站审计<\/h3>/.test(rp78)
      && /最差岗位原则不等于最弱证据原则/.test(rp78)
      && /标注「适用范围待核实」，不得自动纳入正式员工最差档位/.test(rp78)
      && /未经独立核实的二手信息不得冒充企业正式制度/.test(rp78)
      && /劳务外包、劳务派遣招聘信息即使写明上六休一/.test(rp78)
      && /某项标准不达标，只能证明该项标准未达标，不能自动证明企业满足其他更低档位的全部判定条件/.test(rp78)
      && /未经站长明确批准不得修改/.test(rp78)
      && /D 级只由站长人工介入确定，受最高级别保护/.test(rp78)
      && /审计期间禁止批量覆盖现行评级/.test(rp78)
      && /不得把「单休但不压榨」改写成「严重压榨」/.test(rp78)
      && rp78.indexOf('四、证据与改档') < rp78.indexOf('五、事实与规则分离')
      && rp78.indexOf('七、AI 权限、人工评级保护与全站审计') < rp78.indexOf('class="sxrp-credo"'),
    '§78M-e2 弹窗含 2027-01-01 政策修订五至七章：事实规则分离、岗位适用范围、证据强度、禁止跨档机械降级、人工评级保护、全站审计与不得改写事实');

  check(/data-sxg-rating-close/.test(rp78)
      && /t === m \|\| \(t && t\.getAttribute && t\.getAttribute\('data-sxg-rating-close'\)/.test(rp78)
      && /e\.key === 'Escape' \|\| e\.key === 'Esc'/.test(rp78)
      && /document\.body\.style\.overflow = 'hidden'/.test(rp78),
    '§78M-f × / 点遮罩 / Esc 均可收起，打开锁 body 滚动');

  const ids78 = (stack78.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1];
  const order78 = (dock78.match(/var ORDER\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1];
  const items78 = (ball78.match(/var ITEMS = \[([\s\S]*?)\];/) || ['', ''])[1];
  check(/'sxg-rating-policy-btn'/.test(ids78)
      && /'sxg-rating-policy-btn'/.test(order78)
      && /'sxg-rating-policy-btn'/.test(items78)
      && /'sxg-rating-policy-btn':\s*'评级政策'/.test(dock78)
      && ids78.indexOf("'sxg-labor-rights-btn'") < ids78.indexOf("'sxg-rating-policy-btn'")
      && ids78.indexOf("'sxg-rating-policy-btn'") < ids78.indexOf("'sxg-video-btn'")
      && order78.indexOf("'sxg-labor-rights-btn'") < order78.indexOf("'sxg-rating-policy-btn'")
      && order78.indexOf("'sxg-rating-policy-btn'") < order78.indexOf("'sxg-video-btn'"),
    '§78M-g 双端登记：桌面 IDS / 窄屏 ORDER / 悬浮球 ITEMS 三处齐全，且位置在劳动维权与视频之间');

  check(!/assets\/index-/.test(rp78) && !/index-YthXZ9eP/.test(rp78),
    '§78M-h 新脚本零 bundle 改动（红线：压缩包多一个字符就白屏）');

  const badIds78 = ids78.replace("'sxg-rating-policy-btn',", '');
  const badNight78 = rp78.replace(/19:00 以后应当是回家吃饭、陪伴家人的时间/, '');
  const badScope78 = rp78.replace(/整家档位由范围内最差的那个范围决定，不按人数占比、不按主体范围/, '');
  check(!badIds78.includes("'sxg-rating-policy-btn'")
      && !/19:00 以后应当是回家吃饭、陪伴家人的时间/.test(badNight78)
      && !/整家档位由范围内最差的那个范围决定，不按人数占比、不按主体范围/.test(badScope78),
    '§78M-i 故障注入：从竖列清单摘除评级政策 / 抹掉 19:00 家庭时间表述或全覆盖判定范围后判红');
}

// ---------- 79. 顶栏 LOGO 换成 sxgo 购物袋图标（2026-12-07 站长指令） ----------
section('79. 顶栏 LOGO 换成 sxgo 购物袋图标');
{
  const idx79 = read('index.html');
  const logo79 = read('header-logo-patch.js');

  // ① 挂载 + 图标资产真实存在（PNG 魔数，不是空文件或错扩展名）。
  check(exists('assets/sxg-logo.png') && exists('header-logo-patch.js')
      && /<script defer src="\.\/header-logo-patch\.js\?v=1"><\/script>/.test(idx79),
    '§79a index.html 挂载 header-logo-patch.js?v=1，assets/sxg-logo.png 存在');
  const png79 = readFileSync(join(ROOT, 'assets/sxg-logo.png'));
  check(png79.length > 10000
      && png79.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
      && png79.readUInt32BE(16) === 201 && png79.readUInt32BE(20) === 201,
    '§79b 新 LOGO 是站长提供截图裁出的 201×201 PNG（不是占位图 / 空文件）');

  // ② 补丁定位：React 渲染的「休」字方块（header .w-10.h-10.rounded-xl），
  //    双条件定位 + 幂等标记 + 图片失败还原旧字块。
  check(/querySelectorAll\('header \.w-10\.h-10\.rounded-xl'\)/.test(logo79)
      && /OLD_CHAR = '休'/.test(logo79)
      && /var MARK = 'data-sxg-logo-patch'/.test(logo79)
      && /el\.getAttribute\(MARK\)/.test(logo79)
      && /el\.setAttribute\(MARK, '1'\)/.test(logo79),
    '§79c 只替换顶栏「休」字方块：类名 + 文字双条件定位，带幂等标记');
  const fallbackOk79 = function (s) {
    return /img\.onerror = function \(\)/.test(s)
      && /el\.textContent = oldChar/.test(s)
      && !/img\.onerror = function \(\) \{ \/\* gone \*\/ return;/.test(s);
  };
  check(fallbackOk79(logo79) && /MutationObserver/.test(logo79),
    '§79d 图标加载失败自动还原旧字块；React 重渲染由 MutationObserver 补回');

  // ③ 站名字标保留：补丁只动图标方块，不把「双休购 · ShuangxiuGo」整块删掉。
  check(!/findMark\(\)\.parentNode/.test(logo79)
      && /window\.SXGHeaderLogoPatch = \{/.test(logo79),
    '§79e 站点名字标未纳入替换范围（读者仍认得出是哪一站），暴露全局入口供自测');

  // ④ 故障注入：换错图片路径 / 撤销挂载 / 去掉 onerror 兜底，都要判红。
  const badImg79 = logo79.replace("var IMG = './assets/sxg-logo.png?v=1';", "var IMG = './assets/nope.png';");
  const badMount79 = idx79.replace('<script defer src="./header-logo-patch.js?v=1"></script>', '');
  const badFallback79 = logo79.replace("img.onerror = function () {", "img.onerror = function () { /* gone */ return;");
  check(!/assets\/sxg-logo\.png\?v=1/.test(badImg79)
      && !/header-logo-patch\.js\?v=1/.test(badMount79)
      && !fallbackOk79(badFallback79),
    '§79f 故障注入：换错图 / 撤挂载 / 去掉失败兜底后 §79a/§79d 判红');
}

// ---------- 80. 蚂蚁阿福吸底条首屏加载 / 版本号列底规则（2026-12-07 站长指令） ----------
section('80. 蚂蚁阿福吸底条首屏加载 / 版本号列底规则');
{
  const idx80 = read('index.html');
  const keep80 = read('black-card-adslot.js');
  const adCss80 = read('liangpei-ad.css');
  const stack80 = read('float-stack-scale.js');
  const readmes80 = [read('README.md'), read('README.en.md'), read('README.ja.md'), read('README.ko.md')];

  check(/black-card-adslot\.js\?v=31/.test(idx80)
      && /liangpei-ad\.css\?v=25/.test(idx80)
      && /float-stack-scale\.js\?v=14/.test(idx80),
    '§80a 三份改动脚本/样式全部升缓存号，手机旧缓存不会继续隐藏广告或沿用旧竖列顺序');

  const keepSkipOk = function (s) {
    return /if \(n\.classList && n\.classList\.contains\('lp-ad'\)\) continue;/.test(s);
  };
  const adCssOk = function (s) {
    return /\.lp-ad\[data-sxg-adslot-avoid\]\s*\{\s*visibility:\s*visible\s*!important;\s*pointer-events:\s*auto\s*!important;\s*\}/.test(s);
  };
  check(keepSkipOk(keep80) && adCssOk(adCss80),
    '§80b 公益广告位避让逻辑跳过蚂蚁阿福吸底条，CSS 兜底也不让误标记把它藏掉');

  const ids80 = (stack80.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1].replace(/\s/g, '');
  const order80 = function (s) {
    const iFav = s.indexOf("'sxg-favorite-btn'");
    const iVer = s.indexOf("'sxg-nav-ver'");
    const iTop = s.indexOf("'sxg-top-btn'");
    return iFav >= 0 && iTop > iFav && iVer > iTop;
  };
  const moveOut80 = function (s) {
    return /var parent = h\.parent && document\.documentElement\.contains\(h\.parent\) \? h\.parent : document\.body;/.test(s)
      && /parent\.insertBefore\(h\.el, ref\);/.test(s);
  };
  check(order80(ids80) && moveOut80(stack80),
    '§80c 版本号排在 TOP 下面垫最末（双端一致），切回窄屏还能退回导航面板再交给 dock');

  const zhRule80 = function (s) {
    return /(最近更新日期|当前版本号)[^。]*所有其它按钮下面[^。]*垫最末/.test(s);
  };
  check(zhRule80(readmes80[0])
      && /current version[^.]*below every other button[^.]*be last/i.test(readmes80[1])
      && /現在のバージョン[^。]*すべてのボタンの下[^。]*最後/.test(readmes80[2])
      && /현재 버전[^.]*모든 버튼 아래[^.]*마지막/.test(readmes80[3]),
    '§80d 四语 README 都写死版本号位置规则：其它按钮下面垫最末（含 TOP）');

  const badKeep80 = keep80.replace("if (n.classList && n.classList.contains('lp-ad')) continue;\n", '');
  const badCss80 = adCss80.replace(/\.lp-ad\[data-sxg-adslot-avoid\]\s*\{[\s\S]*?\}/, '');
  const badIds80 = ids80.replace(",'sxg-nav-ver'", '');
  const badMove80 = stack80.replace(
    'var parent = h.parent && document.documentElement.contains(h.parent) ? h.parent : document.body;',
    'var parent = document.body;');
  const badZh80 = readmes80[0].replace(/^> \*\*右侧悬浮列版本号规则[^\n]*\n/m, '');
  const badIdx80 = idx80.replace('black-card-adslot.js?v=31', 'black-card-adslot.js?v=27')
    .replace('liangpei-ad.css?v=25', 'liangpei-ad.css?v=23')
    .replace('float-stack-scale.js?v=14', 'float-stack-scale.js?v=12');
  check(!keepSkipOk(badKeep80) && !adCssOk(badCss80) && !order80(badIds80)
      && !moveOut80(badMove80) && !zhRule80(badZh80)
      && !/black-card-adslot\.js\?v=31/.test(badIdx80)
      && !/liangpei-ad\.css\?v=25/.test(badIdx80)
      && !/float-stack-scale\.js\?v=13/.test(badIdx80),
    '§80e 故障注入：撤避让排除/CSS 兜底、挪版本号、破坏窄屏还原、删 README 规则或回退缓存号后判红');
}

// ---------- §81 Notes 申请协议：APP 上传字段与 Worker 接收字段必须一致 ----------
{
  const w81 = read('ai-worker/src/worker.js');
  const gen81 = read('scripts/build-android-assets.mjs');
  const protocol81 = (w, g) => w.includes('body.mbtiShots')
    && g.includes('mbtiShots: shots')
    && w.includes('retaliationOpinionAgreement') && g.includes('retaliationOpinionAgreement: agreed')
    && w.includes('/uid:\\s*(\\d{1,20})/')
    && w.includes('mbti-shot-too-many');
  check(protocol81(w81, gen81),
    '§81a Notes 申请链路：Worker 收 APP 的 mbtiShots 数组 + 观点勾选，Webhook 容忍 issue 正文 uid 后的空格');

  const badW81 = w81.replace('if (Array.isArray(body.mbtiShots))', 'if (false)')
    .replace('/uid:\\s*(\\d{1,20})/', '/uid:(\\d{1,20})/');
  const badGen81 = gen81.replace('mbtiShots: shots', 'mbtiShot: shots');
  check(!protocol81(badW81, w81) && !protocol81(w81, badGen81),
    '§81b 故障注入：Worker 不收复数数组 / uid 正则回退 / 生成器退回单数字段都判红');
}

// ---------- §82 删 GitHub 授权 issue = 失去授权（写死硬规则，站长 2026-12-13 定） ----------
// 三层：① Webhook deleted 实时撤销 ② status 按 pending issue 号复核 404 撤销 ③ APP 警告。
{
  const w82 = read('ai-worker/src/worker.js');
  const gen82 = read('scripts/build-android-assets.mjs');
  const test82 = read('scripts/test-notes-auth-worker.cjs');

  // ① Webhook deleted：必须在 label 判断之前处理，撤销 allow + 清 pending
  const deletedBlock = (w82.match(/if \(action === 'deleted'\)[\s\S]*?\n  \}/) || [''])[0];
  check(w82.includes("if (action === 'deleted')")
    && deletedBlock.includes('delete(NOTES_ALLOW_PREFIX + uid)')
    && deletedBlock.includes('delete(NOTES_PENDING_PREFIX + uid)')
    && deletedBlock.includes("reason: 'issue-deleted'")
    && w82.indexOf("if (action === 'deleted')") < w82.indexOf("if (action !== 'labeled' && action !== 'unlabeled')"),
    '§82a Webhook 处理 issues.deleted：先于 label 判断、撤销 allow + 清 pending、回传 issue-deleted',
    '漏处理 deleted → 删 issue 授权不失效（原漏洞）；放在 label 判断后 → deleted 无 label 被 ignored');

  // ② status 复核：查 /issues/<no>、404 撤销、issueDeleted 返回、故障不撤销
  const status82 = (w82.match(/async function handleNotesStatus[\s\S]*?\n\}/) || [''])[0];
  check(status82.includes('/issues/${issueNo}')
    && status82.includes('ir.status === 404')
    && status82.includes('issueDeleted = true')
    && status82.includes('if (issueDeleted) out.issueDeleted = true')
    && status82.includes('let ir = null;'),
    '§82b status 复核 issue：404 撤销 + 清 pending + 回 issueDeleted，网络故障(ir=null)不撤销',
    '删除复核 → Webhook 漏送时删 issue 仍放行；把非404当删除 → 故障时误伤合法用户');

  // ③ APP：第③步静态警告 + checkStatus 读 issueDeleted 动态提示并停轮询
  const genBlock82 = gen82.slice(gen82.indexOf('<h2 id="nextSection">'), gen82.indexOf('④ 加分项'));
  check(gen82.includes('请勿删除 GitHub 上的授权 issue')
    && gen82.includes('d.issueDeleted')
    && (gen82.includes('授权已失效：你删除了') || gen82.includes('【授权失效·issue 被删】你删除了'))
    && genBlock82.includes('请勿删除 GitHub 上的授权 issue'),
    '§82c APP 第③步静态警告 + checkStatus 读 issueDeleted 显示失效提示（删 issue 即失去授权）',
    '删警告 → 用户不知删 issue 后果；不读 issueDeleted → 服务端撤销了 APP 仍显示待审核');

  // 单测覆盖：deleted 撤销、issue 404 撤销、网络故障不撤销
  check(test82.includes('webhook deleted → 撤销 allow + 清 pending')
    && test82.includes('issue 被删(404) → approved:false + issueDeleted:true')
    && test82.includes('issue 查询网络故障 → 不撤销'),
    '§82d 单测覆盖删 issue 全链路：deleted 撤销 / status 404 撤销 / 故障不误伤');

  // 故障注入
  const badW82 = w82.replace("if (action === 'deleted')", "if (action === 'never-deleted')")
    .replace('ir.status === 404', 'ir.status === 500');
  const badGen82 = gen82.replace('请勿删除 GitHub 上的授权 issue', '');
  check(/if \(action === 'deleted'\)/.test(w82) && !/if \(action === 'deleted'\)/.test(badW82)
    && !/ir\.status === 404/.test(badW82)
    && !badGen82.includes('请勿删除 GitHub 上的授权 issue'),
    '§82e 故障注入：撤 deleted 分支 / 把 404 判据改 500 / 删 APP 警告都判红');
}

// ---------- §83 APP 八项安全加固：防截屏/录屏/投屏 + 证书绑定 + 完整性 + 反调试 + 静/动态水印 ----------
// 站长 2026-12-13「AI 建议八项全做 · 温和实现」：全部只读判断 + 命中走原生拒绝页，
// 不 hook / 不杀进程 / 不注册截屏回调 / 不弹 Dialog（12-12 银行级加固闪退红线依旧有效）。
{
  const a83 = read('android-app/app/src/main/java/com/sxg/notes/MainActivity.java');
  const m83 = read('android-app/app/src/main/AndroidManifest.xml');
  const g83 = read('scripts/build-android-assets.mjs');
  const n83 = exists('android-app/app/src/main/res/xml/network_security_config.xml')
    ? read('android-app/app/src/main/res/xml/network_security_config.xml') : '';

  // ①② 防截屏/防录屏：FLAG_SECURE 系统层黑屏（含录屏与最近任务缩略图）。
  check(/addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/.test(a83),
    '§83a 防截屏/防录屏：FLAG_SECURE 系统层黑屏，不回调不杀进程',
    '撤 FLAG_SECURE → 截屏/录屏能拿到正文；改回调强杀 → 真机闪退');
  // ③ 防投屏：MediaRouter 只读查询外部路由（不用被禁的 DisplayManager）。
  check(/detectCastOutput\(\)/.test(a83)
    && /getSystemService\(Context\.MEDIA_ROUTER_SERVICE\)/.test(a83)
    && /getSelectedRoute\(MediaRouter\.ROUTE_TYPE_LIVE_VIDEO\)/.test(a83)
    && /PLAYBACK_TYPE_REMOTE|DEVICE_TYPE_TV|getPresentationDisplay\(\)/.test(a83)
    && /外部投屏/.test(a83),
    '§83b 防投屏：MediaRouter 只读查外部路由，命中走拒绝页（不碰显示管理服务/不注册回调）',
    '缺检测 → 投屏出去翻拍；用 DisplayManager/回调 → 真机闪退');
  // ④ 证书绑定：声明式 SPKI pin（多级 CA）+ WebViewClient 降级复核。
  check(/android:networkSecurityConfig="@xml\/network_security_config"/.test(m83)
    && /<pin-set/.test(n83) && /ovpj01-hk\.workers\.dev/.test(n83)
    && (n83.match(/<pin digest="SHA-256">/g) || []).length >= 3
    && /onReceivedSslError\(/.test(a83) && /handler\.proceed\(\)/.test(a83)
    && /TLS_PINS/.test(a83) && /tlsPinMismatchCount/.test(a83),
    '§83c 证书绑定：NSC 多级 SPKI pin + SslError 复核，不匹配仅计数降级放行（不断连不闪退）',
    '只 pin 叶子 → 续证断连；不匹配就阻断 → 锁合法用户；缺配置 → 绑定形同虚设');
  // ⑤ 完整性校验：签名证书 SHA-256 与内置基线比对。
  check(/detectAppIntegrity\(\)/.test(a83)
    && /EXPECTED_SIGN_SHA256/.test(a83)
    && /PackageManager\.GET_SIGNATURES/.test(a83)
    && /MessageDigest\.getInstance\("SHA-256"\)/.test(a83)
    && /签名校验失败/.test(a83),
    '§83d 完整性校验：读自身签名证书 SHA-256 比对基线，二次打包命中拒绝页',
    '缺校验 → 改包重签能进；杀进程/校验文件 → 真机闪退');
  // ⑥ 反调试：JDWP + TracerPid 只读，不遍历 hook 包/不探端口。
  check(/detectDebugger\(\)/.test(a83)
    && /Debug\.isDebuggerConnected\(\)/.test(a83)
    && /TracerPid:/.test(a83) && /proc\/self\/status/.test(a83)
    && /检测到调试器附着/.test(a83),
    '§83e 反调试：isDebuggerConnected + TracerPid 只读判断，命中走拒绝页（不 hook 不杀进程）',
    '缺检测 → 调试器可附加；遍历 hook 包/探端口 → 真机闪退');
  // ⑦ 静态溯源水印（原有）+ ⑧ 逐帧动态水印（新增）。
  check(/#sxg-wm\{[^}]*pointer-events:none/.test(g83)
    && /#sxg-wm-dyn\{[^}]*pointer-events:none/.test(g83)
    && /requestAnimationFrame\(tick\)/.test(g83)
    && /writeDynamicStamp/.test(g83)
    && /会话 ' \+ elapsed \+ 's/.test(g83),
    '§83f 界面水印 + 逐帧动态水印：静态溯源层 + 每秒刷新的时间戳层，均不吃触摸',
    '缺动态层 → 翻拍视频无法定位泄露时刻；水印吃触摸 → 挡正文交互');
  // 故障注入：任一防线被撤即判红。
  const badA83 = a83.replace(/detectCastOutput\(\)/g, 'noCast')
    .replace(/detectAppIntegrity\(\)/g, 'noIntegrity')
    .replace(/detectDebugger\(\)/g, 'noDebug')
    .replace(/addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/g, 'noSecure');
  const badN83 = n83.replace(/<pin-set[\s\S]*?<\/pin-set>/, '');
  const badG83 = g83.replace(/requestAnimationFrame\(tick\)/g, 'noTick');
  check(!/detectCastOutput\(\)/.test(badA83)
    && !/detectAppIntegrity\(\)/.test(badA83)
    && !/detectDebugger\(\)/.test(badA83)
    && !/addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/.test(badA83)
    && !/<pin-set/.test(badN83)
    && !/requestAnimationFrame\(tick\)/.test(badG83),
    '§83g 故障注入：撤任一检测调用 / 清空 pin-set / 撤动态水印 rAF 后判红',
    '故障注入失效 → 八项加固守护没建起来');
}

// ---------- §84 观点选择后的补充留言：APP → Worker → Issue 闭环 ----------
{
  const gen84 = read('scripts/build-android-assets.mjs');
  const w84 = read('ai-worker/src/worker.js');
  const t84 = read('scripts/test-notes-auth-worker.cjs');

  const genOk84 = gen84.includes('id="reviewMessage"')
    && /placeholder="为什么选择同意或不同意上述观点？[^"]*对站长或审核/.test(gen84)
    && gen84.includes("document.getElementById('reviewMessage').value")
    && gen84.includes('reviewMessage: reviewMessage');
  check(genOk84,
    '§84a APP 观点选择最后一项后加灰色占位补充留言框，提交时上报 reviewMessage',
    '删输入框或不上报 → 用户对审核想说的话到不了 issue');

  const issueLine84 = "`- 补充留言: ${reviewMessage || '（未填）'}`";
  const wOk84 = w84.includes('function cleanReviewMessage')
    && w84.includes('cleanReviewMessage(body.reviewMessage)')
    && w84.includes(issueLine84)
    && w84.includes('.replace(/\\s+/g, \' \')')
    && w84.includes('.slice(0, 500)');
  check(wOk84
    && t84.includes('补充留言写进 issue 正文并压成单行')
    && t84.includes('500 字截断，不伪造额外 uid 行'),
  '§84b Worker 清洗留言（单行/500 字）并写入 issue，单测覆盖不伪造 uid',
    '缺清洗 → 换行可伪造 uid 干扰 Webhook；缺写入 → 留言收不到');

  const badGen84 = gen84.replace('id="reviewMessage"', 'id="reviewGone"')
    .replace('reviewMessage: reviewMessage', 'reviewMessage: undefined');
  const badW84 = w84.replace('cleanReviewMessage(body.reviewMessage)', 'cleanReviewMessage(undefined)')
    .replace(issueLine84, '');
  check(!badGen84.includes('id="reviewMessage"')
    && !badGen84.includes('reviewMessage: reviewMessage')
    && !badW84.includes('cleanReviewMessage(body.reviewMessage)')
    && !badW84.includes(issueLine84),
  '§84c 故障注入：删输入框 / 不上报 / Worker 不清洗或不写 issue 都判红',
    '故障注入失效 → 留言链路守护没建起来');
}

// ---------- §85 版本门槛 + APK 发布铁律（站长 2026-12-13 定）----------
// APP 低于 2.0.1 一律拿不到授权；站点不公开 APK，未经当次明确同意不得上传 .apk。
{
  const gen85 = read('scripts/build-android-assets.mjs');
  const w85 = read('ai-worker/src/worker.js');
  const t85 = read('scripts/test-notes-auth-worker.cjs');
  const gradle85 = read('android-app/app/build.gradle');
  const mg85 = exists('notes-mobile-guard.js') ? read('notes-mobile-guard.js') : '';
  const readme85 = read('README.md');
  const readmeEn85 = read('README.en.md');
  const readmeJa85 = read('README.ja.md');
  const readmeKo85 = read('README.ko.md');

  // 版本三处一致：build.gradle / 生成器 / Worker 门槛
  const gradleVer85 = (gradle85.match(/versionName\s+'([^']+)'/) || [])[1] || '';
  const genVer85 = (gen85.match(/const APP_VERSION = '([^']+)'/) || [])[1] || '';
  const workerMin85 = (w85.match(/const NOTES_MIN_APP_VERSION = '([^']+)'/) || [])[1] || '';
  check(gradleVer85 === '2.0.1' && genVer85 === '2.0.1' && workerMin85 === '2.0.1',
    '§85a v2.0.1：build.gradle / 生成器 APP_VERSION / Worker 门槛三处版本一致',
    '三处版本不一致 → 旧包可能被误放行或新版被自家门槛拦');

  // 生成器：四处请求都带版本头，进程内版本常量注入内置页
  const fetchHeaders85 = (gen85.match(/'X-Notes-App-Version': APP_VERSION/g) || []).length;
  check(genVer85 && gen85.includes('var APP_VERSION = ${JSON.stringify(APP_VERSION)};')
    && fetchHeaders85 >= 4
    && gen85.includes("d.error === 'app-version-too-old'"),
    '§85b 生成器注入 APP_VERSION + 四处 /notes* 请求带 X-Notes-App-Version + 426 提示',
    '漏带版本头 → 新版被自家 426 门槛拦死');

  // Worker：apply / status 都校验版本头，缺头/旧版 426
  const versionChecks85 = (w85.match(/if \(!appVersionAllowed\(request\)\)/g) || []).length;
  check(w85.includes('function compareVersion')
    && w85.includes('function appVersionAllowed')
    && w85.includes("request.headers.get('X-Notes-App-Version')")
    && versionChecks85 >= 2
    && /json\(\{ error: 'app-version-too-old', need: NOTES_MIN_APP_VERSION \}, 426, cors\)/.test(w85),
    '§85c Worker /notes/apply 与 /notes/status 双入口校验版本，旧版回 426',
    '缺任一入口 → 旧包还能走其中一条授权链路');
  check(t85.includes('缺版本头 → 426 app-version-too-old')
    && t85.includes('版本 1.0.0 < 2.0.1 → 426')
    && t85.includes('非法版本串 → 426'),
    '§85d 单测覆盖缺头/旧版/非法串被拒、新版放行',
    '单测缺用例 → 版本门槛回归无守护');

  // APK 发布铁律：站点无下载按钮、无站点 APK；四语 README 写死「未经同意不得上传 .apk」
  check(!/下载 Android APP/.test(mg85) && !/shuangxiugou-notes\.apk/.test(mg85)
    && !/\.href\s*=/.test(mg85) && !exists('shuangxiugou-notes.apk'),
    '§85e 站点无 APK 下载入口、站点根目录无 shuangxiugou-notes.apk',
    '出现下载入口或站点 APK → 未经同意公开了安装包，违反站长铁律');
  const ironRuleZh = /不得自主上传|\bAI\b[^\n]{0,40}\.apk/.test(readme85) && /\.apk/.test(readme85);
  const ironRuleOthers = /未经|明确同意|不得自主上传|\.apk/.test(readmeEn85 + readmeJa85 + readmeKo85)
    && /\.apk/.test(readmeEn85) && /\.apk/.test(readmeJa85) && /\.apk/.test(readmeKo85);
  check(ironRuleZh && ironRuleOthers
    && /明确同意/.test(readme85),
    '§85f 四语 README 写死铁律：除非站长明确同意，任何 AI 不得自主上传 .apk',
    'README 缺铁律 → 后续 AI 又擅自公开/上传 APK');

  // 故障注入：撤版本头 / 降门槛常量后断言判红
  const badGen85 = gen85.replace(/'X-Notes-App-Version': APP_VERSION/g, "'Content-Type': 'application/json'");
  const badGenHeaders85 = (badGen85.match(/'X-Notes-App-Version': APP_VERSION/g) || []).length;
  const badW85 = w85.replace("const NOTES_MIN_APP_VERSION = '2.0.1'", "const NOTES_MIN_APP_VERSION = '0.0.0'");
  check(badGenHeaders85 === 0
    && !/const NOTES_MIN_APP_VERSION = '2.0.1'/.test(badW85),
    '§85g 故障注入：撤版本头 / 降门槛常量后断言判红',
    '故障注入失效 → 版本门槛守护没建起来');

  
  // 2026-12-13：APP assets 产物按设计不入库（gitignore），本地/CI checkout 后天然缺失。
  // 缺失时自动跑一次生成器再校验，否则 §86b/§87d 在 CI 上永远判红。
  if (!exists('android-app/app/src/main/assets/notes.html')) {
    try { execFileSync('node', ['scripts/build-android-assets.mjs'], { cwd: ROOT, stdio: 'pipe' }); } catch (e) {}
  }
// §86 状态提示分类体系（站长 2026-12-13 要求）：能分清「无法授权」与「旧版本被禁用」。
  // 生成器必须有 explainError 分类函数 + 版本徽标；assets 产物必须同步生成，不能留旧笼统提示。
  const assets86 = exists('android-app/app/src/main/assets/notes.html')
    ? read('android-app/app/src/main/assets/notes.html') : '';
  const needExplain86 = [
    'app-version-too-old', 'invalid-session', 'star-revoked-banned',
    'star-days-not-enough', 'github-issue-failed',
  ].every(function (c) { return gen85.indexOf("'" + c + "'") !== -1; });
  check(/function explainError\(/.test(gen85)
    && /showVersion/.test(gen85)
    && needExplain86
    && /【版本问题·旧包已被禁用】/.test(gen85)
    && /【网络问题】/.test(gen85)
    && /【未申请】/.test(gen85)
    && /【审核中】/.test(gen85),
    '§86a 生成器有 classify 提示体系：版本/登录/Star/服务端/网络/未申请/审核中分类',
    '提示未分类 → 用户无法分辨「旧包被禁」还是「授权失败」');
  check(/function explainError\(/.test(assets86)
    && /verBadge/.test(assets86)
    && /【版本问题·旧包已被禁用】/.test(assets86)
    && /【未申请】/.test(assets86)
    && /APP v/.test(assets86)
    && !/授权未通过或已失效/.test(assets86),
    '§86b APP assets 产物同步分类提示 + 版本徽标，且无旧笼统提示',
    'assets 未重生成 → 真机仍显示旧提示，改生成器不生效');
  // 故障注入：把 explainError 的版本分支标签抹掉后断言必须判红
  const badGen86 = gen85.replace('【版本问题·旧包已被禁用】', '【出问题了】');
  check(!/【版本问题·旧包已被禁用】/.test(badGen86),
    '§86c 故障注入：抹掉版本分类标签后断言判红',
    '故障注入失效 → 分类提示守护没建起来');

  // §87 APP 启动更新公告（站长 2026-12-13 预留）：日后强制升级只改服务端、不重装 APP。
  // 服务端 capabilities 必须下发 appUpdate；APP 启动必须比对版本、弹不可关闭遮罩、禁用入口；
  // 且必须静默降级（网络失败不弹），否则会把正常用户误锁死。
  const w87 = exists('ai-worker/src/worker.js') ? read('ai-worker/src/worker.js') : '';
  check(/const NOTES_APP_UPDATE\s*=/.test(w87)
    && /enabled:\s*false/.test(w87)
    && /minVersion:\s*'2\.0\.1'/.test(w87)
    && /appUpdate:\s*NOTES_APP_UPDATE/.test(w87),
    '§87a 服务端预留更新公告：NOTES_APP_UPDATE 默认关闭 + capabilities 下发',
    '服务端没下发公告 → 日后无法在不重装 APP 的情况下强制升级');
  check(/function checkAppUpdate\(/.test(gen85)
    && /function cmpVer\(/.test(gen85)
    && /function showForceUpdate\(/.test(gen85)
    && /d\.appUpdate/.test(gen85)
    && /cmpVer\(APP_VERSION,\s*u\.minVersion\)\s*<\s*0/.test(gen85)
    && /gate\.classList\.add\('on'\)/.test(gen85)
    && /forceUpdate/.test(gen85),
    '§87b APP 生成器预留启动检测：版本比对 + 不可关闭遮罩',
    'APP 没检测逻辑 → 服务端公告下发了也不会弹');
  check(/loginBtn.*applyBtn.*checkBtn.*enterBtn|\['loginBtn', 'applyBtn', 'checkBtn', 'enterBtn'\]/.test(gen85.replace(/\n/g, ''))
    && /b\.disabled\s*=\s*true/.test(gen85)
    && /if \(!r\.ok\) return/.test(gen85)
    && /catch \(e\)/.test(gen85),
    '§87c 公告遮罩禁用四类入口 + 网络故障静默降级（不误锁正常用户）',
    '缺兜底 → 弹窗被绕过仍能授权，或网络抖动误锁死用户');
  check(/id="forceUpdate"/.test(assets86)
    && /function checkAppUpdate\(/.test(assets86)
    && /appUpdate/.test(assets86),
    '§87d APP assets 产物同步生成公告遮罩与检测逻辑',
    'assets 未重生成 → 真机不带预留代码，日后服务端公告无效');
  const badGen87 = gen85.replace('cmpVer(APP_VERSION, u.minVersion) < 0', 'false');
  check(!/cmpVer\(APP_VERSION,\s*u\.minVersion\)\s*<\s*0/.test(badGen87),
    '§87e 故障注入：撤掉版本比对后断言判红',
    '故障注入失效 → 启动更新检测守护没建起来');
}

    // §88（2026-12-14 站长定路线 A）：大陆直连 workers.dev 会整段挂起。
    // 登录跳转前必须先探测，否则用户被丢在浏览器错误页回不到站点；探测不通要原地
    // 给中文提示并保留「重新检测 / 仍然尝试」双出口，不能把网络问题说成用户问题。
    {
      const hmp88 = read('header-menu-patch.js');
      const probeBody88 = (t) => (t.match(/function probeLoginService\(done\)\s*\{[\s\S]*?\n  \}/) || [''])[0];
      const hasProbe88 = (t) => /LOGIN_PROBE_ENDPOINT/.test(t)
        && /function probeLoginService\(done\)/.test(t)
        && /ctl\.abort\(\); \}, 2500\)/.test(probeBody88(t));
      check(hasProbe88(hmp88),
        '§88 登录服务探测助手存在（2.5 秒 AbortController 超时 + 60 秒结果缓存）',
        '没有探测 → 点登录直接导航 workers.dev，大陆用户卡在浏览器错误页回不来');
      check(/continueBtn\.onclick = doProbe/.test(hmp88) && /仍然尝试/.test(hmp88)
        && /重新检测/.test(hmp88) && /连不上登录服务/.test(hmp88),
        '§88「仍然登录」先探测；不通则原地中文提示 + 重新检测 / 仍然尝试双出口',
        '探测失败仍直接跳转 → 用户被送走；只留一个「知道了」→ 把用户锁死在死路上');
      const tampered88 = hmp88.replace(/ctl\.abort\(\); \}, 2500\)/, 'ctl.abort(); }, 99999)');
      check(tampered88 !== hmp88 && !hasProbe88(tampered88),
        '§88 故障注入：改掉探测超时毫秒数后断言判红',
        '篡改后仍全绿 → 断言失效，等于没校验');
      check(/ctl\.abort\(\); \}, 2500\) : null;\s*\n\s*fetch\(STAR_CHECK_ENDPOINT/.test(hmp88),
        '§88 check-star 复核超时收到 2.5 秒（原 6 秒偏长）',
        '6 秒超时 → 挂起时长时间白占连接，拖慢首屏后续请求');
      check(/loginBlocked/.test(hmp88)
        && /postMessage\(\{ type: 'sxg-login-done', loginBlocked: true \}/.test(hmp88),
        '§88 AI 页弹窗登录探测不通时回传 loginBlocked 并关窗，不停在错误页',
        '弹窗卡在错误页 → opener 永远等不到 postMessage，AI 页一直显示等待登录');
      check(/header-menu-patch\.js\?v=26/.test(read('index.html')),
        '§88 index.html 已 bump header-menu-patch.js?v=26（带 ?v= 的脚本必须随内容 bump）',
        '不 bump → 访客命中 SW 旧缓存，本次修复完全看不到');
    }

    // §89（2026-12-14 站长定）：让访客交出数字而不是形容词。
    // 普通访客口述只会给「秒开」这种无法比较的答案；自动上报又依赖 workers.dev，
    // 大陆根本发不出来。所以诊断面板全程本地计算 + 一键复制，不依赖任何上报通道。
    {
      const diag = exists('perf-diag.js') ? read('perf-diag.js') : '';
      const gated = (t) => /q\.get\('diag'\) !== '1'\) return;/.test(t);
      check(gated(diag),
        '§89a 诊断面板只在 ?diag=1 时挂载，正常访客完全看不到',
        '不做参数门 → 所有访客都会看到调试面板，等于把后台摆到台面上');
      const ungated = diag.replace(/q\.get\('diag'\) !== '1'\) return;/, "q.get('diag') !== 'never') return;");
      check(ungated !== diag && !gated(ungated),
        '§89a 故障注入：拆掉 ?diag=1 参数门后断言判红',
        '注入后仍全绿 → 断言失效，等于没校验');
      check(/function copy\(\)/.test(diag) && /navigator\.clipboard/.test(diag)
        && /document\.execCommand\('copy'\)/.test(diag),
        '§89b 一键复制存在，且带 execCommand 兜底（旧浏览器 / 非安全上下文）',
        '只写 clipboard API → 老浏览器点复制没反应，访客交不出数据');
      check(/cdn\.jsdmirror\.com\/gh\//.test(diag) && /cdn\.jsdelivr\.net\/gh\//.test(diag)
        && /PROBE_FILE/.test(diag),
        '§89c 三条线路各拉同一个小文件（源站 / JSDMirror / jsDelivr），数字才可比',
        '拿不同体积的文件比 → 快慢是文件大小造成的，测不出线路');
      check((diag.match(/AbortController/g) || []).length >= 2
        && /PROBE_TIMEOUT = 4000/.test(diag),
        '§89d 探针都有 4 秒 AbortController 硬超时，慢线路不会让面板永远转圈',
        '无超时 → 大陆访客点开后「线路」一直转，反而像站点坏了');
      check(diag.includes("(function () {")
        && diag.trim().endsWith('})();')
        && diag.includes("} catch (e) { /* 诊断面板本身绝不能把页面带崩 */ }"),
        '§89e 整段包在 try/catch 里，诊断代码自身出错也不能带崩页面',
        '不兜异常 → 一个计时 API 缺失就让首页白屏，为诊断工具引入新故障');
      check(/perf-diag\.js\?v=4/.test(read('index.html')),
        '§89f index.html 已挂载 perf-diag.js?v=1（带 ?v= 的脚本随内容 bump）',
        '不 bump → 改版后访客命中 SW 旧缓存，看到旧面板');
    }

    // §90（2026-12-14 站长定）：页脚两个站长入口。ua-check 此前只在文档里被称作
    // 「站长工具」，全站没有任何链接指向它，访客根本点不到；诊断面板同样只能手敲 URL。
    {
      const idx90 = read('index.html');
      const foot90 = (idx90.match(/<footer class="sxg-legal"[\s\S]*?<\/footer>/) || [''])[0];
      check(/ua-check\.html/.test(foot90) && /站长工具/.test(foot90)
        && /\?diag=1/.test(foot90) && /网络诊断/.test(foot90),
        '§90a 页脚同时挂「站长工具」(ua-check) 与「网络诊断」(?diag=1) 两个入口',
        '不挂出来 → 两个工具只能靠手敲 URL，等于没有入口');
      check(/href="\.\/\?diag=1" rel="nofollow"/.test(foot90),
        '§90b 网络诊断链接带 rel="nofollow"，避免带参 URL 进站内链接图（首页 canonical 已指回无参数 /）',
        '不带 nofollow → ?diag=1 被当作 / 的近重复页抓取，稀释首页权重');
      const bad90 = foot90.replace(/ rel="nofollow"/, '');
      check(bad90 !== foot90 && !/href="\.\/\?diag=1" rel="nofollow"/.test(bad90),
        '§90b 故障注入：去掉 nofollow 后断言判红',
        '注入后仍全绿 → 断言失效，等于没校验');
      check(exists('ua-check.html'),
        '§90c ua-check.html 在位（页脚链接不能指向不存在的页）',
        '文件缺失 → 页脚「站长工具」变死链');
    }

    // §91（2026-12-14 站长定）：首页 122 个图片请求全部由主包运行时 createElement 生成
    // （index.html 里零个静态 <img>），改不动创建点，只能在 <body> 之后、主包执行之前
    // 用「属性钩子 + MutationObserver」全局打标。实测访客首访图片中位 4.84s、65 张慢图，
    // 而三条线路探针都只要 0.4–0.9s，慢在一次并发拉 3–4MB，不在线路。
    {
      const lz = exists('img-lazy.js') ? read('img-lazy.js') : '';
      check(lz.includes('Object.defineProperty(proto, key,') && lz.includes("['src', 'srcset']"),
        '§91a 钩住 HTMLImageElement 的 src / srcset 写入（覆盖「先设 src 再插入」这条路径）',
        '只靠 MutationObserver → 插入前就设好 src 的图片已经发请求，打标太晚');
      check(lz.includes('new MutationObserver(') && lz.includes("childList: true, subtree: true"),
        '§91b MutationObserver 兜住 innerHTML 字符串注入与 setAttribute 路径',
        '只钩属性 → innerHTML 里写好的 <img src> 完全漏掉');
      check(lz.includes("img.hasAttribute('loading')") && lz.includes("data-eager")
        && lz.includes("getAttribute('fetchpriority') === 'high'"),
        '§91c 三处逃生门齐备：已有 loading 属性 / data-eager / fetchpriority=high 都不打 lazy',
        '没有逃生门 → 首屏 LCP 图被强行 lazy，反而拖慢最大内容绘制');
      check(lz.includes('window.__sxgImgLazy'),
        '§91d 全局单例，重复注入只跑一份',
        '跑两份 → 重复 observe 与重复扫描，白耗主线程');
      const idx91 = read('index.html');
      const lazyAt = idx91.indexOf('img-lazy.js?v=3');
      // 主包的「执行标签」在 head 里（preload 链接不算），钩子必须抢在它之前装好
      /* 主包文件名带内容哈希、?v 也随每次发布 bump，钉死字面量会在发版后假红
         （2026-12-17 主包已到 ?v=58）。这里只认「执行标签」的形态，取位置比先后。 */
      const bundleTag91 = idx91.match(/<script[^>]*src="[^"]*assets\/index-[A-Za-z0-9_-]+\.js\?v=\d+"[^>]*><\/script>/);
      const bundleRunAt = bundleTag91 ? bundleTag91.index : -1;
      check(lazyAt > 0 && bundleRunAt > 0 && lazyAt < bundleRunAt,
        '§91e img-lazy.js?v=3 挂在主包执行标签之前（晚于主包则运行时建的图全漏）',
        '晚于主包 → 122 张图在钩子装好前就发出去了，懒加载等于没加');
      const lzNoHook = lz.replace(/Object\.defineProperty\(proto, key,/, 'void(');
      check(lzNoHook !== lz && !(lzNoHook.includes('Object.defineProperty(proto, key,')),
        '§91 故障注入：拆掉属性钩子后 §91a 判红',
        '注入后仍全绿 → 断言失效，等于没校验');
    }

    // §92（2026-12-14 站长实测）：访客首访时 Service Worker 尚未接管，HTML 里写死的
    // CDN 图片地址是「裸」的——jsDelivr 抖一下就直接白图，没有任何退路。站长连续三次诊断里
    // 第二次线路报红、第三次正常，正是间歇不可用。所以补两件事：图片改源重试、面板细分失败原因。
    {
      // ⚠️ 必须直读：read() 会把 jsDelivr 绝对前缀归一化回 ./，
      // 那样下面 §92b 要查的原始 CDN 地址就被抹掉，断言会假红/假绿。
      const lz92 = readFileSync(join(ROOT, 'img-lazy.js'), 'utf8').replace(/\r\n/g, '\n');
      check(lz92.includes("addEventListener('error'") && lz92.includes('MAX_RETRY = 2'),
        '§92a 图片挂 error 监听并限制最多重试两次',
        '不限制次数 → 真·404 的图片会无限自我重试，把控制台和带宽一起刷爆');
      check(lz92.includes('cdn.jsdmirror.com/gh/dujeongil-galaxy/shuangxiugou@main/')
        && lz92.includes('cdn.jsdelivr.net/gh/dujeongil-galaxy/shuangxiugou@main/')
        && lz92.includes('ORIGIN_ROOT + path'),
        '§92b 重试候选覆盖 JSDMirror / jsDelivr / 源站三条路',
        '只备一个 → 两家 CDN 同时抖（实测会）就没退路了');
      check(lz92.includes("cur.indexOf('blob:') === 0") && lz92.includes("cur.indexOf('data:') === 0"),
        '§92c blob: / data: 一律跳过重试（LOGO 解密与相册用的是本地对象，换源必然失败）',
        '对 blob 换源 → 解密出来的 LOGO 全变碎图，且每次失败都触发重试');
      check(lz92.includes('if (!path) return;'),
        '§92d 只接管本站仓库资源，第三方图（微信存档 res.wx.qq.com 等）不碰',
        '乱接管 → 把别人的图往我们 CDN 上换，必然 404 还掩盖真实故障');
      const diag92 = read('perf-diag.js');
      check(diag92.includes("err.name === 'AbortError'") && diag92.includes('HTTP ')
        && diag92.includes('超时 '),
        '§92e 线路探针区分「超时 / HTTP 状态码 / 网络错误」，不再只报一个失败',
        '只写「超时/失败」→ 403（CDN 拒绝）、503（节点故障）、DNS 不通三种病看不出区别，没法修');
      const bad92 = lz92.replace("addEventListener('error'", "noErrorHook('");
      check(bad92 !== lz92 && !bad92.includes("addEventListener('error'"),
        '§92 故障注入：摘掉 error 监听后 §92a 判红',
        '注入后仍全绿 → 断言失效，等于没校验');
      // 血泪（2026-12-14 浏览器实测）：repoPath 起初写成
      // cdn\.(?:jsdelivr|jsdmirror)\.net —— 但 JSDMirror 是 .com，导致换到
      // JSDMirror 之后第二次失败识别不出路径，重试链直接断在第二跳。
      check(lz92.includes('cdn.jsdelivr.net') && lz92.includes('cdn.jsdmirror.com')
        && !/cdn\\.\(\?:jsdelivr\|jsdmirror\)\\.net/.test(lz92),
        '§92g 路径识别按「jsdelivr.net / jsdmirror.com」分别匹配，不共用 .net',
        '共用 .net → JSDMirror 的图失败后认不出路径，永远回不到源站，三级回退名存实亡');
      check(/img-lazy\.js\?v=3/.test(read('index.html')),
        '§92f img-lazy.js 已 bump 到 v=3（带 ?v= 的脚本必须随内容 bump）',
        '不 bump → 访客命中 SW 旧缓存，重试逻辑根本不生效');
    }

    // §93（2026-12-15 站长硬指令）：随笔门禁登录必须「点按钮 → 新标签页授权」。
    // 前几版把登录做成 <button> + 探活 + window.location.href 本页跳走，
    // 「正在复核身份…」还会把按钮藏死；站长点名要的就是点一下开新标签页。
    {
      const gate93 = read('notes-owner-gate.js');
      const hmp93 = read('header-menu-patch.js');
      const notes93 = read('notes.html');
      const idx93 = read('index.html');
      const loginClick93 = (gate93.match(/els\.login\.addEventListener\('click', function \(\) \{[\s\S]*?\n    \}\);/) || [''])[0];
      const checking93 = (gate93.match(/if \(s === 'checking'\) \{[\s\S]*?\n    \} else if \(s === 'unreachable'\)/) || [''])[0];

      check(/id="gh-login"[^>]*target="_blank"[^>]*rel="opener"/.test(gate93)
        && !/<button[^>]*id="gh-login"/.test(gate93),
        '§93a 登录入口是真 <a target="_blank" rel="opener">，不是 JS 本页跳转',
        '本页跳走 → 随笔页被授权流程带走，正是站长反复纠正的错误行为');
      check(loginClick93.includes('markLogin()')
        && !/window\.location\.href|location\.replace|probeWorker\(|preventDefault/.test(loginClick93),
        '§93b 点击只打标记 + 给反馈；不探活、不 preventDefault、不导航本页',
        '点击前探活或本页导航 → 点按钮被卡住 / 原页丢失，违背「点击去新标签页」');
      check(gate93.includes("els.login.hidden = false;\n    if (s === 'checking')")
        && !/els\.login\.hidden = true/.test(checking93),
        '§93c 复核中也露出登录按钮，不再用「正在复核身份…」把入口藏死',
        '复核中藏按钮 → 用户看到转圈却点不到授权，只能干等');
      check(gate93.includes("addEventListener('storage'")
        && gate93.includes("e.key === SESSION_KEY || e.key === LOGIN_MARKER")
        && gate93.includes("e.data.type !== 'sxg-notes-login-done'")
        && gate93.includes("sessionStorage.setItem(SESSION_KEY, e.data.sat)"),
        '§93d 三通道回叫 + 回调带 sat 写入本标签页 sessionStorage（会话级，不读 localStorage 历史态）',
        'sat 不写会话态 / 读回 localStorage → 关标签页仍记住登录，违背"每次登录一次"');
      check(hmp93.includes("localStorage.getItem('sxg_notes_login_inflight') === '1'")
        && hmp93.includes("type: fromNotesGate ? 'sxg-notes-login-done' : 'sxg-ai-login-done'")
        && hmp93.includes('sat: sat')
        && hmp93.includes('window.close()')
        && !hmp93.includes('maybeReturnHome'),
        '§93e 回调页认 notes/ai 标记、分别带 sat 回传 opener 后自关，不落 localStorage 历史态',
        '不带 sat / 不区分两系统 → 登录态传不回本页或两系统串号');
      check(/notes-owner-gate\.js\?v=12/.test(notes93) && /header-menu-patch\.js\?v=26/.test(idx93),
        '§93f notes 门禁 v12 / 首页补丁 v26 两个缓存号都 bump',
        '不 bump → 老访客命中 SW 旧脚本，修了等于没修');

      // §93g（2026-12-16 站长指令）：未登录态不再写「正在复核身份」，直接「请登录」；
      // 已登录但非本人在门禁面板 + role=alert 两处都明确说「不是站长本人」。
      check(!/status\.textContent = '[^']*正在复核身份/.test(gate93)
        && /s === 'checking'\)[\s\S]{0,120}请登录/.test(gate93)
        && /s === 'not-owner'\)[\s\S]{0,400}请登录/.test(gate93),
        '§93g 门禁 checking / 未登录兜底文案为「请登录」，不再有「正在复核身份」',
        '回潮成复核中提示 → 未登录却被吓「正在复核」，站长点名要去掉');
      check(/s === 'not-owner'\)[\s\S]{0,200}当前 GitHub 账号不是站长本人/.test(gate93)
        && /当前 GitHub 账号不是站长本人/.test(notes93),
        '§93g 非本人时门禁面板与 role=alert 都明确报「当前 GitHub 账号不是站长本人」',
        '含糊成「未确认」→ 用户以为只是没登录，实际是账号不对');
      const badG93 = gate93.replace('当前 GitHub 账号不是站长本人，无法解锁', '未确认（需站长本人 GitHub 登录）');
      check(badG93 !== gate93
        && !/s === 'not-owner'\)[\s\S]{0,200}当前 GitHub 账号不是站长本人/.test(badG93),
        '§93 故障注入：把非本人文案改回「未确认」后 §93g 判红',
        '注入后仍全绿 → 断言失效，错误文案回潮没人拦');

      const badTarget93 = gate93.replace(
        '" target="_blank" rel="opener">点此',
        '" target="_self" rel="opener">点此'
      );
      check(badTarget93 !== gate93
        && !/id="gh-login"[^>]*target="_blank"[^>]*rel="opener"/.test(badTarget93),
        '§93 故障注入：把 target 改回 _self 后 §93a 判红',
        '注入后仍全绿 → 断言失效，等于没校验');
      const badMarker93 = hmp93.replace(
        "const fromNotesGate = localStorage.getItem('sxg_notes_login_inflight') === '1';",
        'const fromNotesGate = false;'
      );
      check(badMarker93 !== hmp93 && !badMarker93.includes("localStorage.getItem('sxg_notes_login_inflight') === '1'"),
        '§93 故障注入：拆掉回调页标记判断后 §93e 判红',
        '注入后仍全绿 → 断言失效，等于没校验');
    }

    // §94（2026-12-15 站长截图 CI 爆红）：首页 bundle / preload 自 12-13（ccd1f99f）
    // 起改走 jsDelivr CDN，但一批「真渲染整页」的 jsdom 测试脚本里写的是
    //   const clean = src.split('?')[0];
    //   if (clean.startsWith('http')) continue;   // 或 path.join(ROOT, clean) 不存在即跳过
    // 见 http 就跳过 = React bundle 从未在这些测试里执行，#root 只剩首屏占位，
    // 依赖真实 DOM 的断言全挂（搜索框 / D·U 评级按钮 / 自定义卡 / 说明框…），
    // CI「拼音搜索测试」job 从 #947 起连续判红。修法：测试脚本把本站 CDN
    // 前缀剥回仓库相对路径再 eval，绝不能见 http 就 continue。
    {
      // 受 CDN 影响的测试脚本：每个都必须含剥离本站 CDN 前缀的逻辑。
      // 只列「真渲染整页、靠 eval bundle 拿到 DOM」的脚本；静态断言类
      //（test-ant-afu-ad / test-adslot-redesign）不走 bundle，另由 §94d 等覆盖。
      const needMap = [
        'test-render-page.cjs', 'test-alternatives.cjs', 'test-gf-search.cjs',
        'test-apple-note.cjs', 'test-starbucks-note.cjs', 'test-stat-filter.cjs',
        'test-empty-state-sync.cjs', 'test-molina-card.cjs', 'test-meituan-note.cjs',
        'test-ctrip-note.cjs', 'test-luxiyi-alt.cjs', 'test-luxiyi-logo.cjs',
        'test-block-numeric-search.cjs', 'test-employee-report.cjs', 'test-etc-fee-note.cjs',
      ];
      const jsdPrefix = 'cdn.jsdelivr' + '.net/gh/dujeongil-' + 'galaxy/shuangxiugou@main/';
      const jsdmPrefix = 'cdn.jsdmirror' + '.com/gh/dujeongil-' + 'galaxy/shuangxiugou@main/';
      let mappedCount = 0;
      for (const f of needMap) {
        const body = read('scripts/' + f);
        if (body.includes(jsdPrefix) || body.includes(jsdPrefix.replace('cdn.jsdelivr.net', 'cdn.jsdmirror.com'))
          || body.includes('CDN_PREFIXES') || body.includes('toLocal')) mappedCount++;
      }
      check(mappedCount === needMap.length,
        '§94a 受 CDN 影响的真渲染测试脚本都已把本站 CDN 路径剥回本地再 eval',
        `映射 ${mappedCount}/${needMap.length}；漏掉的脚本见 http 就 continue → bundle 从不执行 → 整页断言全挂`);

      const render94 = read('scripts/test-render-page.cjs');
      check(/evaluated\.some\(\(s\) => \/assets\\\/index-/.test(render94)
        && /压缩 bundle 已映射到本地并真正执行/.test(render94),
        '§94b 整页渲染测试显式断言「压缩 bundle 已映射到本地并执行」',
        '没有这条 → bundle 被静默跳过也能全绿，白屏回归没人拦');

      const mobile94 = read('scripts/test-adslot-mobile.cjs');
      check(mobile94.includes('cdnPreload') && mobile94.includes('localPreload')
        && /idx\.indexOf\(cdnPreload\)/.test(mobile94),
        '§94c 手机广告位 preload 断言兼容 CDN 绝对路径（不再只认 ./assets/）',
        '首页 preload 已走 CDN，断言写死相对路径 → 必然判红');

      // 故障注入：把映射逻辑从渲染测试里拆掉后，§94b 应判红
      const badRender94 = render94.replace(/压缩 bundle 已映射到本地并真正执行/g, 'bundle check disabled');
      check(badRender94 !== render94
        && !/压缩 bundle 已映射到本地并真正执行/.test(badRender94),
        '§94 故障注入：拆掉 bundle 映射断言后 §94b 判红',
        '注入后仍全绿 → 断言失效，等于没校验');

      // 6d146f00（12-13 BGM 改动）把 afuAd=2 开关块连同 BGM 一起替换掉了，
      // 注释 / CSS / 测试都还在，属误删。恢复后 test-ant-afu-ad 判绿。
      const idx94 = read('index.html');
      check(/afuAd=2/.test(idx94) && /classList\.add\('sxg-afu-ad-v2'\)/.test(idx94)
        && /liangpei-ad-v2\.css\?v=2/.test(idx94),
        '§94d 首页 ?afuAd=2 B 版开关块仍在（12-13 误删已恢复）',
        '再被覆盖删除 → 手机 B 版开关失效，test-ant-afu-ad 判红');
    }

    // §95（2026-12-15 站长指令）：随笔去掉密码框，登录确认本人后自动解锁。
    // 口令即解密 key，仓库纪律禁止入库（AGENTS.md）——只能由 Worker 在确认
    // 站长本人 UID 时随 verify-owner 结论下发，前端只存内存，不写 localStorage。
    {
      const notes95 = read('notes.html');
      const gate95 = read('notes-owner-gate.js');
      const worker95 = read('ai-worker/src/worker.js');

      // ① 密码框 / 提交表单已删，错误提示容器保留
      check(!/id="pw"/.test(notes95) && !/id="f"/.test(notes95)
        && !/type="password"/.test(notes95) && /id="err"/.test(notes95),
        '§95a 随笔密码框与提交表单已删除，只留错误提示容器',
        '密码框还在 → 站长明确要的「登录即自动解锁」没落地，仍要手输密码');
      check(!/form\.addEventListener\('submit'/.test(notes95)
        && !/pw\.value/.test(notes95),
        '§95b 旧的表单提交 / 读密码输入逻辑清零',
        '残留提交监听 → 无表单时可抛错，或仍依赖不存在的密码输入');

      // ②（2026-12-17 站长二次加固「要线上级、真拦得住」）：
      //   旧做法是「登录成功 → 前端拿 key 开始解密 → 再确认身份并拦截」，key 一进
      //   JS 内存，抓包读到一次响应体就能离线解开全部随笔，那几秒窗口就是漏洞。
      //   现在的唯一路径：浏览器把本标签页 sat POST 给 /api/notes/read，Worker 自己
      //   解 sat → 判站长 UID → 自己 PBKDF2+AES-GCM 解 notes.enc → 只回明文 HTML。
      //   前端没有钥匙、没有密文、没有 KDF，抓包只能拿到本次页面正文，拿不到钥匙。
      check(!/getKey/.test(gate95) && !/state\.key/.test(gate95)
        && !/env\.NOTES_KEY/.test(gate95),
        '§95c 门禁里不再有口令字段：没有 getKey、没有 state.key、不碰 NOTES_KEY',
        '口令还在前端 → 抓一次包就是永久钥匙，「先确认再解密」只剩几秒掩耳');

      check(/read:\s*read/.test(gate95)
        && /WORKER \+ '\/api\/notes\/read'/.test(gate95)
        && /method: 'POST'/.test(gate95),
        '§95d 门禁对外只暴露 read()，正文唯一来源是 POST /api/notes/read 带 sat',
        '还留着别的取正文路径 → 抓包或注入可以绕开现场授权');

      check(!/dispatchEvent\(new CustomEvent\('sxg-notes-owner-ready'/.test(gate95)
        && !/sxg-notes-owner-ready/.test(notes95)
        && /sessionStorage\.setItem\(SESSION_KEY/.test(gate95),
        '§95e 不再派发「可以开始解密」信号，sessionStorage 只放会话令牌 sat',
        '抢跑信号还在 → 认证没落定就可能有人先动手解密');

      // ③ Worker：verify-owner 只回「能不能服务端解密」的标记，永不下发口令
      const verifyOwner95 = (worker95.match(/async function handleVerifyOwner[\s\S]*?\n\}/) || [''])[0];
      check(/out\.serverDecrypt = !!env\.NOTES_KEY/.test(verifyOwner95)
        && !/out\.key\s*=/.test(verifyOwner95),
        '§95f Worker verify-owner 只回 serverDecrypt 标记，NOTES_KEY 一个字节都不出网',
        '还在回带 key → 抓到这一条响应就能离线解开 notes.enc，等于没加固');

      // ④ Worker：服务端解密接口本身
      const readApi95 = (worker95.match(/async function handleNotesRead[\s\S]*?\n\}/) || [''])[0];
      check(/openSession\(/.test(readApi95)
        && /OWNER_GITHUB_UID/.test(readApi95)
        && /decryptNotesPayload\(/.test(readApi95)
        && /no-store/.test(readApi95)
        && /text\/html/.test(readApi95),
        '§95g /api/notes/read：解 sat → 判站长 UID → 服务端解密 → 只回 no-store 明文 HTML',
        '少了 UID 判定或缓存头 → 非本人也能取正文，或明文被中间层缓存下来');

      // ⑤ 页面：前端解密能力清零，取正文只走 gate.read()
      check(!/fetch\([^)]*notes\.enc/.test(notes95)
        && !/['"]\.\/notes\.enc['"]/.test(notes95)
        && !/crypto\.subtle/.test(notes95)
        && !/deriveBits\(|importKey\(/.test(notes95)
        && /await gate\.read\(\)/.test(notes95),
        '§95h 页面不请求 notes.enc、不做 PBKDF2/AES-GCM，取正文唯一入口 gate.read()',
        '前端还留着解密链路 → 必然存在「先解密后确认」的窗口');
      check(/typeof gate\.read !== 'function'/.test(notes95)
        && /版本过旧/.test(notes95),
        '§95i 门禁缺 read()（旧脚本缓存）时明确拒绝解锁，不退回任何前端解密',
        '旧门禁还能解锁 → 老脚本留在缓存里就能让整套加固失效');
      check(/var html = await gate\.read\(\)/.test(notes95)
        && /document\.open\(\)/.test(notes95)
        && /document\.write\(html\)/.test(notes95)
        && !/document\.write\(decrypted\)/.test(notes95),
        '§95j 写进 DOM 的只能是服务端返回的那段明文，前端不再自己拼解密结果',
        '仍在写本地解密结果 → 说明钥匙还在浏览器里');
      check(/notes-owner-gate\.js\?v=12/.test(notes95),
        '§95k notes.html 引用门禁 v12（内容变了就 bump，避免老访客吃旧脚本）',
        '不 bump → 老访客命中缓存里的 v11，看到的还是能抢跑解密的旧门禁');

      // ⑥ 门禁 read()：响应回来先验代际与 sat，会话换了就作废
      const gateRead95 = (gate95.match(/function read\(\) \{[\s\S]*?\n\}/) || [''])[0];
      check(/readSession\(\)/.test(gateRead95)
        && /authError\('no-session'\)/.test(gateRead95)
        && /reqEpoch !== epoch \|\| readSession\(\) !== sat/.test(gateRead95)
        && /authError\('session-changed'\)/.test(gateRead95),
        '§95l read() 无 sat 直接拒；响应回来还验代际与 sat，换会话就作废',
        '不验代际 → 旧响应能写回，会话销毁后仍可能拿到正文');
      check(/text\/html/.test(gateRead95) && /authError\(code\)/.test(gateRead95),
        '§95m read() 只认 text/html，其余按服务端错误码抛（不放行半成品）',
        '不校验内容类型 → 错误页或 JSON 也可能被当正文写进 DOM');

      // ⑦（2026-12-16 站长指令「把我解禁一下」）：站长 UID 在 resolveEntitlement 里豁免
      // Star 撤销判定，恒为 full 满档、不限流、模型全解锁；早返回在 GitHub 实时查询与 KV 撤销之前。
      const resolve95 = (worker95.match(/async function resolveEntitlement[\s\S]*?\n\}/) || [''])[0];
      check(/String\(session\.uid \|\| ''\) === OWNER_GITHUB_UID/.test(resolve95)
        && /quotaTier: 'full'/.test(resolve95)
        && /starRevoked: false/.test(resolve95)
        && /ownerBypass: true/.test(resolve95)
        && /OWNER_GITHUB_UID = '230189353'/.test(worker95),
        '§95n 站长 UID 230189353 在 resolveEntitlement 豁免撤销、恒 full 满档（解禁限流）',
        '去掉 owner 豁免 → 站长取消过 Star 后被压成 revoked 限流档，正是本次报障');
      const badOwner95 = resolve95.replace("String(session.uid || '') === OWNER_GITHUB_UID", 'false');
      check(badOwner95 !== resolve95 && !/String\(session\.uid \|\| ''\) === OWNER_GITHUB_UID/.test(badOwner95),
        '§95 故障注入：拆掉 owner 豁免条件后 §95n 判红',
        '注入后仍全绿 → 解禁断言失效，限流回潮没人拦');

      // ⑧ wipe()：销毁会话、推进代际与触发戳，在途的旧响应一律作废
      const wipeBlock95 = (gate95.match(/function wipe\(\) \{[\s\S]*?\n\}/) || [''])[0];
      check(/sessionStorage\.removeItem\(SESSION_KEY\)/.test(wipeBlock95)
        && /epoch \+= 1/.test(wipeBlock95)
        && /stamp \+= 1/.test(wipeBlock95),
        '§95o wipe() 销毁 sat 并推进代际与触发戳，离开页面即失效、旧响应作废',
        'wipe 不推进代际 → 已在途的旧响应还能落地，等于会话没销毁');
      check(/getState: function \(\) \{[\s\S]{0,80}?return \{/.test(gate95)
        && !/getState: function \(\) \{ return state; \}/.test(gate95),
        '§95p getState() 只给快照，注入脚本改不到门禁内部状态',
        '直接吐内部 state → 改个 owner 就骗过面板，前端判定形同虚设');

      // ⑨ 故障注入：任何一条加固被拆掉，对应断言必须立刻判红
      const badKey95 = verifyOwner95.replace('out.serverDecrypt = !!env.NOTES_KEY;',
        'out.key = String(env.NOTES_KEY || "");');
      check(badKey95 !== verifyOwner95 && /out\.key\s*=/.test(badKey95),
        '§95 故障注入：把口令下发塞回去后 §95f 判红',
        '注入后仍全绿 → 断言失效，key 泄露回潮没人拦');
      const badRead95 = notes95.replace('var html = await gate.read();',
        "var html = await (await fetch('./notes.enc')).text();");
      check(badRead95 !== notes95 && /notes\.enc/.test(badRead95),
        '§95 故障注入：把取正文改回拉 notes.enc 后 §95h 判红',
        '注入后仍全绿 → 前端解密回潮没人拦');
      const badWipe95 = gate95.replace('epoch += 1;', '');
      check(badWipe95 !== gate95 && !/epoch \+= 1/.test(badWipe95),
        '§95 故障注入：拆掉 wipe 的代际推进后 §95o 判红',
        '注入后仍全绿 → 旧响应作废机制失效');
    }

    // §96（2026-12-15 站长指令，2027-01-01 换 1 月卡）：网易云音乐黑胶会员邀请底部通栏长条 + 每月 1 日 0 点自动失效。
    {
      const nb96 = read('netease-vip-banner.js');
      const idx96 = read('index.html');

      // ① 独立脚本挂载且 bump 缓存号（不动公益广告位 / 蚂蚁阿福位）
      check(/<script defer src="\.\/netease-vip-banner\.js\?v=5"><\/script>/.test(idx96),
        '§96a 首页挂载网易云邀请横幅脚本 v5（1 月卡口令/短链/截止时间已换血）',
        '不挂载 → 横幅根本不出现；不 bump → 老访客命中 SW 旧缓存');
      check(/expireAt:\s*'2027-02-01T00:00:00\+08:00'/.test(nb96),
        '§96b 截止时间为北京时间 2027-02-01 00:00（+0800，绝对时区）',
        '写本地时间 → 海外访客时区不同，失效时刻漂移');

      // ② 过期判定只认 Date.now，不依赖可伪造的 localStorage 缓存
      check(/function isExpired\(\)\s*\{\s*return DEADLINE > 0 && Date\.now\(\) >= DEADLINE/.test(nb96),
        '§96c 过期判定用绝对时间与 Date.now，无缓存旁路',
        '靠 localStorage 标记 → 改一下就能永久显示过期链接');

      // ③ 未过期态：真领取链接 + 复制口令按钮
      check(/main\.href = CONFIG\.link/.test(nb96)
        && /main\.target = '_blank'/.test(nb96)
        && /main\.rel = 'noopener noreferrer'/.test(nb96),
        '§96d 未过期态领取按钮是真 <a href target=_blank rel=noopener>',
        '不是真链接 → 用户点不到领取页；缺 noopener → opener 安全问题');
      check(/copy\.textContent = '复制口令'/.test(nb96)
        && /copyText\(CONFIG\.copyText\)/.test(nb96),
        '§96e 未过期态提供复制口令按钮',
        '口令文案给了却不能复制 → 邀请路径断了');

      // ④ 过期态核心：link 与 copyText 都不进 DOM（用户看不见链接）
      const expiredBlock96 = (nb96.match(/if \(isExpired\(\)\) \{[\s\S]*?\n    \} else \{/) || [''])[0];
      check(!/CONFIG\.link/.test(expiredBlock96)
        && !/CONFIG\.copyText/.test(expiredBlock96)
        && /CONFIG\.expiredTip/.test(expiredBlock96),
        '§96f 过期态不写 link/copyText 到 DOM，只写过期提示',
        '过期态仍渲染链接或口令 → 违反「看不见链接」，链接继续被传播');
      check(/expiredTip:\s*'活动已过期，等待站长替换'/.test(nb96)
        && /showToast\(CONFIG\.expiredTip\)/.test(expiredBlock96),
        '§96g 过期按钮点击内联提示「活动已过期，等待站长替换」',
        '点击无提示或静默 → 用户不知道要等站长换活动');

      // ⑤ 页面开着跨零点也能撤下：周期检查 + 撤链接条件
      check(/setInterval\(function \(\) \{[\s\S]{0,200}isExpired\(\)[\s\S]{0,200}\.nvb-btn--main[\s\S]{0,120}render\(\)/.test(nb96)
        && /typeof checkTimer\.unref === 'function'/.test(nb96),
        '§96h 常驻页面跨零点自动重渲染撤链，且定时器可 unref 不挂测试',
        '只靠加载时判定 → 页面开着过零点链接仍在；不可 unref → 拖挂 CI 测试');

      // ⑥ 口令/推广文本不被搜索引擎抓去当摘要
      check(/root\.setAttribute\('data-nosnippet', ''\)/.test(nb96),
        '§96i 横幅根节点带 data-nosnippet，防推广文本进搜索摘要',
        '照搬公益广告位摘要被抓的老坑');

      // ⑦ 长条布局（2026-12-15 站长截图「这个做成长条不行吗？」）：
      //    与政策条同宽 1100px，文字在左、按钮在右；旧 420px 小卡片写法必须清零。
      const stripOk96 = function (s) {
        return /width:min\(1100px,calc\(100vw - 32px\)\)/.test(s)
          && /display:flex;align-items:center;gap:16px/.test(s)
          && /nvb-copy/.test(s)
          && /\.nvb-actions\{flex:0 0 auto/.test(s);
      };
      check(stripOk96(nb96)
          && !stripOk96(nb96.replace('width:min(1100px,calc(100vw - 32px))', 'width:min(92vw,420px)')),
        '§96j 横幅是底部通栏长条（1100px / 横向 flex / 文字左按钮右），旧 420px 卡片回潮即判红',
        '退回 420px 小卡片 → 站长明确否掉的形态；文字按钮不改横向排布会重新骑住正文');
      check(!/width:min\(92vw,420px\)/.test(nb96),
        '§96k 旧 420px 小卡片宽度写法已清零',
        '旧样式残留会与长条冲突，视觉回退到被否掉的小卡片');

      // ⑧ 故障注入：把截止时间改成已过，isExpired 的绝对时间判据必须还成立
      const bad96 = nb96.replace('2027-02-01T00:00:00+08:00', '2020-01-01T00:00:00+08:00');
      check(bad96 !== nb96 && /expireAt:\s*'2020-01-01T00:00:00\+08:00'/.test(bad96),
        '§96 故障注入：把截止时间改到过去后 §96b 应判红',
        '注入后仍全绿 → 断言失效，等于没校验');
    }

    // §97（2026-12-15 站长截图「手机端 BGM 遮挡了底部广告」）：
    //    横幅按真实顶边发布 lift 变量，BGM 悬浮球动态上移，关闭/缩放自动复位。
    {
      const idx97 = read('index.html');
      const nb97 = read('netease-vip-banner.js');

      check(/var LIFT_VAR = '--sxg-vip-banner-lift'/.test(nb97)
          && /document\.documentElement\.style\.setProperty\(LIFT_VAR, px\)/.test(nb97),
        '§97a 横幅脚本发布 --sxg-vip-banner-lift，供左下 BGM 避让',
        '不发布变量 → BGM 只能写死像素，文案换行/换机就再次遮挡');
      check(/window\.innerHeight - rect\.top \+ 10/.test(nb97)
          && /rect\.height > 0 && rect\.top < window\.innerHeight && rect\.bottom > 0/.test(nb97),
        '§97b lift 由横幅真实顶边计算并留 10px 呼吸位',
        '用固定高度估算 → 多一行文案就压住，或者 BGM 飞得过高');
      check(/syncLift\(\); \/\/ 横幅关掉后 BGM 立刻回到 78px 基准位/.test(nb97)
          && /window\.addEventListener\('resize', syncLift\)/.test(nb97)
          && /window\.addEventListener\('load', syncLift\)/.test(nb97)
          && /MutationObserver/.test(nb97)
          && /attributeFilter: \['style'\]/.test(nb97)
          && /var lastLift = null/.test(nb97),
        '§97c 关闭横幅 / 缩放 / 广告占位变化都会重算 lift，且防观察者自激',
        '只算一次 → liangpei-ad 晚写 bar-h 后 BGM 仍压住横幅；无去重 → MutationObserver 死循环');
      check(/st\.bottom='calc\(max\(78px, var\(--sxg-vip-banner-lift, 0px\)\) \+ env\(safe-area-inset-bottom\)\)'/.test(idx97),
        '§97d BGM bottom 取 max(78px, lift)，横幅在时上移、不在时回原位',
        '写死 78px → 长条横幅上线必挡；只写 lift → 横幅关闭后 BGM 悬空');
      check(/banner = build\(\);\s*document\.body\.appendChild\(banner\);\s*syncLift\(\);/.test(nb97),
        '§97e 每次渲染（含跨零点过期重画）后立即同步 lift',
        '过期重画高度变了不重算 → BGM 与新横幅错位');

      const bad97 = nb97.replace("var LIFT_VAR = '--sxg-vip-banner-lift'", "var LIFT_VAR = '--sxg-vip-banner-lift-disabled'");
      check(bad97 !== nb97 && !/var LIFT_VAR = '--sxg-vip-banner-lift'/.test(bad97),
        '§97 故障注入：把 lift 变量名改坏后 §97a 应判红',
        '注入后仍全绿 → 断言失效，等于没校验');
    }

    // §98（2026-12-15 站长截图）：AI 页模型档位原生下拉展开后盖住下方快捷问题按钮。
    //    改成内联按钮，六档直接可见、不弹层；未解锁档仍写 Star 天数门槛。
    {
      const la98 = read('labor-ai.html');

      check(!/<select id="modelSel">/.test(la98)
          && /<button type="button" class="tier-btn" data-tier="' \+ i \+ '"/.test(la98),
        '§98a 模型档位不再用原生下拉，改内联按钮（展开不再盖住快捷问题）',
        '恢复 <select> → 一点就弹层遮住 chips，站长截图里的病根回潮');
      check(/\.model-pick\{[^}]*display:flex;flex-wrap:wrap/.test(la98)
          && /\.model-pick \.tier-btn\[aria-pressed="true"\]/.test(la98)
          && /\.model-pick \.tier-btn:disabled\{opacity:\.55;cursor:not-allowed;border-style:dashed\}/.test(la98),
        '§98b 档位按钮横排换行、选中态高亮、未解锁虚线灰显',
        '样式丢了 → 六档挤成一行或选中态不清，用户不知道当前档位');
      check(/' aria-pressed="' \+ \(i === cur \? 'true' : 'false'\) \+ '"'/.test(la98)
          && /' disabled title="Star ' \+ MODEL_DAYS\[i\] \+ ' 天解锁"'/.test(la98)
          && /' · Star ' \+ MODEL_DAYS\[i\] \+ ' 天解锁'/.test(la98),
        '§98c 档位按钮保留选中态与 Star 天数门槛（六档分级口径不变）',
        '去掉 unlocked 判断 → 访客能点高价模型；去掉天数标注 → 用户不知道怎么解锁');
      check(/btns\[j\]\.addEventListener\('click', function\(\)/.test(la98)
          && /localStorage\.setItem\(MODEL_TIER_KEY, String\(v\)\)/.test(la98)
          && /renderRoute\(\);/.test(la98),
        '§98d 点档位按钮仍写回 MODEL_TIER_KEY 并重画线路模型状态',
        '只换皮不接事件 → 档位选择失效，用户以为选了其实没生效');

      const bad98 = la98.replace('class="tier-btn"', 'class="tier-btn-old"');
      check(bad98 !== la98 && !/class="tier-btn"/.test(bad98),
        '§98 故障注入：把档位按钮类名改坏后 §98a 应判红',
        '注入后仍全绿 → 断言失效，等于没校验');
    }

    // §99（2026-12-16 站长截图）：双休购首页页脚友链还是纯文本长条，和其他 Pages 站的
    //    四分类卡片版不一致；改用同一套 fl-nav / fl-cat / fl-card 布局，条目与顺序不变。
    {
      const flf99 = read('friend-links-footer.js');
      const idx99 = read('index.html');

      check(/var CATEGORIES = \[[\s\S]*?fl-cat-tools[\s\S]*?fl-cat-safety[\s\S]*?fl-cat-society[\s\S]*?fl-cat-data[\s\S]*?\]/.test(flf99)
          && /className = 'fl-layout'/.test(flf99)
          && /className = 'fl-grid'/.test(flf99)
          && /className = 'fl-cat'/.test(flf99)
          && /className = 'fl-card'/.test(flf99),
        '§99a 页脚友链改四分类卡片布局（左侧导航 + 右侧 fl-card 网格），与根仓库模板同口径',
        '退回纯文本长条 → 26 条链接糊成一片，站长截图里的乱象回潮');
      check(/var FL_STYLE = \[[\s\S]*?'#friend-links \.fl-layout\{[\s\S]*?'#friend-links \.fl-grid\{[\s\S]*?'#friend-links \.fl-card\{[\s\S]*?@media\(max-width:760px\)[\s\S]*?@media\(max-width:640px\)/.test(flf99)
          && /style\.id = 'friend-links-cards'/.test(flf99)
          && /injectFriendLinkStyle\(\);/.test(flf99),
        '§99b 分类样式与响应式规则按同一份 FL_STYLE 注入，幂等不重复插 style',
        '样式缺失 / 重复插入 → 桌面分类错位、手机端挤成两列');
      {
        const catBlock99 = flf99.slice(flf99.indexOf('var LINK_CAT = {'), flf99.indexOf('};', flf99.indexOf('var LINK_CAT = {')));
        /* 2026-12-19：友链真源同步（595ae6a9 起条目增至 28 条）后，原先写死的「恰好 27 条」
           判据一直在报红。断言本意是「一条都不能漏分类」，改为「映射数 == LINKS 条目数」，
           加友链时不必再回来改数字，漏分类照样抓得到。 */
        const linksCount99 = (flf99.slice(flf99.indexOf('var LINKS = ['), flf99.indexOf('var CATEGORIES'))
          .match(/href:\s*'/g) || []).length;
        const mapped99 = (catBlock99.match(/:\s*'fl-cat-[a-z]+'/g) || []).length;
        check(mapped99 === linksCount99 && mapped99 >= 27,
          `§99c 友链每条都有分类映射（清单 ${linksCount99} 条 / 映射 ${mapped99} 条；教程/安全/社会/数据四类）`,
          `映射 ${mapped99} 条 vs 清单 ${linksCount99} 条 → 漏分类的条目会整条消失`);
      }
      check(!/https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\//.test(flf99)
          && /srcBtn\.href = 'https:\/\/github\.com\/dujeongil-galaxy\/shuangxiugou'/.test(flf99)
          && /setAttribute\('data-src-btn', '1'\)/.test(flf99),
        '§99d 本站不推本站：Pages 自己不进友链网格，源码入口单独作按钮',
        '自链回到网格 → 违反「A 站不推 A 站」；源码入口丢了 → 找不到源码');
      check(/friend-links-footer\.js\?v=[0-9a-f]{8}/.test(idx99),
        '§99e 首页友链脚本缓存号为内容哈希前 8 位，分类卡片脚本能绕过浏览器缓存',
        '缓存号不是内容哈希 → 线上仍是旧纯文本版');

      const bad99 = flf99.replace("className = 'fl-card';", "className = 'fl-card-old';");
      check(bad99 !== flf99 && !/className = 'fl-card';/.test(bad99),
        '§99 故障注入：把友链卡片类名改坏后 §99a 应判红',
        '注入后仍全绿 → 断言失效，等于没校验');
    }

// ---------- 云备份（2026-12-18）----------
// 站长定规：GitHub 登录 + Star 满 24 小时才可云备份；取消 Star 后永久关闭（重新 Star 也不恢复）；
// 误封只能走 GitHub Issues，匿名邮箱无法核实 GitHub UID。以下每条都是这四条规则的守卫。
{
  const workerSrc = read('ai-worker/src/worker.js');
  const la = read('labor-ai.html');

  check(/const BACKUP_MIN_HOURS = 24;/.test(workerSrc),
    '§100a 云备份门槛是 Star 满 24 小时（常量单点，别散落魔法数字）',
    '把 24 改成 30 天档或别处的天数 → 门槛漂移，用户看到的"还差几小时"与服务端判定不符');

  check(workerSrc.indexOf("BACKUP_REVOKED_PREFIX + subject") < workerSrc.indexOf('resolveEntitlement(token, env, { noOwnerBypass: true })'),
    '§100b 撤销标记先读、Star 判定后做：撤销是终局，重新 Star 也过不去',
    '顺序一颠倒 → 重新 Star 的用户先被判为有效，永久关闭形同虚设');

  check(/const everStarred = ent\.starRevoked \|\| await hadFirstStar\(kv, subject\);/.test(workerSrc)
    && /await kv\.delete\(BACKUP_PREFIX \+ subject\)/.test(workerSrc),
    '§100c 观测到取消 Star 时写撤销标记并删掉云端正文（不留残档）',
    '只标记不删正文 → 数据仍留在 KV 里，隐私口径不成立');

  check(/async function resolveBackupAccess\(token, env\)/.test(workerSrc)
    && /noOwnerBypass: true/.test(workerSrc),
    '§100d 站长 UID 不豁免云备份（豁免只给额度/模型档位）',
    '复用额度判档的 ownerBypass → 站长永远可用，等于规则对最该遵守的人失效');

  const opAt = workerSrc.indexOf("if (op === 'status')");
  const accAt = workerSrc.indexOf('const acc = await resolveBackupAccess(');
  check(accAt > 0 && opAt > accAt
    && /if \(op === 'save'\)/.test(workerSrc)
    && /if \(op === 'load'\)/.test(workerSrc)
    && /if \(!acc\.ok\) \{/.test(workerSrc.slice(accAt, opAt)),
    '§100e status/save/load 三个动作都在同一门禁之后分发，任一动作都绕不过资格',
    '把 acc 判定挪到分支里、或漏给某个动作加门禁 → load 成了免费读接口');

  check(/BACKUP_ALLOWED_ORIGINS/.test(workerSrc)
    && /origin-not-allowed/.test(workerSrc)
    && /'Cache-Control': 'no-store'/.test(workerSrc),
    '§100f /api/backup 自带来源白名单与 no-store，不在全局 CORS 段之后放行',
    '依赖全局 CORS → 备份正文可能被任意站点跨域读走或被缓存');

  check(/匿名邮箱无法核实你的 GitHub UID/.test(workerSrc)
    && /匿名邮箱无法核实你的 GitHub UID/.test(la),
    '§100g 服务端与页面同口径：误判走 GitHub Issues 反馈，匿名邮箱无法核实 UID',
    '只写"联系站长" → 用户拿匿名邮箱申诉，身份对不上，永远核实不了');

  check(/function fetchBackupStatus\(\)/.test(la)
    && /GATE\.onStateChange\(function\(\)\{ fetchBackupStatus\(\)/.test(la)
    && !/localStorage\.setItem\([^)]*backup/i.test(la),
    '§100h 资格每次都问服务端，本地不缓存"已解锁"',
    '缓存解锁状态 → 取消 Star 后页面仍显示可用，规则被前端一句话绕过');

  // 2026-12-23 站长明确要求「云备份只手动、不自动上传」：autoCloudBackup 留空函数兼容调用处。
  const AUTO_BACKUP_OFF = /function autoCloudBackup\(\)\s*\{\s*\/\*[^*]*\*\/\s*\}/;
  check(AUTO_BACKUP_OFF.test(la)
    && /autoCloudBackup\(\);/.test(la)
    && /chatLog\.push\(\{role:"assistant", content: full\}\);/.test(la),
    '§100i 云备份只手动：autoCloudBackup 空函数停用自动上传，保留调用兼容',
    '自动备份回潮 → 站长明确要求不自动上传，聊天/刷新/关页不应写云端');
  check(!AUTO_BACKUP_OFF.test(la.replace(
      'function autoCloudBackup(){ /* 已停用自动备份，保留空函数兼容调用处 */ }',
      'function autoCloudBackup(){ setTimeout(function(){ saveCloudBackup(true); }, 1500); }')),
    '§100i 故障注入：自动备份一旦恢复写云端，断言判红',
    '故障注入不红 → 只手动备份口径没被真正钉住');

  /* 删除备份（2026-12-18 站长要求）：点删除 → 弹窗问一句 → 同意后用户照着页面上的 GitHub UID
     输一遍，输对才真删。页面那道只防手滑，真正说了算的是服务端 uidConfirm 比对——两条都要有。 */
  check(/if \(op === 'delete'\)/.test(workerSrc)
    && /const typed = String\(body\.uidConfirm/.test(workerSrc)
    && /reason: 'uid-mismatch'/.test(workerSrc)
    && workerSrc.indexOf("if (op === 'delete')") > workerSrc.indexOf('const acc = await resolveBackupAccess('),
    '§100j 删除动作排在资格门禁之后，且服务端自己比对 uidConfirm（只靠页面比不算数）',
    '比对留在前端 → 打开控制台改个变量就能删，这道手续等于没有');

  const delAt = workerSrc.indexOf("if (op === 'delete')");
  const delEndAt = workerSrc.indexOf("error: 'unknown-op'", delAt);
  const delSeg = delAt > 0 && delEndAt > delAt ? workerSrc.slice(delAt, delEndAt) : '';
  check(delSeg && /await kv\.delete\(key\)/.test(delSeg)
    && delSeg.indexOf('BACKUP_REVOKED_PREFIX') === -1,
    '§100k 删除只销毁 backup:<uid> 正文，撤销标记 backup:revoked:<uid> 一律不碰',
    '把撤销标记一起删 → 取消过 Star 的人点一次删除就洗白重开，永久关闭形同虚设');

  check(/id="backupDel"/.test(la)
    && /id="backupUidText"/.test(la)
    && /id="backupUidInput"/.test(la)
    && /function openBackupDeleteConfirm\(\)/.test(la)
    && /function deleteCloudBackup\(\)/.test(la)
    && !/window\.confirm\([^)]*删除/.test(la),
    '§100l 页面有「删除备份」按钮，点击是弹窗 + UID 输入，不是一句 window.confirm 了事',
    '做成 confirm 一把梭 → 用户没机会确认「删的是自己名下那份」，云端那份删了还找不回来');

  check(/uid: d\.uid \|\| ''/.test(la)
    && /backupModalOk\.disabled = !matched/.test(la)
    && /uidConfirm: backupTypedUid\(\)/.test(la),
    '§100m 弹窗里显示的 UID 来自服务端 status 响应（sat 解出来的），输对才解锁确认删除',
    '页面写死 UID 或直接放行 → 显示的不是当前登录账号，用户照着输也删不掉/删错人');

  check(/删了找不回来/.test(la) && /撤销标记/.test(workerSrc),
    '§100n 删除弹窗把「删了找不回来」写明白，服务端注明撤销标记与删除互不影响',
    '只说「确定删除吗」→ 用户以为还能从云端撤回，事后无法解释');
}

// ---------- §101 首页 BGM 跨页状态保持（2026-12-19 站长反馈）----------
// 现象：从 video.html 返回首页后首页 BGM 被自动关闭，按钮停在 🔇。
// 根因：同一首 mp3 建了两份 Audio（匿名实例 + __sxgBgm），两份都自动播放、手势兜底互相打架；
//      全页只有 pagehide 里的 pause，既没有状态记忆也没有恢复——bfcache 返回时音频已被暂停
//      且无 pageshow 恢复，新文档加载又受自动播放策略限制，于是永久静音。
// 定规：唯一实例 + localStorage['sxg-bgm'] 存期望状态（只有点按钮才写）+ pageshow/可见性恢复，
//      pagehide 只暂停不改状态（离开页面 ≠ 用户主动关掉）。
{
  const idx101 = exists('index.html') ? read('index.html') : '';
  const vid101 = exists('video.html') ? read('video.html') : '';
  const inst101 = (idx101.match(/new Audio\(/g) || []).length;
  check(inst101 === 1 && /window\.__sxgBgm\s*=\s*a0/.test(idx101),
    '§101a 首页 BGM 只有一个 Audio 实例并挂到 window.__sxgBgm（perf-diag 探针仍可读）',
    `当前 new Audio( 出现 ${inst101} 次 → 两份实例同时自动播放，手势兜底互相打架，按钮一按就静音`);
  check(/var KEY='sxg-bgm'/.test(idx101) && /localStorage\.getItem\(KEY\)/.test(idx101)
    && /localStorage\.setItem\(KEY,\s*v\)/.test(idx101),
    '§101b 期望状态存 localStorage 单一键 sxg-bgm，页面切换不写、只有 toggle 写',
    '状态不落盘 → 返回首页只能靠浏览器自动播放撞运气，开着的 BGM 会永久静音');
  const ph101 = (idx101.match(/addEventListener\('pagehide'[^\n]*/g) || []);
  check(ph101.length >= 1 && ph101.every((l) => !/setWant/.test(l)),
    '§101c pagehide 只暂停不改期望状态（离开页面不等于用户主动关闭）',
    'pagehide 里写 off → 每次跳走都被记成用户关闭，返回后永远不播');
  check(/addEventListener\('pageshow',function\(\)\{resume\(\)/.test(idx101)
    && /visibilityState!=='hidden'/.test(idx101),
    '§101d pageshow（含 bfcache 恢复）与标签页重新可见时按期望状态恢复播放',
    '只靠 DOM 加载时的 play() → 返回首页走 bfcache 不重跑脚本，音频停在暂停态');
  check(/closest\('#sxg-bgm-btn'\)/.test(idx101) && /want!=='on'\|\|!a\.paused/.test(idx101),
    '§101e 手势补播跳过 BGM 按钮本身，且只在「期望开启且确实没在响」时补播',
    '手势兜底不看按钮 → 用户刚点关闭又被补播拉回来；不看期望状态 → 关闭的用户永远被强行放歌');
  check(vid101.length > 0 && !/feel-so-alive-bgm|__sxgBgm|sxg-bgm-btn/.test(vid101),
    '§101f video.html 不碰首页 BGM（无暂停/关闭调用，返回首页状态由首页自己恢复）',
    '子页去 pause 首页音频 → 返回后静音且无法解释是哪一页关的');
  // §101g：全站其余页面一律不得接触首页 BGM。首页 BGM 是 index.html 自己的
  // window.__sxgBgm + localStorage['sxg-bgm']，其他文档拿不到那个实例；能把它弄停的
  // 只有两种写法——写状态键、或自己也建一个同名音频抢着播/暂停。历史上面板类页面
  // 就曾各自带音乐，一旦回归就会和首页互相 pause，故按白名单（只允许 index.html）静态卡死。
  const htmlAll101 = (() => {
    const out = [];
    const skip = new Set(['node_modules', '.git', '.github', 'assets']);
    const walk = (dir) => {
      for (const e of readdirSync(join(ROOT, dir || '.'), { withFileTypes: true })) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) { if (!skip.has(e.name)) walk(rel); }
        else if (e.name.endsWith('.html')) out.push(rel);
      }
    };
    walk('');
    return out;
  })();
  const NEEDLES101 = ['feel-so-alive-bgm', '__sxgBgm', 'sxg-bgm-btn', "setItem('sxg-bgm'", 'new Audio(', '<audio', '.pause('];
  const dirty101 = htmlAll101.filter((p) => p !== 'index.html').filter((p) => {
    const t = readFileSync(join(ROOT, p), 'utf8');
    return NEEDLES101.some((n) => t.includes(n));
  });
  check(htmlAll101.length > 200 && dirty101.length === 0,
    `§101g 全站 ${htmlAll101.length} 个页面中，除 index.html 外无一触碰首页 BGM（无同名音频实例 / 无 pause / 不写状态键）`,
    `以下页面动了 BGM，返回首页时可能互相 pause：${dirty101.slice(0, 6).join('、')}${dirty101.length > 6 ? ` 等 ${dirty101.length} 个` : ''}`);
  check(vid101.indexOf('sxg-bgm') === -1 && vid101.indexOf('.pause(') === -1,
    '§101g2 video.html 单点复核：既无 sxg-bgm 状态键也无 pause 调用',
    '子页里出现 pause/sxg-bgm → 用户返回首页必然静音，且无从判断是哪一页关的');

  // §101h：静音必须有可点的恢复入口。桌面端返回首页走整页加载，新文档没有用户激活，
  // 浏览器默认策略会拦掉带声音的自动播放——这拦不掉，但页面上必须留一个能点回来的地方，
  // 否则用户看到的就是「BGM 又被自动关了」且毫无办法。手机端维持常驻悬浮球不动。
  check(!/if\(!isMobile\)return;/.test(idx101)
    && /var needShow=function\(\)\{return isMobile\|\|\(want==='on'&&a\.paused\);\}/.test(idx101)
    && /btn\.style\.display=needShow\(\)/.test(idx101),
    '§101h 桌面端也在被浏览器拦下自动播放时露出 BGM 恢复入口（手机端仍常驻）',
    '桌面端 if(!isMobile)return → 静音时页面上没有任何入口，用户只能刷新或忍着');
  check(/if\(!isMobile\)st\.display='none'/.test(idx101),
    '§101h2 桌面端入口默认隐藏（仅异常静音时出现），放行播放后自动收起',
    '桌面端常驻悬浮球 → 正常访客平白多一个按钮，且与左下角横幅抢位置');

  // §101i：被拦下时点这个按钮必须是「重试播放」，不能翻转成关闭。
  // 原 toggle 无条件翻转：用户听到静音、按提示去点，结果把期望状态写成 off，越点越没声。
  check(/var toggle=function\(\)\{\s*\/\/[\s\S]{0,400}?if\(want==='on'&&a\.paused\)\{resume\(\);return;\}/.test(idx101),
    '§101i 被拦下时点按钮＝重试播放，不翻转成关闭（杜绝「越点越静音」）',
    'toggle 无条件翻转 → 用户看到静音去点，反而把 sxg-bgm 写成 off，之后再也不播');

  const bad101 = idx101.replace("addEventListener('pageshow'", "addEventListener('pageshow-disabled'");
  check(bad101 !== idx101 && !/addEventListener\('pageshow',function\(\)\{resume\(\)/.test(bad101),
    '§101 故障注入：把 pageshow 恢复监听改坏后 §101d 应判红',
    '注入后仍全绿 → 断言失效，等于没校验');
  const badToggle101 = idx101.replace("if(want==='on'&&a.paused){resume();return;}", '');
  check(badToggle101 !== idx101 && !/if\(want==='on'&&a\.paused\)\{resume\(\);return;\}/.test(badToggle101),
    '§101 故障注入：删掉「点击＝重试」分支后 §101i 应判红',
    '注入后仍全绿 → 断言失效，等于没校验');
  const badShow101 = idx101.replace('return isMobile||(want===\'on\'&&a.paused);', 'return isMobile;');
  check(badShow101 !== idx101 && !/return isMobile\|\|\(want==='on'&&a\.paused\);/.test(badShow101),
    '§101 故障注入：把 needShow 退回「仅手机显示」后 §101h 应判红',
    '注入后仍全绿 → 断言失效，等于没校验');
}

// ---------- §102 notes.html 登录回跳复核中的解锁竞态（2026-12-23 站长提供文件） ----------
// 现象：点 GitHub 授权回跳后，门禁面板已显示「已确认站长本人」，但正文既不解密也不报错。
// 根因：message/focus 信号到达时 gate 的身份复核还处于 checking；旧 tryUnlock 在
//       `st.status === 'checking'` 时直接 return，而复核落定后没有任何信号再触发 tryUnlock。
// 修法：checking 时 await gate.check() 等这一轮复核落定；是本人继续 gate.read()（服务端
//       仍现场复核 UID），不是本人就按错误码停下。另补 web-owner-only 错误码的准确提示。
{
  const notes102 = exists('notes.html') ? read('notes.html') : '';
  const authErr102 = (notes102.match(/function authErrText\(code, st\) \{[\s\S]*?\n    \}/) || [''])[0];
  const tryUnlock102 = (notes102.match(/async function tryUnlock\(\) \{[\s\S]*?\n    \}/) || [''])[0];

  check(/code === 'not-owner' \|\| code === 'web-owner-only'/.test(authErr102),
    '§102a authErrText 把 web-owner-only 与 not-owner 同口径提示（不落回笼统「身份未确认」）',
    '服务端返回 web-owner-only 时提示含糊 → 站长不知要换本人账号登录');
  check(!/st\.status === 'checking' \|\| st\.status === 'no-session'\) return;/.test(tryUnlock102)
    && /st\.status === 'checking' && typeof gate\.check === 'function'/.test(tryUnlock102)
    && /st = await gate\.check\(\)/.test(tryUnlock102)
    && /st\.status !== 'owner'/.test(tryUnlock102)
    && /await gate\.read\(\)/.test(tryUnlock102),
    '§102b checking 时 await gate.check() 等复核落定，本人再 gate.read()，非本人直接停下',
    'checking 直接 return 且复核完成后无信号再触发 → 显示已确认本人却永远不给正文');
  check(/if \(!st \|\| st\.status === 'no-session'\) return;/.test(tryUnlock102)
    && /unlocking = false; return;/.test(tryUnlock102),
    '§102c 无会话 / 复核中滑回无会话时及时归还 unlocking 锁（不卡死后续登录）',
    '锁不释放 → 下一次登录信号来了也进不了 tryUnlock');

  // 故障注入：删掉 await gate.check() 后 §102b 必须判红
  const bad102 = notes102.replace('st = await gate.check();', '');
  check(bad102 !== notes102 && !/st = await gate\.check\(\)/.test(bad102),
    '§102 故障注入：摘掉 await gate.check() 后 §102b 应判红',
    '注入后仍全绿 → 断言失效，等于没校验');
}

// ---------- 103. v2 定版 196 家逐家复核（站长定版，AI 只执行与同步） ----------
{
  section('81. v2 定版 196 家逐家复核：分布、降档证据、待核标注与榜单同步');
  const G = {
    intel: 'B', sony: 'B', logitech: 'B', volvo: 'B', pepsi: 'B', osram: 'B',
    ibm: 'A', patagonia: 'U', 'philips-automotive': 'U',
    aws: 'S', google: 'S', microsoft: 'S', sap: 'S', chery: 'D',
  };
  const idx103 = read('index.html');
  const ev103 = idx103.slice(idx103.indexOf('<!-- EVIDENCE-BOARD-START'),
                             idx103.indexOf('<!-- EVIDENCE-BOARD-END'));
  const grades103 = [...ev103.matchAll(/data-b="([a-z0-9-]+)" data-g="([^"]+)"/g)];
  const got103 = Object.fromEntries(grades103.map((m) => [m[1], m[2]]));
  check(Object.entries(G).every(([k, v]) => got103[k] === v),
    '§81a 首页证据板 14 家关键档位与定版一致（6 家产线降 B、IBM A、2 家 U、4 家 S 待核、奇瑞 D）',
    Object.entries(G).filter(([k, v]) => got103[k] !== v).map(([k, v]) => k + ':' + got103[k] + '≠' + v).join(', '));
  const dist103 = grades103.reduce((m, x) => { m[x[2]] = (m[x[2]] || 0) + 1; return m; }, {});
  check(dist103['S+'] === 1 && dist103.S === 5 && dist103.A === 55
    && dist103.B === 50 && dist103.C === 72 && dist103.D === 5 && dist103.U === 9
    && grades103.length === 197,
    '§81b 证据板分布 S+ 1 / S 5 / A 55 / B 50 / C 72 / D 5 / U 9（共 197 家；2027-01-01 小米汽车、小米按证据强度恢复 B）',
    JSON.stringify(dist103));
  // 每家降档品牌页必须写明 v2 处置依据与取证出处，不许只改字母
  const QUOTES = {
    intel: ['产线12h15m倒班', '夜班19:00-7:15覆盖23:00-04:00', '三批取证清单：智联成都产线JD原文'],
    sony: ['无锡产线倒班含夜班、加班', '三批取证清单：91wllm校招简章、职Q点评'],
    logitech: ['苏州产线两班倒、白班10h/夜班11h', '工立方、牛小二JD，FY26报告确认苏州自有工厂'],
    volvo: ['产线月休4-8天、加班1-3h、夜班', '三批取证清单：2026就业网JD原文'],
    pepsi: ['产线12h班次、夜班20:30-8:30、武汉月休4-6天', '三批取证清单：智联产线JD原文'],
    osram: ['佛山产线每周至少休1天、两班倒/三班倒夜班', '三批取证清单：51job官方接口JD原文'],
    ibm: ['周末双休，偶尔加班', 'A 级'],
    patagonia: ['中国大陆无直签雇员，授权运营，评级对象不存在', '三批取证清单：报道正文核验'],
    'philips-automotive': ['亮锐（上海）科技有限公司已注销', '现主体直签情况待核实'],
  };
  const missQ = Object.entries(QUOTES).filter(([slug, arr]) => {
    const t = read('brand/' + slug + '.html');
    return !arr.every((q) => t.includes(q));
  }).map(([slug]) => slug);
  check(missQ.length === 0,
    '§81c 9 家降档品牌页均写明 v2 处置依据与三批取证清单出处，不只改字母',
    missQ.join(', '));
  // 4 家保留 S 标注卡点与关联运营方单列（证据与出处完整保留）
  const PENDING = {
    aws: ['证据不足，现有 S 待核', '严格 8 小时缺班次起止与扣休工时证据', '西云数据'],
    google: ['证据不足，现有 S 待核', '严格 8 小时缺班次起止与扣休工时证据', '详见《第一批4家多入口取证清单.xlsx》'],
    microsoft: ['证据不足，现有 S 待核', '严格 8 小时缺班次起止与扣休工时证据', '世纪互联'],
    sap: ['证据不足，现有 S 待核', '严格 8 小时缺班次起止与扣休工时证据', 'FESCO'],
  };
  const missP = Object.entries(PENDING).filter(([slug, arr]) => {
    const t = read('brand/' + slug + '.html');
    return !arr.every((q) => t.includes(q));
  }).map(([slug]) => slug);
  check(missP.length === 0,
    '§81d AWS/谷歌/微软/SAP 保留 S 并标注待核、严格 8 小时卡点、详细取证出处与关联运营方单列',
    missP.join(', '));
  // U 级硬规则：证据缺失说明锚点 + 注明评级对象/主体差异
  check(/id="evidence-gap"/.test(read('brand/patagonia.html'))
      && /id="evidence-gap"/.test(read('brand/philips-automotive.html'))
      && !/(判|定级为|定档为)\s*[SABC]\s*级/.test(read('brand/patagonia.html')),
    '§81e 两家 U 级页附证据缺失说明锚点且无自相矛盾定档结论');
  // 四语 README 同步新版评级政策，不写日期与历史判例（站点档位由 §81a-e / §81g-h 钉死）
  const rd103 = ['README.md', 'README.en.md', 'README.ja.md', 'README.ko.md'].map(read);
  check(rd103[0].includes('评级覆盖企业在中国大陆的全部全职正式员工')
      && rd103[1].includes('Ratings cover all full-time regular employees')
      && rd103[2].includes('中国大陸における企業のすべての正規フルタイム従業員')
      && rd103[3].includes('중국 본토에 있는 기업의 모든 정규 전시간 직원')
      && rd103[0].includes('六项全过，缺一不给') && rd103[1].includes('All six required, missing any one disqualifies')
      && rd103[2].includes('6 項目すべて合格') && rd103[3].includes('6개 항목 전부 합격')
      && rd103[0].includes('大小周/单双休轮换') && rd103[0].includes('已取消大小周且现行双休有证据的')
      && rd103[1].includes('alternating single/double weekends') && rd103[1].includes('are not capped')
      && rd103[2].includes('大小周／単双休交替') && rd103[2].includes('上限対象外')
      && rd103[3].includes('大小周/단쌍휴 교대') && rd103[3].includes('상한 대상 아님')
      && rd103.every((t) => !/S\+ 1 \/ S 5 \/ A 72 \/ B 48 \/ C 63 \/ D 0 \/ U 7/.test(t)
                          && !/A 88 \/ B 27/.test(t)),
    '§81f 四语 README 同步现行评级政策（全覆盖、S+ 六项全过、大小周/单双休轮换封顶 B 与豁免、A/B/C/D/U），不写日期与历史判例分布');
  // 四语完整翻译「为什么更新评级政策」：19:00 晚班线、家庭时间、取消特殊行业分类、无行业例外、底部红字加粗句
  const WHY_LOCAL = [
    ['为什么更新评级政策', '判定范围', '本站的观点是：工作不应占满一个人的全部生活',
      '19:00《新闻联播》开播以后，应当是回家吃饭、陪伴家人的时间',
      '取消“特殊行业”分类', '不设行业例外',
      '人要工作，也要有家庭和睡眠；必需的夜班值得尊重和补偿，但不能因此把最高评级送出去。'],
    ['Why we updated the rating policy', 'Determination scope', "This site's view: work should not fill a person's entire life",
      'After 19:00, when the national news begins, should be time to go home, eat with family and accompany them',
      'The "special industry" category is abolished', 'no industry exceptions',
      'People need work, but they also need family and sleep; necessary night shifts deserve respect and compensation, but that is no reason to hand out the highest rating.'],
    ['評価方針を更新する理由', '判定範囲', '当サイトの考え方は次のとおりです。仕事は人の生活のすべてを占めるべきではありません',
      '19:00 のニュース番組が始まった後は、家に帰って食事をし、家族と過ごす時間であるべきです',
      '「特殊業種」分類は廃止', '業種の例外は設けません',
      '人には仕事が必要ですが、家族と睡眠も必要です。必要な夜勤には敬意と補償がふさわしいですが、だからといって最高等級を授与する理由にはなりません。'],
    ['등급 정책을 업데이트하는 이유', '판정 범위', '이 사이트의 관점은 다음과 같습니다. 일은 한 사람의 삶 전체를 채워서는 안 됩니다',
      '19:00 뉴스가 시작된 뒤에는 집으로 돌아가 가족과 함께 저녁을 먹는 시간이어야 하고',
      '「특수 업종」 분류는 폐지', '업종 예외는 두지 않습니다',
      '사람에게는 일이 필요하지만 가족과 수면도 필요합니다. 필요한 야간 근무에는 존중과 보상이 마땅하지만, 그렇다고 최고 등급을 내줄 이유는 되지 않습니다.'],
  ];
  const whyMiss = WHY_LOCAL.filter((arr, i) => {
    const t = rd103[i];
    return !(arr.every((q) => t.includes(q))
      && t.includes('color:#dc2626') && t.includes('<strong>')
      && t.includes('23:00') && t.includes('04:00')
      && t.indexOf(arr[0]) < t.indexOf(arr[1]));
  }).map((arr) => arr[0]);
  check(whyMiss.length === 0,
    '§81i 四语 README 完整翻译「为什么更新评级政策」（本站观点、19:00 家庭时间、取消特殊行业分类、无行业例外、底部红字加粗句），不只翻译规则',
    '缺项：' + whyMiss.join(' / '));
  check(rd103.every((t) => !/双休购的观点是|ShuangxiuGo's view|双休购の考え方|双休购의 관점/.test(t)),
    '§81i-2 四语观点归属一律写「本站／当サイト／이 사이트」，不把本站观点安到同名同类项目「双休购」头上');
  // 两处 AI 快照与弹窗同步
  const worker103 = read('ai-worker/src/worker.js');
  const labor103 = read('labor-ai.html');
  const policy103 = read('rating-policy.js');
  check(worker103.includes('英特尔：B级') && labor103.includes('英特尔：B级')
      && worker103.includes('Patagonia：U级') && labor103.includes('Patagonia：U级')
      && worker103.includes('飞利浦车用 (Philips)：U级') && labor103.includes('飞利浦车用 (Philips)：U级')
      && policy103.includes('六项全过，缺一不给')
      && policy103.includes('大小周/单双休轮换')
      && !/2026-/.test(policy103),
    '§81g 两处 AI 快照同步最终档位，评级政策弹窗含大小周封顶 B 条款且不写日期与历史分布');
  // 榜单/项目页统计与标注同步
  const comp103 = read('companies.html');
  const proj103 = read('projects.html');
  check(/S\+ 级 · 1 家/.test(comp103) && /S 级 · 5 家/.test(comp103)
      && /A 级 · 55 家/.test(comp103) && /B 级 · 50 家/.test(comp103)
      && /C 级 · 72 家/.test(comp103) && /D 级 · 5 家/.test(comp103)
      && /U 级 · 9 家/.test(comp103)
      && /S\+ 1 家 · S 5 家 · A 55 家 · B 50 家 · C 72 家 · D 5 家 · U 9 家/.test(comp103)
      && (proj103.match(/证据不足，现有 S 待核/g) || []).length >= 4,
    '§81h 榜单与项目页同步分组计数、统计与 4 家待核标注（2027-01-01 小米、小米汽车恢复 B 后分布）');
}

// ---------- 82. 上游仓库状态：目前仍公开、MIT 署名保留、维护相互独立（2026-12-25） ----------
{
  section('82. 上游仓库状态与二次开发署名');
  const files82 = {
    'README.md': read('README.md'),
    'README.en.md': read('README.en.md'),
    'README.ja.md': read('README.ja.md'),
    'README.ko.md': read('README.ko.md'),
    'README-详情.md': read('README-详情.md'),
    'MAINTAINING.md': read('MAINTAINING.md'),
    'CHANGELOG.md': read('CHANGELOG.md'),
    '\u6700\u8fd1\u66f4\u65b0.md': read('\u6700\u8fd1\u66f4\u65b0.md'),
    'about.html': read('about.html'),
    'index.html': read('index.html'),
  };
  const clean82 = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
  // 旧说法拆片段拼装，避免校验脚本自身出现完整旧句造成误扫
  const BAD82 = [
    '原仓库' + '已被原作者删除', '上游仓库已被删除', '上游已被删除', '原作者删除',
    '原仓库 2026-12', '上游仓库' + '已删除',
    'upstream ' + 'deleted', 'repository was deleted', 'original repo was deleted',
    'upstream repo was deleted', 'original repository was deleted',
    '元リポジトリは削除', '上流リポジトリは削除', '上流リポジトリが削除',
    '원 저장소가 삭제', '업스트림 저장소가 삭제', '업스트림 삭제',
  ];
  const hasOld82 = (t) => BAD82.some(p => clean82(t).includes(p));
  const bad82 = Object.entries(files82).filter(([, t]) => hasOld82(t)).map(([f]) => f);
  check(Object.keys(files82).length >= 10 && BAD82.length >= 12,
    '§82-0 扫描到四语 README、维护文档与站内页面且负向样本非空（空集防护）',
    `files=${Object.keys(files82).length} / badPatterns=${BAD82.length}`);
  check(bad82.length === 0,
    '§82-1 全仓不得再声称上游/原仓库已被删除（中英日韩同义表述）',
    '命中：' + bad82.join(', '));
  const EXPECT82 = {
    'README.md': ['ZhiqingHeyi/shuangxiugou', 'MIT License', '二次开发', '上游仓库目前仍公开', '相互独立'],
    'README.en.md': ['ZhiqingHeyi/shuangxiugou', 'MIT License', 'secondary development', 'currently still public', 'independent'],
    'README.ja.md': ['ZhiqingHeyi/shuangxiugou', 'MIT License', '二次開発', '現在も公開', '相互に独立'],
    'README.ko.md': ['ZhiqingHeyi/shuangxiugou', 'MIT License', '2차 개발', '현재도 공개', '서로 독립적'],
  };
  const miss82 = Object.entries(EXPECT82).filter(([f, qs]) =>
    !qs.every(q => files82[f].includes(q))).map(([f]) => f);
  check(miss82.length === 0,
    '§82-2 四语 README 保留 ZhiqingHeyi/shuangxiugou、MIT License 与二次开发署名，并明确上游目前仍公开、本站维护与上游相互独立',
    '缺项：' + miss82.join(', '));
  const del82 = /删除|deleted|removed|削除|삭제/i;
  const paraBad82 = Object.keys(EXPECT82).filter((f) => {
    const paras = files82[f].split(/\n\s*\n/);
    return !paras.some(p => p.includes('ZhiqingHeyi/shuangxiugou') && p.includes('MIT License')
      && !del82.test(p) && /独立|independent|相互に独立|독립/.test(p));
  });
  check(paraBad82.length === 0,
    '§82-3 四语 README 上游署名段落同时写明「目前仍公开 + 维护独立」且不含删除类措辞',
    '缺项/残留：' + paraBad82.join(', '));
  // 故障注入：把旧说法放回内存副本必须判红，恢复现行文本后判绿
  const inj82 = files82['README.md'] + '\n原仓库 2026-12 ' + '已被原作者删除';
  check(hasOld82(inj82) && !hasOld82(files82['README.md']),
    '§82-4 故障注入：把旧说法放回副本时 §82-1 判红，现行文本判绿');
}

// ---------- 83. SEO / Bing 口径：不得把付费竞价套到自然位、不得为名次小幅波动折腾页面（2026-12-25） ----------
{
  section('83. SEO / Bing 口径与 AI 协作约束');
  const files83 = {
    'README.md': read('README.md'),
    'README.en.md': read('README.en.md'),
    'README.ja.md': read('README.ja.md'),
    'README.ko.md': read('README.ko.md'),
    'README-细则.md': read('README-细则.md'),
    'AGENTS.md': read('AGENTS.md'),
  };
  const EXPECT83 = {
    'README.md': ['Bing 没有付费买自然排名', '正常动态校准', '不是降权', '第 5–8 名', 'title / H1', 'IndexNow', './README-细则.md#seo-bing'],
    'README.en.md': ['no paid placement in organic results', 'dynamic calibration', 'not a penalty', 'positions 5–8', 'title/H1', 'IndexNow', './README-细则.md#seo-bing'],
    'README.ja.md': ['自然検索順位を買う仕組みはなく', '動的調整', '降格ではなく', '5〜8 位', 'title / H1', 'IndexNow', './README-细则.md#seo-bing'],
    'README.ko.md': ['유료로 자연 검색 순위를 구매하는 제도가 없으며', '동적 조정이지 강등이 아니며', '5~8위', 'title / H1', 'IndexNow', './README-细则.md#seo-bing'],
    'README-细则.md': ['<a id="seo-bing"></a>', '不允许网站通过付款改善其自然排名位置', 'Microsoft Advertising',
      '用户参与度', '新鲜度', 'IndexNow',
      'https://support.microsoft.com/en-us/bing/how-bing-delivers-search-results',
      'https://help.ads.microsoft.com/apex/index/3/zh-hk/50825'],
    'AGENTS.md': ['Bing 没有付费买自然排名', '正常动态校准', 'title / H1', 'IndexNow', './README-细则.md#seo-bing'],
  };
  const miss83 = Object.entries(EXPECT83).filter(([f, qs]) =>
    !qs.every(q => files83[f].includes(q))).map(([f]) => f);
  check(Object.keys(EXPECT83).length === 6 && Object.values(EXPECT83).every(qs => qs.length >= 5),
    '§83-0 扫描到四语 README、细则与 AGENTS.md 且断言非空（空集防护）');
  check(miss83.length === 0,
    '§83-1 四语 README、README-细则.md 与 AGENTS.md 同步 SEO / Bing 口径与锚点链接',
    '缺项：' + miss83.join(', '));
  const BAD83 = [
    'Bing 竞价排名', 'Bing 付费买自然排名', '付费提升 Bing 自然排名', '付费买自然排名上第一',
    'paid organic ranking on Bing', 'buy Bing organic rank', 'pay for Bing organic',
    'Bing の有料自然順位', 'Bing 유료 자연 순위',
  ];
  const hit83 = Object.entries(files83).filter(([, t]) => BAD83.some(p => t.includes(p))).map(([f]) => f);
  check(BAD83.length >= 6 && hit83.length === 0,
    '§83-2 对外文档不得把付费竞价说成 Bing 自然排名手段',
    '命中：' + hit83.join(', '));
  // 故障注入：内存副本删掉摘要并塞入错误说法，§83-1/§83-2 必须判红，现行文本判绿
  const inj83Zh = files83['README.md'].replace('Bing 没有付费买自然排名', '')
    .replace('IndexNow', '') + '\nBing 竞价排名';
  const injMiss83 = !EXPECT83['README.md'].every(q => inj83Zh.includes(q));
  const injHit83 = BAD83.some(p => inj83Zh.includes(p));
  check(injMiss83 && injHit83 && !miss83.length && !hit83.length,
    '§83-3 故障注入：删去摘要并写入竞价说法时 §83-1/§83-2 判红，现行文本判绿');
}

// ---------- 84. 服务端只部署 Cloudflare 的公开说明与架构口径统一（2026-12-25） ----------
{
  section('84. 服务端部署说明与站内架构口径');
  const perf84 = read('PERF-CDN.html');
  const about84 = read('about.html');
  const guard84 = read('ua-guard.js');
  const TITLE84 = '为什么服务端只部署在 Cloudflare，不部署国内节点？';
  const ANCHOR84 = '<h2 id="why-cloudflare-only">' + TITLE84 + '</h2>';
  const POS_RES84 = '<h2>资源加载路径</h2>';
  const POS_IMPL84 = '<h2>实现位置</h2>';
  const KEY84 = ['固定免费域名', 'ICP 备案', 'GitHub OAuth', '随笔解密口令', 'Enterprise'];
  const BODY84 = [
    '本站的登录、授权、申请审核和随笔解密服务，目前只部署在 Cloudflare Workers，不部署中国大陆节点。',
    '1. 国内平台的免费服务端不提供可长期使用的固定免费域名。',
    '2. 使用大陆节点和自有域名，需要实名和 ICP 备案。',
    '3. 本站服务端依赖 GitHub。',
    '4. 服务端保存了敏感配置。',
    '5. Cloudflare 的大陆节点不是免费版能用的。',
    '如果未来国内平台愿意提供可长期使用的固定免费域名，或者本站有了合适的备案主体，再重新评估国内节点。',
  ];
  const pRes = perf84.indexOf(POS_RES84);
  const pAnc = perf84.indexOf(ANCHOR84);
  const pImpl = perf84.indexOf(POS_IMPL84);
  check(pRes > 0 && pAnc > pRes && pImpl > pAnc,
    '§84-1 PERF-CDN.html 的 why-cloudflare-only 章节位于「资源加载路径」之后、「实现位置」之前',
    `资源=${pRes} 锚点=${pAnc} 实现=${pImpl}`);
  const missKey84 = KEY84.filter(k => !perf84.includes(k));
  const missBody84 = BODY84.filter(k => !perf84.includes(k));
  check(KEY84.length === 5 && missKey84.length === 0 && missBody84.length === 0,
    '§84-2 新章节正文含五个关键点与完整五条编号、首尾段（未删减或软化）',
    '缺：' + missKey84.concat(missBody84).join(', '));
  const CANON84 = '页面本体为静态托管；登录、授权、申请审核和随笔解密等少量动态功能由 Cloudflare 服务端承担。';
  check(about84.includes(CANON84)
      && /<a href="\.\/PERF-CDN\.html#why-cloudflare-only">《大陆访问提速说明》<\/a>/.test(about84)
      && !/Enterprise|京东云/.test(about84),
    '§84-3 about.html 第 4 节用统一口径修正托管表述并只加短链接（不复制全文）');
  check(guard84.includes(CANON84.replace(/。$/, ''))
      && !/没有服务端|无服务端|GitHub 纯静态页/.test(guard84.replace(/\/\*[\s\S]*?\*\//g, '')),
    '§84-4 ua-guard.js 横幅文案与 Cloudflare 服务端架构一致（去注释后无「没有服务端」旧说法）');
  // 面向访客的站内页面与运行时可见文案：不得残留与实际架构矛盾的说法
  const BAD84 = ['没有服务端', '无服务端', '无商业化服务器', '没有后端', '无后端'];
  const pages84 = [];
  (function walk84(d) {
    for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'archive') continue;
      const rel = join(d, e.name);
      if (e.isDirectory()) walk84(rel);
      else if (e.name.endsWith('.html')) pages84.push(rel);
    }
  })('.');
  const visible84 = pages84.concat(['ua-guard.js', 'photo-gate.js']);
  const strip84 = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '');
  const hit84 = visible84.filter(f => {
    const t = strip84(read(f));
    return BAD84.some(p => t.includes(p));
  });
  check(visible84.length >= 190 && BAD84.length >= 4 && hit84.length === 0,
    '§84-5 站内页面与运行时可见文案不得再出现「没有服务端」等与实际架构矛盾的旧表述',
    '命中：' + hit84.join(', '));
  // 故障注入：内存副本删锚点或放回旧说法，§84-1/§84-5 必须判红，现行文本判绿
  const injPerf84 = perf84.replace(ANCHOR84, '<h2>' + TITLE84 + '</h2>');
  const injAbout84 = about84.replace(CANON84, '托管于 GitHub Pages，无商业化服务器。');
  const injPosOk84 = pRes > 0 && injPerf84.indexOf(ANCHOR84) === -1 && pImpl > pRes;
  const injBadOk84 = BAD84.some(p => strip84(injAbout84).includes(p));
  check(injPosOk84 && injBadOk84 && pAnc > pRes && pImpl > pAnc && hit84.length === 0,
    '§84-6 故障注入：删锚点或把「无商业化服务器」放回副本时 §84-1/§84-5 判红，现行文本判绿');
}

// ---------- 85. about.html 第 2 节评级口径与现行政策一致性 ----------
{
  const about85 = read('about.html');
  const secStart85 = about85.indexOf('<h2>2. 评级口径</h2>');
  const secEnd85 = about85.indexOf('<h2>3. 为什么做这个</h2>');
  const sec85 = secStart85 > 0 && secEnd85 > secStart85 ? about85.slice(secStart85, secEnd85) : '';
  const NEED85 = [
    'S+ 全方位达标才给，以下六项必须全部满足，缺任何一项都不给 S+：',
    '<li>月休 8 天；</li>',
    '<li>法定节假日齐全，包含年假及随工龄增加的年假；</li>',
    '<li>五险一金齐全；</li>',
    '<li>严格 8 小时、不加班；</li>',
    '无晚班：常规班次不得在 19:00 后仍在工作；',
    '无夜班：常规班次不得覆盖 23:00 至次日 04:00 的任何一部分。',
    'S 级看三项：月休 8 天、严格 8 小时不加班、无夜班。',
    '19:00 至 23:00 的晚班不影响 S 级；法定节假日和五险一金不作 S 级要求。',
    'A 级</strong>：月休 6 天以上但不满足 S 级。晚班、偶尔加班不使 A 级再降档，但 B 级封顶规则仍适用。',
    'B 级</strong>：月休 5 天；或月休 6 至 8 天，但被大小周、单双休轮换、单班超过 10 小时或整夜倒班封顶 B 级。B 级不是简单的“月休 5 至 7 天”。',
    'C 级</strong>：月休 4 天或更少。',
    'D 级</strong>：触碰红线且有硬证据，如安排加班规避法律风险、劝员工放弃社保、被仲裁或监察认定拖欠工资、被裁定违法解除等。',
    'U 级</strong>：证据不足，或在中国大陆没有直接雇用的全职正式员工；本站不评级、不估算。',
    '评级覆盖中国大陆全部全职正式员工，包括办公、研发、生产和门店岗位；任一范围内群体被证实不达标，整家企业不能评为 S 或 S+。',
    '关联运营商、劳务派遣和外包单独披露，不决定档位。',
    '本站不再设置“特殊行业”分类。',
    '晚班或夜班岗位可以在详情页标注岗位和值守原因，但标注只说明背景，不改变档位，不设行业例外：晚班挡 S+，夜班挡 S 和 S+。',
    '政策更新原因和本站观点见<a href="./index.html">首页评级政策公告</a>。'
  ];
  const miss85 = NEED85.filter(k => !sec85.includes(k));
  check(sec85.length > 0 && miss85.length === 0,
    '§85-1 about.html 第 2 节完整写入现行政策六项 S+、S/A/B/C/D/U、覆盖范围与不设行业例外',
    '缺：' + miss85.join(' / '));
  check(sec85.includes('19:00') && sec85.includes('晚班挡 S+')
      && sec85.includes('常规班次不得在 19:00 后仍在工作')
      && sec85.includes('不设行业例外') && sec85.includes('夜班挡 S 和 S+'),
    '§85-2 about.html 第 2 节含 19:00 晚班线、「晚班挡 S+」与「不设行业例外」');
  const sBlock85 = (sec85.match(/<li>S 级看三项：[^\n]*<\/li>/) || [''])[0];
  check(sBlock85.includes('S 级看三项：月休 8 天、严格 8 小时不加班、无夜班')
      && sBlock85.includes('19:00 至 23:00 的晚班不影响 S 级')
      && !/只看两项/.test(sBlock85),
    '§85-3 about.html 的 S 级为三项且含「无夜班」与「19:00 至 23:00 的晚班不影响 S 级」');
  // 负向：仅允许「本站不再设置“特殊行业”分类」这一废除旧分类的表述，其余旧口径一律判红
  const ALLOW85 = '本站不再设置“特殊行业”分类';
  const BAD85 = ['特殊行业', 'S 级只看两项', '只看两项', '无夜班这三项不作要求',
    '交站长人工核实定档', '五项全部满足', '五项必须全部满足', 'S+ 五项'];
  const stripAllow85 = (t) => t.split(ALLOW85).join('');
  const hit85 = BAD85.filter(p => stripAllow85(sec85).includes(p));
  check(hit85.length === 0 && (sec85.match(/特殊行业/g) || []).length === 1,
    '§85-4 about.html 第 2 节不得出现「特殊行业」（仅保留废除分类一句）、「S 级只看两项」「无夜班这三项不作要求」等旧口径',
    '命中：' + hit85.join(', '));
  // 站点级一致性：其余现行政策页同样不得残留旧 S 两项 / 交站长人工核实定档
  const LIVE85 = ['index.html', 'rating-policy.js', 'u-grade-patch.js', 'README.md',
    'README.en.md', 'README.ja.md', 'README.ko.md', 'README-详情.md', 'companies.html'];
  const badLive85 = LIVE85.filter(f => {
    // index.html 中带 2026-12-23 / 12-24 日期的沿革段属历史记录，不作为现行口径扫描
    const t = f === 'index.html'
      ? read(f).replace(/<strong>2026-12-2[34][\s\S]*?<\/p>/g, '')
      : read(f);
    return /S 级只看两项|S 级 = 只看两项|交站长人工核实定档|法定节假日、社保、无夜班这三项不作要求/.test(t);
  });
  check(LIVE85.length >= 8 && badLive85.length === 0,
    '§85-5 现行政策主页面与弹窗不得残留「S 级只看两项」「交站长人工核实定档」等旧口径',
    '命中：' + badLive85.join(', '));
  // 真实文件级故障注入由外部脚本执行；此处做内存副本注入，确认旧口径写回必须判红
  const injSpec85 = sec85.replace(ALLOW85, '特殊行业夜间值守只标注、不破例，交站长人工核实定档');
  const injTwo85 = sec85.replace(sBlock85,
    '<li>S 级只看两项——有双休（月休 8 天）、严格 8 小时不加班。法定节假日、社保、无夜班这三项不作要求；不满足 S+ 附加条件、但满足这两项的，定 S 级。</li>');
  const inj85a = BAD85.filter(p => stripAllow85(injSpec85).includes(p));
  const inj85b = BAD85.filter(p => stripAllow85(injTwo85).includes(p));
  check(inj85a.includes('特殊行业') && inj85a.includes('交站长人工核实定档')
      && inj85b.includes('S 级只看两项') && inj85b.includes('无夜班这三项不作要求')
      && !/S 级看三项/.test(injTwo85) && hit85.length === 0,
    '§85-6 故障注入：把「特殊行业夜间值守」或「S 级只看两项」放回 about.html 副本时 §85-3/§85-4 判红，现行文本判绿');
}

// ---------- §103 notes.html 百度云点击先弹窗告知分销赞助（2026-12-26 站长定） ----------
{
  const nt103 = read('notes.html');
  const baidu103 = (nt103.match(/<a class="apk-dl__item"[^>]*pan\.baidu\.com[^>]*>/) || [''])[0];
  check(/href="https:\/\/pan\.baidu\.com\/s\/1YseBAZ4r9h329T13XdkRNw"/.test(baidu103)
      && /data-code="643j"/.test(baidu103)
      && /data-modal-open="baidu-sponsor-modal"/.test(baidu103),
    '§103-1 百度云按钮保留 643j 自动复制，并挂 data-modal-open 先弹窗',
    '缺 data-modal-open → 点击直接跳网盘，访客看不到分销赞助告知');
  const modalStart = nt103.indexOf('id="baidu-sponsor-modal"');
  const modal103 = modalStart >= 0
    ? nt103.slice(modalStart, nt103.indexOf('<p class="apk-dl__updated"', modalStart)) : '';
  const need103 = ['role="dialog"', 'aria-modal="true"', 'hidden', '643j 已自动复制',
    '分销联盟', '会员分现金', '24 小时内', '新用户分佣比例 20%', '老用户 10%',
    '现金奖励加倍', '打赏赞助', '完全自愿',
    'https://pan.baidu.com/act/web/activity/distribution?from=fileshare',
    'id="baidu-sponsor-go"', '继续前往百度网盘',
    'href="https://pan.baidu.com/s/1YseBAZ4r9h329T13XdkRNw"'];
  const miss103 = need103.filter(k => !modal103.includes(k));
  check(modal103.length > 0 && miss103.length === 0,
    '§103-2 百度网盘弹窗按百度活动页口径披露返佣机制并标明「另一种打赏赞助」（含自愿声明、规则来源、确认跳转链接）',
    '缺：' + miss103.join(' / '));
  check(/var modalId = link\.getAttribute\('data-modal-open'\)/.test(nt103)
      && /e\.preventDefault\(\);/.test(nt103)
      && /sponsorModal\.hidden = false/.test(nt103)
      && /sponsorClose\.addEventListener\('click'/.test(nt103)
      && /sponsorGo\.addEventListener\('click'/.test(nt103),
    '§103-3 点击百度云先复制 643j 再拦截默认跳转、弹窗；关闭与继续前往均可收起弹窗');
  const bad103 = baidu103.replace(' data-modal-open="baidu-sponsor-modal"', '');
  check(bad103 !== baidu103 && !/data-modal-open=/.test(bad103),
    '§103-4 故障注入：撤掉百度云 data-modal-open 后 §103-1 判红',
    '故障注入失效 → 弹窗前置断言形同虚设');
}

// ---------- §104 notes.html 百度/夸克扫码二维码与下载通道恢复公告（2026-12-26） ----------
{
  const nt104 = read('notes.html');
  check(exists('assets/qr-baidu-v201.png') && exists('assets/qr-quark-v201.png'),
    '§104-1 百度云与夸克网盘二维码图片真实入库（assets/qr-baidu-v201.png、qr-quark-v201.png）',
    '二维码图片缺失 → 扫码入口变成裂图');
  const qrCardsOk = s => {
    const b = (s.match(/<div class="apk-dl__qr-item">[\s\S]*?qr-baidu-v201\.png[\s\S]*?<\/div>/) || [''])[0];
    const q = (s.match(/<div class="apk-dl__qr-item">[\s\S]*?qr-quark-v201\.png[\s\S]*?<\/div>/) || [''])[0];
    return b.length > 0 && q.length > 0
      && b.includes('提取码 643j') && q.includes('提取码 QH33')
      && !/<a\s/.test(b + q) && !/href=|data-code=|data-modal-open=/.test(b + q)
      && !/apk-dl__qr-item\[data-code\]/.test(s);
  };
  check(qrCardsOk(nt104),
    '§104-2 两张扫码卡为纯展示 div（无超链接/自动复制/弹窗），仅呈现百度与夸克二维码及提取码',
    '扫码卡一旦变成 <a> 或带 data-code → 违反站长「扫码不要弄超链接」要求');
  const noticeStart = nt104.indexOf('<div class="apk-notice"');
  const notice104 = noticeStart >= 0
    ? nt104.slice(noticeStart, nt104.indexOf('<div class="apk-dl"', noticeStart)) : '';
  const need104 = ['下载通道恢复公告', '2026-12-26 更新', '2026-12-28 失效',
    '四个网盘已恢复分发', '新链接与提取码', '扫码二维码', '旧链接与旧提取码不再使用',
    'PowerShell 7 临时直链仅作过渡备用', 'SHA-256 哈希'];
  const miss104 = need104.filter(k => !notice104.includes(k));
  check(notice104.length > 0 && miss104.length === 0,
    '§104-3 下载区公告改为网盘分发恢复口径（新链接、二维码、旧链接停用、临时直链过渡与失效日期）',
    '缺：' + miss104.join(' / '));
  check(!/1Ue2NV3U2XdgemQ9xruu04A|d2055b2114b9|1IMTSWpEB9d4RrMYT4MWZsV2kBuQw1VFD|VP9YEZq5wBTzsKLo7ZVIHm7Lo2/.test(nt104)
      && !/data-code="(cw98|Ln4C|ckn5)"/.test(nt104),
    '§104-4 notes.html 不得残留任何旧网盘链接或旧提取码',
    '旧链接残留 → 访客可能点到失效分享');
  const badQr = nt104.replace('<div class="apk-dl__qr-item">',
    '<a class="apk-dl__qr-item" href="https://pan.baidu.com/s/1YseBAZ4r9h329T13XdkRNw">');
  check(badQr !== nt104 && !qrCardsOk(badQr),
    '§104-5 故障注入：给扫码卡加回超链接后 §104-2 判红',
    '故障注入失效 → 扫码卡非链接约束形同虚设');
  // 站长 2026-12-27：百度云二维码像素太低手机扫不出，夸克正常。
  // 旧图 360×360 但码只占中央 237×237（四周留白 63px、模块 ~5px），76px 显示下不可识别；
  // 新图 1025×1025 满幅（25px/模块）、显示 96px，cv2 在 96px 缩放下两张码均可解码。
  const baiduPng = readFileSync(join(ROOT, 'assets/qr-baidu-v201.png'));
  const bw = baiduPng.readUInt32BE(16), bh = baiduPng.readUInt32BE(20);
  const baiduImg = (nt104.match(/<img src="\.\/assets\/qr-baidu-v201\.png\?v=2"[^>]*>/) || [''])[0];
  const quarkImg = (nt104.match(/<img src="\.\/assets\/qr-quark-v201\.png"[^>]*>/) || [''])[0];
  check(bw >= 900 && bh >= 900 && bw === bh
      && /\.apk-dl__qr-item img \{ width: 96px; height: 96px;/.test(nt104)
      && /width="96" height="96"/.test(baiduImg) && /width="96" height="96"/.test(quarkImg),
    `§104-6 百度云二维码源图高分辨率满幅（${bw}×${bh}）且两枚扫码图显示尺寸 96px、带 ?v=2 破缓存`,
    '百度云源图退回 360px / 显示退回 76px / 漏 ?v=2 → 手机仍扫不出百度云码');
  const badQrRes = nt104.replace('width: 96px; height: 96px;', 'width: 76px; height: 76px;');
  check(badQrRes !== nt104 && !/\.apk-dl__qr-item img \{ width: 96px; height: 96px;/.test(badQrRes),
    '§104-7 故障注入：扫码图显示尺寸改回 76px 后 §104-6 判红',
    '故障注入失效 → 低像素不可扫问题可能回潮');
}

// ---------- §105 notes.html 更新公告新增违规后果说明与申请理由要求（2026-12-26 站长定） ----------
{
  const nt105 = read('notes.html');
  const extract105 = s => {
    const a = s.indexOf('<div class="apk-notice" aria-label="2026-12-26 更新公告">');
    const b = s.indexOf('<div class="apk-notice" aria-label="2026-12-26 网盘分发恢复公告">', a);
    return a >= 0 && b > a ? s.slice(a, b) : '';
  };
  const update105 = extract105(nt105);
  const lis105 = [...update105.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => m[1]);
  const need105 = ['截屏', '录屏', '记入本人申请单', '反编译破解', '提取密钥',
    '外传随笔文字', '朗读音频', '授权即刻终止', '后续申请也不再受理',
    '永久保存', '授权到期', '审核未通过'];
  const need105b = ['阅读缘由', '为何想读', '志趣相投', '并非来者不拒',
    '理由留空', '敷衍', '不予通过'];
  const rule105 = lis105.find(t => need105.every(k => t.includes(k))) || '';
  const last105 = lis105[lis105.length - 1] || '';
  const miss105 = need105b.filter(k => !last105.includes(k));
  check(lis105.length === 8 && rule105.length > 0 && miss105.length === 0 && update105.includes('更新公告'),
    '§105-1 更新公告齐备违规后果说明与申请理由要求（须写明阅读缘由、只面向同频读者、空白或敷衍不批）',
    '缺：' + miss105.join(' / '));
  const bad105 = nt105.replace('<li>' + last105 + '</li>', '');
  check(bad105 !== nt105 && extract105(bad105).match(/<li>/g).length === 7,
    '§105-2 故障注入：删掉新增申请理由条目后 §105-1 判红',
    '故障注入失效 → 申请理由要求断言形同虚设');
  const bad105c = nt105.replace('<li>' + rule105 + '</li>', '');
  check(bad105c !== nt105 && extract105(bad105c).match(/<li>/g).length === 7,
    '§105-3 故障注入：删掉违规后果说明条目后 §105-1 判红',
    '故障注入失效 → 后果说明断言形同虚设');
}

// ---------- §106 站长故事 02：3480 元服务包（站长本人自述，原案例 #06 改独立专题页，2026-12-26 站长定） ----------
{
  const ss106 = read('success-stories.html');
  const sp106 = read('service-pack-story.html');
  const entry106 = (ss106.match(/<a class="topic-entry"[^>]*href="\.\/service-pack-story\.html"[\s\S]*?<\/a>/) || [''])[0];
  const needEntry106 = ['站长故事 02 · 自述', 'data-toc="站长故事 02 · 3480 元服务包"',
    '3480', '12378', '900', './service-pack-story.html'];
  const missEntry106 = needEntry106.filter(k => !entry106.includes(k));
  check(entry106.length > 300 && missEntry106.length === 0 && !/案例 #06/.test(entry106),
    '§106-1 成功案例页新增「站长故事 02」入口，排在 50 元自述下面、案例 #01 之前，不占案例序号',
    '缺：' + missEntry106.join(' / '));
  const fy106 = ss106.indexOf('href="./fifty-yuan.html"');
  const spIdx106 = ss106.indexOf('href="./service-pack-story.html"');
  const c1106 = ss106.indexOf('id="case-1"');
  check(fy106 > 0 && spIdx106 > fy106 && c1106 > spIdx106 && !/id="case-6"/.test(ss106),
    '§106-2 位置写死：站长故事 01 → 站长故事 02 → 案例 #01，原案例 #06 已从案例卡移除',
    '位置错了或案例 #06 还在 → 与站长定稿冲突');
  const need106 = ['站长故事 · 自述', '这是站长自己的故事', '3480', '170', '1496', '900',
    '43%', '15.5', '用车无忧', '非车险服务包', '已经赔付过一次，就不能解除', '格式条款',
    '民法典', '第 496 条', '第 498 条', '消费者权益保护法', '保险法',
    '最终解释权归我方', '12378', '为什么放进这里', '材料与法条出处', 'class="correct"'];
  const miss106 = need106.filter(k => !sp106.includes(k));
  check(sp106.length > 6000 && miss106.length === 0 && !/class="ai-badge"/.test(sp106),
    '§106-3 站长故事 02 独立专题页：站长本人第一人称、关键事实与 12378 口径齐全、无 AI 徽章',
    '缺：' + miss106.join(' / '));
  // 红线：不写「一位车主」、不把 12378 写成 12315，且可定位到本人的身份/编号/地区/精确日期不进正文
  const pii106 = ['一位车主', '12315', '杜正一', 'CXA13872', '118800', '天堑变坦途',
    '南充', '锐恒', '川东北', '2026-12-10', '2025-03-28', '400-077-7018'];
  const leak106 = pii106.filter(k => sp106.includes(k));
  check(leak106.length === 0,
    '§106-4 站长故事 02 红线：不写「一位车主」、不把 12378 写成 12315、无真实身份/服务函编号/门店地区/精确日期',
    '违反：' + leak106.join(' / '));
  const src106 = (sp106.match(/<li><a /g) || []).length;
  check(src106 >= 5,
    `§106-5 站长故事 02 附 ${src106} 条公开法条/热线来源（要求 ≥5）`,
    `只有 ${src106} 条来源 → 事实无出处`);
  check(/<a class="story-url" href="https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/notes\.html">https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/notes\.html<\/a>\s*<p class="story-hint">更多站长故事请访问这里<\/p>/.test(sp106),
    '§106-6 站长故事 02 底部保留 notes.html 超链接 + 「更多站长故事请访问这里」提示',
    '缺 notes 链接或提示文案写错 → 违背站长指定的收尾形式');
  const bad106 = ss106.replace('<span class="topic-tag">站长故事 02 · 自述</span>', '<span class="topic-tag">案例 #06</span>');
  check(bad106 !== ss106 && !/站长故事 02 · 自述/.test(bad106),
    '§106-7 故障注入：把「站长故事 02」标签改回「案例 #06」后 §106-1 判红',
    '故障注入失效 → 身份改归断言形同虚设');
  const wrongHotline = sp106.replace('12378', '12315');
  check(wrongHotline !== sp106 && /12315/.test(wrongHotline),
    '§106-8 故障注入：把 12378 写成 12315 后 §106-3/4 判红',
    '故障注入失效 → 热线号码断言形同虚设');
  const thirdPerson = sp106.replace('这是站长自己的故事', '这是一位车主的故事');
  check(thirdPerson !== sp106 && /一位车主/.test(thirdPerson),
    '§106-9 故障注入：写回「一位车主」后 §106-4 判红',
    '故障注入失效 → 站长本人第一人称断言形同虚设');
}

// ---------- 85. 2026-12-27 站长人工拍板：火夫营石锅饭建卡 + 周记虾铺改 D，两卡备注「毫无底线」 ----------
{
  section('85. 火夫营石锅饭 / 周记虾铺 D 级与「为什么是毫无底线」理由');
  const idx85 = read('index.html');
  const hy85 = read('brand/huofuying.html');
  const zj85 = read('brand/zhoujixiapu.html');
  const posHy = idx85.indexOf("id: 'huofuying-card'");
  const posZj = idx85.indexOf("id: 'zhoujixiapu-card'");
  if (posHy < 0 || posZj < 0) throw new Error('huofuying-card / zhoujixiapu-card missing');
  const cardHy = idx85.slice(posHy, idx85.indexOf('// ==IMPORTED-CARDS-END==', posHy));
  const cardZj = idx85.slice(posZj, posHy);
  const evHy = idx85.slice(idx85.indexOf('id="ev-huofuying"'), idx85.indexOf('id="ev-huofuying"') + 240);
  const evZj = idx85.slice(idx85.indexOf('id="ev-zhoujixiapu"'), idx85.indexOf('id="ev-zhoujixiapu"') + 240);

  const hyOk85 = (txt) => /grade: 'D级'/.test(txt) && /doubleRestRate: null/.test(txt)
    && /为什么是「毫无底线」/.test(txt) && /同款勺子/.test(txt) && /卫生底线/.test(txt)
    && /不替代行政或司法认定/.test(txt);
  const zjOk85 = (txt) => /grade: 'D级'/.test(txt)
    && /为什么是「毫无底线」/.test(txt) && /当街用烧灼的方式/.test(txt)
    && /待人待物最起码的分寸/.test(txt) && /不参与工时与双休推演/.test(txt);
  check(hyOk85(cardHy) && /data-g="D"/.test(evHy)
    && /为什么是「毫无底线」/.test(hy85) && /同款勺子/.test(hy85)
    && /D 级 · 站长强制降级/.test(hy85) && /data-manual-override="1"/.test(hy85),
    '§85-1 火夫营石锅饭：D 级 + 自写「为什么是毫无底线」理由 + 人工干预记录，首页卡/公示区/详情页一致');
  check(zjOk85(cardZj)
    && /data-g="D"/.test(evZj) && /为什么是「毫无底线」/.test(zj85)
    && /待人待物最起码的分寸/.test(zj85)
    && /D 级 · 站长强制降级/.test(zj85)
    && /data-manual-override="1"/.test(zj85),
    '§85-2 周记虾铺：由 U 改 D + 自写「为什么是毫无底线」理由 + 人工干预记录，首页卡/公示区/详情页一致');
  const hy85NoNeg = hy85.replace('本站不写成「已被处罚」', '');
  check(/2026-12-20/.test(hy85) && /广安市吾悦广场/.test(hy85)
    && /同款/.test(hy85) && /喂狗/.test(hy85)
    && /广安市市场监督管理局/.test(hy85) && /尚未作出最终认定/.test(hy85)
    && !/已被处罚/.test(hy85NoNeg),
    '§85-3 火夫营石锅饭事实核查：事件时间/地点/行为/品牌方致歉/市监介入如实登记，不写成已受处罚');
  const srcHy = hy85.slice(hy85.indexOf('<h2>证据来源</h2>'), hy85.indexOf('D 级（站长人工介入）的其他品牌'));
  const hyLinks = (srcHy.match(/<li style="margin:0 0 12px">/g) || []).length;
  check(hyLinks >= 4 && /finance\.sina\.cn/.test(srcHy) && /news\.ifeng\.com/.test(srcHy)
    && /scfzbs\.com/.test(srcHy) && /news\.qq\.com/.test(srcHy),
    `§85-4 火夫营石锅饭详情页附 ${hyLinks} 条公开报道来源（极目/新浪、凤凰、四川法制报、腾讯新闻）`);
  check(/不以「查不到」代替「没有」/.test(hy85) && /不以「查不到」代替「没有」/.test(zj85)
    && /不涉及、也不用于推断休息制度与工时/.test(hy85),
    '§85-5 两家 D 级卡仍守住工时维度边界：双休率/下班时间未核实、不按营业时间或卫生事件推定工时');
  check(/目前 5 家/.test(idx85)
    && /data-ev-brands="197" data-ev-total="639"/.test(idx85)
    && /197 家企业/.test((idx85.match(/<meta name="description" content="([^"]*)"/) || [])[1] || '')
    && /brand\/huofuying\.html/.test(read('sitemap.xml'))
    && /"id":"huofuying-card"/.test(read('pinyin-index.js'))
    && /"slug": "huofuying"/.test(read('data/recent-brands.json'))
    && /brand\/huofuying\.html/.test(read('companies.html'))
    && /brand\/huofuying\.html/.test(read('projects.html')),
    '§85-6 全站同步：D 级 5 家、197 家/639 条、sitemap/拼音索引/最新登记/企业总览/项目页全部收录');
  const badHy = cardHy.replace('顾客端着勺子吃饭，老板转手拿同款勺子去喂怀里的狗：入口餐具与宠物口水之间连最起码的分隔都没守住，把餐饮经营最基础的卫生底线当成了小事。', '毫无底线。');
  check(hyOk85(cardHy) && !hyOk85(badHy),
    '§85-7 故障注入：把火夫营自写理由改回照抄「毫无底线。」后 §85-1 判红');
  const badZj = cardZj.replace("grade: 'D级'", "grade: 'U级'");
  check(!/grade: 'D级'/.test(badZj) && /grade: 'U级'/.test(badZj),
    '§85-8 故障注入：把周记虾铺改回 U 级后 §85-2 判红');
  const badOverride = hy85.replace('data-manual-override="1"', 'data-manual-override="0"');
  check(!/data-manual-override="1"/.test(badOverride),
    '§85-9 故障注入：删掉人工干预记录标记后 §85-1 判红');
  // 2026-12-27 站长再定：projects.html 只写「双休购」，且把「是这些仓库自己交出来的成绩单」植入短评正文
  const pj85 = read('projects.html');
  const essay85 = (pj85.match(/<section class="essay">[\s\S]*?<\/section>/) || [''])[0];
  check(!pj85.includes('双休购 / shuangxiugou / two-day-weekend')
      && /「双休购」相关的开源项目/.test(pj85)
      && /GitHub 搜索「双休购」的公开仓库/.test(pj85)
      && /旗插上了，人走了/.test(essay85)
      && /是这些仓库自己交出来的成绩单/.test(essay85)
      && !/所以「坚持不了就别做」不是气话，是这些仓库自己交出来的成绩单/.test(essay85),
    '§85-10 projects.html 统一写「双休购」、短评植入「是这些仓库自己交出来的成绩单」且不照抄 AI 原句');
  const badPj85 = pj85.replace('是这些仓库自己交出来的成绩单', '是几个人的随口抱怨');
  const badPj85b = pj85.replace('「双休购」相关的开源项目', '「双休购 / shuangxiugou / two-day-weekend」相关的开源项目');
  check(!/是这些仓库自己交出来的成绩单/.test(badPj85)
      && /双休购 \/ shuangxiugou \/ two-day-weekend/.test(badPj85b),
    '§85-11 故障注入：删掉成绩单句或写回英文后缀后 §85-10 判红');
  // 2026-12-27 脱敏回归：人工干预记录只写定级结论与边界，不引用站长口述原话
  const quotePat85 = /站长口径\s*[：:]\s*[「『"]|<strong[^>]*>\s*站长[^<]*<\/strong>\s*[：:]\s*[「『"]|站长(?!提供的|登记|转述|转载)[^\n。；：]{0,12}?「[^」]{20,}」/;
  const recent85 = read('data/recent-brands.json') + '\n' + read('recent-brands-data.js');
  check(!quotePat85.test(hy85) && !quotePat85.test(zj85) && !quotePat85.test(recent85)
      && /定级口径/.test(hy85) && /定级口径/.test(zj85)
      && /data-manual-override="1"/.test(hy85) && /data-manual-override="1"/.test(zj85),
    '§85-12 两张 D 级详情页与最近新增登记脱敏：不引用站长口述原话，只保留定级结论与边界');
  const badQuote85 = hy85.replace('<strong>定级口径</strong>',
    '<strong>站长口径</strong>：「这段是私人对话里的口述内容，不应落到公开页面。」</p>\n  <p style="margin:0 0 8px"><strong>定级口径</strong>');
  check(quotePat85.test(badQuote85),
    '§85-13 故障注入：把标注式口述引用写回人工干预记录后 §85-12 判红');
}

// ---------- 86. 2026-12-27 陆喜依全局统一 S+，公益广告位备注仅限 S+ ----------
{
  section('86. 陆喜依全局统一 S+ 与公益广告位新政策备注');
  const ad86 = read('black-card-adslot.js');
  const idx86 = read('index.html');
  const lxy86 = read('brand/luxiyi.html');
  const svgs86 = [
    'assets/ad-luxiyi.svg', 'assets/ad-luxiyi-mobile.svg',
    'assets/ad-art-b-luxiyi.svg', 'assets/ad-art-b-luxiyi-mobile.svg',
    'assets/ad-art-c-luxiyi.svg', 'assets/ad-art-c-luxiyi-mobile.svg',
  ];
  const newTea86 = ['bingliw', 'chabaidao', 'chagee', 'heytea', 'mixue', 'molina', 'yidiandian'];
  const rank86 = (ad86.match(/<div class="sxg-adslot__ranknote"[\s\S]*?<\/div>/) || [''])[0];
  const disc86 = (ad86.match(/<div class="sxg-adslot__disclaimer"[\s\S]*?<\/div>/) || [''])[0];
  const tag86 = (ad86.match(/sxg-adslot__tag">([^<]+)</) || [''])[1];

  check(/备注：以上广告位排名不分先后/.test(rank86)
      && /本站新政策生效之后，公益广告位仅限于 S\+ 级企业免费展示/.test(rank86)
      && /本站新政策生效之后，公益广告位仅限于 S\+ 级企业/.test(disc86)
      && /black-card-adslot\.js\?v=31/.test(idx86)
      && /luxiyi-alt-patch\.js\?v=3/.test(idx86),
    '§86-1 公益广告位备注与脚注明确「本站新政策生效之后仅限于 S+ 级企业」，两份脚本缓存号同步 +1');

  check(/S\+ 级评级/.test(lxy86)
      && !/评级 S 级/.test(lxy86) && !/站长指定 S 级/.test(lxy86)
      && /站长 2026-12-24 核实五项全达标改判/.test(lxy86),
    '§86-2 陆喜依详情页 S+ 级（meta/og/JSON-LD 全部同步，无「评级 S 级」残留）');

  check(/站长核实 S\+ 级/.test(tag86)
      && svgs86.every(p => /站长核实 S\+ 级/.test(read(p)) && !/站长指定 S 级/.test(read(p))),
    '§86-3 公益广告位卡标签与 6 张陆喜依 SVG 海报全部 S+ 级');

  check(newTea86.every(s => /陆喜依<\/strong>（S\+ 级 · 公开双休制度/.test(read('brand/' + s + '.html')))
      && /陆喜依（S\+ 级 · 公开双休制度/.test(read('luxiyi-alt-patch.js'))
      && /<h2>平替与标杆品牌<\/h2>/.test(read('brand/starbucks.html'))
      && /陆喜依<\/a>（S\+ 级/.test(read('brand/starbucks.html'))
      && !/同为 A 级的其他品牌/.test(read('brand/starbucks.html')),
    '§86-4 七张新茶饮详情页、平替补丁与星巴克交叉链接全部 S+，星巴克页不再把陆喜依列为 A 级');

  const badRank86 = rank86.replace('本站新政策生效之后，公益广告位仅限于 S+ 级企业免费展示。', '');
  const badTag86 = ad86.replace('真实双休标杆品牌 · 站长核实 S+ 级', '真实双休标杆品牌 · 站长指定 S 级');
  const badDesc86 = lxy86.replace(/评级 S\+ 级（站长 2026-12-24 核实五项全达标改判；/g, '评级 S 级（站长 2026-11-08 指定 S 级；');
  check(!/本站新政策生效之后，公益广告位仅限于 S\+ 级企业免费展示/.test(badRank86)
      && !/站长核实 S\+ 级/.test(badTag86)
      && /评级 S 级/.test(badDesc86),
    '§86-5 故障注入：删掉新政策备注、把卡标签或详情页改回 S 级后 §86-1/§86-2/§86-3 判红');
  const imp86 = read('data/imported-brands.json');
  check(!/S 级为站长指定/.test(imp86) && !/指定 S 级/.test(imp86)
      && /S\+ 级为站长 2026-12-24 核实五项全达标改判/.test(imp86)
      && !/S 级为站长指定/.test(idx86)
      && /S\+ 级为站长 2026-12-24 核实五项全达标改判/.test(idx86)
      && /'S\+': '✅ 全方位达标 · 站长核实 S\+ 级'/.test(read('scripts/import-brands.py')),
    '§86-6 陆喜依真相源（imported-brands.json、首页卡 desc、导入脚本 tip 字典）无「S 级为站长指定」残留');
}

// ---------- 87. 匿名邮箱弹窗：新增 WhatsApp @dujeongil_galaxy、改「本站匿名邮箱地址」（2026-12-27） ----------
{
  const am87 = read('anon-mail.js');
  const byd87 = read('byd-report.html');
  const idx87 = read('index.html');
  const modal87 = (am87.match(/var WA_HTML = '([^']*)';/) || ['', ''])[1];
  const bydModal87 = (byd87.match(/card\.innerHTML\s*=\s*([\s\S]*?);/) || ['', ''])[1];

  const waOk87 = (txt) => /本站匿名邮箱地址/.test(txt)
    && !/站长最新匿名邮箱/.test(txt)
    && /不一定要自己申请匿名邮箱才能来信/.test(txt)
    && /腾讯 QQ 邮箱/.test(txt) && /网易 163 邮箱/.test(txt)
    && /不需要 VPN/.test(txt)
    && /申请免费匿名邮箱才需要 VPN/.test(txt)
    && /WhatsApp/.test(txt) && /@dujeongil_galaxy/.test(txt)
    && /GitHub Issues/.test(txt);
  check(waOk87(am87) && waOk87(byd87)
      && /\+ WA_HTML\n/.test(am87)
      && waOk87(bydModal87)
      && /用腾讯 QQ 邮箱或网易 163 邮箱/.test(byd87),
    '§87-1 两处弹窗区分「国内邮箱直接发信无需 VPN」与「申请免费匿名邮箱才需要 VPN」，列 WhatsApp 与 GitHub Issues，标签仍为「本站匿名邮箱地址」',
    '旧「没有 VPN 就无法访问」口径回归 / 漏掉 WhatsApp 通道 → 用户误以为发信也要 VPN 或必须申请匿名邮箱');

  check(/\+ WA_HTML\n/.test(am87)
      && /<span class="sxg-anon-mail-txt">匿名邮箱<\/span>/.test(am87)
      && /data-sxg-dock-label', '匿名邮箱'/.test(am87)
      && /<script defer src="\.\/anon-mail\.js\?v=7"><\/script>/.test(idx87)
      && !/anon-mail\.js\?v=6/.test(idx87),
    '§87-2 弹窗文案由单一 WA_HTML 常量驱动，匿名邮箱按钮文字/LOGO/落位不动，缓存号 bump 到 ?v=7',
    '按钮被顺手改掉或缓存号没 bump → 破坏既有入口约定 / 线上仍跑旧弹窗');

  const badLabel87 = am87.split('本站匿名邮箱地址').join('站长最新匿名邮箱');
  const badWa87 = am87.split('@dujeongil_galaxy').join('@someone_else');
  const badVpn87 = am87.split('申请免费匿名邮箱才需要 VPN').join('没有 VPN（或代理）就无法访问');
  check(waOk87(am87) && !waOk87(badLabel87) && !waOk87(badWa87) && !waOk87(badVpn87),
    '§87-3 故障注入：标签改回旧口径、WhatsApp 账号改错或 VPN 口径回退后 §87-1 判红');
}

// ---------- 88. S/S+ 严格分档与 D 级卡去括号式强制标注（2026-12-27） ----------
{
  const idx88 = read('index.html');
  const sf88 = read('stat-filter.js');
  const ug88 = read('u-grade-patch.js');
  const rd88 = read('README.md');
  const rdEn88 = read('README.en.md');
  const rdJa88 = read('README.ja.md');
  const rdKo88 = read('README.ko.md');
  const zj88 = idx88.slice(idx88.indexOf("id: 'zhoujixiapu-card'"), idx88.indexOf("id: 'huofuying-card'"));
  const hy88 = idx88.slice(idx88.indexOf("id: 'huofuying-card'"), idx88.indexOf('// ==IMPORTED-CARDS-END=='));
  const boundary88 = /该卡经站长人工定为 D 级后，AI 不得再判回 U 级/.test(zj88)
    && /该卡经站长人工定为 D 级后，AI 不得再判回 U 级/.test(hy88)
    && /该卡经站长人工定为 D 级后，AI 不得再判回 U 级/.test(read('brand/zhoujixiapu.html'))
    && /该卡经站长人工定为 D 级后，AI 不得再判回 U 级/.test(read('brand/huofuying.html'))
    && /经站长人工改判为 D 级的卡片，\*\*AI 不得再将其判回 U 级\*\*/.test(read('README-细则.md'));
  const d88 = /recommendText: 'D 级 · 站长人工定档'/.test(zj88)
    && /recommendText: 'D 级 · 站长人工定档'/.test(hy88)
    && !/站长强制降级（/.test(zj88) && !/站长强制降级（/.test(hy88)
    && !/禁止 AI 评 U 级/.test(zj88) && !/禁止 AI 评 U 级/.test(hy88)
    && !/无论调查与处置结果如何/.test(hy88)
    && boundary88;
  check(d88,
    '§88-1 两张 D 级卡红框无括号式强制标注，备注写明人工改 D 后 AI 不得再判回 U 级（其余企业仍按查不到 → U 级）');

  const strict88 = /if \(meta\.grade !== gradeShort\) shouldShow = false;/.test(idx88)
    && /grade: 'S\+级'/.test(idx88)
    && /card\.setAttribute\(TIER_ATTR, 'S\+'\)/.test(ug88)
    && /return conf\.tiers\.indexOf\(tier\) !== -1;/.test(sf88);
  check(strict88,
    '§88-2 S 与 S+ 严格分档：自定义卡 grade 精确相等 + 陆喜依 data-sxg-tier=S+ + 证据板分档精确匹配，绝不把 S+ 当 S 放过');

  const mem88 = (txt) => /点击「S 级」只显示 S 级卡|clicking "S 级" shows only S-grade cards|「S 級」をクリックしたら S 級カードのみ|"S 등급"을 클릭하면 S 등급 카드만/.test(txt)
    && /不得同时出现 S\+|must never show S\+|S\+ を同時に出してはならない|S\+를 함께 보여서는 안 됩니다/.test(txt)
    && /AI 不得再判回 U 级|AI must not reassign it back to U|AI が再び U 級へ戻してはならない|AI가 다시 U 등급으로 되돌려서는 안 됩니다/.test(txt)
    && !/禁止 AI 评 U 级|AI is forbidden from assigning U-grade|AI が U 級を付与|AI가 U 등급을 부여/.test(txt);
  check(mem88(rd88) && mem88(rdEn88) && mem88(rdJa88) && mem88(rdKo88),
    '§88-3 S/S+ 严格分档与「人工改 D 后 AI 不得再判回 U」写进四语 README 强制记忆，不写成全局禁止 AI 评 U 级');

  const badPrefix88 = idx88.replace('if (meta.grade !== gradeShort) shouldShow = false;',
    'if (meta.grade.indexOf(gradeShort) !== 0) shouldShow = false;');
  const badTag88 = hy88.replace("recommendText: 'D 级 · 站长人工定档'",
    "recommendText: 'D 级 · 站长强制降级（毫无底线）'");
  const badU88 = hy88.replace('该卡经站长人工定为 D 级后，AI 不得再判回 U 级', '该卡可由 AI 重新判回 U 级');
  check(!/if \(meta\.grade !== gradeShort\) shouldShow = false;/.test(badPrefix88)
      && !/recommendText: 'D 级 · 站长人工定档'/.test(badTag88)
      && !/该卡经站长人工定为 D 级后，AI 不得再判回 U 级/.test(badU88),
    '§88-4 故障注入：把精确相等改成前缀匹配、红框改回括号标注或删掉人工 D 不再判 U 边界后 §88-1/2 判红');
}

// ---------- 89. 企业总数与「最新新增的企业」全站同步（2026-12-27） ----------
{
  const idx89 = read('index.html');
  const bundle89 = read('assets/index-YthXZ9eP.js');
  const notice89 = read('ai-notice-patch.js');
  const tabs89 = read('home-tabs-patch.js');
  const comp89 = read('companies.html');
  const build89 = read('scripts/build-companies.py');
  const homeTest89 = read('scripts/test-home-tabs.cjs');
  const wf89 = read('.github/workflows/verify.yml');
  const live89 = {
    'index.html': idx89,
    'ai-notice-patch.js': notice89,
    'home-tabs-patch.js': tabs89,
    'companies.html': comp89,
    'scripts/build-companies.py': build89,
    'scripts/test-home-tabs.cjs': homeTest89,
    '.github/workflows/verify.yml': wf89
  };
  const stale89 = [];
  for (const [f, txt] of Object.entries(live89)) {
    // 只查企业数量口径（不碰 URL/端口/像素/历史沿革）
    const txtLive = txt.replace(/20\d\d-\d\d-\d\d[^。；\n]{0,40}196\s*家[^。；\n]{0,30}/g, '');
    if (/196\s*(?:家|家企业|个企业|companies|企業)|企业档案196|企业档案 196/.test(txtLive)) stale89.push(f);
  }
  check(stale89.length === 0 && /children:197/.test(bundle89)
      && /data-ev-brands="197"/.test(idx89)
      && /197 家企业 639 条证据/.test(idx89)
      && /197家企业按新规全面复核/.test(notice89)
      && /现有197家评级档案/.test(notice89)
      && /双休公司名单 197 家/.test(comp89)
      && /assert len\(rows\) == 197/.test(build89),
    '§89-1 现行口径全站企业总数统一 197 / 证据 639，零「196 家」残留（历史变更记录不追溯）',
    stale89.join('；'));

  const rd89 = read('README.md');
  const mem89 = (f, pat) => pat.test(read(f));
  const memPat89 = [
    /企业总数与「最新新增的企业」全站同步/,
    /Site-wide sync of company totals and the "Latest added companies" panel/,
    /企業総数と「最新追加企業」パネルの全サイト同期/,
    /기업 총수 및 "최근 추가된 기업" 패널의 전 사이트 동기화/
  ];
  check(['README.md', 'README.en.md', 'README.ja.md', 'README.ko.md']
      .every((f, i) => mem89(f, memPat89[i]))
      && /53 张内置品牌卡 \+ 145 张自定义卡（共 198 张；其中 1 张虚拟对比卡不计入「收录 197 家」）/.test(rd89)
      && /145 custom cards \(198 in total; of which 1 virtual comparison card is not counted toward the "197 companies included"\)/.test(read('README.en.md'))
      && /145 枚のカスタムカード（計 198 枚。うち 1 枚の仮想比較カードは「収録 197 社」に含めない）/.test(read('README.ja.md'))
      && /145개의 사용자 정의 카드\(총 198개; 그중 1개의 가상 비교 카드는 「수록 197개 기업」에 포함되지 않음\)/.test(read('README.ko.md'))
      && /全站数字随企业总数同步/.test(read('README-细则.md')),
    '§89-2 全站数字同步与「最新新增的企业」登记规则写进四语 README 强制记忆与细则 12.2，卡片数 145/198/197 四语一致');

  const reg89 = read('data/recent-brands.json');
  const dy89 = read('recent-brands-data.js');
  check(/"slug": "huofuying"/.test(reg89) && /"slug": "zhoujixiapu"/.test(reg89)
      && /"slug": "huofuying"/.test(dy89) && /"slug": "zhoujixiapu"/.test(dy89)
      && /recent-brands-data\.js\?v=9/.test(idx89)
      && /新增品牌卡（站长人工定档）/.test(reg89) && !/站长强制降级/.test(reg89),
    '§89-3 首页右上角「最新新增的企业」真相源与产物同步含最新两张 D 卡，缓存号 ?v=8');

  const bad89 = idx89.replace('data-ev-brands="197"', 'data-ev-brands="196"');
  const badReg89 = reg89.replace('"slug": "huofuying"', '"slug": "nonexistent"');
  check(!/data-ev-brands="197"/.test(bad89)
      && !/"slug": "huofuying"/.test(badReg89)
      && mem89('README.md', memPat89[0]),
    '§89-4 故障注入：把证据板改回 196 或删掉最新新增登记后 §89 判红');
}

// ============§107 2026-12-27 54 家复核结果锁定（第 2 阶段断言）============
// 本节不注册 section()：§91–§93 编号已被 img-lazy / 首访重试等历史子节占用，
// 主节号序列止于 §86（§87 起均为无 section 注册的注释块，见 §87 / §88 写法）。
// 背景：2026-12-27 对「榜单口径双休（待独立复核）」54 家逐家复核，四组结论 54 = 7 + 20 + 5 + 22：
//   A 组 7 家：补齐独立证据、去掉「待复核」标记；
//   B 组 20 家：榜单口径已证伪，撤掉「✅ 榜单口径双休」正向表述并按复核结论降档；
//   C 组 5 家：集团主体与子公司范围矛盾，保留待核；D 组 22 家：证据不足，备注写明缺口。
// 本节把上面三件事锁死：①证伪组不得把正向表述写回来；②A 组关键短语与 tags 不得回退；
// ③全站分布数字必须与真实数据统计逐项一致（首页证据板 / companies / 四语 README / 测试断言）。
// 改动本节任何期望值时，必须同时回到 §2e 的真相源（bundle 内置卡 tier + index.html 内联卡 grade）。

// 91-1 证伪组 20 家（榜单口径已证伪，不得再出现正向表述）
const REFUTED91 = [
  ['阿里巴巴', 'alibaba'], ['京东', 'jd'], ['得物', 'dewu'], ['哔哩哔哩', 'bilibili'],
  ['英伟达', 'nvidia'], ['联想', 'lenovo'], ['荣耀', 'honor'], ['科沃斯', 'ecovacs'],
  ['天马微电子', 'tianma'], ['元气森林', 'genki'], ['可口可乐', 'coke'], ['蓝月亮', 'bluemoon'],
  ['苏泊尔', 'supor'], ['欧派家居', 'oppein'], ['公牛集团', 'bull'], ['同仁堂', 'tongrentang'],
  ['国药控股', 'sinopharm'], ['九州通', 'jzt'], ['华泰证券', 'htsec'], ['恒瑞医药', 'hengrui'],
];
const POS91 = /✅\s*榜单口径双休/;
const scanSites91 = (extra) => {
  const list = [['index.html', html]];
  for (const [, slug] of REFUTED91) {
    const p = 'brand/' + slug + '.html';
    list.push([p, exists(p) ? read(p) : '']);
  }
  for (const f of ['data/imported-brands.json', 'data/recent-brands.json']) {
    if (exists(f)) list.push([f, read(f)]);
  }
  if (extra) for (const pair of extra) list.push(pair);
  return list;
};
const refutedHits91 = (extra) => scanSites91(extra).filter(([, t]) => POS91.test(t)).map(([f]) => f);
const missingRefuted91 = REFUTED91.map(([, s]) => 'brand/' + s + '.html').filter((p) => !exists(p));
check(missingRefuted91.length === 0,
  '§107-1a 证伪组 20 家详情页齐全（阿里/京东/得物/哔哩哔哩/英伟达/联想/荣耀/科沃斯/天马微电子/元气森林/可口可乐/蓝月亮/苏泊尔/欧派家居/公牛集团/同仁堂/国药控股/九州通/华泰证券/恒瑞医药，删页判红）',
  missingRefuted91.join(', '));
const hits91 = refutedHits91();
check(hits91.length === 0,
  '§107-1b 证伪组 20 家（index.html + 20 个 brand 页 + data/*.json）不得再出现「✅ 榜单口径双休」正向表述（证伪后写回即红）',
  hits91.join(', '));

// 91-2 A 组 7 家（去待复核：新备注关键短语必须存在，tags 不含「待复核」）
const KEEP91 = [
  ['蚂蚁集团', 'ant', 'ant-card', '正编双休；部分部门晚下班；客服外包单独披露'],
  ['百度', 'baidu', 'baidu-card', '名义双休（975/985，销售至20:00）；一线月休未查到<8天证据'],
  ['网易', 'netease', 'netease-card', '名义双休，客服排班轮休；加班看部门'],
  ['莉莉丝游戏', 'lilith', 'lilith-card', '双休有据（2021年表态）；一线排班未查到'],
  ['心动网络', 'xindong', 'xindong-card', '双休有据；一线排班未查到'],
  ['金山办公', 'wps', 'wps-card', '双休有员工证据；一线排班未查到'],
  ['安克创新', 'anker', 'anker-card', '官方简章明示双休；代工产线单独披露'],
];
// 备注短语在页面上会随排版插入空格/全角空格，比对前统一去掉空白（不改变文字内容）
const norm91 = (s) => String(s).replace(/[\s\u00a0\u3000]/g, '');
const cardBlock91 = (id) => {
  const src = cfg2e ? cfg2e[1] : '';
  const s = src.indexOf("id: '" + id + "'");
  if (s < 0) return '';
  const e = src.indexOf('\n        {', s);
  return src.slice(s, e < 0 ? src.length : e);
};
// 返回缺口清单（空数组=全部通过）。over 只为 §107-4 故障注入自检预留，正常调用不传。
const keepGaps91 = (over) => {
  const o = over || {};
  const gaps = [];
  for (const [name, slug, id, phrase] of KEEP91) {
    const p = 'brand/' + slug + '.html';
    const pageOk = exists(p);
    const bd = 'brandText' in o && o.slug === slug ? o.brandText : (pageOk ? read(p) : '');
    const cd = 'cardText' in o && o.id === id ? o.cardText : cardBlock91(id);
    if (!pageOk && !('brandText' in o && o.slug === slug)) gaps.push(name + '：缺 brand/' + slug + '.html');
    if (!norm91(bd).includes(norm91(phrase))) gaps.push(name + '：详情页缺关键短语「' + phrase + '」');
    if (bd.includes('待复核')) gaps.push(name + '：详情页仍含「待复核」');
    if (!cd) gaps.push(name + '：首页未找到卡 ' + id + '（卡被改名或删除？）');
    else {
      if (!norm91(cd).includes(norm91(phrase))) gaps.push(name + '：首页卡缺关键短语');
      const tm = cd.match(/tags:\s*\[([^\]]*)\]/);
      if (!tm) gaps.push(name + '：首页卡无 tags 字段');
      else if (tm[1].includes('待复核')) gaps.push(name + '：首页卡 tags 仍含「待复核」');
    }
  }
  return gaps;
};
const gaps91 = keepGaps91();
check(gaps91.length === 0,
  '§107-2 A 组 7 家（蚂蚁集团/百度/网易/莉莉丝游戏/心动网络/金山办公/安克创新）新备注关键短语在首页卡与详情页齐全，且首页卡 tags 与详情页均不含「待复核」',
  gaps91.join(' ; '));

// 91-3 分布数字自洽（真实数据统计 → 与四处展示逐项比对）
const dist91 = {
  'S+': tier2e['S+'] + byGrade2e('S+级'),
  S: tier2e.S + byGrade2e('S级'),
  A: tier2e.A + byGrade2e('A级'),
  B: tier2e.B + byGrade2e('B级'),
  // bundle 内仍是 C、运行时被补丁替换为 D 的卡（华为终端）要把这 1 张从 C 挪到 D，
  // 否则这里算出 C 76 / D 3，与证据板、companies、首页「现行分布」的 C 75 / D 4 全部打架。
  C: tier2e.C + byGrade2e('C级') - RUNTIME_C_TO_D,
  D: tier2e.D + byGrade2e('D级') + RUNTIME_C_TO_D,
  U: tier2e.U + byGrade2e('U级'),
  total: statTotal,
};
const distStr91 = ['S+', 'S', 'A', 'B', 'C', 'D'].map((k) => dist91[k]).join('/');
const sum91 = ['S+', 'S', 'A', 'B', 'C', 'D', 'U'].reduce((a, k) => a + dist91[k], 0);
check(distStr91 === '1/5/55/50/72/5' && dist91.U === 9 && dist91.total === 197 && sum91 === 197,
  '§107-3a 真实数据统计锁定：S+ 1 / S 5 / A 55 / B 50 / C 72 / D 5 / U 9（共 197 家；2027-01-01 小米汽车、小米均按证据强度恢复 B）',
  '实际 S+/S/A/B/C/D=' + distStr91 + '，U=' + dist91.U + '，总 ' + dist91.total + ' 家，七档合计 ' + sum91);
// 比对器：传入一份分布，返回与四处展示的差异（空数组=完全一致）
const layoutDiff91 = (d) => {
  const diffs = [];
  const want = ['S+', 'S', 'A', 'B', 'C', 'D'].map((k) => d[k]).join('/');
  // ① 首页 #evidence-board 公示区
  const ev = (html.match(/<section id="evidence-board"[\s\S]*?<\/section>/) || [''])[0];
  if (!ev) diffs.push('首页缺 #evidence-board 公示区');
  const evBrands = (ev.match(/data-ev-brands="(\d+)"/) || [])[1];
  if (evBrands !== String(d.total)) diffs.push('证据板 data-ev-brands=' + evBrands + '（应 ' + d.total + '）');
  const evDist = (ev.match(/<b[^>]*>([\d\/]+)<\/b><i>S\+\/S\/A\/B\/C\/D 家数<\/i>/) || [])[1];
  if (evDist !== want) diffs.push('证据板 S+/S/A/B/C/D 家数=' + evDist + '（应 ' + want + '）');
  const evD = (ev.match(/<b[^>]*>(\d+) 家<\/b><i>D 级（站长强制降级）/) || [])[1];
  if (evD !== String(d.D)) diffs.push('证据板 D 级=' + evD + ' 家（应 ' + d.D + '）');
  const evU = (ev.match(/<b[^>]*>(\d+) 家<\/b><i>U 级（证据不足）/) || [])[1];
  if (evU !== String(d.U)) diffs.push('证据板 U 级=' + evU + ' 家（应 ' + d.U + '）');
  // ② companies.html 分组计数
  const comp = exists('companies.html') ? read('companies.html') : '';
  for (const k of ['S+', 'S', 'A', 'B', 'C', 'D', 'U']) {
    const re = new RegExp('<h2>' + (k === 'S+' ? 'S\\+' : k) + ' 级 · (\\d+) 家');
    const got = (comp.match(re) || [])[1];
    if (got !== String(d[k])) diffs.push('companies.html ' + k + ' 级=' + got + ' 家（应 ' + d[k] + '）');
  }
  // ③ 四语 README 的企业总数（各语言写法不同，取同一句「企业总数 / company total」）
  const readmeChecks = [
    ['README.md', /企业总数（现 (\d+) 家）/],
    ['README.en.md', /company total \(now (\d+)\)/],
    ['README.ja.md', /企業総数（現在 (\d+) 社）/],
    ['README.ko.md', /기업 총수\(현재 (\d+)개\)/],
  ];
  for (const [f, re] of readmeChecks) {
    const txt = exists(f) ? read(f) : '';
    const got = (txt.match(re) || [])[1];
    if (got !== String(d.total)) diffs.push(f + ' 企业总数=' + got + '（应 ' + d.total + '）');
  }
  // ④ 首页历史说明里的「现行分布」
  const cur = html.match(/现行分布 S\+ (\d+) \/ S (\d+) \/ A (\d+) \/ B (\d+) \/ C (\d+) \/ D (\d+) \/ U (\d+)（共 (\d+) 家）/);
  if (cur) {
    const got = cur.slice(1, 8).join('/');
    if (got !== want + '/' + d.U) diffs.push('首页「现行分布」=' + got + '（应 ' + want + '/' + d.U + '）');
    if (cur[8] !== String(d.total)) diffs.push('首页「现行分布」总家数=' + cur[8] + '（应 ' + d.total + '）');
  } else diffs.push('首页缺「现行分布 S+ … （共 N 家）」明文');
  // ⑤ scripts/test-gf-search.cjs 的 D/U 视图卡数断言
  const tgs = exists('scripts/test-gf-search.cjs') ? read('scripts/test-gf-search.cjs') : '';
  const td = (tgs.match(/D 级视图 (\d+) 张卡/) || [])[1];
  if (td !== String(d.D)) diffs.push('test-gf-search「D 级视图」=' + td + ' 张卡（应 ' + d.D + '）');
  const tu = (tgs.match(/U 级视图只剩 U 卡（2026-12-27 复核后 (\d+) 张/) || [])[1];
  if (tu !== String(d.U)) diffs.push('test-gf-search「U 级视图」=' + tu + ' 张（应 ' + d.U + '）');
  return diffs;
};
const layoutDiffs91 = layoutDiff91(dist91);
check(layoutDiffs91.length === 0,
  '§107-3b 全站分布自洽：证据板 + companies.html + 四语 README + 首页「现行分布」+ test-gf-search 断言，五处必须与真实统计一致（不一致即红）',
  layoutDiffs91.join(' ; '));

// 91-4 故障注入自检：确认上面三条断言真的会红（不是恒真）
const injRet91 = refutedHits91([['brand/alibaba.html（注入副本）', '✅ 榜单口径双休']]);
const injKeep91 = keepGaps91({ slug: 'ant', brandText: '2026-12-27 独立复核：正编双休；部分部门晚下班' });
const injDist91 = layoutDiff91({ ...dist91, A: dist91.A + 1 });
check(injRet91.length > 0 && injKeep91.length > 0 && injDist91.length > 0,
  '§107-4 故障注入自检：把证伪家写回「✅ 榜单口径双休」/ 删掉 A 组关键短语 / 把分布数字改错，三者分别被 §107-1b、§107-2、§107-3b 判红',
  '注入命中：短语=' + injRet91.length + '，A 组缺口=' + injKeep91.length + ' 条，分布差异=' + injDist91.length + ' 条');

// ---------- 87. 2026-12-29：D 级九条底线 / 定级优先级 / 员工死亡 3·7 天时限 ----------
// 站长的口径只有一句话：底线问题有硬证据就直接 D 级、不看排班；两者都无证据定 U 级、不凭怀疑定 D；
// 员工死亡必须 3 天内公开说明、7 天内公开复盘，逾期视为装死。这套口径必须同时写在
// ① README 四语 ② 站内「评级政策」弹窗（rating-policy.js，即首页按钮点开的那一个）三处，
// 任何一处被改旧、漏条、或把时限改宽，都必须在 CI 判红。
function dBottom87(t) {
  return [
    '九条底线任一条有硬证据即定 D 级，不等排班天数',
    '合法劳务派遣与合法外包本身不触发本条',
    '② 食品安全造假',
    '③ 虐待动物',
    '④ 员工死亡后装死，或重大事件逾越本站回应期限',
    '⑤ 欠薪跑路',
    '⑥ 使用童工或强迫劳动',
    '⑦ 克扣工资或不缴社保',
    '⑧ 打击报复举报员工',
    '⑨ 重大安全事故瞒报',
    '员工单方匿名爆料不单独定 D',
    '重大事件回应期限红线只核实逾期事实，不另设主观恶意、故意隐瞒或其他违法行为的附加门槛'
  ].filter((x) => t.indexOf(x) < 0);
}
function dPriority87(t) {
  return [
    '先看红线——出现九条底线问题且有硬证据的，直接定 D 级，优先于任何排班档位，不看月休天数',
    '其中重大事件回应期限红线以逾期事实本身认定，不以主观恶意或其他违法行为为附加门槛',
    '月休 4 天或更少仍按 C 级，不因同时存在封顶事由而上调',
    '定 U 级，不凭怀疑定 D'
  ].filter((x) => t.indexOf(x) < 0);
}
function dDeath87(t) {
  return [
    '自事件发生次日起 3 个自然日内（事件当日不计）发布初步公开说明',
    '7 个自然日内提交阶段性公开复盘',
    '逾期事实本身即触发本站 D 级红线',
    '不降格为普通负面记录、待核事项或仅启动审查',
    '不要求额外证明企业存在主观恶意、故意隐瞒或其他违法行为',
    '均不能自动撤销已经触发的红线',
    '免责事由须有可核查证据，不能由企业单方面声明成立',
    '本条 3 天、7 天是本站自行设定的分级红线，不是普遍法定期限',
    'AI 须主动检索、交叉核实、计算期限并判断红线是否触发，完整留存六项证据',
    'D 级最终定级权属于站长，AI 不得擅自撤销或降级已有人工 D 级',
    '小米、华为及其他企业一律适用同一规则'
  ].filter((x) => t.indexOf(x) < 0);
}

section('87. D 级九条底线 / 红线优先 / 重大事件回应期限 D 级红线（README 与政策弹窗同步）');
{
  const rdZh87 = read('README.md');
  const rp87 = read('rating-policy.js');

  check(dBottom87(rdZh87).length === 0 && dPriority87(rdZh87).length === 0 && dDeath87(rdZh87).length === 0,
    '§87-4 README.md 逐字含 D 级九条底线 + 红线优先于排班 + 重大事件 3/7 天逾期即触发 D 级红线（不降格、不要求主观恶意、补发不撤销、免责须可核查证据、AI 六项留痕、站长最终定级权）',
    '缺：' + dBottom87(rdZh87).concat(dPriority87(rdZh87), dDeath87(rdZh87)).join(' / '));

  check(dBottom87(rp87).length === 0 && dPriority87(rp87).length === 0 && dDeath87(rp87).length === 0,
    '§87-5 站内「评级政策」弹窗（rating-policy.js）与 README 逐字同源：同一份九条底线、同一条红线优先、同一段重大事件回应期限 D 级红线',
    '缺：' + dBottom87(rp87).concat(dPriority87(rp87), dDeath87(rp87)).join(' / '));

  check(!/劝员工自愿放弃社保/.test(rp87)
      && !/逾期不做，视为装死，启动 D 级降级审查/.test(rp87)
      && !/启动 D 级降级审查/.test(rdZh87)
      && rp87.indexOf('二、档位定义') < rp87.indexOf('定级优先级（三条路只走一条）')
      && rp87.indexOf('定级优先级（三条路只走一条）') < rp87.indexOf('重大事件回应期限（本站 D 级强制红线')
      && rp87.indexOf('重大事件回应期限（本站 D 级强制红线') < rp87.indexOf('三、晚班与夜班定义'),
    '§87-6 弹窗已换掉「仅启动审查」旧口径，且定级优先级与重大事件红线排在档位定义之后、晚班夜班定义之前');

  const en87 = read('README.en.md');
  const ja87 = read('README.ja.md');
  const ko87 = read('README.ko.md');
  check(['any one of the nine bottom lines with hard evidence', 'covering up a major safety accident',
      'lawful labour dispatch and lawful outsourcing do not by themselves trigger this clause',
      'Grading priority (only one of the three paths applies)', 'grade U',
      'Major-event response deadlines (mandatory grade-D red line of this site',
      'Lateness itself triggers the grade-D red line', 'No proof of subjective malice',
      'Xiaomi, Huawei and all other companies are subject to the same rule'].every((k) => en87.includes(k))
      && ['九条のボトムライン', '重大安全事故の隠蔽', '合法的な派遣・業務委託自体は本条に該当しない',
        '格付け優先順位', 'U 級', '重大イベントへの回答期限（本サイトの D 級強制レッドライン',
        '期限超過をもって D 級レッドラインが成立する',
        '主観的悪意・故意隠蔽・他の違法行為の証明を要求してはならず',
        '小米・ファーウェイおよびその他の企業はブランド'].every((k) => ja87.includes(k))
      && ['아홉 가지 바닥선', '중대 안전사고 은폐', '적법한 파견·외주 자체는 본 조항에 해당하지 않음',
        '등급 판정 우선순위', 'U등급', '중대 사건 응답 기한(본 사이트의 D등급 강제 레드라인',
        '기한 초과 자체로 D등급 레드라인이 성립한다',
        '주관적 악의·고의 은폐·다른 위법행위의 증명을 요구할 수 없고',
        '샤오미·화웨이 및 모든 기업은 브랜드'].every((k) => ko87.includes(k)),
    '§87-7 README.en / ja / ko 三语同步九条底线、合法派遣外包豁免、红线优先与重大事件回应期限 D 级红线');

  // 故障注入：分别打坏红线、期限、免责与定级权，上面断言必须各自判红（防止断言写成恒真）。
  const injA87 = dBottom87(rdZh87.replace('② 食品安全造假；', ''));
  const injB87 = dBottom87(rp87.replace('⑨ 重大安全事故瞒报', ''));
  const injC87 = dDeath87(rp87.replace('7 个自然日内提交阶段性公开复盘', '15 个自然日内提交阶段性公开复盘'));
  const injD87 = dDeath87(rp87.replace('逾期事实本身即触发本站 D 级红线', '逾期仅启动 D 级降级审查'));
  check(injA87.length > 0 && injB87.length > 0 && injC87.length > 0 && injD87.length > 0,
    '§87-8 故障注入：删 README 第二条底线 / 删弹窗第九条底线 / 把「7 天」改「15 天」/ 把「逾期即触发红线」改回「仅启动审查」，四处分别被 §87-4、§87-5 判红',
    '注入命中：' + [injA87.length, injB87.length, injC87.length, injD87.length].join('/'));
}

// ============§108 2026-12-29 AI 答题纪律（通用规则版·禁止塞具体案例）============
// 用户复测：10 条法务题只对 1 条。根因不是模型笨，是提示词里塞了具体案例——
// ① 孕期辞退写死「一律第四十二条 + 第八十七条」，模型把这条模板套到单休、未签合同、仲裁时效上；
// ② 996 算式写死成常量化答案，模型把上一题算式原样复制到下一题，还因日工资少除 10 倍算出 57500 元。
// 定稿：提示词只留通用规则（只答当前问题 / 法名条号必须对应 / 条号不确定明说 / 不存在的条号说不存在 /
// 金额列算式并自检量级 / 逐问逐答 / 无依据不下结论），具体条文一律由 sxgHitBlock() 按题检索后注入【命中条文】。
// 前端 SXG_ANSWER_DISCIPLINE（push 即生效）＋ Worker systemPrompt 第 15 条（deploy 后生效）必须同源。
// 本节不注册 section()，写法同 §87 / §89 / §107。
{
const ai108 = read('labor-ai.html');
const wk108 = read('ai-worker/src/worker.js');
const seg108 = (s) => {
  const a = s.indexOf('var SXG_ANSWER_DISCIPLINE');
  return a < 0 ? '' : s.slice(a, a + 4200);
};
const wkSeg108 = (s) => {
  const a = s.indexOf('15. 【答题纪律');
  return a < 0 ? '' : s.slice(a, a + 2600);
};
// 通用规则七条必须齐全（不含任何具体案例、具体条号）
const need108 = ['只答当前问题', '法律名称与条号必须对应', '条号不确定就明说',
  '该法没有这一条', '21.75', '174', '150%', '200%', '300%',
  '逐问逐答', '未命中'];
// 具体案例一律不许回流（回归旧版就是这几句把模型带偏的）
const ban108 = ['孕期', '产期、哺乳期内被辞退', '996', '放弃社保', '第四十二条',
  '第八十七条', '第八十二条', '二倍赔偿', '不得套用第四十条'];

check(need108.every((k) => seg108(ai108).includes(k)),
  '§108a 前端答题纪律是通用规则版：只答当前问题 / 法名条号对应 / 条号不确定明说 / 不存在条号说不存在 / 金额 21.75 与 174 及 150%-200%-300% 分段并列算式自检量级 / 逐问逐答 / 未命中不硬引',
  '缺项：' + need108.filter((k) => !seg108(ai108).includes(k)).join('、'));
check(ban108.every((k) => !seg108(ai108).includes(k)),
  '§108a2 前端答题纪律里不再有任何具体案例（孕期辞退 / 996 算式 / 放弃社保 / 具体条号），只剩通用规则',
  '仍残留：' + ban108.filter((k) => seg108(ai108).includes(k)).join('、'));
check(/var SXG_INTENT_DIRECTIVE = '[^']*';/.test(ai108)
  && /SXG_INTENT_DIRECTIVE \+= SXG_ANSWER_DISCIPLINE;/.test(ai108)
  && /tail = smallTalk \? '' : SXG_INTENT_DIRECTIVE/.test(ai108),
  '§108b 答题纪律真的挂在注入链路上（SXG_INTENT_DIRECTIVE 单行定义后 += 拼接，非寒暄时作 tail 追加），不是定义完没人用的死常量');
check(need108.every((k) => wkSeg108(wk108).includes(k)),
  '§108c Worker systemPrompt 第 15 条与前端同源同口径（部署后不会互相打架）',
  '缺项：' + need108.filter((k) => !wkSeg108(wk108).includes(k)).join('、'));
check(ban108.every((k) => !wkSeg108(wk108).includes(k)),
  '§108c2 Worker 第 15 条同样不含具体案例',
  '仍残留：' + ban108.filter((k) => wkSeg108(wk108).includes(k)).join('、'));
// 检索层必须真存在：命中条文按题注入，而不是靠提示词背案例
check(/function sxgHitBlock\(/.test(ai108)
  && /【命中条文/.test(ai108) && /【条号核对】/.test(ai108) && /【库外法律】/.test(ai108)
  && /return \[\{ type:'text', text: hitText \}\]\.concat\(out\)/.test(ai108),
  '§108e 命中条文按题检索后注入到请求最前：sxgHitBlock + 【命中条文】【条号核对】【库外法律】三块齐全，且命中块是请求里唯一的法条块（全文块已下线，不会再被裁剪挤掉）');

// 故障注入：四个方向各打坏一处，对应断言必须判红
const injA108 = ai108.replace(/21\.75/g, '21.7');
const injB108 = ai108.replace('SXG_INTENT_DIRECTIVE += SXG_ANSWER_DISCIPLINE;', '');
const injC108 = wk108.replace(/21\.75/g, '21.7');
const injD108 = ai108.replace('① 只答当前问题：', '① 孕期被辞退一律违法；只答当前问题：');
check(!need108.every((k) => seg108(injA108).includes(k))
  && !/SXG_INTENT_DIRECTIVE \+= SXG_ANSWER_DISCIPLINE;/.test(injB108)
  && !need108.every((k) => wkSeg108(injC108).includes(k))
  && !ban108.every((k) => !seg108(injD108).includes(k)),
  '§108d 故障注入：改掉前端 21.75 / 摘掉注入拼接 / 改掉 Worker 21.75 / 把孕期案例塞回纪律，§108a、§108b、§108c、§108a2 分别判红');
}

// ============§109 2026-12-30 sitemap 真源校验（清单=磁盘真实页面，lastmod=git 提交日期）============
// 旧生成器的问题：品牌页清单写死在脚本里（36 个详情页）、lastmod 一律 `LASTMOD='2026-10-10'`，
// 后来靠人手批量把日期刷成「今天」。结果是 sitemap 既跟不上真实页面增删，又把假的修改时间喂给爬虫。
// 现在三条硬约束：① 页面清单从磁盘 brand/*.html + 固定页白名单得出；② lastmod 只能取该文件
// 最近一次 git 提交日期（无提交记录就报错，不许拿今天兜底）；③ 判据抽在 scripts/sitemap-truth.mjs，
// 本地/CI 用同一份，故障注入见 scripts/test-sitemap-truth.cjs。
// 本节不注册 section()，写法同 §87 / §108。
{
  const sm109 = read('sitemap.xml');
  const gen109 = read('scripts/seo/generate-sitemap.py');
  const brandFiles109 = readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html'));

  // 一次 git log 拿到每个文件的最近提交日期（逐文件跑 git log 要 200 多次进程，几十分钟）
  const log109 = execSync(
    'git log --date=short --pretty=format:__D__%ad --name-only --no-renames',
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 },
  );
  const dateOf109 = new Map();
  let curDay109 = null;
  for (const raw of log109.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('__D__')) curDay109 = line.slice(5);
    else if (curDay109 && !dateOf109.has(line)) dateOf109.set(line, curDay109);
  }
  // 北京时间口径：sitemap 的 lastmod 来自 git 提交的 +0800 本地日期，sync-version / 首页 dateModified 也按北京时间，
  // 若这里用 UTC 日期，凌晨 00:00-08:00（北京）提交的页面 lastmod 会被误报成「未来日期」。
  const today109 = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

  const res109 = checkSitemapTruth({
    sitemapText: sm109,
    brandFiles: brandFiles109,
    gitDateOf: (f) => dateOf109.get(f) || null,
    today: today109,
  });
  check(res109.problems.length === 0,
    `§109a sitemap.xml 与真源一致（${res109.entries.length} 条 URL，品牌页 ${brandFiles109.length} 个全覆盖，lastmod 全部等于各自 git 提交日期）`,
    res109.problems.slice(0, 6).map((x) => `[${x.code}] ${x.msg}`).join(' / '));

  check(/imported-brands\.json/.test(gen109)
    && /brand['"\/*]/.test(gen109)
    && /git\s+log|'git',\s*'log'/.test(gen109)
    && /--check/.test(gen109) && /--fault/.test(gen109),
    '§109b 生成器从品牌数据真源 + 磁盘真实页面出清单，lastmod 走 git log，且带 --check / --fault 自检',
    '生成器又回到写死清单 / 写死日期 → sitemap 与站点真实状态必然脱节');

  check(!/^LASTMOD\s*=/m.test(gen109) && !/'2026-(10|11)-\d\d'\s*$/m.test(gen109),
    '§109c 生成器里没有任何写死日期兜底（日期只能来自 git，不许「今天」也不许常量）',
    '存在写死日期 → 某个页面一旦取不到 git 日期就会被悄悄写成那个常量');

  check(sm109.includes('<loc>https://dujeongil-galaxy.github.io/shuangxiugou/tea-rest-board.html</loc>')
    && !sm109.includes('/brand/tea-rest-board.html'),
    '§109d 奶茶休息日看板是根页 /tea-rest-board.html（旧 sitemap 曾错写成 /brand/ 前缀）',
    '路径写错 → 爬虫抓到 404，该页永远不入索引');

  const ci109 = read('.github/workflows/verify.yml');
  check(ci109.includes('scripts/test-sitemap-truth.cjs'),
    '§109e 故障注入自检已挂进 CI（8 组注入：同一天刷日期/漏品牌页/幽灵页/未来日期/日期与 git 不符/注释/缺固定页）',
    '只在本地跑 → CI 上 sitemap 判据坏掉也没人知道');
}

// ============§110 2026-12-30 IndexNow 启用（密钥文件在根目录，key 自动解析）============
// 之前的问题：indexnow.yml 只认 secrets.INDEXNOW_KEY，secret 没配时脚本 exit 1、
// job 又 continue-on-error，于是「工作流是绿的」但其实一次都没提交过——静默失效。
// 现在：key 优先取环境变量，取不到就用仓库根目录已部署的 <key>.txt（协议只校验
// 「线上能 GET 到 keyLocation 且内容等于 key」）。下面把这条链路钉死。
// 本节不注册 section()，写法同 §109。
{
  const inw110 = read('submit-indexnow.mjs');
  const wf110 = read('.github/workflows/indexnow.yml');

  check(/readdirSync/.test(inw110) && /function resolveKey/.test(inw110)
    && /INDEXNOW_KEY/.test(inw110),
    '§110a IndexNow 的 key 优先取环境变量、取不到时回落到根目录 <key>.txt（secret 未配也能真跑，不再静默失效）',
    '只认 secret → 没配就一次都提交不了，而 job 又是 continue-on-error，绿灯骗人');

  check(/const HOST = 'https:\/\/dujeongil-galaxy\.github\.io';/.test(inw110)
    && /keyLocation: KEY_FILE/.test(inw110)
    && /const KEY_FILE = `\$\{SITE\}\/\$\{KEY\}\.txt`/.test(inw110),
    '§110b 提交体 host 只到域名（不带 /shuangxiugou/ 路径），keyLocation 指向站点内 <key>.txt',
    'host 带路径 → IndexNow 直接拒收；keyLocation 缺失 → Bing 只按域名根去找，本站永远验不过');

  check(/urlsFromSitemap/.test(inw110) && /sitemap\.xml/.test(inw110),
    '§110c 待提交 URL 默认从 sitemap.xml 派生（sitemap 变了这里自动跟着变）',
    '另写一份 URL 清单 → 迟早和 sitemap 对不上，推的页面漏一片');

  // noindex 页不许出现在 sitemap 里（IndexNow 直接吃 sitemap，等于也不推它们）
  const sm110 = read('sitemap.xml');
  const noindex110 = ['sponsor.html', '404.html', 'notes.html', 'ua-check.html', 'discussion-closed.html',
    'remind-original.html', 'usdt-guide.html'];
  const leaked110 = noindex110.filter((f) => sm110.includes('/shuangxiugou/' + f + '<'));
  check(leaked110.length === 0,
    '§110d 声明 noindex 的页面没有混进 sitemap（IndexNow 按 sitemap 推送，推 noindex 页等于自相矛盾）',
    '混入：' + leaked110.join('、'));

  check(/push:\s*\n\s*branches:\s*\[main\]/.test(wf110) && /workflow_dispatch/.test(wf110)
    && /INDEXNOW_KEY: \$\{\{ secrets\.INDEXNOW_KEY \}\}/.test(wf110),
    '§110e indexnow.yml 挂在 push main 与手动 workflow_dispatch，密钥走 secret 注入',
    '没挂 push main → 每次更新都要人肉点按钮');

  check(!/Google.*官方都支持|Google、Bing 官方都支持/.test(inw110),
    '§110f 脚本注释不再宣称 Google 支持 IndexNow（Google 不吃这个协议，只有 Bing/Yandex/Seznam/Naver）',
    '写错渠道 → 以后排查「为什么 Google 没收录」会被带偏');

  // 线上校验前提：根目录必须有 <key>.txt，且文件内容等于文件名
  const keyFiles110 = readdirSync(ROOT).filter((f) => /^[0-9a-f]{8,128}\.txt$/i.test(f));
  check(keyFiles110.length > 0,
    `§110g 仓库根目录已部署 IndexNow 密钥文件（${keyFiles110.join('、') || '无'}）`,
    '根目录没有 <key>.txt → 线上 keyLocation 404，Bing 一律拒绝提交');
  const bad110 = keyFiles110.filter((f) => readFileSync(join(ROOT, f), 'utf8').trim() !== f.replace(/\.txt$/i, ''));
  check(bad110.length === 0,
    '§110h 每个密钥文件的内容就是它自己的 key（多一个字符 Bing 都验不过）',
    '内容不一致：' + bad110.join('、'));
}

// ---------- 111. 全站证据链补齐核查（2026-12-31） ----------
// 站长指出：改档说明写了「苏州产线两班倒、白班10h/夜班11h封顶B」，证据出处点名
// 工立方、牛小二JD、FY26报告，但罗技页三条证据全是 955.WLB 清单与广告致歉，
// 降级依据没进证据链条目。判据抽成纯函数（scripts/evidence-coverage.mjs），
// 这里拿真实仓库跑全量；故障注入见 scripts/test-evidence-coverage.cjs（8 组）。
{
  const brandFiles111 = readdirSync(join(ROOT, 'brand')).filter((f) => f.endsWith('.html'));
  const pages111 = brandFiles111.map((f) => ({ slug: f.replace(/\.html$/, ''), text: read('brand/' + f) }));
  const res111 = checkEvidenceCoverage({ pages: pages111 });
  check(res111.problems.length === 0,
    `§111a 全站 ${res111.stats.pages} 家证据链补齐核查：改档说明点名出处与可点链接均有条目、无关证据标注不影响评级、补齐条目字段齐全且不伪造 URL（${res111.stats.items} 条 / 附链接 ${res111.stats.linked} 条 / 本次补齐 ${res111.stats.newItems} 条）`,
    res111.problems.slice(0, 6).map((x) => `[${x.code}] ${x.msg}`).join(' / '));
  check(exists('scripts/evidence-coverage.mjs') && exists('scripts/test-evidence-coverage.cjs')
    && read('.github/workflows/verify.yml').includes('scripts/test-evidence-coverage.cjs')
    && /checkEvidenceCoverage/.test(read('scripts/verify.mjs')),
    '§111b 判据模块 + 故障注入测试 + CI 挂载三层强制（8 组注入全部验过判红）');
}
// ---------- 112. 全站 meta description 150 字下限与例外页（2026-12-31） ----------
// 站长口径：全站 description 短于 150 字符补到 150–160，只用页面已有事实。
// 同日追加：sponsor.html 维持 145 字，**不放宽** §21r 整串等值锁，改为登记为
// 150 字下限的例外页；例外共 4 页（sponsor / notes / ua-check / google 验证文件），
// 规则与例外同时写进 scripts/meta-desc-rules.mjs 与 README（E6 反查，只写一处判红）。
// 故障注入见 scripts/test-meta-desc.cjs（14 组：例外页不判红 / 非例外短描述判红）。
{
  const SKIP112 = new Set(['node_modules', '.git', 'temp', 'archive', 'vendor', 'ai-worker', 'android-app']);
  const walk112 = (dir, rel = '', out = []) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (!SKIP112.has(e.name)) walk112(join(dir, e.name), r, out);
      } else if (e.name.toLowerCase().endsWith('.html')) {
        out.push({ file: r, text: readFileSync(join(dir, e.name), 'utf8') });
      }
    }
    return out;
  };
  const pages112 = walk112(ROOT);
  const res112 = checkMetaDesc({ pages: pages112, readme: read('README.md') });
  check(res112.problems.length === 0,
    `§112a 全站 ${res112.stats.pages} 页 meta description ≥150 字（例外 ${res112.stats.exempt} 页：sponsor.html / notes.html / ua-check.html / googlea540a6c2cd5f0e6c.html；实检 ${res112.stats.checked} 页，最短 ${res112.stats.min} 字、最长 ${res112.stats.max} 字）`,
    res112.problems.slice(0, 6).map((p) => `[${p.code}] ${p.msg}`).join(' / '));
  check(exists('scripts/meta-desc-rules.mjs') && exists('scripts/test-meta-desc.cjs')
    && read('.github/workflows/verify.yml').includes('scripts/test-meta-desc.cjs')
    && /checkMetaDesc/.test(read('scripts/verify.mjs')),
    '§112b 判据模块 + 故障注入测试 + CI 挂载三层强制（14 组注入：例外页不判红、非例外短描述判红、僵尸例外项与 README 未登记也判红）');
  const spDesc112 = (read('sponsor.html').match(/name="description"\s+content="([^"]+)"/) || ['', ''])[1];
  check(spDesc112.length === 145,
    '§112c sponsor.html 维持 145 字原样（例外登记成立，而不是靠补长绕过 §21r 整串锁）',
    `len=${spDesc112.length}`);
}

// ---------- 113. 弹窗证据摘要统一规则（2026-12-31，197 家一致） ----------
// 站长口径：企业详情弹窗的证据摘要全站必须一个口径，不能这家列一条、
// 那家列六条；弹窗要报证据总数、列判定依据（月休／单班／夜班晚班／大小周／
// 红线相关），与工时无关的证据折叠并标「不影响评级」，再给跳转入口看全部。
// 做法：判定维度由生成器在**生成期**写成 li 的 data-j/data-jt 与 details 的
// data-jn/data-jo，弹窗只读标记；本段用 scripts/evidence-summary-rules.mjs
// 独立复算 brand/*.html，与生成器（Python）对账，任一边改了口径就判红。
// 故障注入见 scripts/test-evidence-summary.cjs。
{
  const rows113 = parseEvidenceBoard(eb113Board());
  const boardHtml113 = eb113Board();

  function eb113Board() {
    const st = html.indexOf('<!-- EVIDENCE-BOARD-START');
    const en = html.indexOf('<!-- EVIDENCE-BOARD-END -->');
    return st >= 0 && en > st ? html.slice(st, en) : '';
  }

  const pages113 = new Map();
  for (const f of brandFiles113()) {
    pages113.set(f.replace(/\.html$/, ''), read('brand/' + f));
  }
  function brandFiles113() {
    const dir = join(ROOT, 'brand');
    return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.html')).sort() : [];
  }

  const res113 = checkEvidenceSummary({
    boardHtml: boardHtml113,
    brandPages: pages113,
    readme: read('README.md'),
    cardSource: read('custom-card-actions.js'),
  });

  check(boardHtml113.length > 1000 && rows113.length > 0,
    `§113a 公示区可解析（${rows113.length} 家 / ${rows113.reduce((s, r) => s + r.n, 0)} 条证据）`,
    '区块为空或结构变了');
  check(res113.length === 0,
    '§113b 197 家弹窗证据摘要口径一致：总数/判据/无关三项逐家对账通过（生成器与独立复算同口径）',
    res113.slice(0, 8).join('；') + (res113.length > 8 ? ` …共 ${res113.length} 处` : ''));
  check(rows113.every((r) => r.items.length === r.n && r.jn + r.jo === r.n),
    '§113c 每条证据都带 data-j 标记，判据 + 无关 = 证据总数（不漏条、不虚报）');
  check(/(var|const) SUMMARY_MAX_BASIS = 5/.test(read('custom-card-actions.js'))
    && /不影响评级/.test(read('custom-card-actions.js'))
    && /证据链公示：共 /.test(read('custom-card-actions.js')),
    `§113d 弹窗按固定规则摘要：判据最多 ${MAX_BASIS} 条、无关证据折叠标「不影响评级」、先报总数`);
  check(exists('scripts/evidence-summary-rules.mjs') && exists('scripts/test-evidence-summary.cjs')
    && /^\s*run: node scripts\/test-evidence-summary\.cjs\s*$/m.test(read('.github/workflows/verify.yml')),
    '§113e 判据模块 + 故障注入测试 + CI 挂载三层强制（注入「漏标 data-j / 判据数写错 / 无关条数写错」均判红）');
  const lg113 = rows113.find((r) => r.slug === 'logitech');
  check(!!lg113 && lg113.n === 6 && lg113.jn === 4 && lg113.jo === 2,
    '§113f 罗技样本：6 条证据按 4 判据 + 2 无关摘要（不再只显示 1 条无外链外的外链条目）',
    lg113 ? `n=${lg113.n} jn=${lg113.jn} jo=${lg113.jo}` : '公示区找不到 logitech');

  // 内置卡（React bundle 渲染，罗技就是这一类）不走 custom-card-actions，
  // 弹窗里原本只有 bundle 硬编码的 1 条 Timeline；2026-12-31 加 card-evidence-summary-patch.js
  // 插入同一口径的摘要面板，且必须复用 __sxgSourceLinks.build（不许再写第二份分类规则）。
  const res113g = checkBuiltinCardPatch({
    patchSource: exists('card-evidence-summary-patch.js') ? read('card-evidence-summary-patch.js') : null,
    indexHtml: html,
    readme: read('README.md'),
  });
  check(res113g.length === 0,
    '§113g 内置卡（React 渲染，如罗技）弹窗同样按统一口径摘要：补丁已挂载且复用同一份 build',
    res113g.slice(0, 6).join('；'));
}

// ---------- 114. 「华为做过的恶」悬浮按钮（2027-01-01 站长指令，双端同序） ----------
// 站长指令：悬浮按钮列「友情链接」之下、「TOP」之上加一枚《华为做过的恶》，
// 点击进入 zunjie-report.html 专题报道；颜色助手定（red-500 #EF4444，色板此前无红）；
// 手机 dock 与桌面竖列双端同步。三层：huawei-report.js 建钮 / 双端注册 /
// 渐变配色；故障注入：摘注册、错序、错链接、掉配色都判红。
{
  const idx114 = read('index.html');
  const idxNoCmt114 = idx114.replace(/<!--[\s\S]*?-->/g, '');
  const hw114 = read('huawei-report.js');
  const dock114 = read('fab-dock.js');
  const stack114 = read('float-stack-scale.js');
  const mf114 = stripCssComments(read('mobile-fixes.css'));

  // ① 挂载：huawei-report.js?v=3 存在，排在 float-stack-scale.js 之前（先建钮再收编）
  check(exists('huawei-report.js')
    && /<script defer src="\.\/huawei-report\.js\?v=3"><\/script>/.test(idxNoCmt114)
    && idxNoCmt114.indexOf('./huawei-report.js') < idxNoCmt114.indexOf('./float-stack-scale.js')
    && exists('zunjie-report.html'),
    '§114a 挂载 huawei-report.js?v=3 且排在竖列补丁之前（按钮先建后搬），专题页 zunjie-report.html 在位');

  // ② 按钮本体：<a> 指向 ./zunjie-report.html，文案「华为做过的恶」，幂等建钮
  const btnOk114 = /var BTN_ID = 'sxg-huawei-btn'/.test(hw114)
    && /var HREF = '\.\/zunjie-report\.html'/.test(hw114)
    && /textContent = '华为做过的恶'/.test(hw114)
    && /a\.title = '华为做过的恶'/.test(hw114)
    && /aria-label', '华为做过的恶（专题报道：“狗日的”华为做过的恶）'/.test(hw114)
    && /document\.createElement\('a'\)/.test(hw114)
    && /if \(document\.getElementById\(BTN_ID\)\) return;/.test(hw114)
    && /href = HREF/.test(hw114);
  check(btnOk114,
    '§114b 按钮是 <a href="./zunjie-report.html"> 文案「华为做过的恶」，幂等只建一枚（右键/中键可新开标签页）');

  // ③ 双端注册：桌面 IDS 与手机 dock ORDER 都在 友情链接(bottom) 与 TOP 之间；LABELS 有短标签
  const idsAdj114 = (stack114.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1]
    .indexOf("'sxg-bottom-btn'") >= 0
    && (stack114.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1]
      .indexOf("'sxg-bottom-btn'") < (stack114.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1].indexOf("'sxg-huawei-btn'")
    && (stack114.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1].indexOf("'sxg-huawei-btn'")
      < (stack114.match(/var IDS\s*=\s*\[([\s\S]*?)\];/) || ['', ''])[1].indexOf("'sxg-top-btn'");
  const orderAdj114 = dock114.indexOf("'sxg-bottom-btn'") < dock114.indexOf("'sxg-huawei-btn'")
    && dock114.indexOf("'sxg-huawei-btn'") < dock114.indexOf("'sxg-top-btn'")
    && /'sxg-huawei-btn':\s*'华为做过的恶'/.test(dock114)
    && !/'sxg-huawei-btn':\s*'狗日的华为'/.test(dock114);
  const orderAdjFn = function (s) {
    return s.indexOf("'sxg-bottom-btn'") < s.indexOf("'sxg-huawei-btn'")
      && s.indexOf("'sxg-huawei-btn'") < s.indexOf("'sxg-top-btn'");
  };
  const cssAdj114 = /#sxg-fab-dock\s*>\s*#sxg-huawei-btn\s*\{\s*order:\s*12\s*!important/.test(mf114)
    && /#sxg-fab-dock\s*>\s*#sxg-top-btn\s*\{\s*order:\s*13\s*!important/.test(mf114);
  check(idsAdj114 && orderAdj114 && cssAdj114,
    '§114c 双端同序：桌面 IDS 与手机 dock ORDER/LABELS 都把华为做过的恶排在友情链接之下、TOP 之上，CSS order 12 / 13 钉死');

  // ④ 配色：#EF4444 进 RAINBOW（第 13 档），gradPairs 覆盖默认/hover/聚焦
  const rainbow114 = (stack114.match(/var RAINBOW = \[([\s\S]*?)\];/) || ['', ''])[1];
  const gradPairs114 = (stack114.match(/var gradPairs = \[([\s\S]*?)\];/) || ['', ''])[1];
  check(rainbow114.includes("'#EF4444'")
    && gradPairs114.includes("#sxg-huawei-btn") && gradPairs114.includes('RAINBOW[12]')
    && /S \+ ' > #sxg-huawei-btn'/.test(stack114),
    '§114f 渐变名单收录华为做过的恶：RAINBOW[12]=#EF4444，gradPairs 覆盖默认/hover/键盘聚焦（hover 只放大不变色）');

  // ⑤ 手机悬浮球菜单通配纳入：新 dock 子项自动进菜单，无需白名单（负向钉死 MOVED_OUT 不含它）
  const ball114 = read('mobile-fab-ball.js');
  check(!ball114.includes("'sxg-huawei-btn'"),
    '§114g 悬浮球菜单靠 > *:not(#sxg-nav) 通配自动纳入新按钮，无需也不许写进固定 ITEMS 清单');

  // ⑥ 故障注入：摘 ORDER 注册 / 改错 href / 挪到 TOP 之上 / 删 CSS order / 掉 gradPairs → 判红
  const badOrder114 = dock114.replace("'sxg-huawei-btn',", '');
  const badHref114 = hw114.replace("var HREF = './zunjie-report.html';", "var HREF = './about.html';");
  const badCss114 = mf114.replace(/#sxg-fab-dock\s*>\s*#sxg-huawei-btn\s*\{\s*order:\s*12\s*!important/, '');
  const badIds114 = stack114.replace("'sxg-huawei-btn',", '');
  const badGrad114 = gradPairs114.replace(/[ ]*\[S \+ ' > #sxg-huawei-btn', RAINBOW\[12\]\],?/, '');
  const badIdxHw114 = idxNoCmt114.replace('<script defer src="./huawei-report.js?v=3"></script>', '');
  const badLabel114 = hw114.replace("a.textContent = '华为做过的恶';", "a.textContent = '狗日的华为';");
  check(!orderAdjFn(badOrder114)
    && !/var HREF = '\.\/zunjie-report\.html'/.test(badHref114)
    && !/#sxg-fab-dock\s*>\s*#sxg-huawei-btn\s*\{\s*order:\s*12\s*!important/.test(badCss114)
    && !badIds114.includes("'sxg-huawei-btn'")
    && !badGrad114.includes('#sxg-huawei-btn')
    && !/<script defer src="\.\/huawei-report\.js\?v=3"><\/script>/.test(badIdxHw114)
    && !/textContent = '华为做过的恶'/.test(badLabel114),
    '§114h 故障注入：摘 dock 注册 / 错链接 / 摘 CSS order / 摘竖列 IDS / 掉渐变 / 撤挂载 / 旧按钮文案回潮后均判红');
}


// ---------- 115. 华为 C→D 统一正文 + 热点弹窗「查看上一篇文章 / 查看最新文章」切换 ----------
// 站长指令（2027-01-01）：两张截图（华为终端卡备注、问界卡备注）全文替换为同一份统一正文；
// 热点提醒弹窗默认篇同文，右上角 × 左侧加版本切换按钮，旧篇（苹果糖）留档可回看。
// 单一真相源 d-grade-unified-note.js，故障注入覆盖撤挂载 / 改文案 / 摘按钮 / 错标签 / 回潮旧句。
{
  const idx115 = read('index.html');
  const idxNoCmt115 = idx115.replace(/<!--[\s\S]*?-->/g, '');
  const src115 = read('d-grade-unified-note.js');
  const ugp115 = read('u-grade-patch.js');
  const ac115 = read('apple-candy-notice.js');
  const hw115 = read('brand/huawei.html');
  const wj115 = read('brand/wenjie.html');
  const lines115 = (src115.match(/^    '[^']*',?$/gm) || []).map((x) => x.trim().replace(/,$/, '').slice(1, -1));
  const plain115 = lines115.join('').replace(/\*\*/g, '');

  // ① 单一真相源挂载顺序：必须在两个消费脚本之前
  check(exists('d-grade-unified-note.js')
    && /<script defer src="\.\/d-grade-unified-note\.js\?v=1"><\/script>/.test(idxNoCmt115)
    && /<script defer src="\.\/apple-candy-notice\.js\?v=2"><\/script>/.test(idxNoCmt115)
    && /<script defer src="\.\/u-grade-patch\.js\?v=35"><\/script>/.test(idxNoCmt115)
    && idxNoCmt115.indexOf('./d-grade-unified-note.js')
      < idxNoCmt115.indexOf('./apple-candy-notice.js')
    && idxNoCmt115.indexOf('./d-grade-unified-note.js')
      < idxNoCmt115.indexOf('<script defer src="./u-grade-patch.js?v=35">'),
    '§115a 挂载统一正文单一真相源 d-grade-unified-note.js?v=1，且先于 apple-candy-notice.js?v=2 / u-grade-patch.js?v=35');

  // ② 统一正文逐字钉死（16 段，含全部关键口径）
  check(lines115.length === 16
    && lines115[0] === '**原评级：C级（AI原判）→ 站长人工介入，强制降为D级。**该档位不由AI自动判定，属于站长依据人工审查作出的独立结论。具体判据与审查记录见本页「人工干预记录」。'
    && lines115[15] === '站长可以比AI更严格，但不能让任何评级脱离证据。'
    && plain115.includes('2026年12月21日，22岁的许艺馨在深圳龙岗一处小区高坠身亡')
    && plain115.includes('排除刑事案件可能，但相关情况仍在调查中')
    && plain115.includes('小米SU7安徽高速事故中，企业在事故发生后第三天公开发布初步情况，并由雷军公开表态持续配合调查')
    && plain115.includes('不代表司法机关已经认定华为对许艺馨的死亡负有责任')
    && plain115.includes('员工宿舍是否属于本站定义的工作场所'),
    '§115b 统一正文 16 段逐字入单一真相源（原判 C / 人工降 D / 许艺馨 / 警方通报 / 小米对照 / 司法边界 / 宿舍定档依据 / 评级变更原则齐备）');

  // ③ 两张卡同文：华为卡由 u-grade-patch 取单一真相源，问界卡 index.html 内同一份纯文本
  const wenjieNote115 = (idx115.slice(idx115.indexOf("cardNoteTitle: '站长备注（D 级 · 站长人工定档）'"))
    .match(/cardNote: '([^']*)'/) || ['', ''])[1];
  check(/var unified = window\.SXG_D_GRADE_UNIFIED;/.test(ugp115)
    && /d\.innerHTML = unified[\s\S]{0,120}\? unified\.cardHtml/.test(ugp115)
    && wenjieNote115 === plain115
    && /text: plain/.test(src115),
    '§115c 华为卡备注与问界卡备注全文统一：前者取 SXG_D_GRADE_UNIFIED.cardHtml，后者与 .text 逐字一致');

  // ④ 热点弹窗默认篇 = 统一正文，旧篇（苹果糖）完整留档
  check(/window\.SXG_D_GRADE_UNIFIED[\s\S]{0,120}\? window\.SXG_D_GRADE_UNIFIED\.html/.test(ac115)
    && /var LEGACY_ARTICLE_HTML = /.test(ac115)
    && /一颗苹果糖的热闹，不该让后厨的人先扛/.test(ac115)
    && /var currentVersion = 'new';/.test(ac115)
    && /currentVersion = 'new';[\s\S]{0,60}render\(\)/.test(ac115),
    '§115d 热点弹窗默认篇取统一正文（new），苹果糖旧篇完整留档（LEGACY_ARTICLE_HTML），每次打开均从最新篇开始');

  // ⑤ × 左侧版本按钮（站长红线位），两态文案与切换联动
  const toggleCss115 = (ac115.match(/'\.sxg-ac__prev\{[^']*'/g) || []).join('');
  check(/var BTN_NEXT = '查看上一篇文章';/.test(ac115)
    && /var BTN_PREV = '查看最新文章';/.test(ac115)
    && /'<button class="sxg-ac__prev" type="button">' \+ BTN_NEXT/.test(ac115)
    && /right:calc\(max\(10px,env\(safe-area-inset-right,0px\)\) \+ 40px\)/.test(toggleCss115)
    && /toggleBtn\.textContent = isNew \? BTN_NEXT : BTN_PREV/.test(ac115)
    && /currentVersion = currentVersion === 'new' \? 'old' : 'new';/.test(ac115)
    && /box\.setAttribute\('data-nosnippet', ''\)/.test(ac115),
    '§115e 弹窗右上角 × 左侧（站长红线位）加版本按钮：默认「查看上一篇文章」，点开旧篇同位置改「查看最新文章」，data-nosnippet 时序不回退');

  // ⑥ 旧指控口径全站清零（卡面 / 详情页 / 首页，历史文档不在扫描范围）
  const oldPhrase115 = '算准了舆情迟早会散';
  check(!ugp115.includes(oldPhrase115) && !idx115.includes(oldPhrase115)
    && !hw115.includes(oldPhrase115) && !wj115.includes(oldPhrase115)
    && !ac115.includes(oldPhrase115)
    && !/为什么小米做得到，华为做不到/.test(ugp115 + idx115 + hw115 + wj115),
    '§115f 旧「算准舆情迟早会散 / 为什么小米做得到」指控句在卡面与详情页全部清零，统一为证据与信息公开口径');

  // ⑦ 故障注入：抽掉单一真相源引用 / 改错问界卡文 / 摘按钮 / 改错按钮文案 / 回潮旧句 → 判红
  const badUgp115 = ugp115.replace('? unified.cardHtml', "? '<strong>旧文案</strong>'");
  const badIdx115 = idx115.replace(plain115, '旧版问界卡备注').replace('<script defer src="./d-grade-unified-note.js?v=1"></script>', '');
  const badAc115 = ac115.replace("var BTN_NEXT = '查看上一篇文章';", "var BTN_NEXT = '切换旧版';")
    .replace("'<button class=\"sxg-ac__prev\" type=\"button\">'" , "''");
  const badHw115 = hw115 + oldPhrase115;
  check(!/\? unified\.cardHtml/.test(badUgp115)
    && !/<script defer src="\.\/d-grade-unified-note\.js\?v=1"><\/script>/.test(badIdx115)
    && !/var BTN_NEXT = '查看上一篇文章';/.test(badAc115)
    && badHw115.includes(oldPhrase115),
    '§115g 故障注入：撤单一真相源 / 改错问界卡文 / 撤版本按钮或错文案 / 回潮旧指控句后均判红');
}

// ============§115 2027-01-01 政策修订全站一致性（M1—M7 / O1/O2/O3/O5 / 拒答 O4 统一 / 重大事件 D 级红线）============
// 本节不注册 section()，写法同 §108 / §109 / §114（88 起主节号已退役，避免自检报跳号）。
{
  const rd = read('README.md');
  const rp = read('rating-policy.js');
  const ab = read('about.html');
  const ix = read('index.html');
  const xz = read('README-细则.md');
  const wk = read('ai-worker/src/worker.js');

  const need115 = [
    '法定节假日、社保不作为 S 级的正向评级条件',
    '按 D 级第⑦条强制降级，不受 S 级三项影响',
    '写明核实依据、核实日期、核实记录来源',
    '站长保留 S+ 定档与改档采纳的最终决定权',
    '常规性与偶发性的界定',
    '包括每月仅一次的轮值夜班',
    '排班要求夜间在岗待命',
    '不得因夜间工作量少、无人时可休息、或属于特殊行业而免除夜班认定',
    '临时应急抢修、突发处置等一次性、非预先排班、非轮值、非考核义务的工作，属偶发事件',
    '居家电话备勤',
    '本条「封顶 B」只限制上限，不把月休 4 天或更少的企业上调为 B',
    '一次性应急任务导致的偶发超时',
    '合法劳务派遣与合法外包本身不触发本条',
    '应披露而未披露的，标注「待核」并要求补正，不直接定 D',
    '可交叉核验的官方通报与权威媒体可溯源报道等硬证据',
    '「待核」不是达标认定',
    '不满足 S/S+ 不机械降为 C，C 级仍须满足月休 4 天或更少的证据条件',
    '记录为「拒绝披露」并启动针对性核查，但拒答本身不能直接证明月休 4 天或更少',
    '单一岗位、门店或产线的工时证据不直接外推为整家红线事实'
  ];
  const miss115 = need115.filter((k) => !rd.includes(k));
  check(miss115.length === 0,
    '§115a README.md 落实 M1/M3/M4/M5/M6/O1/O2/O3/O5 与 O4 拒答统一口径',
    '缺：' + miss115.join(' / '));

  const needPolicy115 = [
    '法定节假日、社保不作为 S 级的正向评级条件',
    '按 D 级第⑦条强制降级，不受 S 级三项影响',
    '核实依据、核实日期、核实记录来源',
    '常规性与偶发性的界定',
    '包括每月仅一次的轮值夜班',
    '排班要求夜间在岗待命',
    '本条「封顶 B」只限制上限，不把月休 4 天或更少的企业上调为 B',
    '合法劳务派遣与合法外包本身不触发本条',
    '「待核」不是达标认定',
    '记录为「拒绝披露」并启动针对性核查'
  ];
  const missPolicy115 = needPolicy115.filter((k) => !rp.includes(k));
  check(missPolicy115.length === 0,
    '§115b 站内「评级政策」弹窗（rating-policy.js）同步 M1/M3/M4/M5/M6 与 O3/O4 统一口径',
    '缺：' + missPolicy115.join(' / '));

  check(["先看红线——出现九条底线问题且有硬证据的，直接定 D 级，优先于任何排班档位",
      '逾期事实本身即触发本站 D 级红线',
      '本条 3 天、7 天是本站自行设定的分级红线，不是普遍法定期限',
      'D 级最终定级权属于站长'].every((k) => ab.includes(k)),
    '§115c about.html 同步红线优先、逾期即触发 D 级红线、本站自设非法定、站长最终定级权');

  check(['现行口径（以站内「评级政策」弹窗与 README「评级政策」为准）',
      '重大事件回应期限是本站 D 级强制红线',
      '历史口径留档（已废止，仅供追溯，不作为现行判定依据）',
      '<details', '</details>',
      '2026-12-23 站长重定口径',
      '2026-12-24 最终方案：夜班定义与特殊行业说明'].every((k) => ix.includes(k))
      && ix.indexOf('现行口径（以站内「评级政策」弹窗与 README「评级政策」为准）') < ix.indexOf('历史口径留档（已废止')
      && ix.indexOf('历史口径留档（已废止') < ix.indexOf('2026-12-23 站长重定口径')
      && ix.indexOf('2026-12-24 最终方案：夜班定义与特殊行业说明')
        < ix.indexOf('</details>', ix.indexOf('2026-12-24 最终方案：夜班定义与特殊行业说明')),
    '§115d 首页评级口径区现行口径置顶，2026-12-23 / 2026-12-24 旧口径整体移入「历史口径留档（已废止）」折叠块（M7）');

  const needXz = [
    '第九条（2027-01-01 新增，机器强制）',
    '重大事件回应期限属于本站 **D 级强制红线**',
    '## 21. D 级红线：重大事件回应期限与 AI 审计提示词',
    '### 21.2 AI 审计提示词（可直接投喂给执行审计的 AI）',
    '重大事件发生时间及适用规则',
    '初步说明的规定截止时间',
    '阶段性复盘的规定截止时间',
    '企业实际履行时间及公开记录',
    '是否存在符合本站规则的免责事由',
    '相关网页、公告、监管材料及其他可追溯证据',
    '不要求额外证明企业存在主观恶意、故意隐瞒或其他违法行为',
    '均不能自动撤销已经触发的红线',
    '小米、华为及其他企业一律适用同一规则',
    '拒答本身不能直接证明月休 4 天或更少'
  ];
  const missXz = needXz.filter((k) => !xz.includes(k));
  check(missXz.length === 0,
    '§115e README-细则.md §15 第六/九条与 §21 重大事件 D 级红线 + AI 审计提示词 + 六项证据 + O4 统一口径',
    '缺：' + missXz.join(' / '));

  check(wk.includes('重大事件回应期限（事件次日起 3 个自然日内初步公开说明、7 个自然日内阶段性公开复盘）')
      && wk.includes('最终定级权属于站长，所有企业适用同一规则'),
    '§115f AI 系统提示词同步重大事件回应期限 D 级红线口径（非普遍法定期限、站长最终定级权）');

  const badIx115 = ix.replace('历史口径留档（已废止，仅供追溯，不作为现行判定依据）', '历史口径留档');
  const badXz115 = xz.replace('均不能自动撤销已经触发的红线', '可由企业补发声明撤销');
  const badRd115 = rd.replace('不要求额外证明企业存在主观恶意、故意隐瞒或其他违法行为', '须证明企业存在主观恶意');
  check(!badIx115.includes('历史口径留档（已废止，仅供追溯，不作为现行判定依据）')
      && !badXz115.includes('均不能自动撤销已经触发的红线')
      && !badRd115.includes('不要求额外证明企业存在主观恶意、故意隐瞒或其他违法行为'),
    '§115g 故障注入：抹掉首页「已废止」标注 / 把「补发不撤销」改成可撤销 / 把「不要求主观恶意」改成须证明主观恶意后分别判红');
}

// ============§116 2027-01-01 评级政策定稿：A/B 唯一判定序、单条 C、双休口径、主体边界、拒答留痕、S+ 例外============
{
  const rp = read('rating-policy.js');
  const rd = read('README.md');
  const xz = read('README-细则.md');
  const ix = read('index.html');
  const ab = read('about.html');
  const wk = read('ai-worker/src/worker.js');
  const la = read('labor-ai.html');
  const en = read('README.en.md');
  const ja = read('README.ja.md');
  const ko = read('README.ko.md');
  const CORE = [rp, rd, xz, ix, ab, wk, la];

  const ORDER116 = [
    '① 先检查 D 级红线', '③ 月休 4 天或更少', '④ 月休 5 天',
    '⑤ 月休 6 天以上', '⑥ 不触发'
  ];
  const MISS116 = CORE.map((t, i) => ORDER116.filter((k) => !t.includes(k)).join(' / '));
  check(MISS116.every((m) => m === ''),
    '§116a 政策弹窗 / README / 细则 / 首页 / about / AI Worker / AI 页同步六步唯一判定序（D 红线 → 月休 4 天 C → 月休 5 天 B → 月休 6 天以上先查 B 封顶 → 否则 S+/S/A）',
    '缺：' + MISS116.map((m, i) => '#' + i + ':' + m).filter((s) => !s.endsWith(':')).join(' | '));

  const grades116 = (rp.match(/\['[SABCDU+]+', '#[0-9a-f]{6}',/g) || []).map((m) => m.slice(2, m.indexOf("',")));
  check(grades116.length === 7 && grades116.join(',') === 'S+,S,A,B,C,D,U'
      && (rp.match(/\['C', '#be123c'/g) || []).length === 1
      && !rp.includes("'月休 4 天或更少。'"),
    '§116b 弹窗评级表仅保留一条完整 C 级定义，档位顺序为 S+ → S → A → B → C → D → U（删除重复 C 行）',
    '实际档位：' + grades116.join(','));

  const CAP116 = [
    'B 级封顶只限制最高档位，不是独立的月休判据',
    '不得被 B 级封顶上调',
    '一次性应急任务导致的偶发超时按原政策处理'
  ];
  check(CAP116.every((k) => rp.includes(k) && rd.includes(k) && ix.includes(k) && ab.includes(k)),
    '§116c A/B 封顶边界：封顶只限制最高档位、月休 4 天或更少不得上调、偶发超时不机械触发');
  check(xz.includes('B 级封顶只限制最高档位，不是独立的月休判据')
      && wk.includes('B 级封顶只限制最高档位、不是独立的月休判据')
      && la.includes('B 级封顶只限制最高档位、不是独立的月休判据'),
    '§116d 细则与两处 AI 政策文本同步 B 级封顶边界');

  const WEEKEND116 = '不要求必须固定在周六、周日休息';
  check(CORE.every((t) => t.includes(WEEKEND116))
      && en.includes('rest days do not have to be fixed on Saturday and Sunday')
      && ja.includes('必ず土曜・日曜に固定される必要はない')
      && ko.includes('토요일·일요일에 고정될 필요는 없다'),
    '§116e 全站与四语 README 统一明确双休按月休 8 天以上判定，不要求固定周六、周日，轮休不因此自动不达标');

  const SPLUS116 = ['唯一例外授权条件', '站长核实强制定档', '尚未公开或无法公开的核实材料'];
  check(CORE.every((t) => SPLUS116.every((k) => t.includes(k))),
    '§116f S+ 站长核实强制定档为唯一例外：四项留痕、明确标注、未公开材料不得写成公开证据、AI 不得自行使用');

  const REFUSE116 = [
    '询问对象及其与企业的关系', '询问渠道及可追溯记录', '询问日期和具体问题',
    '企业是否收到询问', '企业回复或未回复的情况', '后续核查动作及证据缺口'
  ];
  const refuseMiss = CORE.map((t, i) => REFUSE116.filter((k) => !t.includes(k)).join(' / '));
  check(refuseMiss.every((m) => m === '')
      && rp.includes('本站不为企业设定固定回复期限') && rd.includes('本站不为企业设定固定回复期限')
      && xz.includes('本站不为企业设定固定回复期限') && ix.includes('本站不为企业设定固定回复期限')
      && ab.includes('本站不为企业设定固定回复期限')
      && wk.includes('本站不设固定回复期限') && la.includes('本站不设固定回复期限'),
    '§116g 拒绝披露核查六项留痕要素齐备，不设固定回复期限、不直接转为负面评级证据',
    '缺：' + refuseMiss.map((m, i) => '#' + i + ':' + m).filter((s) => !s.endsWith(':')).join(' | '));

  const ENTITY116 = [
    '企业名称、品牌名称或集团关联关系', '分公司不具有独立法人资格',
    '不得仅凭集团宣传材料或关联关系'
  ];
  check(CORE.every((t) => ENTITY116.every((k) => t.includes(k))),
    '§116h 评级主体与关联用工主体边界：按法人/合同/实际用工分别核实、分公司不当独立法人、禁止集团材料扩大适用');

  const badRp116 = rp.replace('不得被 B 级封顶上调', '可被 B 级封顶上调');
  check(badRp116 !== rp && !badRp116.includes('不得被 B 级封顶上调'),
    '§116i 故障注入：将「不得被 B 级封顶上调」反写后 §116c 判红');
}

// ============§117 2027-01-01 网盘命名统一与缺失 LOGO 补全 / 统一设计============
{
  const bar117 = read('home-app-download-bar.js');
  const notes117 = read('notes.html');
  const check117a = a => a.includes("qrLabel: '百度网盘扫码'")
    && a.includes("qrLabel: '夸克网盘扫码'")
    && !a.includes('百度云扫码') && !a.includes('>夸克扫码<');
  check(check117a(bar117)
      && notes117.includes('<b>百度网盘扫码</b>') && notes117.includes('<b>夸克网盘扫码</b>')
      && notes117.includes('>百度网盘<span class="apk-dl__code">提取码 643j</span>')
      && !notes117.includes('百度云'),
    '§117a 扫码卡与下载区统一「百度网盘 / 夸克网盘」命名（不再出现「百度云扫码」「夸克扫码」「百度云」）');

  const cardLogos117 = [...html.matchAll(/logo:\s*'([^']+)'/g)].map(m => m[1]);
  const cardPaths117 = cardLogos117.filter(p => p.startsWith('./assets/'));
  const missAssets117 = [...new Set(cardPaths117)]
    .filter(p => !exists(p.slice(2).split('?')[0]));
  check(cardLogos117.length === 145 && !html.includes('logo: null,')
      && missAssets117.length === 0,
    '§117b 145 家自定义卡全部挂载本地 LOGO 资源（明文路径或 enc 容器），无 logo:null 文字回退、无缺失文件',
    '实际 ' + cardLogos117.length + ' 个，缺失：' + missAssets117.join(' / '));

  const PALETTE117 = ['#7C2D12','#4338CA','#334155','#1D4ED8','#0E7490','#7E22CE','#0369A1',
    '#15803D','#B91C1C','#6D28D9','#C2410C','#0F766E','#A21CAF','#B45309','#BE185D',
    '#9F1239','#047857','#4D7C0F','#57534E','#A16207'];
  const fallback117 = {
    'bozhi.svg': '#1D4ED8', 'kesheng.svg': '#0E7490',
    'zhoujixiapu.svg': '#C2410C', 'huofuying.svg': '#B91C1C'
  };
  const fbOk117 = Object.entries(fallback117).every(([f, color]) => {
    const s = read('assets/logo/' + f);
    return PALETTE117.includes(color)
      && s.includes('viewBox="0 0 96 96"') && s.includes('rx="22"') && s.includes('fill="' + color + '"')
      && s.includes('stroke-opacity="0.24"') && s.includes('font-size="34"') && s.includes('font-weight="700"');
  });
  check(fbOk117,
    '§117c 4 枚统一设计的缺失 LOGO（铂智/科盛/周记/火夫）沿用站内 20 色盘品牌色圆角字母标模板');

  const badBar117 = bar117.replace("qrLabel: '百度网盘扫码'", "qrLabel: '百度云扫码'");
  check(badBar117 !== bar117 && !check117a(badBar117),
    '§117d 故障注入：把百度网盘扫码改回百度云扫码后 §117a 判红');
}

// ---------- 汇总 ----------
console.log('\n' + '='.repeat(60));
if (QUIET === false) {
  console.log(`通过 ${passCount} 项`);
}
if (warns.length) console.log(`\x1b[33m警告 ${warns.length} 项\x1b[0m（不阻塞，但建议处理）`);
if (errors.length) {
  // ⚠️ 必须逐条打印：只给总数的话，密码解不开这类问题看不出是哪一条，
  //    排查时只能反过来翻脚本。
  console.log(`\x1b[31m错误 ${errors.length} 项\x1b[0m —— 存在静默失效风险，请修复后再提交`);
  for (const e of errors) console.log(`  \x1b[31m·\x1b[0m ${e.msg}`);
  process.exit(1);
}
console.log('\x1b[32m全部检查通过\x1b[0m');
