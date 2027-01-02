// 首页品牌口号与副标题补丁的静态 + jsdom 端到端测试（含故障注入）
// 跑法：node scripts/test-home-brand-slogan.cjs（串行，隐藏窗口）
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const SLOGAN = '双休不看宣传，看证据。';
const SUBTITLE = '从企业评级到原始来源，让每一项判断都有据可查。';
const SCRIPT = 'home-brand-slogan.js';

let pass = 0, fail = 0;
const check = (label, ok, extra) => {
  if (ok) { pass++; console.log('  ✓', label); }
  else { fail++; console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
};

// 构造与 React hero 同构的最小 DOM（主标题 / 原副标题 / 三 Tab / App 横条）
function makeDom() {
  const html = `<!doctype html><html><head></head><body>
    <div id="sxg-loading"></div>
    <div id="site-notice"></div>
    <div id="root">
      <section class="relative overflow-hidden">
        <div class="max-w-4xl mx-auto text-center space-y-5 relative">
          <h1 class="text-3xl sm:text-5xl lg:text-6xl font-black">双休购<br><span>用消费支持守规矩的企业</span></h1>
          <p class="text-slate-600 text-sm sm:text-base">我们想做的事情其实很简单，也很朴素：把那些愿意认真对待员工、尊重劳动者休息权、愿意遵守规则的企业，尽量清楚地展示出来，让每一次消费都多一点判断，也多一点温度。</p>
          <p class="text-emerald-700 text-base sm:text-lg font-extrabold">为了双休，选择双休企业。</p>
          <div class="pt-4">额度区</div>
        </div>
      </section>
      <main>
        <div id="sxg-tabs"><button>企业档案</button><button disabled>双休岗位</button><button disabled>好物推荐</button></div>
        <div id="sxg-app-download-bar">App 下载横条</div>
      </main>
    </div>
  </body></html>`;
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'http://localhost/' });
  return dom;
}

function runPatch(win, src) {
  win.eval(src);
}

function evaluate(files) {
  const errs = [];
  const idx = files['index.html'];
  const js = files[SCRIPT];
  const test = (l, c, x) => { if (!c) errs.push(l + (x ? ' :: ' + x : '')); };

  // 1. 文案精确、挂载存在
  test('口号逐字原样', js.includes("var SLOGAN = '" + SLOGAN + "';"));
  test('副标题逐字原样', js.includes("var SUBTITLE = '" + SUBTITLE + "';"));
  test('首页挂载补丁脚本', /<script defer src="\.\/home-brand-slogan\.js\?v=2"><\/script>/.test(idx));

  // 2. 字号层级（桌面与手机两断点：口号 > 副标题）
  const sizes = [...js.matchAll(/font-size:(\d+)px/g)].map((m) => Number(m[1]));
  test('样式含至少四个字号声明（桌面/手机各两句）', sizes.length >= 4, sizes.join(','));
  const pairs = [[sizes[0], sizes[1]], [sizes[2], sizes[3]]];
  test('桌面与手机口号字号均大于副标题', pairs.every(([a, b]) => a > b), JSON.stringify(pairs));

  // 3. 不引入外链、不改 DOM 其它结构
  test('补丁脚本零外链', !/https?:\/\//.test(js));
  test('补丁不触碰压缩 bundle', !/assets\/index-YthXZ9eP/.test(js));

  // 4. 四语 README 品牌定位同步
  test('中文 README 原样两句', files['README.md'].includes(SLOGAN) && files['README.md'].includes(SUBTITLE));
  test('英文 README 品牌定位同步', /proven by evidence, not promises/.test(files['README.en.md']) && /traceable/.test(files['README.en.md']));
  test('日文 README 品牌定位同步', /証拠で見極めます/.test(files['README.ja.md']) && /根拠を示します/.test(files['README.ja.md']));
  test('韩文 README 品牌定位同步', /증거로 판단합니다/.test(files['README.ko.md']) && /근거를 제시합니다/.test(files['README.ko.md']));

  // 5. jsdom 真执行补丁
  const dom = makeDom();
  const win = dom.window;
  runPatch(win, js);
  const doc = win.document;
  const h1 = doc.querySelector('#root h1');
  const box = h1.parentElement;
  const origSub = h1.nextElementSibling;
  const added = box.querySelector('[data-home-brand-slogan]');
  test('节点插在主标题所在容器内', !!added && added.parentElement === box);
  test('节点紧接原副标题之后', !!added && added.previousElementSibling === origSub);
  test('口号文案精确', !!added && added.querySelector('.sxg-brand-slogan__slogan').textContent === SLOGAN);
  test('副标题文案精确', !!added && added.querySelector('.sxg-brand-slogan__sub').textContent === SUBTITLE);
  test('作用域样式已注入', !!doc.getElementById('sxg-brand-slogan-style'));
  test('三 Tab 与 App 下载横条未受影响', doc.querySelectorAll('#sxg-tabs button').length === 3 && !!doc.getElementById('sxg-app-download-bar'));

  // 6. 幂等：重复执行不再插入第二份
  runPatch(win, js);
  test('重复执行幂等（仅一份节点）', doc.querySelectorAll('[data-home-brand-slogan]').length === 1);

  // 7. React 重渲染自愈：节点被替换后 MO 补回
  added.remove();
  return new Promise((resolve) => {
    setTimeout(() => {
      const healed = box.querySelector('[data-home-brand-slogan]');
      test('React 重渲染移除后 MO 补回', !!healed && healed.querySelector('.sxg-brand-slogan__slogan').textContent === SLOGAN);
      try { win.close(); } catch (e) {}
      resolve(errs);
    }, 40);
  });
}

const BASE = {
  'index.html': read('index.html'),
  [SCRIPT]: read(SCRIPT),
  'README.md': read('README.md'),
  'README.en.md': read('README.en.md'),
  'README.ja.md': read('README.ja.md'),
  'README.ko.md': read('README.ko.md'),
};

const INJECTIONS = [
  ['口号改字（标点变动）', (f) => { f[SCRIPT] = f[SCRIPT].replace(SLOGAN, '双休不看宣传，看证据！'); }],
  ['副标题改字', (f) => { f[SCRIPT] = f[SCRIPT].replace(SUBTITLE, '从企业评级到原始来源，让每一项判断都有依据。'); }],
  ['删首页挂载标签', (f) => { f['index.html'] = f['index.html'].replace(/<script defer src="\.\/home-brand-slogan\.js\?v=2"><\/script>/, ''); }],
  ['口号字号不大于副标题', (f) => { f[SCRIPT] = f[SCRIPT].replace('font-size:22px', 'font-size:15px').replace('font-size:18px', 'font-size:13px'); }],
  ['删 MutationObserver 自愈', (f) => { f[SCRIPT] = f[SCRIPT].replace(/var observer = new MutationObserver/, 'var observer = null; var _unused = new MutationObserver'); }],
  ['删四语英文同步句', (f) => { f['README.en.md'] = f['README.en.md'].replace(/\*\*Two-day weekends are proven by evidence, not promises\.\*\*/, ''); }],
];

(async () => {
  console.log('=== 基线 ===');
  const baseErrs = await evaluate(Object.assign({}, BASE));
  if (baseErrs.length) baseErrs.forEach((e) => console.log('  BASE FAIL:', e));
  check('基线零红', baseErrs.length === 0, baseErrs);

  console.log('=== 故障注入 ===');
  for (const [name, mutate] of INJECTIONS) {
    const f = Object.assign({}, BASE);
    mutate(f);
    const errs = await evaluate(f);
    check('注入判红：' + name, errs.length > 0, errs.length ? '命中 ' + errs.length + ' 项' : '未判红');
  }
  console.log('结果：' + pass + ' 项通过，' + fail + ' 项失败');
  process.exit(fail ? 1 : 0);
})();
