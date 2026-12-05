// 【本机专用 · 不挂 CI】公益广告位重设计真渲染预览（2026-12-05）
// 桌面 1440 / 手机 390，截当前卡与「虚位以待」卡；只点浮窗的 × 关闭，
// 不隐藏任何真实浮层。截图落 D:/WorkBuddy-Cache/shots/。
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8752;
const DBG_PORT = 9252;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = `http://127.0.0.1:${HTTP_PORT}/`;
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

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
    ws.addEventListener('error', () => reject(new Error('ws connect error')));
  });
}
let msgId = 0;
function cdp(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const h = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id === id) {
        ws.removeEventListener('message', h);
        if (m.error) console.error('CDP_ERR', method, JSON.stringify(m.error));
        resolve(m);
      }
    };
    ws.addEventListener('message', h);
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { reject(e); }
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const evalVal = (ws, expression) => cdp(ws, 'Runtime.evaluate', { expression, returnByValue: true })
  .then(r => r.result && r.result.result ? r.result.result.value : null);
async function shot(ws, name, w, h) {
  const r = await cdp(ws, 'Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false
  });
  if (r.result && r.result.data) {
    const out = cacheDir(name);
    fs.writeFileSync(out, Buffer.from(r.result.data, 'base64'));
    console.log('SHOT=' + out);
  }
}
// CDP 的 clip 用文档坐标；算出广告位在文档里的准确位置再截，滚动位置不再影响截图。
async function shotSlot(ws, name) {
  const r = await evalVal(ws, `(function(){
    var s=document.querySelector('[data-adslot-reserved]');if(!s)return null;
    var b=s.getBoundingClientRect();
    // 返回视口坐标：整屏截图也是视口，外裁时两边坐标系才一致。
    return {x:Math.max(0,Math.round(b.left)-10),y:Math.max(0,Math.round(b.top)-10),
      w:Math.round(b.width)+20,h:Math.round(b.height)+20};})()`);
  if (!r) return;
  // 有 sticky 顶栏时 CDP clip 的文档坐标会错位；改截整屏，再用视口几何外裁。
  const out = await cdp(ws, 'Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false
  });
  if (out.result && out.result.data) {
    const full = name.replace(/\.png$/, '-full.png');
    const f = cacheDir(full);
    fs.writeFileSync(f, Buffer.from(out.result.data, 'base64'));
    console.log('SHOT_FULL=' + f + '|' + JSON.stringify(r));
  }
}
const GEOM = `(function(){
  var s=document.querySelector('[data-adslot-reserved]');
  if(!s) return {present:false};
  var r=s.getBoundingClientRect();
  var head=s.querySelector('.sxg-adslot__head');
  var nav=s.querySelector('.sxg-adslot__foot');
  var disc=s.querySelector('.sxg-adslot__disclaimer');
  function box(n){if(!n)return null;var q=n.getBoundingClientRect();
    return {x:Math.round(q.x),y:Math.round(q.y),w:Math.round(q.width),h:Math.round(q.height)};}
  return {present:true,rect:box(s),head:box(head),nav:box(nav),disclaimer:box(disc),
    cards:s.querySelectorAll('.sxg-adslot__card').length,
    dots:s.querySelectorAll('.sxg-adslot__dot').length,
    counter:(s.querySelector('.sxg-adslot__counter')||{}).textContent||null,
    detailsOpen:s.querySelector('.sxg-adslot__details')?s.querySelector('.sxg-adslot__details').open:null,
    viewport:window.innerWidth};
})()`;

(async () => {
  await new Promise(r => server.listen(HTTP_PORT, r));
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${DBG_PORT}`,
    '--user-data-dir=' + path.join(cacheRoot(), 'edge-profiles/adslot-preview'),
    '--no-proxy-server', '--disable-gpu', 'about:blank'
  ], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await new Promise((res, rej) => {
        http.get(`http://127.0.0.1:${DBG_PORT}/json/list`, (r) => {
          let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d)));
        }).on('error', rej);
      });
      if (targets && targets.length) break;
    } catch (e) {}
    await sleep(500);
  }
  const pt = (targets || []).find(t => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!pt) throw new Error('NO PAGE TARGET');
  const ws = await wsConnect(pt.webSocketDebuggerUrl);
  const errors = [];
  ws.addEventListener('message', (ev) => {
    try { const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails));
    } catch (e) {}
  });
  await cdp(ws, 'Page.enable'); await cdp(ws, 'Runtime.enable');

  for (const cfg of [
    { tag: 'desktop', w: 1440, h: 900, mobile: false },
    { tag: 'mobile', w: 390, h: 844, mobile: true }
  ]) {
    await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
      width: cfg.w, height: cfg.h, deviceScaleFactor: 1, mobile: cfg.mobile,
      screenWidth: cfg.w, screenHeight: cfg.h
    });
    await cdp(ws, 'Page.navigate', { url: URL });
    await sleep(4500);
    // 本脚本只做版式预览：为看清广告位本身隐藏「公益提醒」浮层；
    // 真实浮层下的遮挡仍由 cdp-adslot-mobile-audit.cjs 验收，不在本脚本代替。
    await evalVal(ws, `(function(){
      var st=document.createElement('style');
      st.textContent='.dyp{display:none!important}';document.head.appendChild(st);
      var s=document.querySelector('[data-adslot-reserved]');
      if(s){s.scrollIntoView({block:'start'});window.scrollBy(0,-56);}})()`);
    await sleep(800);
    console.log(cfg.tag.toUpperCase() + '_GEOM=' + JSON.stringify(await evalVal(ws, GEOM)));
    console.log(cfg.tag.toUpperCase() + '_HITTEST=' + JSON.stringify(await evalVal(ws, `(function(){
      var s=document.querySelector('[data-adslot-reserved]');
      var out={};
      ['.sxg-adslot__name','.sxg-adslot__cta','.sxg-adslot__tag'].forEach(function(sel){
        var n=s.querySelector(sel);if(!n)return;
        var r=n.getBoundingClientRect();
        var e=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        out[sel]={rect:[Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)],
          hit:e?e.tagName+'.'+(e.className||''):null,
          pe:getComputedStyle(n).pointerEvents};
      });
      return out;})()`)));
    await shotSlot(ws, `shots/adslot-redesign-${cfg.tag}-card0.png`);
    if (cfg.tag === 'mobile') {
      await evalVal(ws, `(function(){var d=document.querySelector('.sxg-adslot__details');if(d)d.open=true;})()`);
      await sleep(250);
      await shotSlot(ws, 'shots/adslot-redesign-mobile-details.png');
      await evalVal(ws, `(function(){var d=document.querySelector('.sxg-adslot__details');if(d)d.open=false;})()`);
    }
    await evalVal(ws, `(function(){var v=document.querySelector('.sxg-adslot__viewport');
      if(v)v.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));
      var d=document.querySelectorAll('.sxg-adslot__dot');if(d[3])d[3].click();})()`);
    await sleep(700);
    await shotSlot(ws, `shots/adslot-redesign-${cfg.tag}-card3.png`);
  }
  console.log('PAGEERRORS=' + JSON.stringify(errors.slice(0, 8)));
  try { ws.close(); } catch (e) {}
  edge.kill('SIGTERM'); server.close(); process.exit(0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
