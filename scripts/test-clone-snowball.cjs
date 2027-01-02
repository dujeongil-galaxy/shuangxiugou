// 自定义卡 cloneNode 滚雪球污染防复发回归测试（2027-01-02 站长指令）
//
// 起因（07cb6e5c 修复现场）：index.html 的 injectCustomCardsNow 用 cloneNode(true)
// 克隆已有卡作骨架，只靠 data-* 剥离表清品牌专属内容；已渲染自定义卡自己的推荐框 /
// 标签 / 档位徽章不带 data-*，躲过剥离表，被选作下一张卡的模板后滚雪球复制——
// 得物 / 哔哩哔哩 / 英伟达三张 U 卡曾因此残留美宜佳的 C 级红框、「美宜佳」标签与 C 级徽章。
//
// 本测试不手抄重建逻辑，而是**直接从 index.html 抽出真实代码在 jsdom 里执行**：
//   ① 静态：清理块位置与关键语句齐全（删掉任一语句即判红）；
//   ② 真 DOM：带污染的已渲染自定义卡作模板，连续 4 轮克隆→清理→重建，零残留；
//   ③ 故障注入：逐条抹掉清理语句，确认「零残留」断言确实会判红（防止校验空转）。
// 跑法：node scripts/test-clone-snowball.cjs
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log('  \u2713', label); }
  else {
    fail++; fails.push(label);
    console.log('  \u2717', label, extra !== undefined ? JSON.stringify(extra) : '');
  }
}

// 从 index.html 抽取 injectCustomCardsNow 中真实执行的整段重建代码
function extract(src) {
  const start = src.indexOf('var newCard = templateCard.cloneNode(true);');
  const cleanEnd = src.indexOf('// 校正评级徽章', start);
  const badgeEnd = src.indexOf('// 改品牌名', cleanEnd);
  const tagStart = src.indexOf('// 改标签', badgeEnd);
  const tagEnd = src.indexOf('// 改点赞点踩数', tagStart);
  if (start < 0 || cleanEnd < 0 || badgeEnd < 0 || tagStart < 0 || tagEnd < 0) return null;
  return {
    clean: src.slice(start, cleanEnd),
    badge: src.slice(cleanEnd, badgeEnd),
    rebuild: src.slice(badgeEnd, tagStart),
    tags: src.slice(tagStart, tagEnd),
  };
}

// 构造一张「已渲染过的自定义卡」：模拟美宜佳 C 级卡及其滚雪球残留
function makeTemplateCard(doc) {
  const card = doc.createElement('div');
  card.className = 'bg-white rounded-2xl border';
  card.id = 'meiyijia';
  card.innerHTML = [
    '<div class="p-5 space-y-3.5">',
    '  <div class="flex items-start justify-between gap-3">',
    '    <div class="w-10">LOGO</div>',
    '    <div><h2>美宜佳</h2><p>东莞市糖酒集团美宜佳便利店有限公司</p></div>',
    '    <span class="inline-flex">C级 · 避雷预警</span>',
    '    <span class="inline-flex">C级 · 避雷预警</span>',
    '  </div>',
    '  <div class="bg-slate-50 rounded-xl p-2.5"><span>工时政策：</span><span>无统一双休</span></div>',
    '  <div class="flex flex-wrap gap-1.5 pt-1"><span>便利店</span><span>轮班制</span><span>美宜佳</span></div>',
    '  <div class="bg-red-50 border border-red-200 rounded-xl p-3 text-emerald-900">',
    '    <div>打工人推荐双休平替：无统一双休，轮班制（西南两地线下核实）</div>',
    '  </div>',
    '  <div data-sxg-news="meiyijia">品牌专属登记框</div>',
    '  <div class="sxg-localnote">投票仅存本地</div>',
    '  <div data-sxg-cardnote="1">站长备注</div>',
    '</div>',
  ].join('');
  return card;
}

// 跑一轮真实克隆 + 清理 + 重建，返回新卡
function cloneRound(doc, template, code, config) {
  const fn = new Function('templateCard', 'config', 'document', 'window',
    'customCardLabels', 'diagWarn', 'diagError',
    code.clean + '\n' + code.badge + '\n' + code.rebuild + '\n' + code.tags + '\nreturn newCard;');
  return fn(template, config, doc, doc.defaultView, {}, () => {}, () => {});
}

// 零残留判据：与线上 200 卡真渲染排查口径一致
function residue(card, config) {
  const tierBadges = [...card.querySelectorAll('span.inline-flex')]
    .filter(e => /^(S\+|[SABCDU])\s*级/.test((e.textContent || '').trim()));
  const tagRow = card.querySelector('.flex.flex-wrap');
  const tags = tagRow ? [...tagRow.querySelectorAll('span')] : [...card.querySelectorAll('.flex-wrap span')];
  return {
    templateBoxes: card.querySelectorAll('div[class*="text-emerald-900"][class*="rounded-xl"]').length,
    extraBadges: Math.max(0, tierBadges.length - 1),
    wrongBadge: tierBadges.length && !tierBadges[0].textContent.trim().startsWith(config.grade) ? 1 : 0,
    extraTags: Math.max(0, tags.length - config.tags.length),
    brandNodes: card.querySelectorAll('[data-sxg-news],[data-sxg-cardnote],[data-sxg-dnote]').length,
    localNotes: card.querySelectorAll('.sxg-localnote').length,
    staleBrandText: /美宜佳|无统一双休，轮班制/.test(card.textContent) &&
      !config.name.includes('美宜佳') ? 1 : 0,
  };
}
const isClean = r => Object.values(r).every(v => v === 0);

console.log('=== 自定义卡 cloneNode 滚雪球污染防复发 ===\n');
const html = read('index.html');
const code = extract(html);

console.log('--- 1. 源码层：真实清理代码在位 ---');
check('从 index.html 抽出了 clone / 徽章校正 / 重建 / 标签裁剪四段真实代码', !!code);
if (!code) { console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项'); process.exit(1); }
check('清理块位于 cloneNode(true) 之后、徽章校正之前',
  code.clean.indexOf('cloneNode(true)') >= 0
  && code.clean.indexOf('SXG_CLONE_STRIP_NODES') > code.clean.indexOf('cloneNode(true)')
  && code.clean.indexOf('sxgTemplateBoxes') > code.clean.indexOf('SXG_CLONE_STRIP_NODES')
  && code.clean.indexOf('sxgTierBadges') > code.clean.indexOf('sxgTemplateBoxes'));
check('三类无 data-* 模板残留均有清理：推荐框 / 多余档位徽章 / 多余标签',
  /sxgTemplateBoxes\s*=\s*newCard\.querySelectorAll/.test(code.clean)
  && /for \(var stb\s*=\s*0/.test(code.clean)
  && /sxgTierBadges\s*=\s*\[\]\.filter\.call/.test(code.clean)
  && /for \(var stbi\s*=\s*1/.test(code.clean)
  && /for \(var ti\s*=\s*config\.tags\.length;\s*ti\s*<\s*tags\.length;\s*ti\+\+\)/.test(code.tags));
check('class 型 .sxg-localnote 与 data-* 剥离表仍在位',
  /sxgLocalNotes\s*=\s*newCard\.querySelectorAll\('\.sxg-localnote'\)/.test(code.clean)
  && /SXG_CLONE_STRIP_NODES/.test(code.clean) && /SXG_CLONE_STRIP_ATTRS/.test(code.clean));
check('本回归测试已挂 CI（§21o 不允许新 jsdom 测试漏挂）',
  read('.github/workflows/verify.yml').includes('node scripts/test-clone-snowball.cjs'));

console.log('\n--- 2. 真 DOM：连续 4 轮克隆，零模板残留 ---');
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',
  { runScripts: 'outside-only', url: 'http://localhost/' });
const doc = dom.window.document;
let template = makeTemplateCard(doc);
const ROUNDS = [
  { name: '得物', company: '得物母公司', grade: 'U级', tags: ['潮流电商', '鉴定'], workPolicy: '未核实', overtime: '未核实', desc: '证据不足', recommendText: '证据不足，不作评级', recommendColor: 'neutral', logo: './assets/logo/dewu.png', logoAlt: '得', likeCount: '0', dislikeCount: '0', voteCount: 0 },
  { name: '哔哩哔哩', company: '哔哩哔哩母公司', grade: 'U级', tags: ['视频平台', '社区'], workPolicy: '未核实', overtime: '未核实', desc: '证据不足', recommendText: '证据不足，不作评级', recommendColor: 'neutral', logo: './assets/logo/bilibili.png', logoAlt: 'B', likeCount: '0', dislikeCount: '0', voteCount: 0 },
  { name: '英伟达', company: 'NVIDIA', grade: 'U级', tags: ['半导体', '显卡'], workPolicy: '未核实', overtime: '未核实', desc: '证据不足', recommendText: '证据不足，不作评级', recommendColor: 'neutral', logo: './assets/logo/nvidia.png', logoAlt: 'N', likeCount: '0', dislikeCount: '0', voteCount: 0 },
  { name: '美宜佳', company: '东莞市糖酒集团美宜佳便利店有限公司', grade: 'C级', tags: ['便利店', '轮班制', '美宜佳'], workPolicy: '无统一双休', overtime: '轮班制', desc: '线下核实', recommendText: '无统一双休，轮班制', recommendColor: 'red', logo: './assets/logo/meiyijia.png', logoAlt: '美', likeCount: '0', dislikeCount: '0', voteCount: 0 },
];
for (let i = 0; i < ROUNDS.length; i++) {
  const card = cloneRound(doc, template, code, ROUNDS[i]);
  const r = residue(card, ROUNDS[i]);
  check('第 ' + (i + 1) + ' 轮「' + ROUNDS[i].name + '」零残留', isClean(r), r);
  // 让本轮新卡成为下一轮的模板，复现「滚雪球」链路
  template = card;
}

console.log('\n--- 3. 故障注入：抹掉任一清理语句必须判红 ---');
const MUTATIONS = [
  ['删推荐框按 class 清理', c => c.replace(/var sxgTemplateBoxes[\s\S]*?for \(var stb[\s\S]*?\n\s*\}/, '')],
  ['删多余档位徽章清理', c => c.replace(/var sxgTierBadges[\s\S]*?for \(var stbi[\s\S]*?\n\s*\}/, '')],
  ['删多余标签 span 清理', c => c.replace(/for \(var ti = config\.tags\.length;[\s\S]*?\n\s*\}/, '')],
  ['删 data-* 剥离表循环', c => c.replace(/for \(var sn = 0;[\s\S]*?\n\s*\}/, '')],
  ['删 .sxg-localnote 清理', c => c.replace(/var sxgLocalNotes[\s\S]*?for \(var sl[\s\S]*?\n\s*\}/, '')],
];
for (const [label, mutate] of MUTATIONS) {
  const broken = {
    clean: mutate(code.clean),
    badge: code.badge,
    rebuild: code.rebuild,
    tags: label === '删多余标签 span 清理' ? mutate(code.tags) : code.tags,
  };
  const changed = broken.clean !== code.clean || broken.tags !== code.tags;
  let caught = false, detail = null;
  try {
    const card = cloneRound(doc, makeTemplateCard(doc), broken, ROUNDS[0]);
    detail = residue(card, ROUNDS[0]);
    caught = !isClean(detail);
  } catch (e) { caught = true; detail = String(e); }
  check(label + ' → 「零残留」断言判红', changed && caught, detail);
}

console.log('\n' + '='.repeat(52));
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);
