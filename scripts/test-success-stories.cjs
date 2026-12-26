// 成功案例页回归：左侧目录树真的建出来（10 条）、无框小火箭真的在 DOM 里、
// 案例 #05 与「站长故事 02」真的落地。用 jsdom 真实跑页面内联脚本——这个站的默认静默失效方式
// 是「源码写得对、渲染出来目录树是空的 / 小火箭没画出来」。
// 跑法：npm install --no-save jsdom && node scripts/test-success-stories.cjs
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

const errors = [];
const vc = new VirtualConsole();
vc.on('jsdomError', (e) => {
  if (/Could not load|not implemented/i.test(e.message)) return;
  errors.push(e.message);
});
vc.on('error', (...a) => errors.push('console.error: ' + a.join(' ')));

const html = read('success-stories.html');

(async () => {
  console.log('=== 成功案例页：目录树 + 无框小火箭 + 案例 #05 ===\n');

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'http://localhost/',
    virtualConsole: vc,
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const doc = window.document;

  // jsdom 缺 matchMedia / rAF，页面脚本已做容错（reduceMQ 走 undefined、rAF 兜底 setTimeout）。
  // 这里不强行补，验证脚本本身在“缺这些 API”的真实环境下也不抛错。

  // 让内联脚本（DOMContentLoaded 同步执行 + 微任务）跑完
  await new Promise((r) => setTimeout(r, 300));

  // 1. 目录树：扫描 [data-toc] 自动生成 10 条导航（专题 01/02 + 站长故事 01/02 + #01~#05）
  const links = doc.querySelectorAll('#toc-nav a');
  console.log('  目录树链接数：', links.length);
  check('目录树生成了 10 条导航（致敬前辈/专题01/专题02/站长故事01/站长故事02/#01~#05）', links.length === 10, links.length);
  const hrefs = Array.from(links).map((a) => a.getAttribute('href'));
  check('每条目录链接都指向页内锚点（#id）', hrefs.every((h) => /^#/.test(h)), hrefs);
  const targets = hrefs.map((h) => h.slice(1));
  check('每个锚点目标在文档里真实存在', targets.every((id) => doc.getElementById(id)), targets);

  // 1b. 站长 2026-12-26：专题单独算 01/02，站长故事单独算 01/02，中间的「·」不变
  const tagText = (id) => {
    const el = doc.getElementById(id);
    return el ? Array.from(el.querySelectorAll('.topic-tag')).map((s) => s.textContent).join(' / ') : '';
  };
  check('专题 01/02 标签为「专题 01 · 前辈」「专题 02 · 反面教材」',
    tagText('topic-qq') === '专题 01 · 前辈' && tagText('topic-bystander') === '专题 02 · 反面教材',
    [tagText('topic-qq'), tagText('topic-bystander')]);
  check('站长故事 01/02 标签为「站长故事 01 · 自述」「站长故事 02 · 自述」',
    tagText('topic-fifty') === '站长故事 01 · 自述' && tagText('topic-service-pack') === '站长故事 02 · 自述',
    [tagText('topic-fifty'), tagText('topic-service-pack')]);
  check('成功案例页全移除 AI 生成／转载信息徽章',
    doc.querySelectorAll('.ai-badge').length === 0
      && !/内容由 AI 生成|内容为转载信息/.test(html));

  // 1c. 判据专题（找茬）入口已撤办（2026-11-28 站长指令）：成功案例页不再挂它，
  // 目录树里也不该有它的锚点；专题页本身保留，入口在品牌卡详情弹窗那边。
  const ccEntry = doc.getElementById('topic-chaocha');
  check('成功案例页没有「找茬」判据专题入口（2026-11-28 已撤办）', !ccEntry);
  check('目录树里也不含判据专题锚点',
    !links || !Array.from(links).some((a) => a.getAttribute('href') === '#topic-chaocha'));
  const tocNodes = Array.prototype.slice.call(doc.querySelectorAll('[data-toc]'));
  const orderIds = ['topic-qq', 'topic-bystander', 'topic-fifty', 'topic-service-pack', 'case-1'];
  const posOrder = orderIds.map((id) => {
    const el = doc.getElementById(id);
    return el ? tocNodes.indexOf(el) : -1;
  });
  check('入口顺序：专题01 QQ奶奶 → 专题02 万州 → 站长故事01 50元 → 站长故事02 3480元 → 案例 #01',
    posOrder.every((v, i) => v >= 0 && (i === 0 || v > posOrder[i - 1])), posOrder);

  // 2. 无框小火箭（不是旧圆形箭头）
  const rocket = doc.querySelector('.to-top svg .rk-body');
  check('回到顶部按钮是无框小火箭（含 rk-body 箭体路径）', !!rocket);
  check('小火箭有尾焰（rk-flame）与舷窗（rk-win）',
    !!doc.querySelector('.to-top svg .rk-flame') && !!doc.querySelector('.to-top svg .rk-win'));
  // 旧箭头特征必须消失
  check('旧的圆形箭头 SVG 已移除', !/M12 19V5/.test(html) && !/M5\.5 11\.5 12 5l6\.5 6\.5/.test(html));

  // 3. 回到顶部按钮无边框 / 无底色方块（computed style 兜底，jsdom 解析不出时只告警不判红）
  const btn = doc.getElementById('to-top');
  if (btn) {
    const cs = window.getComputedStyle(btn);
    const bw = cs.borderTopWidth, bg = cs.backgroundColor, br = cs.borderTopLeftRadius;
    console.log('  .to-top 计算样式：borderTopWidth=', bw, ' backgroundColor=', bg, ' radius=', br);
    if (bw === '0px' || bw === '') check('小火箭按钮无边框（borderTopWidth 为 0/未解析）', true);
    else check('小火箭按钮无边框（borderTopWidth 为 0/未解析）', false, bw);
  } else {
    check('回到顶部按钮存在', false);
  }

  // 4. 案例 #05 落地
  const case5 = doc.getElementById('case-5');
  check('案例 #05 区块存在（id=case-5）', !!case5);
  if (case5) {
    const t = case5.textContent;
    check('案例 #05 不挂「内容由 AI 生成」徽章（站长 2026-12-26 全移除）', !/ai-badge/.test(case5.innerHTML));
    check('案例 #05 保留 AI 生成声明框（.ai-note）', /class="ai-note"/.test(case5.innerHTML));
    const dy = (case5.innerHTML.match(/v\.douyin\.com\/(gmIc0vY52p0|8d1jq7RH9Bg)\/[\s\S]{0,240}?<\/li>/g) || []);
    const dyOk = dy.filter((s) => /tag douyin/.test(s) && /未核实视频本体/.test(s)).length;
    check('案例 #05 两条抖音都标为传播源（.tag.douyin + 未核实视频本体）', dyOk === 2, dyOk);
    check('案例 #05 含关键事实锚点（列五中学/教育部/五年）',
      t.includes('列五中学') && t.includes('教育部') && t.includes('五年'));
    const srcCount = (case5.innerHTML.match(/<li><a /g) || []).length;
    check(`案例 #05 附 ${srcCount} 条来源（≥6）`, srcCount >= 6, srcCount);
  }

  // 4b. 站长故事 02 落地（原案例 #06 改独立专题页，站长本人第一人称 + 12378）
  const spEntry = doc.getElementById('topic-service-pack');
  check('站长故事 02 入口存在（id=topic-service-pack），案例 #06 已移除',
    !!spEntry && !doc.getElementById('case-6')
      && spEntry.getAttribute('href') === './service-pack-story.html');
  const spHtml = read('service-pack-story.html');
  check('站长故事 02 独立页存在，第一人称、不写「一位车主」、不把 12378 写成 12315',
    spHtml.length > 6000 && /这是站长自己的故事/.test(spHtml)
      && /12378/.test(spHtml) && !/一位车主|12315|ai-badge/.test(spHtml));
  check('站长故事 02 含关键事实锚点（3480/170/1496/900/43%/民法典）',
    ['3480', '170', '1496', '900', '43%', '民法典'].every((k) => spHtml.includes(k)));
  const src6 = (spHtml.match(/<li><a /g) || []).length;
  check(`站长故事 02 附 ${src6} 条公开来源（≥5）`, src6 >= 5, src6);
  check('站长故事 02 底部保留 notes.html 超链接与「更多站长故事请访问这里」',
    /<a class="story-url" href="https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/notes\.html">https:\/\/dujeongil-galaxy\.github\.io\/shuangxiugou\/notes\.html<\/a>/.test(spHtml)
      && /更多站长故事请访问这里/.test(spHtml));
  const pii = ['杜正一', 'CXA13872', '118800', '天堑变坦途', '南充', '锐恒', '川东北'];
  const leak = pii.filter((k) => spHtml.includes(k));
  check('站长故事 02 脱敏红线（无真实姓名/编号/车价/门店地区/昵称）', leak.length === 0, leak);

  // 5. 内联脚本无致命报错（目录树/火箭脚本若抛错，TOC 会是空的）
  console.log('\n  脚本错误：', errors.length);
  errors.slice(0, 5).forEach((e) => console.log('   -', e.slice(0, 160)));
  check('目录树/火箭脚本无致命报错', errors.length === 0, errors.slice(0, 3));

  console.log('\n' + '='.repeat(52));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
  try { dom.window.close(); } catch (e) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})();
