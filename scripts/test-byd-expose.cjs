// 比亚迪卡片备注栏回归（2026-12-12 改版）：直营门店曝光全撤，卡面只留
// 11-13 法务悬赏琥珀框 + 都江堰抖音号那篇的标题+链接（蓝色留档框）。
// 真 DOM 验证（jsdom 加载 byd-expose-patch.js），不是只比对配置字符串——
// 这个站的默认静默失效方式就是「源码写了、渲染出来的卡片上啥也没有」。
// 跑法：npm install --no-save jsdom && node scripts/test-byd-expose.cjs
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const exists = (f) => fs.existsSync(path.join(ROOT, f));

let pass = 0, fail = 0;
const fails = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log('  ✓', label); }
  else {
    fail++; fails.push(label);
    console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : '');
  }
}
const tick = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log('=== 比亚迪卡片备注栏：法务悬赏 + 都江堰留档 ===\n');

  // ─────────── 0. 静态接线（三层强制的第三层） ───────────
  console.log('--- 0. 文件与接线 ---');
  const src = read('byd-expose-patch.js');
  const html = read('index.html');
  const detail = read('brand/byd.html');
  const wf = read('.github/workflows/verify.yml');
  const rd = read('README.md');

  check('备注补丁文件存在', exists('byd-expose-patch.js'));
  check('首页挂了备注补丁（?v=9 防缓存）',
    /<script defer src="\.\/byd-expose-patch\.js\?v=9"><\/script>/.test(html));
  check('真 DOM 测试挂进 CI 的 pinyin job', /test-byd-expose\.cjs/.test(wf));
  check('README 写死备注栏口径',
    /比亚迪卡片备注栏/.test(rd) && /都江堰/.test(rd) && /直营门店话题全撤/.test(rd));

  // ─────────── 1. 直营门店话题全撤：详情页 + 公示区 ───────────
  console.log('\n--- 1. 直营门店话题全撤 ---');
  const evBlock = (detail.match(/<h2>证据来源<\/h2>\s*<ul>([\s\S]*?)<\/ul>/) || [])[1] || '';
  check('详情页直营门店证据条目已删除', !/BYD 直营门店强制加班曝光/.test(evBlock));
  check('详情页直营门店红框已删除', !/直营门店强制加班曝光 · 线索登记/.test(detail));
  check('详情页失效短链 v.douyin.com/kKmeU180irU 全撤', !/kKmeU180irU/.test(detail));
  check('详情页补了都江堰那篇标题+链接',
    /买车之前，先看清谁在替比亚迪说话/.test(detail)
    && /byd-report\.html#archive-20261116/.test(detail));
  const ebByd = (html.match(/<details id="ev-byd"[\s\S]*?<\/details>/) || [])[0] || '';
  check('公示区 ev-byd 7 条证据、可点链接 5 条（直营门店那条已撤；2026-12 增智联招聘 JD、雪球上六休一反馈、凤凰网天神之眼 C OTA 技术动态）',
    /data-n="7" data-l="5"/.test(ebByd), ebByd.slice(0, 120));
  check('公示区不再出现直营门店话题', !/直营门店强制加班曝光/.test(ebByd));
  check('公示区无链接条目 2 条（仲裁那条 + 雪球二手反馈那条）',
    (ebByd.match(/（本条无可点原始链接/g) || []).length === 2);

  // ─────────── 2. 补丁源码口径 ───────────
  console.log('\n--- 2. 补丁源码口径 ---');
  check('按标题 BYD (比亚迪) 定位卡片', /\^BYD\\s\*\\\(比亚迪\\\)/.test(src));
  check('幂等标记 + MutationObserver + rAF 合帧',
    /data-byd-expose/.test(src) && /new MutationObserver\(schedule\)/.test(src)
    && /requestAnimationFrame/.test(src));
  check('直营门店曝光已从补丁源码全撤（红框/失效短链/车主身份说明都不再出现）',
    !/直营门店强制加班曝光/.test(src) && !/kKmeU180irU/.test(src)
    && !/站长本人于2025年起持有比亚迪王朝/.test(src)
    && !/function buildBox/.test(src));
  check('卡面备注只挂站长指定的那一条抖音短链（其余不放外链、旧短链清干净）',
    (src.match(/https?:\/\//g) || []).length === 1
    && /var LEGAL_HREF = 'https:\/\/v\.douyin\.com\/3oI-7tZ12R8\/'/.test(src)
    && /setAttribute\('rel', 'nofollow noopener'\)/.test(src)
    && !/LEGAL_HREF = 'https:\/\/v\.douyin\.com\/NrP3/.test(src));
  check('都江堰那篇走站内相对链接（byd-report.html#archive-20261116，不计外链）',
    /var ARCHIVE_HREF = '\.\/byd-report\.html#archive-20261116'/.test(src)
    && /var ARCHIVE_TITLE = '《买车之前，先看清谁在替比亚迪说话/.test(src));
  check('不抄站长口述、不写「日记」', !/日记/.test(src));

  // ─────────── 3. 真 DOM：渲染后卡片上真的挂了曝光框 ───────────
  console.log('\n--- 3. 真 DOM 渲染 ---');
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    if (/Could not load|not implemented/i.test(e.message)) return;
    errors.push(e.message);
  });
  // 与线上 bundle 渲染出来的卡片同构（见 CDP dump）：
  // 根 .bg-white.rounded-2xl.border > .p-5.space-y-3.5 > 标题行 / 工时政策栏 / 标签行
  const CARD = (title, id) => `<div class="bg-white rounded-2xl border" id="${id}">` +
    '<div class="p-5 space-y-3.5">' +
    '<div class="flex items-start justify-between gap-3"><div><h2>' + title + '</h2>' +
    '<p>比亚迪股份有限公司</p></div><span>C级 · 避雷预警</span></div>' +
    '<div class="bg-slate-50 rounded-xl p-2.5"><span>工时政策：</span><span>产线高压单休</span></div>' +
    '<div class="flex flex-wrap gap-1.5 pt-1"><span>秦/汉/海鸥电动车</span></div>' +
    '</div></div>';
  const dom = new JSDOM(
    '<!doctype html><html><head></head><body>' +
    CARD('BYD (比亚迪)', 'byd-card') + CARD('Volvo (沃尔沃汽车)', 'volvo-card') +
    '</body></html>',
    { runScripts: 'outside-only', url: 'http://localhost/', virtualConsole: vc, pretendToBeVisual: true }
  );
  const { window } = dom;
  const doc = window.document;
  try { window.eval(src); } catch (e) { errors.push('eval patch: ' + e.message); }
  await tick(120);

  const bydCard = doc.getElementById('byd-card');
  const otherCard = doc.getElementById('volvo-card');
  const box = bydCard && bydCard.querySelector('[data-byd-expose]');
  check('比亚迪卡片上真的挂出了备注框', !!box);
  if (!box) { console.log('渲染失败，后续断言跳过'); process.exit(1); }
  check('备注框在卡片内容区里', box.parentElement.className === 'p-5 space-y-3.5',
    box.parentElement.className);
  check('备注框插在标题行之后、工时政策栏之前（一眼可见）',
    box.parentElement.children[1] === box, [...box.parentElement.children].map((c) => c.tagName));
  const text = box.textContent.replace(/\s+/g, ' ').trim();
  check('第一只框是 11-13 站长点评（直营门店红框已撤、琥珀框上移）',
    text.indexOf('法务部悬赏') !== -1 && text.indexOf('直营门店强制加班曝光') === -1);
  // 2026-12-12：琥珀框第一 + 蓝色都江堰留档框第二（同一幂等标记，一次插入两只）
  const bothBoxes = bydCard.querySelectorAll('[data-byd-expose]');
  const legalBox = bothBoxes[0];
  const archiveBox = bothBoxes[1];
  check('卡面共两只框（11-13 站长点评 + 都江堰留档入口，红色曝光框已撤）', bothBoxes.length === 2, bothBoxes.length);
  check('第二只框是都江堰那篇的标题+链接',
    !!archiveBox
    && archiveBox.textContent.indexOf('买车之前，先看清谁在替比亚迪说话') !== -1
    && archiveBox.textContent.indexOf('都江堰') !== -1);
  const archiveA = archiveBox && archiveBox.querySelector('a');
  check('都江堰框链接指向 byd-report.html 留档锚点（站内相对，新窗口）',
    !!archiveA && archiveA.getAttribute('href') === './byd-report.html#archive-20261116'
    && archiveA.getAttribute('target') === '_blank');
  check('都江堰框内没有外链 / 图片',
    !!archiveBox && !/https?:\/\//.test(archiveBox.innerHTML) && !archiveBox.querySelector('img'));
  check('点评框含优化后的站长点评（轮毂争议刚起 / 悬赏时点）与悬赏事实，且不照抄口语原话',
    !!legalBox
    && legalBox.textContent.indexOf('法务部悬赏') !== -1
    && legalBox.textContent.indexOf('轮毂装反争议刚发酵') !== -1
    && legalBox.textContent.indexOf('着实令人「佩服」') !== -1
    && legalBox.textContent.indexOf('50 万元至 500 万元') !== -1
    && legalBox.textContent.indexOf('你大唐刚出事') === -1
    && legalBox.textContent.indexOf('站长原话') === -1);
  // 2026-11-13 站长指令：备注栏链接换成当天那条抖音短链（原站内 byd.html 链接与旧短链不再使用）
  const legalA = legalBox && legalBox.querySelector('a');
  check('点评框链接是站长指定的抖音短链（5 秒视频那一条）',
    !!legalA && legalA.getAttribute('href') === 'https://v.douyin.com/3oI-7tZ12R8/',
    legalA && legalA.getAttribute('href'));
  check('外链带 rel="nofollow noopener" + target="_blank"',
    !!legalA && legalA.getAttribute('rel') === 'nofollow noopener'
    && legalA.getAttribute('target') === '_blank');
  check('点评框外链只有这一条、且没有图片',
    !!legalBox && (legalBox.innerHTML.match(/https?:\/\//g) || []).length === 1
    && !legalBox.querySelector('img'));
  check('点评框不再链回站内 byd.html（原链接按站长指令不用了）',
    !!legalBox && !legalBox.querySelector('a[href="./brand/byd.html"]'));
  check('点评框写明约 1 分 50 秒短视频 + 只挂线索不推广 + 未核实（2026-11-20 站长实测纠正原「5 秒」）',
    !!legalBox && legalBox.textContent.indexOf('1 分 50 秒') !== -1
    && legalBox.textContent.indexOf('不作推广') !== -1
    && legalBox.textContent.indexOf('未核实') !== -1);
  // 2026-11-13 站长第四条指令：卡面标签区把比亚迪旗下子品牌全部写完
  const tagRow = bydCard.querySelector('div.flex.flex-wrap');
  const tagText = tagRow ? tagRow.textContent.replace(/\s+/g, ' ') : '';
  check('标签区换了位置：原「秦/汉/海鸥电动车」已被子品牌全景替换',
    !!tagRow && tagText.indexOf('秦/汉/海鸥电动车') === -1 && tagText.indexOf('车载储能') !== -1,
    tagText.slice(0, 120));
  for (const k of ['王朝网', '秦/汉/唐/宋/元', '海洋网', '海鸥/海豚/海豹', '腾势', '方程豹', '仰望', '弗迪电池', '比亚迪电子']) {
    check('标签区写出「' + k + '」', tagText.indexOf(k) !== -1, tagText.slice(0, 160));
  }
  check('标签区幂等：王朝网只出现一次',
    (tagText.match(/王朝网/g) || []).length === 1);
  check('别的品牌卡不受影响', !otherCard.querySelector('[data-byd-expose]'));

  // 幂等：再触发一次 DOM 变动，仍只有两只备注框（琥珀点评 + 都江堰留档）
  bydCard.appendChild(doc.createElement('span'));
  await tick(120);
  check('重复触发不会重复插框（幂等，2026-11-13 起两只框）',
    bydCard.querySelectorAll('[data-byd-expose]').length === 2);

  // React 重渲染模拟：整段内容区被替换，MutationObserver 必须补挂
  const inner = bydCard.querySelector('div.p-5.space-y-3\\.5');
  inner.innerHTML = '<div class="flex items-start justify-between gap-3"><div><h2>BYD (比亚迪)</h2></div></div>' +
    '<div class="bg-slate-50 rounded-xl p-2.5">工时政策</div>';
  await tick(150);
  check('卡片被重渲染后两只框都自动补挂',
    bydCard.querySelectorAll('[data-byd-expose]').length === 2);
  check('重渲染后补挂的框仍在标题之后',
    bydCard.querySelector('div.p-5.space-y-3\\.5').children[1].getAttribute('data-byd-expose') === '1');
  check('运行期无 JS 异常', errors.length === 0, errors.slice(0, 3));

  console.log('\n' + '='.repeat(52));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
  if (errors.length) console.log('运行期告警（不阻断）：\n  - ' + errors.slice(0, 5).join('\n  - '));
  process.exit(fail ? 1 : 0);
})();
