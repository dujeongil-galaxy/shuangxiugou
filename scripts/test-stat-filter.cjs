// stat-filter 端到端 DOM 测试：真渲染整页 → 真点四格 → 断言筛选结果
// 跑法：node scripts/test-stat-filter.cjs（需 jsdom，同 CI 其他测试）
//
// 预期数字（v2 定版 196 家 + 2026-12-27 新增火夫营石锅饭，共 197 家）：
//   badge 卡 198 张（197 家真实公司卡含陆喜依 S+ + 1 张虚拟对比黑榜卡），
//   可见 197 张（虚拟卡由 sxg-vcard-gone class 隐藏）。
//   红榜(S+1/S5/A55) 61 + 大小周(B48) 48 + 避雷(C74+D5) 79 + U 级 9（不在四格）= 197。
//   D 级 5 张（奇瑞/周记虾铺/火夫营石锅饭/华为终端/问界，站长人工定档，计入避雷格）；BOSS直聘按大小周封顶 B，
//   首页抵制立场文案仍保留。U 级 9 家由 u-grade-patch.js 在四格下方补出口说明，
//   不参与四格筛选；sxg-d-note 有 D 卡时注入。
//   数字仍写死，新增/改档卡时须同步更新本段。
// 末尾另有苹果「富士康补充说明」框回归（PITFALLS 1.10 第二变体）：
// 搜索「啊」→ 摘除；清空 → 插回；节点被复用为华为卡 → 不残留；隐藏子树 → 摘除。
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

const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'http://localhost/', pretendToBeVisual: true });
const { window } = dom;
window.matchMedia = (q) => ({ matches: false, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } });
if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 16);
  window.cancelAnimationFrame = (h) => window.clearTimeout(h);
}
// jsdom 未实现 scrollIntoView：stat-filter 的 scrollToArchive() 会调它，
// 点四格时抛 TypeError 打断 click 回调（此前测试一直冻结跑不到这步）。
window.HTMLElement.prototype.scrollIntoView = window.HTMLElement.prototype.scrollIntoView || function () {};
for (const m of html.matchAll(/<script[^>]*\bsrc="([^"]+)"/g)) {
  const clean = m[1].split('?')[0].replace('https://cdn.jsdelivr.net/gh/dujeongil-galaxy/shuangxiugou@main/', '').replace('https://cdn.jsdmirror.com/gh/dujeongil-galaxy/shuangxiugou@main/', '');
  const file = path.join(ROOT, clean);
  if (!fs.existsSync(file)) continue;
  try { window.eval(read(clean)); } catch (e) { /* 脚手架限制 */ }
}

function tierOf(card) {
  if ((card.textContent || '').indexOf('虚拟对比黑榜') !== -1) return 'V';
  const nodes = card.querySelectorAll('span,div');
  for (const n of nodes) {
    const s = (n.textContent || '').trim();
    const m = /^(S\+|S|A|B|C|D|U)\s*级/.exec(s);
    if (m) return m[1];
  }
  return null;
}
function isHidden(card) {
  // 可见性两层：内联 display（stat-filter 的隐藏方式）
  // + sxg-vcard-gone class（virtual-card-remove 的隐藏方式）。
  return card.style.display === 'none' || card.classList.contains('sxg-vcard-gone');
}
function snapshot() {
  const doc = window.document;
  const cards = [...doc.querySelectorAll('div.bg-white.rounded-2xl.border')];
  const badgeCards = cards.filter((c) => tierOf(c) !== null);
  const visible = badgeCards.filter((c) => !isHidden(c));
  return { total: badgeCards.length, visible, hidden: badgeCards.length - visible.length };
}
function boxOf(label) {
  const doc = window.document;
  const leaf = [...doc.querySelectorAll('div')].find(
    (d) => d.children.length === 0 && d.textContent.trim() === label);
  if (!leaf) return null;
  const box = leaf.parentElement;
  return box && box.getAttribute('data-sxg-stat') ? box : null;
}
function click(box) {
  box.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
}

// 2026-11-05：注入改分批渐进（80b8ffd）后，1.5s 固定等待只看得到首批 24 张
// （CI 连红 #490→#525 的根因）。改为轮询等分批注入收尾再开断言。
(async () => {
  try { await require('./_wait-cards.cjs')(window); } catch (e) { console.log('✗ ' + e.message); process.exit(1); }
  console.log('=== stat-filter：四格点击筛选（U 级单独列示口径）===\n');

  const red = boxOf('双休红榜');
  const zhou = boxOf('大小周观察');
  const lei = boxOf('避雷预警');
  const all = boxOf('收录品牌');
  check('四个统计盒都已绑定筛选（data-sxg-stat）',
    !!red && !!zhou && !!lei && !!all
    && red.getAttribute('data-sxg-stat') === 'red'
    && zhou.getAttribute('data-sxg-stat') === 'zhou'
    && lei.getAttribute('data-sxg-stat') === 'lei'
    && all.getAttribute('data-sxg-stat') === 'all');
  // ── U 级废除断言：第五格与 U 按钮必须不复存在 ──
  check('★ 四格不设第五格「待核实」盒（U 不进四格统计）',
    boxOf('待核实') === null,
    boxOf('待核实') ? '仍然存在，stat-filter 未清理干净' : '已移除');
  check('★ 评级行无「待核实」筛选按钮（U 不参与分档筛选）',
    [...window.document.querySelectorAll('button')]
      .every((b) => (b.textContent || '').trim() !== '待核实'),
    '仍存在 data-sxg-row-u 按钮或残留按钮文本');
  check('★ 卡内无旧措辞「待核实 · 无证据不作评级」（新 U 用「U级 · 证据不足」）',
    [...window.document.querySelectorAll('div.bg-white.rounded-2xl.border')]
      .every((c) => (c.textContent || '').indexOf('待核实 · 无证据不作评级') === -1));

  const base = snapshot();
  check('初始可见 197 张（badge 卡 198 张，虚拟卡被 class 隐藏）',
    base.visible.length === 197 && base.total === 198,
    { total: base.total, visible: base.visible.length });

  // ── U 级（2026-11-02 三星/宏碁证据不足改判）──
  // 这一档最容易被静默弄坏：bundle 的档位 switch 没有 U 分支，徽标由
  // u-grade-patch.js 注入；stat-filter 若不认 U，卡还会在「全部」视图消失。
  const uCards = base.visible.filter((c) =>
    ['三星', '宏碁'].some((k) => (c.textContent || '').includes(k)));
  check('★ U 级卡（三星/宏碁）在「全部」视图可见（不被 tierMatches 当 null 藏掉）',
    uCards.length === 2, { found: uCards.map((c) => (c.textContent || '').slice(0, 10)) });
  check('★ U 级卡徽标为「U级 · 证据不足」（bundle 无 U 分支，由补丁注入）',
    uCards.length === 2 && uCards.every((c) => {
      const b = c.querySelector('[data-sxg-ubadge]');
      return !!b && /^U级\s*·\s*证据不足$/.test((b.textContent || '').trim());
    }),
    { badges: uCards.map((c) => { const b = c.querySelector('[data-sxg-ubadge]'); return b ? b.textContent.trim() : '(无)'; }) });
  check('★ 四格下方有 U 级出口说明（9 家 U 不在四格，61+48+79+9=197）',
    (() => {
      const n = window.document.getElementById('sxg-u-note');
      return !!n && /另有\s*9\s*家/.test(n.textContent || '');
    })());

  // —— 双休红榜：只显示 S+/S/A（S+1 + S5 + A55 = 61） ——
  click(red);
  let s = snapshot();
  const okRed = s.visible.length === 61
    && s.visible.every((c) => { const t = tierOf(c); return t === 'S+' || t === 'S' || t === 'A'; })
    && s.hidden === s.total - 61;
  check('点「双休红榜」→ 仅 S+/S/A 级可见（61 张 = S+1/S5/A55；61+48+79+9=197）', okRed,
    { visible: s.visible.length, hidden: s.hidden,
      tiers: [...new Set(s.visible.map((c) => tierOf(c)))] });
  check('红榜激活态写上 data-sxg-active', red.getAttribute('data-sxg-active') === '1');
  const catlCard = s.visible.find((c) => (c.textContent || '').includes('宁德时代'));
  check('C 级的宁德时代在红榜下被隐藏', catlCard === undefined);
  const virtHidden = [...window.document.querySelectorAll('div.bg-white.rounded-2xl.border')]
    .filter((c) => (c.textContent || '').includes('虚拟对比黑榜'))
    .every((c) => c.classList.contains('sxg-vcard-gone'));
  check('虚拟对比黑榜卡被 class 隐藏（virtual-card-remove.js，节点保留 React 协调安全）', virtHidden);

  // —— 大小周观察：只显示 B ——
  click(zhou);
  s = snapshot();
  check('点「大小周观察」→ 仅 B 级可见（48 张，与四格修正后「大小周观察 48」一致：Apple 2026-11-04 S→B，小米 2026-11-05 B→A，长城 2026-11-12 C→B，小米汽车 2026-11-13 C→B 站长人工介入，11-13 新增广汽丰田 B 级，11-13 小米 A→B 站长要求下调）',
    s.visible.length === 48 && s.visible.every((c) => tierOf(c) === 'B'),
    { visible: s.visible.length, tiers: [...new Set(s.visible.map((c) => tierOf(c)))] });

  // —— 避雷预警：显示 C + D（C74 + D5 = 79，奇瑞/周记虾铺/火夫营石锅饭/华为终端/问界 D 计入避雷格）——
  click(lei);
  s = snapshot();
  check('点「避雷预警」→ C/D 级可见（79 张 = C 74 + D 5；61+48+79=188，另有 9 家 U 不在四格，合计 197）',
    s.visible.length === 79 && s.visible.every((c) => ['C', 'D'].includes(tierOf(c))),
    { visible: s.visible.length, tiers: [...new Set(s.visible.map((c) => tierOf(c)))] });
  const dInLei = s.visible.filter((c) => tierOf(c) === 'D');
  check('★ D 级卡 5 张（奇瑞/周记虾铺/火夫营石锅饭/华为终端/问界，站长人工定档，计入避雷格）',
    dInLei.length === 5 && ['奇瑞','周记虾铺','火夫营石锅饭','华为终端','问界'].every((k) => dInLei.some((c) => (c.textContent || '').includes(k))),
    { found: dInLei.map((c) => (c.id || '') + ':' + (c.textContent || '').slice(0, 12)) });
  // BOSS直聘按大小周封顶 B，应出现在「大小周观察」，且首页抵制行仍在（评级与抵制分开）。
  click(zhou);
  const zhouSnap = snapshot();
  const bossInZhou = zhouSnap.visible.find((c) => c.id === 'bosszhipin-card');
  check('★ BOSS直聘卡按 B 级出现在「大小周观察」、徽标为 B 级',
    !!bossInZhou && /B\s*级/.test(bossInZhou.textContent || '')
      && /官方取消大小周/.test(bossInZhou.textContent || ''),
    { found: bossInZhou ? (bossInZhou.textContent || '').slice(0, 80) : '(未在大小周观察)' });
  check('★ BOSS直聘卡仍保留「抵制」立场文案（只改评级，不删抵制）',
    !!bossInZhou && /抵制|假岗位|平台双标|规则双标/.test(bossInZhou.textContent || ''));
  click(lei);
  // sxg-d-note 在存在 D 档卡时注入；现行 5 家 D，故必须有 D 出口说明且写 5 家。
  const dNote = window.document.getElementById('sxg-d-note');
  check('★ D 出口说明：有 D 卡时注入 sxg-d-note 且写明 5 家（不出现幽灵计数）',
    !!dNote && /其中\s*5\s*家为 D 级/.test(dNote.textContent || ''),
    { text: dNote ? (dNote.textContent || '').slice(0, 80) : '(无)' });
  const bankInLei = s.visible.filter((c) =>
    ['农业银行', '淘宝闪购'].some((k) => (c.textContent || '').includes(k)));
  // 2026-11-04 农行 C→A（站长线下核实）后，C 级锁定卡只剩淘宝闪购（客服拒答双休）。
  check('★ C 级锁定卡在避雷档可见（淘宝闪购 1 张；农行已改 A 不得回潮）',
    bankInLei.length === 1 && (bankInLei[0].textContent || '').includes('淘宝闪购'),
    { found: bankInLei.map((c) => (c.textContent || '').slice(0, 12)) });
  const bankGoneFromLei = s.visible.filter((c) =>
    ['工商银行', '建设银行', '中国银行', '成都银行', '农业银行'].some((k) => (c.textContent || '').includes(k)));
  check('★ 改判 A 级的 5 家银行不在避雷档（不得回退 C）', bankGoneFromLei.length === 0,
    { found: bankGoneFromLei.map((c) => (c.textContent || '').slice(0, 12)) });
  const builtinInLei = s.visible.filter((c) =>
    ['宏碁', '三星', '霸王茶姬'].some((k) => (c.textContent || '').includes(k)));
  // 2026-11-02：宏碁/三星拿不到月休天数（正文自认「不作评级」），已改判 U 级，
  // 不该出现在避雷档；只有有门店招聘「月休 4 天」口径的霸王茶姬留在 C。
  check('★ 改判内置卡：霸王茶姬在避雷档可见、宏碁/三星（U 级）不在避雷档',
    builtinInLei.length === 1 && (builtinInLei[0].textContent || '').includes('霸王茶姬'),
    { found: builtinInLei.map((c) => (c.textContent || '').slice(0, 12)) });

  // —— 收录品牌：清除筛选 ——
  click(all);
  s = snapshot();
  check('点「收录品牌」→ 清除筛选恢复可见 197 张（虚拟卡仍隐藏）', s.visible.length === 197,
    { visible: s.visible.length, total: s.total });
  check('清除后无激活态', ['双休红榜', '大小周观察', '避雷预警'].every((lbl) => {
    const b = boxOf(lbl);
    return b && !b.hasAttribute('data-sxg-active');
  }));

  // —— 再点一次同按钮 = 取消 ——
  click(red);
  click(red);
  s = snapshot();
  check('再点一次「双休红榜」= 取消筛选（可见 197 张）', s.visible.length === 197,
    { visible: s.visible.length, total: s.total });

  // —— 评级过滤行（U 级废除后不再注入按钮）——
  const rowBtn = (txt) => [...window.document.querySelectorAll('button')]
    .find((b) => (b.textContent || '').trim() === txt);
  check('评级过滤行原生按钮在（全部评级/S/A/B/C 五个）',
    ['全部评级', 'S 级', 'A 级', 'B 级', 'C 级'].every((t) => !!rowBtn(t)));
  // 互斥：点 React 评级按钮应清掉四格筛选（否则 observer 把旧 display 套回去出空面板）
  click(red);
  s = snapshot();
  check('互斥前置：点红榜后隐藏 ' + (s.total - s.visible.length) + ' 张（含 class 隐藏的虚拟卡）',
    s.hidden === 137, s.hidden); // 现行 total 198 - 红榜可见 61 = 137
  const allBtn = rowBtn('全部评级');
  if (allBtn) click(allBtn);
  s = snapshot();
  check('再点 React「全部评级」→ 四格筛选被清空（仅剩虚拟卡的 class 隐藏）',
    s.hidden === 1, s.hidden);

  // —— 回归（2026-10-18）：搜索过滤会卸载卡，四格数字是手写常数不受影响 ——
  (async () => {
    const cCards = [...window.document.querySelectorAll('div.bg-white.rounded-2xl.border')]
      .filter((c) => tierOf(c) === 'C');
    check('前置：DOM 中 C 级卡 74 张（C 74 + D 5 = 避雷 79）', cCards.length === 74, cCards.length);
    // 只摘 2 张代表性 C 卡（1 张自定义 + 1 张 React 原生）验证「卸载不改变手写常数」；
    // 一次摘全部 67 张会触发自定义卡自愈分批重建风暴（jsdom 下 MO 反复重入会拖垮测试），
    // C 总量已由上方前置断言钉死，不靠大规模卸载来凑回归。
    const sample = [cCards.find((c) => c.id), cCards.find((c) => !c.id)].filter(Boolean);
    const gridHost = sample[0].parentNode;
    const removed = sample.map((c) => {
      const nx = c.nextSibling;
      c.parentNode.removeChild(c); return { c, nx };
    });
    await new Promise((r) => setTimeout(r, 450));
    const lei2 = boxOf('避雷预警');
    // 四格避雷数字是 bundle 手写常数经 rating-stats-patch 修正为 79（C 75 + D 4），
    // 搜索卸载卡不改变盒子数字
    check('搜索过滤（C 卡被卸载）后避雷盒仍是修正常数 79',
      lei2 && lei2.children[0].textContent === '79', lei2 && lei2.children[0].textContent);
    // ⚠️ 恢复前先清掉「MO 自愈在卸载窗口期重建的同 id 新卡」：
    // removeChild 后 MutationObserver 会触发 insertAllCustomCards 重建自定义卡
    //（降级插列表末）。若直接把旧节点插回原位，DOM 里会出现同 id 两张卡。
    // 真实浏览器语义：React 卸载后重挂载的是**新节点**，旧节点已被丢弃——
    // 这里模拟「重挂载完成」：保留自愈重建的新卡，放弃旧节点（只用于移除阶段）。
    removed.forEach(({ c }) => {
      if (c.id && c.parentNode) { /* 旧节点仍在 DOM 外，直接放弃 */ }
      const dup = c.id && window.document.getElementById(c.id);
      if (dup && dup !== c) { /* 同 id 新卡已由自愈注入，无需恢复旧节点 */ }
    });
    // 非自定义卡（React 原生卡）没有自愈逻辑，必须插回活着的列表容器
    const listHost = gridHost.isConnected ? gridHost
      : window.document.querySelector('div[class*="grid-cols-1"][class*="gap-5"]');
    removed.forEach(({ c, nx }) => {
      if (c.id || c.isConnected || !listHost) return;
      const target = nx && nx.isConnected && nx.parentNode === listHost ? nx : null;
      try { target ? listHost.insertBefore(c, target) : listHost.appendChild(c); }
      catch (e) { try { listHost.appendChild(c); } catch (e2) { /* 容器已被替换则放弃恢复 */ } }
    });
    try { await require('./_wait-cards.cjs')(window); } catch (e) { /* 让下方断言报出真实数字 */ }
    await new Promise((r) => setTimeout(r, 450));
    const s2 = snapshot();
  check('恢复全部卡片后可见回到 197 张（无卡丢失、无同 id 双卡）',
    s2.visible.length === 197, { visible: s2.visible.length, total: s2.total });
    const ids = [...window.document.querySelectorAll('div.bg-white.rounded-2xl.border')]
      .filter((c) => c.id).map((c) => c.id);
    check('自定义卡 id 无重复（自愈重建未造成双卡）',
      new Set(ids).size === ids.length, { ids });

    // —— 回归（2026-10-18）：搜索过滤时「富士康补充说明」框残留（PITFALLS 1.10 第二变体）——
    const note = () => window.document.getElementById('apple-note');
    const appleTextCards = () => [...window.document.querySelectorAll('div.bg-white.rounded-2xl.border')]
      .filter((c) => (c.textContent || '').includes('Apple (苹果中国)'));
    const ancestorCardOf = (n) => {
      let p = n && n.parentNode;
      while (p) { if (p.classList && p.classList.contains('bg-white')) return p; p = p.parentNode; }
      return null;
    };
    const noteInApple = () => {
      const n = note();
      if (!n) return false;
      return appleTextCards().some((a) => a.contains && a.contains(n));
    };
    const searchInput = () => window.document.getElementById('site-search-input');
    const type = (v) => {
      const i = searchInput();
      i.value = v;
      i.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    await new Promise((r) => setTimeout(r, 300)); // 等 React 挂载稳定
    check('前置：note 存在且在 Apple 卡内', !!note() && noteInApple());
    type('啊'); // 无匹配：真实浏览器里 React 会卸载全部卡
    await new Promise((r) => setTimeout(r, 500));
    {
      const host = ancestorCardOf(note());
      if (host && host.parentNode) host.parentNode.removeChild(host); // 模拟卸载
    }
    await new Promise((r) => setTimeout(r, 500));
    check('苹果卡被搜索过滤掉（模拟卸载）后 note 不在 DOM', !note());
    // 复原一张 Apple 卡（模拟清空搜索后 React 重新挂载），note 应重新插回。
    {
      const re = window.document.createElement('div');
      re.className = 'bg-white rounded-2xl border';
      re.innerHTML = '<h2>Apple (苹果中国)</h2><div class="flex-wrap"><span>iPhone</span></div>';
      window.document.getElementById('root').appendChild(re);
    }
    type(''); // 清空搜索
    await new Promise((r) => setTimeout(r, 500));
    check('清空搜索后 note 重新插回 Apple 卡', noteInApple(),
      { hasNote: !!note() });
    // React 按位置复用节点（原 bug①）：把持有 note 的 Apple 卡标题改成华为
    const host = ancestorCardOf(note());
    const hostTitle = host.querySelector('h2,h3');
    hostTitle.textContent = hostTitle.textContent.replace('Apple (苹果中国)', '华为 (HUAWEI)');
    await new Promise((r) => setTimeout(r, 500));
    check('节点被复用为华为卡：note 被摘除（不残留、不误插华为卡）', !note());
    hostTitle.textContent = hostTitle.textContent.replace('华为 (HUAWEI)', 'Apple (苹果中国)');
    await new Promise((r) => setTimeout(r, 500));
    check('恢复 Apple 标题后 note 重新插回且唯一',
      noteInApple() && window.document.querySelectorAll('#apple-note').length === 1);
    // 隐藏子树闸门（①之外的第二道闸）：Apple 卡被 display:none 隐藏时摘除
    const host2 = ancestorCardOf(note());
    host2.style.display = 'none';
    type(''); // 触发 input 监听器 → rAF → insertAppleNote 走隐藏子树闸门
    await new Promise((r) => setTimeout(r, 500));
    check('Apple 卡整棵子树隐藏后 note 被摘除', !note());
    host2.style.display = '';
    type('');
    await new Promise((r) => setTimeout(r, 500));
    check('Apple 卡恢复显示后 note 重新插回', noteInApple());

    console.log('\n' + '='.repeat(54));
    console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
    if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
    process.exit(fail ? 1 : 0);
  })();
})();
