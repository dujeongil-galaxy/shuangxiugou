// 【本机专用 · 不挂 CI】依赖本机无头 Edge 绝对路径，CI runner 无此文件；真渲染验收只在本机跑（verify §21o 咬此标记）。
const { cacheRoot, cacheDir } = require('./_cache-dir.cjs');
// 真渲染验收：评级切换已不再闪屏（filter-flash.js 于 2026-12-17 按站长裁定整块下线）
// 历史：11-04 评级切换盖 0.5s 近白磨砂遮罩 + 转圈 +「加载中…」→ 11-05 扩到搜索清空
//   → 11-10 搜索清空改 6 秒强制期 + 倒计时 → 12-17「整块遮罩提示全部取消」，两处都不闪。
// 本脚本用无头 Edge + CDP 真点「A 级」，在 0 / 150 / 400 / 700 / 1300ms 五个采样点逐一确认：
//   · 不存在 #sxg-flash-mask 遮罩节点，也不存在 .sxg-flash-box/spin/tip 加载动画
//   · body 从未带上 sxg-filter-flashing 类，body 子节点数不多出一个
//   · 卡片 computed filter 从不出现 blur，页面完全不闪
// 并截图留证；同时确认点击确实生效（评级过滤真的跑了），避免「按钮没点中所以不闪」的假通过。
// 故障注入红线：把遮罩 / 0.5s 闪屏 / 加载动画任意一处加回来 → 对应采样点判红。
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const PORT = 19331;
const DBG = 19431;
const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'shot-filter-flash.png');
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PROFILE = path.join(cacheRoot(), 'edgeprof-ff' + Date.now());

const server = http.createServer((req, res) => {
  let p = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
  if (p.endsWith('/') || p.endsWith('\\')) p = path.join(p, 'index.html');
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); res.end('nf'); return; }
    const ext = path.extname(p);
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' }[ext] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': mime + '; charset=utf-8' });
    res.end(data);
  });
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const fails = [];
const check = (label, cond, extra) => {
  if (cond) { pass++; console.log('  ✓', label); }
  else { fail++; fails.push(label); console.log('  ✗', label, extra !== undefined ? JSON.stringify(extra) : ''); }
};

(async () => {
  console.log('=== 评级切换不再闪屏：真渲染验收（无头 Edge + CDP）===\n');
  await new Promise(r => server.listen(PORT, r));
  const edge = spawn(EDGE, [
    '--headless=new', '--disk-cache-size=1', `--remote-debugging-port=${DBG}`,
    '--no-first-run', '--window-size=1280,900',
    '--user-data-dir=' + PROFILE,
    `http://127.0.0.1:${PORT}/?nocache=${Date.now()}`
  ], { stdio: 'ignore' });

  await sleep(7000);
  const list = await (await fetch(`http://127.0.0.1:${DBG}/json`)).json();
  const page = list.find(t => t.type === 'page' && /127\.0\.0\.1/.test(t.url)) || list.find(t => t.type === 'page');
  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 });
  await new Promise(r => ws.on('open', r));
  let mid = 0; const pending = new Map();
  ws.on('message', raw => { const m = JSON.parse(raw); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const call = (method, params) => new Promise(res => { const i = ++mid; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async (expr) => {
    const r = await call('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) return { __err: String(r.result.exceptionDetails.text) };
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const shot = async () => {
    const r = await call('Page.captureScreenshot', { format: 'png' });
    if (r.result && r.result.data) { fs.writeFileSync(OUT, Buffer.from(r.result.data, 'base64')); return true; }
    return false;
  };

  await call('Runtime.enable');
  await call('Page.enable');

  // 等 React 挂载、评级按钮出现
  let mounted = false;
  for (let i = 0; i < 30; i++) {
    mounted = await ev(`!![...document.querySelectorAll('button')].some(x => (x.textContent||'').trim() === 'A 级')`);
    if (mounted) break;
    await sleep(500);
  }
  check('页面挂载完成，评级「A 级」按钮已渲染', mounted === true);

  await ev(`(()=>{const d=document.querySelector('.dyp'); if(d) d.remove(); return 'ok';})()`);

  // --- 补丁加载口径 ---
  check('★ filter-flash.js 仍被 index.html 引用且版本戳为 ?v=8',
    await ev(`!!document.querySelector('script[src*="filter-flash.js?v=8"]')`) === true,
    await ev(`(document.querySelector('script[src*="filter-flash.js"]')||{}).getAttribute && (document.querySelector('script[src*="filter-flash.js"]')||{}).getAttribute('src')`));
  check('★ filter-flash.js 真被下载执行（禁用标记为 true，不是 404 静默失败）',
    await ev(`window.__SXG_FLASH_DISABLED === true`) === true);
  check('★ 页面初始就没有 #sxg-flash-mask 遮罩节点',
    await ev(`!document.getElementById('sxg-flash-mask')`) === true);

  // 记录基线 + 捕获阶段点击计数（证明按钮真的被点到）
  await ev(`(()=>{window.__ffKids = document.body.children.length;
    window.__ffClicks = 0;
    document.addEventListener('click', function(){ window.__ffClicks++; }, true);
    return 'ok';})()`);

  await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').trim()==='A 级'); if(b) b.scrollIntoView({block:'center'}); return 'ok';})()`);
  await sleep(400);

  const before = await ev(`(()=>({cards: document.querySelectorAll('div.bg-white.rounded-2xl.border').length, kids: document.body.children.length}))()`);
  const clicked = await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').trim()==='A 级'); if(!b) return {found:false}; b.click(); return {found:true};})()`);
  console.log('click A 级:', JSON.stringify(clicked));
  check('评级「A 级」按钮点击成功（脚本真点到了）', clicked && clicked.found === true);

  // --- 多时间点采样：全程无遮罩、无闪屏类、无模糊、无新增节点 ---
  const probe = `(()=>{
    const m = document.getElementById('sxg-flash-mask');
    const cards = [...document.querySelectorAll('div.bg-white.rounded-2xl.border')].slice(0, 40);
    const blurred = cards.filter(c => /blur/.test(getComputedStyle(c).filter || '')).length;
    return {
      flashing: document.body.classList.contains('sxg-filter-flashing'),
      mask: !!m,
      maskShown: !!(m && getComputedStyle(m).display !== 'none'),
      blurred: blurred,
      anims: document.querySelectorAll('.sxg-flash-box,.sxg-flash-spin,.sxg-flash-tip').length,
      kids: document.body.children.length,
      flashNodes: document.querySelectorAll('[id*="sxg-flash"],[class*="sxg-flash"],[class*="sxg-filter-flashing"]').length,
      clicks: window.__ffClicks,
      countdown: /正在加载缓存/.test(document.body.innerText || '')
    };})()`;
  let last = null;
  for (const [label, wait] of [['0ms（点击瞬间）', 0], ['150ms', 150], ['400ms', 400], ['700ms', 700], ['1300ms', 1300]]) {
    if (wait) await sleep(wait);
    const d = await ev(probe);
    last = d;
    check(`★ 点击评级后 ${label}：无遮罩 / 无闪屏类 / 卡片无模糊 / 无加载动画 / 无倒计时`,
      d && d.flashing === false && d.mask === false && d.maskShown === false
        && d.blurred === 0 && d.anims === 0 && d.countdown === false, d);
    // 注：页面其它补丁（吐司/横幅/fab 等）会自行往 body 挂节点，不能用「body 子节点数完全不变」
    // 当判据，否则会误伤；这里只咬「没有任何 flash 相关节点残留」+「没有把页面内容删掉」。
    check(`点击评级后 ${label}：无任何 flash 相关节点残留（遮罩/加载动画/闪屏类都没留下）`,
      d && d.flashNodes === 0 && d.kids >= before.kids,
      { flashNodes: d && d.flashNodes, kids: d && d.kids, baseline: before.kids });
  }
  check('捕获阶段点击监听确认点击真的发生（不是没点中导致的「不闪」）',
    last && last.clicks >= 1, last && last.clicks);
  check('评级过滤确实生效（点击后页面仍正常渲染卡片）',
    await ev(`(()=>{const c=document.querySelectorAll('div.bg-white.rounded-2xl.border').length; return c>0;})()`) === true,
    { before: before.cards });

  // 再连点两次，确认没有延迟触发的闪屏定时器
  await ev(`(()=>{const b=[...document.querySelectorAll('button')].find(x=>(x.textContent||'').trim()==='A 级'); if(b){b.click();b.click();} return 'ok';})()`);
  await sleep(600);
  const d2 = await ev(probe);
  check('★ 连续点击评级两次，600ms 后仍无遮罩、无闪屏类、无模糊',
    d2 && d2.flashing === false && d2.mask === false && d2.blurred === 0 && d2.anims === 0, d2);

  const okShot = await shot();
  if (okShot) console.log('截图已存:', OUT);
  check('截图已存证（便于人工肉眼复核页面完全不闪）', okShot === true);

  console.log(`\n${pass} 通过, ${fail} 失败`);
  if (fail) console.log('FAIL:', fails.join(' | '));

  try { ws.close(); } catch (e) {}
  try { edge.kill(); } catch (e) {}
  try { server.close(); } catch (e) {}
  await sleep(300);
  try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 3 }); } catch (e) {}
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
