// 首页三页签预留按钮行为验证（home-tabs-patch.js）。
//
// 站长 2026-12-26 要求：在「企业真假双休档案 197」同一行改成三个页签：
//   【企业档案】沿用现有档案区、可点击、默认选中、197 数字保留；
//   【双休岗位 · 2027 Q1上线】【好物推荐 · 2027 Q2上线】灰色置灰、disabled、不可点击、
//   悬停提示「即将上线」，不挂链接、不做假页面、不占位跳转。
// 2026-12-29 站长要求两枚灰置按钮加注上线季度，禁用态与 197 角标一字不动。
//
// 钉死四件事：① 三个按钮在同一行且顺序正确；② 两枚灰置按钮真 disabled +
// title「即将上线」+ 无 href/点击跳转；③ 幂等与 React 重渲染自愈；
// ④ 故障注入（去掉 disabled / 加 href / 删灰按钮）时本测试会判红。
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
};

function makeDom(js) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="max-w-6xl mx-auto px-4 flex items-center justify-between">
      <div class="flex gap-1 sm:gap-4 py-2">
        <button class="flex items-center gap-2 py-2 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-black transition bg-emerald-50 text-emerald-800 border-2 border-emerald-500 shadow-xs">
          <svg class="lucide lucide-compass w-4 h-4 text-emerald-600"></svg>
          <span>企业真假双休档案</span>
          <span class="text-[10px] font-mono bg-emerald-200/60 text-emerald-900 px-1.5 py-0.5 rounded-full">197</span>
        </button>
      </div>
    </div>
  </body></html>`, { runScripts: 'outside-only' });
  dom.window.eval(js);
  return dom;
}

const GRAY_LABELS = ['双休岗位 · 2027 Q1上线', '好物推荐 · 2027 Q2上线'];

(async () => {
  console.log('=== 首页三页签预留按钮验证（企业档案 197 + 2027 Q1/Q2 上线灰置按钮 disabled）===\n');
  const js = read('home-tabs-patch.js');
  const html = read('index.html');
  const htmlNoComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const codeNoComments = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  console.log('--- 挂载与源码约束 ---');
  check('home-tabs-patch.js 存在且非空', js.length > 200);
  check('index.html 活跃引用 home-tabs-patch.js?v=5（非注释）',
    /<script[^>]*src="\.\/home-tabs-patch\.js\?v=5"/.test(htmlNoComments));
  check('补丁源码不含任何链接/跳转/点击导航',
    !/\.href\s*=|location\.href|window\.open|addEventListener\('click'|<a\b/i.test(codeNoComments));
  check('补丁含 MutationObserver 兜底 React 重渲染', /new MutationObserver/.test(codeNoComments));
  check('源码逐字钉死两枚灰置按钮的上线季度文案',
    GRAY_LABELS.every((label) => js.includes("label: '" + label + "', title: TIP")));

  const dom = makeDom(js);
  const doc = dom.window.document;
  const row = doc.querySelector('.flex.gap-1.sm\\:gap-4.py-2');
  const buttons = row ? [...row.querySelectorAll('button')] : [];
  const grays = row ? [...row.querySelectorAll('[data-home-tabs-patch="gray"]')] : [];

  console.log('\n--- 三页签结构 ---');
  check('同一行恰好 3 个按钮', buttons.length === 3, buttons.length);
  check('第 1 个为「企业档案 197」且可点击、默认选中',
    buttons[0] && buttons[0].textContent.replace(/\s+/g, '') === '企业档案197'
    && !buttons[0].hasAttribute('disabled')
    && buttons[0].className.includes('bg-emerald-50')
    && buttons[0].className.includes('border-emerald-500'),
    buttons[0] && buttons[0].textContent);
  check('第 1 个按钮文案从「企业真假双休档案」改为「企业档案」',
    buttons[0] && [...buttons[0].querySelectorAll('span')].some((s) => s.textContent.trim() === '企业档案'));
  check('第 1 个按钮保留 197 数字角标',
    buttons[0] && [...buttons[0].querySelectorAll('span')].some((s) => s.textContent.trim() === '197'));
  check('灰置按钮依次为「双休岗位 · 2027 Q1上线」「好物推荐 · 2027 Q2上线」',
    grays.length === 2 && GRAY_LABELS.every((label, i) => grays[i].textContent.trim() === label),
    grays.map((b) => b.textContent.trim()));
  check('三个按钮同属同一行容器',
    buttons.every((b) => b.parentElement === row || b.parentElement.parentElement === row));

  console.log('\n--- 灰置按钮不可点击与悬停提示 ---');
  check('两枚灰置按钮均带原生 disabled 属性',
    grays.length === 2 && grays.every((b) => b.disabled === true && b.hasAttribute('disabled')));
  check('两枚灰置按钮均 aria-disabled="true"',
    grays.length === 2 && grays.every((b) => b.getAttribute('aria-disabled') === 'true'));
  check('两枚灰置按钮（及外层包裹）title 均为「即将上线」',
    grays.length === 2 && grays.every((b) => b.getAttribute('title') === '即将上线'
      && b.parentElement.getAttribute('title') === '即将上线'));
  check('两枚灰置按钮无任何链接或跳转属性',
    grays.length === 2 && grays.every((b) => !b.querySelector('a')
      && !b.hasAttribute('href') && !b.hasAttribute('data-href') && !b.hasAttribute('onclick')));
  check('灰置样式与页签一致但为灰色版（圆角/字号/字重/内边距同款，配色灰）',
    grays.length === 2 && grays.every((b) =>
      b.className.includes('rounded-xl') && b.className.includes('font-black')
      && b.className.includes('border-2') && b.className.includes('bg-slate-100')
      && b.className.includes('text-slate-400') && b.className.includes('cursor-not-allowed')
      && !b.className.includes('bg-emerald-50') && !b.className.includes('border-emerald-500')));
  check('三按钮均禁止折行与 flex 压缩（手机端一行放得下且不换行）',
    buttons[0].style.whiteSpace === 'nowrap' && buttons[0].style.flexShrink === '0'
    && grays.length === 2 && grays.every((b) =>
      b.className.includes('whitespace-nowrap') && b.className.includes('shrink-0')));

  console.log('\n--- 三页签成套图标（2026-12-27 站长换装）---');
  const icons = [buttons[0], ...grays].map((b) => b.querySelector('svg[data-home-tabs-patch-icon]'));
  check('三枚页签各有一枚本站成套图标（建筑 / 公文包 / 购物车）',
    icons.every(Boolean) && icons.map((s) => s.getAttribute('data-home-tabs-patch-icon')).join(',') === 'company,jobs,goods',
    icons.map((s) => s && s.getAttribute('data-home-tabs-patch-icon')));
  check('上游指南针图标已彻底撤下',
    !row.querySelector('svg.lucide-compass') && !/lucide-compass/.test(js));
  check('三枚图标规格完全一致（24×24 / viewBox 0 0 24 24 / stroke-width 2 / round / currentColor / 16px / shrink-0）',
    icons.every((s) => s && s.getAttribute('width') === '24' && s.getAttribute('height') === '24'
      && s.getAttribute('viewBox') === '0 0 24 24' && s.getAttribute('fill') === 'none'
      && s.getAttribute('stroke') === 'currentColor' && s.getAttribute('stroke-width') === '2'
      && s.getAttribute('stroke-linecap') === 'round' && s.getAttribute('stroke-linejoin') === 'round'
      && s.getAttribute('aria-hidden') === 'true'
      && /lucide w-4 h-4 shrink-0/.test(s.getAttribute('class'))));
  check('主按钮图标绿色、灰置图标继承 text-slate-400 + opacity-60 同步变灰',
    icons[0].classList.contains('text-emerald-600')
    && grays.every((b) => {
      const s = b.querySelector('svg[data-home-tabs-patch-icon]');
      return s && !/emerald/.test(s.getAttribute('class'))
        && b.className.includes('text-slate-400') && b.className.includes('opacity-60');
    }));
  check('三枚图标路径各不相同且均为真图形（非占位空 svg）',
    new Set(icons.map((s) => s.innerHTML)).size === 3 && icons.every((s) => s.children.length >= 3));
  check('换图标后文字、数量与禁用逻辑一字未动（含 2027 Q1/Q2 上线标注）',
    buttons[0].textContent.replace(/\s+/g, '') === '企业档案197'
    && GRAY_LABELS.every((label, i) => grays[i].textContent.trim() === label)
    && grays.every((b) => b.disabled === true && b.getAttribute('aria-disabled') === 'true'));

  console.log('\n--- 幂等与 React 重渲染自愈 ---');
  dom.window.eval(js);
  check('重复执行补丁不追加第二组灰按钮',
    row.querySelectorAll('[data-home-tabs-patch="gray"]').length === 2,
    row.querySelectorAll('[data-home-tabs-patch="gray"]').length);

  const mainSpan = buttons[0].querySelectorAll('span')[0];
  mainSpan.textContent = '企业真假双休档案';
  await new Promise((r) => setTimeout(r, 60));
  check('React 把旧页签文案挂回时自动校正为「企业档案」',
    buttons[0].querySelectorAll('span')[0].textContent.trim() === '企业档案',
    buttons[0].querySelectorAll('span')[0].textContent.trim());
  check('React 把指南针挂回时自动替换为企业档案建筑图标',
    !buttons[0].querySelector('svg.lucide-compass')
    && !!buttons[0].querySelector('svg[data-home-tabs-patch-icon="company"]'));
  check('自愈后灰按钮仍恰好 2 枚',
    row.querySelectorAll('[data-home-tabs-patch="gray"]').length === 2);

  console.log('\n--- 故障注入（确认断言有牙）---');
  const noDisabled = makeDom(js.replace("btn.setAttribute('disabled', '');", '/* injected: disabled removed */'));
  const ndGrays = [...noDisabled.window.document.querySelectorAll('[data-home-tabs-patch="gray"]')];
  check('注入「移除 disabled」→ 灰按钮不再 disabled（本测试会判红）',
    ndGrays.length === 2 && ndGrays.some((b) => !b.hasAttribute('disabled')),
    ndGrays.map((b) => b.hasAttribute('disabled')));

  const withHref = makeDom(js.replace("btn.setAttribute(MARK, 'gray');", "btn.setAttribute('href', './fake.html'); btn.setAttribute(MARK, 'gray');"));
  const whGrays = [...withHref.window.document.querySelectorAll('[data-home-tabs-patch="gray"]')];
  check('注入「挂链接」→ 灰按钮出现 href（本测试会判红）',
    whGrays.length === 2 && whGrays.some((b) => b.hasAttribute('href')));

  const compassBack = makeDom(js.replace("    syncMainIcon(main);", "    /* injected: keep compass */"));
  check('注入「不换指南针」→ 主按钮仍留 lucide-compass（本测试会判红）',
    !!compassBack.window.document.querySelector('button[data-home-tabs-patch="main"] svg.lucide-compass'));

  const noGrayIcon = makeDom(js.replace("      btn.appendChild(makeIcon(TABS[k].icon));", "      /* injected: no gray icon */"));
  check('注入「灰按钮不加图标」→ 灰置图标缺失（本测试会判红）',
    [...noGrayIcon.window.document.querySelectorAll('[data-home-tabs-patch="gray"]')]
      .every((b) => !b.querySelector('svg[data-home-tabs-patch-icon]')));

  noDisabled.window.close();
  withHref.window.close();
  compassBack.window.close();
  noGrayIcon.window.close();
  dom.window.close();

  console.log(`\n结果：${pass} 项通过，${fail} 项失败`);
  if (fail) { console.log('失败清单：', fails.join(' | ')); process.exitCode = 1; }
})();
