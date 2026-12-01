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
check('初始邀请区隐藏', !doc.getElementById('inviteBox').classList.contains('show'));
const noteEl = doc.getElementById('note');
check('初始空提示条不显示黄底', noteEl.textContent.trim() === ''
  && win.getComputedStyle(noteEl).display === 'none',
  'note=' + JSON.stringify(noteEl.textContent) + ' display='
    + win.getComputedStyle(noteEl).display);

// 底部全局推广（2026-12-01 恢复）：与交易所选择无关，任何态都可见
const ferryPromo = doc.getElementById('ferryPromo');
const ferryBtn = doc.getElementById('ferryBtn');
const ferryCode = doc.getElementById('ferryCode');
const actionsBox = doc.querySelector('.actions');
const promoVisible = function () {
  return !!ferryPromo
    && !ferryPromo.classList.contains('hidden')
    && win.getComputedStyle(ferryPromo).display !== 'none'
    && !ferryPromo.hidden;
};
check('底部 Ferry 推广存在且初始态可见（全局，不依赖交易所）', promoVisible(),
  'ferryPromo=' + (ferryPromo ? ferryPromo.outerHTML.slice(0, 120) : '缺失'));
check('推广块排在行动区之后（页面底部）',
  !!actionsBox && !!ferryPromo
    && (actionsBox.compareDocumentPosition(ferryPromo)
        & win.Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
check('推广链接带 invite=Q84H38 参数', !!ferryBtn
  && /ferrychatai\.cn\/login\?invite=Q84H38/.test(ferryBtn.href),
  'href=' + (ferryBtn ? ferryBtn.href : '缺失'));
check('邀请码可点击复制（id/role/文案在位）', !!ferryCode
  && ferryCode.textContent.trim() === 'Q84H38'
  && ferryCode.getAttribute('role') === 'button',
  'code=' + (ferryCode ? ferryCode.textContent : '缺失'));
const guideLink = doc.getElementById('ferryGuideLink');
const guideBox = doc.getElementById('ferryGuide');
check('推荐链接下方有免 Token 教程入口且指向独立 HTML', !!guideLink
  && /ofm-free-token-guide\.html/.test(guideLink.getAttribute('href') || '')
  && !!guideBox && /免 Token/.test(guideBox.textContent || ''),
  'href=' + (guideLink ? guideLink.getAttribute('href') : '缺失')
    + ' text=' + (guideBox ? guideBox.textContent.trim() : '缺失'));
check('教程入口在推荐按钮之后（换行排在下方）', !!guideLink && !!ferryBtn
  && (ferryBtn.compareDocumentPosition(guideLink)
      & win.Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
  '入口未排在按钮下方');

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
  check('点币安后底部推广仍可见（不随交易所切换消失）', promoVisible());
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

// 2026-12-01 站长补回币安邀请链接：真跑点击，确认币安链接正确、Gate 原链接/文案
// 分毫未动，且切到无 invite 的交易所邀请区隐藏，避免两家串台。
console.log('交易所邀请链接（币安补回 / Gate 原样保留）：');
const INVITE_BINANCE = 'https://www.bsmkweb.net/activity/referral-entry/CPA?ref=CPA_00WQW5NJYV';
const INVITE_GATE = 'https://www.gate.com/zh/referral/registry?ref=VVBAVQONUG';
const inviteBox = doc.getElementById('inviteBox');
const inviteBtn = doc.getElementById('inviteBtn');
const inviteLead = doc.getElementById('inviteLead');
const inviteNote = doc.getElementById('inviteNote');
const inviteRebate = doc.getElementById('inviteRebate');

function inviteState() {
  return {
    show: inviteBox.classList.contains('show'),
    href: inviteBtn.getAttribute('href'),
    lead: inviteLead.textContent,
    note: inviteNote.textContent,
    noteDisplay: inviteNote.style.display,
    rebate: inviteRebate.textContent,
  };
}

const binanceInv = enabledExchangeButton('Binance');
if (binanceInv) {
  click(binanceInv);
  const st = inviteState();
  check('点币安显示邀请区', st.show);
  check('币安邀请链接正确', st.href === INVITE_BINANCE, 'href=' + st.href);
  check('币安邀请文案不串成 Gate', /币安/.test(st.lead) && !/Gate/.test(st.lead), 'lead=' + st.lead);
  check('币安邀请文案用官方公告语',
    /币安——比特币、以太坊以及竞争币等加密货币的交易平台/.test(st.lead), 'lead=' + st.lead);
  check('币安公示本站 UID', /1079340403/.test(st.note) && st.noteDisplay !== 'none', 'note=' + st.note);
  check('币安备注换行写老用户 UID 转账 0 手续费',
    /已经是币安用户？使用UID转账0手续费！/.test(inviteNote.innerHTML)
      && /<br\s*\/?>/.test(inviteNote.innerHTML), 'noteHTML=' + inviteNote.innerHTML);
  check('币安备注用灰色小字', (() => {
    var sub = inviteNote.querySelector('.invite-note-sub');
    if (!sub || !/已经是币安用户/.test(sub.textContent)) return false;
    // jsdom 不把 <style> 的完整层叠算进 getComputedStyle，改钉源码里的类样式规则：
    // 类必须存在、灰色 #9ca3af、字号 ≤11.5px，且只套在次级备注节点上。
    var rule = (HTML.match(/\.invite-note-sub\s*\{[^}]*\}/) || [''])[0];
    return /color:\s*#9ca3af/.test(rule)
      && parseFloat((rule.match(/font-size:\s*([\d.]+)px/) || [0, 99])[1]) <= 11.5
      && doc.querySelectorAll('.invite-note-sub').length === 1;
  })(), 'noteHTML=' + inviteNote.innerHTML);
  check('币安 UID 备注不串成 Gate 的', !/34868411/.test(st.note) && !/用下方 UID/.test(st.note), 'note=' + st.note);
  check('币安不显示 Gate 返佣明细', st.rebate === '', 'rebate=' + JSON.stringify(st.rebate));
}

const gateInv = enabledExchangeButton('Gate');
if (gateInv) {
  click(gateInv);
  const st = inviteState();
  check('点 Gate 邀请链接仍是原链接（没被挤掉）', st.href === INVITE_GATE, 'href=' + st.href);
  check('Gate 邀请文案保持原文', /注册 Gate/.test(st.lead) && /手续费返现/.test(st.lead),
    'lead=' + st.lead);
  check('Gate 仍显示 UID 34868411 与 0 手续费',
    /34868411/.test(st.note) && /0 手续费/.test(st.note), 'note=' + JSON.stringify(st.note));
  check('Gate 返佣明细仍在', /Alpha/.test(st.rebate) && /20%/.test(st.rebate),
    'rebate=' + JSON.stringify(st.rebate));
}

const wemixInv = enabledExchangeButton('WEMIX PLAY');
if (wemixInv) {
  click(wemixInv);
  check('无邀请链接的交易所隐藏邀请区', !inviteState().show);
  check('无邀请链接时底部推广仍可见（全局常驻）', promoVisible());
}

console.log('  ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail === 0 ? 0 : 1);
