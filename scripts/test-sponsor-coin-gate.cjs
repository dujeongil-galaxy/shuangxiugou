/* ==========================================================================
   test-sponsor-coin-gate.cjs —— 打赏页「先选交易所，才出币种」行为测试

   2026-11-30 站长反馈：页面刚打开、什么都没点时，「选择币种」整栏就出现了。
   静态断言只能看源码，不能证明浏览器里真的隐藏，因此这里用 jsdom 真跑
   sponsor.html 的内联脚本，检查初始态、点击后展开态与换所后的重置态。
   挂 CI（pinyin job 已装 jsdom），回归时当场判红。
   ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'sponsor.html'), 'utf8');

let pass = 0;
let fail = 0;

function check(name, ok, detail) {
  if (ok) {
    pass += 1;
    console.log('  ok   ' + name);
  } else {
    fail += 1;
    console.log('  FAIL ' + name + (detail ? ' —— ' + detail : ''));
  }
}

const virtualConsole = new VirtualConsole();
virtualConsole.on('jsdomError', function (e) {
  console.log('  jsdomError: ' + (e && e.message ? e.message : String(e)));
});

const dom = new JSDOM(HTML, {
  runScripts: 'dangerously',
  url: 'http://localhost/sponsor.html',
  virtualConsole: virtualConsole,
});
const win = dom.window;
const doc = win.document;

const coinField = doc.getElementById('coinField');
const coinOpts = doc.getElementById('coinOpts');
const chainField = doc.getElementById('chainField');
const qrWrap = doc.getElementById('qrWrap');
const exOpts = doc.getElementById('exOpts');

function click(el) {
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
}

function enabledExchangeButton(namePart) {
  return Array.prototype.find.call(
    exOpts.querySelectorAll('button'),
    function (b) { return !b.disabled && b.textContent.includes(namePart); }
  );
}

console.log('sponsor.html 币种展开门禁：');

check('初始「选择币种」整栏存在且隐藏', !!coinField && coinField.style.display === 'none',
  coinField ? 'display=' + JSON.stringify(coinField.style.display) : 'coinField 不存在');
check('初始币种按钮数为 0（未点交易所不预置）', !!coinOpts && coinOpts.children.length === 0,
  coinOpts ? 'children=' + coinOpts.children.length : 'coinOpts 不存在');
check('初始「选择网络」隐藏', !!chainField && chainField.style.display === 'none');
check('初始二维码区隐藏', !!qrWrap && qrWrap.style.display === 'none');
const noteEl = doc.getElementById('note');
check('初始空提示条不显示黄底', noteEl.textContent.trim() === ''
  && win.getComputedStyle(noteEl).display === 'none',
  'note=' + JSON.stringify(noteEl.textContent) + ' display='
    + win.getComputedStyle(noteEl).display);

const binance = enabledExchangeButton('Binance');
check('币安交易所按钮可用', !!binance);
if (binance) {
  click(binance);

  check('点交易所后「选择币种」展开', coinField.style.display !== 'none',
    'display=' + JSON.stringify(coinField.style.display));
  check('点交易所后有币种按钮', coinOpts.children.length > 0,
    'children=' + coinOpts.children.length);
  check('点交易所后没有默认高亮币种',
    coinOpts.querySelectorAll('button[aria-pressed="true"]').length === 0);
}

const firstCoin = coinOpts.querySelector('button');
if (firstCoin) {
  click(firstCoin);
  check('点币种后没有默认高亮网络',
    chainField.style.display === 'none'
      || chainField.querySelectorAll('button[aria-pressed="true"]').length === 0);
}

const gate = enabledExchangeButton('Gate');
check('Gate 交易所按钮可用', !!gate);
if (gate) {
  click(gate);
  check('换交易所后币种仍可见但不默认高亮',
    coinField.style.display !== 'none'
      && coinOpts.querySelectorAll('button[aria-pressed="true"]').length === 0);
  check('换交易所后网络回到未展开/未选中',
    chainField.style.display === 'none'
      || chainField.querySelectorAll('button[aria-pressed="true"]').length === 0);
}

const pending = Array.prototype.filter.call(
  exOpts.querySelectorAll('button'),
  function (b) { return b.disabled; }
);
check('未配置 UID 的交易所仍置灰', pending.length >= 2, 'disabled=' + pending.length);

console.log('  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
