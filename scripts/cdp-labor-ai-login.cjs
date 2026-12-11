// 【本机专用 · 不挂 CI】labor-ai 登录态真浏览器验收（2026-12-05，12-11 扩到弹窗）
// 钉四件事：① 未识别到首页令牌时提示回首页；② 有令牌进入 full 档；
// ③ 限流档（曾 Star 后取消）说清锁档原因；④ 本页弹窗 URL 与回调消息能让状态实时刷新。
// 截图落 D:/WorkBuddy-Cache/shots/。
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8751;
const DBG_PORT = 9251;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE = `http://127.0.0.1:${HTTP_PORT}/labor-ai.html`;
const MIME = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

const server = http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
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
async function shot(ws, name) {
  const r = await evalExpr(ws, `(function(){var el=document.getElementById('routeTip');if(!el)return null;var b=el.getBoundingClientRect();return {x:Math.max(0,Math.round(b.left)-8),y:Math.max(0,Math.round(b.top)-8),w:Math.round(b.width)+16,h:Math.round(b.height)+16};})()`);
  if (!r) return console.log('NO_ROUTE_TIP');
  const out = await cdp(ws, 'Page.captureScreenshot', {
    format: 'png', fromSurface: true,
    clip: { x: r.x, y: r.y, width: r.w, height: r.h, scale: 1 }
  });
  if (out.result && out.result.data) {
    const p = cacheDir(name);
    fs.writeFileSync(p, Buffer.from(out.result.data, 'base64'));
    console.log('SHOT=' + p);
  }
}

(async () => {
  await new Promise((r) => server.listen(HTTP_PORT, r));
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${DBG_PORT}`,
    '--user-data-dir=' + path.join(cacheRoot(), 'edge-profiles/labor-ai-login'),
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
  // 不让实时复核把测试令牌删掉；只挂起 check-star，实战路径不动。
  await cdp(ws, 'Page.addScriptToEvaluateOnNewDocument', {
    source: `(function(){var of=window.fetch;window.fetch=function(u,o){
      if(String(u).indexOf('/api/check-star')>=0) return new Promise(function(){});
      return of.apply(this,arguments);};})();`
  });
  await cdp(ws, 'Emulation.setDeviceMetricsOverride', {
    width: 1100, height: 900, deviceScaleFactor: 1, mobile: false,
    screenWidth: 1100, screenHeight: 900
  });

  // ① 未登录：清掉首页令牌，只留可篡改的旧快照，验证不会被误判为已登录
  await cdp(ws, 'Page.navigate', { url: PAGE });
  await sleep(600);
  await evalExpr(ws, `localStorage.removeItem('sxg_star_session');localStorage.setItem('sxg_github_logged_in','1');localStorage.setItem('sxg_github_has_star','1');`);
  await cdp(ws, 'Page.reload', { ignoreCache: true });
  await sleep(1600);
  const guest = await evalExpr(ws, `(function(){
    var el=document.getElementById('routeTip');var a=el&&el.querySelector('a');
    return {text:el?el.innerText:'',href:a?a.href:'',tier:starStatus().tier,logged:starStatus().logged};
  })()`);
  console.log('GUEST=' + JSON.stringify(guest));
  await shot(ws, 'shots/labor-ai-login-guest.png');

  // ② 已登录：模拟首页 OAuth 回调写入的服务端令牌
  await evalExpr(ws, `localStorage.setItem('sxg_star_session','home-login-token');localStorage.setItem('sxg_github_logged_in','1');localStorage.setItem('sxg_github_has_star','1');`);
  await cdp(ws, 'Page.reload', { ignoreCache: true });
  await sleep(1600);
  const full = await evalExpr(ws, `(function(){
    var el=document.getElementById('routeTip');var a=el&&el.querySelector('a');
    return {text:el?el.innerText:'',href:a?a.href:'',tier:starStatus().tier,logged:starStatus().logged};
  })()`);
  console.log('FULL=' + JSON.stringify(full));
  await shot(ws, 'shots/labor-ai-login-full.png');

  // ③ 限流档：已登录但撤销过 Star → 说清锁档原因
  await evalExpr(ws, `localStorage.setItem('sxg_star_session','home-login-token');localStorage.setItem('sxg_github_has_star','1');localStorage.setItem('sxg_star_revoked','1');localStorage.setItem('sxg_star_date','2026-11-01');`);
  await cdp(ws, 'Page.reload', { ignoreCache: true });
  await sleep(1600);
  const revoked = await evalExpr(ws, `(function(){var e=document.getElementById('routeTip');return {text:e?e.innerText:'',tier:starStatus().tier,max:maxModelTier()}})()`);
  console.log('REVOKED=' + JSON.stringify(revoked));

  // ④ 本页弹窗：拦截 window.open 捕获 URL；模拟首页回调消息后状态刷新
  await evalExpr(ws, `window.open=function(u){window.__lastOpen=u;return {closed:false,focus:function(){}}};window.fetch=function(u,o){if(String(u).indexOf('/api/check-star')>=0)return Promise.resolve({ok:true,json:function(){return Promise.resolve({status:'starred',starDays:12,starredAtDate:'2026-11-29'})}});return new Promise(function(){})};`);
  await evalExpr(ws, `document.getElementById('aiLoginBtn').click()`);
  console.log('POPUP_URL=' + JSON.stringify(await evalExpr(ws, `window.__lastOpen`)));
  await evalExpr(ws, `localStorage.setItem('sxg_star_session','token2');localStorage.setItem('sxg_github_has_star','1');localStorage.setItem('sxg_star_revoked','0');localStorage.setItem('sxg_star_date','2026-11-29');localStorage.setItem('sxg_star_date','2026-11-29');localStorage.setItem('sxg_star_days','12');window.dispatchEvent(new MessageEvent('message',{origin:'https://dujeongil-galaxy.github.io',data:{type:'sxg-login-done'}}))`);
  await sleep(900);
  console.log('AFTER_MSG=' + JSON.stringify(await evalExpr(ws, `(function(){var e=document.getElementById('routeTip');return {text:e?e.innerText:'',tier:starStatus().tier,days:starStatus().days}})()`)));

  console.log('PAGEERRORS=' + JSON.stringify(errors));
  await cdp(ws, 'Page.close');
  ws.close();
  server.close();
  edge.kill();
})().catch((e) => { console.error('ERR', e); server.close(); process.exit(1); });
