// 蚂蚁阿福推广位行为测试（2026-12-04）。
// 钉死站长本轮四条口径：
//   ① 桌面 ≥1440px 广告在左侧、右侧留给悬浮按钮列；
//   ② 手机继续吸底并发布 --sxg-bar-h，悬浮球/菜单自动上移；
//   ③ 点击广告只弹二层菜单（体脂秤 / 10 元红包），不跳转、不开新窗；
//   ④ 三项活动文案按站长原话进详情，红包口令是 10元红包。
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, detail) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else {
    fail++; fails.push(label);
    console.log('  ✗', label, detail !== undefined ? JSON.stringify(detail) : '');
    if (process.env.CI) console.log(`::error::[蚂蚁阿福测试] ${label}${detail !== undefined ? ' — ' + JSON.stringify(detail) : ''}`);
  }
};

console.log('=== 蚂蚁阿福广告位验证（左侧 / 吸底 / 弹窗菜单）===\n');

const js = read('liangpei-ad.js');
const jsCode = js.replace(/\/\*[\s\S]*?\*\//g, '');
const css = read('liangpei-ad.css');
const html = read('index.html');

// ---------- 1. 静态口径 ----------
console.log('--- 静态口径 ---');
const wideBlock = (css.match(/@media\s*\(min-width:\s*1440px\)\s*\{([\s\S]*?)\n\}/) || ['', ''])[1];
check('≥1440px 广告定位在左侧（left:16px / right:auto）',
  /\.lp-ad\s*\{[^}]*left:\s*16px/.test(wideBlock)
  && /\.lp-ad\s*\{[^}]*right:\s*auto/.test(wideBlock));
check('≥1440px 不再写 right:16px（旧右侧广告回潮）',
  !/\.lp-ad\s*\{[^}]*right:\s*16px/.test(wideBlock));
// 2026-12-18 重构：原 `getBoundingClientRect().bottom` + `aside.style.top = Math.max(0,Math.round(bottom))+'px'`
// 改为先取 rect 再读 `rect.bottom`、经 setTop() 写 `Math.max(0, Math.round(docBottom))`（文档坐标换算，
// 跨滚动位置恒定）。断言按语义校验「读政策条 rect.bottom → 钳制非负取整 → 写 top」，兼容两种写法，
// 不再钉死字面变量，避免代码合法重构后测试假红（本条曾让 CI 连续 30 次判红）。
check('≥1440px 卡片顶边对齐政策条底边（动态读 rect.bottom，非写死 top）',
  /top:\s*var\(--sxg-afu-top,\s*161px\)/.test(wideBlock)
  && /getElementById\('sxg-policy-notice'\)/.test(jsCode)
  && /getBoundingClientRect\(\)/.test(jsCode)
  && /\.bottom/.test(jsCode)
  && /Math\.max\(0,\s*Math\.round\([a-zA-Z]+\)\)/.test(jsCode)
  && /\.style\.top\s*=/.test(jsCode));
check('故障注入：写回 top:148px 后对齐断言判红',
  !/top:\s*var\(--sxg-afu-top,\s*161px\)/.test(wideBlock.replace('top: var(--sxg-afu-top, 161px)', 'top: 148px')));
check('窄屏广告仍吸底并发布 --sxg-bar-h',
  /@media\s*\(max-width:\s*1439px\)[\s\S]*?\.lp-ad\s*\{[^}]*bottom:\s*0/.test(css)
  && /setProperty\('--sxg-bar-h', h \+ 'px'\)/.test(js));
check('桌面 / 隐藏态 --sxg-bar-h 写 0',
  /var h = \(wide \|\| aside\.classList\.contains\('is-hidden'\)\) \? 0 : aside\.offsetHeight;/.test(js));
const htmlNoCmt = html.replace(/<!--[\s\S]*?-->/g, '');
// 本意：首页活跃挂载的 CSS/JS 必须是同一个（最新）缓存号，且不是被注释掉的旧版（v18/v17）。
// 原断言写死 CSS v25 / JS v23，但 12-18 对齐重构后 JS 已 bump 到 v25，测试没同步 → CI 长期假红。
// 改为提取两个活跃版本号，要求一致且 ≥25，避免下次 bump 再假红，同时仍能拦住「挂旧版/两版不一致」。
const cssVer = (htmlNoCmt.match(/<link[^>]*liangpei-ad\.css\?v=(\d+)[^>]*>/) || [])[1];
const jsVer = (htmlNoCmt.match(/<script[^>]*liangpei-ad\.js\?v=(\d+)[^>]*>/) || [])[1];
check('首页活跃挂载的是同一新版本（CSS/JS 版本号一致且 ≥25）',
  !!cssVer && cssVer === jsVer && Number(cssVer) >= 25,
  { cssVer, jsVer });
const ctaBase = (css.match(/\.lp-ad__cta\s*\{([\s\S]*?)\}/) || ['', ''])[1];
const ctaBar = ((css.match(/@media\s*\(max-width:\s*1439px\)\s*\{([\s\S]*?)\n\}/) || ['', ''])[1]
  .match(/\.lp-ad__cta\s*\{([\s\S]*?)\}/) || ['', ''])[1];
const ctaCentered = (s) => /width:\s*fit-content/.test(s)
  && /margin-left:\s*auto/.test(s) && /margin-right:\s*auto/.test(s);
check('桌面卡「查看福利」按钮居中（左右 auto），手机吸底条还原为右对齐',
  /title:\s*'1 分钱领<br>体脂秤'/.test(js) && !/title:[^\n]*10 元红包/.test(js)
  && ctaCentered(ctaBase)
  && /width:\s*auto/.test(ctaBar) && /margin-left:\s*0/.test(ctaBar) && /margin-right:\s*0/.test(ctaBar),
  { title: (js.match(/title:\s*'[^']+'/) || [''])[0], ctaBase: ctaBase.slice(0, 120) });
check('故障注入：把桌面按钮 margin-left 改回 0 后居中断言判红',
  !ctaCentered(ctaBase.replace('margin-left: auto', 'margin-left: 0')));

// 手机 B 版对比开关：默认 A 版不受影响，只有 ?afuAd=2 才加载覆盖样式。
const v2Css = fs.existsSync(path.join(ROOT, 'liangpei-ad-v2.css'))
  ? read('liangpei-ad-v2.css') : '';
check('手机 B 版样式存在且只覆盖窄屏（不碰桌面左侧卡片）',
  /@media\s*\(max-width:\s*640px\)/.test(v2Css)
  && !/@media\s*\(min-width:\s*1440px\)/.test(v2Css));
check('B 版是渐变胶囊卡 + 底部抽屉弹窗',
  /html\.sxg-afu-ad-v2 \.lp-ad\s*\{[^}]*linear-gradient/.test(v2Css)
  && /html\.sxg-afu-ad-v2 \.lp-modal__card\s*\{[^}]*border-radius:\s*20px 20px 0 0/.test(v2Css));
check('B 版只由 ?afuAd=2 开关加载，默认不生效',
  /afuAd=2/.test(htmlNoCmt)
  && /classList\.add\('sxg-afu-ad-v2'\)/.test(htmlNoCmt)
  && /liangpei-ad-v2\.css\?v=2/.test(htmlNoCmt));
check('B 版不改变公告文案与点击逻辑（仍只弹菜单）',
  !/location\.href|window\.open/.test(v2Css)
  && /content: '1分钱领体脂秤 · 10元红包'/.test(v2Css));
check('B 版底栏避开公益广告位隐藏区间（z≥9996 + visibility 兜底）',
  /html\.sxg-afu-ad-v2 \.lp-ad\s*\{[^}]*z-index:\s*9996/.test(v2Css)
  && /html\.sxg-afu-ad-v2 \.lp-ad\s*\{[^}]*visibility:\s*visible\s*!important/.test(v2Css));

const requiredScale = [
  '打开蚂蚁阿福 APP，点击底部【健康】频道',
  '点击左上角“三横”图标',
  '淘宝 APP 蚂蚁阿福旗舰店 即可 30.01 元 下单体脂秤（需支付 9.9 元邮费）',
  '可获 30 元 支付宝红包',
  '不在活动邀约范围内'
];
for (const line of requiredScale) {
  check(`体脂秤原文保留：${line.slice(0, 18)}…`, js.includes(line));
}
check('红包详情写明对 AI 发送 10元红包 并点「去领取」',
  js.includes('直接对 AI 发送 <b>10元红包</b>')
  && js.includes('点「去领取」'));
const requiredCheckin = [
  '连续21天打卡解锁',
  '坚持打卡挑战，解锁5元红包奖励',
  '每日打卡：每日完成其中1项，即可完成当时打卡',
  '1.饮食拍照 2.称体重 3.步行6000步',
  '（连续21天期间，最多允许请假、缺勤2天）',
  '用阿福相机或相册上传饮食图片，并完成AI分析',
  '若你使用重复的图片打卡，将会打卡失败',
  '使用阿福联名/小米/华为体脂秤同步体重数据',
  '需打开相应运动健康APP查看体重数据再同步至阿福APP',
  '使用手机或者其他智能设备同步步数数据并超过6000步',
  '预计于2小时内更新'
];
for (const line of requiredCheckin) {
  check(`21天打卡原文保留：${line.slice(0, 18)}…`, js.includes(line));
}
check('红包口令就是 10元红包，JS / CSS 均无花括号变体',
  !/\{10元红包\}/.test(js) && !/\{10元红包\}/.test(v2Css));
check('生效代码不含旧良配 / 喜茶活动口径（历史注释不算）',
  !/注册即送|喜茶 20 元|小程序:\/\/良配/.test(jsCode));
check('点击广告没有任何导航 / 新窗代码',
  !/window\.open\(|location\.href\s*=|\.href\s*=\s*CONFIG\./.test(js));

// ---------- 2. jsdom 真交互 ----------
console.log('\n--- 弹窗菜单交互 ---');
const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
  pretendToBeVisual: true, url: 'http://localhost/', runScripts: 'dangerously'
});
const { window } = dom;
window.matchMedia = function () {
  return { matches: false, addEventListener: function () {}, addListener: function () {} };
};
window.document.execCommand = function () { return true; };
const doc = window.document;
const scriptEl = doc.createElement('script');
scriptEl.textContent = js;
doc.body.appendChild(scriptEl);
// jsdom 里 readyState 可能仍是 loading；脚本走的是 DOMContentLoaded 分支，
// 这里补发一次事件（若脚本已立即 init，则这次事件无人监听，无害）。
doc.dispatchEvent(new window.Event('DOMContentLoaded'));

const aside = doc.querySelector('.lp-ad');
const cta = doc.querySelector('.lp-ad__cta');
check('广告 DOM 已渲染', !!aside && !!cta);
check('CTA 是 button 且无 href（点击不会跳走）',
  cta && cta.tagName === 'BUTTON' && !cta.hasAttribute('href'));
check('菜单弹窗初始不存在（首次点击才建）', !doc.querySelector('.lp-modal'));

cta.click();
const modal = doc.querySelector('.lp-modal');
check('点击广告后弹出菜单', !!modal && modal.classList.contains('is-show'));
const menu = modal && modal.querySelector('.lp-modal__menu');
const detail = modal && modal.querySelector('.lp-modal__detail');
check('默认显示菜单、隐藏详情',
  !!menu && !menu.hidden && !!detail && detail.hidden);

const options = modal ? Array.from(modal.querySelectorAll('.lp-modal__option')) : [];
check('菜单恰好三项：体脂秤 + 10 元红包 + 21天打卡',
  options.length === 3
  && options[0].getAttribute('data-activity') === 'scale'
  && options[1].getAttribute('data-activity') === 'redpacket'
  && options[2].getAttribute('data-activity') === 'checkin');

options[0].click();
check('选体脂秤 → 详情显示完整参与方式',
  menu.hidden && !detail.hidden
  && detail.querySelector('.lp-modal__detail-body').textContent.includes('方式一')
  && detail.querySelector('.lp-modal__detail-body').textContent.includes('方式二')
  && !!detail.querySelector('.lp-modal__caution'));

modal.querySelector('.lp-modal__back').click();
check('返回菜单可用', !menu.hidden && detail.hidden);

options[1].click();
check('选 10 元红包 → 显示口令和复制按钮',
  menu.hidden && !detail.hidden
  && detail.querySelector('.lp-modal__code').textContent === '10元红包'
  && !!detail.querySelector('.lp-modal__copy'));
detail.querySelector('.lp-modal__copy').click();

modal.querySelector('.lp-modal__back').click();
options[2].click();
const checkinBody = detail.querySelector('.lp-modal__detail-body').textContent;
check('选 21天打卡 → 详情含活动规则、三项打卡攻略与延迟说明',
  menu.hidden && !detail.hidden
  && checkinBody.includes('每日打卡：每日完成其中1项，即可完成当时打卡')
  && checkinBody.includes('1.饮食拍照 2.称体重 3.步行6000步')
  && checkinBody.includes('（连续21天期间，最多允许请假、缺勤2天）')
  && checkinBody.includes('用阿福相机或相册上传饮食图片，并完成AI分析')
  && checkinBody.includes('若你使用重复的图片打卡，将会打卡失败')
  && checkinBody.includes('使用阿福联名/小米/华为体脂秤同步体重数据')
  && checkinBody.includes('使用手机或者其他智能设备同步步数数据并超过6000步')
  && checkinBody.includes('预计于2小时内更新')
  && detail.querySelector('.lp-modal__caution').textContent.includes('最多允许请假、缺勤2天'));

window.document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
check('Esc 可关闭，且下次打开回到菜单',
  !modal.classList.contains('is-show') && !menu.hidden && detail.hidden);

const before = doc.location.href;
cta.click();
check('再次点击仍是弹菜单，页面 URL 不变',
  doc.querySelector('.lp-modal').classList.contains('is-show') && doc.location.href === before);

// 外部脚本直接摘 is-show 关窗时，下次打开也必须回到菜单（真浏览器复核抓到的坑）
const opts2 = modal.querySelectorAll('.lp-modal__option');
opts2[1].click();
modal.classList.remove('is-show');
cta.click();
check('绕过关闭按钮后再次打开仍回菜单，不粘上次详情',
  !menu.hidden && detail.hidden);

// ---------- 3. 故障注入 ----------
console.log('\n--- 故障注入 ---');
const badCss = css.replace('left: 16px;\n    right: auto;', 'right: 16px;\n    left: auto;');
check('故障注入：改回右侧后左侧断言判红',
  !/\.lp-ad\s*\{[^}]*left:\s*16px/.test((badCss.match(/@media\s*\(min-width:\s*1440px\)\s*\{([\s\S]*?)\n\}/) || ['', ''])[1]));
const badJs = js.replace('cta.addEventListener(\'click\', function (e) {', 'cta.addEventListener(\'click\', function (e) {/*disabled*/');
check('故障注入：CTA 点击逻辑改写后交互断言判红',
  !/cta\.addEventListener\('click', function \(e\) \{\s*e\.preventDefault\(\);/.test(badJs));
const badPhrase = js.replace("copyPhrase: '10元红包'", "copyPhrase: '{10元红包}'");
check('故障注入：口令改回 {10元红包} 后明文断言判红',
  /\{10元红包\}/.test(badPhrase) && !badPhrase.includes("copyPhrase: '10元红包'"));
const badCheckin = js.split('连续21天打卡解锁').join('21天签到领奖');
check('故障注入：21天打卡标题被改写后原文断言判红',
  badCheckin !== js && !badCheckin.includes('连续21天打卡解锁'));
const badV2Html = htmlNoCmt.replace('/[?&]afuAd=2(?:&|$)/.test(window.location.search)', 'false');
check('故障注入：B 版开关被改成 false 后开关断言判红',
  badV2Html !== htmlNoCmt && !/afuAd=2/.test(badV2Html));
const badV2Css = v2Css.replace('z-index: 9996;', 'z-index: 9990;');
check('故障注入：B 版 z 退回 9990 后避让断言判红',
  badV2Css !== v2Css
  && !/html\.sxg-afu-ad-v2 \.lp-ad\s*\{[^}]*z-index:\s*9996/.test(badV2Css));

console.log('\n' + '='.repeat(56));
console.log(`通过 ${pass} 项，失败 ${fail} 项`);
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);
