/* 本机专用：ua-guard 判定矩阵校验（v23 专项，未挂 CI） */
/* ua-guard 判定矩阵校验（v23 专项）
 * 用法：node ua-guard-matrix.cjs <ua-guard.js 路径>
 * 对每种 UA 断言 action 与跳转行为；同时支持 --fault 注入旧口径验证脚本真能判红。
 */
'use strict';
const fs = require('fs');
const vm = require('vm');

const file = process.argv[2];
if (!file) { console.error('用法: node ua-guard-matrix.cjs <ua-guard.js>'); process.exit(2); }
let code = fs.readFileSync(file, 'utf8');
if (process.argv.includes('--fault')) {
  // 故障注入：把 v23 的放行判定改回 v22 硬拦截，确认矩阵能判红
  const before = "if (isQQBrowser) action = onReportPage ? 'qq-report-page' : 'qq-report-redirect';";
  if (!code.includes(before)) { console.error('故障注入失败：找不到 v23 判定行'); process.exit(2); }
  code = code.replace(before, "if (isWeChat || isQQ) action = 'hard-block';\n    else " + before);
  console.log('[故障注入] 已把 v23 放行判定改回 v22 硬拦截');
}

function run(ua, opts) {
  opts = opts || {};
  const listeners = {};
  const stubEl = () => ({
    style: {}, textContent: '', id: '', className: '',
    setAttribute() {}, appendChild() {}, addEventListener() {},
    getBoundingClientRect() { return { height: 10 }; }
  });
  const rootEl = { setAttribute(k, v) { this[k] = v; }, getAttribute(k) { return this[k] || null; } };
  const doc = {
    documentElement: rootEl,
    head: { appendChild() {} },
    body: { firstChild: null, insertBefore() {}, appendChild() {} },
    createElement: stubEl,
    getElementById() { return null; },
    querySelector() { return null; },
    getElementsByTagName() { return []; },
    addEventListener(ev, fn) { listeners[ev] = fn; },
    readyState: 'complete',
    execCommand() { return true; }
  };
  const loc = {
    href: 'https://dujeongil-galaxy.github.io/shuangxiugou/',
    pathname: '/shuangxiugou/',
    search: opts.search || '',
    replaced: null,
    replace(to) { this.replaced = to; }
  };
  const sandbox = {
    navigator: {
      userAgent: ua,
      platform: opts.platform || '',
      vendor: opts.vendor || '',
      userAgentData: opts.uad
    },
    document: doc,
    location: loc,
    localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    setTimeout() {},
    URL,
    Promise,
    MutationObserver: function () { this.observe = function () {}; this.disconnect = function () {}; },
    console: { log() {}, warn() {}, error() {} }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  try { vm.runInContext(code, sandbox); } catch (e) { sandbox.__testError = String(e); }
  const diag = sandbox.__SXG_UA__ || {};
  return { action: diag.action, replaced: loc.replaced, blocked: !!(rootEl['data-sxg-ua-block']), error: sandbox.__testError };
}

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const WECHAT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.40(0x18002823) NetType/WIFI Language/zh_CN';
const WXWORK = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 wxwork/4.1.26';
const QQ_ANDROID = 'Mozilla/5.0 (Linux; Android 13; SM-S9180) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.0.0 Mobile Safari/537.36 MQQBrowser/6.2 TBS/046946 V1_AND_SQ_8.9.63_4182_YYB_D QQ/8.9.63.6410';
const QQ_TIM = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Safari/537.36 Tim/3.4.9';
const QQ_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/70.0.3538.25 Safari/537.36 Core/1.70.4028.400 QQBrowser/10.8.4373.400';
const QQ_BROWSER_M = 'Mozilla/5.0 (Linux; U; Android 13; zh-cn; SM-S9180 Build/TP1A) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.0.0 Mobile Safari/537.36 MQQBrowser/13.9 COVC/046946';
const QQ_BROWSER_PC = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/116.0.0.0 Safari/537.36 Core/1.94.0.400 QQBrowser/13.5.5231.400';
const BINGBOT = 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)';
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const UC = 'Mozilla/5.0 (Linux; U; Android 13; zh-CN) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/107.0.0.0 UCBrowser/13.4.0.1306 Mobile Safari/537.36';

const cases = [
  { name: '微信 → 放行', ua: WECHAT, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: '企业微信 → 放行', ua: WXWORK, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: '手机 QQ → 放行', ua: QQ_ANDROID, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: 'TIM → 放行', ua: QQ_TIM, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: '电脑 QQ → 放行', ua: QQ_DESKTOP, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: 'QQ 浏览器(手机) → 跳专题页', ua: QQ_BROWSER_M, expect: r => r.action === 'qq-report-redirect' && /qq-browser-report\.html/.test(r.replaced || '') },
  { name: 'QQ 浏览器(PC) → 跳专题页', ua: QQ_BROWSER_PC, expect: r => r.action === 'qq-report-redirect' && /qq-browser-report\.html/.test(r.replaced || '') },
  { name: 'Bingbot → 放行(SEO)', ua: BINGBOT, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: 'Googlebot → 放行(SEO)', ua: GOOGLEBOT, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: 'Chrome → 放行', ua: CHROME, expect: r => r.action === 'pass' && !r.blocked && !r.replaced },
  { name: 'UC → 提示条(不拦)', ua: UC, expect: r => r.action === 'notice' && !r.blocked && !r.replaced }
];

let fail = 0;
for (const c of cases) {
  const r = run(c.ua);
  const ok = !r.error && c.expect(r);
  if (!ok) fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + c.name + ' | action=' + r.action +
    ' | blocked=' + r.blocked + ' | replaced=' + (r.replaced || '-') + (r.error ? ' | ERR=' + r.error : ''));
}
console.log('\n' + (cases.length - fail) + '/' + cases.length + ' passed');
process.exit(fail ? 1 : 0);
