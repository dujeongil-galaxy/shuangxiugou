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

// 2026-11-30 站长新增：币安 BNB(BSC) / TRX(TRC20) / POL(Polygon POS)，
// 以及 WEMIX 网络改名 WEMIX 3.0。真跑三级菜单与地址高亮，别只信静态源码。
const chainOpts = doc.getElementById('chainOpts');
const EVM_ADDR = '0xdabb6d3dc4c6a7d0bc38201ae68fa78bb7f4c0f3';
const TRX_ADDR = 'TPWGE1aaSEzKZktAUE8aAtwQYPv6fcH4er';

function buttonIn(box, text) {
  if (!box) return null;
  return Array.prototype.find.call(box.querySelectorAll('button'), function (b) {
    return b.textContent.trim() === text;
  });
}
function namesIn(box) {
  return Array.prototype.map.call(box.querySelectorAll('button'), function (b) {
    return b.textContent.trim();
  });
}
function chooseCoinChain(coin, chain) {
  const cb = buttonIn(coinOpts, coin);
  if (!cb) return false;
  click(cb);
  const nb = buttonIn(chainOpts, chain);
  if (!nb) return false;
  click(nb);
  return true;
}
function addrState() {
  const code = doc.getElementById('addr');
  const hls = code.querySelectorAll('span.hl');
  return {
    text: code.textContent,
    hls: Array.prototype.map.call(hls, function (s) { return s.textContent; }),
    display: code.parentNode.style.display,
  };
}
function checkCoinChainCoin(coin, chain, addr) {
  const ok = chooseCoinChain(coin, chain);
  check(coin + ' → ' + chain + ' 三级菜单可选', ok, 'coinOpts=' + namesIn(coinOpts).join('/')
    + ' chainOpts=' + namesIn(chainOpts).join('/'));
  if (!ok) return;
  const st = addrState();
  check(coin + ' → ' + chain + ' 收款地址正确', st.text === addr && st.display !== 'none',
    'text=' + JSON.stringify(st.text) + ' display=' + JSON.stringify(st.display));
  check(coin + ' → ' + chain + ' 地址首尾 6 字符标蓝（前6后6）',
    st.hls.length === 2 && st.hls[0] === addr.slice(0, 6) && st.hls[1] === addr.slice(-6),
    'hls=' + JSON.stringify(st.hls));
}

console.log('币安新增币种与 WEMIX 网络改名：');
const binance2 = enabledExchangeButton('Binance');
check('币安交易所按钮仍可用', !!binance2);
if (binance2) {
  click(binance2);
  const names = namesIn(coinOpts);
  check('币安币种列表含 BNB / TRX / POL',
    names.indexOf('BNB') !== -1 && names.indexOf('TRX') !== -1 && names.indexOf('POL') !== -1,
    'coins=' + names.join('/'));
  checkCoinChainCoin('BNB', 'BSC', EVM_ADDR);
  checkCoinChainCoin('TRX', 'TRC20', TRX_ADDR);
  checkCoinChainCoin('POL', 'Polygon POS', EVM_ADDR);
}

const wemixEx = enabledExchangeButton('WEMIX PLAY');
check('WEMIX PLAY 交易所按钮可用', !!wemixEx);
if (wemixEx) {
  click(wemixEx);
  const wCoin = buttonIn(coinOpts, 'WEMIX');
  check('WEMIX 交易所下有 WEMIX 币种', !!wCoin, 'coins=' + namesIn(coinOpts).join('/'));
  if (wCoin) {
    click(wCoin);
    const wNets = namesIn(chainOpts);
    check('WEMIX 网络名为 WEMIX 3.0（旧 WEMIX 不再出现）',
      wNets.indexOf('WEMIX 3.0') !== -1 && wNets.indexOf('WEMIX') === -1,
      'nets=' + wNets.join('/'));
  }
}

const gate2 = enabledExchangeButton('Gate');
if (gate2) {
  click(gate2);
  const names = namesIn(coinOpts);
  check('BNB / TRX / POL 为币安专属，不串到其它交易所',
    names.indexOf('BNB') === -1 && names.indexOf('TRX') === -1 && names.indexOf('POL') === -1,
    'Gate coins=' + names.join('/'));
}

console.log('  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
