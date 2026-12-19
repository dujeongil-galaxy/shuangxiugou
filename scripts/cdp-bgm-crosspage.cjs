// 【本机专用 · 不挂 CI】全站「返回首页」BGM 状态实测（2026-12-19 站长第二轮反馈）
// ---------------------------------------------------------------------------
// 背景：§101 修好了首页自身（唯一实例 + localStorage['sxg-bgm'] + pageshow 恢复），
//       但站长要求排查「其他页面返回首页时是否也会把首页 BGM 关掉」，并把所有
//       仍会丢失播放状态的返回路径修掉。
// 本脚本用真实渲染（本地静态服务 + 无头 Edge CDP，保持浏览器默认自动播放策略、
// 每次跑都用全新 profile 让媒体参与度 MEI 归零），逐条走真实返回路径，测量
// window.__sxgBgm.paused、localStorage['sxg-bgm'] 与恢复入口是否可见：
//   A 首页首访（无任何手势）：唯一实例、先静音是浏览器策略，但必须有可见恢复入口
//   A2 全程无手势的「子页 → 首页」整页返回：静音时同样必须有可见恢复入口
//   B 用户真实点击（手势补播）：应放行播放，放行后桌面端入口自动收起
//   C 首页 --(真实点击)--> 子页：子页不得接触首页 BGM（独立实例 / pause / 状态写入）
//   D 子页 --(真实点击)--> 首页：整页重载返回，播放状态是否还在
//   E 首页 --> 子页 --> history.back()：bfcache 返回（pageshow.persisted=true）是否恢复
//   F 逐页遍历代表性子页，统计「整页返回后仍静音」的页面数
// 依赖本机 Edge 绝对路径与 CDP 端口，CI runner 无此文件，故有意只在本机手动跑：
//   node scripts/cdp-bgm-crosspage.cjs
// 产物统一落 D:/WorkBuddy-Cache/（edge-profiles/，见 _cache-dir.cjs）。
const { cacheRoot } = require('./_cache-dir.cjs');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const HTTP_PORT = 8753, DBG_PORT = 9253;
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const BASE = `http://127.0.0.1:${HTTP_PORT}`;
const MIME = {
  '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.mp3': 'audio/mpeg', '.enc': 'application/octet-stream', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.txt': 'text/plain'
};

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const fp = path.join(ROOT, p);
  if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
    const nf = path.join(ROOT, '404.html');
    if (fs.existsSync(nf)) { res.writeHead(404, { 'Content-Type': 'text/html' }); return res.end(fs.readFileSync(nf)); }
    res.writeHead(404); return res.end('nf');
  }
  // 刻意不设 no-store：Cache-Control: no-store 会禁用 bfcache，就测不到「后退返回」的真实路径
  res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'text/plain' });
  res.end(fs.readFileSync(fp));
});

function wsConnect(url) {
  return new Promise((res, rej) => {
    const ws = new WebSocket(url);
    ws.addEventListener('open', () => res(ws));
    ws.addEventListener('error', () => rej(new Error('ws ' + url)));
  });
}
let msgId = 0;
function cdp(ws, method, params = {}) {
  return new Promise((resolve) => {
    const id = ++msgId;
    const h = (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id === id) { ws.removeEventListener('message', h); resolve(m); }
    };
    ws.addEventListener('message', h);
    try { ws.send(JSON.stringify({ id, method, params })); } catch (e) { resolve({}); }
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function evalExpr(ws, expr) {
  const r = await cdp(ws, 'Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  return r && r.result ? r.result.result && r.result.result.value : null;
}
async function waitReady(ws, ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const s = await evalExpr(ws, 'document.readyState');
    if (s === 'complete') return true;
    await sleep(120);
  }
  return false;
}
// 真实鼠标点击（产生 user activation）：注入一个临时锚点，再按坐标点它
async function realClickAnchor(ws, href, label) {
  const box = await evalExpr(ws, `(function(){
    var old=document.getElementById('__probe_a'); if(old) old.remove();
    var a=document.createElement('a'); a.id='__probe_a'; a.href=${JSON.stringify(href)};
    a.textContent=${JSON.stringify(label || 'probe')};
    a.style.cssText='position:fixed;left:8px;top:8px;z-index:2147483647;padding:6px 10px;background:#000;color:#fff;font-size:12px';
    document.body.appendChild(a);
    var r=a.getBoundingClientRect();
    return {x:r.left+r.width/2, y:r.top+r.height/2};
  })()`);
  if (!box) return false;
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp(ws, 'Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: 'left', clickCount: 1 });
  }
  return true;
}
async function realClickAt(ws, x, y) {
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp(ws, 'Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  }
}
// 首页 BGM 现场探针：实例、播放态、期望状态、恢复入口可见性与可见文案
const PROBE = `(function(){
  var a=window.__sxgBgm, out={has:!!a, paused:a?a.paused:null, t:a?+(a.currentTime||0).toFixed(2):null,
    src:a?a.src.split('/').pop():null, want:null, domAudio:document.querySelectorAll('audio').length,
    mobile:/Mobi|Android|iPhone|iPad|iPod|IEMobile|Windows Phone/i.test(navigator.userAgent),
    btnText:null, btnShown:null, btnAria:null};
  try{ out.want=localStorage.getItem('sxg-bgm'); }catch(e){ out.want='ERR'; }
  var b=document.getElementById('sxg-bgm-btn');
  if(b){ out.btnText=b.textContent||''; out.btnAria=b.getAttribute('aria-label');
    var st=getComputedStyle(b);
    var r=b.getBoundingClientRect();
    out.btnShown = st.display!=='none' && st.visibility!=='hidden' && st.opacity!=='0' && r.width>0 && r.height>0;
  }
  return JSON.stringify(out);
})()`;
async function probe(ws) {
  const s = await evalExpr(ws, PROBE);
  try { return JSON.parse(s); } catch (e) { return { raw: s }; }
}
const fmt = (p) => `paused=${p.paused} 期望=${p.want} 入口可见=${p.btnShown} 入口=${JSON.stringify(p.btnText)}`;

const RESULTS = [];
function rec(name, ok, detail) { RESULTS.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}\n        ${detail}`); }

(async () => {
  await new Promise((r) => server.listen(HTTP_PORT, r));
  // 每次全新 profile：媒体参与度（MEI）归零，才能复现「首访自动播放被拒」这一最严格场景
  const profile = path.join(cacheRoot(), 'bgm-crosspage-' + Date.now());
  fs.mkdirSync(profile, { recursive: true });
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${DBG_PORT}`,
    '--user-data-dir=' + profile,
    '--no-proxy-server', '--disable-gpu', '--mute-audio',
    // 刻意不加 --autoplay-policy=no-user-gesture-required：要测的就是浏览器默认策略
    'about:blank'
  ], { stdio: 'ignore' });

  let targets = null;
  for (let i = 0; i < 40; i++) {
    try {
      targets = await new Promise((res, rej) => {
        http.get(`http://127.0.0.1:${DBG_PORT}/json/list`, (r) => {
          let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => res(JSON.parse(d)));
        }).on('error', rej);
      });
      if (targets && targets.length) break;
    } catch (e) { await sleep(500); }
  }
  const page = (targets || []).find((t) => t.type === 'page');
  const ws = await wsConnect(page.webSocketDebuggerUrl);
  await cdp(ws, 'Page.enable');
  await cdp(ws, 'Runtime.enable');

  // ---------- A 首页首访 ----------
  await cdp(ws, 'Page.navigate', { url: `${BASE}/index.html` });
  await sleep(600); await waitReady(ws); await sleep(800);
  const A = await probe(ws);
  rec('A 首页首访：唯一实例，静音时必须有可见恢复入口', A.has === true && A.domAudio === 0 && (A.paused === false || A.btnShown === true),
    `__sxgBgm=${A.has} DOM 内 audio=${A.domAudio} 移动端判定=${A.mobile} ${fmt(A)}`);

  // ---------- A2 全程无手势的「子页 → 首页」整页返回 ----------
  await cdp(ws, 'Page.navigate', { url: `${BASE}/video.html` });
  await sleep(400); await waitReady(ws); await sleep(300);
  await cdp(ws, 'Page.navigate', { url: `${BASE}/index.html` });
  await sleep(400); await waitReady(ws); await sleep(800);
  const A2 = await probe(ws);
  rec('A2 无手势从子页整页返回：静音时必须有可见恢复入口', A2.has === true && (A2.paused === false || A2.btnShown === true),
    `${fmt(A2)} 入口 aria=${JSON.stringify(A2.btnAria)}`);

  // ---------- B 用户手势后 ----------
  await realClickAt(ws, Math.round(600), Math.round(400));
  await sleep(900);
  const B = await probe(ws);
  rec('B 首页用户手势后应放行播放（放行后桌面入口自动收起）', B.paused === false && (B.mobile === true || B.btnShown === false),
    `${fmt(B)}`);

  // ---------- C 首页 -> 子页：子页是否碰首页 BGM ----------
  await realClickAnchor(ws, '/video.html', 'to-video');
  await sleep(500); await waitReady(ws); await sleep(500);
  const Cs = await evalExpr(ws, `JSON.stringify({url:location.pathname,
    media:document.querySelectorAll('audio,video').length,
    hasBgm:typeof window.__sxgBgm,
    key:(function(){try{return localStorage.getItem('sxg-bgm')}catch(e){return 'ERR'}})()})`);
  const C = JSON.parse(Cs);
  rec('C 子页 video.html 不接触首页 BGM', C.hasBgm === 'undefined' && C.key === null,
    `audio/video 元素=${C.media} __sxgBgm=${C.hasBgm} 状态键=${C.key}`);

  // ---------- D 子页 -> 首页（真实点击，整页加载） ----------
  await realClickAnchor(ws, '/index.html', 'to-home');
  await sleep(500); await waitReady(ws); await sleep(900);
  const D = await probe(ws);
  rec('D 子页点击回首页（整页加载）后 BGM 恢复', D.paused === false || D.btnShown === true,
    `${fmt(D)}`);

  // ---------- E bfcache 返回 ----------
  await realClickAt(ws, Math.round(600), Math.round(400));
  await sleep(800);
  await evalExpr(ws, `window.__ps=[];window.addEventListener('pageshow',function(e){window.__ps.push(!!e.persisted)});'ok'`);
  await realClickAnchor(ws, '/companies.html', 'to-companies');
  await sleep(500); await waitReady(ws); await sleep(400);
  await evalExpr(ws, 'history.back()');
  await sleep(900); await waitReady(ws); await sleep(900);
  const E = await probe(ws);
  const Eps = await evalExpr(ws, `JSON.stringify({ps:(window.__ps||[]), navType:performance.getEntriesByType('navigation')[0].type})`);
  const Ep = (() => { try { return JSON.parse(Eps); } catch (e) { return {}; } })();
  rec('E 浏览器后退（bfcache）返回首页后 BGM 恢复', E.paused === false || E.btnShown === true,
    `${fmt(E)} pageshow.persisted=${JSON.stringify(Ep.ps)} navType=${Ep.navType}`);

  // ---------- F 逐页代表性子页往返 ----------
  const PAGES = ['companies.html', 'brand/apple.html', 'projects.html', 'labor-ai.html',
    'fifty-yuan.html', 'success-stories.html', 'why-shuangxiugou.html', 'about.html'];
  const lost = [];
  for (const p of PAGES) {
    await cdp(ws, 'Page.navigate', { url: `${BASE}/index.html` });
    await sleep(400); await waitReady(ws); await sleep(400);
    await realClickAt(ws, Math.round(600), Math.round(400)); // 手势放行
    await sleep(700);
    const before = await probe(ws);
    await realClickAnchor(ws, '/' + p, 'go');
    await sleep(400); await waitReady(ws); await sleep(400);
    await realClickAnchor(ws, '/index.html', 'back');
    await sleep(400); await waitReady(ws); await sleep(800);
    const after = await probe(ws);
    const ok = after.paused === false || after.btnShown === true;
    if (!ok) lost.push(p);
    console.log(`  · ${p.padEnd(24)} 出发前 paused=${before.paused} → 返回后 paused=${after.paused} 期望=${after.want} 入口可见=${after.btnShown}`);
  }
  rec('F 代表性子页整页返回后 BGM 均恢复（或给出可见入口）', lost.length === 0,
    lost.length ? `仍静音且无入口：${lost.join(', ')}` : `${PAGES.length} 个页面全部恢复`);

  // ---------- 汇总 ----------
  const fail = RESULTS.filter((r) => !r.ok);
  console.log('\n' + '='.repeat(64));
  console.log(`通过 ${RESULTS.length - fail.length} / ${RESULTS.length}`);
  if (fail.length) console.log('失败项：\n  ' + fail.map((f) => f.name).join('\n  '));

  ws.close(); edge.kill('SIGTERM'); server.close();
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error('ERR', e); process.exit(2); });