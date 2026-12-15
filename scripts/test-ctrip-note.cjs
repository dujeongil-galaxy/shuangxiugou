// 携程「客服本人双休拒答」站长亲历备注框（#ctrip-note）回归测试
// 跑法：node scripts/test-ctrip-note.cjs（需 jsdom，同 CI 其他测试）
//
// 背景（2026-12-03 站长指令）：站长询问携程客服本人是否双休，对方拒绝回答。
// 按站长要求以真话如实记载，仅作一线线索：不进证据链、不据此改档——办公岗
// A 级 85% 不变，客服等排班岗位与办公岗分层、双休率本就留空。携程是 bundle
// 内置卡，走 DOM 补丁注入层（同 test-meituan-note.cjs）。
//
// 结构：源码断言 → 文案口径 → 三触发点 → jsdom 行为（在场/命中/摘除/不泄漏/隐藏/幂等）。
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const html = read('index.html');

let pass = 0, fail = 0;
const fails = [];
const check = (l, c, x) => {
  if (c) { pass++; console.log('  ✓', l); }
  else { fail++; fails.push(l); console.log('  ✗', l, x !== undefined ? JSON.stringify(x) : ''); }
};

// ── 第一层：源码断言 ──
console.log('=== 第一层：index.html 源码断言 ===');
check('存在 insertCtripNote 函数定义', /function insertCtripNote\(\)/.test(html));
check('说明框 id 为 ctrip-note', /getElementById\('ctrip-note'\)/.test(html));
check('标题匹配用携程前缀（与 bundle 卡名「携程 (Ctrip)」一致，不误伤他卡）',
  /title\.indexOf\('携程'\) === 0/.test(html));
check('文案含站长亲历原话（询问客服本人是否双休、拒绝回答）',
  /询问携程客服本人是否双休/.test(html) && /拒绝回答/.test(html));
check('文案写明仅作一线线索、不进证据链、不据此改档',
  /仅作一线线索/.test(html) && /不进入证据链/.test(html) && /不据此改档/.test(html));
check('文案写明办公岗 A 级 85% 不变、客服排班岗分层留空',
  /A 级 85% 不变/.test(html) && /排班岗位与办公岗分层/.test(html) && /双休率本就留空/.test(html));
check('init() 里挂载 insertCtripNote（在 insertMeituanNote 之后）',
  /insertMeituanNote\(\);[\s\S]{0,120}?insertCtripNote\(\);/.test(html));
check('input 触发点挂载 insertCtripNote',
  /try \{ insertCtripNote\(\); \} catch \(err\) \{ diagError\('insertCtripNote 抛异常', err\); \}/.test(html));
const triggerCount = (html.match(/try \{ insertCtripNote\(\); \}/g) || []).length;
check('click 与 input 两个异步触发点都挂载（共 2 处）', triggerCount === 2, { triggerCount });
check('隐藏判据沿祖先链找 display:none（sxgHiddenSubtreeCtrip）', /sxgHiddenSubtreeCtrip/.test(html));
check('幂等判据：已在正确位置则 return（noteInsideCt）', /noteInsideCt/.test(html));

// ── 第二层：评级未变断言 ──
console.log('\n=== 第二层：评级与证据链未被改动 ===');
const dt = read('brand/ctrip.html');
check('详情页仍为 A 级、85%（推算）', /A 级/.test(dt) && /85%/.test(dt));
const idx = read('index.html');
const evSeg = idx.slice(idx.indexOf('id="ev-ctrip"'), idx.indexOf('id="ev-ctrip"') + 120);
check('首页携程公示区仍为 A 级、3 条证据', /data-g="A"/.test(evSeg) && /data-n="3"/.test(evSeg), evSeg.slice(0, 90));
check('亲历线索未写进详情页证据来源（只在首页卡备注）',
  !/拒绝回答/.test(dt) && !/客服本人是否双休/.test(dt));

// ── 第三层：jsdom 行为断言 ──
const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
window.matchMedia = (q) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } });
if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 16);
  window.cancelAnimationFrame = (h) => window.clearTimeout(h);
}
for (const m of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) {
  const clean = m[1].split('?')[0].replace('https://cdn.jsdelivr.net/gh/dujeongil-galaxy/shuangxiugou@main/', '').replace('https://cdn.jsdmirror.com/gh/dujeongil-galaxy/shuangxiugou@main/', '');
  const file = path.join(ROOT, clean);
  if (!fs.existsSync(file)) continue;
  try { window.eval(read(clean)); } catch (e) { /* 脚手架限制 */ }
}

const doc = window.document;
const note = () => doc.getElementById('ctrip-note');
const cardsOf = () => [...doc.querySelectorAll('div.bg-white.rounded-2xl.border')];
const titleOf = (c) => {
  const t = c.querySelector('h2,h3');
  return t ? t.textContent.trim() : '';
};
const ctCard = () => cardsOf().find((c) => titleOf(c).indexOf('携程') === 0) || null;
const noteInCt = () => {
  const n = note(); const a = ctCard();
  if (!n || !a) return false;
  return a.contains ? a.contains(n) : (n.parentNode === a);
};
const settle = (ms) => new Promise((r) => setTimeout(r, ms || 350));

function reactSearch(q, syncSample) {
  const i = doc.getElementById('site-search-input');
  if (i) {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, 'value').set;
    setter.call(i, q);
  }
  const keepCt = q.indexOf('携程') >= 0 || q.indexOf('Ctrip') >= 0 || q === '';
  const a = ctCard();
  if (!keepCt && a && a.parentNode) a.parentNode.removeChild(a);
  if (i) i.dispatchEvent(new window.Event('input', { bubbles: true }));
  if (syncSample) return { hasNote: !!note(), noteInCt: noteInCt() };
  return null;
}

function makeCtCard() {
  const a = doc.createElement('div');
  a.className = 'bg-white rounded-2xl border';
  a.innerHTML = '<h2>携程 (Ctrip)</h2><div class="flex-wrap"><span>在线旅游</span></div>';
  const root = doc.getElementById('root') || doc.body;
  root.appendChild(a);
  return a;
}

setTimeout(async () => {
  console.log('\n=== 第三层：jsdom 行为断言 ===');
  console.log('=== ctrip-note 注入位置回归测试 ===\n');

  try { await require('./_wait-cards.cjs')(window); } catch (e) { console.log('✗ ' + e.message); process.exit(1); }

  check('前置：携程卡由 bundle 渲染在场', !!ctCard());
  check('基准：浏览态说明框存在于携程卡内',
    noteInCt(), { hasNote: !!note(), ctCard: !!ctCard() });

  // ── 搜索命中携程 → 说明框保留 ──
  const syncHit = reactSearch('携程', true);
  check('前置：搜索「携程」后携程卡仍在结果列表', !!ctCard());
  check('★ 同步清理阶段未误摘说明框（搜索命中场景）',
    syncHit && syncHit.noteInCt, syncHit);
  await settle();
  check('★ 搜索「携程」（命中携程卡）后说明框仍在携程卡内（稳定态）',
    noteInCt(), { hasNote: !!note(), ctCard: !!ctCard() });

  // ── 搜索过滤掉携程 → 说明框摘除 ──
  reactSearch('华为');
  await settle();
  check('搜索「华为」后携程卡已被过滤出列表', !ctCard());
  check('搜索「华为」后说明框不残留', !note(), { hasNote: !!note() });

  // ── 不泄漏进别的卡 ──
  const huawei = doc.createElement('div');
  huawei.className = 'bg-white rounded-2xl border';
  huawei.innerHTML = '<h2>华为终端 (Huawei)</h2><div class="flex-wrap"><span>Mate</span></div>';
  (doc.getElementById('root') || doc.body).appendChild(huawei);
  const leaked = note() ? (huawei.contains ? huawei.contains(note()) : false) : false;
  check('说明框不泄漏进华为卡', !leaked);

  // ── 复原 ──
  if (!ctCard()) makeCtCard();
  reactSearch('');
  await settle();
  check('清空搜索后说明框重新插回携程卡（复原）',
    noteInCt(), { hasNote: !!note(), ctCard: !!ctCard() });

  // ── 隐藏分支：卡在 DOM 但 display:none（四格筛选）──
  if (!ctCard()) makeCtCard();
  const hidCard = ctCard();
  if (hidCard) {
    const btn = doc.createElement('button');
    btn.textContent = '触发筛选';
    (doc.getElementById('root') || doc.body).appendChild(btn);
    hidCard.style.display = 'none';
    btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle(500);
    check('携程卡整棵子树被隐藏时说明框被摘除（四格筛选场景）',
      !note(), { hasNote: !!note() });
    hidCard.style.display = '';
    btn.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle(500);
    check('携程卡恢复显示后说明框重新插回',
      noteInCt(), { hasNote: !!note(), ctCard: !!ctCard() });
  } else {
    check('前置：复原携程卡失败（无法测隐藏分支）', false);
  }

  console.log('\n' + '='.repeat(54));
  console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
  process.exit(fail ? 1 : 0);
}, 1500);
