// 【本机专用 · 不挂 CI】手机悬浮菜单文案统一 PC 端真渲染验收（2026-12-05）
// 抓展开菜单每行的 data-sxg-dock-label / ::after content / 是否折行溢出 /
// 与悬浮球净空；截图落 D:/WorkBuddy-Cache/shots/。
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8747;
const DBG_PORT = 9247;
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
    '--user-data-dir=' + path.join(cacheRoot(), 'edge-profiles/mobile-menu-labels'),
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

  // 手机 390：展开菜单，抓每项文案与几何
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 1, mobile: true,
    screenWidth: 390, screenHeight: 844
  });
  await sleep(1400);
  await evalExpr(ws, `document.getElementById('sxg-fab-ball').click()`);
  await sleep(400);
  const rows = await evalExpr(ws, `(function(){
    var dock=document.getElementById('sxg-fab-dock');
    if(!dock) return {error:'no dock'};
    var out=[];
    [].forEach.call(dock.children,function(c){
      var cs=getComputedStyle(c,'::after');
      var cr=c.getBoundingClientRect();
      if(cr.height===0) return;
      var label=c.getAttribute('data-sxg-dock-label')||'';
      var txt=cs.content||'';
      // 行内文字是否折行：行高 38px，文字高度超过 20px 视为折行
      var range=document.createRange();range.selectNodeContents(c);
      var tr=range.getBoundingClientRect();
      out.push({id:c.id, label:label, after:txt.replace(/^"|"$/g,''),
        w:Math.round(cr.width), h:Math.round(cr.height),
        textH:Math.round(tr.height), overflowX:c.scrollWidth>c.clientWidth+1});
    });
    var ball=document.getElementById('sxg-fab-ball');
    var br=ball?ball.getBoundingClientRect():null;
    var dr=dock.getBoundingClientRect();
    return {open:document.documentElement.getAttribute('data-sxg-fab-ball'),
      dock:{x:Math.round(dr.x),y:Math.round(dr.y),w:Math.round(dr.width),h:Math.round(dr.height)},
      gapToBall:br?Math.round(br.top-dr.bottom):null, rows:out};
  })()`);
  console.log('MENU_ROWS=' + JSON.stringify(rows, null, 2));
  await shot(ws, 'shots/mobile-menu-labels-390.png', 390, 844);

  // 320 窄屏再看一次，确认长文案不折行
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
    width: 320, height: 700, deviceScaleFactor: 1, mobile: true,
    screenWidth: 320, screenHeight: 700
  });
  await sleep(1000);
  await evalExpr(ws, `document.getElementById('sxg-fab-ball').click()`); // 收起
  await sleep(200);
  await evalExpr(ws, `document.getElementById('sxg-fab-ball').click()`); // 再展开
  await sleep(400);
  const narrow = await evalExpr(ws, `(function(){
    var dock=document.getElementById('sxg-fab-dock');
    var rows=[];
    [].forEach.call(dock.children,function(c){
      var r=c.getBoundingClientRect(); if(!r.height) return;
      var range=document.createRange();range.selectNodeContents(c);
      rows.push({label:c.getAttribute('data-sxg-dock-label')||'',
        textH:Math.round(range.getBoundingClientRect().height),
        overflowX:c.scrollWidth>c.clientWidth+1});
    });
    return {rows:rows};
  })()`);
  console.log('NARROW_ROWS=' + JSON.stringify(narrow, null, 2));
  await shot(ws, 'shots/mobile-menu-labels-320.png', 320, 700);

  console.log('PAGEERRORS=' + JSON.stringify(errors.slice(0, 8)));
  edge.kill();
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
