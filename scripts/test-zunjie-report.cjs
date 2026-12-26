// 2026-11-20 踏板支架争议专题页回归：真 DOM 验证华为卡登记框 + 专题页存档链。
// 静态字符串比对不够——本站默认静默失效方式是「补丁写了、渲染出来啥也没有」。
// 跑法：node scripts/test-zunjie-report.cjs（依赖 jsdom，仓库已装）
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
  console.log('=== 踏板支架争议专题页：华为卡登记框 + 存档链 ===\n');

  console.log('--- 0. 文件与接线 ---');
  const src = read('news-incident-patch.js');
  const report = read('zunjie-report.html');
  const idx = read('index.html');
  const sm = read('sitemap.xml');
  const wf = read('.github/workflows/verify.yml');

  check('专题页文件存在且非空', exists('zunjie-report.html') && report.length > 3000);
  check('新闻登记补丁已 bump 到 ?v=10',
    /<script defer src="\.\/news-incident-patch\.js\?v=10"><\/script>/.test(idx));
  check('补丁含华为卡条目且指向站内专题页',
    /key: 'huawei-zunjie'/.test(src)
    && /title: \/\^华为终端\//.test(src)
    && /href: '\.\/zunjie-report\.html'/.test(src));
  check('条目声明与工时评级无关、不改 C 级', /不据此调整 C 级评级/.test(src));
  check('真 DOM 测试挂进 CI', /test-zunjie-report\.cjs/.test(wf));
  check('专题页进 sitemap', sm.includes('/zunjie-report.html</loc>'));

  console.log('\n--- 1. 专题页内容口径（jsdom 真 DOM）---');
  const vc = new VirtualConsole();
  const errors = [];
  vc.on('jsdomError', (e) => errors.push(e.message));
  const doc = new JSDOM(report, { runScripts: 'dangerously', virtualConsole: vc, url: 'https://dujeongil-galaxy.github.io/shuangxiugou/zunjie-report.html' }).window.document;

  const text = doc.body.textContent;
  const h1 = doc.querySelector('h1');
  check('标题按站长指令用《狗日的华为做过的恶》',
    !!h1 && /狗日的华为做过的恶/.test(h1.textContent)
    && !!h1.querySelector('.quoted'));
  check('全页无免责标注（站长指令撤掉）',
    !/未经独立核实|未经本站核实|不作事实认定|不构成事实认定|不代表本站立场|本站不下结论|本站不站队|待核实|立场说明|非本站立场/.test(text));
  check('外界批评观点四小节汇编在案',
    /外界批评观点汇编/.test(text) && /企业文化与员工管理争议/.test(text)
    && /市场竞争与商业策略/.test(text) && /外界争议与舆论/.test(text)
    && /争议的主要落点/.test(text));
  check('两个来源页链接可点且 nofollow',
    [...doc.querySelectorAll('a[href^="https://evil-huawei.github.io/evil-huawei/"],a[href^="https://zh.wikipedia.org/wiki/"]')].length >= 2
    && [...doc.querySelectorAll('a[href^="https://evil-huawei.github.io/"],a[href^="https://zh.wikipedia.org/wiki/"]')]
         .every((a) => /nofollow/.test(a.getAttribute('rel') || '')));
  check('原文逐字存档（含车型原表述与提问）',
    /尊界V800/.test(text) && /被一脚踩断刹车踏板支架/.test(text)
    && /到底是车子的问题还是测评员的问题/.test(text));
  const dyLink = doc.querySelector('#douyin-link');
  check('抖音短链为可点外链且 nofollow',
    !!dyLink && dyLink.getAttribute('href') === 'https://v.douyin.com/Vc4SsZp8e1U/'
    && /nofollow/.test(dyLink.getAttribute('rel')));
  check('车型原文与 S800 对照在案', /S800/.test(text) && /尊界 V800|尊界V800/.test(text));
  check('页脚含 WorkBuddy 署名', /WorkBuddy/.test(text) && /协助完成/.test(text));
  const copyBtn = doc.querySelector('#copy-btn');
  check('复制口令按钮存在', !!copyBtn);

  console.log('\n--- 1b. 外界争议事件证据链（14 条真 DOM）---');
  const chain = [...doc.querySelectorAll('#evidence-chain .chain-item')];
  check('证据链章节与两组主题锚点在案',
    !!doc.querySelector('#evidence-chain') && /SECTION 02 · 外界争议事件证据链/.test(text)
    && !!doc.querySelector('#chain-labor') && !!doc.querySelector('#chain-product')
    && !!doc.querySelector('#chain-sources'));
  check('14 条事件卡片齐全：员工权益与工时 7 条 + 产品、宣传与售后 7 条',
    chain.length === 14
    && doc.querySelectorAll('#chain-labor .chain-item').length === 7
    && doc.querySelectorAll('#chain-product .chain-item').length === 7);
  const evHrefs = chain.map((el) => { const a = el.querySelector('h4 a'); return a && a.getAttribute('href'); });
  check('13 条 Evil Huawei 事件标题链向原始事件页，全部 14 条带 nofollow 与出处行',
    evHrefs.length === 14
    && evHrefs.filter((h) => h && /^https:\/\/evil-huawei\.github\.io\/evil-huawei\/events\/.+\/$/.test(h)).length === 13
    && evHrefs[6] === 'https://www.zaobao.com/news/china/story20261226-10206338'
    && chain.every((el) => {
      const a = el.querySelector('h4 a');
      return !!a && /nofollow/.test(a.getAttribute('rel') || '') && !!el.querySelector('.chain-srcs');
    }));
  const item07 = chain[6] ? chain[6].textContent : '';
  check('第 07 条华为财经试用期员工坠亡事件分层在案、落在带教与管理问题',
    /许艺馨/.test(item07) && /华为财经/.test(item07)
    && /已证实：/.test(item07) && /家属指控：/.test(item07) && /华为方面：/.test(item07)
    && /这件事记在华为名下/.test(item07) && /带教和管理都有问题/.test(item07)
    && !/不代表本站立场|未经核实|待核实/.test(item07));
  check('证据链关键数字与来源方【存疑】标注在案',
    /160 小时/.test(text) && /251 天/.test(text) && /90 余天/.test(text)
    && /107 元/.test(text) && /【存疑】/.test(text));

  console.log('\n--- 2. 真 DOM 跑补丁：华为卡插框、别的卡不串 ---');
  const errors2 = [];
  const vc2 = new VirtualConsole();
  vc2.on('jsdomError', (e) => errors2.push(e.message));
  const dom2 = new JSDOM(`<!doctype html><html><body>
    <div id="huawei-card" class="bg-white rounded-2xl border">
      <div class="p-5 space-y-3.5">
        <h3>华为终端 (Huawei)</h3>
        <div>占位</div>
        <div>后面</div>
      </div>
    </div>
    <div id="wenjie-card" class="bg-white rounded-2xl border">
      <div class="p-5 space-y-3.5"><h3>问界（赛力斯）</h3><div>占位</div><div>后面</div></div>
    </div>
    <div id="other-card" class="bg-white rounded-2xl border">
      <div class="p-5 space-y-3.5"><h3>别的品牌</h3><div>占位</div></div>
    </div>
  </body></html>`, { runScripts: 'outside-only', virtualConsole: vc2 });
  dom2.window.requestAnimationFrame = (cb) => setTimeout(cb, 0);
  dom2.window.eval(src);
  await tick(60);
  const d2 = dom2.window.document;
  check('华为卡恰好插入一个登记框',
    d2.querySelectorAll('#huawei-card [data-sxg-news="huawei-zunjie"]').length === 1);
  check('问界卡恰好插入一个同款登记框',
    d2.querySelectorAll('#wenjie-card [data-sxg-news="huawei-wenjie"]').length === 1);
  check('华为备注写明是华为问界汽车、非手机终端（消歧义）',
    /华为问界汽车/.test((d2.querySelector('#huawei-card [data-sxg-news="huawei-zunjie"]')||{}).textContent||'')
    && /不是华为手机/.test((d2.querySelector('#huawei-card [data-sxg-news="huawei-zunjie"]')||{}).textContent||''));
  check('别的卡零串框',
    d2.querySelectorAll('#other-card [data-sxg-news]').length === 0
    && d2.querySelectorAll('#huawei-card [data-sxg-news="huawei-wenjie"]').length === 0
    && d2.querySelectorAll('#wenjie-card [data-sxg-news="huawei-zunjie"]').length === 0);
  const box = d2.querySelector('#huawei-card [data-sxg-news="huawei-zunjie"]');
  if (box) {
    const link = box.querySelector('a[href="./zunjie-report.html"]');
    check('登记框内链指向专题页', !!link);
    check('卡面无外链（白名单不放宽）', box.querySelectorAll('a[href^="http"]').length === 0);
    check('登记框文案无粗口', !/狗日的|做过的恶/.test(box.textContent));
  }
  check('运行期无 JS 异常', errors2.length === 0, errors2.slice(0, 3));

  console.log('\n' + '='.repeat(56));
  console.log(`通过 ${pass} 项 / 失败 ${fail} 项`);
  if (fail) {
    console.log('失败项：' + fails.join(' / '));
    process.exit(1);
  }
  console.log('全部通过');
})().catch((e) => { console.error(e); process.exit(1); });
