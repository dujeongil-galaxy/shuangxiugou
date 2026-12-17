// 搜索框删空 / 评级切换：整块闪屏遮罩已全部取消（2026-12-17 站长裁定）
// 沿革：11-04 评级切换加闪屏 → 11-05 扩到搜索清空 → 11-07 清空改整屏糊 + 回放期间挂起
//   → 11-10 改 6 秒强制期 + 倒计时「正在加载缓存，请稍后x秒」
//   → 12-17 站长「整块遮罩提示全部取消」：两处都不许再出现磨砂遮罩、加载动画与倒计时。
// 本脚本守新契约（jsdom 快测，已挂 CI）：
//   1. filter-flash.js 仍被加载、执行不抛错，且真的跑过（禁用标记为 true）
//   2. 加载后不新增任何 DOM 节点（无遮罩层 / 无内存样式表 / head 与 body 子节点数不变）
//   3. 打字 / 删到一半 / 清空 / 已空重复 Backspace：全程无闪屏类、无遮罩、无模糊
//   4. ★ 任意词（中文 / 拼音 / 英文 / 首字母）删空一律不闪，且没有「延迟出现」的遮罩
//   5. 评级按钮点击（含连点）不闪、不建遮罩、不改卡片样式
//   6. 品类按钮 / 其它输入框清空同样不误闪
//   7. 顺序复位的 hold / release 事件派发后仍无遮罩（事件退化为 no-op，且不报错）
//   8. 全页不存在倒计时与加载动画节点，「正在加载缓存」「加载中…」文案彻底消失
//   9. ★ 静态口径：源码不建 DOM、不挂监听、无定时器、无磨砂规格、无遮罩 id
// 故障注入红线（任一条都会判红）：
//   a. 把遮罩节点 / body 闪屏类加回来 → 第 2/3/4 条判红
//   b. 把「非空 → 空」边沿 + 0.5s 或 6 秒闪屏加回来 → 第 2/3/4/5 条判红
//   c. 把倒计时文案或加载动画加回来 → 第 8/9 条判红
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  console.log('=== 结果区不再闪屏：遮罩 / 加载动画 / 倒计时全部取消 ===\n');

  const dom = new JSDOM('<!doctype html><html><head></head><body>' +
    '<div id="sxg-loading"><div class="sxg-boot__spinner"></div></div>' +
    '<div id="root"><div class="sxg-boot"></div></div>' +
    '<input id="site-search-input">' +
    '<input id="some-other-input">' +
    '<button>全部评级</button><button>A 级</button>' +
    '<button>全部</button><button>数码外设</button>' +
    '<div class="bg-white rounded-2xl border">卡片</div>' +
    '</body></html>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  const { document } = w;

  const input = document.getElementById('site-search-input');
  const baseline = {
    head: document.head.children.length,
    body: document.body.children.length,
    style: document.querySelectorAll('style').length,
  };
  const maskNode = () => document.getElementById('sxg-flash-mask');
  const flashing = () => document.body.classList.contains('sxg-filter-flashing');
  const tipNodes = () => document.querySelectorAll('.sxg-flash-tip,.sxg-flash-spin,.sxg-flash-box').length;
  const cardFilter = () => {
    const c = document.querySelector('div.bg-white');
    return c ? (c.style.filter || '') : 'no-card';
  };
  // 一条断言覆盖「无遮罩 / 无闪屏类 / 无加载动画 / 无新增节点 / 卡片无模糊」
  const clean = (label) => check(label,
    !maskNode() && !flashing() && tipNodes() === 0 && !/blur/.test(cardFilter())
      && document.body.children.length === baseline.body
      && document.head.children.length === baseline.head
      && document.querySelectorAll('style').length === baseline.style,
    {
      mask: !!maskNode(), flashing: flashing(), tips: tipNodes(), cardFilter: cardFilter(),
      bodyKids: document.body.children.length, headKids: document.head.children.length,
    });

  // --- 1. 加载补丁本身 ---
  const src = fs.readFileSync(path.join(ROOT, 'filter-flash.js'), 'utf8');
  let loadErr = null;
  try { w.eval(src); } catch (e) { loadErr = e; }
  check('filter-flash.js 仍是合法脚本，加载不抛错', loadErr === null, loadErr && String(loadErr));
  check('★ 加载后置禁用标记 window.__SXG_FLASH_DISABLED = true（文件确实被执行过，不是 404）',
    w.__SXG_FLASH_DISABLED === true, w.__SXG_FLASH_DISABLED);
  clean('★ 加载后不新增任何 DOM 节点（无遮罩层 / 无内存样式表 / head、body 子节点数都不变）');
  check('★ 加载后不存在 #sxg-flash-mask 遮罩节点', !maskNode());

  // --- 2. 打字 / 删到一半 / 清空 ---
  const type = (v) => {
    input.dispatchEvent(new w.Event('beforeinput', { bubbles: true }));
    input.value = v;
    input.dispatchEvent(new w.Event('input', { bubbles: true }));
  };
  type('小米'); clean('打字过程中不闪（无遮罩 / 无闪屏类 / 卡片无模糊）');
  type('小');  clean('删到一半不闪');
  type('');   clean('★ 删除清空后不闪：无遮罩、无加载动画、无倒计时');
  await sleep(700);  clean('清空后 700ms 仍无遮罩（没有「延迟出现」的遮罩）');
  await sleep(800);  clean('清空后 1.5s 仍无遮罩（6 秒强制期已彻底不存在）');
  type('');   clean('已空后重复 Backspace 仍不闪（也没有任何重排）');

  // --- 3. 任意词一律不闪 ---
  for (const word of ['银行', 'yinhang', 'yh', '小']) {
    type(word);
    type('');
    clean(`★ 任意词「${word}」删空都不闪（原口径是 6 秒整屏模糊 + 倒计时）`);
    await sleep(120);
  }

  // --- 4. 其它输入框 / 品类按钮 ---
  const other = document.getElementById('some-other-input');
  other.dispatchEvent(new w.Event('beforeinput', { bubbles: true }));
  other.value = 'abc';
  other.value = '';
  other.dispatchEvent(new w.Event('input', { bubbles: true }));
  clean('其它输入框清空不误触发（无遮罩 / 无闪屏类）');
  const catBtn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === '数码外设');
  catBtn.click();
  clean('品类按钮点击不闪（站长 11-05 起就定「品类卡不改」）');

  // --- 5. 评级按钮点击（0 / 100 / 300 / 600ms 采样）---
  const ratingBtn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === 'A 级');
  ratingBtn.click();
  clean('★ 点击评级「A 级」后立即（0ms）无遮罩、无闪屏类、卡片无模糊');
  for (const ms of [100, 200, 300]) {
    await sleep(ms);
    clean(`点击评级「A 级」后 ${ms} 累计 ms 仍无遮罩（原口径是 0.5s 闪屏）`);
  }
  ratingBtn.click(); ratingBtn.click();
  clean('连续点击评级按钮仍不闪（不再有任何 flash 状态机）');

  // --- 6. 顺序复位 hold / release：事件仍在派发，但已无监听 ---
  let evErr = null;
  try {
    document.dispatchEvent(new w.CustomEvent('sxg-scof-hold'));
    document.dispatchEvent(new w.CustomEvent('sxg-scof-release'));
  } catch (e) { evErr = e; }
  check('顺序复位的 hold / release 事件派发不报错（filter-flash 已不监听，退化为 no-op）',
    evErr === null, evErr && String(evErr));
  clean('★ hold / release 之后仍无遮罩 —— 挂起与撤除状态机已删除');
  await sleep(500);
  clean('hold / release 之后 500ms 仍无遮罩（没有 450ms 宽限撤除）');

  // --- 7. 倒计时 / 加载动画痕迹 ---
  const txt = document.body.textContent || '';
  check('★ 页面不存在倒计时与加载中文案（「正在加载缓存」「加载中…」都消失）',
    !/正在加载缓存/.test(txt) && !/加载中/.test(txt), txt.slice(0, 100));
  check('★ 不存在遮罩内加载动画节点（.sxg-flash-box / .sxg-flash-spin / .sxg-flash-tip）',
    tipNodes() === 0);

  // --- 8. 静态口径：源码里不许再出现任何闪屏实现 ---
  check('filter-flash.js 非空集（防空文件把断言全变成假通过）', src.length > 300, src.length);
  check('★ 源码不再创建 DOM 节点',
    !/createElement|appendChild|innerHTML|insertAdjacentHTML/.test(src));
  check('★ 源码不再挂事件监听',
    !/addEventListener|removeEventListener|dispatchEvent/.test(src));
  check('★ 源码不再有定时器 / 倒计时',
    !/setTimeout|setInterval|clearTimeout|clearInterval|requestAnimationFrame/.test(src));
  check('★ 源码不再有磨砂 / 模糊规格',
    !/backdrop-filter|backdropFilter|-webkit-backdrop|blur/i.test(src));
  check('★ 源码不出现遮罩 id / 闪屏 body 类 / 加载动画类名',
    !/sxg-flash-mask|sxg-flash-box|sxg-flash-spin|sxg-flash-tip|sxg-filter-flashing/.test(src));
  check('★ 源码不出现强制期与倒计时变量',
    !/SEARCH_DURATION|TICK_MS|forcedUntil|countdown/i.test(src));
  check('源码只用全局禁用标记作为唯一副作用',
    (src.match(/__SXG_FLASH_DISABLED/g) || []).length >= 1);

  // --- 9. 幂等：重复加载（浏览器缓存混用场景）仍无副作用 ---
  let againErr = null;
  try { w.eval(src); } catch (e) { againErr = e; }
  check('重复加载仍不报错', againErr === null, againErr && String(againErr));
  clean('重复加载仍不新增节点、不产生遮罩');

  console.log(`\n${pass} 通过, ${fail} 失败`);
  if (fail) { console.log('FAIL:', fails.join(' | ')); process.exit(1); }
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
