// 【本机专用 · 不挂 CI】公益广告位备选海报 A/B/C 真浏览器对比截图（2026-12-05）
// A = 现网上图；?adArt=2 = B 现代插画质感；?adArt=3 = C 统一视觉语言。
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8753;
const DBG_PORT = 9253;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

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
const sleep = ms => new Promise(r => setTimeout(r, ms));
const evalVal = (ws, expression) => cdp(ws, 'Runtime.evaluate', { expression, returnByValue: true })
  .then(r => r.result && r.result.result ? r.result.result.value : null);

async function shotSlot(ws, name) {
  const r = await evalVal(ws, `(function(){
    var s=document.querySelector('[data-adslot-reserved]');if(!s)return null;
    var b=s.getBoundingClientRect();
    return {x:Math.max(0,Math.round(b.left)-10),y:Math.max(0,Math.round(b.top)-10),
      w:Math.round(b.width)+20,h:Math.round(b.height)+20};})()`);
  if (!r) return;
  const out = await cdp(ws, 'Page.captureScreenshot', {
    format: 'png', fromSurface: true, captureBeyondViewport: false
  });
  if (out.result && out.result.data) {
    const full = name.replace(/\.png$/, '-full.png');
    const f = cacheDir(full);
    fs.writeFileSync(f, Buffer.from(out.result.data, 'base64'));
    // 现场裁，不依赖 Python 后处理
    const fullImg = fs.readFileSync(f);
    console.log('SHOT_FULL=' + f + '|' + JSON.stringify(r));
  }
}

(async () => {
  await new Promise(r => server.listen(HTTP_PORT, r));
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${DBG_PORT}`,
    '--user-data-dir=' + path.join(cacheRoot(), 'edge-profiles/adslot-art-compare'),
    '--no-proxy-server', '--disable-gpu', 'about:blank'
  ], { stdio: 'ignore' });
  let targets;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await new Promise((res, rej) => {
        http.get(`http://127.0.0.1:${DBG_PORT}/json/list`, r => {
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
  ws.addEventListener('message', ev => {
    try { const m = JSON.parse(ev.data);
      if (m.method === 'Runtime.exceptionThrown') errors.push(JSON.stringify(m.params.exceptionDetails));
    } catch (e) {}
  });
  await cdp(ws, 'Page.enable'); await cdp(ws, 'Runtime.enable');

  const versions = [{ tag: 'a', q: '' }, { tag: 'b', q: '?adArt=2' }, { tag: 'c', q: '?adArt=3' }];
  for (const cfg of [{ tag: 'desktop', w: 1440, h: 900, mobile: false },
                     { tag: 'mobile', w: 390, h: 844, mobile: true }]) {
    await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
      width: cfg.w, height: cfg.h, deviceScaleFactor: 1, mobile: cfg.mobile,
      screenWidth: cfg.w, screenHeight: cfg.h
    });
    for (const v of versions) {
      await cdp(ws, 'Page.navigate', { url: `http://127.0.0.1:${HTTP_PORT}/${v.q}` });
      await sleep(4200);
      await evalVal(ws, `(function(){
        var st=document.createElement('style');
        st.textContent='.dyp{display:none!important}';document.head.appendChild(st);
        var s=document.querySelector('[data-adslot-reserved]');
        if(s){s.scrollIntoView({block:'start'});window.scrollBy(0,-56);}
        var vp=s&&s.querySelector('.sxg-adslot__viewport');
        if(vp)vp.dispatchEvent(new MouseEvent('mouseenter',{bubbles:true}));})()`);
      for (let i = 0; i < 4; i++) {
        await evalVal(ws, `(function(){
          var s=document.querySelector('[data-adslot-reserved]');
          var dots=s&&s.querySelectorAll('.sxg-adslot__dot');
          if(dots&&dots[${i}])dots[${i}].click();})()`);
        await sleep(900);
        const state = await evalVal(ws, `(function(){
          var dots=[].slice.call(document.querySelectorAll('.sxg-adslot__dot'));
          var ai=dots.findIndex(function(d){return d.classList.contains('is-active');});
          var cards=[].slice.call(document.querySelectorAll('.sxg-adslot__card'));
          var active=cards[ai]||null;
          var w=active&&active.querySelector('.sxg-adslot__art-wrap');
          var img=w&&w.querySelector('img'), src=w&&w.querySelector('source');
          return {dot:ai, v:w?w.getAttribute('data-adart'):null,
            img:img?img.getAttribute('src'):null,
            srcset:src?src.getAttribute('srcset'):null,
            ok:img?img.complete&&img.naturalWidth>0:false};})()`);
        console.log('STATE=' + cfg.tag + '/' + v.tag + '/card' + i + '=' + JSON.stringify(state));
        await shotSlot(ws, `shots/ad-art-${v.tag}-${cfg.tag}-card${i}.png`);
      }
    }
  }
  console.log('PAGEERRORS=' + JSON.stringify(errors.slice(0, 8)));
  try { ws.close(); } catch (e) {}
  edge.kill('SIGTERM'); server.close(); process.exit(0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
