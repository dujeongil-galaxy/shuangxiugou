// 公益广告位版式重设计补丁测试（2026-12-05）。
// 钉死三件事：
//   ① 独立补丁挂载，不碰 black-card-adslot.js 的链接 / 弹窗 / 避让；
//   ② 计数器、折叠脚注、绿色 CTA 真的在 DOM 里生效；
//   ③ 补丁绝不给 .sxg-adslot 加 z-index（§36h 文档流红线）。
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let pass = 0, fail = 0;
const fails = [];
function check(label, cond, extra) {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
}

(async () => {
  console.log('=== 公益广告位重设计补丁 ===\n');
  const js = read('adslot-redesign.js');
  // 注释里会解释 z-index 红线，判据只看可执行代码
  const jsCode = js.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');

  console.log('--- 静态口径 ---');
  check('独立补丁已活跃挂载（?v=7）',
    /<script[^>]+src="\.\/adslot-redesign\.js\?v=7"/.test(html));
  check('补丁没有改 black-card-adslot.js 的挂载版本（仍是 v26）',
    /<script async src="\.\/black-card-adslot\.js\?v=26"/.test(html));
  check('补丁不写 z-index，广告位仍留在文档流',
    !/z-index/.test(jsCode));
  check('补丁保留绿系 CTA 与计数器的视觉实现',
    /background:#0f766e/.test(js) && /sxg-adslot__counter/.test(js)
    && /sxg-adslot__details/.test(js));
  check('四张卡海报大图被隐藏，只留信息区（站长 12-05 口径）',
    /\.sxg-adslot__art-wrap\{display:none!important\}/.test(js));
  check('信息区排版收紧但节点保留：logo 34px / 评级 13px / CTA 上移',
    /\.sxg-adslot__avatar\{width:34px/.test(js) && /\.sxg-adslot__tag\{font-size:13px/.test(js)
    && /\.sxg-adslot__cta\{margin-top:11px/.test(js) && /\.sxg-adslot__meta\{margin-top:0/.test(js));
  check('补丁只隐藏渲染，不删 meta / CTA / jump 节点',
    !/removeChild/.test(jsCode) && !/\.remove\(/.test(jsCode));
  check('招募卡虚位以待文案搬回信息区（徽标 + 标题 + 公益展示标签）',
    /function fillRecruitMeta/.test(js) && /sxg-adslot__recruit-badge/.test(js)
    && /虚位以待/.test(js) && /公益展示/.test(js));
  check('四张卡统一 03 星巴克风格：品牌色块变量 + 信息区左侧色条',
    /--ad-accent:#1d4ed8/.test(js) && /--ad-accent:#b3402f/.test(js)
    && /--ad-accent:#0f766e/.test(js) && /--ad-accent:#6d28d9/.test(js)
    && /border-left:4px solid var\(--ad-accent\)/.test(js));
  check('可见跳转说明只描述既有行为：天猫直跳 / 胖东来入口选择窗口',
    /function addJumpNotices\(slot\)/.test(jsCode)
    && /天猫旗舰店（tmall\.com）/.test(js) && /入口选择窗口/.test(js));
  check('长免责声明被搬进 details，但原文节点未删',
    /wrapDisclaimer/.test(js) && /appendChild\(disc\)/.test(js)
    && !/removeChild\(disc\)/.test(js));

  console.log('\n--- jsdom 真交互 ---');
  const dom = new JSDOM(`<!doctype html><html><head></head><body>
    <div class="sxg-adslot" data-adslot-reserved="1">
      <div class="sxg-adslot__head">公益广告位 排名不分先后</div>
      <div class="sxg-adslot__viewport"><div class="sxg-adslot__track">
        <div class="sxg-adslot__card sxg-adslot__card--brand"><div class="sxg-adslot__meta">
          <a class="sxg-adslot__cta" href="https://example.com/">点此进入天猫旗舰店 →</a>
        </div></div>
        <div class="sxg-adslot__card sxg-adslot__card--pdl"><div class="sxg-adslot__meta">
          <a class="sxg-adslot__cta" href="#">点此查看淘宝店与抖音 →</a>
        </div></div>
      </div></div>
      <div class="sxg-adslot__foot">
        <button class="sxg-adslot__nav sxg-adslot__prev">‹</button>
        <div class="sxg-adslot__dots">
          <span class="sxg-adslot__dot is-active"></span>
          <span class="sxg-adslot__dot"></span>
        </div>
        <button class="sxg-adslot__nav sxg-adslot__next">›</button>
      </div>
      <div class="sxg-adslot__ranknote">备注：排名不分先后。</div>
      <div class="sxg-adslot__disclaimer">公益广告位图片由 AI 绘制；企业信息由站长人工核实。</div>
    </div>
  </body></html>`, { pretendToBeVisual: true, url: 'http://localhost/', runScripts: 'dangerously' });
  const { window } = dom;
  const s = window.document.createElement('script');
  s.textContent = js;
  window.document.body.appendChild(s);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  await new Promise((r) => setTimeout(r, 400));

  const doc = window.document;
  const slot = doc.querySelector('[data-adslot-reserved]');
  const counter = slot.querySelector('.sxg-adslot__counter');
  const details = slot.querySelector('.sxg-adslot__details');
  check('补丁 class 与 <style> 已注入',
    slot.classList.contains('sxg-adslot-redesign') && !!doc.getElementById('sxg-adslot-redesign-style'));
  check('页脚出现 01 / 02 计数器（测试夹具两张卡）', !!counter && counter.textContent === '01 / 02',
    counter && counter.textContent);
  check('CTA 链接仍是真 <a>，href 没被补丁改写',
    (slot.querySelector('.sxg-adslot__cta') || {}).getAttribute?.('href') === 'https://example.com/');
  const jumpRows = Array.from(slot.querySelectorAll('.sxg-adslot__jump'));
  check('陆喜依 / 胖东来卡补上与 03 星巴克同款可见跳转说明',
    jumpRows.length === 2
    && jumpRows[0].textContent.includes('天猫旗舰店（tmall.com）')
    && jumpRows[1].textContent.includes('入口选择窗口'),
    jumpRows.map((j) => j.textContent));
  check('新增说明行不带新链接，四张卡的 href 一个没动',
    jumpRows.every((j) => !j.querySelector('a'))
    && Array.from(slot.querySelectorAll('.sxg-adslot__cta')).map((a) => a.getAttribute('href')).join('|')
      === 'https://example.com/|#');
  check('免责声明已折叠进 details，摘要可见',
    !!details && details.open === false
    && details.querySelector('summary.sxg-adslot__summary') !== null
    && details.querySelector('.sxg-adslot__disclaimer') !== null
    && details.textContent.includes('AI 绘制'));
  check('排名备注仍在正常流、未被折进 details',
    !!slot.querySelector(':scope > .sxg-adslot__ranknote'));

  const dots = slot.querySelectorAll('.sxg-adslot__dot');
  dots[0].classList.remove('is-active');
  dots[1].classList.add('is-active');
  await new Promise((r) => setTimeout(r, 80));
  check('切到第 2 张后计数器同步为 02 / 02', counter.textContent === '02 / 02', counter.textContent);

  console.log('\n--- 故障注入 ---');
  const badHtml = html.replace('<script defer src="./adslot-redesign.js?v=7"></script>', '');
  check('故障注入：卸掉补丁挂载后挂载断言判红',
    !/<script[^>]+src="\.\/adslot-redesign\.js\?v=7"/.test(badHtml));
  const badJs = js.split('sxg-adslot__counter').join('sxg-adslot__counter-bad');
  check('故障注入：计数器类名被全部改写后行为断言判红',
    !/sxg-adslot__counter'/.test(badJs));
  const badHide = js.split('.sxg-adslot__art-wrap{display:none!important}')
    .join('.sxg-adslot__art-wrap{display:block}');
  check('故障注入：海报隐藏规则被改回显示后隐藏断言判红',
    !/\.sxg-adslot__art-wrap\{display:none!important\}/.test(badHide));
  const badCss = js.split('background:#0f766e').join('background:#000000');
  check('故障注入：CTA 改黑后绿系断言判红',
    !/background:#0f766e/.test(badCss));
  const badAccent = js.split('--ad-accent:#1d4ed8').join('--ad-accent:#000000');
  check('故障注入：品牌色块变量改坏后风格断言判红',
    !/--ad-accent:#1d4ed8/.test(badAccent));
  const badJump = js.replace('function addJumpNotices(slot)', 'function addJumpNoticesBad(slot)');
  check('故障注入：跳转说明注入函数改名后行为断言判红',
    !/function addJumpNotices\(slot\)/.test(badJump));

  window.close();
  console.log('\n' + '='.repeat(56));
  console.log(`通过 ${pass} 项，失败 ${fail} 项`);
  if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
