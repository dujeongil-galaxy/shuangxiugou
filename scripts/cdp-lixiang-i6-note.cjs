// 【本机专用 · 不挂 CI】真渲染验收（2026-12-05 站长指令）
// 理想卡备注栏须同时挂两条抖音线索：L8 方向盘（nHGcAwzSXOU）+ i6 自动换挡（53etup3wh6c），
// 第二条须逐字保留站长原文（含「马路不是测试场，用户不该替企业试错」），rel/target 齐全，
// 且摘要块与截图确认可见。产物 D:/WorkBuddy-Cache/shots/lixiang-i6-note.png
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8766;
const DBG_PORT = 9266;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = `http://127.0.0.1:${HTTP_PORT}/`;
const MIME = { '.html':'text/html', '.js':'application/javascript', '.css':'text/css',
  '.json':'application/json', '.png':'image/png', '.svg':'image/svg+xml', '.ico':'image/x-icon',
  '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.enc':'application/octet-stream' };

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
    ws.addEventListener('error', () => reject(new Error('ws err')));
  });
}
let msgId = 0;
function cdp(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    const handler = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id === id) { ws.removeEventListener('message', handler); resolve(m); }
    };
    ws.addEventListener('message', handler);
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { reject(e); }
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function evalJson(ws, expr) {
  const m = await cdp(ws, 'Runtime.evaluate', {
    expression: `JSON.stringify((function(){try{${expr}}catch(e){return {error:String(e)}}})())`,
    returnByValue: true });
  try { return JSON.parse((m.result && (m.result.result || m.result).value) || 'null'); } catch (e) { return null; }
}

(async () => {
  await new Promise(r => server.listen(HTTP_PORT, r));
  const edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${DBG_PORT}`,
    '--user-data-dir=' + path.join(cacheRoot(), '.edge-lxi6-' + Date.now()),
    '--no-proxy-server', '--disable-gpu', 'about:blank'], { stdio: 'ignore' });

  let targets;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await new Promise((res, rej) => {
        http.get(`http://127.0.0.1:${DBG_PORT}/json/list`, r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>res(JSON.parse(d))); }).on('error', rej);
      }); break;
    } catch (e) { await sleep(500); }
  }
  const t = (targets||[]).find(x => x.type === 'page' && x.webSocketDebuggerUrl) || (targets||[])[0];
  if (!t) { console.error('NO PAGE'); process.exit(1); }
  const ws = await wsConnect(t.webSocketDebuggerUrl);
  const errors = [];
  ws.addEventListener('message', (ev) => {
    try { const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails));
    } catch (e) {}
  });
  await cdp(ws, 'Page.enable'); await cdp(ws, 'Runtime.enable');
  await cdp(ws, 'Network.enable');
  await cdp(ws, 'Network.setCacheDisabled', { cacheDisabled: true });
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
    width: 1440, height: 1800, deviceScaleFactor: 1, mobile: false, screenWidth: 1440, screenHeight: 1800 });
  await cdp(ws, 'Page.navigate', { url: URL + '?i6note=' + Date.now() });
  await sleep(2500);
  await evalJson(ws, `var d=document.querySelector('.dyp'); if(d&&d.parentNode) d.parentNode.removeChild(d); return 1;`);

  const probe = `
    function root(el){ var c=el; for(var i=0;i<8&&c;i++){ if(c.classList&&c.classList.contains('bg-white')&&c.classList.contains('rounded-2xl')) return c; c=c.parentElement;} return null; }
    var hs=[].slice.call(document.querySelectorAll('h2,h3'));
    var h=hs.filter(function(x){return /^理想汽车/.test((x.textContent||'').trim());})[0];
    if(!h) return {found:false};
    var card=root(h); if(!card) return {found:false,why:'no root'};
    var boxes=[].slice.call(card.querySelectorAll('[data-sxg-news="lixiang-douyin"]'));
    var box=boxes[0];
    var as=box?[].slice.call(box.querySelectorAll('a[href^="http"]')):[];
    var r=card.getBoundingClientRect();
    return {found:true, boxCount:boxes.length, hasBox:!!box,
      head: box&&box.firstElementChild?box.firstElementChild.textContent:null,
      body: box?box.textContent:null,
      anchors: as.map(function(a){return {href:a.getAttribute('href'),target:a.getAttribute('target'),rel:a.getAttribute('rel')};}),
      rect:{x:Math.round(r.left),y:Math.round(r.top),w:Math.round(r.width),h:Math.round(r.height)},
      noteRect: box ? (function(){var b=box.getBoundingClientRect();return {x:Math.round(b.left),y:Math.round(b.top),w:Math.round(b.width),h:Math.round(b.height)};})() : null};
  `;
  let note = null;
  for (let i = 0; i < 24; i++) {
    note = await evalJson(ws, probe);
    if (note && note.found && note.hasBox && (note.anchors||[]).length >= 2) break;
    await sleep(500);
  }
  console.log('LIXIANG_NOTE=' + JSON.stringify(note));

  if (note && note.rect) {
    await evalJson(ws, `
      var hs=[].slice.call(document.querySelectorAll('h2,h3'));
      var h=hs.filter(function(x){return /^理想汽车/.test((x.textContent||'').trim());})[0];
      if(h){ var r=h.getBoundingClientRect(); var abs=r.top+window.scrollY; window.scrollTo(0, Math.max(0, abs-60)); }
      return {scrollY:window.scrollY};`);
    await sleep(1000);
    const n2 = await evalJson(ws, probe);
    if (n2 && n2.rect) {
      await cdp(ws, 'Page.captureScreenshot', { format:'png', fromSurface:true,
        captureBeyondViewport: true,
        clip:{ x:Math.max(0,n2.noteRect.x-8), y:Math.max(0,n2.noteRect.y-8),
          width:Math.min(1200,n2.noteRect.w+16), height:Math.min(1700,n2.noteRect.h+16), scale:1 } })
        .then(s => { if (s.result && s.result.data)
          fs.writeFileSync(cacheDir('shots/lixiang-i6-note.png'), Buffer.from(s.result.data,'base64')); });
    }
  }

  const ok = !!note && note.found && note.boxCount === 1
    && (note.anchors||[]).length === 2
    && note.anchors[0].href === 'https://v.douyin.com/nHGcAwzSXOU/'
    && note.anchors[1].href === 'https://v.douyin.com/53etup3wh6c/'
    && note.anchors.every(a => a.target === '_blank' && /noopener/.test(a.rel||'') && /nofollow/.test(a.rel||''))
    && /理想i6智驾途中突然自动换挡/.test(note.body||'')
    && /马路不是测试场，用户不该替企业试错/.test(note.body||'')
    && /i6 智驾途中突然自动换挡/.test(note.head||'');
  console.log('PAGEERRORS=' + JSON.stringify(errors.slice(0,8)));
  console.log('NOTE_OK=' + ok);
  try { ws.close(); } catch (e) {}
  edge.kill('SIGTERM'); server.close();
  process.exit(ok && errors.length === 0 ? 0 : 1);
})().catch(e => { console.error('ERR', e); process.exit(1); });
