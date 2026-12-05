// 【本机专用 · 不挂 CI】蚂蚁阿福广告位真渲染验收（2026-12-04）
// 桌面：左侧卡片 + 点 CTA 弹二层菜单；手机：吸底条 + 悬浮球/菜单不重叠。
// 截图落 D:/WorkBuddy-Cache/shots/（见 _cache-dir.cjs）。
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8743;
const DBG_PORT = 9243;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = `http://127.0.0.1:${HTTP_PORT}/`;
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.enc': 'application/octet-stream' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const fp = path.join(ROOT, p);
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    res.writeHead(404); return res.end('nf');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'text/plain' });
  fs.createReadStream(fp).pipe(res);
});

function wsConnect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => resolve(ws));
    ws.addEventListener('error', () => reject(new Error('ws connect error ' + url)));
  });
}
let msgId = 0;
function cdp(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const handler = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id === id) {
        ws.removeEventListener('message', handler);
        if (m.error) console.error('CDP_ERR', method, JSON.stringify(m.error));
        resolve(m);
      }
    };
    ws.addEventListener('message', handler);
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { reject(e); }
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const evalExpr = (ws, expr) => cdp(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true })
  .then(r => r.result && r.result.result ? r.result.result.value : null);
async function shot(ws, name, w, h) {
  const r = await cdp(ws, 'Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false,
    clip: { x: 0, y: 0, width: w, height: h, scale: 1 }
  });
  if (r.result && r.result.data) {
    const out = cacheDir(name);
    fs.writeFileSync(out, Buffer.from(r.result.data, 'base64'));
    console.log('SHOT=' + out);
  }
}

(async () => {
  await new Promise((r) => server.listen(HTTP_PORT, r));
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${DBG_PORT}`,
    '--user-data-dir=' + path.join(cacheRoot(), 'edge-profiles/ant-afu-ad'),
    '--no-proxy-server', '--disable-gpu', 'about:blank'
  ], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await new Promise((res, rej) => {
        http.get(`http://127.0.0.1:${DBG_PORT}/json/list`, (r) => {
          let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d)));
        }).on('error', rej);
      }); break;
    } catch (e) { await sleep(500); }
  }
  const pageTarget = (targets || []).find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pageTarget) throw new Error('NO PAGE TARGET');
  const ws = await wsConnect(pageTarget.webSocketDebuggerUrl);
  const errors = [];
  ws.addEventListener('message', (ev) => {
    try { const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails));
    } catch (e) {}
  });
  await cdp(ws, 'Page.enable');
  await cdp(ws, 'Runtime.enable');
  await cdp(ws, 'Page.navigate', { url: URL });
  await sleep(1800);
  await evalExpr(ws, `var s=document.createElement('style');s.textContent='.dyp{display:none!important}';document.head.appendChild(s);`);

  // ---------- 桌面 1440：左侧卡片 + 弹窗菜单 ----------
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 900, deviceScaleFactor: 1, mobile: false,
    screenWidth: 1440, screenHeight: 900
  });
  await sleep(1000);
  const desk = await evalExpr(ws, `(function(){
    var a=document.querySelector('.lp-ad');
    if(!a) return {present:false};
    var img=a.querySelector('.lp-ad__logo__img');
    var r=a.getBoundingClientRect();
    return {present:true, hidden:a.classList.contains('is-hidden'),
      rect:{x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height)},
      title:(a.querySelector('.lp-ad__title')||{}).innerText,
      cta:(a.querySelector('.lp-ad__cta')||{}).textContent,
      ctaTag:(a.querySelector('.lp-ad__cta')||{}).tagName,
      logoNatural:img?[img.naturalWidth,img.naturalHeight]:null,
      barVar:getComputedStyle(document.documentElement).getPropertyValue('--sxg-bar-h').trim()};
  })()`);
  console.log('DESKTOP_AD=' + JSON.stringify(desk));
  await shot(ws, 'shots/ant-afu-desktop.png', 1440, 900);

  await evalExpr(ws, `document.querySelector('.lp-ad__cta').click()`);
  await sleep(250);
  const menu = await evalExpr(ws, `(function(){
    var m=document.querySelector('.lp-modal');
    var opts=m?Array.from(m.querySelectorAll('.lp-modal__option')).map(function(o){return o.innerText.replace(/\\s+/g,' ')}) : [];
    return {show:!!m && m.classList.contains('is-show'), options:opts};
  })()`);
  console.log('DESKTOP_MENU=' + JSON.stringify(menu));
  await shot(ws, 'shots/ant-afu-desktop-menu.png', 1440, 900);

  // 选中体脂秤详情，确认全文渲染
  await evalExpr(ws, `document.querySelector('.lp-modal__option[data-activity="scale"]').click()`);
  await sleep(150);
  const detail = await evalExpr(ws, `(function(){
    var d=document.querySelector('.lp-modal__detail');
    return {shown:!!d && !d.hidden, text:d?d.innerText.replace(/\\s+/g,' ').slice(0,220):null};
  })()`);
  console.log('SCALE_DETAIL=' + JSON.stringify(detail));

  // 第三项：连续21天打卡解锁（站长 2026-12-05 新增）
  await evalExpr(ws, `document.querySelector('.lp-modal__back').click()`);
  await evalExpr(ws, `document.querySelector('.lp-modal__option[data-activity="checkin"]').click()`);
  await sleep(200);
  const checkinDetail = await evalExpr(ws, `(function(){
    var d=document.querySelector('.lp-modal__detail');
    var t=d?d.innerText.replace(/\\s+/g,' '):'';
    return {shown:!!d && !d.hidden, hasRule:t.indexOf('每日打卡：每日完成其中1项')>=0,
      hasHint:t.indexOf('最多允许请假、缺勤2天')>=0, text:t.slice(0,260)};
  })()`);
  console.log('CHECKIN_DETAIL=' + JSON.stringify(checkinDetail));
  await shot(ws, 'shots/ant-afu-desktop-checkin.png', 1440, 900);

  // ---------- 手机 390：吸底条 + 悬浮球 / 菜单避让 ----------
  await evalExpr(ws, `var m=document.querySelector('.lp-modal');if(m)m.classList.remove('is-show')`);
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
    screenWidth: 390, screenHeight: 844
  });
  await sleep(1400);
  const mobile = await evalExpr(ws, `(function(){
    var a=document.querySelector('.lp-ad');
    var ball=document.getElementById('sxg-fab-ball');
    var bot=document.getElementById('sxg-fab-bottom-proxy');
    var top=document.getElementById('sxg-fab-top-proxy');
    var bar=parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sxg-bar-h'))||0;
    function rb(n){if(!n)return null;var r=n.getBoundingClientRect();
      return {x:Math.round(r.x),y:Math.round(r.y),bottom:Math.round(r.bottom),w:Math.round(r.width),h:Math.round(r.height)};}
    return {ad:rb(a), ball:rb(ball), bottomProxy:rb(bot), topProxy:rb(top), barVar:bar,
      viewport:window.innerHeight, adBottomGap:a?Math.round(window.innerHeight-a.getBoundingClientRect().bottom):null};
  })()`);
  console.log('MOBILE_GEOMETRY=' + JSON.stringify(mobile));
  await shot(ws, 'shots/ant-afu-mobile.png', 390, 844);

  await evalExpr(ws, `document.getElementById('sxg-fab-ball').click()`);
  await sleep(350);
  const menuGeom = await evalExpr(ws, `(function(){
    var dock=document.getElementById('sxg-fab-dock');
    var ball=document.getElementById('sxg-fab-ball');
    function rb(n){if(!n)return null;var r=n.getBoundingClientRect();
      return {bottom:Math.round(r.bottom),top:Math.round(r.top),h:Math.round(r.height)};}
    return {open:document.documentElement.getAttribute('data-sxg-fab-ball'),
      dock:rb(dock), ball:rb(ball),
      gapToBall: dock&&ball ? Math.round(ball.getBoundingClientRect().top-dock.getBoundingClientRect().bottom) : null};
  })()`);
  console.log('MOBILE_MENU_GEOMETRY=' + JSON.stringify(menuGeom));
  await shot(ws, 'shots/ant-afu-mobile-menu.png', 390, 844);

  // 收起悬浮球菜单，再点广告 CTA：弹窗必须盖在吸底条与球之上
  await evalExpr(ws, `document.getElementById('sxg-fab-ball').click()`);
  await sleep(250);
  await evalExpr(ws, `document.querySelector('.lp-ad__cta').click()`);
  await sleep(250);
  const mobileModal = await evalExpr(ws, `(function(){
    var m=document.querySelector('.lp-modal');
    var c=m?m.querySelector('.lp-modal__card').getBoundingClientRect():null;
    return {show:!!m && m.classList.contains('is-show'),
      rect:c?{x:Math.round(c.x),y:Math.round(c.y),w:Math.round(c.width),h:Math.round(c.height)}:null,
      z:m?getComputedStyle(m).zIndex:null};
  })()`);
  console.log('MOBILE_MODAL=' + JSON.stringify(mobileModal));
  await shot(ws, 'shots/ant-afu-mobile-modal.png', 390, 844);
  await evalExpr(ws, `document.querySelector('.lp-modal__option[data-activity="redpacket"]').click()`);
  await sleep(150);
  await shot(ws, 'shots/ant-afu-mobile-redpacket.png', 390, 844);

  await evalExpr(ws, `document.querySelector('.lp-modal__back').click()`);
  await evalExpr(ws, `document.querySelector('.lp-modal__option[data-activity="checkin"]').click()`);
  await sleep(180);
  await shot(ws, 'shots/ant-afu-mobile-checkin.png', 390, 844);

  // ---------- 手机 B 版：?afuAd=2（渐变胶囊卡 + 底部抽屉） ----------
  await cdp(ws, 'Page.navigate', { url: URL + '?afuAd=2' });
  await sleep(1800);
  await evalExpr(ws, `var s=document.createElement('style');s.textContent='.dyp{display:none!important}';document.head.appendChild(s);`);
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
    screenWidth: 390, screenHeight: 844
  });
  await sleep(1200);
  const v2 = await evalExpr(ws, `(function(){
    var a=document.querySelector('.lp-ad');
    var ball=document.getElementById('sxg-fab-ball');
    var bot=document.getElementById('sxg-fab-bottom-proxy');
    var r=a?a.getBoundingClientRect():null;
    function rb(n){if(!n)return null;var q=n.getBoundingClientRect();
      return {x:Math.round(q.x),y:Math.round(q.y),bottom:Math.round(q.bottom),w:Math.round(q.width),h:Math.round(q.height)};}
    return {v2Class:document.documentElement.classList.contains('sxg-afu-ad-v2'),
      cssLoaded:Array.from(document.styleSheets).some(function(ss){return (ss.href||'').indexOf('liangpei-ad-v2.css')>=0}),
      ad:rb(a), ball:rb(ball), bottomProxy:rb(bot),
      barVar:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sxg-bar-h'))||0,
      adBottomGap:a?Math.round(window.innerHeight-r.bottom):null,
      bg:a?getComputedStyle(a).backgroundImage:null,
      radius:a?getComputedStyle(a).borderRadius:null,
      z:a?getComputedStyle(a).zIndex:null,
      visibility:a?getComputedStyle(a).visibility:null,
      avoid:a?a.hasAttribute('data-sxg-adslot-avoid'):null};
  })()`);
  console.log('MOBILE_V2_GEOMETRY=' + JSON.stringify(v2));
  await shot(ws, 'shots/ant-afu-mobile-v2.png', 390, 844);

  await evalExpr(ws, `document.getElementById('sxg-fab-ball').click()`);
  await sleep(350);
  const v2Menu = await evalExpr(ws, `(function(){
    var dock=document.getElementById('sxg-fab-dock');
    var ball=document.getElementById('sxg-fab-ball');
    function rb(n){if(!n)return null;var r=n.getBoundingClientRect();
      return {bottom:Math.round(r.bottom),top:Math.round(r.top),h:Math.round(r.height)};}
    return {open:document.documentElement.getAttribute('data-sxg-fab-ball'),
      dock:rb(dock), ball:rb(ball),
      gapToBall:dock&&ball?Math.round(ball.getBoundingClientRect().top-dock.getBoundingClientRect().bottom):null};
  })()`);
  console.log('MOBILE_V2_MENU_GEOMETRY=' + JSON.stringify(v2Menu));
  await shot(ws, 'shots/ant-afu-mobile-v2-menu.png', 390, 844);

  await evalExpr(ws, `document.getElementById('sxg-fab-ball').click()`);
  await sleep(250);
  await evalExpr(ws, `document.querySelector('.lp-ad__cta').click()`);
  await sleep(250);
  const v2Modal = await evalExpr(ws, `(function(){
    var m=document.querySelector('.lp-modal');
    var c=m?m.querySelector('.lp-modal__card').getBoundingClientRect():null;
    return {show:!!m && m.classList.contains('is-show'),
      rect:c?{x:Math.round(c.x),y:Math.round(c.y),w:Math.round(c.width),h:Math.round(c.height)}:null,
      radius:c?getComputedStyle(m.querySelector('.lp-modal__card')).borderRadius:null,
      z:m?getComputedStyle(m).zIndex:null};
  })()`);
  console.log('MOBILE_V2_MODAL=' + JSON.stringify(v2Modal));
  await shot(ws, 'shots/ant-afu-mobile-v2-modal.png', 390, 844);

  await evalExpr(ws, `document.querySelector('.lp-modal__option[data-activity="redpacket"]').click()`);
  await sleep(150);
  await shot(ws, 'shots/ant-afu-mobile-v2-redpacket.png', 390, 844);

  console.log('PAGEERRORS=' + JSON.stringify(errors.slice(0, 8)));
  try { ws.close(); } catch (e) {}
  edge.kill('SIGTERM'); server.close();
  process.exit(0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
